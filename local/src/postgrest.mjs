// A PostgREST-compatible subset — enough for supabase-js to talk to the local store
// unchanged. Deliberately small: it implements only what the dashboard, helper and
// extension actually issue (see local/README.md for the audited surface).
//
// Identifiers are validated against the live catalog, never interpolated from user
// input; all values are bound as parameters.

const OPS = {
  eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=',
  like: 'like', ilike: 'ilike',
}

const RESERVED = new Set(['select','order','limit','offset','on_conflict','columns'])

export class Schema {
  constructor(rows) {
    this.cols = new Map()   // relation -> Set(column)
    for (const r of rows) {
      if (!this.cols.has(r.table_name)) this.cols.set(r.table_name, new Set())
      this.cols.get(r.table_name).add(r.column_name)
    }
  }
  static async load(db) {
    const r = await db.query(`
      select table_name, column_name from information_schema.columns
      where table_schema = 'public'`)
    return new Schema(r.rows)
  }
  has(rel) { return this.cols.has(rel) }
  col(rel, c) { return this.cols.get(rel)?.has(c) ?? false }
  assertRel(rel) {
    if (!this.has(rel)) { const e = new Error(`unknown relation: ${rel}`); e.status = 404; throw e }
  }
  assertCol(rel, c) {
    if (!this.col(rel, c)) { const e = new Error(`unknown column: ${rel}.${c}`); e.status = 400; throw e }
  }
}

const q = id => '"' + String(id).replace(/"/g, '""') + '"'

// PostgREST encodes `in` as in.(a,b,"c,d")
function parseInList(raw) {
  const inner = raw.replace(/^\(/, '').replace(/\)$/, '')
  const out = []; let cur = ''; let quoted = false
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]
    if (ch === '"') { quoted = !quoted; continue }
    if (ch === ',' && !quoted) { out.push(cur); cur = ''; continue }
    cur += ch
  }
  if (cur !== '' || out.length) out.push(cur)
  return out
}

function buildWhere(schema, rel, params, bind) {
  const clauses = []
  for (const [key, raw] of params) {
    if (RESERVED.has(key)) continue
    schema.assertCol(rel, key)
    const dot = raw.indexOf('.')
    const op = dot === -1 ? 'eq' : raw.slice(0, dot)
    const val = dot === -1 ? raw : raw.slice(dot + 1)

    if (op === 'in') {
      const list = parseInList(val)
      if (!list.length) { clauses.push('false'); continue }
      const ph = list.map(v => `$${bind.push(v)}`)
      clauses.push(`${q(key)} in (${ph.join(',')})`)
    } else if (op === 'is') {
      const v = val.toLowerCase()
      clauses.push(`${q(key)} is ${v === 'null' ? 'null' : v === 'not.null' ? 'not null' : v === 'true' ? 'true' : 'false'}`)
    } else if (OPS[op]) {
      clauses.push(`${q(key)} ${OPS[op]} $${bind.push(val)}`)
    } else {
      const e = new Error(`unsupported operator: ${op}`); e.status = 400; throw e
    }
  }
  return clauses.length ? ' where ' + clauses.join(' and ') : ''
}

function buildSelect(schema, rel, sel) {
  if (!sel || sel.trim() === '*') return '*'
  const cols = sel.split(',').map(s => s.trim()).filter(Boolean)
  for (const c of cols) {
    if (c.includes('(')) { const e = new Error('resource embedding is not supported by the local API'); e.status = 400; throw e }
    schema.assertCol(rel, c)
  }
  return cols.map(q).join(', ')
}

function buildOrder(schema, rel, order) {
  if (!order) return ''
  const parts = order.split(',').map(s => s.trim()).filter(Boolean).map(part => {
    const [col, ...mods] = part.split('.')
    schema.assertCol(rel, col)
    const dir = mods.includes('desc') ? 'desc' : 'asc'
    const nulls = mods.includes('nullsfirst') ? ' nulls first'
                : mods.includes('nullslast') ? ' nulls last' : ''
    return `${q(col)} ${dir}${nulls}`
  })
  return ' order by ' + parts.join(', ')
}

export function buildGet(schema, rel, params) {
  schema.assertRel(rel)
  const bind = []
  const sel = buildSelect(schema, rel, params.get('select'))
  const where = buildWhere(schema, rel, params, bind)
  const order = buildOrder(schema, rel, params.get('order'))
  let sql = `select ${sel} from ${q(rel)}${where}${order}`
  const limit = params.get('limit'), offset = params.get('offset')
  if (limit)  sql += ` limit $${bind.push(Number(limit))}`
  if (offset) sql += ` offset $${bind.push(Number(offset))}`
  return { sql, bind }
}

export function buildInsert(schema, rel, body, { onConflict, merge, returning }) {
  schema.assertRel(rel)
  const rows = Array.isArray(body) ? body : [body]
  if (!rows.length) return null
  const cols = [...new Set(rows.flatMap(Object.keys))]
  for (const c of cols) schema.assertCol(rel, c)

  const bind = []
  const values = rows.map(r =>
    '(' + cols.map(c => r[c] === undefined ? 'default' : `$${bind.push(r[c])}`).join(',') + ')').join(',')

  let sql = `insert into ${q(rel)} (${cols.map(q).join(',')}) values ${values}`
  if (onConflict) {
    const keys = onConflict.split(',').map(s => s.trim())
    for (const k of keys) schema.assertCol(rel, k)
    sql += merge
      ? ` on conflict (${keys.map(q).join(',')}) do update set ` +
        cols.filter(c => !keys.includes(c)).map(c => `${q(c)} = excluded.${q(c)}`).join(', ')
      : ` on conflict (${keys.map(q).join(',')}) do nothing`
  }
  if (returning) sql += ' returning *'
  return { sql, bind }
}

export function buildPatch(schema, rel, body, params, { returning }) {
  schema.assertRel(rel)
  const cols = Object.keys(body)
  for (const c of cols) schema.assertCol(rel, c)
  const bind = []
  const sets = cols.map(c => `${q(c)} = $${bind.push(body[c])}`).join(', ')
  const where = buildWhere(schema, rel, params, bind)
  if (!where) { const e = new Error('PATCH without a filter is refused'); e.status = 400; throw e }
  return { sql: `update ${q(rel)} set ${sets}${where}${returning ? ' returning *' : ''}`, bind }
}

export function buildDelete(schema, rel, params, { returning }) {
  schema.assertRel(rel)
  const bind = []
  const where = buildWhere(schema, rel, params, bind)
  if (!where) { const e = new Error('DELETE without a filter is refused'); e.status = 400; throw e }
  return { sql: `delete from ${q(rel)}${where}${returning ? ' returning *' : ''}`, bind }
}

// RPC: named args, matched positionally against the function's declared parameter names.
export async function buildRpc(db, fn, args) {
  const r = await db.query(`
    select p.proname, pg_get_function_identity_arguments(p.oid) sig,
           coalesce(p.proargnames, '{}') names
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = $1`, [fn])
  if (!r.rows.length) { const e = new Error(`unknown function: ${fn}`); e.status = 404; throw e }
  // Pass ONLY the arguments the caller supplied. Binding the rest as NULL would
  // override their SQL defaults — e.g. onboard_subscription's p_managed_via, which
  // defaults to 'provider_direct' and is NOT NULL downstream.
  const declared = (r.rows[0].names || []).filter(n => n && n.startsWith('p_'))
  const supplied = declared.filter(n => args && Object.prototype.hasOwnProperty.call(args, n))
  const bind = []
  const call = supplied.map(n => `${n} => $${bind.push(args[n])}`).join(', ')
  return { sql: `select * from public.${q(fn)}(${call})`, bind }
}

-- -----------------------------------------------------------------------------
-- Migration 37: flat lookup views.
--
-- The helper and the browser extension resolved buckets through PostgREST
-- resource embedding (`select=id,label,tools!inner(tool_catalog!inner(slug))`).
-- That syntax is a PostgREST feature, not a SQL one, so it ties those clients to
-- a PostgREST-shaped server. These views express the same joins in plain SQL, so
-- the clients can use ordinary flat selects and work against any backend.
--
-- Additive only: nothing is dropped, and existing queries keep working.
-- security_invoker keeps row-level security applied as the querying user.
-- -----------------------------------------------------------------------------

-- One row per bucket, carrying its owning tool's catalog slug.
-- Replaces bucketMap() and bucketIdsBySlug().
create or replace view bucket_slugs with (security_invoker = true) as
select
  b.id            as bucket_id,
  b.label         as label,
  b.kind          as kind,
  b.unit          as unit,
  b.allotment     as allotment,
  b.reset_interval as reset_interval,
  t.id            as tool_id,
  t.name          as tool_name,
  t.provider      as provider,
  t.plan          as plan,
  t.is_active     as tool_is_active,
  c.slug          as slug
from limit_buckets b
join tools t        on t.id = b.tool_id
join tool_catalog c on c.id = t.catalog_id;

comment on view bucket_slugs is
  'Flat bucket -> tool -> catalog slug lookup, so clients need no PostgREST resource embedding.';

grant select on bucket_slugs to authenticated;

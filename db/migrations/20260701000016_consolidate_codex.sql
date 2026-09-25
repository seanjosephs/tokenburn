-- Migration 16: Consolidate Codex into ChatGPT.
-- The user considers Codex, ChatGPT, and ChatGPT Plus to be a single app.
-- We move Codex's limits (local file scraping) into ChatGPT and remove Codex from the catalog.

do $$
declare
  chatgpt_id uuid;
  codex_id uuid;
begin
  select id into chatgpt_id from tool_catalog where slug = 'chatgpt';
  select id into codex_id from tool_catalog where slug = 'codex';

  if chatgpt_id is not null and codex_id is not null then
    -- 1. Reassign existing tracked instances of 'codex' to point to 'chatgpt' catalog entry.
    --    (They will retain the name 'Codex', avoiding the tools_user_catalog_name_key unique constraint).
    update tools
    set catalog_id = chatgpt_id
    where catalog_id = codex_id;

    -- 2. Move Codex's catalog bucket templates to ChatGPT.
    update catalog_bucket_templates
    set catalog_id = chatgpt_id
    where catalog_id = codex_id;

    -- 3. Delete 'codex' from the catalog so it no longer appears in the "Add a tool" dropdown.
    delete from tool_catalog where id = codex_id;
  end if;
end;
$$;

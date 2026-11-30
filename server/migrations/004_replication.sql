create table node_info(key text primary key, value text not null);
create table changes(seq bigserial primary key, tenant_id text, entity text not null, entity_id text not null, op text not null, row jsonb, ts timestamptz not null default clock_timestamp(), origin text);
create table replication_peers(url text primary key, cursor bigint not null default 0, last_ok timestamptz, last_error text);
create table deleted_records(id text primary key, tenant_id text, ts timestamptz not null);
create function log_change() returns trigger as $$
declare j jsonb;
begin
  if current_setting('oes.applying', true) = 'on' then return null; end if;
  if tg_op = 'DELETE' then j := to_jsonb(old); else j := to_jsonb(new); end if;
  insert into changes(tenant_id, entity, entity_id, op, row, origin)
  values (coalesce(j->>'tenant_id', j->>'id'), tg_table_name, j->>'id', case when tg_op = 'DELETE' then 'delete' else 'upsert' end, case when tg_op = 'DELETE' then null else j end, (select value from node_info where key = 'node_id'));
  return null;
end $$ language plpgsql;

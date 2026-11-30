create table share_links(token_hash text primary key, tenant_id text not null, record_id uuid not null, expires_at timestamptz not null, max_views int not null, views int not null default 0, password_hash text, created_by uuid, created_at timestamptz not null default now());
create index share_rec on share_links(record_id);

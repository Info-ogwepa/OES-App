create table tenants(id text primary key, active jsonb not null, created_at timestamptz not null default now());
create table users(id uuid primary key, tenant_id text not null references tenants(id), email text not null, name text not null, role text not null check (role in ('admin','staff','customer')), pw text, mfa_secret text, mfa_enabled boolean not null default false, created_at timestamptz not null default now(), unique(tenant_id,email));
create table records(id uuid primary key, tenant_id text not null references tenants(id), module text not null, title text not null, detail text not null default '', status int not null default 0, data jsonb not null default '{}', owner_id uuid references users(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index records_tm on records(tenant_id, module);
create index records_data on records using gin (data);
create table chat(id bigserial primary key, tenant_id text not null, scope text not null, from_name text not null, role text not null, text text not null, at timestamptz not null default now());
create index chat_scope on chat(tenant_id, scope, id);
create table audit(id bigserial primary key, tenant_id text not null, at timestamptz not null default now(), actor text, action text not null, module text, target text, meta jsonb);
create index audit_t on audit(tenant_id, id);

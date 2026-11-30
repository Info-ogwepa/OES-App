alter table users drop constraint if exists users_role_check;
alter table users add column active boolean not null default true, add column token_version int not null default 0, add column failed_attempts int not null default 0,
  add column locked_until timestamptz, add column must_change_password boolean not null default false;
create table roles(id uuid primary key, tenant_id text not null references tenants(id), name text not null, permissions jsonb not null, own_only boolean not null default false, system boolean not null default false, unique(tenant_id, name));
create table mfa_recovery(id uuid primary key, user_id uuid not null references users(id) on delete cascade, hash text not null, used boolean not null default false);
create table record_comments(id uuid primary key, tenant_id text not null, record_id uuid not null, user_id uuid, author text not null, text text not null, created_at timestamptz not null default now());
create index comments_rec on record_comments(tenant_id, record_id, created_at);
create trigger records_log after insert or update or delete on records for each row execute function log_change();
create trigger users_log after insert or update or delete on users for each row execute function log_change();
create trigger tenants_log after insert or update or delete on tenants for each row execute function log_change();
create trigger roles_log after insert or update or delete on roles for each row execute function log_change();
create trigger payments_log after insert or update or delete on payments for each row execute function log_change();
create trigger comments_log after insert or update or delete on record_comments for each row execute function log_change();

alter table tenants add column if not exists name text;
alter table tenants add column if not exists logo_url text;
alter table tenants add column if not exists accent text;
alter table tenants add column if not exists locale text not null default 'en';
alter table tenants add column if not exists currency text not null default 'NGN';
alter table tenants add column if not exists call_recording boolean not null default false;

alter table chat add column if not exists kind text not null default 'text';
alter table chat add column if not exists attachment jsonb;
alter table chat add column if not exists mentions jsonb not null default '[]';
alter table chat add column if not exists record_ref jsonb;
alter table chat add column if not exists read_by jsonb not null default '[]';

create table if not exists push_subscriptions(
  id uuid primary key,
  tenant_id text not null,
  user_id uuid not null,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  unique(tenant_id,user_id,endpoint)
);
create index if not exists push_user on push_subscriptions(tenant_id,user_id);

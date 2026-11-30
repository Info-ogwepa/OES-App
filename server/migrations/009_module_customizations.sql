create table module_customizations (
  tenant_id text not null references tenants(id) on delete cascade,
  module_id text not null,
  config jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references users(id),
  primary key (tenant_id, module_id)
);

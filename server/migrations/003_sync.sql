create table sync_ops(tenant_id text not null, op_id text not null, user_id uuid, result jsonb not null, created_at timestamptz not null default now(), primary key (tenant_id, op_id));

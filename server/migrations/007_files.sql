create table files(id uuid primary key, tenant_id text not null, record_id uuid not null, name text not null, mime text not null, size bigint not null, sha256 text not null, scan text not null default 'clean', ocr text not null default 'n/a', uploaded_by uuid, created_at timestamptz not null default now());
create index files_rec on files(tenant_id, record_id, created_at);

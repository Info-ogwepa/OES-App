alter table tenants add column if not exists time_zone text not null default 'UTC';

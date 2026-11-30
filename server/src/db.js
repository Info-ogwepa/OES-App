// Postgres access. DATABASE_URL => real PostgreSQL (pg). Otherwise PGlite (real Postgres compiled to WASM) for dev/tests.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
let impl;
export const query = (s, p) => impl.query(s, p);
export const tx = (fn) => impl.tx(fn);
export const close = () => impl?.close();
export async function init() {
  if (impl) return;
  if (process.env.DATABASE_URL) {
    const pg = (await import('pg')).default; const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: Number(process.env.DB_POOL || 10) });
    impl = { query: (s, p) => pool.query(s, p), exec: (s) => pool.query(s), close: () => pool.end(),
      tx: async (fn) => { const c = await pool.connect(); try { await c.query('begin'); const r = await fn({ query: (s, p) => c.query(s, p) }); await c.query('commit'); return r; } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); } } };
  } else {
    const { PGlite } = await import('@electric-sql/pglite'); const db = new PGlite(process.env.OES_PGDATA || undefined);
    impl = { query: (s, p) => db.query(s, p), exec: (s) => db.exec(s), close: () => db.close(), tx: (fn) => db.transaction((t) => fn({ query: (s, p) => t.query(s, p) })) };
  }
  await migrate();
  await impl.query("insert into node_info(key,value) values ('node_id',$1) on conflict do nothing", [process.env.OES_NODE_ID || (await import('node:crypto')).randomUUID()]);
}
async function migrate() {
  await impl.exec('create table if not exists schema_migrations(name text primary key, applied_at timestamptz not null default now())');
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../migrations');
  const done = new Set((await impl.query('select name from schema_migrations')).rows.map(r => r.name));
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    await impl.exec(`begin;\n${fs.readFileSync(path.join(dir, f), 'utf8')}\ninsert into schema_migrations(name) values ('${f}');\ncommit;`);
  }
}
export const audit = (q, tid, e) => q('insert into audit(tenant_id,actor,action,module,target,meta) values ($1,$2,$3,$4,$5,$6)', [tid, e.actor ?? null, e.action, e.module ?? null, e.target ?? null, JSON.stringify(e.meta || {})]);

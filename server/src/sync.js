// Offline sync: devices queue operations while disconnected and replay them here. Idempotent per opId; optional optimistic concurrency (baseUpdatedAt).
import { Router } from 'express';
import { z } from 'zod';
import { auth } from './middleware.js';
import { query } from './db.js';
import { byId } from './modules.js';
import { createRecord, updateRecord, deleteRecord } from './resources.js';
import { fail } from './domain.js';
const op = z.object({ opId: z.string().min(8).max(64), type: z.enum(['create', 'update', 'delete']), module: z.string(), id: z.string().optional(), body: z.any().optional(), baseUpdatedAt: z.string().optional() });
export const sync = Router();
sync.post('/sync', auth, async (req, res, next) => { try {
  const ops = z.array(op).max(100).parse(req.body?.ops), { tenant, user } = req, results = [];
  for (const o of ops) {
    const prev = (await query('select result from sync_ops where tenant_id=$1 and op_id=$2', [tenant.id, o.opId])).rows[0]; if (prev) { results.push({ ...prev.result, opId: o.opId, duplicate: true }); continue; }
    let result;
    try {
      const mod = byId[o.module]; if (!mod || !tenant.active.includes(mod.id)) throw fail(404, 'Unknown module'); const base = { tenant, user, mod }; let record;
      if (o.type === 'create') record = await createRecord({ ...base, input: o.body });
      else {
        if (!o.id) throw fail(400, 'id required'); 
        if (o.type === 'update') { if (o.baseUpdatedAt) { const cur = (await query('select updated_at from records where id::text=$1 and tenant_id=$2', [o.id, tenant.id])).rows[0]; if (cur && new Date(cur.updated_at) > new Date(o.baseUpdatedAt)) throw fail(409, 'Edited elsewhere since you went offline'); }
          record = await updateRecord({ ...base, id: o.id, input: o.body }); } else await deleteRecord({ ...base, id: o.id });
      }
      result = { ok: true, status: 200, record };
    } catch (e) { const status = e.status || (e.name === 'ZodError' ? 400 : 500); if (status === 500) throw e; result = { ok: false, status, error: e.name === 'ZodError' ? 'Validation failed' : e.message }; }
    await query('insert into sync_ops(tenant_id,op_id,user_id,result) values ($1,$2,$3,$4) on conflict do nothing', [tenant.id, o.opId, user.sub, JSON.stringify(result)]); results.push({ opId: o.opId, ...result });
  }
  res.json({ results });
} catch (e) { next(e); } });

// Extra row-level visibility rules shared by lists, search, exports, comments and operations.
import { has } from './authz.js';
export const extraWhere = (user, mod) => mod === 'dms' && !has(user, 'dms:classified') ? " and coalesce(data->>'classification','internal') not in ('confidential','secret')"
  : mod === 'hosp' && !has(user, 'hosp:restricted') ? " and coalesce(data->>'restricted','false')<>'true'" : '';
export const rowVisible = (user, row) => !(row.module === 'dms' && !has(user, 'dms:classified') && ['confidential', 'secret'].includes(row.data?.classification))
  && !(row.module === 'hosp' && row.data?.kind === 'patient' && row.data?.restricted && !has(user, 'hosp:restricted'));

export const SHARED = { estate: ['notice', 'amenity', 'poll'] }; // records every resident may read
export const rowOwned = (user, row) => !user.ownOnly || row.owner_id === user.sub || (SHARED[row.module] || []).includes(row.data?.kind);

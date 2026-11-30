import { z } from 'zod';
import { query } from './db.js';
import { MODULES, byId } from './modules.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const dashboardSchema = z.object({
  showOperationalSummary: z.boolean(),
  showStatusCards: z.boolean(),
  showRecordTypeCards: z.boolean(),
  showRecentActivity: z.boolean(),
}).strict();
const fieldSchema = z.object({
  key: z.string().regex(/^[a-z][A-Za-z0-9_]{0,39}$/),
  label: z.string().trim().min(1).max(60),
  type: z.enum(['text', 'textarea', 'number', 'date', 'boolean']),
  required: z.boolean(),
  recordKind: z.string().regex(/^(\*|[A-Za-z][A-Za-z0-9_-]{0,39})$/).default('*'),
}).strict();
const customizationSchema = z.object({
  customFields: z.array(fieldSchema).max(30),
  statusLabels: z.array(z.string().trim().min(1).max(40)).max(10),
  dashboard: dashboardSchema,
}).strict();
const DEFAULT_DASHBOARD = Object.freeze({
  showOperationalSummary: true,
  showStatusCards: true,
  showRecordTypeCards: true,
  showRecentActivity: true,
});

export function defaultCustomization(module) {
  return {
    customFields: [],
    statusLabels: [...module.statuses],
    dashboard: { ...DEFAULT_DASHBOARD },
  };
}

export function parseCustomization(moduleId, input) {
  const module = byId[moduleId];
  if (!module) throw fail(404, 'Unknown module');
  const config = customizationSchema.parse(input);
  if (config.statusLabels.length !== module.statuses.length) throw fail(422, 'Provide one workflow label for each existing status');
  const keys = config.customFields.map((field) => field.key.toLowerCase());
  if (new Set(keys).size !== keys.length) throw fail(422, 'Custom field keys must be unique within a module');
  return config;
}

export async function getModuleCustomization(tenantId, moduleId, q = query) {
  const row = (await q('select config from module_customizations where tenant_id=$1 and module_id=$2', [tenantId, moduleId])).rows[0];
  return row ? parseCustomization(moduleId, row.config) : defaultCustomization(byId[moduleId]);
}

export async function getModuleCustomizations(tenantId, q = query) {
  const rows = (await q('select module_id,config from module_customizations where tenant_id=$1', [tenantId])).rows;
  const result = Object.fromEntries(MODULES.map((module) => [module.id, defaultCustomization(module)]));
  for (const row of rows) result[row.module_id] = parseCustomization(row.module_id, row.config);
  return result;
}

export function applyCustomFields(moduleId, data, rawData, config, previousData = {}, enforceRequired = true) {
  const submitted = rawData.customFields === undefined ? {} : rawData.customFields;
  const previous = previousData.customFields === undefined ? {} : previousData.customFields;
  if (!submitted || typeof submitted !== 'object' || Array.isArray(submitted)) throw fail(422, 'Custom fields must be provided as a field map');
  if (!previous || typeof previous !== 'object' || Array.isArray(previous)) throw fail(409, 'Stored custom fields are invalid');

  const configured = new Map(config.customFields.map((field) => [field.key, field]));
  for (const key of Object.keys(submitted)) {
    if (!configured.has(key) && !Object.prototype.hasOwnProperty.call(previous, key)) throw fail(422, `Unknown custom field: ${key}`);
  }

  const values = { ...previous, ...submitted };
  const recordKind = rawData.kind || data.kind || (moduleId === 'pos' ? 'sale' : moduleId === 'cms' ? 'page' : 'record');
  for (const field of config.customFields) {
    if (field.recordKind !== '*' && field.recordKind !== recordKind) continue;
    const value = values[field.key];
    if (value == null || (typeof value === 'string' && !value.trim())) {
      if (field.required && enforceRequired) throw fail(422, `${field.label} is required`);
      delete values[field.key];
      continue;
    }
    const valid = field.type === 'number'
      ? typeof value === 'number' && Number.isFinite(value)
      : field.type === 'boolean'
        ? typeof value === 'boolean'
        : typeof value === 'string';
    if (!valid) throw fail(422, `${field.label} has an invalid value`);
    if (typeof value === 'string') values[field.key] = value.trim();
    if (field.type === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) {
      throw fail(422, `${field.label} must be a valid date`);
    }
  }
  if (Object.keys(values).length) data.customFields = values;
  else delete data.customFields;
}

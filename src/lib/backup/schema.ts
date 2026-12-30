/**
 * Portable backup format: entities, fields and relationships.
 * Pure data and types: no React, no Supabase client, no platform services.
 * Must match backup_private.entities() / refs() in the database (src/test/backup/database.test.ts enforces it).
 */
import { z } from 'zod';

export const APPLICATION = 'Minhas Finanças';
export const BACKUP_VERSION = '1.0.0';
export const SCHEMA_VERSION = '1.0.0';

export type BackupKind = 'full' | 'config';
export type ColType = 'uuid' | 'text' | 'int' | 'bool' | 'decimal' | 'money' | 'date' | 'timestamp' | 'json' | readonly string[];

export interface ColDef { name: string; type: ColType; required?: boolean }
export interface RefDef { col: string; target: string; hard: boolean }
export interface EntityDef {
  entity: string;
  table: string;
  /** Part of the financial data: present in full backups only. */
  financial: boolean;
  /** Preferences are one row without an identifier. */
  single?: boolean;
  cols: ColDef[];
  refs: RefDef[];
}

const MACRO = ['Rendimentos', 'Investimentos', 'Despesas'] as const;
const FREQ = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'] as const;
const c = (name: string, type: ColType, required = false): ColDef => ({ name, type, required });
const hard = (col: string, target: string): RefDef => ({ col, target, hard: true });
const soft = (col: string, target: string): RefDef => ({ col, target, hard: false });

/** In restore (dependency) order. */
export const ENTITIES: EntityDef[] = [
  { entity: 'profile', table: 'profiles', financial: false, single: true, refs: [], cols: [
    c('display_name', 'text'), c('currency', 'text'), c('locale', 'text'), c('date_format', 'text', true),
    c('categorization_engine', ['legacy', 'unified'], true) ] },
  { entity: 'profile_progress', table: 'profiles', financial: true, single: true, refs: [], cols: [
    c('movements_updated_until', 'date') ] },
  { entity: 'categories', table: 'categories', financial: false, refs: [], cols: [
    c('id', 'uuid', true), c('name', 'text', true), c('group_type', MACRO, true), c('is_active', 'bool'),
    c('sort_order', 'int'), c('created_at', 'timestamp') ] },
  { entity: 'subcategories', table: 'subcategories', financial: false, refs: [hard('category_id', 'categories')], cols: [
    c('id', 'uuid', true), c('category_id', 'uuid', true), c('name', 'text', true), c('is_active', 'bool'),
    c('sort_order', 'int'), c('created_at', 'timestamp') ] },
  { entity: 'event_labels', table: 'event_labels', financial: false, refs: [], cols: [
    c('id', 'uuid', true), c('name', 'text', true), c('description', 'text'), c('color', 'text'),
    c('created_at', 'timestamp'), c('is_active', 'bool', true) ] },
  { entity: 'recurring_rules', table: 'recurring_rules', financial: false,
    refs: [hard('category_id', 'categories'), hard('subcategory_id', 'subcategories')], cols: [
    c('id', 'uuid', true), c('name', 'text', true), c('amount', 'money', true), c('frequency', FREQ, true),
    c('start_date', 'date', true), c('end_date', 'date'), c('category_id', 'uuid'), c('subcategory_id', 'uuid'),
    c('macro_group', MACRO, true), c('notes', 'text'), c('is_active', 'bool'), c('created_at', 'timestamp'),
    c('updated_at', 'timestamp'), c('day_of_period', 'int') ] },
  { entity: 'fuel_cards', table: 'fuel_cards', financial: false, refs: [hard('income_subcategory_id', 'subcategories')], cols: [
    c('id', 'uuid', true), c('card_name', 'text', true), c('monthly_limit', 'decimal', true),
    c('income_subcategory_id', 'uuid'), c('effective_from', 'date', true), c('effective_to', 'date'),
    c('is_active', 'bool', true), c('created_at', 'timestamp'), c('updated_at', 'timestamp'),
    c('card_type', 'text', true), c('limit_type', ['monthly', 'one_time'], true) ] },
  { entity: 'card_expense_subcategories', table: 'card_expense_subcategories', financial: false,
    refs: [hard('card_id', 'fuel_cards'), hard('subcategory_id', 'subcategories')], cols: [
    c('id', 'uuid', true), c('card_id', 'uuid', true), c('subcategory_id', 'uuid', true), c('created_at', 'timestamp') ] },
  { entity: 'import_rules', table: 'import_rules', financial: false,
    refs: [soft('category_id', 'categories'), soft('subcategory_id', 'subcategories'), soft('recurring_rule_id', 'recurring_rules')], cols: [
    c('id', 'uuid', true), c('bank_source', 'text', true), c('rule_type', 'text', true), c('match_field', 'text', true),
    c('match_pattern', 'text', true), c('category_id', 'uuid'), c('subcategory_id', 'uuid'), c('macro_group', MACRO),
    c('priority', 'int', true), c('auto_learned', 'bool', true), c('is_active', 'bool', true), c('hit_count', 'int', true),
    c('last_used_at', 'timestamp'), c('created_at', 'timestamp', true), c('updated_at', 'timestamp', true),
    c('recurring_rule_id', 'uuid'), c('name', 'text'), c('conditions', 'json'), c('account_ref', 'text') ] },
  { entity: 'budgets', table: 'budgets', financial: false,
    refs: [hard('category_id', 'categories'), hard('subcategory_id', 'subcategories')], cols: [
    c('id', 'uuid', true), c('category_id', 'uuid'), c('subcategory_id', 'uuid'), c('amount', 'money', true),
    c('month', 'int', true), c('year', 'int', true), c('created_at', 'timestamp'), c('updated_at', 'timestamp') ] },
  { entity: 'saved_filters', table: 'saved_filters', financial: false, refs: [], cols: [
    c('id', 'uuid', true), c('name', 'text', true), c('filter_config', 'json', true), c('created_at', 'timestamp') ] },
  { entity: 'imports', table: 'imports', financial: true, refs: [], cols: [
    c('id', 'uuid', true), c('filename', 'text', true), c('total_rows', 'int'), c('imported_rows', 'int'),
    c('duplicate_rows', 'int'), c('error_rows', 'int'), c('status', 'text'), c('created_at', 'timestamp'),
    c('bank_source', 'text') ] },
  { entity: 'import_rows', table: 'import_rows', financial: true, refs: [hard('import_id', 'imports')], cols: [
    c('id', 'uuid', true), c('import_id', 'uuid', true), c('row_number', 'int', true), c('raw_data', 'json', true),
    c('status', 'text'), c('error_message', 'text'), c('is_duplicate', 'bool'), c('created_at', 'timestamp') ] },
  { entity: 'transactions', table: 'transactions', financial: true,
    refs: [hard('category_id', 'categories'), hard('subcategory_id', 'subcategories'), hard('import_id', 'imports'),
      hard('recurring_rule_id', 'recurring_rules'), hard('fuel_card_id', 'fuel_cards'),
      hard('linked_transaction_id', 'transactions'), hard('categorized_by_rule_id', 'import_rules')], cols: [
    c('id', 'uuid', true), c('date', 'date', true), c('category_id', 'uuid'), c('subcategory_id', 'uuid'),
    c('amount', 'money', true), c('notes', 'text'), c('macro_group', MACRO, true), c('import_id', 'uuid'),
    c('is_duplicate', 'bool'), c('is_recurring', 'bool'), c('recurring_rule_id', 'uuid'), c('event_label', 'text'),
    c('is_extraordinary', 'bool'), c('exclude_from_kpis', 'bool'), c('created_at', 'timestamp'), c('updated_at', 'timestamp'),
    c('fuel_card_id', 'uuid'), c('linked_transaction_id', 'uuid'), c('auto_generated', 'bool'), c('bank_source', 'text'),
    c('external_ref', 'text'), c('original_description', 'text'), c('normalized_description', 'text'),
    c('counterparty', 'text'), c('booking_date', 'date'), c('value_date', 'date'), c('currency', 'text'),
    c('direction', 'text'), c('transaction_type', 'text'), c('account_ref', 'text'), c('ingestion_source', 'text'),
    c('categorization_method', 'text'), c('categorized_by_rule_id', 'uuid'), c('categorized_at', 'timestamp') ] },
  { entity: 'bank_update_dates', table: 'bank_update_dates', financial: true, refs: [], cols: [
    c('id', 'uuid', true), c('bank_source', 'text', true), c('last_date', 'date', true), c('updated_at', 'timestamp', true) ] },
];

/** Left out of every backup, and why (shown to the user and written into each file). */
export const EXCLUSIONS: { item: string; reason: string }[] = [
  { item: 'Palavras-passe, sessões e chaves', reason: 'Dados de autenticação nunca saem da conta.' },
  { item: 'Identificadores de utilizador', reason: 'O dono dos dados é sempre a conta que restaura.' },
  { item: 'Logs de auditoria', reason: 'Histórico de segurança da instalação de origem.' },
  { item: 'Parcerias e permissões de partilha', reason: 'Dependem de outras contas.' },
  { item: 'Ligação e estado do Telegram', reason: 'Específicos da instalação de origem.' },
  { item: 'Ligação da fotografia de perfil', reason: 'Aponta para um ficheiro externo.' },
  { item: 'Histórico de cópias e dados temporários de restauro', reason: 'Dados operacionais.' },
];

export const entitiesFor = (kind: BackupKind) => ENTITIES.filter(e => kind === 'full' || !e.financial);
export const entityByName = (name: string) => ENTITIES.find(e => e.entity === name);
export const colNames = (e: EntityDef) => e.cols.map(col => col.name);
export const jsonCols = (e: EntityDef) => e.cols.filter(col => col.type === 'json').map(col => col.name);

/** A row as stored in the backup file: booleans and integers typed, amounts as decimal strings. */
export type FileRow = Record<string, unknown>;
/** A row as transported to and from the database: every plain value as text (or null), JSON values as JSON. */
export type WireRow = Record<string, unknown>;
export type BackupData = Record<string, FileRow[]>;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
/** numeric(12,2): what the database accepts for movement, budget and recurring amounts. */
export const MONEY_RE = /^-?\d{1,10}(\.\d{1,2})?$/;
export const DECIMAL_RE = /^-?\d+(\.\d+)?$/;
const INT4 = 2147483647;

export function isRealDate(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function colSchema(col: ColDef): z.ZodTypeAny {
  let s: z.ZodTypeAny;
  const t = col.type;
  if (Array.isArray(t)) s = z.enum(t as unknown as [string, ...string[]]);
  else if (t === 'uuid') s = z.string().regex(UUID_RE, 'identificador inválido');
  else if (t === 'text') s = z.string();
  else if (t === 'int') s = z.number().int().min(-INT4 - 1).max(INT4);
  else if (t === 'bool') s = z.boolean();
  else if (t === 'money') s = z.string().regex(MONEY_RE, 'valor monetário inválido');
  else if (t === 'decimal') s = z.string().regex(DECIMAL_RE, 'número decimal inválido');
  else if (t === 'date') s = z.string().refine(isRealDate, 'data inválida');
  else if (t === 'timestamp') s = z.string().regex(TIMESTAMP_RE, 'data e hora inválidas');
  else s = z.unknown().refine(v => v !== undefined, 'em falta');
  if (col.required && t === 'json') return s.refine(v => v !== null, 'em falta');
  return col.required ? s : s.nullable();
}

const schemaCache = new Map<string, z.ZodTypeAny>();
/** Strict row schema: unknown fields are rejected, missing fields are rejected. */
export function rowSchema(e: EntityDef): z.ZodTypeAny {
  let s = schemaCache.get(e.entity);
  if (!s) {
    s = z.object(Object.fromEntries(e.cols.map(col => [col.name, colSchema(col)]))).strict();
    schemaCache.set(e.entity, s);
  }
  return s;
}

export const metadataSchema = z.object({
  application: z.string(),
  backup_version: z.string().regex(/^\d+\.\d+\.\d+$/),
  schema_version: z.string().regex(/^\d+\.\d+\.\d+$/),
  backup_type: z.enum(['full', 'config']),
  created_at: z.string(),
  record_counts: z.record(z.number().int().nonnegative()),
  financial_totals: z.unknown(),
  source_fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  exclusions: z.array(z.object({ item: z.string(), reason: z.string() })),
  checksum: z.object({
    algorithm: z.literal('SHA-256'),
    canonicalization: z.literal('sorted-keys-json-v1'),
    value: z.string().regex(/^[0-9a-f]{64}$/),
  }),
}).strict();
export type BackupMetadata = z.infer<typeof metadataSchema>;
export interface Backup { metadata: BackupMetadata; data: BackupData }

/** File value -> transport text. */
export function toWire(e: EntityDef, row: FileRow): WireRow {
  const out: WireRow = {};
  for (const col of e.cols) {
    const v = row[col.name];
    if (v === null || v === undefined) out[col.name] = null;
    else if (col.type === 'json') out[col.name] = v;
    else if (col.type === 'bool') out[col.name] = v ? 'true' : 'false';
    else out[col.name] = String(v);
  }
  return out;
}

/** Transport text -> file value. Throws when the database sent something the format cannot hold. */
export function fromWire(e: EntityDef, row: WireRow): FileRow {
  const out: FileRow = {};
  for (const col of e.cols) {
    const v = row[col.name];
    if (v === null || v === undefined) { out[col.name] = null; continue; }
    if (col.type === 'json') out[col.name] = v;
    else if (col.type === 'bool') {
      if (v !== 'true' && v !== 'false') throw new Error(`Valor booleano inesperado em ${e.entity}.${col.name}`);
      out[col.name] = v === 'true';
    } else if (col.type === 'int') {
      if (typeof v !== 'string' || !/^-?\d+$/.test(v)) throw new Error(`Número inteiro inesperado em ${e.entity}.${col.name}`);
      out[col.name] = Number(v);
    } else out[col.name] = v;
  }
  return out;
}

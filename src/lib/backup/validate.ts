/**
 * Validation of an untrusted backup file. Nothing here talks to a server or changes anything:
 * the same code serves "Validar cópia de segurança" and the first steps of a restore.
 */
import { CanonicalError } from './canonical';
import { fingerprintData } from './fingerprint';
import { checkLimits } from './limits';
import { UnsupportedVersionError, migrateToCurrent } from './migrations';
import { FinancialTotals, computeTotals } from './reconcile';
import { canonicalJson } from './canonical';
import { computeChecksum } from './serialize';
import {
  APPLICATION, Backup, BackupKind, ENTITIES, UUID_RE, entitiesFor, metadataSchema, rowSchema,
} from './schema';

export interface Issue { code: string; message: string; entity?: string }
export interface ValidationSummary {
  kind: BackupKind;
  createdAt: string;
  backupVersion: string;
  counts: Record<string, number>;
  totals: FinancialTotals | null;
  fingerprint: string;
  checks: { name: string; ok: boolean }[];
}
export interface ValidationResult {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
  backup: Backup | null;
  summary: ValidationSummary | null;
  durationMs: number;
}

const MAX_ISSUES_PER_ENTITY = 5;
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function collectUuids(v: unknown, out: Set<string>) {
  if (typeof v === 'string') { if (UUID_RE.test(v)) out.add(v); }
  else if (Array.isArray(v)) v.forEach(x => collectUuids(x, out));
  else if (v && typeof v === 'object') Object.values(v as object).forEach(x => collectUuids(x, out));
}

export async function validateBackup(rawInput: unknown, fileBytes?: number): Promise<ValidationResult> {
  const t0 = now();
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const checks: { name: string; ok: boolean }[] = [];
  const done = (backup: Backup | null, summary: ValidationSummary | null): ValidationResult =>
    ({ ok: errors.length === 0, errors, warnings, backup: errors.length === 0 ? backup : null, summary, durationMs: Math.round(now() - t0) });
  const check = (name: string, ok: boolean) => { checks.push({ name, ok }); return ok; };

  // 1. Structure and version
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)
      || typeof (rawInput as any).metadata !== 'object' || typeof (rawInput as any).data !== 'object'
      || !(rawInput as any).metadata || !(rawInput as any).data || Array.isArray((rawInput as any).data)) {
    errors.push({ code: 'structure', message: 'O ficheiro não tem a estrutura de uma cópia de segurança (metadata e data).' });
    return done(null, null);
  }
  let raw: any;
  try { raw = migrateToCurrent(rawInput); }
  catch (e) {
    errors.push({ code: e instanceof UnsupportedVersionError ? 'version' : 'structure', message: (e as Error).message });
    return done(null, null);
  }
  check('Versão do formato suportada', true);
  const extraTop = Object.keys(raw).filter(k => k !== 'metadata' && k !== 'data');
  if (extraTop.length) errors.push({ code: 'structure', message: `Campos desconhecidos no ficheiro: ${extraTop.join(', ')}.` });
  const meta = metadataSchema.safeParse(raw.metadata);
  if (!meta.success) {
    errors.push({ code: 'metadata', message: `Metadados inválidos: ${meta.error.issues.slice(0, 3).map(i => `${i.path.join('.')} (${i.message})`).join('; ')}.` });
    return done(null, null);
  }
  if (meta.data.application !== APPLICATION) {
    errors.push({ code: 'application', message: `Esta cópia pertence a outra aplicação (“${meta.data.application.slice(0, 60)}”).` });
    return done(null, null);
  }
  check('Estrutura e metadados', errors.length === 0);
  const kind = meta.data.backup_type;
  const allowed = entitiesFor(kind);

  // 2. Expected and allowed data types
  const present = Object.keys(raw.data);
  const unknown = present.filter(k => !allowed.some(e => e.entity === k));
  const missing = allowed.filter(e => !present.includes(e.entity));
  if (unknown.length) errors.push({ code: 'entities', message: `Tipos de dados não permitidos neste tipo de cópia: ${unknown.join(', ')}.` });
  if (missing.length) errors.push({ code: 'entities', message: `Tipos de dados em falta: ${missing.map(e => e.entity).join(', ')}.` });
  if (!check('Tipos de dados esperados', !unknown.length && !missing.length)) return done(null, null);

  // 3. Limits (before any heavy work)
  const counts: Record<string, number> = {};
  for (const e of allowed) {
    if (!Array.isArray(raw.data[e.entity])) {
      errors.push({ code: 'structure', entity: e.entity, message: `${e.entity}: esperava-se uma lista de registos.` });
      return done(null, null);
    }
    counts[e.entity] = raw.data[e.entity].length;
  }
  for (const l of checkLimits(counts, fileBytes)) (l.level === 'error' ? errors : warnings).push({ code: 'limit', message: l.message });
  if (!check('Limites suportados', errors.length === 0)) return done(null, null);

  // 4. Fields, types, required values, enums, dates and amounts
  let fieldsOk = true;
  for (const e of allowed) {
    const schema = rowSchema(e);
    let reported = 0, bad = 0;
    const rows: unknown[] = raw.data[e.entity];
    if (e.single && rows.length !== 1) {
      errors.push({ code: 'fields', entity: e.entity, message: `${e.entity}: esperava-se exatamente um registo.` });
      fieldsOk = false;
    }
    rows.forEach((row, i) => {
      const r = schema.safeParse(row);
      if (r.success) return;
      bad++;
      if (reported++ < MAX_ISSUES_PER_ENTITY) {
        const issue = r.error.issues[0];
        const field = issue.code === 'unrecognized_keys' ? (issue as any).keys.join(', ') : issue.path.join('.');
        errors.push({ code: 'fields', entity: e.entity, message: `${e.entity}, registo ${i + 1}: campo “${field}” — ${issue.code === 'unrecognized_keys' ? 'campo desconhecido' : issue.message}.` });
      }
    });
    if (bad > MAX_ISSUES_PER_ENTITY) errors.push({ code: 'fields', entity: e.entity, message: `${e.entity}: mais ${bad - MAX_ISSUES_PER_ENTITY} registos inválidos.` });
    if (bad) fieldsOk = false;
  }
  if (!check('Campos, tipos, datas e valores', fieldsOk)) return done(null, null);
  const backup = raw as Backup;

  // 5. Duplicate identifiers and relationships
  const ids = new Map<string, Set<string>>();
  let idsOk = true;
  for (const e of allowed) {
    if (e.single) continue;
    const set = new Set<string>();
    for (const row of backup.data[e.entity]) set.add(row.id as string);
    if (set.size !== backup.data[e.entity].length) {
      errors.push({ code: 'duplicate', entity: e.entity, message: `${e.entity}: existem identificadores repetidos.` });
      idsOk = false;
    }
    ids.set(e.entity, set);
  }
  check('Identificadores únicos', idsOk);
  let refsOk = true;
  for (const e of allowed) {
    for (const ref of e.refs) {
      const target = ids.get(ref.target);
      let broken = 0;
      for (const row of backup.data[e.entity]) {
        const v = row[ref.col] as string | null;
        if (v !== null && !(target && target.has(v))) broken++;
      }
      if (!broken) continue;
      if (ref.hard) {
        errors.push({ code: 'reference', entity: e.entity, message: `${e.entity}: ${broken} registos apontam para ${ref.target} inexistentes (${ref.col}).` });
        refsOk = false;
      } else {
        warnings.push({ code: 'reference', entity: e.entity, message: `${e.entity}: ${broken} registos apontam para ${ref.target} que já não existiam na origem (${ref.col}); são mantidos tal como estavam.` });
      }
    }
  }
  check('Relações entre registos', refsOk);

  if (kind === 'full') {
    const labels = new Set(backup.data.event_labels.map(l => l.name as string));
    const orphan = backup.data.transactions.filter(t => t.event_label !== null && !labels.has(t.event_label as string)).length;
    if (orphan) warnings.push({ code: 'event', entity: 'transactions', message: `${orphan} movimentos têm um evento que não existe na lista de eventos; o nome é mantido.` });
    const sub = new Map(backup.data.subcategories.map(s => [s.id as string, s.category_id as string]));
    const mismatch = backup.data.transactions.filter(t => t.subcategory_id !== null && t.category_id !== null && sub.get(t.subcategory_id as string) !== t.category_id).length;
    if (mismatch) warnings.push({ code: 'category', entity: 'transactions', message: `${mismatch} movimentos têm uma subcategoria de outra categoria; são mantidos tal como estavam.` });
  }
  const all = new Set<string>();
  ids.forEach(set => set.forEach(id => all.add(id)));
  const embedded = new Set<string>();
  backup.data.saved_filters.forEach(f => collectUuids(f.filter_config, embedded));
  const unknownEmbedded = [...embedded].filter(id => !all.has(id)).length;
  if (unknownEmbedded) warnings.push({ code: 'embedded', entity: 'saved_filters', message: `Os filtros guardados contêm ${unknownEmbedded} identificadores que não existem na cópia; são mantidos tal como estavam.` });

  if (errors.length) return done(null, null);

  // 6. Integrity, record counts, fingerprint and financial reconciliation
  let fingerprint = '';
  let totals: FinancialTotals | null = null;
  try {
    const checksum = await computeChecksum(backup);
    if (!check('Integridade (SHA-256)', checksum === backup.metadata.checksum.value)) {
      errors.push({ code: 'checksum', message: 'A soma de verificação não corresponde ao conteúdo: o ficheiro foi alterado ou está danificado.' });
    }
    const countsOk = allowed.every(e => backup.metadata.record_counts[e.entity] === counts[e.entity])
      && Object.keys(backup.metadata.record_counts).length === allowed.length;
    if (!check('Número de registos', countsOk)) {
      errors.push({ code: 'counts', message: 'O número de registos indicado nos metadados não corresponde ao conteúdo.' });
    }
    fingerprint = (await fingerprintData(kind, backup.data)).fingerprint;
    if (!check('Impressão digital dos dados de origem', fingerprint === backup.metadata.source_fingerprint)) {
      errors.push({ code: 'fingerprint', message: 'Os dados não correspondem à impressão digital registada quando a cópia foi criada.' });
    }
    if (kind === 'full') {
      totals = await computeTotals(backup.data.transactions);
      if (!check('Reconciliação financeira', canonicalJson(totals) === canonicalJson(backup.metadata.financial_totals))) {
        errors.push({ code: 'totals', message: 'Os totais financeiros calculados não correspondem aos registados na cópia.' });
      }
    } else if (backup.metadata.financial_totals !== null) {
      errors.push({ code: 'totals', message: 'Uma cópia de configuração não pode conter totais financeiros.' });
    }
  } catch (e) {
    errors.push({ code: e instanceof CanonicalError ? 'canonical' : 'integrity', message: (e as Error).message });
  }

  return done(backup, {
    kind, createdAt: backup.metadata.created_at, backupVersion: backup.metadata.backup_version,
    counts, totals, fingerprint, checks,
  });
}

/** What the destination account currently holds (from the server; counts only). */
export interface AccountState { counts: Record<string, number>; custom_categories: number; fresh: boolean; unsupported: string[] }
export type RestoreMode = 'fresh' | 'replace';
export interface Blockers { fresh: string[]; replace: string[] }

/** Why each restore mode is not available for this backup in this account. Empty list = available. */
export function restoreBlockers(kind: BackupKind, state: AccountState): Blockers {
  const fresh: string[] = [];
  const replace: string[] = [];
  if (state.unsupported.length) {
    const msg = `A base de dados tem campos que este formato não conhece (${state.unsupported.join(', ')}).`;
    fresh.push(msg); replace.push(msg);
  }
  if (!state.fresh) {
    const existing = ENTITIES.filter(e => !e.single && !['categories', 'subcategories'].includes(e.entity) && (state.counts[e.entity] ?? 0) > 0)
      .map(e => e.entity);
    if (existing.length) fresh.push(`A conta já tem dados (${existing.join(', ')}).`);
    if (state.custom_categories > 0) fresh.push(`A conta tem ${state.custom_categories} categorias ou subcategorias criadas ou alteradas por si.`);
  }
  if (kind !== 'full') replace.push('Uma cópia apenas de configuração só pode ser restaurada numa conta nova.');
  return { fresh, replace };
}

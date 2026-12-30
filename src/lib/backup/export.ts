/**
 * Reading the owner's data into a backup. Works with any "rpc" function (the app's Supabase client,
 * a server job, or the isolated test database), so it has no dependency on React or the platform.
 *
 * Consistency: the server returns a fingerprint of the data before the pages are read; the pages are
 * fingerprinted here in the same canonical form and must match it; the server recomputes the
 * fingerprint when the export finishes. Any difference means the data changed and the export restarts.
 */
import { BackupError, toBackupError } from './errors';
import { fingerprintWire } from './fingerprint';
import { EXPORT_PAGE_ROWS, checkLimits } from './limits';
import { buildBackup } from './serialize';
import { BACKUP_VERSION, Backup, BackupKind, WireRow, colNames, entitiesFor } from './schema';

export type Rpc = (fn: string, args?: Record<string, unknown>) => Promise<any>;
export type Progress = (p: { phase: string; done: number; total: number }) => void;

export interface ExportResult {
  backup: Backup;
  historyId: string;
  fingerprint: string;
  counts: Record<string, number>;
  attempts: number;
  durationMs: number;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

async function readOnce(rpc: Rpc, kind: BackupKind, purpose: 'manual' | 'safety', onProgress?: Progress) {
  const begin = await rpc('backup_export_begin', { p_kind: kind, p_purpose: purpose, p_format_version: BACKUP_VERSION });
  const historyId: string = begin.history_id;
  try {
    // The database and this code must agree on every field; otherwise nothing is exported.
    const local = entitiesFor(kind);
    const remote: { entity: string; cols: string[] }[] = begin.entities;
    const same = remote.length === local.length && local.every((e, i) =>
      remote[i].entity === e.entity && [...remote[i].cols].sort().join() === [...colNames(e)].sort().join());
    if (!same) throw new BackupError('BACKUP_UNSUPPORTED_SCHEMA', 'A aplicação e a base de dados não coincidem quanto aos campos a exportar. Atualize a aplicação.');
    const counts: Record<string, number> = begin.counts;
    const blocking = checkLimits(counts).find(l => l.level === 'error');
    if (blocking) throw new BackupError('BACKUP_LIMIT_EXCEEDED', blocking.message);

    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    let done = 0;
    const wire: Record<string, WireRow[]> = {};
    for (const e of local) {
      const rows: WireRow[] = [];
      let after: string | null = null;
      for (;;) {
        const page: WireRow[] = await rpc('backup_export_page', { p_entity: e.entity, p_after: after, p_limit: EXPORT_PAGE_ROWS });
        if (!Array.isArray(page)) throw new BackupError('BACKUP_EXPORT_MISMATCH', 'Resposta inesperada do servidor.');
        rows.push(...page);
        done += page.length;
        onProgress?.({ phase: e.entity, done, total });
        if (e.single || page.length < EXPORT_PAGE_ROWS) break;
        after = String(page[page.length - 1].id);
      }
      wire[e.entity] = rows;
    }
    const fp = await fingerprintWire(kind, wire);
    return { historyId, wire, fp, expected: begin.fingerprint as string, counts };
  } catch (e) {
    await rpc('backup_export_finish', { p_history: historyId, p_ok: false, p_file_size: 0, p_encrypted: false, p_client_fingerprint: '' }).catch(() => undefined);
    throw e;
  }
}

/** Reads everything and builds the backup. Call finishExport() once the file exists. */
export async function exportBackup(rpc: Rpc, opts: { kind: BackupKind; purpose?: 'manual' | 'safety'; onProgress?: Progress; now?: Date }): Promise<ExportResult> {
  const t0 = now();
  const purpose = opts.purpose ?? 'manual';
  try {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const r = await readOnce(rpc, opts.kind, purpose, opts.onProgress);
      if (r.fp.fingerprint !== r.expected) {
        // Data changed between the first fingerprint and the last page: discard and read again.
        await rpc('backup_export_finish', { p_history: r.historyId, p_ok: false, p_file_size: 0, p_encrypted: false, p_client_fingerprint: '' }).catch(() => undefined);
        continue;
      }
      const backup = await buildBackup(opts.kind, r.wire, opts.now ?? new Date());
      return { backup, historyId: r.historyId, fingerprint: r.fp.fingerprint, counts: r.counts, attempts: attempt, durationMs: Math.round(now() - t0) };
    }
    throw new BackupError('BACKUP_EXPORT_CHANGED', 'Os dados foram alterados enquanto a cópia era criada. Tente novamente.');
  } catch (e) { throw toBackupError(e); }
}

/**
 * Confirms the export on the server, which recomputes the fingerprint one last time.
 * Only a "completed" answer means the file may be offered for download.
 */
export async function finishExport(rpc: Rpc, r: { historyId: string; fingerprint: string }, file: { bytes: number; encrypted: boolean }): Promise<void> {
  let res: any;
  try {
    res = await rpc('backup_export_finish', { p_history: r.historyId, p_ok: true, p_file_size: file.bytes, p_encrypted: file.encrypted, p_client_fingerprint: r.fingerprint });
  } catch (e) { throw toBackupError(e); }
  if (res?.status !== 'completed') {
    throw new BackupError('BACKUP_EXPORT_CHANGED', 'Os dados foram alterados enquanto a cópia era criada. Tente novamente.');
  }
}

/** Marks an export as failed (for example when encryption or the download could not be prepared). */
export async function abandonExport(rpc: Rpc, historyId: string): Promise<void> {
  await rpc('backup_export_finish', { p_history: historyId, p_ok: false, p_file_size: 0, p_encrypted: false, p_client_fingerprint: '' }).catch(() => undefined);
}

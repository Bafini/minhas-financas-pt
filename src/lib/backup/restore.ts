/**
 * Restoring a validated backup. The browser only uploads the rows and asks the database to restore;
 * every rule (ownership, mode, recent sign-in, unchanged data, reconciliation) is enforced by the
 * database inside one transaction. Works with any "rpc" function, like export.ts.
 */
import { BackupError, toBackupError } from './errors';
import { Progress, Rpc } from './export';
import { fingerprintData } from './fingerprint';
import { STAGE_CHUNK_BYTES, STAGE_CHUNK_ROWS } from './limits';
import { Backup, WireRow, entitiesFor, toWire } from './schema';
import { RestoreMode } from './validate';

export interface RestoreReport {
  mode: RestoreMode;
  kind: 'full' | 'config';
  restored_at: string;
  counts: Record<string, number>;
  fingerprint: string;
  ids_preserved: number;
  ids_regenerated: number;
  total_groups_compared: number;
  totals: { currency: string | null; group: string; total: string; count: number }[];
  timings_ms: Record<string, number>;
}
export interface RestoreResult { report: RestoreReport; uploadMs: number; commitMs: number; chunks: number }

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Splits rows so that no request exceeds the row cap or the size budget. */
export function chunkRows(rows: WireRow[], maxRows = STAGE_CHUNK_ROWS, maxBytes = STAGE_CHUNK_BYTES): WireRow[][] {
  const out: WireRow[][] = [];
  let cur: WireRow[] = [], size = 0;
  for (const r of rows) {
    const s = JSON.stringify(r).length;
    if (cur.length && (cur.length >= maxRows || size + s > maxBytes)) { out.push(cur); cur = []; size = 0; }
    cur.push(r); size += s;
  }
  if (cur.length) out.push(cur);
  return out;
}

export async function restoreBackup(rpc: Rpc, backup: Backup, opts: { mode: RestoreMode; safetyBackupId?: string | null; onProgress?: Progress }): Promise<RestoreResult> {
  const kind = backup.metadata.backup_type;
  let operationId: string | null = null;
  let committing = false;
  try {
    const expected = await fingerprintData(kind, backup.data);
    if (expected.fingerprint !== backup.metadata.source_fingerprint) {
      throw new BackupError('BACKUP_PAYLOAD_MISMATCH', 'A cópia não corresponde à sua impressão digital. Valide o ficheiro novamente.');
    }
    const begin = await rpc('backup_restore_begin', { p_mode: opts.mode, p_kind: kind, p_safety_backup: opts.safetyBackupId ?? null });
    operationId = begin.operation_id;

    const t0 = now();
    const total = Object.values(expected.counts).reduce((a, b) => a + b, 0);
    let done = 0, chunks = 0;
    for (const e of entitiesFor(kind)) {
      const wire = (backup.data[e.entity] ?? []).map(r => toWire(e, r));
      const parts = chunkRows(wire);
      for (let i = 0; i < parts.length; i++) {
        await rpc('backup_restore_stage', { p_operation: operationId, p_entity: e.entity, p_chunk: i, p_rows: parts[i] });
        done += parts[i].length; chunks++;
        opts.onProgress?.({ phase: e.entity, done, total });
      }
    }
    // From here on the upload is frozen; the database returns the fingerprint of what it received.
    const sealed = await rpc('backup_restore_seal', { p_operation: operationId });
    if (sealed.payload_hash !== expected.fingerprint) {
      throw new BackupError('BACKUP_PAYLOAD_MISMATCH', 'Os dados recebidos pelo servidor não correspondem à cópia validada. Nada foi alterado.');
    }
    const uploadMs = Math.round(now() - t0);

    opts.onProgress?.({ phase: 'commit', done: total, total });
    const t1 = now();
    committing = true;
    let report: RestoreReport;
    try {
      report = await rpc('backup_restore_commit', { p_operation: operationId, p_payload_hash: expected.fingerprint });
    } catch (e) {
      const err = toBackupError(e);
      if (err.code !== 'BACKUP_NETWORK' && err.code !== 'BACKUP_UNKNOWN') throw err;
      // The answer was lost, not necessarily the restore: ask the database what happened.
      report = await waitForOutcome(rpc, operationId!, err);
    }
    return { report, uploadMs, commitMs: Math.round(now() - t1), chunks };
  } catch (e) {
    const err = toBackupError(e);
    // Separate request, separate transaction: removes the uploaded rows even though the restore rolled back.
    if (operationId && !(committing && err.code === 'BACKUP_OUTCOME_UNKNOWN')) {
      await rpc('backup_restore_cancel', { p_operation: operationId }).catch(() => undefined);
    }
    throw err;
  }
}

async function waitForOutcome(rpc: Rpc, operationId: string, original: BackupError): Promise<RestoreReport> {
  for (let i = 0; i < 20; i++) {
    await sleep(1500);
    let s: any;
    try { s = await rpc('backup_restore_status', { p_operation: operationId }); } catch { continue; }
    if (s?.status === 'committed' && s.report) return s.report as RestoreReport;
    if (s?.status === 'not_found') throw original;
    if (s?.status === 'sealed' && i >= 3) throw original; // rolled back: still sealed, nothing changed
  }
  throw new BackupError('BACKUP_OUTCOME_UNKNOWN', 'Não foi possível confirmar o resultado do restauro. Recarregue a página e verifique os seus dados antes de tentar de novo.');
}

/** Removes anything left on the server from an unfinished restore of this owner. */
export const cancelRestore = (rpc: Rpc, operationId: string | null = null) =>
  rpc('backup_restore_cancel', { p_operation: operationId }).catch(() => false);

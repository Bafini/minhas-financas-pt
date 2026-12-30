/** Supported limits. A backup is only produced when it can also be restored within them. */
import { ENTITIES } from './schema';

/** Largest backup file accepted for validation and restore (encrypted or not). */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
/** Largest number of rows per data type (enforced again by the database while staging). */
export const MAX_ROWS_PER_ENTITY = 50_000;
/** Rows per page when reading from the database (database cap: 1,000). */
export const EXPORT_PAGE_ROWS = 1000;
/** Rows per upload request while restoring (database cap: 1,000). */
export const STAGE_CHUNK_ROWS = 500;
/** Upload requests are also split so that one request stays well under the API's body limit. */
export const STAGE_CHUNK_BYTES = 1_000_000;
/** Share of a limit at which a warning is shown. */
export const WARN_RATIO = 0.8;
/** Base64 inside a JSON envelope: 4/3 of the plain size plus a small fixed part. */
export const encryptedSize = (plainBytes: number) => Math.ceil(plainBytes / 3) * 4 + 400;

export interface LimitIssue { level: 'error' | 'warning'; message: string }

const fmtMb = (b: number) => (b / 1024 / 1024).toLocaleString('pt-PT', { maximumFractionDigits: 1 }) + ' MB';

export function checkLimits(counts: Record<string, number>, fileBytes?: number): LimitIssue[] {
  const out: LimitIssue[] = [];
  for (const e of ENTITIES) {
    const n = counts[e.entity] ?? 0;
    if (n > MAX_ROWS_PER_ENTITY) {
      out.push({ level: 'error', message: `${e.entity}: ${n.toLocaleString('pt-PT')} registos excedem o limite suportado de ${MAX_ROWS_PER_ENTITY.toLocaleString('pt-PT')}.` });
    } else if (n > MAX_ROWS_PER_ENTITY * WARN_RATIO) {
      out.push({ level: 'warning', message: `${e.entity}: ${n.toLocaleString('pt-PT')} registos aproximam-se do limite suportado de ${MAX_ROWS_PER_ENTITY.toLocaleString('pt-PT')}.` });
    }
  }
  if (fileBytes !== undefined) {
    if (fileBytes > MAX_FILE_BYTES) {
      out.push({ level: 'error', message: `O ficheiro (${fmtMb(fileBytes)}) excede o limite suportado de ${fmtMb(MAX_FILE_BYTES)}.` });
    } else if (fileBytes > MAX_FILE_BYTES * WARN_RATIO) {
      out.push({ level: 'warning', message: `O ficheiro (${fmtMb(fileBytes)}) aproxima-se do limite suportado de ${fmtMb(MAX_FILE_BYTES)}.` });
    }
  }
  return out;
}

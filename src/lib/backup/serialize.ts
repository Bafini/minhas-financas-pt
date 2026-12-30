/** Building, naming, writing and reading backup files. */
import { canonicalJson, sha256Hex, utf8 } from './canonical';
import { decryptEnvelope, encryptBytes, isEnvelope, parseEnvelope } from './crypto';
import { fingerprintWire } from './fingerprint';
import { computeTotals } from './reconcile';
import {
  APPLICATION, BACKUP_VERSION, Backup, BackupData, BackupKind, EXCLUSIONS, SCHEMA_VERSION, WireRow,
  entitiesFor, fromWire,
} from './schema';

export class BackupFileError extends Error {}
export class PasswordRequiredError extends Error {
  constructor() { super('Esta cópia está cifrada: indique a palavra-passe.'); }
}

/** SHA-256 over the canonical form of everything except the checksum itself. */
export async function computeChecksum(backup: { metadata: Record<string, unknown>; data: unknown }): Promise<string> {
  const { checksum: _omit, ...metadata } = backup.metadata;
  return sha256Hex(canonicalJson({ metadata, data: backup.data }));
}

export async function buildBackup(kind: BackupKind, wire: Record<string, WireRow[]>, createdAt: Date): Promise<Backup> {
  const data: BackupData = {};
  const record_counts: Record<string, number> = {};
  for (const e of entitiesFor(kind)) {
    const rows = (wire[e.entity] ?? []).map(r => fromWire(e, r));
    if (!e.single) rows.sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
    data[e.entity] = rows;
    record_counts[e.entity] = rows.length;
  }
  const fp = await fingerprintWire(kind, wire);
  const metadata: any = {
    application: APPLICATION,
    backup_version: BACKUP_VERSION,
    schema_version: SCHEMA_VERSION,
    backup_type: kind,
    created_at: createdAt.toISOString(),
    record_counts,
    financial_totals: kind === 'full' ? await computeTotals(data.transactions ?? []) : null,
    source_fingerprint: fp.fingerprint,
    exclusions: EXCLUSIONS,
  };
  metadata.checksum = {
    algorithm: 'SHA-256', canonicalization: 'sorted-keys-json-v1',
    value: await computeChecksum({ metadata, data }),
  };
  return { metadata, data };
}

const pad = (n: number) => String(n).padStart(2, '0');
/** minhas-financas-completo-YYYY-MM-DD-HHmmss.json (UTC), with .enc added when encrypted. */
export function backupFileName(kind: BackupKind, createdAt: Date, encrypted: boolean): string {
  const d = createdAt;
  const stamp = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
  return `minhas-financas-${kind === 'full' ? 'completo' : 'configuracao'}-${stamp}.json${encrypted ? '.enc' : ''}`;
}

export interface SerializedBackup { bytes: Uint8Array; encrypted: boolean; fileName: string; plainBytes: number }

export async function serializeBackup(backup: Backup, password: string | null): Promise<SerializedBackup> {
  const plain = utf8(JSON.stringify(backup));
  const createdAt = new Date(backup.metadata.created_at);
  const kind = backup.metadata.backup_type;
  if (!password) {
    return { bytes: plain, encrypted: false, fileName: backupFileName(kind, createdAt, false), plainBytes: plain.length };
  }
  const envelope = await encryptBytes(plain, password);
  return { bytes: utf8(JSON.stringify(envelope)), encrypted: true, fileName: backupFileName(kind, createdAt, true), plainBytes: plain.length };
}

function parseJson(bytes: Uint8Array): unknown {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new BackupFileError('O ficheiro não é texto válido (UTF-8).'); }
  try { return JSON.parse(text); }
  catch { throw new BackupFileError('O ficheiro não é uma cópia de segurança válida (JSON inválido).'); }
}

export function isEncryptedFile(bytes: Uint8Array): boolean {
  try { return isEnvelope(parseJson(bytes)); } catch { return false; }
}

/** File bytes -> the raw (not yet validated) backup object. Decrypts locally when needed. */
export async function readBackupFile(bytes: Uint8Array, password?: string | null): Promise<{ raw: unknown; encrypted: boolean }> {
  const first = parseJson(bytes);
  if (!isEnvelope(first)) return { raw: first, encrypted: false };
  if (!password) throw new PasswordRequiredError();
  const plain = await decryptEnvelope(parseEnvelope(first), password);
  return { raw: parseJson(plain), encrypted: true };
}

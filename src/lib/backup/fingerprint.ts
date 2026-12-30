/**
 * Fingerprint of a dataset, identical to backup_private.fingerprint() in the database:
 * per entity, SHA-256 of the canonical rows (ordered by id, joined by a newline);
 * overall, SHA-256 of the lines "entity:count:hash".
 */
import { canonicalJson, sha256Hex } from './canonical';
import { BackupData, BackupKind, EntityDef, WireRow, entitiesFor, toWire } from './schema';

export interface Fingerprint { fingerprint: string; counts: Record<string, number>; hashes: Record<string, string> }

const byId = (a: WireRow, b: WireRow) => {
  const x = String(a.id ?? ''), y = String(b.id ?? '');
  return x < y ? -1 : x > y ? 1 : 0;
};

export async function entityHash(e: EntityDef, wireRows: WireRow[]): Promise<string> {
  const rows = e.single ? wireRows : [...wireRows].sort(byId);
  return sha256Hex(rows.map(r => canonicalJson(r)).join('\n'));
}

export async function fingerprintWire(kind: BackupKind, wire: Record<string, WireRow[]>): Promise<Fingerprint> {
  const lines: string[] = [];
  const counts: Record<string, number> = {};
  const hashes: Record<string, string> = {};
  for (const e of entitiesFor(kind)) {
    const rows = wire[e.entity] ?? [];
    const h = await entityHash(e, rows);
    counts[e.entity] = rows.length;
    hashes[e.entity] = h;
    lines.push(`${e.entity}:${rows.length}:${h}`);
  }
  return { fingerprint: await sha256Hex(lines.join('\n')), counts, hashes };
}

export function dataToWire(kind: BackupKind, data: BackupData): Record<string, WireRow[]> {
  const out: Record<string, WireRow[]> = {};
  for (const e of entitiesFor(kind)) out[e.entity] = (data[e.entity] ?? []).map(r => toWire(e, r));
  return out;
}

export const fingerprintData = (kind: BackupKind, data: BackupData) => fingerprintWire(kind, dataToWire(kind, data));

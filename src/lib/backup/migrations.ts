/**
 * Format versions. A file from a newer major or minor version is refused; older supported versions
 * are upgraded step by step through MIGRATIONS (none are needed yet: 1.0.0 is the first format).
 */
import { BACKUP_VERSION } from './schema';

export class UnsupportedVersionError extends Error {}

type Migration = { from: string; to: string; apply: (backup: any) => any };
export const MIGRATIONS: Migration[] = [];

const parse = (v: string) => v.split('.').map(n => Number(n));
export function compareVersions(a: string, b: string): number {
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0) ? -1 : 1;
  return 0;
}

export function migrateToCurrent(raw: any): any {
  const version = raw?.metadata?.backup_version;
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new UnsupportedVersionError('O ficheiro não indica uma versão de cópia válida.');
  }
  const [maj, min] = parse(version), [curMaj, curMin] = parse(BACKUP_VERSION);
  if (maj > curMaj || (maj === curMaj && min > curMin)) {
    throw new UnsupportedVersionError(`Esta cópia usa a versão ${version}, mais recente do que a suportada (${BACKUP_VERSION}). Atualize a aplicação antes de a restaurar.`);
  }
  let current = raw;
  let guard = 0;
  while (compareVersions(current.metadata.backup_version, BACKUP_VERSION) < 0 && guard++ < 50) {
    const step = MIGRATIONS.find(m => m.from === current.metadata.backup_version);
    if (!step) {
      // Same major and minor, older patch: the format is identical.
      const [cMaj, cMin] = parse(current.metadata.backup_version);
      if (cMaj === curMaj && cMin === curMin) break;
      throw new UnsupportedVersionError(`A versão ${current.metadata.backup_version} desta cópia já não é suportada.`);
    }
    current = step.apply(current);
  }
  return current;
}

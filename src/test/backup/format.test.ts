// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  BACKUP_VERSION, ENTITIES, PBKDF2_ITERATIONS, WrongPasswordError, PasswordRequiredError, UnsupportedVersionError,
  backupFileName, buildBackup, canonicalJson, checkLimits, chunkRows, computeChecksum, computeTotals, encryptedSize,
  fromCents, isEncryptedFile, migrateToCurrent, readBackupFile, restoreBlockers, serializeBackup, sha256Hex, toCents,
  toWire, validateBackup, MAX_FILE_BYTES, MAX_ROWS_PER_ENTITY, Backup, WireRow, entityByName,
} from '@/lib/backup';

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TS = '2024-01-02T03:04:05.123456+00:00';

function tx(n: number, over: Record<string, unknown> = {}): WireRow {
  const e = entityByName('transactions')!;
  const base: Record<string, unknown> = Object.fromEntries(e.cols.map(c => [c.name, null]));
  Object.assign(base, {
    id: ID(1000 + n), date: '2024-03-15', amount: '12.50', macro_group: 'Despesas', category_id: ID(1), subcategory_id: ID(2),
    is_duplicate: false, is_recurring: false, is_extraordinary: false, exclude_from_kpis: false, auto_generated: false,
    currency: 'EUR', direction: 'debit', created_at: TS, updated_at: TS, notes: 'Café & pão “ção” 😀',
  }, over);
  return toWire(e, base);
}

function wireFixture(transactions: WireRow[] = [tx(1), tx(2, { amount: '-7.25' }), tx(3, { macro_group: 'Rendimentos', amount: '1000.00', direction: 'credit' })]): Record<string, WireRow[]> {
  const w: Record<string, WireRow[]> = Object.fromEntries(ENTITIES.map(e => [e.entity, []]));
  w.profile = [{ display_name: 'Ção', currency: 'EUR', locale: 'pt-PT', date_format: 'DD/MM/YYYY', categorization_engine: 'legacy' }];
  w.profile_progress = [{ movements_updated_until: null }];
  w.categories = [{ id: ID(1), name: 'Saúde', group_type: 'Despesas', is_active: 'false', sort_order: '3', created_at: TS }];
  w.subcategories = [{ id: ID(2), category_id: ID(1), name: 'Próteses', is_active: 'true', sort_order: '0', created_at: null }];
  w.transactions = transactions;
  return w;
}
const fixture = () => buildBackup('full', wireFixture(), new Date('2026-12-30T14:26:07Z'));
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
async function resign(b: Backup) { b.metadata.checksum.value = await computeChecksum(b); return b; }

describe('canonical form and checksum', () => {
  it('sorts keys by code point, drops whitespace and keeps array order', () => {
    expect(canonicalJson({ b: 1, a: [3, 1, { z: null, y: 'ç' }], 'é': true, Z: 1.5 })).toBe('{"Z":1.5,"a":[3,1,{"y":"ç","z":null}],"b":1,"é":true}');
  });
  it('refuses numbers it cannot write exactly', () => {
    expect(() => canonicalJson({ n: 1e21 })).toThrow();
    expect(() => canonicalJson({ n: 1e-7 })).toThrow();
    expect(() => canonicalJson({ n: NaN })).toThrow();
  });
  it('hashes with SHA-256', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('backup file', () => {
  it('names files by type, UTC time and encryption', () => {
    const d = new Date('2026-12-30T14:26:07Z');
    expect(backupFileName('full', d, false)).toBe('minhas-financas-completo-2026-12-30-142607.json');
    expect(backupFileName('config', d, true)).toBe('minhas-financas-configuracao-2026-12-30-142607.json.enc');
  });
  it('keeps types, nulls, booleans, accents and decimal strings exactly', async () => {
    const b = await fixture();
    expect(b.metadata.application).toBe('Minhas Finanças');
    expect(b.metadata.backup_version).toBe(BACKUP_VERSION);
    expect(b.data.categories[0]).toEqual({ id: ID(1), name: 'Saúde', group_type: 'Despesas', is_active: false, sort_order: 3, created_at: TS });
    expect(b.data.subcategories[0].created_at).toBeNull();
    expect(b.data.transactions[1].amount).toBe('-7.25');
    expect(b.data.transactions[0].notes).toBe('Café & pão “ção” 😀');
    expect(JSON.stringify(b)).not.toMatch(/user_id/);
    const v = await validateBackup(clone(b));
    expect(v.errors).toEqual([]);
    expect(v.ok).toBe(true);
  });
  it('a configuration backup has no financial data and no totals', async () => {
    const w = wireFixture([]);
    const b = await buildBackup('config', w, new Date());
    expect(Object.keys(b.data)).not.toContain('transactions');
    expect(Object.keys(b.data)).not.toContain('imports');
    expect(Object.keys(b.data)).not.toContain('profile_progress');
    expect(b.metadata.financial_totals).toBeNull();
    expect((await validateBackup(clone(b))).ok).toBe(true);
    const smuggled = clone(b); (smuggled.data as any).transactions = [];
    expect((await validateBackup(smuggled)).errors[0].code).toBe('entities');
  });
});

describe('encryption', () => {
  it('round-trips with the right password and hides the content', async () => {
    const b = await fixture();
    const s = await serializeBackup(b, 'palavra-passe-forte');
    expect(s.encrypted).toBe(true);
    expect(s.fileName.endsWith('.json.enc')).toBe(true);
    const text = new TextDecoder().decode(s.bytes);
    expect(text).not.toContain('Saúde');
    expect(text).not.toContain('record_counts');
    const env = JSON.parse(text);
    expect(env.cipher).toBe('AES-256-GCM');
    expect(env.kdf).toMatchObject({ name: 'PBKDF2', hash: 'SHA-256', iterations: PBKDF2_ITERATIONS });
    expect(isEncryptedFile(s.bytes)).toBe(true);
    const { raw, encrypted } = await readBackupFile(s.bytes, 'palavra-passe-forte');
    expect(encrypted).toBe(true);
    expect(raw).toEqual(clone(b));
    expect(s.bytes.length).toBeLessThanOrEqual(encryptedSize(s.plainBytes) + 64);
  });
  it('uses a new salt and IV for every file', async () => {
    const b = await fixture();
    const a = JSON.parse(new TextDecoder().decode((await serializeBackup(b, 'x1234567')).bytes));
    const c = JSON.parse(new TextDecoder().decode((await serializeBackup(b, 'x1234567')).bytes));
    expect(a.kdf.salt).not.toBe(c.kdf.salt);
    expect(a.iv).not.toBe(c.iv);
  });
  it('rejects a wrong password, a missing password and a tampered file', async () => {
    const s = await serializeBackup(await fixture(), 'certa-123');
    await expect(readBackupFile(s.bytes, 'errada-123')).rejects.toBeInstanceOf(WrongPasswordError);
    await expect(readBackupFile(s.bytes, null)).rejects.toBeInstanceOf(PasswordRequiredError);
    const env = JSON.parse(new TextDecoder().decode(s.bytes));
    env.ciphertext = env.ciphertext.slice(0, 40) + (env.ciphertext[40] === 'A' ? 'B' : 'A') + env.ciphertext.slice(41);
    await expect(readBackupFile(new TextEncoder().encode(JSON.stringify(env)), 'certa-123')).rejects.toBeInstanceOf(WrongPasswordError);
  });
});

describe('validation of untrusted files', () => {
  it('rejects files that are not backups', async () => {
    await expect(readBackupFile(new TextEncoder().encode('not json'))).rejects.toThrow(/JSON inválido/);
    expect((await validateBackup([1, 2])).errors[0].code).toBe('structure');
    expect((await validateBackup({ metadata: {}, data: {} })).ok).toBe(false);
  });
  it('detects a changed value through the checksum', async () => {
    const b = clone(await fixture());
    b.data.transactions[0].amount = '99999.00';
    const v = await validateBackup(b);
    expect(v.ok).toBe(false);
    expect(v.errors.map(e => e.code)).toContain('checksum');
  });
  it('still catches a tampered file whose checksum was recomputed', async () => {
    const b = clone(await fixture());
    b.data.transactions[0].amount = '99999.00';
    const v = await validateBackup(await resign(b));
    expect(v.errors.map(e => e.code)).toEqual(expect.arrayContaining(['fingerprint', 'totals']));
  });
  it('rejects unknown fields, wrong types, bad dates, bad amounts and bad enums', async () => {
    const cases: [string, (b: Backup) => void][] = [
      ['unknown field', b => { (b.data.transactions[0] as any).user_id = ID(9); }],
      ['missing field', b => { delete (b.data.transactions[0] as any).notes; }],
      ['amount as number', b => { b.data.transactions[0].amount = 12.5; }],
      ['amount with 3 decimals', b => { b.data.transactions[0].amount = '1.234'; }],
      ['impossible date', b => { b.data.transactions[0].date = '2024-02-30'; }],
      ['bad group', b => { b.data.transactions[0].macro_group = 'Outros'; }],
      ['boolean as text', b => { b.data.categories[0].is_active = 'false'; }],
      ['required null', b => { b.data.categories[0].name = null; }],
      ['sql in id', b => { b.data.categories[0].id = "1'; drop table transactions; --"; }],
    ];
    for (const [name, mutate] of cases) {
      const b = clone(await fixture()); mutate(b);
      const v = await validateBackup(await resign(b));
      expect(v.ok, name).toBe(false);
      expect(v.errors[0].code, name).toBe('fields');
    }
  });
  it('rejects broken relationships and duplicate identifiers', async () => {
    const b = clone(await fixture());
    b.data.transactions[0].category_id = ID(77);
    expect((await validateBackup(await resign(b))).errors.map(e => e.code)).toContain('reference');
    const d = clone(await fixture());
    d.data.transactions[1].id = d.data.transactions[0].id;
    expect((await validateBackup(await resign(d))).errors.map(e => e.code)).toContain('duplicate');
  });
  it('rejects wrong record counts in the metadata', async () => {
    const b = clone(await fixture());
    b.metadata.record_counts.transactions = 99;
    expect((await validateBackup(await resign(b))).errors.map(e => e.code)).toContain('counts');
  });
  it('rejects newer versions and accepts the current one', async () => {
    const b = clone(await fixture());
    expect(() => migrateToCurrent({ metadata: { backup_version: '2.0.0' }, data: {} })).toThrow(UnsupportedVersionError);
    expect(() => migrateToCurrent({ metadata: { backup_version: '1.1.0' }, data: {} })).toThrow(UnsupportedVersionError);
    expect(migrateToCurrent(b)).toBe(b);
    b.metadata.backup_version = '9.0.0';
    const v = await validateBackup(b);
    expect(v.errors[0].code).toBe('version');
    expect(v.errors[0].message).toMatch(/mais recente/);
  });
  it('rejects a backup of another application', async () => {
    const b = clone(await fixture()); b.metadata.application = 'Outra';
    expect((await validateBackup(b)).errors[0].code).toBe('application');
  });
});

describe('limits', () => {
  it('warns near the limits and blocks above them', () => {
    expect(checkLimits({ transactions: 100 })).toEqual([]);
    expect(checkLimits({ transactions: MAX_ROWS_PER_ENTITY * 0.9 })[0].level).toBe('warning');
    expect(checkLimits({ transactions: MAX_ROWS_PER_ENTITY + 1 })[0].level).toBe('error');
    expect(checkLimits({}, MAX_FILE_BYTES + 1)[0].level).toBe('error');
    expect(checkLimits({}, MAX_FILE_BYTES * 0.9)[0].level).toBe('warning');
  });
  it('splits uploads by rows and by size', () => {
    const rows = Array.from({ length: 1201 }, (_, i) => ({ id: String(i), pad: 'x'.repeat(10) }));
    expect(chunkRows(rows, 500, 1e9).map(c => c.length)).toEqual([500, 500, 201]);
    expect(chunkRows(rows, 500, 300).every(c => JSON.stringify(c).length < 400)).toBe(true);
    expect(chunkRows(rows, 500, 300).flat()).toEqual(rows);
  });
});

describe('financial totals', () => {
  it('uses exact cents and keeps the sign of negative amounts', async () => {
    expect(toCents('0.1') + toCents('0.2')).toBe(30n);
    expect(fromCents(toCents('-750.00'))).toBe('-750.00');
    expect(fromCents(toCents('24725.25'))).toBe('24725.25');
    expect(fromCents(-5n)).toBe('-0.05');
    const b = await fixture();
    const t = await computeTotals(b.data.transactions);
    expect(t.raw).toEqual([{ currency: 'EUR', income: '1000.00', expenses: '5.25', investments: '0.00', net: '994.75', count: 3 }]);
    expect(t.first_date).toBe('2024-03-15');
  });
  it('separates raw totals from dashboard totals', async () => {
    const b = await buildBackup('full', wireFixture([tx(1, { amount: '10.00' }), tx(2, { amount: '5.00', exclude_from_kpis: true }), tx(3, { amount: '2.00', is_duplicate: true })]), new Date());
    const t = b.metadata.financial_totals as any;
    expect(t.raw[0].expenses).toBe('17.00');
    expect(t.kpi_adjusted[0].expenses).toBe('10.00');
  });
  it('sums many small amounts without drift', async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => tx(i, { amount: '0.10' }));
    const b = await buildBackup('full', wireFixture(rows), new Date());
    expect((b.metadata.financial_totals as any).raw[0].expenses).toBe('100.00');
  });
});

describe('restore blockers', () => {
  const state = (over: any = {}) => ({ counts: {}, custom_categories: 0, fresh: true, unsupported: [], ...over });
  it('allows a fresh account and explains what blocks the others', () => {
    expect(restoreBlockers('full', state())).toEqual({ fresh: [], replace: [] });
    const used = restoreBlockers('full', state({ fresh: false, counts: { transactions: 3 } }));
    expect(used.fresh[0]).toMatch(/já tem dados/);
    expect(used.replace).toEqual([]);
    expect(restoreBlockers('config', state()).replace[0]).toMatch(/conta nova/);
    expect(restoreBlockers('full', state({ fresh: false, custom_categories: 2 })).fresh[0]).toMatch(/2 categorias/);
  });
});

/**
 * Financial totals of a backup, in exact integer cents (no floating point).
 * Amounts keep their sign: a negative movement stays negative inside its own group.
 */
import { canonicalJson, sha256Hex } from './canonical';
import { FileRow } from './schema';

const NONE = '';

/** "12.5" -> 1250n. Accepts only what the database's numeric(12,2) holds. */
export function toCents(amount: string): bigint {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(amount);
  if (!m) throw new Error(`Valor monetário inválido: ${amount}`);
  const cents = BigInt(m[2]) * 100n + BigInt((m[3] ?? '').padEnd(2, '0') || '0');
  return m[1] ? -cents : cents;
}

export function fromCents(cents: bigint): string {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  return `${neg ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

export interface CurrencyTotals { currency: string; income: string; expenses: string; investments: string; net: string; count: number }
export interface YearTotals { year: string; currency: string; group: string; total: string; count: number }
export interface FinancialTotals {
  transaction_count: number;
  first_date: string | null;
  last_date: string | null;
  /** Every movement in the file. */
  raw: CurrencyTotals[];
  /** As the dashboards count: without duplicates and without movements left out of the KPIs. */
  kpi_adjusted: CurrencyTotals[];
  by_year: YearTotals[];
  /** SHA-256 of the full breakdown by month, currency, bank, category, direction and group. */
  breakdown_hash: string;
  breakdown_groups: number;
}

/** The dashboards' own rule (src/lib/insights.ts `eligible`, plus the duplicate filter of src/lib/queries.ts). */
export const countsForKpis = (t: FileRow) => !t.exclude_from_kpis && !t.is_duplicate;

function byCurrency(rows: FileRow[]): CurrencyTotals[] {
  const map = new Map<string, { income: bigint; expenses: bigint; investments: bigint; count: number }>();
  for (const t of rows) {
    const cur = (t.currency as string | null) ?? NONE;
    const acc = map.get(cur) ?? { income: 0n, expenses: 0n, investments: 0n, count: 0 };
    const cents = toCents(t.amount as string);
    if (t.macro_group === 'Rendimentos') acc.income += cents;
    else if (t.macro_group === 'Investimentos') acc.investments += cents;
    else acc.expenses += cents;
    acc.count++;
    map.set(cur, acc);
  }
  return [...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([currency, a]) => ({
    currency, income: fromCents(a.income), expenses: fromCents(a.expenses), investments: fromCents(a.investments),
    // Same definition as the dashboard's "saldo líquido".
    net: fromCents(a.income - a.expenses - a.investments), count: a.count,
  }));
}

export interface BreakdownRow { month: string; currency: string; bank: string; category: string; direction: string; group: string; total: string; count: number }

export function breakdown(rows: FileRow[]): BreakdownRow[] {
  const map = new Map<string, { key: string[]; total: bigint; count: number }>();
  for (const t of rows) {
    const key = [String(t.date).slice(0, 7), (t.currency as string) ?? NONE, (t.bank_source as string) ?? NONE,
      (t.category_id as string) ?? NONE, (t.direction as string) ?? NONE, String(t.macro_group)];
    const k = key.join('\u0000');
    const acc = map.get(k) ?? { key, total: 0n, count: 0 };
    acc.total += toCents(t.amount as string);
    acc.count++;
    map.set(k, acc);
  }
  return [...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, a]) => ({
    month: a.key[0], currency: a.key[1], bank: a.key[2], category: a.key[3], direction: a.key[4], group: a.key[5],
    total: fromCents(a.total), count: a.count,
  }));
}

export async function computeTotals(transactions: FileRow[]): Promise<FinancialTotals> {
  const dates = transactions.map(t => String(t.date)).sort();
  const years = new Map<string, { year: string; currency: string; group: string; total: bigint; count: number }>();
  for (const t of transactions) {
    const year = String(t.date).slice(0, 4), currency = (t.currency as string) ?? NONE, group = String(t.macro_group);
    const k = `${year}\u0000${currency}\u0000${group}`;
    const acc = years.get(k) ?? { year, currency, group, total: 0n, count: 0 };
    acc.total += toCents(t.amount as string);
    acc.count++;
    years.set(k, acc);
  }
  const rows = breakdown(transactions);
  return {
    transaction_count: transactions.length,
    first_date: dates[0] ?? null,
    last_date: dates[dates.length - 1] ?? null,
    raw: byCurrency(transactions),
    kpi_adjusted: byCurrency(transactions.filter(countsForKpis)),
    by_year: [...years.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, a]) => ({ year: a.year, currency: a.currency, group: a.group, total: fromCents(a.total), count: a.count })),
    breakdown_hash: await sha256Hex(canonicalJson(rows)),
    breakdown_groups: rows.length,
  };
}

import { calculateSummary, MacroGroup } from './calculations';

export interface InsightTxn {
  id: string; date: string; amount: number; macro_group: MacroGroup;
  category_id?: string | null; subcategory_id?: string | null;
  event_label?: string | null; notes?: string | null; exclude_from_kpis?: boolean | null;
}
export interface NameMaps { categories: Record<string, string>; subcategories: Record<string, string> }
export interface Ranking { id: string; name: string; total: number; previous: number; share: number; delta: number; percentage: number | null }
export const eligible = (rows: InsightTxn[]) => rows.filter(t => !t.exclude_from_kpis);
export function comparableEnd(date: string, year: number) {
  const month = Number(date.slice(5, 7));
  const day = Math.min(Number(date.slice(8, 10)), new Date(year, month, 0).getDate());
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
export function latestDate(rows: InsightTxn[]) { return rows.reduce((last, t) => t.date > last ? t.date : last, ''); }
export function rankExpenses(current: InsightTxn[], previous: InsightTxn[], names: Record<string, string>, field: 'category_id' | 'subcategory_id' = 'category_id', parent?: string): Ranking[] {
  const totals = (rows: InsightTxn[]) => {
    const map: Record<string, number> = {};
    eligible(rows).filter(t => t.macro_group === 'Despesas' && (parent === undefined || (t.category_id || 'uncategorized') === parent)).forEach(t => {
      const id = t[field] || 'uncategorized'; map[id] = (map[id] || 0) + Number(t.amount);
    });
    return map;
  };
  const a = totals(current), b = totals(previous), total = Object.values(a).reduce((s, n) => s + n, 0);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].map(id => ({ id, name: names[id] || (field === 'category_id' ? 'Sem categoria' : 'Sem subcategoria'), total: a[id] || 0, previous: b[id] || 0, share: total ? (a[id] || 0) / total * 100 : 0, delta: (a[id] || 0) - (b[id] || 0), percentage: b[id] ? ((a[id] || 0) - b[id]) / b[id] * 100 : null })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}
export function getMovers(rows: Ranking[]) {
  return { rises: rows.filter(r => r.delta > 0).sort((a,b) => b.delta - a.delta).slice(0,3), falls: rows.filter(r => r.delta < 0).sort((a,b) => a.delta - b.delta).slice(0,3) };
}
export function monthlySeries(rows: InsightTxn[], start: string, end: string, topIds: string[] = []) {
  const months: Record<string, any> = {};
  const first = new Date(`${start.slice(0,7)}-01T12:00:00`), last = end.slice(0,7);
  for (let d = first; `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}` <= last; d.setMonth(d.getMonth()+1)) {
    const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
    months[key] = { key, label: d.toLocaleDateString('pt-PT', { month:'short', ...(start.slice(0,4) !== end.slice(0,4) ? {year:'2-digit'} : {}) }), rendimentos:0, despesas:0, investimentos:0, other:0, count:0, ...Object.fromEntries(topIds.map((_,i)=>[`cat${i}`,0])) };
  }
  eligible(rows).forEach(t => {
    const m = months[t.date.slice(0,7)]; if (!m) return;
    m.count++; m[t.macro_group === 'Rendimentos' ? 'rendimentos' : t.macro_group === 'Investimentos' ? 'investimentos' : 'despesas'] += Number(t.amount);
    if (t.macro_group === 'Despesas') { const i = topIds.indexOf(t.category_id || 'uncategorized'); m[i < 0 ? 'other' : `cat${i}`] += Number(t.amount); }
  });
  return Object.values(months);
}
export function yearHighlights(rows: InsightTxn[], year: number) {
  const data = eligible(rows), months = monthlySeries(data, `${year}-01-01`, `${year}-12-31`).filter(m => m.count > 0);
  const byExpense = [...months].sort((a,b) => b.despesas-a.despesas);
  const events: Record<string, number> = {};
  data.filter(t => t.macro_group==='Despesas' && t.event_label).forEach(t => { events[t.event_label!] = (events[t.event_label!] || 0) + Number(t.amount); });
  return { months, expensive:byExpense[0], cheapest:byExpense[byExpense.length-1], average: months.length ? calculateSummary(data).despesas/months.length : 0,
    bestSavings:[...months].sort((a,b) => (b.rendimentos-b.despesas)-(a.rendimentos-a.despesas))[0],
    largest:data.filter(t => t.macro_group==='Despesas').sort((a,b) => Number(b.amount)-Number(a.amount)).slice(0,5),
    events:Object.entries(events).map(([name,total])=>({name,total})).sort((a,b)=>b.total-a.total).slice(0,5) };
}
export function movementLink(start: string, end: string, category?: string, subcategory?: string) {
  const p = new URLSearchParams({start, end, group:'Despesas', insight:'1'});
  if (category) p.set('category',category); if (subcategory) p.set('subcategory',subcategory);
  return `/movimentos?${p}`;
}

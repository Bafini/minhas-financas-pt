import { describe, it, expect } from 'vitest';
import { rankExpenses, comparableEnd, yearHighlights, monthlySeries, getMovers, movementLink, InsightTxn } from '@/lib/insights';
const tx=(amount:number, category_id='a', overrides:Partial<InsightTxn>={}):InsightTxn=>({id:String(amount),date:'2026-01-10',amount,macro_group:'Despesas',category_id,subcategory_id:'s',...overrides});
describe('dashboard insights',()=>{
  it('ranks categories by amount and their shares total 100%',()=>{
    const rows=rankExpenses([tx(25,'a'),tx(75,'b')],[],{a:'A',b:'B'});
    expect(rows.map(r=>r.id)).toEqual(['b','a']); expect(rows.reduce((s,r)=>s+r.share,0)).toBe(100);expect(rows[0].share).toBe(75);
  });
  it('keeps event expenses but excludes movements outside KPIs',()=>{
    const rows=rankExpenses([tx(20,'a',{event_label:'Trip'}),tx(90,'b',{exclude_from_kpis:true})],[],{});
    expect(rows).toHaveLength(1);expect(rows[0].total).toBe(20);
  });
  it('uses the category total as denominator when drilling into subcategories',()=>{
    const rows=rankExpenses([tx(20,'a',{subcategory_id:'s'}),tx(80,'a',{subcategory_id:'t'}),tx(100,'b')],[],{},'subcategory_id','a');
    expect(rows[0].share).toBe(80);expect(rows.map(r=>r.id)).toEqual(['t','s']);
  });
  it('includes vanished categories among the biggest falls and labels new baselines as null',()=>{
    const rows=rankExpenses([tx(20,'new')],[tx(50,'old')],{});const movers=getMovers(rows);
    expect(movers.falls[0].delta).toBe(-50); expect(movers.rises[0].percentage).toBeNull();
  });
  it('caps comparisons to the last recorded day and clamps leap days',()=>{
    expect(comparableEnd('2026-12-29',2025)).toBe('2025-12-29');expect(comparableEnd('2024-02-29',2023)).toBe('2023-02-28');
  });
  it('averages using months with movements rather than 12 calendar months',()=>{
    const h=yearHighlights([tx(20),tx(40,'a',{date:'2026-03-10'}),tx(100,'a',{date:'2026-02-10',macro_group:'Rendimentos'})],2026);
    expect(h.average).toBe(20);expect(h.months).toHaveLength(3);expect(h.expensive.key).toBe('2026-03');expect(h.cheapest.key).toBe('2026-02');
  });
  it('monthly category split reconciles with all expenses and separates years',()=>{
    const rows=[tx(20),tx(80,'b'),tx(50,'a',{date:'2025-01-01'}),tx(500,'a',{exclude_from_kpis:true})];
    const months=monthlySeries(rows,'2025-01-01','2026-01-31',['a']);expect(months).toHaveLength(13);expect(months[12].cat0+months[12].other).toBe(months[12].despesas);expect(months[12].despesas).toBe(100);expect(months[0].despesas).toBe(50);
  });
  it('year moments include the largest expenses and sum only expense events',()=>{
    const h=yearHighlights([tx(20,'a',{event_label:'Trip'}),tx(50,'a',{event_label:'Trip'}),tx(100,'a',{macro_group:'Rendimentos',event_label:'Trip'})],2026);
    expect(h.events).toEqual([{name:'Trip',total:70}]);expect(h.largest[0].amount).toBe(50);expect(h.bestSavings.rendimentos-h.bestSavings.despesas).toBe(30);
  });
  it('empty data yields no invented highlight',()=>{const h=yearHighlights([],2026);expect(h.average).toBe(0);expect(h.expensive).toBeUndefined();expect(h.bestSavings).toBeUndefined();});
  it('movement links encode date and category filters, including unclassified movements',()=>{
    const url=new URL(movementLink('2026-01-01','2026-12-29','uncategorized','s'),'http://localhost');expect(url.searchParams.get('category')).toBe('uncategorized');expect(url.searchParams.get('end')).toBe('2026-12-29');expect(url.searchParams.get('insight')).toBe('1');
  });
});

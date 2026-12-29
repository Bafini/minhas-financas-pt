import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { calculateSummary } from '@/lib/calculations';
import { formatCurrency, formatDate } from '@/lib/formatters';
import KPICard from '@/components/finance/KPICard';
import PeriodFilter, { PeriodFilterState, PeriodPreset, getDateRange } from '@/components/finance/PeriodFilter';
import { TrendingUp, TrendingDown, PiggyBank, Wallet, ArrowUpRight } from 'lucide-react';
import SankeyFlowChart from '@/components/finance/SankeyFlowChart';
import CategoryBreakdown from '@/components/finance/CategoryBreakdown';
import MoversList from '@/components/finance/MoversList';
import MonthlyChart from '@/components/finance/MonthlyChart';
import { useInsightRows, useInsightNames } from '@/hooks/use-insight-data';
import { comparableEnd, latestDate } from '@/lib/insights';
import { Button } from '@/components/ui/button';

export default function Dashboard() {
  const [params,setParams]=useSearchParams(); const now=new Date();
  const preset=params.get('period') || 'YTD';
  const period:PeriodFilterState={preset:(['YTD','QTD','STD','MTD','year','custom'].includes(preset)?preset:'YTD') as PeriodPreset,year:Number(params.get('year'))||now.getFullYear(),compareYear:Number(params.get('compare'))||(Number(params.get('year'))||now.getFullYear())-1,customStart:params.get('start')||undefined,customEnd:params.get('end')||undefined};
  const range=getDateRange(period);
  const current=useInsightRows(range.start,range.end), previous=useInsightRows(range.prevStart,range.prevEnd),names=useInsightNames();
  const rows=current.data||[]; const last=latestDate(rows);
  const prevEnd=last && ['YTD','QTD','STD','MTD'].includes(period.preset)?comparableEnd(last,period.compareYear):range.prevEnd;
  const prev=useMemo(()=>(previous.data||[]).filter(t=>t.date<=prevEnd),[previous.data,prevEnd]);
  const summary=calculateSummary(rows), old=calculateSummary(prev);
  const changePeriod=(v:PeriodFilterState)=>setParams(p=>{p.set('period',v.preset);p.set('year',String(v.year));p.set('compare',String(v.compareYear));if(v.customStart)p.set('start',v.customStart);if(v.customEnd)p.set('end',v.customEnd);return p;});
  return <div className="space-y-6">
    <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between"><div><h1 className="text-2xl font-bold tracking-tight">Dashboard</h1><p className="mt-1 text-sm text-muted-foreground">{formatDate(range.start)} a {formatDate(range.end)} · comparação com {period.compareYear}</p></div><PeriodFilter value={period} onChange={changePeriod}/></div>
    <Link to={`/resumo-ano?year=${period.year}`} className="flex items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 p-4 transition-colors hover:bg-primary/10"><div><p className="text-sm font-semibold">O seu {period.year}, em perspetiva</p><p className="mt-1 text-xs text-muted-foreground">Descubra os destaques e a história do ano no Resumo do Ano.</p></div><ArrowUpRight className="h-5 w-5 shrink-0 text-primary"/></Link>
    {current.isLoading||previous.isLoading||names.isLoading?<p role="status" className="py-20 text-center text-muted-foreground">A carregar...</p>:current.isError||previous.isError||names.isError?<div role="alert">Não foi possível carregar os dados. <Button variant="outline" onClick={()=>{current.refetch();previous.refetch();names.refetch();}}>Tentar novamente</Button></div>:<>
      {!rows.length && <p className="rounded-lg bg-muted p-4 text-sm">Sem movimentos neste período. Escolha outro ano ou período.</p>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><KPICard title="Rendimentos" value={summary.rendimentos} previousValue={old.rendimentos} icon={TrendingUp} variant="income"/><KPICard title="Despesas" value={summary.despesas} previousValue={old.despesas} icon={TrendingDown} variant="expense"/><KPICard title="Investimentos" value={summary.investimentos} previousValue={old.investimentos} icon={PiggyBank} variant="investment"/><KPICard title="Saldo Líquido" value={summary.saldoLiquido} previousValue={old.saldoLiquido} icon={Wallet} tooltip="Rendimentos menos despesas e investimentos."/></div>
      <div className="grid gap-4 rounded-xl border bg-card/50 px-5 py-4 sm:grid-cols-3"><div title="(Rendimentos − despesas − investimentos) ÷ rendimentos × 100"><p className="text-xs text-muted-foreground">Taxa de Poupança</p><p className="financial-value mt-1 font-semibold tabular-nums">{summary.taxaPoupanca.toFixed(1)}%</p></div><div title="Investimentos ÷ rendimentos × 100"><p className="text-xs text-muted-foreground">Taxa de Investimento</p><p className="financial-value mt-1 font-semibold tabular-nums">{summary.taxaInvestimento.toFixed(1)}%</p></div><div title="Rendimentos menos despesas, antes de investir"><p className="text-xs text-muted-foreground">Poupança Líquida</p><p className="financial-value mt-1 font-semibold tabular-nums">{formatCurrency(summary.poupancaLiquida)}</p></div></div>
      {last && <p className="text-xs text-muted-foreground">Último movimento: {formatDate(last)}. Comparação até {formatDate(prevEnd)}.</p>}
      <CategoryBreakdown current={rows} previous={prev} maps={names.data!} start={range.start} end={range.end}/>
      <MoversList current={rows} previous={prev} maps={names.data!} start={range.start} end={range.end}/>
      <MonthlyChart rows={rows} maps={names.data!} start={range.start} end={range.end}/>
      <SankeyFlowChart transactions={rows} maps={names.data!}/>
    </>}
  </div>;
}

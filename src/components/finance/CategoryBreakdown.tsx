import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronRight, ArrowUpRight } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { InsightTxn, NameMaps, Ranking, rankExpenses, movementLink } from '@/lib/insights';
import { formatCurrency } from '@/lib/formatters';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { usePrivacy } from '@/contexts/PrivacyContext';

export function Change({ row }: { row: Ranking }) {
  const { hidden } = usePrivacy();
  return <Tooltip><TooltipTrigger asChild><span className={`financial-value text-xs tabular-nums ${row.delta>0?'text-expense':row.delta<0?'text-income':'text-muted-foreground'}`}>{row.delta>0?'+':''}{formatCurrency(row.delta)} · {row.percentage===null?'Novo':`${row.percentage>0?'+':''}${row.percentage.toFixed(1)}%`}</span></TooltipTrigger>{!hidden && <TooltipContent>Anterior: {formatCurrency(row.previous)}. Variação face ao período homólogo; “Novo” significa que não existia despesa anterior.</TooltipContent>}</Tooltip>;
}
export default function CategoryBreakdown({current,previous,maps,start,end,limit}: {current:InsightTxn[];previous:InsightTxn[];maps:NameMaps;start:string;end:string;limit?:number}) {
  const [open,setOpen] = useState<string|null>(null);
  const rows = rankExpenses(current,previous,maps.categories).filter(r=>r.total>0);
  const shown = limit ? rows.slice(0,limit) : rows;
  const top = rows.slice(0,3), topShare=top.reduce((s,r)=>s+r.share,0);
  return <Card className="glass-surface"><CardHeader><CardTitle className="text-base">Para onde foi o dinheiro</CardTitle><p className="text-sm text-muted-foreground">{rows.length ? <>{top.length} categorias representam <span className="financial-value font-medium text-foreground">{topShare.toFixed(1)}%</span> das despesas.</> : 'Sem despesas no período selecionado.'}</p></CardHeader><CardContent className="space-y-1">
    {shown.map((r,i)=><div key={r.id} className="border-b border-border/60 last:border-0">
      <button type="button" aria-expanded={open===r.id} aria-label={`Explorar ${r.name}`} onClick={()=>setOpen(open===r.id?null:r.id)} className="flex w-full items-center gap-3 rounded-md px-1 py-4 text-left transition-colors hover:bg-muted/50">
        <span className="w-5 text-xs tabular-nums text-muted-foreground">{String(i+1).padStart(2,'0')}</span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-baseline justify-between gap-2"><span className="font-medium text-sm">{r.name}</span><span className="financial-value text-sm font-semibold tabular-nums">{formatCurrency(r.total)} <span className="font-normal text-muted-foreground">· {r.share.toFixed(1)}%</span></span></div><div className="financial-value mt-2 h-1.5 rounded-full bg-muted"><div className="h-full rounded-full bg-expense/70" style={{width:`${r.share}%`}} /></div><div className="mt-2"><Change row={r}/></div></div>{open===r.id?<ChevronDown className="h-4 w-4 text-muted-foreground"/>:<ChevronRight className="h-4 w-4 text-muted-foreground"/>}
      </button>
      {open===r.id && <div className="space-y-3 rounded-lg bg-muted/40 p-4 mb-3"><p className="text-xs text-muted-foreground">Peso dentro de {r.name}</p>{rankExpenses(current,previous,maps.subcategories,'subcategory_id',r.id).filter(s=>s.total>0).map(s=><div key={s.id} className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>{s.name}</span><div className="flex flex-wrap items-center gap-3"><span className="financial-value tabular-nums">{formatCurrency(s.total)} · {s.share.toFixed(1)}%</span><Change row={s}/><Link aria-label={`Ver movimentos de ${s.name}`} className="text-primary hover:underline" to={movementLink(start,end,r.id,s.id)}><ArrowUpRight className="h-4 w-4"/></Link></div></div>)}<Link className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline" to={movementLink(start,end,r.id)}>Ver movimentos de {r.name}<ArrowUpRight className="h-4 w-4"/></Link></div>}
    </div>)}
    {limit && rows.length>limit && <p className="pt-3 text-xs text-muted-foreground">As {limit} maiores categorias representam <span className="financial-value">{shown.reduce((s,r)=>s+r.share,0).toFixed(1)}%</span> das despesas. Consulte todas no Dashboard.</p>}
    <p className="pt-3 text-xs text-muted-foreground">Peso = categoria ÷ total de despesas. Inclui despesas com eventos; exclui movimentos duplicados e fora dos indicadores.</p>
  </CardContent></Card>;
}

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { InsightTxn, NameMaps, rankExpenses, getMovers, movementLink } from '@/lib/insights';
import { Link } from 'react-router-dom';
import { Change } from './CategoryBreakdown';
export default function MoversList({current,previous,maps,start,end}: {current:InsightTxn[];previous:InsightTxn[];maps:NameMaps;start:string;end:string}) {
  const render = (field:'category_id'|'subcategory_id') => {
    const movers=getMovers(rankExpenses(current,previous,field==='category_id'?maps.categories:maps.subcategories,field));
    return <div className="grid gap-6 md:grid-cols-2">{(['rises','falls'] as const).map(key=><div key={key}><p className={`mb-3 text-xs font-semibold uppercase tracking-wider ${key==='rises'?'text-expense':'text-income'}`}>{key==='rises'?'Maior aumento':'Maior redução'}</p><div className="space-y-3">{movers[key].length ? movers[key].map(r=><div key={r.id} className="flex flex-wrap items-center justify-between gap-2"><Link className="text-sm hover:underline" to={movementLink(start,end,field==='category_id'?r.id:undefined,field==='subcategory_id'?r.id:undefined)}>{r.name}</Link><Change row={r}/></div>):<p className="text-sm text-muted-foreground">Sem {key==='rises'?'aumentos':'reduções'}.</p>}</div></div>)}</div>;
  };
  return <Card className="glass-surface"><CardHeader><CardTitle className="text-base">O que subiu e o que desceu</CardTitle><p className="text-sm text-muted-foreground">As maiores variações em euros face ao período homólogo.</p></CardHeader><CardContent className="space-y-6">{previous.length ? <><div><h3 className="mb-4 text-sm font-medium">Categorias</h3>{render('category_id')}</div><div className="border-t pt-5"><h3 className="mb-4 text-sm font-medium">Subcategorias</h3>{render('subcategory_id')}</div></>:<p className="text-sm text-muted-foreground">Sem movimentos no período anterior para comparar.</p>}</CardContent></Card>;
}

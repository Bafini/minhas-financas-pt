import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useActiveProfile } from '@/contexts/ActiveProfileContext';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import { InsightTxn, NameMaps } from '@/lib/insights';

// Exact count plus keyset pagination avoids treating a lower API row cap as the end.
async function readRows(userId: string, start: string, end: string, detail: boolean): Promise<InsightTxn[]> {
  const build = () => (detail
    ? supabase.from('transactions').select('id,date,amount,macro_group,category_id,subcategory_id,event_label,notes,exclude_from_kpis')
    : supabase.from('transactions').select('id,date,amount,macro_group,exclude_from_kpis')
  ).eq('user_id',userId).eq('is_duplicate',false).gte('date',start).lte('date',end);
  const countResult = await supabase.from('transactions').select('id',{count:'exact',head:true}).eq('user_id',userId).eq('is_duplicate',false).gte('date',start).lte('date',end);
  if (countResult.error) throw countResult.error;
  const rows: InsightTxn[] = []; let last = '';
  while (rows.length < (countResult.count || 0)) {
    let q = build().order('id').limit(1000); if (last) q = q.gt('id',last);
    const { data,error } = await q;
    if (error) throw error;
    if (!data?.length) throw new Error('Os dados mudaram durante a leitura. Tente novamente.');
    rows.push(...data as unknown as InsightTxn[]); last = data[data.length-1].id;
  }
  return rows;
}
export function useInsightRows(start: string, end: string, detail = true) {
  const { activeUserId } = useActiveProfile();
  return useQuery({queryKey:['insight-rows',activeUserId,start,end,detail], queryFn:()=>readRows(activeUserId,start,end,detail),enabled:!!activeUserId,staleTime:30_000});
}
export function useInsightNames() {
  const { activeUserId } = useActiveProfile();
  return useQuery({queryKey:['insight-names',activeUserId],enabled:!!activeUserId,staleTime:60_000,queryFn:async ():Promise<NameMaps> => {
    const [cats,subs] = await Promise.all([
      fetchAllRows(s=>s.from('categories').select('id,name').eq('user_id',activeUserId)),
      fetchAllRows(s=>s.from('subcategories').select('id,name').eq('user_id',activeUserId)),
    ]);
    return { categories:Object.fromEntries(cats.map(c=>[c.id,c.name])),subcategories:Object.fromEntries(subs.map(s=>[s.id,s.name])) };
  }});
}

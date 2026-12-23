import React, { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { fetchCategories, fetchRecurringRules } from '@/lib/queries';
import {
  ImportRule, RuleTx, describeConditions, fetchEngineMode, fetchImportRules, fetchTransactionsForRules,
} from '@/lib/importRules';
import { analyzeRules, countWins } from '@/lib/categorization/analysis';
import { hasInvalidRegex } from '@/lib/categorization/engine';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AlertTriangle, Ban, Copy, Globe, Loader2, MoreHorizontal, Pencil, Plus, RefreshCw, Sparkles, Trash2, ListChecks } from 'lucide-react';
import { toast } from 'sonner';
import RuleEditorSheet, { RuleEditorState } from './RuleEditorSheet';
import ReclassifyDialog from './ReclassifyDialog';
import MigrationPreview from './MigrationPreview';
import GlobalizeDialog from './GlobalizeDialog';
import { BANK_CHOICES, Pager, PAGE_SIZE, bankLabel, makeCategoryNames, scopeLabel } from './rulesShared';

interface Props { userId: string }

const CategorizationRulesTab: React.FC<Props> = ({ userId }) => {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const filterBank = params.get('rbank') || 'any';
  const filterStatus = params.get('rstatus') || 'any';
  const filterCategory = params.get('rcat') || 'any';
  const filterAccount = params.get('racc') || 'any';
  const search = params.get('rq') || '';
  const page = parseInt(params.get('rpage') || '0', 10) || 0;
  const setFilter = (key: string, value: string) => setParams(prev => {
    const next = new URLSearchParams(prev);
    if (!value || value === 'any') next.delete(key); else next.set(key, value);
    if (key !== 'rpage') next.delete('rpage');
    return next;
  }, { replace: true });

  const rulesQ = useQuery({ queryKey: ['import-rules', userId], queryFn: () => fetchImportRules(userId) });
  const catsQ = useQuery({ queryKey: ['rule-categories', userId], queryFn: () => fetchCategories(userId) });
  const recQ = useQuery({ queryKey: ['rule-recurrings', userId], queryFn: () => fetchRecurringRules(userId).catch(() => []) });
  const modeQ = useQuery({ queryKey: ['engine-mode', userId], queryFn: () => fetchEngineMode(userId) });
  const [countsRequested, setCountsRequested] = useState(false);
  // Movements change outside this tab (imports, manual edits), so they are always read fresh when asked for.
  const txQ = useQuery({ queryKey: ['rule-txs', userId], queryFn: () => fetchTransactionsForRules(userId), enabled: countsRequested, staleTime: 0, refetchOnMount: 'always' });

  const rules = rulesQ.data || [];
  const categories = (catsQ.data as any[]) || [];
  const recurrings = (recQ.data as any[]) || [];
  const mode = modeQ.data || 'legacy';
  const unified = mode === 'unified';

  const loadTransactions = useCallback(
    (): Promise<RuleTx[]> => qc.fetchQuery({ queryKey: ['rule-txs', userId], queryFn: () => fetchTransactionsForRules(userId), staleTime: 0 }),
    [qc, userId]
  );
  const reloadRules = () => qc.invalidateQueries({ queryKey: ['import-rules', userId] });
  const reloadTxs = () => qc.invalidateQueries({ queryKey: ['rule-txs', userId] });

  const categoryName = useMemo(() => makeCategoryNames(categories), [categories]);
  const analysis = useMemo(() => analyzeRules(rules), [rules]);
  const counts = useMemo(() => (countsRequested && txQ.data && !txQ.isFetching ? countWins(rules, txQ.data) : null), [rules, txQ.data, txQ.isFetching, countsRequested]);
  const accounts = useMemo(() => [...new Set(rules.map(r => r.account_ref).filter(Boolean) as string[])].sort(), [rules]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rules.filter(r =>
      (filterBank === 'any' || r.bank_source === filterBank) &&
      (filterAccount === 'any' || r.account_ref === filterAccount) &&
      (filterCategory === 'any' || r.category_id === filterCategory) &&
      (filterStatus === 'any'
        || (filterStatus === 'active' && r.is_active)
        || (filterStatus === 'inactive' && !r.is_active)
        || (filterStatus === 'ignore' && r.rule_type === 'ignore')
        || (filterStatus === 'conflict' && analysis.conflictIds.has(r.id))) &&
      (!q || (r.name || '').toLowerCase().includes(q) || describeConditions(r.conditions).toLowerCase().includes(q))
    );
  }, [rules, filterBank, filterAccount, filterCategory, filterStatus, search, analysis]);
  const pageRows = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const [editor, setEditor] = useState<RuleEditorState>({ open: false, rule: null });
  const [reclassify, setReclassify] = useState<{ open: boolean; ruleId: string | null }>({ open: false, ruleId: null });
  const [migrationOpen, setMigrationOpen] = useState(false);
  const [globalGroup, setGlobalGroup] = useState<ImportRule[] | null>(null);

  const needUnified = () => { toast.info('Ative primeiro o novo motor na pré-visualização da migração'); setMigrationOpen(true); };

  const toggle = async (r: ImportRule) => {
    const { error } = await supabase.from('import_rules').update({ is_active: !r.is_active }).eq('id', r.id);
    if (error) toast.error(error.message);
    reloadRules();
  };
  const remove = async (r: ImportRule) => {
    if (!confirm('Apagar esta regra?')) return;
    const { error } = await supabase.from('import_rules').delete().eq('id', r.id);
    if (error) { toast.error(error.message); return; }
    toast.success('Regra apagada');
    reloadRules();
  };
  const setPriority = async (r: ImportRule, value: string) => {
    const n = parseInt(value, 10);
    if (isNaN(n) || n === r.priority) return;
    const { error } = await supabase.from('import_rules').update({ priority: n }).eq('id', r.id);
    if (error) toast.error(error.message); else toast.success('Prioridade atualizada');
    reloadRules();
  };
  const duplicate = (r: ImportRule) => setEditor({
    open: true, rule: null,
    initial: {
      name: `${r.name || ''} (cópia)`.trim(), rule_type: r.rule_type, is_active: r.is_active, priority: r.priority,
      bank_source: r.bank_source, account_ref: r.account_ref, conditions: r.conditions!, category_id: r.category_id,
      subcategory_id: r.subcategory_id, macro_group: r.macro_group, recurring_rule_id: r.recurring_rule_id,
    },
  });

  return (
    <div className="space-y-4">
      <Card className="glass-surface flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold">Regras de Categorização</h2>
            <Badge variant="outline" data-testid="engine-mode">{unified ? 'Motor unificado ativo' : 'Motor anterior em uso'}</Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            {unified
              ? 'Um único conjunto de regras para todos os bancos. As regras globais valem em qualquer banco; as de banco ou conta têm precedência em caso de empate.'
              : 'As suas regras já foram convertidas para o novo formato, mas a importação ainda usa o motor anterior. Veja a pré-visualização e ative o novo motor quando estiver de acordo.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant={unified ? 'outline' : 'default'} size="sm" onClick={() => setMigrationOpen(true)}>
            <ListChecks className="mr-1 h-4 w-4" />Pré-visualização da migração
          </Button>
          <Button variant="outline" size="sm" onClick={() => unified ? setReclassify({ open: true, ruleId: null }) : needUnified()}>
            <RefreshCw className="mr-1 h-4 w-4" />Reclassificar movimentos
          </Button>
          <Button size="sm" variant={unified ? 'default' : 'outline'} onClick={() => unified ? setEditor({ open: true, rule: null }) : needUnified()}>
            <Plus className="mr-1 h-4 w-4" />Nova regra
          </Button>
        </div>
      </Card>

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <span className="text-xs text-muted-foreground">Banco</span>
          <Select value={filterBank} onValueChange={v => setFilter('rbank', v)}>
            <SelectTrigger aria-label="Filtrar por banco" className="h-9 w-[150px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Todos</SelectItem>
              <SelectItem value="all">Global</SelectItem>
              {BANK_CHOICES.map(b => <SelectItem key={b} value={b}>{bankLabel(b)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {accounts.length > 0 && (
          <div className="space-y-1">
            <span className="text-xs text-muted-foreground">Conta</span>
            <Select value={filterAccount} onValueChange={v => setFilter('racc', v)}>
              <SelectTrigger aria-label="Filtrar por conta" className="h-9 w-[150px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Todas</SelectItem>
                {accounts.map(a => <SelectItem key={a} value={a}>{a}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="space-y-1">
          <span className="text-xs text-muted-foreground">Categoria</span>
          <Select value={filterCategory} onValueChange={v => setFilter('rcat', v)}>
            <SelectTrigger aria-label="Filtrar por categoria" className="h-9 w-[180px]"><SelectValue /></SelectTrigger>
            <SelectContent className="max-h-72">
              <SelectItem value="any">Todas</SelectItem>
              {categories.map((c: any) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <span className="text-xs text-muted-foreground">Estado</span>
          <Select value={filterStatus} onValueChange={v => setFilter('rstatus', v)}>
            <SelectTrigger aria-label="Filtrar por estado" className="h-9 w-[150px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Todos</SelectItem>
              <SelectItem value="active">Ativas</SelectItem>
              <SelectItem value="inactive">Inativas</SelectItem>
              <SelectItem value="ignore">Ignorar</SelectItem>
              <SelectItem value="conflict">Em conflito</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <span className="text-xs text-muted-foreground">Procurar</span>
          <Input aria-label="Procurar regra" className="h-9 w-[200px]" value={search} onChange={e => setFilter('rq', e.target.value)} placeholder="nome ou condição" />
        </div>
        <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          <span data-testid="rules-count">{filtered.length} regra(s)</span>
          {!counts && (
            <Button size="sm" variant="outline" className="h-8" onClick={() => setCountsRequested(true)} disabled={txQ.isFetching}>
              {txQ.isFetching && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Contar movimentos
            </Button>
          )}
        </div>
      </div>

      <Card className="glass-surface overflow-hidden">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Regra</TableHead>
                <TableHead>Âmbito</TableHead>
                <TableHead>Condições</TableHead>
                <TableHead>Destino</TableHead>
                <TableHead className="text-right">Prioridade</TableHead>
                <TableHead className="text-right" title="Movimentos existentes em que esta regra é a vencedora">Movimentos</TableHead>
                <TableHead className="text-center">Ativa</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rulesQ.isLoading ? (
                <TableRow><TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">A carregar...</TableCell></TableRow>
              ) : rulesQ.isError ? (
                <TableRow><TableCell colSpan={8} className="py-8 text-center text-sm text-destructive">Não foi possível carregar as regras.</TableCell></TableRow>
              ) : pageRows.length === 0 ? (
                <TableRow><TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">Sem regras. Crie uma regra ou categorize movimentos numa importação.</TableCell></TableRow>
              ) : pageRows.map(r => {
                const recurring = r.recurring_rule_id ? recurrings.find((x: any) => x.id === r.recurring_rule_id)?.name : null;
                return (
                  <TableRow key={r.id} className={!r.is_active ? 'opacity-50' : ''}>
                    <TableCell className="max-w-[200px]">
                      <div className="truncate text-xs font-medium" title={r.name || ''}>{r.name || '—'}</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {r.rule_type === 'ignore'
                          ? <Badge variant="outline" className="text-[10px]"><Ban className="mr-1 h-2.5 w-2.5" />Ignorar</Badge>
                          : <Badge className="border-0 bg-income-muted text-[10px] text-income"><Sparkles className="mr-1 h-2.5 w-2.5" />{r.auto_learned ? 'Auto' : 'Manual'}</Badge>}
                        {analysis.conflictIds.has(r.id) && <Badge className="border-0 bg-warning-muted text-[10px] text-warning"><AlertTriangle className="mr-1 h-2.5 w-2.5" />Conflito</Badge>}
                        {hasInvalidRegex(r.conditions) && <Badge variant="destructive" className="text-[10px]">Expressão inválida</Badge>}
                        {!unified && r.match_field === 'conditions' && <Badge variant="outline" className="text-[10px]">Só no novo motor</Badge>}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs">
                      {r.bank_source === 'all' ? <Badge variant="outline" className="text-[10px]"><Globe className="mr-1 h-2.5 w-2.5" />Global</Badge> : scopeLabel(r)}
                    </TableCell>
                    <TableCell className="max-w-[280px] text-xs" title={describeConditions(r.conditions)}>
                      <div className="line-clamp-2">{describeConditions(r.conditions)}</div>
                    </TableCell>
                    <TableCell className="text-xs">
                      {r.rule_type === 'ignore' ? '—' : categoryName(r.category_id, r.subcategory_id)}
                      {recurring && <div className="text-[10px] text-muted-foreground">Recorrência: {recurring}</div>}
                    </TableCell>
                    <TableCell className="text-right">
                      <Input aria-label={`Prioridade de ${r.name || 'regra'}`} type="number" defaultValue={r.priority} key={`${r.id}-${r.priority}`}
                        className="ml-auto h-7 w-[70px] text-right text-xs tabular-nums" onBlur={e => setPriority(r, e.target.value)} />
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{counts ? (counts.get(r.id) || 0) : '—'}</TableCell>
                    <TableCell className="text-center">
                      <Switch aria-label={`Ativar ${r.name || 'regra'}`} checked={r.is_active} onCheckedChange={() => toggle(r)} />
                    </TableCell>
                    <TableCell className="text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Ações de ${r.name || 'regra'}`}><MoreHorizontal className="h-4 w-4" /></Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => unified ? setEditor({ open: true, rule: r }) : needUnified()}><Pencil className="mr-2 h-3.5 w-3.5" />Editar</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => unified ? duplicate(r) : needUnified()}><Copy className="mr-2 h-3.5 w-3.5" />Duplicar</DropdownMenuItem>
                          {r.bank_source !== 'all' && (
                            <DropdownMenuItem onClick={() => unified ? setGlobalGroup([r]) : needUnified()}><Globe className="mr-2 h-3.5 w-3.5" />Tornar global</DropdownMenuItem>
                          )}
                          {r.rule_type === 'categorize' && (
                            <DropdownMenuItem onClick={() => unified ? setReclassify({ open: true, ruleId: r.id }) : needUnified()}><RefreshCw className="mr-2 h-3.5 w-3.5" />Reclassificar com esta regra</DropdownMenuItem>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="text-destructive" onClick={() => remove(r)}><Trash2 className="mr-2 h-3.5 w-3.5" />Apagar</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
        <Pager page={page} total={filtered.length} onPage={p => setFilter('rpage', String(p))} />
      </Card>

      <RuleEditorSheet
        state={editor}
        onClose={() => setEditor({ open: false, rule: null })}
        onSaved={reloadRules}
        userId={userId}
        categories={categories}
        recurrings={recurrings}
        categoryName={categoryName}
        loadTransactions={loadTransactions}
      />
      <ReclassifyDialog
        open={reclassify.open}
        onClose={() => setReclassify({ open: false, ruleId: null })}
        userId={userId}
        rules={rules}
        initialRuleId={reclassify.ruleId}
        categoryName={categoryName}
        loadTransactions={loadTransactions}
        onApplied={reloadTxs}
      />
      <MigrationPreview
        open={migrationOpen}
        onClose={() => setMigrationOpen(false)}
        userId={userId}
        mode={mode}
        rules={rules}
        analysis={analysis}
        categoryName={categoryName}
        loadTransactions={loadTransactions}
        onModeChanged={() => qc.invalidateQueries({ queryKey: ['engine-mode', userId] })}
        onGlobalize={setGlobalGroup}
      />
      <GlobalizeDialog
        group={globalGroup}
        onClose={() => setGlobalGroup(null)}
        onDone={reloadRules}
        categoryName={categoryName}
        loadTransactions={loadTransactions}
      />
    </div>
  );
};

export default CategorizationRulesTab;

import React, { useEffect, useMemo, useState } from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, Trash2, FlaskConical, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { MacroGroup } from '@/lib/calculations';
import { formatCurrency } from '@/lib/formatters';
import { useDateFormat } from '@/contexts/DateFormatContext';
import { ImportRule, RuleDraft, RuleTx, cleanConditions, saveRule } from '@/lib/importRules';
import { ConditionField, ConditionOp, RuleCondition, hasInvalidRegex } from '@/lib/categorization/engine';
import { transactionsMatching } from '@/lib/categorization/analysis';
import { BANK_CHOICES, bankLabel } from './rulesShared';

const FIELDS: { value: ConditionField; label: string; ops: ConditionOp[] }[] = [
  { value: 'description', label: 'Descrição', ops: ['contains', 'equals', 'starts_with', 'ends_with', 'regex'] },
  { value: 'counterparty', label: 'Comerciante', ops: ['contains', 'equals', 'starts_with', 'ends_with', 'regex'] },
  { value: 'amount', label: 'Valor', ops: ['equals', 'between'] },
  { value: 'direction', label: 'Sentido', ops: ['equals'] },
  { value: 'transaction_type', label: 'Tipo de movimento', ops: ['contains', 'equals'] },
  { value: 'bank', label: 'Banco', ops: ['equals'] },
  { value: 'account', label: 'Conta', ops: ['equals'] },
  { value: 'mcc', label: 'Código de comerciante', ops: ['equals'] },
];
const OPS: Record<ConditionOp, string> = {
  contains: 'contém', equals: 'igual a', starts_with: 'começa por', ends_with: 'termina em', regex: 'expressão regular', between: 'entre',
};
const GROUPS: MacroGroup[] = ['Despesas', 'Rendimentos', 'Investimentos'];

export interface RuleEditorState {
  open: boolean;
  /** Rule being edited; null = new rule. */
  rule: ImportRule | null;
  /** Starting values for a new rule (also used by "duplicate"). */
  initial?: Partial<RuleDraft>;
}

interface Props {
  state: RuleEditorState;
  onClose: () => void;
  onSaved: () => void;
  userId: string;
  categories: any[];
  recurrings: any[];
  categoryName: (c: string | null | undefined, s?: string | null) => string;
  /** Loads existing movements for the test; resolved lazily. */
  loadTransactions: () => Promise<RuleTx[]>;
}

const emptyDraft = (): RuleDraft => ({
  name: '', rule_type: 'categorize', is_active: true, priority: 100, bank_source: 'all', account_ref: null,
  conditions: { match: 'all', items: [{ field: 'description', op: 'contains', value: '' }] },
  category_id: null, subcategory_id: null, macro_group: 'Despesas', recurring_rule_id: null,
});

const RuleEditorSheet: React.FC<Props> = ({ state, onClose, onSaved, userId, categories, recurrings, categoryName, loadTransactions }) => {
  const { fd } = useDateFormat();
  const [draft, setDraft] = useState<RuleDraft>(emptyDraft());
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<RuleTx[] | null>(null);

  useEffect(() => {
    if (!state.open) return;
    setTestResult(null);
    if (state.rule) {
      const r = state.rule;
      setDraft({
        name: r.name || '', rule_type: r.rule_type, is_active: r.is_active, priority: r.priority,
        bank_source: r.bank_source, account_ref: r.account_ref,
        conditions: r.conditions ? JSON.parse(JSON.stringify(r.conditions)) : emptyDraft().conditions,
        category_id: r.category_id, subcategory_id: r.subcategory_id, macro_group: r.macro_group, recurring_rule_id: r.recurring_rule_id,
      });
    } else {
      setDraft({ ...emptyDraft(), ...(state.initial ? JSON.parse(JSON.stringify(state.initial)) : {}) });
    }
  }, [state]);

  const set = (patch: Partial<RuleDraft>) => { setDraft(d => ({ ...d, ...patch })); setTestResult(null); };
  const setItem = (idx: number, patch: Partial<RuleCondition>) =>
    set({ conditions: { ...draft.conditions, items: draft.conditions.items.map((c, i) => i === idx ? { ...c, ...patch } : c) } });

  const groupCategories = useMemo(
    () => (categories || []).filter((c: any) => !draft.macro_group || c.group_type === draft.macro_group),
    [categories, draft.macro_group]
  );
  const subcats = useMemo(
    () => (categories || []).find((c: any) => c.id === draft.category_id)?.subcategories || [],
    [categories, draft.category_id]
  );
  const recurringChoices = useMemo(
    () => (recurrings || []).filter((r: any) => r.is_active || r.id === draft.recurring_rule_id),
    [recurrings, draft.recurring_rule_id]
  );
  const invalidRegex = hasInvalidRegex(draft.conditions);

  const runTest = async () => {
    setTesting(true);
    try {
      const txs = await loadTransactions();
      setTestResult(transactionsMatching(cleanConditions(draft.conditions), txs, { bank_source: draft.bank_source, account_ref: draft.account_ref?.trim() || null }));
    } catch (e: any) {
      toast.error(e.message || 'Não foi possível carregar os movimentos');
    } finally { setTesting(false); }
  };

  const handleSave = async () => {
    if (invalidRegex) { toast.error('A expressão regular não é válida'); return; }
    if (draft.rule_type === 'categorize' && !draft.category_id && !draft.recurring_rule_id) {
      toast.error('Escolha a categoria de destino'); return;
    }
    setSaving(true);
    try {
      await saveRule(userId, draft, state.rule?.id);
      toast.success(state.rule ? 'Regra atualizada' : 'Regra criada');
      onSaved();
      onClose();
    } catch (e: any) {
      toast.error(e.message || 'Erro ao guardar a regra');
    } finally { setSaving(false); }
  };

  return (
    <Sheet open={state.open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent className="flex h-[100dvh] w-full flex-col overflow-hidden p-4 sm:max-w-xl sm:p-6">
        <SheetHeader className="shrink-0 pr-8 text-left">
          <SheetTitle>{state.rule ? 'Editar regra' : 'Nova regra'}</SheetTitle>
        </SheetHeader>
        <div className="mt-4 min-h-0 flex-1 space-y-5 overflow-y-auto pb-4 pr-1">
          <div className="space-y-2">
            <Label htmlFor="rule-name">Nome</Label>
            <Input id="rule-name" value={draft.name} onChange={e => set({ name: e.target.value })} placeholder="ex: Supermercado" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label>Ação</Label>
              <Select value={draft.rule_type} onValueChange={v => set({ rule_type: v as any })}>
                <SelectTrigger aria-label="Ação"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="categorize">Categorizar</SelectItem>
                  <SelectItem value="ignore">Ignorar na importação</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rule-priority">Prioridade</Label>
              <Input id="rule-priority" type="number" value={draft.priority} onChange={e => set({ priority: parseInt(e.target.value, 10) || 0 })} />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">Ganha a regra com prioridade mais alta. Em caso de empate, a de conta vence a de banco e a de banco vence a global.</p>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label>Âmbito</Label>
              <Select value={draft.bank_source} onValueChange={v => set({ bank_source: v, account_ref: v === 'all' ? null : draft.account_ref })}>
                <SelectTrigger aria-label="Âmbito"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos os bancos (global)</SelectItem>
                  {BANK_CHOICES.map(b => <SelectItem key={b} value={b}>{bankLabel(b)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rule-account">Conta (opcional)</Label>
              <Input id="rule-account" disabled={draft.bank_source === 'all'} value={draft.account_ref || ''} onChange={e => set({ account_ref: e.target.value })} placeholder="Só esta conta" />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label>Condições</Label>
              {draft.conditions.items.length > 1 && (
                <Select value={draft.conditions.match} onValueChange={v => set({ conditions: { ...draft.conditions, match: v as any } })}>
                  <SelectTrigger aria-label="Combinação das condições" className="h-8 w-[190px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todas as condições (E)</SelectItem>
                    <SelectItem value="any">Qualquer condição (OU)</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </div>
            {draft.conditions.items.map((c, idx) => {
              const field = FIELDS.find(f => f.value === c.field) || FIELDS[0];
              return (
                <div key={idx} className="space-y-2 rounded-md border p-2">
                  <div className="flex gap-2">
                    <Select value={c.field} onValueChange={v => {
                      const f = FIELDS.find(x => x.value === v)!;
                      setItem(idx, { field: f.value, op: f.ops[0], value: f.value === 'direction' ? 'debit' : '', value2: undefined });
                    }}>
                      <SelectTrigger aria-label="Campo" className="h-9"><SelectValue /></SelectTrigger>
                      <SelectContent>{FIELDS.map(f => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}</SelectContent>
                    </Select>
                    {field.ops.length > 1 && (
                      <Select value={c.op} onValueChange={v => setItem(idx, { op: v as ConditionOp })}>
                        <SelectTrigger aria-label="Comparação" className="h-9"><SelectValue /></SelectTrigger>
                        <SelectContent>{field.ops.map(o => <SelectItem key={o} value={o}>{OPS[o]}</SelectItem>)}</SelectContent>
                      </Select>
                    )}
                    <Button type="button" size="icon" variant="ghost" className="h-9 w-9 shrink-0" aria-label="Remover condição"
                      disabled={draft.conditions.items.length === 1}
                      onClick={() => set({ conditions: { ...draft.conditions, items: draft.conditions.items.filter((_, i) => i !== idx) } })}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                  {c.field === 'direction' ? (
                    <Select value={c.value || 'debit'} onValueChange={v => setItem(idx, { value: v })}>
                      <SelectTrigger aria-label="Sentido" className="h-9"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="debit">Débito (saída)</SelectItem>
                        <SelectItem value="credit">Crédito (entrada)</SelectItem>
                      </SelectContent>
                    </Select>
                  ) : c.field === 'bank' ? (
                    <Select value={c.value || ''} onValueChange={v => setItem(idx, { value: v })}>
                      <SelectTrigger aria-label="Banco" className="h-9"><SelectValue placeholder="Escolher banco" /></SelectTrigger>
                      <SelectContent>{BANK_CHOICES.map(b => <SelectItem key={b} value={b}>{bankLabel(b)}</SelectItem>)}</SelectContent>
                    </Select>
                  ) : c.op === 'between' ? (
                    <div className="flex items-center gap-2">
                      <Input aria-label="Valor mínimo" inputMode="decimal" className="h-9" placeholder="mínimo" value={c.value} onChange={e => setItem(idx, { value: e.target.value })} />
                      <span className="text-xs text-muted-foreground">e</span>
                      <Input aria-label="Valor máximo" inputMode="decimal" className="h-9" placeholder="máximo" value={c.value2 || ''} onChange={e => setItem(idx, { value2: e.target.value })} />
                    </div>
                  ) : (
                    <Input aria-label="Valor da condição" className="h-9" inputMode={c.field === 'amount' ? 'decimal' : 'text'}
                      placeholder={c.field === 'amount' ? 'ex: 45,00' : c.op === 'regex' ? 'ex: ^pingo doce|continente' : 'texto'}
                      value={c.value} onChange={e => setItem(idx, { value: e.target.value })} />
                  )}
                </div>
              );
            })}
            <div className="flex items-center justify-between gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => set({ conditions: { ...draft.conditions, items: [...draft.conditions.items, { field: 'description', op: 'contains', value: '' }] } })}>
                <Plus className="mr-1 h-3 w-3" />Adicionar condição
              </Button>
              {invalidRegex && <span className="text-xs text-destructive">Expressão regular inválida</span>}
            </div>
            <p className="text-xs text-muted-foreground">O texto ignora maiúsculas, acentos e pontuação. O valor compara o montante sem sinal; use «Sentido» para distinguir entradas de saídas.</p>
          </div>

          {draft.rule_type === 'categorize' && (
            <div className="space-y-3">
              <Label>Destino</Label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Select value={draft.macro_group || 'Despesas'} onValueChange={v => set({ macro_group: v as MacroGroup, category_id: null, subcategory_id: null })}>
                  <SelectTrigger aria-label="Grupo"><SelectValue /></SelectTrigger>
                  <SelectContent>{GROUPS.map(g => <SelectItem key={g} value={g}>{g}</SelectItem>)}</SelectContent>
                </Select>
                <Select value={draft.category_id || ''} onValueChange={v => set({ category_id: v, subcategory_id: null })}>
                  <SelectTrigger aria-label="Categoria"><SelectValue placeholder="Categoria" /></SelectTrigger>
                  <SelectContent>{groupCategories.map((c: any) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                </Select>
                <Select value={draft.subcategory_id || 'none'} onValueChange={v => set({ subcategory_id: v === 'none' ? null : v })} disabled={subcats.length === 0}>
                  <SelectTrigger aria-label="Subcategoria"><SelectValue placeholder="Subcategoria" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Sem subcategoria</SelectItem>
                    {subcats.map((s: any) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Recorrência associada (opcional)</Label>
                <Select value={draft.recurring_rule_id || 'none'} onValueChange={v => set({ recurring_rule_id: v === 'none' ? null : v })}>
                  <SelectTrigger aria-label="Recorrência associada"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Nenhuma</SelectItem>
                    {recurringChoices.map((r: any) => <SelectItem key={r.id} value={r.id}>{r.name}{r.is_active ? '' : ' (inativa)'}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between rounded-md border p-3">
            <Label htmlFor="rule-active">Regra ativa</Label>
            <Switch id="rule-active" checked={draft.is_active} onCheckedChange={v => set({ is_active: v })} />
          </div>

          <div className="space-y-2 rounded-md border p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-medium">Testar nos movimentos existentes</div>
              <Button type="button" size="sm" variant="secondary" onClick={runTest} disabled={testing}>
                {testing ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <FlaskConical className="mr-1 h-3 w-3" />}Testar regra
              </Button>
            </div>
            {testResult && (
              <div className="space-y-2">
                <Badge variant="outline" data-testid="rule-test-count">{testResult.length} movimento(s) correspondem</Badge>
                <div className="max-h-56 space-y-1 overflow-y-auto text-xs">
                  {testResult.slice(0, 50).map(t => (
                    <div key={t.id} className="flex items-center justify-between gap-2 border-b py-1">
                      <span className="min-w-0 flex-1 truncate"><span className="tabular-nums">{fd(t.date)}</span> · {t.engine.description || '—'}</span>
                      <span className="shrink-0 text-muted-foreground">{categoryName(t.category_id, t.subcategory_id)}</span>
                      <span className="financial-value shrink-0 tabular-nums">{formatCurrency(t.amount)}</span>
                    </div>
                  ))}
                  {testResult.length > 50 && <div className="text-muted-foreground">… e mais {testResult.length - 50}</div>}
                </div>
                <p className="text-xs text-muted-foreground">Guardar a regra não altera estes movimentos. Para os atualizar, use «Reclassificar movimentos».</p>
              </div>
            )}
          </div>
        </div>
        <div className="flex shrink-0 gap-2 border-t pt-3 pb-[env(safe-area-inset-bottom)]">
          <Button onClick={handleSave} className="flex-1" disabled={saving}>Guardar</Button>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
        </div>
      </SheetContent>
    </Sheet>
  );
};

export default RuleEditorSheet;

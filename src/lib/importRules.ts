import { supabase } from '@/integrations/supabase/client';
import { fetchAllRows } from './supabaseHelpers';
import { ParsedBankRow, BankSource } from './bankParsers';
import { MacroGroup } from './calculations';
import {
  EngineTransaction,
  RuleCondition,
  RuleConditions,
  defaultSpecificity,
  matchRule,
  normalizeDescription,
} from './categorization/engine';
import { conditionsToLegacy, findMatchingRuleLegacy, legacyToConditions } from './categorization/legacy';

export { normalizeDescription };

export type EngineMode = 'legacy' | 'unified';

export interface ImportRule {
  id: string;
  user_id: string;
  name: string | null;
  bank_source: string;          // 'all' | BankSource
  account_ref: string | null;
  rule_type: 'categorize' | 'ignore';
  /** Previous format, kept alongside `conditions`. 'conditions' = unified-only rule. */
  match_field: string;
  match_pattern: string;
  conditions: RuleConditions | null;
  category_id: string | null;
  subcategory_id: string | null;
  macro_group: MacroGroup | null;
  recurring_rule_id: string | null;
  priority: number;
  auto_learned: boolean;
  is_active: boolean;
  hit_count: number;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
  specificity?: number;
}

export interface RuleMatch {
  rule: ImportRule;
}

function hydrateRule(r: any): ImportRule {
  const conditions: RuleConditions = r.conditions && Array.isArray(r.conditions.items)
    ? r.conditions
    : legacyToConditions(r.match_field, r.match_pattern);
  return {
    ...r,
    conditions,
    specificity: r.match_field === 'conditions' ? defaultSpecificity(conditions) : (r.match_pattern || '').length,
  } as ImportRule;
}

export async function fetchImportRules(userId: string): Promise<ImportRule[]> {
  const data = await fetchAllRows((sb) => sb.from('import_rules').select('*').eq('user_id', userId));
  return (data || []).map(hydrateRule).sort((a, b) => b.priority - a.priority || (a.created_at < b.created_at ? -1 : 1));
}

export function rowToEngineTx(row: ParsedBankRow): EngineTransaction {
  return {
    description: row.description,
    amount: row.amount,
    direction: row.amount >= 0 ? 'credit' : 'debit',
    bankSource: row.bankSource,
    accountRef: row.accountRef || null,
    counterparty: row.counterparty || null,
    transactionType: row.transactionType || row.rawType || null,
    mcc: row.mcc || null,
  };
}

/** Single entry point for every ingestion path. `mode` selects the previous matching until the unified engine is validated. */
export function findMatchingRule(row: ParsedBankRow, rules: ImportRule[], mode: EngineMode = 'unified'): RuleMatch | null {
  const rule = mode === 'legacy'
    ? findMatchingRuleLegacy(row, rules)
    : matchRule(rowToEngineTx(row), rules);
  return rule ? { rule } : null;
}

export async function fetchEngineMode(userId: string): Promise<EngineMode> {
  const { data } = await supabase.from('profiles').select('categorization_engine').eq('user_id', userId).maybeSingle();
  return (data as any)?.categorization_engine === 'unified' ? 'unified' : 'legacy';
}

export async function setEngineMode(userId: string, mode: EngineMode): Promise<void> {
  const { data, error } = await supabase.from('profiles').update({ categorization_engine: mode } as any).eq('user_id', userId).select('user_id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error('Só o titular da conta pode alterar o motor de regras');
}

export interface RuleDraft {
  name: string;
  rule_type: 'categorize' | 'ignore';
  is_active: boolean;
  priority: number;
  bank_source: string;
  account_ref: string | null;
  conditions: RuleConditions;
  category_id: string | null;
  subcategory_id: string | null;
  macro_group: MacroGroup | null;
  recurring_rule_id: string | null;
}

export function cleanConditions(c: RuleConditions): RuleConditions {
  return {
    match: c.match === 'any' ? 'any' : 'all',
    items: c.items
      .map((i): RuleCondition => {
        const out: RuleCondition = { field: i.field, op: i.op, value: (i.value || '').trim() };
        if (i.op === 'between') out.value2 = (i.value2 || '').trim();
        return out;
      })
      .filter(i => i.value !== '' || (i.op === 'between' && !!i.value2)),
  };
}

export async function saveRule(userId: string, draft: RuleDraft, id?: string): Promise<void> {
  const conditions = cleanConditions(draft.conditions);
  if (conditions.items.length === 0) throw new Error('A regra precisa de pelo menos uma condição');
  const legacy = conditionsToLegacy(conditions);
  const payload: any = {
    name: draft.name.trim() || legacy.match_pattern.slice(0, 80),
    rule_type: draft.rule_type,
    is_active: draft.is_active,
    priority: draft.priority,
    bank_source: draft.bank_source || 'all',
    account_ref: draft.account_ref?.trim() || null,
    conditions,
    match_field: legacy.match_field,
    match_pattern: legacy.match_pattern,
    category_id: draft.rule_type === 'ignore' ? null : draft.category_id,
    subcategory_id: draft.rule_type === 'ignore' ? null : draft.subcategory_id,
    macro_group: draft.rule_type === 'ignore' ? null : draft.macro_group,
    recurring_rule_id: draft.rule_type === 'ignore' ? null : draft.recurring_rule_id,
  };
  if (id) {
    const { error } = await supabase.from('import_rules').update(payload).eq('id', id);
    if (error) throw error;
  } else {
    const { error } = await supabase.from('import_rules').insert({ ...payload, user_id: userId, auto_learned: false });
    if (error) throw error;
  }
}

/**
 * Create or update an auto-learned rule based on a confirmed manual choice.
 */
export async function learnCategorizeRule(
  userId: string,
  row: ParsedBankRow,
  categoryId: string | null,
  subcategoryId: string | null,
  macroGroup: MacroGroup | null,
  recurringRuleId: string | null = null,
  matchExactAmount: boolean = false
): Promise<void> {
  const baseDesc = normalizeDescription(row.description);
  if (!baseDesc || baseDesc.length < 3) return;

  const pattern = matchExactAmount ? `${baseDesc}|=${Math.abs(row.amount).toFixed(2)}` : baseDesc;
  const matchField = matchExactAmount ? 'description+amount' : 'description';
  const priority = matchExactAmount ? 150 : 100;

  const { data: existing } = await supabase
    .from('import_rules')
    .select('*')
    .eq('user_id', userId)
    .eq('rule_type', 'categorize')
    .eq('match_pattern', pattern)
    .eq('match_field', matchField)
    .eq('bank_source', row.bankSource)
    .maybeSingle();

  if (existing) {
    await supabase.from('import_rules').update({
      category_id: categoryId,
      subcategory_id: subcategoryId,
      macro_group: macroGroup,
      recurring_rule_id: recurringRuleId,
      hit_count: (existing.hit_count || 0) + 1,
      last_used_at: new Date().toISOString(),
    }).eq('id', existing.id);
  } else {
    await supabase.from('import_rules').insert({
      user_id: userId,
      name: baseDesc.slice(0, 80),
      bank_source: row.bankSource,
      rule_type: 'categorize',
      match_field: matchField,
      match_pattern: pattern,
      conditions: legacyToConditions(matchField, pattern) as any,
      category_id: categoryId,
      subcategory_id: subcategoryId,
      macro_group: macroGroup,
      recurring_rule_id: recurringRuleId,
      priority,
      auto_learned: true,
      hit_count: 1,
      last_used_at: new Date().toISOString(),
    });
  }
}

export async function createIgnoreRule(
  userId: string,
  bankSource: BankSource,
  pattern: string
): Promise<void> {
  const norm = normalizeDescription(pattern);
  if (!norm) return;
  await supabase.from('import_rules').insert({
    user_id: userId,
    name: norm.slice(0, 80),
    bank_source: bankSource,
    rule_type: 'ignore',
    match_field: 'description',
    match_pattern: norm,
    conditions: legacyToConditions('description', norm) as any,
    priority: 200,
    auto_learned: false,
  });
}

export async function bumpRuleUsage(ruleIds: string[]): Promise<void> {
  if (ruleIds.length === 0) return;
  const now = new Date().toISOString();
  for (const id of ruleIds) {
    const { data } = await supabase.from('import_rules').select('hit_count').eq('id', id).maybeSingle();
    await supabase.from('import_rules').update({
      hit_count: ((data?.hit_count as number) || 0) + 1,
      last_used_at: now,
    }).eq('id', id);
  }
}

/** Existing movements in the shape the engine needs, for tests, previews and reclassification. */
export interface RuleTx {
  id: string;
  date: string;
  amount: number;
  notes: string | null;
  original_description: string | null;
  macro_group: MacroGroup;
  category_id: string | null;
  subcategory_id: string | null;
  bank_source: string | null;
  account_ref: string | null;
  counterparty: string | null;
  transaction_type: string | null;
  direction: string | null;
  categorization_method: string | null;
  categorized_by_rule_id: string | null;
  auto_generated: boolean | null;
  linked_transaction_id: string | null;
  engine: EngineTransaction;
}

export function txToEngine(t: Omit<RuleTx, 'engine'>): EngineTransaction {
  const description = t.original_description || t.notes || '';
  const direction = t.direction === 'credit' || t.direction === 'debit'
    ? t.direction
    : (t.macro_group === 'Rendimentos' ? 'credit' : 'debit');
  const abs = Math.abs(Number(t.amount));
  return {
    description,
    normalizedDescription: normalizeDescription(description),
    amount: direction === 'credit' ? abs : -abs,
    direction,
    bankSource: t.bank_source || 'manual',
    accountRef: t.account_ref,
    counterparty: t.counterparty,
    transactionType: t.transaction_type,
  };
}

export async function fetchTransactionsForRules(userId: string): Promise<RuleTx[]> {
  const data = await fetchAllRows((sb) =>
    sb.from('transactions')
      .select('id, date, amount, notes, original_description, macro_group, category_id, subcategory_id, bank_source, account_ref, counterparty, transaction_type, direction, categorization_method, categorized_by_rule_id, auto_generated, linked_transaction_id')
      .eq('user_id', userId)
  );
  return (data || []).map((t: any) => ({ ...t, amount: Number(t.amount), engine: txToEngine(t) }));
}

const FIELD_LABELS: Record<string, string> = {
  description: 'Descrição', counterparty: 'Comerciante', amount: 'Valor', direction: 'Sentido',
  bank: 'Banco', account: 'Conta', transaction_type: 'Tipo de movimento', mcc: 'Código de comerciante',
};
const OP_LABELS: Record<string, string> = {
  contains: 'contém', equals: 'igual a', starts_with: 'começa por', ends_with: 'termina em', regex: 'expressão regular', between: 'entre',
};

export function describeCondition(c: RuleCondition): string {
  const f = FIELD_LABELS[c.field] || c.field;
  if (c.field === 'direction') return `${f}: ${c.value === 'credit' ? 'crédito' : 'débito'}`;
  if (c.op === 'between') return `${f} entre ${c.value || '…'} e ${c.value2 || '…'}`;
  return `${f} ${OP_LABELS[c.op] || c.op} «${c.value}»`;
}

export function describeConditions(c: RuleConditions | null): string {
  if (!c || c.items.length === 0) return '—';
  return c.items.map(describeCondition).join(c.match === 'any' ? ' OU ' : ' E ');
}

/**
 * Turns a rule (or a group of identical bank rules) into one global rule.
 * The oldest rule becomes global; the others are switched off, never deleted.
 */
export async function globalizeRules(group: ImportRule[]): Promise<void> {
  if (group.length === 0) return;
  const ordered = [...group].sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  const [keep, ...rest] = ordered;
  const { error } = await supabase.from('import_rules').update({ bank_source: 'all', account_ref: null }).eq('id', keep.id);
  if (error) throw error;
  for (const r of rest) {
    const { error: e2 } = await supabase.from('import_rules').update({ is_active: false }).eq('id', r.id);
    if (e2) throw e2;
  }
}

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  EngineRule, EngineTransaction, RuleConditions, compareRules, hasInvalidRegex, matchRule, matchesConditions, normalizeDescription,
} from '@/lib/categorization/engine';
import { conditionsToLegacy, findMatchingRuleLegacy, legacyToConditions } from '@/lib/categorization/legacy';
import { analyzeRules } from '@/lib/categorization/analysis';
import { buildReclassifyPreview, isProtected } from '@/lib/categorization/reclassify';

const tx = (over: Partial<EngineTransaction> = {}): EngineTransaction => ({
  description: 'COMPRA 1234 Pingo Doce Lisboa', amount: -45, bankSource: 'cgd', ...over,
});
const cond = (items: RuleConditions['items'], match: 'all' | 'any' = 'all'): RuleConditions => ({ match, items });
const rule = (over: Partial<EngineRule> & { id: string }): EngineRule => ({
  is_active: true, priority: 100, bank_source: 'all', account_ref: null,
  conditions: cond([{ field: 'description', op: 'contains', value: 'pingo doce' }]), created_at: '2026-01-01', ...over,
});

describe('conditions', () => {
  it('compares descriptions without case, accents or punctuation', () => {
    const c = cond([{ field: 'description', op: 'contains', value: 'FARMÁCIA São-João' }]);
    expect(matchesConditions(tx({ description: 'Compra farmacia sao joao, Porto' }), c)).toBe(true);
    expect(normalizeDescription('Pagamento 12-03-2026 Refª 998877 Água')).toBe('pagamento ref agua');
  });

  it('supports equals, starts with and ends with', () => {
    const t = tx({ description: 'Netflix.com' });
    expect(matchesConditions(t, cond([{ field: 'description', op: 'equals', value: 'netflix com' }]))).toBe(true);
    expect(matchesConditions(t, cond([{ field: 'description', op: 'starts_with', value: 'netflix' }]))).toBe(true);
    expect(matchesConditions(t, cond([{ field: 'description', op: 'ends_with', value: 'com' }]))).toBe(true);
    expect(matchesConditions(t, cond([{ field: 'description', op: 'starts_with', value: 'com' }]))).toBe(false);
  });

  it('matches regular expressions and never throws on an invalid one', () => {
    expect(matchesConditions(tx(), cond([{ field: 'description', op: 'regex', value: '^compra .*pingo' }]))).toBe(true);
    const bad = cond([{ field: 'description', op: 'regex', value: '([a-z' }]);
    expect(hasInvalidRegex(bad)).toBe(true);
    expect(matchesConditions(tx(), bad)).toBe(false);
  });

  it('matches exact amounts and ranges on the unsigned value, and direction separately', () => {
    expect(matchesConditions(tx({ amount: -45 }), cond([{ field: 'amount', op: 'equals', value: '45,00' }]))).toBe(true);
    expect(matchesConditions(tx({ amount: -45.01 }), cond([{ field: 'amount', op: 'equals', value: '45.00' }]))).toBe(false);
    expect(matchesConditions(tx({ amount: -45 }), cond([{ field: 'amount', op: 'between', value: '40', value2: '50' }]))).toBe(true);
    expect(matchesConditions(tx({ amount: -55 }), cond([{ field: 'amount', op: 'between', value: '40', value2: '50' }]))).toBe(false);
    expect(matchesConditions(tx({ amount: -45 }), cond([{ field: 'direction', op: 'equals', value: 'debit' }]))).toBe(true);
    expect(matchesConditions(tx({ amount: 45 }), cond([{ field: 'direction', op: 'equals', value: 'debit' }]))).toBe(false);
  });

  it('matches merchant, movement type, bank and account', () => {
    const t = tx({ counterparty: 'Galp Energia', transactionType: 'Card Payment', accountRef: 'Current' });
    expect(matchesConditions(t, cond([{ field: 'counterparty', op: 'contains', value: 'galp' }]))).toBe(true);
    expect(matchesConditions(t, cond([{ field: 'transaction_type', op: 'equals', value: 'card payment' }]))).toBe(true);
    expect(matchesConditions(t, cond([{ field: 'bank', op: 'equals', value: 'CGD' }]))).toBe(true);
    expect(matchesConditions(t, cond([{ field: 'account', op: 'equals', value: 'current' }]))).toBe(true);
    expect(matchesConditions(tx(), cond([{ field: 'counterparty', op: 'contains', value: 'galp' }]))).toBe(false);
  });

  it('combines conditions with ALL or ANY', () => {
    const items: RuleConditions['items'] = [
      { field: 'description', op: 'contains', value: 'pingo doce' },
      { field: 'amount', op: 'equals', value: '99' },
    ];
    expect(matchesConditions(tx(), cond(items, 'all'))).toBe(false);
    expect(matchesConditions(tx(), cond(items, 'any'))).toBe(true);
    expect(matchesConditions(tx(), cond([]))).toBe(false);
  });
});

describe('rule order', () => {
  it('higher priority wins', () => {
    const rules = [rule({ id: 'low', priority: 100 }), rule({ id: 'high', priority: 200 })];
    expect(matchRule(tx(), rules)?.id).toBe('high');
  });

  it('on equal priority a bank rule beats a global rule, and an account rule beats a bank rule', () => {
    const rules = [
      rule({ id: 'global' }),
      rule({ id: 'bank', bank_source: 'cgd' }),
      rule({ id: 'account', bank_source: 'cgd', account_ref: 'PT50-1' }),
    ];
    expect(matchRule(tx(), rules)?.id).toBe('bank');
    expect(matchRule(tx({ accountRef: 'PT50-1' }), rules)?.id).toBe('account');
  });

  it('a global rule works for every bank and a bank rule only for its bank', () => {
    const rules = [rule({ id: 'global' }), rule({ id: 'cgd-only', bank_source: 'cgd', priority: 150 })];
    expect(matchRule(tx({ bankSource: 'revolut' }), rules)?.id).toBe('global');
    expect(matchRule(tx({ bankSource: 'wizink' }), rules)?.id).toBe('global');
    expect(matchRule(tx({ bankSource: 'cgd' }), rules)?.id).toBe('cgd-only');
  });

  it('breaks remaining ties by more specific pattern, then older rule, then identifier', () => {
    const a = rule({ id: 'b', specificity: 5, created_at: '2026-02-01' });
    const b = rule({ id: 'a', specificity: 9, created_at: '2026-03-01' });
    expect([a, b].sort(compareRules)[0].id).toBe('a');
    const c = rule({ id: 'z', specificity: 5, created_at: '2026-01-01' });
    expect([a, c].sort(compareRules)[0].id).toBe('z');
    const d = rule({ id: 'a2', specificity: 5, created_at: '2026-02-01' });
    expect([a, d].sort(compareRules)[0].id).toBe('a2');
    expect([d, a].sort(compareRules)[0].id).toBe('a2');
  });

  it('skips inactive rules and returns null when nothing matches', () => {
    expect(matchRule(tx(), [rule({ id: 'off', is_active: false })])).toBeNull();
    expect(matchRule(tx({ description: 'outra coisa' }), [rule({ id: 'x' })])).toBeNull();
  });
});

describe('previous matching equals the unified engine', () => {
  const legacyRules = [
    { id: 'gen', match_field: 'description', match_pattern: 'seguro fidelidade', priority: 100, bank_source: 'cgd' },
    { id: 'exact', match_field: 'description+amount', match_pattern: 'seguro fidelidade|=45.00', priority: 150, bank_source: 'cgd' },
    { id: 'sign', match_field: 'description+sign', match_pattern: 'transferencia|+', priority: 100, bank_source: 'revolut' },
    { id: 'ign', match_field: 'description', match_pattern: 'pagamento cartao', priority: 200, bank_source: 'wizink' },
    { id: 'short', match_field: 'description', match_pattern: 'seguro', priority: 100, bank_source: 'cgd' },
  ].map(r => ({ ...r, is_active: true }));
  const unifiedRules = legacyRules.map(r => ({
    ...r, account_ref: null, created_at: '2026-01-01',
    conditions: legacyToConditions(r.match_field, r.match_pattern), specificity: r.match_pattern.length,
  }));
  const rows = [
    { description: 'SEGURO FIDELIDADE 12-01-2026', amount: -45, bankSource: 'cgd' },
    { description: 'Seguro Fidelidade Auto', amount: -61.2, bankSource: 'cgd' },
    { description: 'Seguro Tranquilidade', amount: -30, bankSource: 'cgd' },
    { description: 'Transferência de João', amount: 100, bankSource: 'revolut' },
    { description: 'Transferência para João', amount: -100, bankSource: 'revolut' },
    { description: 'PAGAMENTO CARTÃO 998877', amount: 500, bankSource: 'wizink' },
    { description: 'Seguro Fidelidade', amount: -45, bankSource: 'revolut' },
  ];
  it.each(rows)('$description ($bankSource)', (row) => {
    const legacy = findMatchingRuleLegacy(row, legacyRules);
    const unified = matchRule(row, unifiedRules);
    expect(unified?.id ?? null).toBe(legacy?.id ?? null);
  });

  it('writes the previous format back when the conditions allow it', () => {
    expect(conditionsToLegacy(legacyToConditions('description+amount', 'seguro|=45.00'))).toEqual({ match_field: 'description+amount', match_pattern: 'seguro|=45.00' });
    expect(conditionsToLegacy(cond([{ field: 'description', op: 'regex', value: '^a' }])).match_field).toBe('conditions');
  });
});

describe('rule analysis', () => {
  const base = { user_id: 'u', name: 'n', rule_type: 'categorize', match_field: 'description', match_pattern: 'galp', subcategory_id: null, macro_group: 'Despesas', recurring_rule_id: null, priority: 100, auto_learned: true, is_active: true, hit_count: 0, last_used_at: null, created_at: '2026-01-01', updated_at: '2026-01-01', account_ref: null, conditions: cond([{ field: 'description', op: 'contains', value: 'galp' }]) } as any;
  it('suggests a global rule only when banks agree, and flags conflicts in the same scope', () => {
    const agree = analyzeRules([{ ...base, id: '1', bank_source: 'cgd', category_id: 'c1' }, { ...base, id: '2', bank_source: 'revolut', category_id: 'c1' }]);
    expect(agree.globalSuggestions).toHaveLength(1);
    expect(agree.conflicts).toHaveLength(0);
    const differ = analyzeRules([{ ...base, id: '1', bank_source: 'cgd', category_id: 'c1' }, { ...base, id: '2', bank_source: 'revolut', category_id: 'c2' }]);
    expect(differ.globalSuggestions).toHaveLength(0);
    expect(differ.bankExceptions).toHaveLength(1);
    const conflict = analyzeRules([{ ...base, id: '1', bank_source: 'cgd', category_id: 'c1' }, { ...base, id: '2', bank_source: 'all', category_id: 'c2' }]);
    expect(conflict.conflicts).toHaveLength(1);
    expect(conflict.conflictIds.has('1')).toBe(true);
  });
});

describe('reclassification', () => {
  const r = { id: 'r1', is_active: true, priority: 100, bank_source: 'all', account_ref: null, rule_type: 'categorize', category_id: 'new', subcategory_id: null, macro_group: null, created_at: '2026-01-01', conditions: cond([{ field: 'description', op: 'contains', value: 'galp' }]) } as any;
  const mk = (id: string, over: any = {}) => ({
    id, date: '2026-05-10', amount: 30, notes: 'Galp', original_description: 'Galp', macro_group: 'Despesas', category_id: null, subcategory_id: null,
    bank_source: 'cgd', account_ref: null, counterparty: null, transaction_type: null, direction: 'debit', categorization_method: null,
    categorized_by_rule_id: null, auto_generated: false, linked_transaction_id: null,
    engine: { description: 'Galp', amount: -30, bankSource: 'cgd' }, ...over,
  }) as any;
  const txs = [
    mk('none'),
    mk('manual', { category_id: 'old', categorization_method: 'manual' }),
    mk('legacy', { category_id: 'old', categorization_method: 'legacy' }),
    mk('byrule', { category_id: 'old', categorization_method: 'rule' }),
    mk('card', { auto_generated: true, linked_transaction_id: 'x' }),
  ];

  it('treats manual and pre-existing categories as protected', () => {
    expect(isProtected({ category_id: 'c', categorization_method: 'manual' })).toBe(true);
    expect(isProtected({ category_id: 'c', categorization_method: 'legacy' })).toBe(true);
    expect(isProtected({ category_id: 'c', categorization_method: 'rule' })).toBe(false);
    expect(isProtected({ category_id: null, categorization_method: null })).toBe(false);
  });

  it('leaves manual categories alone by default and replaces them only when asked', () => {
    const def = buildReclassifyPreview(txs, [r], { scope: 'bank', bank: 'cgd', includeProtected: false });
    expect(def.changes.map(c => c.tx.id).sort()).toEqual(['byrule', 'none']);
    expect(def.skippedProtected).toBe(2);
    const all = buildReclassifyPreview(txs, [r], { scope: 'bank', bank: 'cgd', includeProtected: true });
    expect(all.changes.map(c => c.tx.id).sort()).toEqual(['byrule', 'legacy', 'manual', 'none']);
  });

  it('limits the run to uncategorized movements, a date range or one rule', () => {
    expect(buildReclassifyPreview(txs, [r], { scope: 'uncategorized', includeProtected: true }).changes.map(c => c.tx.id)).toEqual(['none']);
    expect(buildReclassifyPreview(txs, [r], { scope: 'dates', from: '2026-06-01', includeProtected: true }).changes).toHaveLength(0);
    expect(buildReclassifyPreview(txs, [r], { scope: 'rule', ruleId: 'other', includeProtected: true }).considered).toBe(0);
    expect(buildReclassifyPreview(txs, [r], { scope: 'rule', ruleId: 'r1', includeProtected: false }).changes).toHaveLength(2);
  });
});

describe('server copy of the engine', () => {
  it('is identical to the app engine', () => {
    const root = path.resolve(__dirname, '../..');
    const app = fs.readFileSync(path.join(root, 'src/lib/categorization/engine.ts'), 'utf8');
    const server = fs.readFileSync(path.join(root, 'supabase/functions/telegram-poll/categorizationEngine.ts'), 'utf8');
    expect(server).toBe(app);
  });
});

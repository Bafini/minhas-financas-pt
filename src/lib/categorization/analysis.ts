import { EngineTransaction, RuleConditions, matchRule, matchesConditions, normalizeDescription, sortRules } from './engine';
import { findMatchingRuleLegacy } from './legacy';
import type { ImportRule, RuleTx } from '../importRules';

export function conditionsKey(c: RuleConditions | null): string {
  if (!c) return '';
  const items = c.items
    .map(i => [i.field, i.op, i.op === 'regex' ? i.value : normalizeDescription(i.value), i.value2 || ''].join('\u0001'))
    .sort();
  return `${items.length > 1 ? c.match : 'all'}\u0002${items.join('\u0002')}`;
}

export function targetKey(r: ImportRule): string {
  return [r.rule_type, r.category_id || '', r.subcategory_id || '', r.macro_group || '', r.recurring_rule_id || ''].join('|');
}

function scopesOverlap(a: ImportRule, b: ImportRule): boolean {
  const bankOverlap = a.bank_source === 'all' || b.bank_source === 'all' || a.bank_source === b.bank_source;
  if (!bankOverlap) return false;
  if (a.account_ref && b.account_ref && a.account_ref !== b.account_ref) return false;
  return true;
}

export interface RuleGroup {
  key: string;
  rules: ImportRule[];
}

export interface RuleAnalysis {
  /** Same conditions and same target in more than one place. */
  duplicates: RuleGroup[];
  /** Same conditions, overlapping scope, different target. */
  conflicts: RuleGroup[];
  /** Same conditions in different banks pointing to different targets: must stay bank-specific. */
  bankExceptions: RuleGroup[];
  /** Same conditions and target in two or more banks, with nothing contradicting them. */
  globalSuggestions: RuleGroup[];
  conflictIds: Set<string>;
}

export function analyzeRules(rules: ImportRule[]): RuleAnalysis {
  const byKey = new Map<string, ImportRule[]>();
  rules.filter(r => r.is_active).forEach(r => {
    const k = conditionsKey(r.conditions);
    if (!k) return;
    const arr = byKey.get(k) || [];
    arr.push(r);
    byKey.set(k, arr);
  });

  const out: RuleAnalysis = { duplicates: [], conflicts: [], bankExceptions: [], globalSuggestions: [], conflictIds: new Set() };
  byKey.forEach((group, key) => {
    if (group.length < 2) return;
    const targets = new Set(group.map(targetKey));
    if (targets.size === 1) {
      out.duplicates.push({ key, rules: group });
      const banks = new Set(group.map(r => r.bank_source));
      if (banks.size >= 2 && !banks.has('all') && group.every(r => !r.account_ref)) {
        out.globalSuggestions.push({ key, rules: group });
      }
      return;
    }
    const conflicting = new Set<ImportRule>();
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        if (targetKey(group[i]) !== targetKey(group[j]) && scopesOverlap(group[i], group[j])) {
          conflicting.add(group[i]);
          conflicting.add(group[j]);
        }
      }
    }
    if (conflicting.size > 0) {
      out.conflicts.push({ key, rules: [...conflicting] });
      conflicting.forEach(r => out.conflictIds.add(r.id));
    } else {
      out.bankExceptions.push({ key, rules: group });
    }
  });
  return out;
}

/** Movements a rule's conditions match, ignoring its scope unless asked. */
export function transactionsMatching(conditions: RuleConditions | null, txs: RuleTx[], scope?: { bank_source: string; account_ref: string | null }): RuleTx[] {
  return txs.filter(t => {
    if (scope) {
      if (scope.bank_source !== 'all' && scope.bank_source !== (t.engine.bankSource || '')) return false;
      if (scope.account_ref && scope.account_ref !== t.account_ref) return false;
    }
    return matchesConditions(t.engine, conditions);
  });
}

/** Movements a group would newly reach if it became a single global rule. */
export function newlyReachedByGlobal(group: ImportRule[], txs: RuleTx[]): RuleTx[] {
  const banks = new Set(group.map(r => r.bank_source));
  return txs.filter(t => !banks.has(t.engine.bankSource || '') && matchesConditions(t.engine, group[0].conditions));
}

/** Number of movements each rule wins, under the unified engine. */
export function countWins(rules: ImportRule[], txs: RuleTx[]): Map<string, number> {
  const sorted = sortRules(rules);
  const counts = new Map<string, number>();
  txs.forEach(t => {
    const r = matchRule(t.engine, sorted, true);
    if (r) counts.set(r.id, (counts.get(r.id) || 0) + 1);
  });
  return counts;
}

export interface EngineComparisonRow {
  tx: RuleTx;
  legacy: ImportRule | null;
  unified: ImportRule | null;
  same: boolean;
}

/** Previous matching against the unified engine, movement by movement. */
export function compareEngines(rules: ImportRule[], txs: RuleTx[]): EngineComparisonRow[] {
  const sorted = sortRules(rules);
  return txs.map(tx => {
    const e: EngineTransaction = tx.engine;
    const legacy = findMatchingRuleLegacy({ description: e.description, amount: e.amount, bankSource: e.bankSource || 'manual' }, rules);
    const unified = matchRule(e, sorted, true);
    const same = (legacy?.id || null) === (unified?.id || null)
      || (!!legacy && !!unified && targetKey(legacy) === targetKey(unified));
    return { tx, legacy, unified, same };
  });
}

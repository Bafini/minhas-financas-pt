/**
 * Centralized, bank-agnostic categorization engine.
 *
 * This file is pure: it imports nothing, so the same source runs in the browser
 * and in the server functions. supabase/functions/telegram-poll/categorizationEngine.ts
 * is a byte-for-byte mirror of it (a test fails when they differ).
 */

export type ConditionField =
  | 'description'
  | 'counterparty'
  | 'amount'
  | 'direction'
  | 'bank'
  | 'account'
  | 'transaction_type'
  | 'mcc';

export type ConditionOp = 'contains' | 'equals' | 'starts_with' | 'ends_with' | 'regex' | 'between';

export interface RuleCondition {
  field: ConditionField;
  op: ConditionOp;
  value: string;
  value2?: string;
}

export interface RuleConditions {
  match: 'all' | 'any';
  items: RuleCondition[];
}

export interface EngineRule {
  id: string;
  is_active: boolean;
  priority: number;
  /** 'all' = every bank; otherwise one bank identifier. */
  bank_source: string;
  account_ref?: string | null;
  conditions: RuleConditions | null;
  /** Length of the text pattern; the more specific rule wins a tie. */
  specificity?: number;
  created_at?: string | null;
}

export interface EngineTransaction {
  /** Original bank description, untouched. */
  description: string;
  /** Optional precomputed normalizeDescription(description). */
  normalizedDescription?: string;
  /** Signed: negative = money out. */
  amount: number;
  direction?: 'debit' | 'credit' | null;
  bankSource?: string | null;
  accountRef?: string | null;
  counterparty?: string | null;
  transactionType?: string | null;
  mcc?: string | null;
}

const AMOUNT_TOLERANCE = 0.005;

/** Lower case, no accents, single spaces. */
export function foldText(s: string | null | undefined): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Description normalization: folds text and drops dates, long numbers and punctuation. */
export function normalizeDescription(s: string | null | undefined): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\d{2}[-/.]\d{2}[-/.]\d{2,4}/g, '')
    .replace(/\b\d{4,}\b/g, '')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function directionOf(tx: EngineTransaction): 'debit' | 'credit' {
  if (tx.direction === 'debit' || tx.direction === 'credit') return tx.direction;
  return tx.amount >= 0 ? 'credit' : 'debit';
}

export function isValidRegex(pattern: string): boolean {
  if (!pattern) return false;
  try {
    new RegExp(pattern, 'i');
    return true;
  } catch {
    return false;
  }
}

function parseNumber(s: string | undefined | null): number | null {
  if (s === undefined || s === null) return null;
  const cleaned = String(s).trim().replace(/\s/g, '').replace(',', '.');
  if (cleaned === '') return null;
  const n = parseFloat(cleaned);
  return isNaN(n) ? null : n;
}

function textOp(op: ConditionOp, haystack: string, needle: string): boolean {
  if (!needle) return false;
  switch (op) {
    case 'contains': return haystack.includes(needle);
    case 'equals': return haystack === needle;
    case 'starts_with': return haystack.startsWith(needle);
    case 'ends_with': return haystack.endsWith(needle);
    default: return false;
  }
}

function regexOp(source: string | null | undefined, pattern: string): boolean {
  if (!isValidRegex(pattern)) return false;
  return new RegExp(pattern, 'i').test(foldText(source));
}

export function matchesCondition(tx: EngineTransaction, c: RuleCondition): boolean {
  switch (c.field) {
    case 'description': {
      if (c.op === 'regex') return regexOp(tx.description, c.value);
      const hay = tx.normalizedDescription !== undefined ? tx.normalizedDescription : normalizeDescription(tx.description);
      return textOp(c.op, hay, normalizeDescription(c.value));
    }
    case 'counterparty': {
      if (!tx.counterparty) return false;
      if (c.op === 'regex') return regexOp(tx.counterparty, c.value);
      return textOp(c.op, normalizeDescription(tx.counterparty), normalizeDescription(c.value));
    }
    case 'amount': {
      const abs = Math.abs(tx.amount);
      if (c.op === 'between') {
        const min = parseNumber(c.value);
        const max = parseNumber(c.value2);
        if (min === null && max === null) return false;
        if (min !== null && abs < Math.abs(min) - AMOUNT_TOLERANCE) return false;
        if (max !== null && abs > Math.abs(max) + AMOUNT_TOLERANCE) return false;
        return true;
      }
      const target = parseNumber(c.value);
      if (target === null) return false;
      return Math.abs(abs - Math.abs(target)) <= AMOUNT_TOLERANCE;
    }
    case 'direction':
      return directionOf(tx) === c.value;
    case 'bank':
      return !!tx.bankSource && foldText(tx.bankSource) === foldText(c.value);
    case 'account':
      return !!tx.accountRef && foldText(tx.accountRef) === foldText(c.value);
    case 'transaction_type': {
      if (!tx.transactionType) return false;
      if (c.op === 'regex') return regexOp(tx.transactionType, c.value);
      return textOp(c.op === 'between' ? 'equals' : c.op, foldText(tx.transactionType), foldText(c.value));
    }
    case 'mcc':
      return !!tx.mcc && foldText(tx.mcc) === foldText(c.value);
    default:
      return false;
  }
}

/** A rule with an invalid regular expression never matches and is reported by this. */
export function hasInvalidRegex(conditions: RuleConditions | null): boolean {
  return !!conditions && conditions.items.some(c => c.op === 'regex' && !isValidRegex(c.value));
}

export function matchesConditions(tx: EngineTransaction, conditions: RuleConditions | null): boolean {
  if (!conditions || !conditions.items || conditions.items.length === 0) return false;
  if (hasInvalidRegex(conditions)) return false;
  return conditions.match === 'any'
    ? conditions.items.some(c => matchesCondition(tx, c))
    : conditions.items.every(c => matchesCondition(tx, c));
}

export function scopeRank(rule: EngineRule): number {
  if (rule.account_ref) return 2;
  if (rule.bank_source && rule.bank_source !== 'all') return 1;
  return 0;
}

export function ruleInScope(rule: EngineRule, tx: EngineTransaction): boolean {
  if (rule.bank_source && rule.bank_source !== 'all' && rule.bank_source !== (tx.bankSource || '')) return false;
  if (rule.account_ref && foldText(rule.account_ref) !== foldText(tx.accountRef)) return false;
  return true;
}

export function defaultSpecificity(conditions: RuleConditions | null): number {
  if (!conditions) return 0;
  return conditions.items.reduce((n, c) => n + (c.value || '').length + (c.value2 || '').length, 0);
}

/**
 * Deterministic order: priority, then narrower scope (account > bank > global),
 * then the more specific pattern, then the older rule, then the identifier.
 */
export function compareRules(a: EngineRule, b: EngineRule): number {
  if (a.priority !== b.priority) return b.priority - a.priority;
  const sa = scopeRank(a), sb = scopeRank(b);
  if (sa !== sb) return sb - sa;
  const pa = a.specificity ?? defaultSpecificity(a.conditions);
  const pb = b.specificity ?? defaultSpecificity(b.conditions);
  if (pa !== pb) return pb - pa;
  const ca = a.created_at || '', cb = b.created_at || '';
  if (ca !== cb) return ca < cb ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function sortRules<R extends EngineRule>(rules: R[]): R[] {
  return [...rules].sort(compareRules);
}

export function ruleMatches(rule: EngineRule, tx: EngineTransaction): boolean {
  return rule.is_active && ruleInScope(rule, tx) && matchesConditions(tx, rule.conditions);
}

/** Returns the winning rule for a transaction, or null. Pass rules already sorted to skip sorting. */
export function matchRule<R extends EngineRule>(tx: EngineTransaction, rules: R[], alreadySorted = false): R | null {
  const ordered = alreadySorted ? rules : sortRules(rules);
  const prepared: EngineTransaction =
    tx.normalizedDescription !== undefined ? tx : { ...tx, normalizedDescription: normalizeDescription(tx.description) };
  for (const rule of ordered) {
    if (ruleMatches(rule, prepared)) return rule;
  }
  return null;
}

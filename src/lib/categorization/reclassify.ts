import { supabase } from '@/integrations/supabase/client';
import { logAudit } from '../auditLogger';
import { matchRule, sortRules } from './engine';
import type { ImportRule, RuleTx } from '../importRules';

export type ReclassifyScope = 'uncategorized' | 'bank' | 'dates' | 'rule';

export interface ReclassifyOptions {
  scope: ReclassifyScope;
  bank?: string;
  account?: string;
  from?: string;
  to?: string;
  ruleId?: string;
  /** Also replace manual and pre-existing categories. Off by default. */
  includeProtected: boolean;
}

export interface ReclassifyChange {
  tx: RuleTx;
  rule: ImportRule;
}

export interface ReclassifyPreview {
  considered: number;
  changes: ReclassifyChange[];
  skippedProtected: number;
  unmatched: number;
  unchanged: number;
}

/** A category chosen by hand, or one that existed before methods were recorded, is protected. */
export function isProtected(tx: Pick<RuleTx, 'category_id' | 'categorization_method'>): boolean {
  if (!tx.category_id) return false;
  return tx.categorization_method !== 'rule';
}

function inScope(tx: RuleTx, o: ReclassifyOptions): boolean {
  switch (o.scope) {
    case 'uncategorized': return !tx.category_id;
    case 'bank':
      if (!o.bank) return false;
      if ((tx.bank_source || 'manual') !== o.bank) return false;
      if (o.account && tx.account_ref !== o.account) return false;
      return true;
    case 'dates':
      if (!o.from && !o.to) return false;
      if (o.from && tx.date < o.from) return false;
      if (o.to && tx.date > o.to) return false;
      return true;
    case 'rule': return !!o.ruleId;
    default: return false;
  }
}

/** Dry run: lists what would change, without writing anything. */
export function buildReclassifyPreview(txs: RuleTx[], rules: ImportRule[], o: ReclassifyOptions): ReclassifyPreview {
  const sorted = sortRules(rules);
  const preview: ReclassifyPreview = { considered: 0, changes: [], skippedProtected: 0, unmatched: 0, unchanged: 0 };
  for (const tx of txs) {
    if (!inScope(tx, o)) continue;
    // Movements generated from a card keep following their card.
    if (tx.auto_generated && tx.linked_transaction_id) continue;
    const rule = matchRule(tx.engine, sorted, true);
    if (o.scope === 'rule' && rule?.id !== o.ruleId) continue;
    preview.considered++;
    if (!rule || rule.rule_type !== 'categorize' || !rule.category_id) { preview.unmatched++; continue; }
    const sameTarget = tx.category_id === rule.category_id
      && (tx.subcategory_id || null) === (rule.subcategory_id || null)
      && (!rule.macro_group || rule.macro_group === tx.macro_group);
    if (sameTarget) { preview.unchanged++; continue; }
    if (isProtected(tx) && !o.includeProtected) { preview.skippedProtected++; continue; }
    preview.changes.push({ tx, rule });
  }
  return preview;
}

export async function applyReclassify(
  userId: string,
  changes: ReclassifyChange[],
  onProgress?: (done: number) => void
): Promise<{ updated: number; errors: number }> {
  let updated = 0, errors = 0;
  for (let i = 0; i < changes.length; i++) {
    const { tx, rule } = changes[i];
    const oldData = {
      category_id: tx.category_id,
      subcategory_id: tx.subcategory_id,
      macro_group: tx.macro_group,
      categorization_method: tx.categorization_method,
      categorized_by_rule_id: tx.categorized_by_rule_id,
    };
    const newData = {
      category_id: rule.category_id,
      subcategory_id: rule.subcategory_id,
      macro_group: rule.macro_group || tx.macro_group,
      categorization_method: 'rule',
      categorized_by_rule_id: rule.id,
      categorized_at: new Date().toISOString(),
    };
    const { error } = await supabase.from('transactions').update(newData).eq('id', tx.id);
    if (error) errors++;
    else {
      updated++;
      await logAudit({ userId, action: 'update', entityType: 'transaction', entityId: tx.id, oldData, newData, source: 'reclassify' });
    }
    onProgress?.(i + 1);
  }
  return { updated, errors };
}

import { normalizeDescription, RuleConditions } from './engine';

/**
 * Previous matching, kept unchanged so its results can be compared with the
 * unified engine and so the import can go back to it.
 */
export interface LegacyRule {
  id: string;
  is_active: boolean;
  priority: number;
  bank_source: string;
  match_field: string;
  match_pattern: string;
}

export interface LegacyRow {
  description: string;
  amount: number;
  bankSource: string;
}

export function findMatchingRuleLegacy<R extends LegacyRule>(row: LegacyRow, rules: R[]): R | null {
  const normRow = normalizeDescription(row.description);
  const sign = row.amount >= 0 ? '+' : '-';

  const sorted = [...rules]
    .filter(r => r.is_active && r.match_field !== 'conditions' && (r.bank_source === 'all' || r.bank_source === row.bankSource))
    .sort((a, b) => b.priority - a.priority || b.match_pattern.length - a.match_pattern.length);

  for (const rule of sorted) {
    const pattern = rule.match_pattern;
    if (!pattern) continue;

    if (rule.match_field === 'description+amount') {
      const idx = pattern.lastIndexOf('|=');
      if (idx < 0) continue;
      const descPart = pattern.slice(0, idx);
      const amountPart = parseFloat(pattern.slice(idx + 2));
      if (!descPart || isNaN(amountPart)) continue;
      if (!normRow.includes(descPart)) continue;
      if (Math.abs(Math.abs(row.amount) - Math.abs(amountPart)) > 0.005) continue;
      return rule;
    }

    if (rule.match_field === 'description+sign') {
      const ruleSign = pattern.endsWith('|+') ? '+' : pattern.endsWith('|-') ? '-' : null;
      const descPart = ruleSign ? pattern.slice(0, -2) : pattern;
      if (!normRow.includes(descPart)) continue;
      if (ruleSign && ruleSign !== sign) continue;
      return rule;
    }

    if (!normRow.includes(pattern)) continue;
    return rule;
  }
  return null;
}

/** Translates the previous pattern format into the unified condition list. */
export function legacyToConditions(matchField: string, matchPattern: string): RuleConditions {
  const p = matchPattern || '';
  if (matchField === 'description+amount') {
    const idx = p.lastIndexOf('|=');
    if (idx >= 0) {
      return {
        match: 'all',
        items: [
          { field: 'description', op: 'contains', value: p.slice(0, idx) },
          { field: 'amount', op: 'equals', value: p.slice(idx + 2) },
        ],
      };
    }
  }
  if (matchField === 'description+sign' && (p.endsWith('|+') || p.endsWith('|-'))) {
    return {
      match: 'all',
      items: [
        { field: 'description', op: 'contains', value: p.slice(0, -2) },
        { field: 'direction', op: 'equals', value: p.endsWith('|+') ? 'credit' : 'debit' },
      ],
    };
  }
  return { match: 'all', items: [{ field: 'description', op: 'contains', value: p }] };
}

/**
 * Writes the previous format when the conditions can be expressed in it,
 * otherwise marks the rule as unified-only ('conditions').
 */
export function conditionsToLegacy(c: RuleConditions): { match_field: string; match_pattern: string } {
  const items = c.items || [];
  const desc = items.find(i => i.field === 'description' && i.op === 'contains');
  const summary = items.map(i => `${i.field}:${i.op}:${i.value}${i.value2 ? '..' + i.value2 : ''}`).join(c.match === 'any' ? ' | ' : ' & ');
  if (desc && (c.match === 'all' || items.length === 1)) {
    const text = normalizeDescription(desc.value);
    if (text && items.length === 1) return { match_field: 'description', match_pattern: text };
    if (text && items.length === 2) {
      const other = items.find(i => i !== desc)!;
      if (other.field === 'amount' && other.op === 'equals') {
        const n = parseFloat(String(other.value).replace(',', '.'));
        if (!isNaN(n)) return { match_field: 'description+amount', match_pattern: `${text}|=${Math.abs(n).toFixed(2)}` };
      }
      if (other.field === 'direction' && (other.value === 'credit' || other.value === 'debit')) {
        return { match_field: 'description+sign', match_pattern: `${text}|${other.value === 'credit' ? '+' : '-'}` };
      }
    }
  }
  return { match_field: 'conditions', match_pattern: summary || '-' };
}

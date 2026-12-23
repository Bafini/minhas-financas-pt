import React from 'react';
import { Button } from '@/components/ui/button';
import type { ImportRule } from '@/lib/importRules';

export const BANK_LABELS: Record<string, string> = {
  all: 'Todos os bancos',
  cgd: 'CGD',
  revolut: 'Revolut',
  wizink: 'Wizink',
  manual: 'Manual',
  telegram: 'Telegram',
};

export const BANK_CHOICES = ['cgd', 'revolut', 'wizink', 'manual'];

export const bankLabel = (b: string | null | undefined) => BANK_LABELS[b || 'manual'] || (b || '').toUpperCase();

export function scopeLabel(r: Pick<ImportRule, 'bank_source' | 'account_ref'>): string {
  if (r.account_ref) return `${bankLabel(r.bank_source)} · conta ${r.account_ref}`;
  return r.bank_source === 'all' ? 'Global' : bankLabel(r.bank_source);
}

export function makeCategoryNames(categories: any[]) {
  const cat = new Map<string, string>();
  const sub = new Map<string, string>();
  (categories || []).forEach((c: any) => {
    cat.set(c.id, c.name);
    (c.subcategories || []).forEach((s: any) => sub.set(s.id, s.name));
  });
  return (categoryId: string | null | undefined, subcategoryId?: string | null) => {
    if (!categoryId) return '—';
    const c = cat.get(categoryId) || '—';
    const s = subcategoryId ? sub.get(subcategoryId) : null;
    return s ? `${c} › ${s}` : c;
  };
}

export const PAGE_SIZE = 50;

export const Pager: React.FC<{ page: number; total: number; onPage: (p: number) => void; pageSize?: number }> = ({ page, total, onPage, pageSize = PAGE_SIZE }) => {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-end gap-2 px-3 py-2 text-xs text-muted-foreground">
      <span>Página {page + 1} de {pages}</span>
      <Button size="sm" variant="outline" className="h-7" disabled={page === 0} onClick={() => onPage(page - 1)}>Anterior</Button>
      <Button size="sm" variant="outline" className="h-7" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>Seguinte</Button>
    </div>
  );
};

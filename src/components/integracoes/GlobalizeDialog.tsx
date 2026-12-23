import React, { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '@/lib/formatters';
import { useDateFormat } from '@/contexts/DateFormatContext';
import { ImportRule, RuleTx, describeConditions, globalizeRules } from '@/lib/importRules';
import { newlyReachedByGlobal } from '@/lib/categorization/analysis';
import { bankLabel } from './rulesShared';

interface Props {
  group: ImportRule[] | null;
  onClose: () => void;
  onDone: () => void;
  categoryName: (c: string | null | undefined, s?: string | null) => string;
  loadTransactions: () => Promise<RuleTx[]>;
}

/** Shows what a global rule would newly reach before converting bank rules into it. */
const GlobalizeDialog: React.FC<Props> = ({ group, onClose, onDone, categoryName, loadTransactions }) => {
  const { fd } = useDateFormat();
  const [reached, setReached] = useState<RuleTx[] | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setReached(null);
    if (!group) return;
    let cancelled = false;
    loadTransactions()
      .then(txs => { if (!cancelled) setReached(newlyReachedByGlobal(group, txs)); })
      .catch(() => { if (!cancelled) setReached([]); });
    return () => { cancelled = true; };
  }, [group]);

  if (!group) return null;
  const first = group[0];

  const confirm = async () => {
    setSaving(true);
    try {
      await globalizeRules(group);
      toast.success('Regra convertida em global');
      onDone();
      onClose();
    } catch (e: any) {
      toast.error(e.message || 'Erro ao converter a regra');
    } finally { setSaving(false); }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="flex max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-2xl flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>Tornar regra global</DialogTitle>
          <DialogDescription>
            A regra passa a aplicar-se a todos os bancos.
            {group.length > 1 && ` As outras ${group.length - 1} regras iguais ficam desativadas, sem serem apagadas.`}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto text-sm">
          <div className="rounded-md border p-3 text-xs">
            <div className="font-mono">{describeConditions(first.conditions)}</div>
            <div className="mt-1 text-muted-foreground">
              Hoje em: {group.map(r => bankLabel(r.bank_source)).join(', ')} · Destino: {first.rule_type === 'ignore' ? 'Ignorar' : categoryName(first.category_id, first.subcategory_id)}
            </div>
          </div>
          {reached === null ? (
            <div className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />A calcular os movimentos abrangidos…</div>
          ) : (
            <>
              <Badge variant="outline" data-testid="globalize-reached">{reached.length} movimento(s) de outros bancos passam a corresponder</Badge>
              <div className="max-h-56 space-y-1 overflow-y-auto text-xs">
                {reached.slice(0, 50).map(t => (
                  <div key={t.id} className="flex items-center justify-between gap-2 border-b py-1">
                    <span className="min-w-0 flex-1 truncate"><span className="tabular-nums">{fd(t.date)}</span> · {bankLabel(t.bank_source)} · {t.engine.description || '—'}</span>
                    <span className="shrink-0 text-muted-foreground">{categoryName(t.category_id, t.subcategory_id)}</span>
                    <span className="financial-value shrink-0 tabular-nums">{formatCurrency(t.amount)}</span>
                  </div>
                ))}
                {reached.length > 50 && <div className="text-muted-foreground">… e mais {reached.length - 50}</div>}
              </div>
              <p className="text-xs text-muted-foreground">Os movimentos existentes não são alterados; a regra só conta para importações futuras, ou se usar «Reclassificar movimentos».</p>
            </>
          )}
        </div>
        <DialogFooter className="shrink-0 border-t pt-3">
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={confirm} disabled={saving || reached === null}>Tornar global</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default GlobalizeDialog;

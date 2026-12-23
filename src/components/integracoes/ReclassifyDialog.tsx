import React, { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '@/lib/formatters';
import { useDateFormat } from '@/contexts/DateFormatContext';
import { ImportRule, RuleTx } from '@/lib/importRules';
import { ReclassifyPreview, ReclassifyScope, applyReclassify, buildReclassifyPreview } from '@/lib/categorization/reclassify';
import { BANK_CHOICES, Pager, PAGE_SIZE, bankLabel } from './rulesShared';

interface Props {
  open: boolean;
  onClose: () => void;
  userId: string;
  rules: ImportRule[];
  /** Preselected rule for "movements affected by this rule". */
  initialRuleId?: string | null;
  categoryName: (c: string | null | undefined, s?: string | null) => string;
  loadTransactions: () => Promise<RuleTx[]>;
  onApplied: () => void;
}

const ReclassifyDialog: React.FC<Props> = ({ open, onClose, userId, rules, initialRuleId, categoryName, loadTransactions, onApplied }) => {
  const { fd } = useDateFormat();
  const [scope, setScope] = useState<ReclassifyScope>('uncategorized');
  const [bank, setBank] = useState('cgd');
  const [account, setAccount] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [ruleId, setRuleId] = useState('');
  const [includeProtected, setIncludeProtected] = useState(false);
  const [preview, setPreview] = useState<ReclassifyPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (!open) return;
    setPreview(null); setProgress(null); setPage(0); setIncludeProtected(false);
    if (initialRuleId) { setScope('rule'); setRuleId(initialRuleId); } else { setScope('uncategorized'); }
  }, [open, initialRuleId]);

  const categorizeRules = useMemo(() => rules.filter(r => r.rule_type === 'categorize' && r.is_active), [rules]);
  const reset = () => { setPreview(null); setPage(0); };

  const runPreview = async () => {
    setLoading(true);
    try {
      const txs = await loadTransactions();
      setPreview(buildReclassifyPreview(txs, rules, {
        scope, bank, account: account.trim() || undefined, from: from || undefined, to: to || undefined,
        ruleId: ruleId || undefined, includeProtected,
      }));
      setPage(0);
    } catch (e: any) {
      toast.error(e.message || 'Não foi possível carregar os movimentos');
    } finally { setLoading(false); }
  };

  const apply = async () => {
    if (!preview || preview.changes.length === 0) return;
    setProgress(0);
    const res = await applyReclassify(userId, preview.changes, setProgress);
    setProgress(null);
    if (res.errors > 0) toast.error(`${res.updated} atualizados, ${res.errors} com erro`);
    else toast.success(`${res.updated} movimentos reclassificados`);
    onApplied();
    onClose();
  };

  const rows = preview ? preview.changes.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) : [];
  const canPreview = scope === 'uncategorized' || (scope === 'bank' && !!bank) || (scope === 'dates' && (!!from || !!to)) || (scope === 'rule' && !!ruleId);

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && progress === null) onClose(); }}>
      <DialogContent className="flex max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-4xl flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>Reclassificar movimentos</DialogTitle>
          <DialogDescription>Escolha os movimentos, veja a pré-visualização e só depois aplique. Nada é alterado antes de carregar em «Aplicar».</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          <RadioGroup value={scope} onValueChange={v => { setScope(v as ReclassifyScope); reset(); }} className="grid gap-2 sm:grid-cols-2">
            {([
              ['uncategorized', 'Todos os movimentos sem categoria'],
              ['bank', 'Movimentos de um banco ou conta'],
              ['dates', 'Movimentos num intervalo de datas'],
              ['rule', 'Movimentos abrangidos por uma regra'],
            ] as [ReclassifyScope, string][]).map(([v, label]) => (
              <div key={v} className="flex items-center gap-2 rounded-md border p-2">
                <RadioGroupItem value={v} id={`scope-${v}`} />
                <Label htmlFor={`scope-${v}`} className="cursor-pointer text-sm font-normal">{label}</Label>
              </div>
            ))}
          </RadioGroup>

          {scope === 'bank' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Banco</Label>
                <Select value={bank} onValueChange={v => { setBank(v); reset(); }}>
                  <SelectTrigger aria-label="Banco"><SelectValue /></SelectTrigger>
                  <SelectContent>{BANK_CHOICES.map(b => <SelectItem key={b} value={b}>{bankLabel(b)}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="reclass-account">Conta (opcional)</Label>
                <Input id="reclass-account" value={account} onChange={e => { setAccount(e.target.value); reset(); }} />
              </div>
            </div>
          )}
          {scope === 'dates' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor="reclass-from">De</Label><Input id="reclass-from" type="date" value={from} onChange={e => { setFrom(e.target.value); reset(); }} /></div>
              <div className="space-y-1"><Label htmlFor="reclass-to">Até</Label><Input id="reclass-to" type="date" value={to} onChange={e => { setTo(e.target.value); reset(); }} /></div>
            </div>
          )}
          {scope === 'rule' && (
            <div className="space-y-1">
              <Label>Regra</Label>
              <Select value={ruleId} onValueChange={v => { setRuleId(v); reset(); }}>
                <SelectTrigger aria-label="Regra"><SelectValue placeholder="Escolher regra" /></SelectTrigger>
                <SelectContent className="max-h-72">
                  {categorizeRules.map(r => <SelectItem key={r.id} value={r.id}>{r.name || r.match_pattern} · {bankLabel(r.bank_source === 'all' ? 'all' : r.bank_source)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="flex items-start gap-2 rounded-md border p-3">
            <Checkbox id="reclass-protected" checked={includeProtected} onCheckedChange={v => { setIncludeProtected(!!v); reset(); }} />
            <div>
              <Label htmlFor="reclass-protected" className="cursor-pointer text-sm">Substituir também categorias manuais</Label>
              <p className="text-xs text-muted-foreground">Por omissão, as categorias escolhidas à mão e todas as que já existiam antes deste motor ficam intactas.</p>
            </div>
          </div>

          <Button variant="secondary" onClick={runPreview} disabled={!canPreview || loading}>
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Pré-visualizar
          </Button>

          {preview && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2 text-xs">
                <Badge variant="outline">{preview.considered} analisados</Badge>
                <Badge className="border-0 bg-primary/10 text-primary" data-testid="reclass-changes">{preview.changes.length} a alterar</Badge>
                <Badge variant="outline">{preview.skippedProtected} protegidos (não alterados)</Badge>
                <Badge variant="outline">{preview.unchanged} já corretos</Badge>
                <Badge variant="outline">{preview.unmatched} sem regra</Badge>
              </div>
              {preview.changes.length > 0 && (
                <div className="overflow-x-auto rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Data</TableHead><TableHead>Descrição</TableHead><TableHead className="text-right">Valor</TableHead>
                        <TableHead>Categoria atual</TableHead><TableHead>Categoria proposta</TableHead><TableHead>Regra</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map(({ tx, rule }) => (
                        <TableRow key={tx.id}>
                          <TableCell className="whitespace-nowrap text-xs tabular-nums">{fd(tx.date)}</TableCell>
                          <TableCell className="max-w-[220px] truncate text-xs" title={tx.engine.description}>{tx.engine.description || '—'}</TableCell>
                          <TableCell className="financial-value text-right text-xs tabular-nums">{formatCurrency(tx.amount)}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{categoryName(tx.category_id, tx.subcategory_id)}</TableCell>
                          <TableCell className="text-xs">{categoryName(rule.category_id, rule.subcategory_id)}</TableCell>
                          <TableCell className="max-w-[160px] truncate text-xs">{rule.name || rule.match_pattern}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <Pager page={page} total={preview.changes.length} onPage={setPage} />
                </div>
              )}
            </div>
          )}
          {progress !== null && preview && <Progress value={(progress / Math.max(1, preview.changes.length)) * 100} />}
        </div>
        <DialogFooter className="shrink-0 border-t pt-3">
          <Button variant="outline" onClick={onClose} disabled={progress !== null}>Fechar</Button>
          <Button onClick={apply} disabled={!preview || preview.changes.length === 0 || progress !== null}>
            Aplicar {preview ? preview.changes.length : 0} alterações
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ReclassifyDialog;

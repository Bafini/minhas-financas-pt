import React, { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useDateFormat } from '@/contexts/DateFormatContext';
import { EngineMode, ImportRule, RuleTx, describeConditions, setEngineMode } from '@/lib/importRules';
import { RuleAnalysis, RuleGroup, compareEngines } from '@/lib/categorization/analysis';
import { Pager, PAGE_SIZE, bankLabel, scopeLabel } from './rulesShared';

interface Props {
  open: boolean;
  onClose: () => void;
  userId: string;
  mode: EngineMode;
  rules: ImportRule[];
  analysis: RuleAnalysis;
  categoryName: (c: string | null | undefined, s?: string | null) => string;
  loadTransactions: () => Promise<RuleTx[]>;
  onModeChanged: () => void;
  onGlobalize: (group: ImportRule[]) => void;
}

const MigrationPreview: React.FC<Props> = ({ open, onClose, userId, mode, rules, analysis, categoryName, loadTransactions, onModeChanged, onGlobalize }) => {
  const { fd } = useDateFormat();
  const [txs, setTxs] = useState<RuleTx[] | null>(null);
  const [rulePage, setRulePage] = useState(0);
  const [txPage, setTxPage] = useState(0);
  const [accept, setAccept] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAccept(false);
    let cancelled = false;
    loadTransactions().then(t => { if (!cancelled) setTxs(t); }).catch(() => { if (!cancelled) setTxs([]); });
    return () => { cancelled = true; };
  }, [open]);

  const comparison = useMemo(() => {
    if (!txs) return null;
    const rows = compareEngines(rules, txs.filter(t => !!t.bank_source));
    // Differences first, then the rest by date.
    return rows.sort((a, b) => (a.same === b.same ? (a.tx.date < b.tx.date ? 1 : -1) : a.same ? 1 : -1));
  }, [txs, rules]);
  const differences = comparison ? comparison.filter(c => !c.same).length : 0;

  const target = (r: ImportRule | null) => !r ? 'Sem regra' : r.rule_type === 'ignore' ? 'Ignorar' : categoryName(r.category_id, r.subcategory_id);

  const switchMode = async (next: EngineMode) => {
    setSaving(true);
    try {
      await setEngineMode(userId, next);
      toast.success(next === 'unified' ? 'Novo motor de regras ativado' : 'Voltou ao motor anterior');
      onModeChanged();
    } catch (e: any) {
      toast.error(e.message || 'Não foi possível alterar o motor');
    } finally { setSaving(false); }
  };

  const groupTable = (groups: RuleGroup[], empty: string, action?: boolean) => groups.length === 0 ? (
    <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>
  ) : (
    <div className="overflow-x-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow><TableHead>Condições</TableHead><TableHead>Regras</TableHead>{action && <TableHead></TableHead>}</TableRow>
        </TableHeader>
        <TableBody>
          {groups.map(g => (
            <TableRow key={g.key}>
              <TableCell className="max-w-[280px] text-xs font-mono">{describeConditions(g.rules[0].conditions)}</TableCell>
              <TableCell className="text-xs">
                {g.rules.map(r => <div key={r.id}><span className="font-medium">{scopeLabel(r)}</span> → {target(r)}</div>)}
              </TableCell>
              {action && (
                <TableCell className="text-right">
                  <Button size="sm" variant="outline" className="h-7 text-xs" disabled={mode !== 'unified'} onClick={() => onGlobalize(g.rules)}
                    title={mode !== 'unified' ? 'Disponível depois de ativar o novo motor' : undefined}>
                    Ver impacto e tornar global
                  </Button>
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );

  const ruleRows = rules.slice(rulePage * PAGE_SIZE, (rulePage + 1) * PAGE_SIZE);
  const txRows = comparison ? comparison.slice(txPage * PAGE_SIZE, (txPage + 1) * PAGE_SIZE) : [];

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="flex max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-5xl flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>Pré-visualização da migração</DialogTitle>
          <DialogDescription>
            Compara o motor anterior com o novo motor unificado, sem alterar nenhum movimento. As regras anteriores continuam guardadas.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="outline">{mode === 'unified' ? 'Motor em uso: unificado' : 'Motor em uso: anterior'}</Badge>
          {comparison === null ? (
            <span className="flex items-center gap-1 text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" />A comparar movimentos…</span>
          ) : differences === 0 ? (
            <Badge className="border-0 bg-income-muted text-income" data-testid="migration-equal"><CheckCircle2 className="mr-1 h-3 w-3" />{comparison.length} movimentos importados: resultado igual nos dois motores</Badge>
          ) : (
            <Badge className="border-0 bg-warning-muted text-warning" data-testid="migration-diff"><AlertTriangle className="mr-1 h-3 w-3" />{differences} movimentos com resultado diferente</Badge>
          )}
        </div>

        <Tabs defaultValue="rules" className="flex min-h-0 flex-1 flex-col">
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="rules">Regras ({rules.length})</TabsTrigger>
            <TabsTrigger value="dups">Duplicadas ({analysis.duplicates.length})</TabsTrigger>
            <TabsTrigger value="conflicts">Conflitos ({analysis.conflicts.length})</TabsTrigger>
            <TabsTrigger value="global">Sugestões globais ({analysis.globalSuggestions.length})</TabsTrigger>
            <TabsTrigger value="txs">Movimentos ({comparison ? comparison.length : '…'})</TabsTrigger>
          </TabsList>
          <div className="min-h-0 flex-1 overflow-y-auto pt-2">
            <TabsContent value="rules" className="mt-0">
              <div className="overflow-x-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow><TableHead>Banco</TableHead><TableHead>Formato anterior</TableHead><TableHead>Novo formato</TableHead><TableHead>Destino</TableHead><TableHead className="text-right">Prioridade</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {ruleRows.map(r => (
                      <TableRow key={r.id} className={!r.is_active ? 'opacity-50' : ''}>
                        <TableCell className="text-xs">{scopeLabel(r)}</TableCell>
                        <TableCell className="max-w-[240px] truncate text-xs font-mono" title={r.match_pattern}>{r.match_field === 'conditions' ? '— (só no novo motor)' : `${r.match_field}: ${r.match_pattern}`}</TableCell>
                        <TableCell className="max-w-[280px] text-xs">{describeConditions(r.conditions)}</TableCell>
                        <TableCell className="text-xs">{target(r)}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{r.priority}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <Pager page={rulePage} total={rules.length} onPage={setRulePage} />
              </div>
            </TabsContent>
            <TabsContent value="dups" className="mt-0 space-y-2">
              <p className="text-xs text-muted-foreground">Regras com as mesmas condições e o mesmo destino em mais de um sítio.</p>
              {groupTable(analysis.duplicates, 'Sem regras duplicadas.')}
            </TabsContent>
            <TabsContent value="conflicts" className="mt-0 space-y-2">
              <p className="text-xs text-muted-foreground">Regras com as mesmas condições, no mesmo âmbito, que apontam para destinos diferentes.</p>
              {groupTable(analysis.conflicts, 'Sem regras em conflito.')}
              {analysis.bankExceptions.length > 0 && (
                <>
                  <p className="pt-2 text-xs text-muted-foreground">Mesmas condições com destinos diferentes consoante o banco. Ficam específicas de cada banco e não são sugeridas como globais.</p>
                  {groupTable(analysis.bankExceptions, '')}
                </>
              )}
            </TabsContent>
            <TabsContent value="global" className="mt-0 space-y-2">
              <p className="text-xs text-muted-foreground">Regras iguais em dois ou mais bancos, com o mesmo destino. Nada é generalizado sem a sua confirmação.</p>
              {groupTable(analysis.globalSuggestions, 'Sem sugestões.', true)}
            </TabsContent>
            <TabsContent value="txs" className="mt-0">
              {comparison === null ? (
                <p className="py-6 text-center text-sm text-muted-foreground">A carregar…</p>
              ) : (
                <div className="overflow-x-auto rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow><TableHead>Data</TableHead><TableHead>Banco</TableHead><TableHead>Descrição</TableHead><TableHead>Categoria atual</TableHead><TableHead>Motor anterior</TableHead><TableHead>Motor novo</TableHead></TableRow>
                    </TableHeader>
                    <TableBody>
                      {txRows.map(c => (
                        <TableRow key={c.tx.id} className={!c.same ? 'bg-warning-muted/40' : ''}>
                          <TableCell className="whitespace-nowrap text-xs tabular-nums">{fd(c.tx.date)}</TableCell>
                          <TableCell className="text-xs">{bankLabel(c.tx.bank_source)}</TableCell>
                          <TableCell className="max-w-[220px] truncate text-xs" title={c.tx.engine.description}>{c.tx.engine.description || '—'}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{categoryName(c.tx.category_id, c.tx.subcategory_id)}</TableCell>
                          <TableCell className="text-xs">{target(c.legacy)}</TableCell>
                          <TableCell className="text-xs">{target(c.unified)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <Pager page={txPage} total={comparison.length} onPage={setTxPage} />
                </div>
              )}
            </TabsContent>
          </div>
        </Tabs>

        <DialogFooter className="shrink-0 flex-col gap-2 border-t pt-3 sm:flex-row sm:items-center">
          {mode === 'legacy' && differences > 0 && (
            <div className="mr-auto flex items-center gap-2">
              <Checkbox id="accept-diff" checked={accept} onCheckedChange={v => setAccept(!!v)} />
              <Label htmlFor="accept-diff" className="cursor-pointer text-xs font-normal">Aceito as diferenças mostradas</Label>
            </div>
          )}
          <Button variant="outline" onClick={onClose}>Fechar</Button>
          {mode === 'legacy' ? (
            <Button onClick={() => switchMode('unified')} disabled={saving || comparison === null || (differences > 0 && !accept)}>
              Validar e ativar o novo motor
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => switchMode('legacy')} disabled={saving}>Voltar ao motor anterior</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default MigrationPreview;

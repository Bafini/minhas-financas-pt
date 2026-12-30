import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import {
  Backup, PasswordRequiredError, RestoreMode, RestoreResult, ValidationResult, cancelRestore, entitiesFor, entityLabel,
  restoreBackup, restoreBlockers, restoreReport, userMessage,
} from '@/lib/backup';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CheckCircle2, Download, Info, Loader2, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { ReadyFile, createBackupFile, passwordProblem } from './CreateBackupCard';
import {
  CountsList, FileDrop, IssueList, LoadedFile, PasswordField, ValidationView, accountStateKey, backupRpc, deliverFile,
  downloadText, fmtBytes, historyKey, openAndValidate, readFile, useAccountState,
} from './shared';

const STEPS = ['Selecionar ficheiro', 'Validar cópia', 'Pré-visualização', 'Confirmação', 'Relatório'] as const;

const Stepper: React.FC<{ step: number }> = ({ step }) => (
  <ol className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Passos do restauro">
    {STEPS.map((s, i) => (
      <li key={s} aria-current={i === step ? 'step' : undefined}
        className={cn('flex items-center gap-1.5', i === step ? 'font-medium text-foreground' : 'text-muted-foreground')}>
        <span className={cn('flex h-5 w-5 items-center justify-center rounded-full border text-[10px] tabular-nums', i < step && 'border-income text-income', i === step && 'border-primary')}>{i + 1}</span>{s}
      </li>
    ))}
  </ol>
);

const UploadNotice = () => (
  <p className="flex items-start gap-2 rounded-md border p-3 text-xs text-muted-foreground">
    <Info className="mt-0.5 h-4 w-4 shrink-0" />
    <span>A cifra e a decifra da cópia acontecem neste dispositivo. Para restaurar, os registos já decifrados são enviados temporariamente para a base de dados de destino; são apagados quando o restauro termina, é cancelado ou falha e, no máximo, 24 horas depois.</span>
  </p>
);

const RestoreWizard: React.FC<{ userId: string; email: string }> = ({ userId, email }) => {
  const qc = useQueryClient();
  const stateQ = useAccountState(userId);
  const [step, setStep] = useState(0);
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [filePassword, setFilePassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ result: ValidationResult; encrypted: boolean } | null>(null);
  const [mode, setMode] = useState<RestoreMode | null>(null);
  // Confirmation
  const [understood, setUnderstood] = useState(false);
  const [safetyPw, setSafetyPw] = useState('');
  const [safetyPw2, setSafetyPw2] = useState('');
  const [safety, setSafety] = useState<ReadyFile | null>(null);
  const [safetyDownloaded, setSafetyDownloaded] = useState(false);
  const [typed, setTyped] = useState('');
  const [accountPw, setAccountPw] = useState('');
  const [progress, setProgress] = useState<{ pct: number; label: string } | null>(null);
  const [done, setDone] = useState<RestoreResult | null>(null);

  const backup: Backup | null = outcome?.result.backup ?? null;
  const kind = outcome?.result.summary?.kind ?? 'full';
  const blockers = stateQ.data && outcome?.result.summary ? restoreBlockers(kind, stateQ.data) : null;
  const current = stateQ.data?.counts ?? {};
  const entities = entitiesFor(kind).filter(e => !e.single).map(e => e.entity);

  const reset = () => {
    setStep(0); setFile(null); setNeedsPassword(false); setFilePassword(''); setFatal(null); setOutcome(null); setMode(null);
    setUnderstood(false); setSafetyPw(''); setSafetyPw2(''); setSafety(null); setSafetyDownloaded(false); setTyped(''); setAccountPw('');
    setProgress(null); setDone(null);
  };

  const validate = async (f: LoadedFile, pw: string | null) => {
    setBusy(true); setFatal(null);
    try {
      const r = await openAndValidate(f, pw);
      setOutcome(r); setNeedsPassword(false); setFilePassword(''); setStep(1);
      qc.invalidateQueries({ queryKey: accountStateKey(userId) });
    } catch (e) {
      if (e instanceof PasswordRequiredError) setNeedsPassword(true);
      else setFatal(userMessage(e));
    } finally { setBusy(false); }
  };
  const pick = async (f: File) => {
    reset();
    try { const loaded = await readFile(f); setFile(loaded); await validate(loaded, null); }
    catch (e) { toast.error(userMessage(e)); }
  };

  const predicted = (entity: string): string => {
    const inBackup = backup?.metadata.record_counts[entity] ?? 0, now = current[entity] ?? 0;
    if (mode === 'replace') return now === 0 && inBackup === 0 ? 'Sem alterações' : `Apagar ${now.toLocaleString('pt-PT')} e criar ${inBackup.toLocaleString('pt-PT')}`;
    if (mode === 'fresh') {
      if (entity === 'categories' || entity === 'subcategories') return now > 0 ? `Substituir ${now.toLocaleString('pt-PT')} iniciais por ${inBackup.toLocaleString('pt-PT')}` : `Criar ${inBackup.toLocaleString('pt-PT')}`;
      return inBackup ? `Criar ${inBackup.toLocaleString('pt-PT')}` : 'Sem alterações';
    }
    return 'Escolha um modo';
  };

  const makeSafety = async () => {
    const problem = passwordProblem(safetyPw, safetyPw2);
    if (problem) { toast.error(problem); return; }
    setBusy(true); setSafety(null); setSafetyDownloaded(false); setProgress({ pct: 0, label: 'A iniciar…' });
    try {
      setSafety(await createBackupFile('full', 'safety', safetyPw, (pct, label) => setProgress({ pct, label })));
      setSafetyPw(''); setSafetyPw2('');
    } catch (e) { toast.error(userMessage(e)); }
    finally { setBusy(false); setProgress(null); qc.invalidateQueries({ queryKey: historyKey(userId) }); }
  };

  const canRun = !!backup && !!mode && !busy && (mode === 'fresh'
    ? understood
    : !!safety && safetyDownloaded && typed === 'RESTAURAR' && accountPw.length > 0);

  const run = async () => {
    if (!backup || !mode) return;
    setBusy(true); setFatal(null); setProgress({ pct: 0, label: 'A preparar…' });
    try {
      if (mode === 'replace') {
        // Recent proof of identity; the database checks the time of this sign-in itself.
        const { error } = await supabase.auth.signInWithPassword({ email, password: accountPw });
        if (error) throw new Error('A palavra-passe da conta não está correta.');
      }
      const res = await restoreBackup(backupRpc, backup, {
        mode, safetyBackupId: mode === 'replace' ? safety?.historyId : null,
        onProgress: p => setProgress(p.phase === 'commit'
          ? { pct: 92, label: 'A restaurar e a verificar na base de dados…' }
          : { pct: p.total ? Math.round((p.done / p.total) * 90) : 45, label: `A enviar ${entityLabel(p.phase).toLowerCase()}…` }),
      });
      setDone(res); setStep(4);
      setAccountPw(''); setTyped('');
      // Everything on screen may now be stale.
      qc.invalidateQueries();
      toast.success('Cópia de segurança restaurada com sucesso.');
    } catch (e) {
      setFatal(userMessage(e));
      if (mode === 'replace') { setSafety(null); setSafetyDownloaded(false); setTyped(''); }
      qc.invalidateQueries({ queryKey: accountStateKey(userId) });
    } finally { setBusy(false); setProgress(null); }
  };

  const cancel = async () => { await cancelRestore(backupRpc); reset(); };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Restaurar cópia de segurança</CardTitle>
        <CardDescription>Nada é alterado até à confirmação final. O restauro é feito de uma só vez: ou fica completo e verificado, ou os dados ficam exatamente como estavam.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Stepper step={step} />

        {step === 0 && (
          <>
            <FileDrop id="restore-file" onFile={pick} disabled={busy} />
            {file && <p className="break-all text-xs text-muted-foreground">{file.name} · {fmtBytes(file.size)}</p>}
            {needsPassword && file && (
              <form className="flex flex-wrap items-end gap-3" onSubmit={e => { e.preventDefault(); validate(file, filePassword); }}>
                <div className="min-w-[220px] flex-1"><PasswordField id="restore-file-password" label="Palavra-passe da cópia" value={filePassword} onChange={setFilePassword} autoComplete="off" disabled={busy} /></div>
                <Button type="submit" disabled={busy || !filePassword}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Abrir</Button>
              </form>
            )}
            {busy && !needsPassword && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />A abrir e a validar…</p>}
            {fatal && <IssueList title="Não foi possível abrir o ficheiro" items={[fatal]} tone="error" />}
          </>
        )}

        {step === 1 && outcome && (
          <>
            <p className="break-all text-xs text-muted-foreground">{file?.name} · {fmtBytes(file?.size)}</p>
            <ValidationView result={outcome.result} encrypted={outcome.encrypted} />
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={reset}>Escolher outro ficheiro</Button>
              <Button disabled={!outcome.result.ok} onClick={() => setStep(2)}>Continuar</Button>
            </div>
          </>
        )}

        {step === 2 && backup && outcome?.result.summary && (
          <>
            <RadioGroup value={mode ?? ''} onValueChange={v => setMode(v as RestoreMode)} className="grid gap-3 sm:grid-cols-2">
              {([['fresh', 'Restaurar numa conta nova', 'Para uma conta sem dados. As categorias iniciais são substituídas pelas da cópia.'],
                ['replace', 'Substituir dados existentes', 'Apaga os seus dados atuais e coloca os da cópia. Exige uma cópia dos dados atuais.']] as const).map(([value, title, text]) => {
                const why = blockers?.[value] ?? ['A verificar a conta…'];
                const disabled = why.length > 0;
                return (
                  <Label key={value} htmlFor={`restore-mode-${value}`} className={cn('flex items-start gap-3 rounded-lg border p-3 font-normal has-[:checked]:border-primary', disabled ? 'opacity-60' : 'cursor-pointer')}>
                    <RadioGroupItem id={`restore-mode-${value}`} value={value} disabled={disabled} className="mt-0.5" />
                    <span>
                      <span className="block text-sm font-medium">{title}</span>
                      <span className="block text-xs text-muted-foreground">{text}</span>
                      {disabled && <span className="mt-1 block text-xs text-warning" data-testid={`restore-blocked-${value}`}>Não disponível. {why.join(' ')}</span>}
                    </span>
                  </Label>
                );
              })}
            </RadioGroup>

            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tipo de dados</TableHead><TableHead className="text-right">Registos atuais</TableHead>
                    <TableHead className="text-right">Registos na cópia</TableHead><TableHead>Resultado previsto</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {entities.map(e => (
                    <TableRow key={e}>
                      <TableCell>{entityLabel(e)}</TableCell>
                      <TableCell className="text-right tabular-nums">{(current[e] ?? 0).toLocaleString('pt-PT')}</TableCell>
                      <TableCell className="text-right tabular-nums">{(backup.metadata.record_counts[e] ?? 0).toLocaleString('pt-PT')}</TableCell>
                      <TableCell className="text-xs">{predicted(e)}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell>Preferências</TableCell><TableCell className="text-right">1</TableCell><TableCell className="text-right">1</TableCell>
                    <TableCell className="text-xs">{mode ? 'Substituir pelas da cópia' : 'Escolha um modo'}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
            <ValidationView result={{ ...outcome.result, errors: [] }} encrypted={outcome.encrypted} />
            <div className="rounded-md border p-3 text-xs text-muted-foreground">
              <p className="mb-1 font-medium text-foreground">Não incluído nesta cópia</p>
              <ul className="list-disc space-y-0.5 pl-5">{backup.metadata.exclusions.map(x => <li key={x.item}>{x.item}</li>)}</ul>
              {kind === 'config' && <p className="mt-1">Cópia apenas de configuração: não contém movimentos nem histórico de importações.</p>}
            </div>
            <UploadNotice />
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setStep(1)}>Voltar</Button>
              <Button disabled={!mode} onClick={() => { setFatal(null); setStep(3); }}>Continuar</Button>
            </div>
          </>
        )}

        {step === 3 && backup && mode && (
          <>
            {mode === 'fresh' ? (
              <div className="space-y-3">
                <p className="text-sm">Os dados da cópia vão ser criados nesta conta. As categorias iniciais desta conta são substituídas pelas da cópia.</p>
                <CountsList counts={backup.metadata.record_counts} entities={entities} />
                <Label htmlFor="restore-understood" className="flex items-start gap-2 font-normal">
                  <Checkbox id="restore-understood" checked={understood} onCheckedChange={v => setUnderstood(v === true)} className="mt-0.5" />
                  <span className="text-sm">Confirmo que quero restaurar esta cópia nesta conta.</span>
                </Label>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2 rounded-lg border p-3">
                  <p className="text-sm font-medium">1. Cópia de segurança dos dados atuais</p>
                  <p className="text-xs text-muted-foreground">Obrigatória e criada agora. Se os seus dados mudarem depois desta cópia, o restauro é recusado e terá de criar outra.</p>
                  {!safety ? (
                    <>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <PasswordField id="safety-password" label="Palavra-passe para esta cópia" value={safetyPw} onChange={setSafetyPw} disabled={busy} />
                        <PasswordField id="safety-password-confirm" label="Confirmar palavra-passe" value={safetyPw2} onChange={setSafetyPw2} disabled={busy} />
                      </div>
                      <Button variant="outline" size="sm" onClick={makeSafety} disabled={busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Criar cópia dos dados atuais</Button>
                    </>
                  ) : (
                    <div className="space-y-2">
                      <p className="break-all text-xs text-muted-foreground">{safety.name} · {fmtBytes(safety.size)}</p>
                      <Button variant="outline" size="sm" onClick={async () => { await deliverFile(safety.blob, safety.name); setSafetyDownloaded(true); }}>
                        <Download className="mr-2 h-4 w-4" />Descarregar cópia dos dados atuais
                      </Button>
                      {safetyDownloaded && <p className="flex items-center gap-1.5 text-xs text-income"><CheckCircle2 className="h-3.5 w-3.5" />Descarregada. Confirme que o ficheiro ficou guardado.</p>}
                    </div>
                  )}
                </div>
                <div className="space-y-2 rounded-lg border border-destructive/40 p-3">
                  <p className="flex items-center gap-2 text-sm font-medium text-destructive"><ShieldAlert className="h-4 w-4" />2. O que vai ser substituído</p>
                  <ul className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                    {entities.map(e => (
                      <li key={e} className="flex justify-between gap-3">
                        <span className="text-muted-foreground">{entityLabel(e)}</span>
                        <span className="tabular-nums">{(current[e] ?? 0).toLocaleString('pt-PT')} → {(backup.metadata.record_counts[e] ?? 0).toLocaleString('pt-PT')}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">Também são substituídas as suas preferências. Logs, parcerias e a ligação ao Telegram não são tocados. Entradas antigas nos Logs podem deixar de corresponder a movimentos existentes.</p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="restore-typed">3. Escreva RESTAURAR para confirmar</Label>
                    <Input id="restore-typed" value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" disabled={busy} />
                  </div>
                  <PasswordField id="restore-account-password" label="4. Palavra-passe da sua conta" value={accountPw} onChange={setAccountPw} autoComplete="current-password" disabled={busy} />
                </div>
              </div>
            )}
            <UploadNotice />
            {progress && <div className="space-y-1.5" data-testid="restore-progress"><Progress value={progress.pct} /><p className="text-xs text-muted-foreground">{progress.label}</p></div>}
            {fatal && <IssueList title="O restauro não foi feito" items={[fatal]} tone="error" />}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={busy} onClick={() => setStep(2)}>Voltar</Button>
              <Button variant="outline" disabled={busy} onClick={cancel}>Cancelar</Button>
              <Button variant={mode === 'replace' ? 'destructive' : 'default'} disabled={!canRun} onClick={run}>
                {busy && progress && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{mode === 'replace' ? 'Substituir os meus dados' : 'Restaurar'}
              </Button>
            </div>
          </>
        )}

        {step === 4 && done && (
          <div className="space-y-3" data-testid="restore-report">
            <p className="flex items-center gap-2 text-sm font-medium text-income"><CheckCircle2 className="h-4 w-4" />Cópia de segurança restaurada com sucesso.</p>
            <CountsList counts={done.report.counts} entities={entities} />
            <ul className="space-y-0.5 text-xs text-muted-foreground">
              <li>Cada registo foi comparado campo a campo com a cópia antes de confirmar.</li>
              <li>{done.report.total_groups_compared.toLocaleString('pt-PT')} grupos de totais (mês, moeda, banco, categoria, sentido) coincidem.</li>
              <li>Identificadores mantidos: {done.report.ids_preserved.toLocaleString('pt-PT')}; regenerados: {done.report.ids_regenerated.toLocaleString('pt-PT')}.</li>
              <li>Envio {done.uploadMs} ms; restauro {done.commitMs} ms. Os dados temporários foram apagados.</li>
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => downloadText(restoreReport(file?.name ?? '', done, outcome?.result.warnings.map(w => w.message) ?? []), `relatorio-restauro-${new Date().toISOString().slice(0, 10)}.txt`)}>
                <Download className="mr-2 h-4 w-4" />Descarregar relatório
              </Button>
              <Button size="sm" onClick={() => window.location.reload()}>Concluir e recarregar a aplicação</Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default RestoreWizard;

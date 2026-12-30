import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  BackupKind, MAX_FILE_BYTES, WARN_RATIO, abandonExport, checkLimits, encryptedSize, entitiesFor, exportBackup,
  finishExport, serializeBackup, userMessage,
} from '@/lib/backup';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Progress } from '@/components/ui/progress';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { CheckCircle2, Download, Loader2, Lock, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { CountsList, IssueList, PasswordField, accountStateKey, backupRpc, deliverFile, fmtBytes, historyKey, useAccountState } from './shared';

export interface ReadyFile { blob: Blob; name: string; size: number; encrypted: boolean; historyId: string; movements: number; ms: { export: number; encrypt: number } }

/** Runs a whole export: read, check, encrypt, confirm with the server. Shared with the safety backup of a restore. */
export async function createBackupFile(kind: BackupKind, purpose: 'manual' | 'safety', password: string | null, onProgress: (pct: number, label: string) => void): Promise<ReadyFile> {
  const ex = await exportBackup(backupRpc, {
    kind, purpose,
    onProgress: p => onProgress(p.total ? Math.round((p.done / p.total) * 80) : 40, 'A ler os dados…'),
  });
  try {
    onProgress(85, password ? 'A cifrar neste dispositivo…' : 'A preparar o ficheiro…');
    const t0 = performance.now();
    const file = await serializeBackup(ex.backup, password);
    const encryptMs = Math.round(performance.now() - t0);
    if (file.bytes.length > MAX_FILE_BYTES) throw new Error(`O ficheiro teria ${fmtBytes(file.bytes.length)}, acima do limite de ${fmtBytes(MAX_FILE_BYTES)} que é possível restaurar.`);
    onProgress(95, 'A confirmar que os dados não mudaram…');
    await finishExport(backupRpc, ex, { bytes: file.bytes.length, encrypted: file.encrypted });
    onProgress(100, 'Pronto');
    return {
      blob: new Blob([file.bytes as BlobPart], { type: file.encrypted ? 'application/octet-stream' : 'application/json' }),
      name: file.fileName, size: file.bytes.length, encrypted: file.encrypted, historyId: ex.historyId,
      movements: ex.counts.transactions ?? 0, ms: { export: ex.durationMs, encrypt: encryptMs },
    };
  } catch (e) {
    await abandonExport(backupRpc, ex.historyId);
    throw e;
  }
}

export const passwordProblem = (password: string, confirm: string): string | null => {
  if (password.length < 8) return 'A palavra-passe deve ter pelo menos 8 caracteres.';
  if (password !== confirm) return 'As duas palavras-passe não coincidem.';
  return null;
};

const CreateBackupCard: React.FC<{ userId: string }> = ({ userId }) => {
  const qc = useQueryClient();
  const stateQ = useAccountState(userId);
  const [kind, setKind] = useState<BackupKind>('full');
  const [encrypt, setEncrypt] = useState(true);
  const [confirmPlain, setConfirmPlain] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ pct: number; label: string } | null>(null);
  const [ready, setReady] = useState<ReadyFile | null>(null);

  const counts = stateQ.data?.counts ?? {};
  const entities = entitiesFor(kind).filter(e => !e.single).map(e => e.entity);
  // Rough size of the file to be produced, so the warning comes before the work, not after.
  const estimate = encryptedSize(entities.reduce((n, e) => n + (counts[e] ?? 0) * (e === 'transactions' ? 1100 : 450), 2000));
  const limitIssues = checkLimits(Object.fromEntries(entities.map(e => [e, counts[e] ?? 0])), stateQ.data ? estimate : undefined);
  const unsupported = stateQ.data?.unsupported ?? [];
  const pwProblem = encrypt ? passwordProblem(password, confirm) : null;

  const run = async () => {
    setBusy(true); setReady(null); setProgress({ pct: 0, label: 'A iniciar…' });
    try {
      const file = await createBackupFile(kind, 'manual', encrypt ? password : null, (pct, label) => setProgress({ pct, label }));
      setReady(file);
      setPassword(''); setConfirm('');
      if (file.size > MAX_FILE_BYTES * WARN_RATIO) toast.warning('O ficheiro aproxima-se do tamanho máximo que é possível restaurar.');
    } catch (e) {
      toast.error(userMessage(e));
    } finally {
      setBusy(false); setProgress(null);
      qc.invalidateQueries({ queryKey: historyKey(userId) });
      qc.invalidateQueries({ queryKey: accountStateKey(userId) });
    }
  };
  const start = () => {
    if (encrypt) {
      if (pwProblem) { toast.error(pwProblem); return; }
      run();
    } else setConfirmPlain(true);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Criar cópia de segurança</CardTitle>
        <CardDescription>O ficheiro é criado e cifrado neste dispositivo e descarregado diretamente. Nada fica guardado na nuvem.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <RadioGroup value={kind} onValueChange={v => { setKind(v as BackupKind); setReady(null); }} className="grid gap-3 sm:grid-cols-2" disabled={busy}>
          {([['full', 'Cópia completa', 'Todos os movimentos, histórico de importações e toda a configuração.'],
            ['config', 'Apenas configuração', 'Categorias, regras, recorrências, cartões, orçamentos, eventos e preferências.']] as const).map(([value, title, text]) => (
            <Label key={value} htmlFor={`backup-kind-${value}`} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 font-normal has-[:checked]:border-primary">
              <RadioGroupItem id={`backup-kind-${value}`} value={value} className="mt-0.5" />
              <span><span className="block text-sm font-medium">{title}</span><span className="block text-xs text-muted-foreground">{text}</span></span>
            </Label>
          ))}
        </RadioGroup>

        <div className="space-y-2">
          <p className="text-sm font-medium">Registos que serão incluídos</p>
          {stateQ.isLoading ? <p className="text-sm text-muted-foreground">A contar…</p>
            : stateQ.isError ? <p className="text-sm text-destructive">Não foi possível ler a contagem dos seus dados.</p>
            : <CountsList counts={counts} entities={entities} />}
          <p className="text-xs text-muted-foreground">Inclui também as suas preferências{kind === 'full' ? ' e a data até à qual os movimentos estão atualizados' : ''}.</p>
        </div>
        <IssueList title="Limites" items={limitIssues.map(l => l.message)} tone={limitIssues.some(l => l.level === 'error') ? 'error' : 'warning'} />
        {unsupported.length > 0 && <IssueList tone="error" title="Formato desatualizado" items={[`A base de dados tem campos que este formato ainda não conhece (${unsupported.join(', ')}). Para não perder informação, a cópia não pode ser criada.`]} />}

        <div className="space-y-3 rounded-lg border p-3">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="backup-encrypt" className="flex items-center gap-2"><Lock className="h-4 w-4" />Proteger com palavra-passe</Label>
            <Switch id="backup-encrypt" checked={encrypt} onCheckedChange={setEncrypt} disabled={busy} />
          </div>
          {encrypt ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <PasswordField id="backup-password" label="Palavra-passe da cópia" value={password} onChange={setPassword} disabled={busy} />
                <PasswordField id="backup-password-confirm" label="Confirmar palavra-passe" value={confirm} onChange={setConfirm} disabled={busy} />
              </div>
              <p className="text-xs text-muted-foreground">A palavra-passe nunca sai deste dispositivo e não é guardada. Se a esquecer, não é possível recuperar a cópia.</p>
            </>
          ) : (
            <p className="flex items-start gap-2 text-xs text-warning"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />Sem palavra-passe, qualquer pessoa com acesso ao ficheiro pode ler todos os seus dados financeiros.</p>
          )}
        </div>

        {progress && (
          <div className="space-y-1.5" data-testid="backup-progress">
            <Progress value={progress.pct} />
            <p className="text-xs text-muted-foreground">{progress.label}</p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={start} disabled={busy || stateQ.isLoading || unsupported.length > 0 || limitIssues.some(l => l.level === 'error')}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Criar cópia de segurança
          </Button>
          {encrypt && password.length > 0 && pwProblem && <span className="text-xs text-muted-foreground">{pwProblem}</span>}
        </div>

        {ready && (
          <div className="space-y-2 rounded-lg border border-income/40 p-3" data-testid="backup-ready">
            <p className="flex items-center gap-2 text-sm font-medium text-income"><CheckCircle2 className="h-4 w-4" />Cópia criada e verificada</p>
            <p className="break-all text-xs text-muted-foreground">
              {ready.name} · {fmtBytes(ready.size)} · {ready.encrypted ? 'cifrada' : 'não cifrada'} · {ready.movements.toLocaleString('pt-PT')} movimentos ·
              leitura {ready.ms.export} ms, {ready.encrypted ? 'cifra' : 'preparação'} {ready.ms.encrypt} ms
            </p>
            <Button variant="outline" size="sm" onClick={() => deliverFile(ready.blob, ready.name)}><Download className="mr-2 h-4 w-4" />Descarregar ficheiro</Button>
            <p className="text-xs text-muted-foreground">Guarde o ficheiro em dois locais seguros. Se sair desta página antes de o descarregar, terá de criar a cópia de novo.</p>
          </div>
        )}
      </CardContent>

      <AlertDialog open={confirmPlain} onOpenChange={setConfirmPlain}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Criar uma cópia sem proteção?</AlertDialogTitle>
            <AlertDialogDescription>
              O ficheiro vai conter todos os seus dados financeiros em texto legível. Qualquer pessoa ou aplicação com acesso ao ficheiro poderá lê-los. Recomendamos proteger a cópia com palavra-passe.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setConfirmPlain(false); run(); }}>Criar sem palavra-passe</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};

export default CreateBackupCard;

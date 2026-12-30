import React, { useState } from 'react';
import { PasswordRequiredError, ValidationResult, restoreBlockers, userMessage, validationReport } from '@/lib/backup';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Download, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { FileDrop, IssueList, LoadedFile, PasswordField, ValidationView, downloadText, fmtBytes, openAndValidate, readFile, useAccountState } from './shared';

/** Checks a backup file on this device. It never uploads the file's records and never changes data. */
const ValidateBackupCard: React.FC<{ userId: string }> = ({ userId }) => {
  const stateQ = useAccountState(userId);
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ result: ValidationResult; encrypted: boolean } | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);

  const validate = async (f: LoadedFile, pw: string | null) => {
    setBusy(true); setFatal(null); setOutcome(null);
    try {
      setOutcome(await openAndValidate(f, pw));
      setNeedsPassword(false); setPassword('');
    } catch (e) {
      if (e instanceof PasswordRequiredError) setNeedsPassword(true);
      else setFatal(userMessage(e));
    } finally { setBusy(false); }
  };
  const pick = async (f: File) => {
    setOutcome(null); setFatal(null); setNeedsPassword(false); setPassword('');
    try { const loaded = await readFile(f); setFile(loaded); await validate(loaded, null); }
    catch (e) { setFile(null); toast.error(userMessage(e)); }
  };
  const blockers = outcome?.result.summary && stateQ.data ? restoreBlockers(outcome.result.summary.kind, stateQ.data) : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Validar cópia de segurança</CardTitle>
        <CardDescription>Confirma que um ficheiro pode ser lido e restaurado, sem iniciar um restauro. A verificação é feita neste dispositivo: os registos não são enviados nem alterados.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <FileDrop id="validate-file" onFile={pick} disabled={busy} />
        {file && <p className="break-all text-xs text-muted-foreground">{file.name} · {fmtBytes(file.size)}</p>}
        {needsPassword && file && (
          <form className="flex flex-wrap items-end gap-3" onSubmit={e => { e.preventDefault(); validate(file, password); }}>
            <div className="min-w-[220px] flex-1"><PasswordField id="validate-password" label="Palavra-passe da cópia" value={password} onChange={setPassword} autoComplete="off" disabled={busy} /></div>
            <Button type="submit" disabled={busy || !password}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Validar</Button>
          </form>
        )}
        {busy && !needsPassword && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />A validar…</p>}
        {fatal && <IssueList title="Não foi possível validar" items={[fatal]} tone="error" />}
        {outcome && (
          <>
            <ValidationView result={outcome.result} encrypted={outcome.encrypted} />
            {blockers && outcome.result.ok && (
              <div className="space-y-1 rounded-md border p-3 text-sm" data-testid="validate-blockers">
                <p className="font-medium">Restauro nesta conta</p>
                <p><span className="text-muted-foreground">Restaurar numa conta nova: </span>{blockers.fresh.length ? `não disponível. ${blockers.fresh.join(' ')}` : 'disponível.'}</p>
                <p><span className="text-muted-foreground">Substituir dados existentes: </span>{blockers.replace.length ? `não disponível. ${blockers.replace.join(' ')}` : 'disponível (exige uma cópia dos dados atuais e confirmação).'}</p>
              </div>
            )}
            <Button variant="outline" size="sm" onClick={() => downloadText(validationReport(file?.name ?? '', outcome.encrypted, outcome.result, blockers), `relatorio-validacao-${new Date().toISOString().slice(0, 10)}.txt`)}>
              <Download className="mr-2 h-4 w-4" />Descarregar relatório
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
};

export default ValidateBackupCard;

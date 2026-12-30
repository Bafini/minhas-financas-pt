import React, { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import {
  AccountState, MAX_FILE_BYTES, Rpc, ValidationResult, entityLabel, kindLabel, readBackupFile, validateBackup,
} from '@/lib/backup';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AlertTriangle, CheckCircle2, FileUp, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

/** The app's database client as a plain remote-call function, which is all the backup logic needs. */
export const backupRpc: Rpc = async (fn, args) => {
  const { data, error } = await (supabase.rpc as any)(fn, args ?? {});
  if (error) throw error;
  return data;
};

export const fmtBytes = (n: number | null | undefined) => {
  if (n === null || n === undefined) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toLocaleString('pt-PT', { maximumFractionDigits: 1 })} KB`;
  return `${(n / 1024 / 1024).toLocaleString('pt-PT', { maximumFractionDigits: 1 })} MB`;
};
export const fmtDateTime = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (x: number) => String(x).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
export const fmtDate = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
export const fmtMoney = (v: string) => {
  const neg = v.startsWith('-');
  const [int, dec = '00'] = v.replace('-', '').split('.');
  return `${neg ? '-' : ''}${int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')},${dec.padEnd(2, '0')}`;
};

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
/** Call directly from a click handler. On phones the share sheet offers "Guardar em Ficheiros". */
export async function deliverFile(blob: Blob, filename: string) {
  const file = new File([blob], filename, { type: blob.type });
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return; }
    catch (e) { if ((e as DOMException).name === 'AbortError') return; }
  }
  downloadBlob(blob, filename);
}
export const downloadText = (text: string, filename: string) =>
  deliverFile(new Blob([text], { type: 'text/plain;charset=utf-8' }), filename);

export const accountStateKey = (userId: string) => ['backup-account-state', userId];
export const historyKey = (userId: string) => ['backup-history', userId];
export const useAccountState = (userId: string, enabled = true) => useQuery({
  queryKey: accountStateKey(userId), enabled,
  queryFn: () => backupRpc('backup_account_state') as Promise<AccountState>,
  staleTime: 0,
});

export interface LoadedFile { name: string; size: number; bytes: Uint8Array }
export async function readFile(file: File): Promise<LoadedFile> {
  if (file.size > MAX_FILE_BYTES) throw new Error(`O ficheiro tem ${fmtBytes(file.size)} e excede o limite suportado de ${fmtBytes(MAX_FILE_BYTES)}.`);
  return { name: file.name, size: file.size, bytes: new Uint8Array(await file.arrayBuffer()) };
}
/** Decrypts (on this device) and validates. Nothing is sent anywhere. */
export async function openAndValidate(file: LoadedFile, password: string | null): Promise<{ result: ValidationResult; encrypted: boolean }> {
  const { raw, encrypted } = await readBackupFile(file.bytes, password);
  return { result: await validateBackup(raw, file.size), encrypted };
}

export const FileDrop: React.FC<{ onFile: (f: File) => void; disabled?: boolean; id: string }> = ({ onFile, disabled, id }) => {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      data-testid={`${id}-drop`}
      onDragOver={e => { e.preventDefault(); if (!disabled) setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f && !disabled) onFile(f); }}
      className={cn('flex flex-col items-center gap-3 rounded-lg border border-dashed p-6 text-center transition-colors',
        over ? 'border-primary bg-muted/60' : 'border-border', disabled && 'opacity-60')}
    >
      <FileUp className="h-6 w-6 text-muted-foreground" />
      <p className="text-sm text-muted-foreground">Arraste o ficheiro da cópia para aqui (.json ou .json.enc)</p>
      <input ref={input} id={id} type="file" accept=".json,.enc,application/json" className="hidden" disabled={disabled}
        onChange={e => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => input.current?.click()}>Selecionar ficheiro</Button>
    </div>
  );
};

export const PasswordField: React.FC<{ id: string; label: string; value: string; onChange: (v: string) => void; autoComplete?: string; disabled?: boolean }> =
  ({ id, label, value, onChange, autoComplete = 'new-password', disabled }) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="password" value={value} autoComplete={autoComplete} disabled={disabled} onChange={e => onChange(e.target.value)} />
    </div>
  );

export const IssueList: React.FC<{ title: string; items: string[]; tone: 'error' | 'warning' }> = ({ title, items, tone }) => {
  if (!items.length) return null;
  return (
    <div className={cn('rounded-md border p-3 text-sm', tone === 'error' ? 'border-destructive/40 text-destructive' : 'border-warning/40 bg-warning-muted text-warning')}>
      <p className="mb-1 flex items-center gap-1.5 font-medium">
        {tone === 'error' ? <XCircle className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}{title}
      </p>
      <ul className="list-disc space-y-0.5 pl-5">{items.map((m, i) => <li key={i}>{m}</li>)}</ul>
    </div>
  );
};

export const ValidationView: React.FC<{ result: ValidationResult; encrypted: boolean }> = ({ result, encrypted }) => {
  const s = result.summary;
  return (
    <div className="space-y-3" data-testid="validation-view">
      <p className={cn('flex items-center gap-2 text-sm font-medium', result.ok ? 'text-income' : 'text-destructive')} data-testid="validation-status">
        {result.ok ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
        {result.ok ? 'Cópia válida' : 'Cópia inválida'}
        <span className="font-normal text-muted-foreground">· validada neste dispositivo em {result.durationMs} ms{encrypted ? ' · decifrada localmente' : ''}</span>
      </p>
      {s && (
        <>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Tipo</dt><dd>{kindLabel(s.kind)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Criada em</dt><dd className="tabular-nums">{fmtDateTime(s.createdAt)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Versão do formato</dt><dd className="tabular-nums">{s.backupVersion}</dd></div>
            {s.totals && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Movimentos</dt><dd className="tabular-nums">{s.totals.transaction_count.toLocaleString('pt-PT')}</dd></div>}
            {s.totals && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Primeiro movimento</dt><dd className="tabular-nums">{fmtDate(s.totals.first_date)}</dd></div>}
            {s.totals && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Último movimento</dt><dd className="tabular-nums">{fmtDate(s.totals.last_date)}</dd></div>}
          </dl>
          <ul className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-2">
            {s.checks.map(c => (
              <li key={c.name} className="flex items-center gap-1.5">
                {c.ok ? <CheckCircle2 className="h-3.5 w-3.5 text-income" /> : <XCircle className="h-3.5 w-3.5 text-destructive" />}{c.name}
              </li>
            ))}
          </ul>
          {s.totals && s.totals.raw.length > 0 && <TotalsTable totals={s.totals} />}
        </>
      )}
      <IssueList title="Erros" items={result.errors.map(e => e.message)} tone="error" />
      <IssueList title="Avisos" items={result.warnings.map(e => e.message)} tone="warning" />
    </div>
  );
};

export const TotalsTable: React.FC<{ totals: NonNullable<NonNullable<ValidationResult['summary']>['totals']> }> = ({ totals }) => (
  <div className="overflow-x-auto rounded-md border">
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Totais</TableHead><TableHead>Moeda</TableHead>
          <TableHead className="text-right">Rendimentos</TableHead><TableHead className="text-right">Despesas</TableHead>
          <TableHead className="text-right">Investimentos</TableHead><TableHead className="text-right">Saldo</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {([['Brutos (todos os movimentos)', totals.raw], ['Como nos dashboards', totals.kpi_adjusted]] as const).flatMap(([label, rows]) =>
          rows.map(r => (
            <TableRow key={label + r.currency}>
              <TableCell className="text-xs">{label}</TableCell>
              <TableCell className="text-xs">{r.currency || 'sem moeda'}</TableCell>
              <TableCell className="financial-value text-right tabular-nums">{fmtMoney(r.income)}</TableCell>
              <TableCell className="financial-value text-right tabular-nums">{fmtMoney(r.expenses)}</TableCell>
              <TableCell className="financial-value text-right tabular-nums">{fmtMoney(r.investments)}</TableCell>
              <TableCell className="financial-value text-right tabular-nums">{fmtMoney(r.net)}</TableCell>
            </TableRow>
          )))}
      </TableBody>
    </Table>
    <p className="border-t px-3 py-2 text-xs text-muted-foreground">
      “Como nos dashboards” exclui duplicados e movimentos fora dos KPIs.
    </p>
  </div>
);

export const CountsList: React.FC<{ counts: Record<string, number>; entities: string[] }> = ({ counts, entities }) => (
  <ul className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
    {entities.map(e => (
      <li key={e} className="flex justify-between gap-3">
        <span className="text-muted-foreground">{entityLabel(e)}</span>
        <span className="tabular-nums">{(counts[e] ?? 0).toLocaleString('pt-PT')}</span>
      </li>
    ))}
  </ul>
);

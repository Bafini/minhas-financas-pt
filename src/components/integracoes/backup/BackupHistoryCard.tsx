import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { kindLabel } from '@/lib/backup';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { fmtBytes, fmtDateTime, historyKey } from './shared';

export interface HistoryRow {
  id: string; created_at: string; kind: string; purpose: string; format_version: string;
  transaction_count: number; file_size_bytes: number | null; encrypted: boolean | null; status: string;
}

export const useBackupHistory = (userId: string, enabled = true) => useQuery({
  queryKey: historyKey(userId), enabled,
  queryFn: async () => {
    const { data, error } = await (supabase.from as any)('backup_history')
      .select('id, created_at, kind, purpose, format_version, transaction_count, file_size_bytes, encrypted, status')
      .eq('user_id', userId).order('created_at', { ascending: false }).limit(50);
    if (error) throw error;
    return (data ?? []) as HistoryRow[];
  },
});

/** Days since the last successfully generated full backup; null when there has never been one. */
export function daysSinceFullBackup(rows: HistoryRow[], now = Date.now()): number | null {
  const last = rows.find(r => r.kind === 'full' && r.status === 'completed');
  return last ? Math.floor((now - new Date(last.created_at).getTime()) / 86_400_000) : null;
}

const STATUS: Record<string, [string, string]> = {
  completed: ['Concluída', 'border-0 bg-income-muted text-income'],
  failed: ['Falhou', 'border-0 bg-expense-muted text-expense'],
  started: ['Por concluir', 'border-0 bg-warning-muted text-warning'],
};

const BackupHistoryCard: React.FC<{ userId: string }> = ({ userId }) => {
  const q = useBackupHistory(userId);
  const rows = q.data ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Histórico de cópias de segurança</CardTitle>
        <CardDescription>Apenas dados operacionais. O ficheiro, a palavra-passe e o conteúdo financeiro nunca são guardados aqui.</CardDescription>
      </CardHeader>
      <CardContent>
        {q.isLoading ? <p className="text-sm text-muted-foreground">A carregar…</p>
          : q.isError ? <p className="text-sm text-destructive">Não foi possível carregar o histórico.</p>
          : rows.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">Ainda não criou nenhuma cópia de segurança.</p>
          : (
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Criada em</TableHead><TableHead>Tipo</TableHead><TableHead>Versão</TableHead>
                    <TableHead className="text-right">Movimentos</TableHead><TableHead className="text-right">Tamanho</TableHead>
                    <TableHead>Cifrada</TableHead><TableHead>Estado</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map(r => (
                    <TableRow key={r.id}>
                      <TableCell className="whitespace-nowrap tabular-nums">{fmtDateTime(r.created_at)}</TableCell>
                      <TableCell className="whitespace-nowrap">{kindLabel(r.kind)}{r.purpose === 'safety' && <span className="text-muted-foreground"> · antes de restauro</span>}</TableCell>
                      <TableCell className="tabular-nums">{r.format_version}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.kind === 'full' ? r.transaction_count.toLocaleString('pt-PT') : '—'}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{r.status === 'completed' ? fmtBytes(r.file_size_bytes) : '—'}</TableCell>
                      <TableCell>{r.status !== 'completed' ? '—' : r.encrypted ? 'Sim' : 'Não'}</TableCell>
                      <TableCell><Badge className={STATUS[r.status]?.[1]}>{STATUS[r.status]?.[0] ?? r.status}</Badge></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
      </CardContent>
    </Card>
  );
};

export default BackupHistoryCard;

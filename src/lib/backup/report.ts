/** Plain-text reports (pt-PT) for download. They contain counts, totals and checks, never individual records. */
import { RestoreResult } from './restore';
import { ENTITIES } from './schema';
import { Blockers, ValidationResult } from './validate';

export const ENTITY_LABELS: Record<string, string> = {
  profile: 'Preferências',
  profile_progress: 'Data de atualização dos movimentos',
  categories: 'Categorias',
  subcategories: 'Subcategorias',
  event_labels: 'Eventos',
  recurring_rules: 'Recorrências',
  fuel_cards: 'Cartões',
  card_expense_subcategories: 'Subcategorias dos cartões',
  import_rules: 'Regras de categorização',
  budgets: 'Orçamentos',
  saved_filters: 'Filtros guardados',
  imports: 'Histórico de importações',
  import_rows: 'Linhas importadas',
  transactions: 'Movimentos',
  bank_update_dates: 'Datas de atualização dos bancos',
};
export const entityLabel = (e: string) => ENTITY_LABELS[e] ?? e;
export const kindLabel = (k: string) => (k === 'full' ? 'Cópia completa' : 'Apenas configuração');

const line = (k: string, v: string | number) => `${k}: ${v}`;
const countLines = (counts: Record<string, number>) =>
  ENTITIES.filter(e => counts[e.entity] !== undefined).map(e => `  ${entityLabel(e.entity)}: ${counts[e.entity]}`);

export function validationReport(fileName: string, encrypted: boolean, r: ValidationResult, blockers?: Blockers | null): string {
  const out: string[] = ['RELATÓRIO DE VALIDAÇÃO DE CÓPIA DE SEGURANÇA', ''];
  out.push(line('Ficheiro', fileName), line('Validado em', new Date().toISOString()),
    line('Cifrado', encrypted ? 'sim (decifrado neste dispositivo)' : 'não'),
    line('Resultado', r.ok ? 'VÁLIDA' : 'INVÁLIDA'), line('Duração da validação (ms)', r.durationMs), '');
  if (r.summary) {
    const s = r.summary;
    out.push(line('Tipo', kindLabel(s.kind)), line('Criada em', s.createdAt), line('Versão do formato', s.backupVersion),
      line('Impressão digital', s.fingerprint), '', 'Verificações:');
    s.checks.forEach(c => out.push(`  [${c.ok ? 'OK' : 'FALHOU'}] ${c.name}`));
    out.push('', 'Registos:', ...countLines(s.counts));
    if (s.totals) {
      out.push('', line('Primeiro movimento', s.totals.first_date ?? '—'), line('Último movimento', s.totals.last_date ?? '—'), '',
        'Totais brutos (todos os movimentos):');
      s.totals.raw.forEach(t => out.push(`  ${t.currency || 'sem moeda'}: rendimentos ${t.income}; despesas ${t.expenses}; investimentos ${t.investments}; saldo ${t.net}; ${t.count} movimentos`));
      out.push('Totais como nos dashboards (sem duplicados nem movimentos excluídos dos KPIs):');
      s.totals.kpi_adjusted.forEach(t => out.push(`  ${t.currency || 'sem moeda'}: rendimentos ${t.income}; despesas ${t.expenses}; investimentos ${t.investments}; saldo ${t.net}; ${t.count} movimentos`));
      out.push(line('Grupos reconciliados (mês, moeda, banco, categoria, sentido, grupo)', s.totals.breakdown_groups));
    }
  }
  out.push('', `Erros (${r.errors.length}):`, ...(r.errors.length ? r.errors.map(e => `  - ${e.message}`) : ['  nenhum']));
  out.push('', `Avisos (${r.warnings.length}):`, ...(r.warnings.length ? r.warnings.map(e => `  - ${e.message}`) : ['  nenhum']));
  if (blockers) {
    out.push('', 'Possíveis impedimentos ao restauro nesta conta:');
    out.push(`  Restaurar numa conta nova: ${blockers.fresh.length ? blockers.fresh.join(' ') : 'possível'}`);
    out.push(`  Substituir dados existentes: ${blockers.replace.length ? blockers.replace.join(' ') : 'possível (exige cópia de segurança dos dados atuais e confirmação)'}`);
  }
  out.push('', 'Esta validação foi feita neste dispositivo. Nenhum registo foi enviado para o servidor nem alterado.');
  return out.join('\n');
}

export function restoreReport(fileName: string, r: RestoreResult, warnings: string[]): string {
  const rep = r.report;
  const out: string[] = ['RELATÓRIO DE RESTAURO DE CÓPIA DE SEGURANÇA', ''];
  out.push(line('Ficheiro', fileName), line('Restaurado em', rep.restored_at),
    line('Modo', rep.mode === 'fresh' ? 'Restaurar numa conta nova' : 'Substituir dados existentes'),
    line('Tipo', kindLabel(rep.kind)), line('Impressão digital verificada', rep.fingerprint), '',
    'Registos restaurados:', ...countLines(rep.counts), '',
    line('Identificadores mantidos', rep.ids_preserved), line('Identificadores regenerados', rep.ids_regenerated),
    line('Grupos de totais comparados', rep.total_groups_compared), '');
  if (rep.totals?.length) {
    out.push('Totais restaurados por moeda e grupo:');
    rep.totals.forEach(t => out.push(`  ${t.currency || 'sem moeda'} · ${t.group}: ${t.total} (${t.count} movimentos)`));
    out.push('');
  }
  out.push('Verificações feitas antes de confirmar:',
    '  [OK] Cada registo restaurado comparado campo a campo com a cópia',
    '  [OK] Totais por ano, mês, moeda, banco, categoria e sentido',
    '  [OK] Número de registos por tipo', '',
    line('Envio dos dados (ms)', r.uploadMs), line('Restauro na base de dados (ms)', r.commitMs),
    line('Tempo com escrita bloqueada (ms)', rep.timings_ms?.write_lock_held ?? 0), '',
    `Avisos (${warnings.length}):`, ...(warnings.length ? warnings.map(w => `  - ${w}`) : ['  nenhum']), '',
    'Os dados temporários enviados para o restauro foram apagados do servidor.');
  return out.join('\n');
}

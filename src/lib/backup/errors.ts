/** Server error codes -> messages for the user (pt-PT). */
export class BackupError extends Error {
  constructor(public code: string, message: string, public detail?: string) { super(message); }
}

const MESSAGES: Record<string, string> = {
  BACKUP_NOT_AUTHENTICATED: 'É necessário iniciar sessão.',
  BACKUP_DEMO_FORBIDDEN: 'A conta demo não permite criar nem restaurar cópias de segurança.',
  BACKUP_INVALID_REQUEST: 'Pedido inválido.',
  BACKUP_UNSUPPORTED_SCHEMA: 'A base de dados tem campos que este formato de cópia ainda não conhece. A cópia não foi criada para não perder informação.',
  BACKUP_MODE_NOT_ALLOWED: 'Uma cópia apenas de configuração só pode ser restaurada numa conta nova.',
  BACKUP_REAUTH_REQUIRED: 'Por segurança, confirme a sua palavra-passe da conta novamente.',
  BACKUP_SAFETY_REQUIRED: 'É necessária uma cópia de segurança dos dados atuais criada nos últimos 60 minutos.',
  BACKUP_DATA_CHANGED: 'Os seus dados foram alterados depois da cópia de segurança dos dados atuais. Crie uma nova cópia antes de substituir.',
  BACKUP_ACCOUNT_NOT_EMPTY: 'Esta conta já tem dados criados por si, por isso não pode ser tratada como conta nova.',
  BACKUP_OPERATION_NOT_FOUND: 'A operação de restauro já não existe. Comece de novo.',
  BACKUP_OPERATION_NOT_OPEN: 'A operação de restauro já foi fechada. Comece de novo.',
  BACKUP_OPERATION_NOT_READY: 'A operação de restauro não está pronta ou já foi usada. Comece de novo.',
  BACKUP_OPERATION_EXPIRED: 'A operação de restauro expirou. Comece de novo.',
  BACKUP_ENTITY_NOT_ALLOWED: 'A cópia contém um tipo de dados não permitido.',
  BACKUP_LIMIT_EXCEEDED: 'A cópia excede o limite de registos suportado.',
  BACKUP_INVALID_ROW: 'A cópia contém registos com campos inválidos.',
  BACKUP_INVALID_ID: 'A cópia contém identificadores inválidos.',
  BACKUP_DUPLICATE_ID: 'A cópia contém identificadores repetidos.',
  BACKUP_BROKEN_REFERENCE: 'A cópia contém registos que apontam para dados inexistentes.',
  BACKUP_PAYLOAD_MISMATCH: 'Os dados enviados não correspondem à cópia que confirmou. Nada foi alterado.',
  BACKUP_PAYLOAD_CHANGED: 'Os dados enviados foram alterados depois da validação. Nada foi alterado.',
  BACKUP_RESTORE_IN_PROGRESS: 'Já existe um restauro em curso nesta conta.',
  BACKUP_PROFILE_MISSING: 'Não foi possível encontrar o perfil da conta.',
  BACKUP_VERIFY_FAILED: 'A verificação final encontrou diferenças entre a cópia e os dados restaurados. O restauro foi anulado e os dados originais mantêm-se.',
  BACKUP_TOTALS_MISMATCH: 'Os totais financeiros restaurados não correspondem aos da cópia. O restauro foi anulado e os dados originais mantêm-se.',
  BACKUP_EXPORT_CHANGED: 'Os dados foram alterados enquanto a cópia era criada. Tente novamente.',
  BACKUP_EXPORT_MISMATCH: 'Os dados lidos não correspondem ao estado da base de dados. A cópia não foi criada.',
  BACKUP_NETWORK: 'Não foi possível comunicar com o servidor.',
};

/** Turns whatever a remote call threw into a BackupError with a readable message. */
export function toBackupError(e: unknown): BackupError {
  if (e instanceof BackupError) return e;
  const text = String((e as any)?.message ?? e ?? '');
  const m = /(BACKUP_[A-Z_]+)(?::\s*(.*))?/.exec(text);
  if (m) return new BackupError(m[1], MESSAGES[m[1]] ?? 'Ocorreu um erro.', m[2]);
  if (/lock timeout|canceling statement due to lock/i.test(text)) {
    return new BackupError('BACKUP_LOCK_TIMEOUT', 'A base de dados estava ocupada. Nada foi alterado; tente novamente dentro de momentos.');
  }
  if (/statement timeout/i.test(text)) {
    return new BackupError('BACKUP_TIMEOUT', 'A operação demorou demasiado e foi anulada. Nada foi alterado.');
  }
  if (/failed to fetch|network|load failed/i.test(text)) return new BackupError('BACKUP_NETWORK', MESSAGES.BACKUP_NETWORK);
  // The database itself answered with an error (SQLSTATE): the transaction was rolled back, nothing changed.
  if (/^[0-9A-Z]{5}$/.test(String((e as any)?.code ?? ''))) {
    return new BackupError('BACKUP_DB_ERROR', 'A base de dados recusou a operação e anulou-a. Nada foi alterado.', text.slice(0, 300));
  }
  return new BackupError('BACKUP_UNKNOWN', 'A operação falhou sem resposta clara do servidor.', text.slice(0, 300));
}

export const backupMessage = (code: string) => MESSAGES[code] ?? 'Ocorreu um erro.';

/** The sentence to show for anything thrown by backup code or by the server. */
export function userMessage(e: unknown): string {
  const b = toBackupError(e);
  const fromServer = !!e && typeof e === 'object' && ('details' in (e as object) || 'hint' in (e as object));
  if (b.code === 'BACKUP_UNKNOWN' && e instanceof Error && !fromServer && e.message) return e.message;
  return b.message;
}

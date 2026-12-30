import React from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useActiveProfile } from '@/contexts/ActiveProfileContext';
import { Card, CardContent } from '@/components/ui/card';
import { Clock, ShieldOff } from 'lucide-react';
import CreateBackupCard from './CreateBackupCard';
import ValidateBackupCard from './ValidateBackupCard';
import RestoreWizard from './RestoreWizard';
import BackupHistoryCard, { daysSinceFullBackup, useBackupHistory } from './BackupHistoryCard';
import BackupHelp from './BackupHelp';

/** Always works on the signed-in owner's own data, never on the profile being viewed. */
const BackupTab: React.FC = () => {
  const { user, isDemo } = useAuth();
  const { isViewingPartner } = useActiveProfile();
  const blocked = isDemo || isViewingPartner || !user;
  const historyQ = useBackupHistory(user?.id ?? '', !blocked);

  if (blocked) {
    return (
      <div className="space-y-4">
        <Card>
          <CardContent className="flex items-start gap-3 p-4 text-sm" data-testid="backup-disabled">
            <ShieldOff className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <span>
              {isDemo
                ? 'As cópias de segurança não estão disponíveis na conta demo.'
                : 'As cópias de segurança só estão disponíveis no seu próprio perfil. Volte ao seu perfil para criar ou restaurar uma cópia dos seus dados.'}
            </span>
          </CardContent>
        </Card>
        <BackupHelp />
      </div>
    );
  }

  const days = historyQ.data ? daysSinceFullBackup(historyQ.data) : undefined;
  const remind = days === null || (typeof days === 'number' && days >= 30);

  return (
    <div className="space-y-4">
      {remind && (
        <p className="flex items-center gap-2 rounded-md border px-3 py-2 text-xs text-muted-foreground" data-testid="backup-reminder">
          <Clock className="h-3.5 w-3.5 shrink-0" />
          {days === null ? 'Ainda não criou nenhuma cópia completa dos seus dados.' : `A última cópia completa foi criada há ${days} dias.`}
        </p>
      )}
      <CreateBackupCard userId={user.id} />
      <ValidateBackupCard userId={user.id} />
      <RestoreWizard userId={user.id} email={user.email ?? ''} />
      <BackupHistoryCard userId={user.id} />
      <BackupHelp />
    </div>
  );
};

export default BackupTab;

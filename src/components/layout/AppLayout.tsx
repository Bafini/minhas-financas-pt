import React, { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useActiveProfile } from '@/contexts/ActiveProfileContext';
import { seedCategoriesForUser } from '@/lib/seeds';
import { supabase } from '@/integrations/supabase/client';
import AppSidebar from '@/components/layout/AppSidebar';
import { SidebarProvider, SidebarInset, SidebarTrigger } from '@/components/ui/sidebar';
import { Outlet } from 'react-router-dom';
import { Loader2, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

const AppLayout: React.FC = () => {
  const { user } = useAuth();
  const { isViewingPartner, partner, activeUserId, canWrite } = useActiveProfile();
  const [readyFor, setReadyFor] = useState('');
  const [failedFor, setFailedFor] = useState('');
  const userId = user?.id;

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    seedCategoriesForUser().then(
      () => { if (!cancelled) setReadyFor(userId); },
      () => { if (!cancelled) setFailedFor(userId); },
    );
    return () => { cancelled = true; };
  }, [userId]);

  if (userId && failedFor === userId) {
    return (
      <div role="alert" className="p-6 text-center">
        <p>Não foi possível preparar a sua conta.</p>
        <button className="underline" onClick={() => window.location.reload()}>Tentar novamente</button>
        <button className="ml-4 underline" onClick={() => supabase.auth.signOut()}>Terminar sessão</button>
      </div>
    );
  }

  if (!userId || readyFor !== userId) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        <span className="ml-3 text-muted-foreground">A preparar a sua conta...</span>
      </div>
    );
  }

  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="min-w-0">
        <header className="flex h-12 items-center border-b px-4 md:hidden">
          <SidebarTrigger />
          <span className="ml-3 text-sm font-semibold">Finanças</span>
          {isViewingPartner && partner && (
            <Badge variant="secondary" className="ml-auto text-[10px]">
              <Users className="mr-1 h-3 w-3" />
              {partner.displayName?.split(' ')[0]}
            </Badge>
          )}
        </header>
        <div className="flex-1 p-4 md:p-6 lg:p-8">
          {!canWrite && (
            <p role="status" className="mb-4 text-sm font-medium text-muted-foreground">
              Perfil de {partner?.displayName} · Apenas leitura
            </p>
          )}
          <Outlet key={activeUserId + (canWrite ? ':edit' : ':read')} />
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
};

export default AppLayout;

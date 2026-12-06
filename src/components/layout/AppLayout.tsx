import React, { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useActiveProfile } from '@/contexts/ActiveProfileContext';
import { seedCategoriesForUser } from '@/lib/seeds';
import AppSidebar from '@/components/layout/AppSidebar';
import { SidebarProvider, SidebarInset, SidebarTrigger } from '@/components/ui/sidebar';
import { Outlet } from 'react-router-dom';
import { Loader2, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

const AppLayout: React.FC = () => {
  const { user } = useAuth();
  const { isViewingPartner, partner } = useActiveProfile();
  const [seeding, setSeeding] = useState(true);

  useEffect(() => {
    if (user) {
      seedCategoriesForUser(user.id).finally(() => setSeeding(false));
    }
  }, [user]);

  if (seeding) {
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
          <Outlet />
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
};

export default AppLayout;

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes, Navigate } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { ActiveProfileProvider } from "@/contexts/ActiveProfileContext";
import { PrivacyProvider } from "@/contexts/PrivacyContext";
import { DateFormatProvider } from "@/contexts/DateFormatContext";
import AuthPage from "./pages/AuthPage";
import AppLayout from "./components/layout/AppLayout";
import Dashboard from "./pages/Dashboard";
import ResumoAnoPage from "./pages/ResumoAnoPage";
import MovimentosPage from "./pages/MovimentosPage";
import IntegracoesPage from "./pages/IntegracoesPage";
import CategoriasPage from "./pages/CategoriasPage";
import OrcamentosPage from "./pages/OrcamentosPage";
import RecorrenciasPage from "./pages/RecorrenciasPage";
import EventosPage from "./pages/EventosPage";
import DefinicoesPage from "./pages/DefinicoesPage";
import { RendimentosPage, DespesasPage, InvestimentosPage } from "./pages/GroupPage";
import ComparacoesPage from "./pages/ComparacoesPage";
import MonthDetailPage from "./pages/MonthDetailPage";
import CartoesPage from "./pages/CartoesPage";
import LogsPage from "./pages/LogsPage";
import NotFound from "./pages/NotFound";

const queryClient = new QueryClient();

const ProtectedRoutes = () => {
  const { user, loading } = useAuth();
  if (loading) return <div className="flex min-h-screen items-center justify-center text-muted-foreground">A carregar...</div>;
  if (!user) return <Navigate to="/auth" replace />;
  return <AppLayout />;
};

const AuthRoute = () => {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (user) return <Navigate to="/" replace />;
  return <AuthPage />;
};

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <ActiveProfileProvider>
      <PrivacyProvider>
      <DateFormatProvider>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <Routes>
            <Route path="/auth" element={<AuthRoute />} />
            <Route element={<ProtectedRoutes />}>
              <Route path="/" element={<Dashboard />} />
              <Route path="/resumo-ano" element={<ResumoAnoPage />} />
              <Route path="/movimentos" element={<MovimentosPage />} />
              <Route path="/comparacoes" element={<ComparacoesPage />} />
              <Route path="/detalhe-mes" element={<MonthDetailPage />} />
              <Route path="/rendimentos" element={<RendimentosPage />} />
              <Route path="/despesas" element={<DespesasPage />} />
              <Route path="/investimentos" element={<InvestimentosPage />} />
              <Route path="/categorias" element={<CategoriasPage />} />
              <Route path="/orcamentos" element={<OrcamentosPage />} />
              <Route path="/recorrencias" element={<RecorrenciasPage />} />
              <Route path="/cartoes" element={<CartoesPage />} />
              <Route path="/eventos" element={<EventosPage />} />
              <Route path="/integracoes" element={<IntegracoesPage />} />
              <Route path="/logs" element={<LogsPage />} />
              <Route path="/definicoes" element={<DefinicoesPage />} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
      </DateFormatProvider>
      </PrivacyProvider>
      </ActiveProfileProvider>
    </AuthProvider>
  </QueryClientProvider>
);

export default App;

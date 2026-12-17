import React from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LayoutShell } from './components/LayoutShell';
import { MandatoryUpdateModal } from './components/MandatoryUpdateModal';
import { CrmProvider, useCrm } from './context/CrmContext';
import { ThemeProvider } from './context/ThemeContext';
import { AgendamentosScreen } from './screens/AgendamentosScreen';
import { CaixaEntradaScreen } from './screens/CaixaEntradaScreen';
import { CanaisSociaisScreen } from './screens/CanaisSociaisScreen';
import { ChatbotScreen } from './screens/ChatbotScreen';
import { CobrancasScreen } from './screens/CobrancasScreen';
import { ConexaoWhatsAppScreen } from './screens/ConexaoWhatsAppScreen';
import { ConfiguracoesScreen } from './screens/ConfiguracoesScreen';
import { ContatosScreen } from './screens/ContatosScreen';
import { FollowUpsScreen } from './screens/FollowUpsScreen';
import { FunilVendasScreen } from './screens/FunilVendasScreen';
import { LoginScreen } from './screens/LoginScreen';
import { LandingPageScreen } from './screens/LandingPageScreen';
import { MarketingScreen } from './screens/MarketingScreen';
import { PainelScreen } from './screens/PainelScreen';
import { PedidosScreen } from './screens/PedidosScreen';
import { PublicBookingScreen } from './screens/PublicBookingScreen';
import { RedesSociaisScreen } from './screens/RedesSociaisScreen';
import { RelatoriosScreen } from './screens/RelatoriosScreen';
import { SetoresUsuariosScreen } from './screens/SetoresUsuariosScreen';
import { isSectionEnabledForCompany } from './types/crm';

function extractPublicBookingCompanyId(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const queryId = (params.get('agendar') || '').trim();
  if (queryId && /^[a-zA-Z0-9_-]{2,64}$/.test(queryId)) {
    return queryId;
  }
  const pathMatch = window.location.pathname.match(/^\/agendar\/([a-zA-Z0-9_-]{2,64})\/?$/);
  if (pathMatch?.[1]) {
    return pathMatch[1];
  }
  return null;
}

const ActiveScreenRouter: React.FC = () => {
  const { activeSection, activeCompany, activeUser, isSuperAdmin } = useCrm();

  switch (activeSection) {
    case 'painel':
      return <PainelScreen />;
    case 'caixa':
      return <CaixaEntradaScreen />;
    case 'agendamentos':
      return <AgendamentosScreen />;
    case 'pedidos':
      return isSectionEnabledForCompany(activeCompany, 'pedidos') ? (
        <PedidosScreen />
      ) : (
        <PainelScreen />
      );
    case 'chatbot':
      return <ChatbotScreen />;
    case 'followups':
      return <FollowUpsScreen />;
    case 'funil':
      return <FunilVendasScreen />;
    case 'contatos':
      return <ContatosScreen />;
    case 'cobrancas':
      return <CobrancasScreen />;
    case 'relatorios':
      return <RelatoriosScreen />;
    case 'setores':
      return <SetoresUsuariosScreen />;
    case 'whatsapp':
      return <ConexaoWhatsAppScreen />;
    case 'canais_sociais':
      return isSectionEnabledForCompany(activeCompany, 'canais_sociais') ? (
        <CanaisSociaisScreen />
      ) : (
        <PainelScreen />
      );
    case 'marketing':
      return isSectionEnabledForCompany(activeCompany, 'marketing') ? (
        <MarketingScreen />
      ) : (
        <PainelScreen />
      );
    case 'redes_sociais':
      return activeCompany.id === 'laema' && isSuperAdmin && activeUser.role === 'master' ? (
        <RedesSociaisScreen />
      ) : (
        <PainelScreen />
      );
    case 'configuracoes':
      return <ConfiguracoesScreen />;
    default:
      return <PainelScreen />;
  }
};

const MainApp: React.FC = () => {
  const { isAuthenticated, activeCompany } = useCrm();
  const [showLogin, setShowLogin] = React.useState(() => {
    if (isAuthenticated) return true;
    try {
      return sessionStorage.getItem('laema_post_logout_login') === '1';
    } catch {
      return false;
    }
  });

  React.useEffect(() => {
    if (isAuthenticated) {
      setShowLogin(true);
    }
  }, [isAuthenticated]);

  React.useEffect(() => {
    if (activeCompany.id !== 'laema') return;
    const href =
      activeCompany.logoUrl && activeCompany.logoUrl.trim()
        ? activeCompany.logoUrl.trim()
        : `/api/brand/favicon?v=${Date.now()}`;
    const rels = ['icon', 'shortcut icon', 'apple-touch-icon'];
    for (const rel of rels) {
      let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
      if (!link) {
        link = document.createElement('link');
        link.rel = rel;
        document.head.appendChild(link);
      }
      link.href = href;
    }
  }, [activeCompany.id, activeCompany.logoUrl]);

  if (!isAuthenticated) {
    if (showLogin) {
      return (
        <>
          <LoginScreen
            onBackToHome={() => {
              try {
                sessionStorage.removeItem('laema_post_logout_login');
              } catch {}
              setShowLogin(false);
            }}
          />
          <MandatoryUpdateModal />
        </>
      );
    }
    return (
      <>
        <LandingPageScreen onOpenLogin={() => setShowLogin(true)} />
        <MandatoryUpdateModal />
      </>
    );
  }

  return (
    <>
      <LayoutShell>
        <ActiveScreenRouter />
      </LayoutShell>
      <MandatoryUpdateModal />
    </>
  );
};

export default function App() {
  const publicBookingCompanyId = extractPublicBookingCompanyId();
  if (publicBookingCompanyId) {
    return (
      <ThemeProvider>
        <ErrorBoundary>
          <PublicBookingScreen companyId={publicBookingCompanyId} />
        </ErrorBoundary>
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider>
      <ErrorBoundary>
        <CrmProvider>
          <MainApp />
        </CrmProvider>
      </ErrorBoundary>
    </ThemeProvider>
  );
}

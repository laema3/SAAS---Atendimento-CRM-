import React, { useMemo, useRef, useState, useEffect } from 'react';
import {
  ArrowRightLeft,
  BarChart3,
  Bell,
  Bot,
  Calendar,
  CalendarClock,
  CheckCheck,
  ChevronDown,
  Cloud,
  CloudOff,
  CreditCard,
  Instagram,
  Kanban,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Lock,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  MessageSquareText,
  Moon,
  RefreshCw,
  Settings,
  Share2,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Sun,
  Users,
  UsersRound,
  Volume2,
  X,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import { useTheme } from '../context/ThemeContext';
import { NICHE_META } from '../data/seedData';
import {
  SaasCompanySummary,
  SectionId,
  getMenuSectionLabel,
  isSectionAllowedForUser,
  isSectionEnabledForCompany,
} from '../types/crm';
import {
  isConversationVisibleToUser,
  sortUsersAlphabetically,
} from '../utils/crmHelpers';
import { APP_RELEASE_DATE, APP_VERSION } from '../version';
import {
  applyAppUpdate,
  checkForAppUpdate,
  dismissUpdateBanner,
  useAppUpdateStatus,
} from '../utils/appUpdate';
import { PWAInstallButton } from './PWAInstallButton';

export interface NavItemDef {
  id: SectionId;
  label: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  dotColor: string;
  badgeBg?: string;
  masterOnly?: boolean;
}

export const NAV_ITEMS: NavItemDef[] = [
  {
    id: 'painel',
    label: 'Painel',
    icon: LayoutDashboard,
    dotColor: '#3B82F6',
  },
  {
    id: 'caixa',
    label: 'Caixa de entrada',
    icon: MessageSquare,
    dotColor: '#16A34A',
    badgeBg: '#15803D',
  },
  {
    id: 'agendamentos',
    label: 'Agendamentos',
    icon: Calendar,
    dotColor: '#0EA5E9',
    badgeBg: '#0369A1',
  },
  {
    id: 'pedidos',
    label: 'Pedidos WhatsApp',
    icon: ShoppingBag,
    dotColor: '#F59E0B',
    badgeBg: '#B45309',
  },
  {
    id: 'chatbot',
    label: 'Atendimento automático',
    icon: Bot,
    dotColor: '#8B5CF6',
  },
  {
    id: 'followups',
    label: 'Follow-ups',
    icon: CalendarClock,
    dotColor: '#EA580C',
    badgeBg: '#9A3412',
  },
  {
    id: 'funil',
    label: 'Funil de vendas',
    icon: Kanban,
    dotColor: '#A855F7',
  },
  {
    id: 'contatos',
    label: 'Contatos',
    icon: Users,
    dotColor: '#06B6D4',
  },
  {
    id: 'cobrancas',
    label: 'Cobranças',
    icon: CreditCard,
    dotColor: '#EF4444',
    badgeBg: '#991B1B',
    masterOnly: true,
  },
  {
    id: 'relatorios',
    label: 'Relatórios',
    icon: BarChart3,
    dotColor: '#EC4899',
    masterOnly: true,
  },
  {
    id: 'setores',
    label: 'Setores e usuários',
    icon: UsersRound,
    dotColor: '#EAB308',
    masterOnly: true,
  },
  {
    id: 'whatsapp',
    label: 'Conexão WhatsApp',
    icon: Smartphone,
    dotColor: '#10B981',
    masterOnly: true,
  },
  {
    id: 'canais_sociais',
    label: 'Redes Sociais',
    icon: Instagram,
    dotColor: '#E1306C',
    masterOnly: true,
  },
  {
    id: 'marketing',
    label: 'Marketing & Campanhas',
    icon: Megaphone,
    dotColor: '#7C3AED',
    masterOnly: true,
  },
  {
    id: 'configuracoes',
    label: 'Configurações',
    icon: Settings,
    dotColor: '#64748B',
    masterOnly: true,
  },
  {
    id: 'redes_sociais',
    label: 'Painel Laema (admin)',
    icon: Share2,
    dotColor: '#14B8A6',
    masterOnly: true,
  },
];

export const LayoutShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    activeCompany,
    activeUser,
    activeSection,
    setActiveSection,
    setActiveUserId,
    notifications,
    markNotificationRead,
    markAllNotificationsRead,
    browserNotifPermission,
    enableBackgroundAlerts,
    testAttentionAlert,
    testMinimizedAlertDelayed,
    setSelectedConversationId,
    toast,
    showToast,
    firebaseUser,
    cloudSyncStatus,
    signInWithGoogle,
    signOutGoogle,
    syncActiveCompanyToCloud,
    metaStatus,
    logout,
    updateActiveCompany,
    isSuperAdmin,
    saasCompanies,
    switchActiveCompanyById,
    homeCompanyId,
    accessibleLinkedCompanies,
    unlockedProtectedSections,
    switchLinkedModuleWithPassword,
    verifyMenuModulePassword,
    activeSectorId,
    userSectors,
    switchActiveSectorWithPassword,
  } = useCrm();
  const { resolvedTheme, toggleTheme } = useTheme();
  const appUpdate = useAppUpdateStatus();

  const handleManualUpdateCheck = async () => {
    const res = await checkForAppUpdate(true);
    if (res.hasUpdate) {
      showToast(
        `Nova versão v${res.remoteVersion || 'atualizada'} disponível! Clique em "Atualizar agora" para aplicar.`,
        'info'
      );
    } else {
      showToast(`Sistema já está na versão mais recente (v${APP_VERSION}).`, 'success');
    }
  };

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [passwordPromptUser, setPasswordPromptUser] = useState<any | null>(null);
  const [switchPasswordInput, setSwitchPasswordInput] = useState('');
  const [changePassModalOpen, setChangePassModalOpen] = useState(false);
  const [ownNewPass, setOwnNewPass] = useState('');
  const [ownConfirmPass, setOwnConfirmPass] = useState('');
  const [pendingModuleSwitchCompany, setPendingModuleSwitchCompany] =
    useState<SaasCompanySummary | null>(null);
  const [moduleSwitchPassword, setModuleSwitchPassword] = useState('');
  const [moduleSwitchError, setModuleSwitchError] = useState<string | null>(null);
  const [moduleSwitchSubmitting, setModuleSwitchSubmitting] = useState(false);
  const [pendingUnlockSection, setPendingUnlockSection] = useState<SectionId | null>(null);
  const [sectionUnlockPassword, setSectionUnlockPassword] = useState('');
  const [sectionUnlockError, setSectionUnlockError] = useState<string | null>(null);
  const [sectionUnlockSubmitting, setSectionUnlockSubmitting] = useState(false);
  const [pendingSectorSwitchId, setPendingSectorSwitchId] = useState<string | null>(null);
  const [sectorSwitchPassword, setSectorSwitchPassword] = useState('');
  const [sectorSwitchError, setSectorSwitchError] = useState<string | null>(null);
  const [sectorSwitchSubmitting, setSectorSwitchSubmitting] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const [exitSessionModalOpen, setExitSessionModalOpen] = useState(false);

  useEffect(() => {
    try {
      window.history.pushState({ crmGuard: true }, '', window.location.href);
    } catch {}

    const handlePopState = (e: PopStateEvent) => {
      e.preventDefault();
      try {
        window.history.pushState({ crmGuard: true }, '', window.location.href);
      } catch {}
      setExitSessionModalOpen(true);
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);

  const isAdminOrMaster =
    activeUser.role === 'master' || activeUser.role === 'administrativo';
  const dropdownUsers = sortUsersAlphabetically(
    isAdminOrMaster
      ? activeCompany.users
      : activeCompany.users.filter((u) => u.id === activeUser.id)
  );

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const currentNav = useMemo(
    () => NAV_ITEMS.find((item) => item.id === activeSection) || NAV_ITEMS[0],
    [activeSection]
  );

  // Compute pending counters scoped to active attendance module & claimed visibility
  const visibleConversations = useMemo(() => {
    return activeCompany.conversations.filter((c) =>
      isConversationVisibleToUser(
        c,
        activeUser,
        activeSectorId,
        activeCompany.sectors,
        activeCompany.whatsappConnections
      )
    );
  }, [
    activeCompany.conversations,
    activeCompany.sectors,
    activeCompany.whatsappConnections,
    activeSectorId,
    activeUser,
  ]);

  const activeSectorObj = useMemo(
    () => activeCompany.sectors.find((s) => s.id === activeSectorId) || null,
    [activeCompany.sectors, activeSectorId]
  );

  const pendingSectorObj = useMemo(
    () =>
      pendingSectorSwitchId && pendingSectorSwitchId !== 'todos'
        ? activeCompany.sectors.find((s) => s.id === pendingSectorSwitchId) || null
        : null,
    [activeCompany.sectors, pendingSectorSwitchId]
  );

  const unreadInboxCount = useMemo(
    () => visibleConversations.filter((c) => c.status !== 'finalizada' && c.unanswered).length,
    [visibleConversations]
  );

  const pendingFollowupsCount = useMemo(
    () =>
      activeCompany.followups.filter(
        (f) => f.status === 'pendente' && (f.group === 'atrasados' || f.group === 'hoje')
      ).length,
    [activeCompany.followups]
  );

  const overdueInvoicesCount = useMemo(
    () => activeCompany.invoices.filter((i) => i.status === 'vencido').length,
    [activeCompany.invoices]
  );

  const openOrdersCount = useMemo(
    () =>
      (activeCompany.orders || []).filter(
        (o) =>
          o.status === 'novo' ||
          o.status === 'em_preparo' ||
          o.status === 'pronto' ||
          o.status === 'saiu_entrega'
      ).length,
    [activeCompany.orders]
  );

  const unreadNotifsCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const visibleNavItems = useMemo(() => {
    return NAV_ITEMS.filter((item) => {
      if (item.id === 'redes_sociais') {
        return activeCompany.id === 'laema' && isSuperAdmin && activeUser.role === 'master';
      }
      return (
        isSectionEnabledForCompany(activeCompany, item.id) &&
        isSectionAllowedForUser(activeUser, item.id)
      );
    });
  }, [activeCompany, activeUser, isSuperAdmin]);

  const isMenuSectionLocked = (id: SectionId): boolean => {
    if (isSuperAdmin || !isAdminOrMaster) return false;
    return Boolean(
      activeUser.passwordProtectedSections?.includes(id) &&
        !unlockedProtectedSections.includes(id)
    );
  };

  useEffect(() => {
    if (
      visibleNavItems.length > 0 &&
      !visibleNavItems.some((item) => item.id === activeSection)
    ) {
      const firstUnlocked =
        visibleNavItems.find((item) => !isMenuSectionLocked(item.id)) ||
        visibleNavItems[0];
      setActiveSection(firstUnlocked.id);
    }
  }, [visibleNavItems, activeSection, setActiveSection]);

  const unreadInternalCount = useMemo(() => {
    return (activeCompany.internalMessages || []).filter((m) => {
      if ((m.clearedByUsers || []).includes(activeUser.id)) return false;
      if (m.senderId === activeUser.id) return false;
      const isForMe =
        !m.recipientId || m.recipientId === 'all' || m.recipientId === activeUser.id;
      if (!isForMe) return false;
      const isReadByMe = Array.isArray(m.readByUsers)
        ? m.readByUsers.includes(activeUser.id)
        : Boolean(m.recipientId && m.recipientId !== 'all' && m.read);
      return !isReadByMe;
    }).length;
  }, [activeCompany.internalMessages, activeUser.id]);

  const getBadgeCount = (id: SectionId): number => {
    if (id === 'caixa') return unreadInboxCount;
    if (id === 'pedidos') return openOrdersCount;
    if (id === 'followups') return pendingFollowupsCount;
    if (id === 'cobrancas') return overdueInvoicesCount;
    if (id === 'setores') return unreadInternalCount;
    return 0;
  };

  const handleSelectSection = (id: SectionId) => {
    if (isMenuSectionLocked(id)) {
      setPendingUnlockSection(id);
      setSectionUnlockPassword('');
      setSectionUnlockError(null);
      setMobileMenuOpen(false);
      return;
    }
    setActiveSection(id);
    setMobileMenuOpen(false);
  };

  const handleNotificationClick = (n: (typeof notifications)[0]) => {
    markNotificationRead(n.id);
    if (n.targetSection === 'caixa') {
      if (n.targetId && activeCompany.conversations.some((c) => c.id === n.targetId)) {
        setSelectedConversationId(n.targetId);
      }
    }
    setActiveSection(n.targetSection);
    setNotifOpen(false);
  };

  const handleSimulateNotification = () => {
    void testAttentionAlert();
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-white">
      {/* Brand Header */}
      <div className="px-5 pt-5 pb-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#6D28D9] text-white font-display font-bold text-lg flex items-center justify-center shrink-0 shadow-xs overflow-hidden">
              {activeCompany.logoUrl ? (
                <img src={activeCompany.logoUrl} alt={activeCompany.name} className="w-full h-full object-cover" />
              ) : (
                <span>{activeCompany.name ? activeCompany.name.charAt(0).toUpperCase() : 'L'}</span>
              )}
            </div>
            <div className="min-w-0">
              <div className="font-display font-bold text-base text-slate-900 leading-tight truncate">
                Laema
              </div>
              <div className="text-[11px] text-slate-400 font-normal truncate mt-0.5">
                Produtos e Serviços Digitais
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
            aria-label="Fechar menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Company & User Selector Box */}
        <div className="mt-4 p-3 rounded-2xl bg-[#F5F6F9] border border-slate-100/80">
          <div className="flex items-center justify-between gap-1 mb-1">
            <span className="text-[10px] font-medium text-slate-400 leading-none">
              Empresa Ativa
            </span>
            {isSuperAdmin && activeUser.role === 'master' ? (
              <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-100 text-[#6D28D9]">
                SUPER ADMIN
              </span>
            ) : null}
          </div>
          {isSuperAdmin && activeUser.role === 'master' && saasCompanies.length > 1 ? (
            <select
              value={activeCompany.id}
              onChange={(e) => {
                void switchActiveCompanyById(e.target.value);
              }}
              className="w-full px-2 py-1.5 rounded-lg border border-purple-200 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/20"
              title="Trocar ambiente de empresa (Super Admin SaaS)"
            >
              {saasCompanies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.status === 'bloqueado' ? '(Bloqueada)' : ''}
                </option>
              ))}
            </select>
          ) : (
            <div className="text-xs font-bold text-slate-900 leading-snug line-clamp-2">
              {activeCompany.name}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 mt-2.5 mb-1.5">
            <span className="text-[10px] font-medium text-slate-400 leading-none">
              Usuário logado
            </span>
            <span
              className="text-[10px] font-semibold text-[#6D28D9] bg-purple-50 border border-purple-200/70 px-1.5 py-0.5 rounded-md tabular-nums leading-none shrink-0"
              title={`Versão do sistema v${APP_VERSION} • Atualizado em ${APP_RELEASE_DATE}`}
            >
              v{APP_VERSION} · {APP_RELEASE_DATE}
            </span>
          </div>
          <div className="relative">
            <button
              type="button"
              onClick={() => setUserMenuOpen((v) => !v)}
              className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 transition-colors text-left shadow-2xs"
            >
              <span className="text-xs font-medium text-slate-800 truncate">
                {activeUser.name} · {activeUser.role === 'master' ? 'Master' : activeUser.role === 'administrativo' ? 'Administrativo' : 'Atendente normal'}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-500 shrink-0 transition-transform ${
                  userMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {userMenuOpen && (
              <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg z-30 py-1 max-h-60 overflow-y-auto">
                <div className="px-3 py-1.5 border-b border-slate-100">
                  <div className="text-[10px] font-medium text-slate-400">
                    {isAdminOrMaster ? 'Trocar de atendente' : 'Meu usuário'}
                  </div>
                </div>
                {dropdownUsers.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      if (u.id === activeUser.id) return;
                      setPasswordPromptUser(u);
                      setSwitchPasswordInput('');
                    }}
                    className={`w-full flex items-center justify-between px-3 py-1.5 text-left text-xs ${
                      u.id === activeUser.id ? 'bg-purple-50 text-[#6D28D9] font-semibold' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="truncate">{u.name} ({u.role === 'master' ? 'Master' : u.role === 'administrativo' ? 'Administrativo' : 'Atendente normal'})</span>
                    {u.id === activeUser.id && <span className="text-[10px] text-emerald-600 font-bold">Ativo</span>}
                  </button>
                ))}
                <div className="border-t border-slate-100 pt-1 mt-1 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      toggleTheme();
                      setUserMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 font-semibold transition-colors"
                  >
                    {resolvedTheme === 'dark' ? (
                      <>
                        <Sun className="w-3.5 h-3.5 text-amber-400" />
                        <span>Mudar para tema claro</span>
                      </>
                    ) : (
                      <>
                        <Moon className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Mudar para tema escuro</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      setOwnNewPass('');
                      setOwnConfirmPass('');
                      setChangePassModalOpen(true);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 text-left text-xs text-[#6D28D9] hover:bg-purple-50 font-semibold transition-colors"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Alterar minha senha</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      logout();
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 text-left text-xs text-rose-600 hover:bg-rose-50 font-medium transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sair do sistema</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Módulo / Setor de Atendimento Ativo (troca mediante senha quando há 2+ módulos vinculados) */}
          {userSectors.length > 0 && (
            <div className="mt-2.5 pt-2.5 border-t border-slate-200/70">
              <div className="flex items-center justify-between gap-1 mb-1">
                <span className="text-[10px] font-medium text-slate-400 leading-none">
                  Módulo de atendimento
                </span>
                {userSectors.length > 1 && (
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-100 text-emerald-800">
                    <Lock className="w-2.5 h-2.5" />
                    SENHA
                  </span>
                )}
              </div>
              {userSectors.length > 1 ? (
                <select
                  value={activeSectorId || userSectors[0]?.id || ''}
                  onChange={(e) => {
                    const targetId = e.target.value;
                    if (!targetId || targetId === activeSectorId) return;
                    setPendingSectorSwitchId(targetId);
                    setSectorSwitchPassword('');
                    setSectorSwitchError(null);
                  }}
                  className="w-full px-2 py-1.5 rounded-lg border border-emerald-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  title="Alterar módulo de atendimento (exige confirmação de senha)"
                >
                  {activeUser.role === 'master' && (
                    <option value="todos">
                      {activeSectorId === 'todos'
                        ? 'Todos os módulos'
                        : '🔒 Todos os módulos'}
                    </option>
                  )}
                  {userSectors.map((sec) => (
                    <option key={sec.id} value={sec.id}>
                      {sec.id === activeSectorId ? sec.name : `🔒 ${sec.name}`}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/80 border border-slate-200/80 text-xs font-semibold text-slate-700">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{
                      backgroundColor:
                        activeSectorObj?.color || userSectors[0]?.color || '#6D28D9',
                    }}
                  />
                  <span className="truncate">
                    {activeSectorObj?.name || userSectors[0]?.name}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Navigation Links (Filtered by User Permissions) */}
      <nav className="flex-1 overflow-y-auto px-3 py-1 space-y-0.5">
        {visibleNavItems.length > 0 ? (
          visibleNavItems.map((item) => {
            const isActive = activeSection === item.id;
            const badge = getBadgeCount(item.id);
            const Icon = item.icon;
            const locked = isMenuSectionLocked(item.id);

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectSection(item.id)}
                className={`w-full flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-xs sm:text-[13px] transition-colors ${
                  isActive
                    ? 'bg-[#DCFCE7] text-[#065F46] font-semibold'
                    : 'text-slate-700 hover:bg-slate-100/70 hover:text-slate-900 font-medium'
                }`}
              >
                <Icon
                  className="w-4 h-4 shrink-0"
                  style={{ color: item.dotColor }}
                />
                <span className="truncate flex-1 text-left">
                  {getMenuSectionLabel(item.id, activeCompany.customMenuLabels)}
                </span>
                {locked && (
                  <span
                    title="Acesso protegido por senha"
                    className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-amber-50 text-amber-700 border border-amber-200 shrink-0"
                  >
                    <Lock className="w-3 h-3" />
                  </span>
                )}
                {badge > 0 && (
                  <span
                    className={`tabular-nums text-xs font-bold px-2 py-0.5 rounded-full text-white shrink-0 leading-none ${
                      item.id === 'setores' || item.id === 'caixa'
                        ? 'bg-red-600 animate-pulse shadow-xs ring-2 ring-red-300'
                        : isActive
                        ? 'bg-[#15803D]'
                        : item.badgeBg || 'bg-slate-500'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })
        ) : (
          <div className="p-3 text-center text-xs text-slate-400">
            Nenhum menu liberado para este perfil.
          </div>
        )}
      </nav>

      {/* Cloud Sync & Minimal WhatsApp connection footer */}
      <div className="p-3 border-t border-slate-100 space-y-2">
        <button
          type="button"
          onClick={syncActiveCompanyToCloud}
          disabled={cloudSyncStatus === 'syncing'}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold transition-colors shadow-2xs"
          title="Salvar e sincronizar usuários e dados em todos os computadores"
        >
          <Cloud className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">
            {cloudSyncStatus === 'syncing'
              ? 'Sincronizando na nuvem...'
              : 'Sincronizar em nuvem'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (isSectionAllowedForUser(activeUser, 'whatsapp')) {
              handleSelectSection('whatsapp');
            } else if (visibleNavItems.length > 0) {
              handleSelectSection(visibleNavItems[0].id);
            }
          }}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F8F9FB] hover:bg-slate-100 transition-colors"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                activeCompany.whatsapp.status === 'conectado'
                  ? 'bg-emerald-500'
                  : 'bg-red-500'
              }`}
            />
            <span className="text-xs font-medium text-slate-700 truncate">
              WhatsApp {activeCompany.whatsapp.status === 'conectado' ? 'conectado' : 'desconectado'}
            </span>
          </div>
          <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
            {activeCompany.whatsapp.provider === 'meta_cloud'
              ? 'Meta Oficial'
              : activeCompany.whatsapp.number.slice(-4)}
          </span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8F9FB] text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[260px] shrink-0 border-r border-slate-200/70 bg-white sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-[272px] max-w-[85vw] h-full shadow-2xl z-10">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        {/* System Update Banner (appears automatically whenever a new deploy/version is available) */}
        {appUpdate.updateAvailable && !appUpdate.dismissedBanner && (
          <div
            role="status"
            className="mx-6 mt-4 rounded-2xl border border-purple-300 bg-gradient-to-r from-[#6D28D9] to-[#4F46E5] px-4 py-3 text-white shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start sm:items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4 text-amber-300" />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold leading-snug">
                  Nova atualização disponível
                  {appUpdate.remoteVersion ? ` (v${appUpdate.remoteVersion}` : ''}
                  {appUpdate.remoteVersion && appUpdate.remoteReleaseDate
                    ? ` · ${appUpdate.remoteReleaseDate})`
                    : appUpdate.remoteVersion
                    ? ')'
                    : ''}
                </div>
                <p className="text-[11px] sm:text-xs text-purple-100 leading-snug">
                  Clique no botão ao lado para atualizar o sistema sem perder seus dados nem suas conversas.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
              <button
                type="button"
                disabled={appUpdate.isUpdating}
                onClick={() => void applyAppUpdate()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-[#5B21B6] hover:bg-purple-50 disabled:opacity-70 text-xs font-bold shadow-xs transition-colors cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${appUpdate.isUpdating ? 'animate-spin' : ''}`}
                />
                {appUpdate.isUpdating ? 'Atualizando...' : 'Atualizar agora'}
              </button>
              <button
                type="button"
                onClick={dismissUpdateBanner}
                className="px-2.5 py-2 rounded-xl text-xs font-medium text-purple-100 hover:bg-white/15 transition-colors cursor-pointer"
              >
                Depois
              </button>
            </div>
          </div>
        )}

        {/* Top Header Bar matching screenshot: Green Accent Bar + Bell Button */}
        <header className="px-6 pt-5 pb-3 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden relative p-2 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              aria-label="Abrir menu"
            >
              <Menu className="w-4 h-4" />
              {unreadInternalCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums animate-pulse ring-2 ring-red-300 shadow-xs">
                  {unreadInternalCount}
                </span>
              )}
            </button>

            {/* Horizontal Green Accent Bar from Screenshot */}
            <div className="flex-1 h-2 bg-[#22C55E] rounded-full max-w-full" />
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Compact Header Update Button (stays visible even if wide banner was dismissed) */}
            {appUpdate.updateAvailable && (
              <button
                type="button"
                disabled={appUpdate.isUpdating}
                onClick={() => void applyAppUpdate()}
                className="inline-flex items-center gap-1.5 px-3 h-9 rounded-full bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
                title={
                  appUpdate.remoteVersion
                    ? `Clique para atualizar para a versão v${appUpdate.remoteVersion}`
                    : 'Clique para aplicar a nova atualização do sistema'
                }
              >
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                <RefreshCw
                  className={`w-3.5 h-3.5 ${appUpdate.isUpdating ? 'animate-spin' : ''}`}
                />
                <span>
                  {appUpdate.isUpdating
                    ? 'Atualizando...'
                    : appUpdate.remoteVersion
                    ? `Atualizar v${appUpdate.remoteVersion}`
                    : 'Atualizar sistema'}
                </span>
              </button>
            )}

            {/* Active User + Clickable Release Version & Date */}
            <button
              type="button"
              onClick={() => void handleManualUpdateCheck()}
              disabled={appUpdate.isChecking}
              className="hidden sm:flex items-center gap-1.5 px-3 h-9 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-xs text-slate-700 shadow-2xs transition-colors cursor-pointer"
              title={`Usuário: ${activeUser.name} • Versão ${APP_VERSION} (${APP_RELEASE_DATE}) • Clique para verificar atualizações`}
            >
              <span className="font-semibold text-slate-800 max-w-[130px] truncate">
                {activeUser.name}
              </span>
              <span className="text-slate-300">•</span>
              <span className="text-[11px] font-bold text-[#6D28D9] tabular-nums">
                v{APP_VERSION}
              </span>
              <span className="text-[11px] text-slate-400 tabular-nums">
                {APP_RELEASE_DATE}
              </span>
              {appUpdate.isChecking && (
                <Loader2 className="w-3 h-3 text-[#6D28D9] animate-spin" />
              )}
            </button>

            {/* Cloud Sync Status (Always active across all computers) */}
            <button
              type="button"
              onClick={syncActiveCompanyToCloud}
              disabled={cloudSyncStatus === 'syncing'}
              className="px-3 h-9 rounded-full border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 flex items-center gap-1.5 text-emerald-700 text-xs font-semibold transition-colors shadow-2xs"
              title="Sincronizar usuários, contatos e conversas com todos os computadores"
            >
              <Cloud className="w-4 h-4" />
              <span className="hidden md:inline">
                {cloudSyncStatus === 'syncing' ? 'Sincronizando...' : 'Sincronizado na Nuvem'}
              </span>
            </button>

            {/* Install Desktop/Mobile App (PWA) for Windows Taskbar Red Badge */}
            <PWAInstallButton compact />

            {/* Light / Dark Theme Quick Toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              className="h-9 px-2.5 sm:px-3 rounded-full border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center gap-1.5 shadow-2xs text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
              aria-label={
                resolvedTheme === 'dark'
                  ? 'Alternar para tema claro'
                  : 'Alternar para tema escuro'
              }
              title={
                resolvedTheme === 'dark'
                  ? 'Alternar para tema claro'
                  : 'Alternar para tema escuro'
              }
            >
              {resolvedTheme === 'dark' ? (
                <>
                  <Sun className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="hidden xl:inline">Claro</span>
                </>
              ) : (
                <>
                  <Moon className="w-4 h-4 text-slate-600 shrink-0" />
                  <span className="hidden xl:inline">Escuro</span>
                </>
              )}
            </button>

            {/* Notification Bell + Dropdown */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                className="w-9 h-9 rounded-full border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center relative shadow-2xs text-slate-700 transition-colors"
                aria-label="Notificações"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifsCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-xs">
                    {unreadNotifsCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-[340px] max-w-[92vw] bg-white border border-slate-200 rounded-2xl shadow-xl z-40 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">
                        Notificações
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {unreadNotifsCount} não lidas
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleSimulateNotification}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6D28D9] hover:underline"
                        title="Simular som e aviso de nova mensagem"
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        Testar
                      </button>
                      {unreadNotifsCount > 0 && (
                        <button
                          type="button"
                          onClick={markAllNotificationsRead}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800"
                        >
                          <CheckCheck className="w-3.5 h-3.5" />
                          Lidas
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Background / Minimized Window Alert Activation Bar */}
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between gap-2">
                    {browserNotifPermission === 'granted' ? (
                      <div className="flex items-center justify-between gap-2 w-full">
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
                          <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                          <span>Alertas minimizado ativos</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            void testMinimizedAlertDelayed();
                          }}
                          className="text-[11px] font-semibold text-[#6D28D9] hover:underline shrink-0 cursor-pointer"
                          title="Dispara um alerta em 5 segundos para testar com o navegador minimizado"
                        >
                          Testar (5s)
                        </button>
                      </div>
                    ) : browserNotifPermission === 'denied' ? (
                      <div className="text-[11px] text-amber-800 leading-snug">
                        Notificações bloqueadas no navegador. Libere no ícone de cadeado da barra de endereço.
                      </div>
                    ) : browserNotifPermission === 'unsupported' ? (
                      <div className="text-[11px] text-slate-500">
                        Som e aba piscando ativos quando minimizado.
                      </div>
                    ) : (
                      <>
                        <span className="text-[11px] text-slate-600 leading-snug">
                          Ative avisos na tela quando o navegador estiver minimizado:
                        </span>
                        <button
                          type="button"
                          onClick={() => void enableBackgroundAlerts()}
                          className="px-2.5 py-1 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-[11px] font-semibold shrink-0 cursor-pointer"
                        >
                          Ativar
                        </button>
                      </>
                    )}
                  </div>

                  <div className="max-h-[340px] overflow-y-auto divide-y divide-slate-100">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        Nenhuma notificação recente.
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleNotificationClick(n)}
                          className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors flex items-start gap-3 ${
                            !n.read ? 'bg-purple-50/40' : 'bg-white'
                          }`}
                        >
                          <div
                            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                              n.type === 'mensagem'
                                ? 'bg-emerald-50 text-emerald-600'
                                : n.type === 'transferencia'
                                ? 'bg-amber-50 text-amber-600'
                                : 'bg-red-50 text-red-600'
                            }`}
                          >
                            {n.type === 'mensagem' ? (
                              <MessageSquareText className="w-4 h-4" />
                            ) : n.type === 'transferencia' ? (
                              <ArrowRightLeft className="w-4 h-4" />
                            ) : (
                              <CalendarClock className="w-4 h-4" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-900 truncate">
                                {n.title}
                              </span>
                              <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                                {n.time}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">
                              {n.description}
                            </p>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Section Heading matching Screenshot */}
        <div className="px-6 pt-1 pb-3">
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            {currentNav.label}
          </h1>
        </div>

        {/* Active Screen Viewport */}
        <main className="flex-1 min-w-0 px-6 pb-6">{children}</main>
      </div>

      {/* Global Toast Feedback */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-[12px] shadow-lg border text-sm font-medium flex items-center gap-2.5 ${
            toast.tone === 'success'
              ? 'bg-slate-900 text-white border-slate-800'
              : toast.tone === 'warning'
              ? 'bg-amber-50 text-amber-900 border-amber-300'
              : 'bg-white text-slate-800 border-slate-200'
          }`}
        >
          <span>{toast.text}</span>
        </div>
      )}

      {/* Transfer alerts and message alerts appear quietly in the conversation list and top-right bell dropdown */}
      

      {/* Password Prompt Modal for Switching Users */}
      {passwordPromptUser && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4 border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#6D28D9]" />
                Autenticação necessária
              </h3>
              <button
                type="button"
                onClick={() => setPasswordPromptUser(null)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Digite a senha de <span className="font-semibold text-slate-900">{passwordPromptUser.name}</span> para trocar de atendente.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const expectedPass = passwordPromptUser.password || '123456';
                if (switchPasswordInput === expectedPass) {
                  setActiveUserId(passwordPromptUser.id);
                  setPasswordPromptUser(null);
                  setSwitchPasswordInput('');
                } else {
                  showToast('Senha incorreta.', 'warning');
                }
              }}
              className="space-y-3"
            >
              <input
                type="password"
                required
                autoFocus
                value={switchPasswordInput}
                onChange={(e) => setSwitchPasswordInput(e.target.value)}
                placeholder="Senha (ex: 123456)"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]"
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPasswordPromptUser(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold"
                >
                  Confirmar e Trocar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Alterar própria senha */}
      {changePassModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4 border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#6D28D9]" />
                Alterar minha senha
              </h3>
              <button
                type="button"
                onClick={() => setChangePassModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Defina uma nova senha de acesso para <span className="font-semibold text-slate-900">{activeUser.name}</span>.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = ownNewPass.trim();
                if (trimmed.length < 4) {
                  showToast('A nova senha deve ter pelo menos 4 caracteres.', 'warning');
                  return;
                }
                if (trimmed !== ownConfirmPass.trim()) {
                  showToast('A confirmação da senha não confere.', 'warning');
                  return;
                }
                updateActiveCompany((comp) => ({
                  ...comp,
                  users: comp.users.map((u) =>
                    u.id === activeUser.id ? { ...u, password: trimmed } : u
                  ),
                }));
                showToast('Sua senha foi alterada com sucesso!', 'success');
                setChangePassModalOpen(false);
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nova senha
                </label>
                <input
                  type="password"
                  required
                  autoFocus
                  value={ownNewPass}
                  onChange={(e) => setOwnNewPass(e.target.value)}
                  placeholder="Digite a nova senha"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Confirmar nova senha
                </label>
                <input
                  type="password"
                  required
                  value={ownConfirmPass}
                  onChange={(e) => setOwnConfirmPass(e.target.value)}
                  placeholder="Repita a nova senha"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setChangePassModalOpen(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold"
                >
                  Salvar senha
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Acesso a outro módulo/empresa vinculado mediante senha (Admin e Master) */}
      {pendingModuleSwitchCompany && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4 border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#6D28D9]" />
                Acessar módulo vinculado
              </h3>
              <button
                type="button"
                disabled={moduleSwitchSubmitting}
                onClick={() => {
                  setPendingModuleSwitchCompany(null);
                  setModuleSwitchPassword('');
                  setModuleSwitchError(null);
                }}
                className="text-slate-400 hover:text-slate-600 p-1 disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Confirme sua senha de{' '}
              <span className="font-semibold text-slate-900">
                {activeUser.name} ({activeUser.role === 'master' ? 'Master' : 'Administrativo'})
              </span>{' '}
              para abrir o módulo{' '}
              <span className="font-semibold text-[#6D28D9]">
                {pendingModuleSwitchCompany.name}
              </span>
              .
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!pendingModuleSwitchCompany || moduleSwitchSubmitting) return;
                setModuleSwitchSubmitting(true);
                setModuleSwitchError(null);
                const result = await switchLinkedModuleWithPassword(
                  pendingModuleSwitchCompany.id,
                  moduleSwitchPassword
                );
                setModuleSwitchSubmitting(false);
                if (result.ok) {
                  setPendingModuleSwitchCompany(null);
                  setModuleSwitchPassword('');
                  setModuleSwitchError(null);
                } else {
                  setModuleSwitchError(result.error || 'Senha incorreta.');
                }
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Sua senha de acesso
                </label>
                <input
                  type="password"
                  required
                  autoFocus
                  disabled={moduleSwitchSubmitting}
                  value={moduleSwitchPassword}
                  onChange={(e) => {
                    setModuleSwitchPassword(e.target.value);
                    if (moduleSwitchError) setModuleSwitchError(null);
                  }}
                  placeholder="Digite sua senha"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]"
                />
                {moduleSwitchError && (
                  <p className="mt-1.5 text-xs font-medium text-rose-600">
                    {moduleSwitchError}
                  </p>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={moduleSwitchSubmitting}
                  onClick={() => {
                    setPendingModuleSwitchCompany(null);
                    setModuleSwitchPassword('');
                    setModuleSwitchError(null);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={moduleSwitchSubmitting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-xs font-semibold"
                >
                  {moduleSwitchSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Confirmar e Acessar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Desbloquear módulo do menu protegido por senha (Admin e Master) */}
      {pendingUnlockSection && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4 border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-600" />
                Módulo protegido por senha
              </h3>
              <button
                type="button"
                disabled={sectionUnlockSubmitting}
                onClick={() => {
                  setPendingUnlockSection(null);
                  setSectionUnlockPassword('');
                  setSectionUnlockError(null);
                }}
                className="text-slate-400 hover:text-slate-600 p-1 disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              O módulo{' '}
              <span className="font-semibold text-slate-900">
                {getMenuSectionLabel(pendingUnlockSection, activeCompany.customMenuLabels)}
              </span>{' '}
              exige confirmação da senha de{' '}
              <span className="font-semibold text-slate-900">{activeUser.name}</span> para liberação nesta sessão.
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!pendingUnlockSection || sectionUnlockSubmitting) return;
                setSectionUnlockSubmitting(true);
                setSectionUnlockError(null);
                const result = await verifyMenuModulePassword(
                  pendingUnlockSection,
                  sectionUnlockPassword
                );
                setSectionUnlockSubmitting(false);
                if (result.ok) {
                  const targetSec = pendingUnlockSection;
                  setPendingUnlockSection(null);
                  setSectionUnlockPassword('');
                  setSectionUnlockError(null);
                  setActiveSection(targetSec);
                } else {
                  setSectionUnlockError(result.error || 'Senha incorreta.');
                }
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Sua senha de acesso
                </label>
                <input
                  type="password"
                  required
                  autoFocus
                  disabled={sectionUnlockSubmitting}
                  value={sectionUnlockPassword}
                  onChange={(e) => {
                    setSectionUnlockPassword(e.target.value);
                    if (sectionUnlockError) setSectionUnlockError(null);
                  }}
                  placeholder="Digite sua senha"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]"
                />
                {sectionUnlockError && (
                  <p className="mt-1.5 text-xs font-medium text-rose-600">
                    {sectionUnlockError}
                  </p>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={sectionUnlockSubmitting}
                  onClick={() => {
                    setPendingUnlockSection(null);
                    setSectionUnlockPassword('');
                    setSectionUnlockError(null);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={sectionUnlockSubmitting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-xs font-semibold"
                >
                  {sectionUnlockSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Desbloquear módulo
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Alterar módulo / setor de atendimento mediante senha */}
      {pendingSectorSwitchId && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4 border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Lock className="w-4 h-4 text-emerald-600" />
                Alterar módulo de atendimento
              </h3>
              <button
                type="button"
                disabled={sectorSwitchSubmitting}
                onClick={() => {
                  setPendingSectorSwitchId(null);
                  setSectorSwitchPassword('');
                  setSectorSwitchError(null);
                }}
                className="text-slate-400 hover:text-slate-600 p-1 disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Digite a senha de{' '}
              <span className="font-semibold text-slate-900">{activeUser.name}</span>{' '}
              para alterar o atendimento para o módulo{' '}
              <span className="font-semibold text-emerald-700">
                {pendingSectorSwitchId === 'todos'
                  ? 'Todos os módulos'
                  : pendingSectorObj?.name || 'selecionado'}
              </span>
              .
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!pendingSectorSwitchId || sectorSwitchSubmitting) return;
                setSectorSwitchSubmitting(true);
                setSectorSwitchError(null);
                const result = await switchActiveSectorWithPassword(
                  pendingSectorSwitchId,
                  sectorSwitchPassword
                );
                setSectorSwitchSubmitting(false);
                if (result.ok) {
                  setPendingSectorSwitchId(null);
                  setSectorSwitchPassword('');
                  setSectorSwitchError(null);
                } else {
                  setSectorSwitchError(result.error || 'Senha incorreta.');
                }
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Sua senha de acesso
                </label>
                <input
                  type="password"
                  required
                  autoFocus
                  disabled={sectorSwitchSubmitting}
                  value={sectorSwitchPassword}
                  onChange={(e) => {
                    setSectorSwitchPassword(e.target.value);
                    if (sectorSwitchError) setSectorSwitchError(null);
                  }}
                  placeholder="Digite sua senha"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600"
                />
                {sectorSwitchError && (
                  <p className="mt-1.5 text-xs font-medium text-rose-600">
                    {sectorSwitchError}
                  </p>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={sectorSwitchSubmitting}
                  onClick={() => {
                    setPendingSectorSwitchId(null);
                    setSectorSwitchPassword('');
                    setSectorSwitchError(null);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={sectorSwitchSubmitting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold"
                >
                  {sectorSwitchSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Confirmar e Alterar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Exit Session Confirmation Modal when browser back button is pressed */}
      {exitSessionModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4 border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <LogOut className="w-5 h-5 text-rose-600" />
              Deseja realmente encerrar a sessão?
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Você acionou o botão de voltar do navegador. Se sair agora, sua sessão será encerrada e você precisará fazer login novamente.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setExitSessionModalOpen(false);
                  try {
                    window.history.pushState({ crmGuard: true }, '', window.location.href);
                  } catch {}
                }}
                className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 transition-colors"
              >
                Permanecer na sessão
              </button>
              <button
                type="button"
                onClick={() => {
                  setExitSessionModalOpen(false);
                  logout();
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors"
              >
                Sim, sair
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

import React, { useMemo, useRef, useState, useEffect } from 'react';
import {
  ArrowRightLeft,
  BarChart3,
  Bell,
  Bot,
  Building2,
  Calendar,
  CalendarClock,
  Check,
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
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  RotateCcw,
  Search,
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
import { THEME_OPTIONS, useTheme } from '../context/ThemeContext';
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
  const { themeMode, resolvedTheme, setThemeMode } = useTheme();
  const activeThemeMeta =
    THEME_OPTIONS.find((t) => t.id === themeMode) ||
    THEME_OPTIONS.find((t) => t.id === resolvedTheme) ||
    THEME_OPTIONS[0];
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
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('laema_sidebar_collapsed_v1') === '1';
    } catch {
      return false;
    }
  });
  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('laema_sidebar_collapsed_v1', next ? '1' : '0');
      } catch {}
      return next;
    });
  };
  const [notifOpen, setNotifOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [companyMenuOpen, setCompanyMenuOpen] = useState(false);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [companySearch, setCompanySearch] = useState('');
  const [switchingCompanyId, setSwitchingCompanyId] = useState<string | null>(null);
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
  const companyMenuRef = useRef<HTMLDivElement>(null);
  const themeMenuRef = useRef<HTMLDivElement>(null);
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

  const canSwitchSaasCompanies = Boolean(
    isSuperAdmin || (homeCompanyId === 'laema' && activeUser.role === 'master')
  );
  const isViewingClientCompany = canSwitchSaasCompanies && activeCompany.id !== 'laema';

  const orderedSaasCompanies = useMemo(() => {
    const map = new Map<
      string,
      { id: string; name: string; status?: string; isPrimary?: boolean }
    >();
    for (const c of saasCompanies) {
      map.set(c.id, {
        id: c.id,
        name: c.name,
        status: c.status,
        isPrimary: c.id === 'laema',
      });
    }
    if (canSwitchSaasCompanies && !map.has('laema')) {
      map.set('laema', {
        id: 'laema',
        name: 'LAEMA - Soluções Digitais',
        status: 'ativo',
        isPrimary: true,
      });
    }
    if (!map.has(activeCompany.id)) {
      map.set(activeCompany.id, {
        id: activeCompany.id,
        name: activeCompany.name,
        status: activeCompany.saasStatus || 'ativo',
        isPrimary: activeCompany.id === 'laema',
      });
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.id === 'laema') return -1;
      if (b.id === 'laema') return 1;
      return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
    });
  }, [saasCompanies, canSwitchSaasCompanies, activeCompany.id, activeCompany.name, activeCompany.saasStatus]);

  const filteredSaasCompanies = useMemo(() => {
    const q = companySearch.trim().toLowerCase();
    if (!q) return orderedSaasCompanies;
    return orderedSaasCompanies.filter(
      (c) => c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q)
    );
  }, [orderedSaasCompanies, companySearch]);

  const handleQuickCompanySwitch = async (targetId: string) => {
    if (!targetId || targetId === activeCompany.id || switchingCompanyId) {
      setCompanyMenuOpen(false);
      return;
    }
    setSwitchingCompanyId(targetId);
    try {
      await switchActiveCompanyById(targetId);
      setCompanyMenuOpen(false);
      setCompanySearch('');
      setMobileMenuOpen(false);
    } finally {
      setSwitchingCompanyId(null);
    }
  };

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
      if (companyMenuRef.current && !companyMenuRef.current.contains(e.target as Node)) {
        setCompanyMenuOpen(false);
      }
      if (themeMenuRef.current && !themeMenuRef.current.contains(e.target as Node)) {
        setThemeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Lock body scroll while mobile drawer is open
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileMenuOpen]);

  const currentNav = useMemo(
    () => NAV_ITEMS.find((item) => item.id === activeSection) || NAV_ITEMS[0],
    [activeSection]
  );

  const currentNavLabel = useMemo(
    () => getMenuSectionLabel(currentNav.id, activeCompany.customMenuLabels),
    [currentNav.id, activeCompany.customMenuLabels]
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

  const unreadInternalMessages = useMemo(() => {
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
    });
  }, [activeCompany.internalMessages, activeUser.id]);

  const unreadInternalCount = unreadInternalMessages.length;

  const latestUnreadInternal = useMemo(() => {
    if (unreadInternalMessages.length === 0) return null;
    const latest = unreadInternalMessages.reduce((best, cur) =>
      (cur.timestampMs || 0) >= (best.timestampMs || 0) ? cur : best
    );
    const partnerId =
      !latest.recipientId || latest.recipientId === 'all' ? 'all' : latest.senderId;
    const senderName =
      latest.senderName ||
      activeCompany.users.find((u) => u.id === latest.senderId)?.name ||
      'Colega';
    return { msg: latest, partnerId, senderName };
  }, [unreadInternalMessages, activeCompany.users]);

  const handleOpenInternalChatFromAlert = () => {
    const partnerId = latestUnreadInternal?.partnerId || 'all';
    handleSelectSection('setores');
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent('laema:open-internal-chat', {
          detail: { partnerId },
        })
      );
    }, 40);
  };

  const getBadgeCount = (id: SectionId): number => {
    if (id === 'caixa') return unreadInboxCount;
    if (id === 'pedidos') return openOrdersCount;
    if (id === 'followups') return pendingFollowupsCount;
    if (id === 'cobrancas') return overdueInvoicesCount;
    if (id === 'setores') return unreadInternalCount;
    return 0;
  };

  const mobileBottomTabs = useMemo(() => {
    const priorityOrder: SectionId[] = [
      'painel',
      'caixa',
      'funil',
      'relatorios',
      'agendamentos',
      'pedidos',
      'contatos',
      'followups',
      'configuracoes',
    ];
    const picked: NavItemDef[] = [];
    for (const id of priorityOrder) {
      const found = visibleNavItems.find((item) => item.id === id);
      if (found && picked.length < 4) {
        picked.push(found);
      }
    }
    for (const item of visibleNavItems) {
      if (picked.length >= 4) break;
      if (!picked.some((p) => p.id === item.id)) {
        picked.push(item);
      }
    }
    return picked;
  }, [visibleNavItems]);

  const getMobileShortLabel = (id: SectionId): string => {
    const custom = activeCompany.customMenuLabels?.[id];
    if (custom && custom.trim()) {
      return custom.trim().split(/\s+/)[0].slice(0, 11);
    }
    const shortMap: Partial<Record<SectionId, string>> = {
      painel: 'Painel',
      caixa: 'Caixa',
      agendamentos: 'Agenda',
      pedidos: 'Pedidos',
      chatbot: 'Bot',
      followups: 'Follow-up',
      funil: 'Funil',
      contatos: 'Contatos',
      cobrancas: 'Cobranças',
      relatorios: 'Relatórios',
      setores: 'Equipe',
      whatsapp: 'WhatsApp',
      canais_sociais: 'Sociais',
      marketing: 'Marketing',
      configuracoes: 'Config.',
      redes_sociais: 'Admin',
    };
    return shortMap[id] || getMenuSectionLabel(id, activeCompany.customMenuLabels);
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

  const renderSidebarContent = (isCollapsed = false) => (
    <div className="flex flex-col h-full bg-white">
      {/* Brand Header */}
      <div className={isCollapsed ? 'px-2 pt-4 pb-2' : 'px-5 pt-5 pb-2'}>
        <div
          className={`flex items-center ${
            isCollapsed ? 'flex-col gap-2' : 'justify-between gap-2'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-9 h-9 rounded-xl bg-[#6D28D9] text-white font-display font-bold text-lg flex items-center justify-center shrink-0 shadow-xs overflow-hidden"
              title={`${activeCompany.name} · v${APP_VERSION}`}
            >
              {activeCompany.logoUrl ? (
                <img src={activeCompany.logoUrl} alt={activeCompany.name} className="w-full h-full object-cover" />
              ) : (
                <span>{activeCompany.name ? activeCompany.name.charAt(0).toUpperCase() : 'L'}</span>
              )}
            </div>
            {!isCollapsed && (
              <div className="min-w-0">
                <div className="font-display font-bold text-base text-slate-900 leading-tight truncate">
                  Laema
                </div>
                <div className="text-[11px] text-slate-400 font-normal truncate mt-0.5">
                  Produtos e Serviços Digitais
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={toggleSidebarCollapsed}
            className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 bg-slate-50 hover:bg-purple-50 hover:border-purple-300 text-slate-500 hover:text-[#6D28D9] transition-colors shrink-0 cursor-pointer"
            title={isCollapsed ? 'Expandir menu lateral' : 'Encolher menu lateral'}
            aria-label={isCollapsed ? 'Expandir menu lateral' : 'Encolher menu lateral'}
          >
            {isCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            aria-label="Fechar menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Company & User Selector Box (hidden in collapsed icon-rail mode to maximize space) */}
        {!isCollapsed && (
        <div className="mt-4 p-3 rounded-2xl bg-[#F5F6F9] border border-slate-100/80">
          <div className="flex items-center justify-between gap-1 mb-1">
            <span className="text-[10px] font-medium text-slate-400 leading-none">
              Empresa Ativa
            </span>
            {canSwitchSaasCompanies ? (
              <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-100 text-[#6D28D9]">
                MASTER LAEMA
              </span>
            ) : null}
          </div>
          {canSwitchSaasCompanies && orderedSaasCompanies.length > 1 ? (
            <div className="space-y-1.5">
              <div className="relative">
                <select
                  value={activeCompany.id}
                  disabled={Boolean(switchingCompanyId)}
                  onChange={(e) => {
                    void handleQuickCompanySwitch(e.target.value);
                  }}
                  className="w-full min-h-[38px] lg:min-h-[34px] px-2.5 py-1.5 rounded-lg border border-purple-200 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/20 disabled:opacity-60"
                  title="Alternar entre empresas cadastradas (Master LAEMA)"
                >
                  {orderedSaasCompanies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.id === 'laema' ? `★ ${c.name} (Principal)` : c.name}
                      {c.status === 'bloqueado' ? ' (Bloqueada)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              {isViewingClientCompany && (
                <button
                  type="button"
                  disabled={Boolean(switchingCompanyId)}
                  onClick={() => void handleQuickCompanySwitch('laema')}
                  className="w-full min-h-[38px] lg:min-h-[32px] flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold transition-colors shadow-2xs disabled:opacity-60 cursor-pointer"
                >
                  {switchingCompanyId === 'laema' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>Voltar para LAEMA</span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-slate-900 leading-snug line-clamp-2">
                {activeCompany.name}
              </div>
              {isViewingClientCompany && (
                <button
                  type="button"
                  disabled={Boolean(switchingCompanyId)}
                  onClick={() => void handleQuickCompanySwitch('laema')}
                  className="w-full min-h-[38px] lg:min-h-[32px] flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold transition-colors shadow-2xs disabled:opacity-60 cursor-pointer"
                >
                  {switchingCompanyId === 'laema' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>Voltar para LAEMA</span>
                </button>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 mt-2.5 mb-1.5">
            <span className="text-[10px] font-medium text-slate-400 leading-none">
              Usuário logado
            </span>
            <button
              type="button"
              onClick={() => void handleManualUpdateCheck()}
              disabled={appUpdate.isChecking}
              className="text-[10px] font-semibold text-[#6D28D9] bg-purple-50 hover:bg-purple-100 border border-purple-200/70 px-1.5 py-0.5 rounded-md tabular-nums leading-none shrink-0 cursor-pointer transition-colors"
              title={`Versão do sistema v${APP_VERSION} • Atualizado em ${APP_RELEASE_DATE} • Clique para verificar atualizações`}
            >
              v{APP_VERSION} · {APP_RELEASE_DATE}
            </button>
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
                <div className="border-t border-slate-100 pt-1.5 mt-1 space-y-0.5">
                  <div className="px-3 pt-1 pb-1">
                    <div className="text-[10px] font-medium text-slate-400 mb-1.5">
                      Tema visual
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {THEME_OPTIONS.filter((t) => t.id !== 'system').map((opt) => {
                        const isCur = themeMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setThemeMode(opt.id);
                              showToast(`Tema "${opt.label}" ativado.`);
                              setUserMenuOpen(false);
                            }}
                            className={`flex items-center gap-1 px-1.5 py-1 rounded-md border text-[10px] font-semibold truncate transition-colors cursor-pointer ${
                              isCur
                                ? 'border-[#6D28D9] bg-purple-50 text-[#6D28D9]'
                                : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                            title={opt.label}
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-full border border-slate-300 shrink-0"
                              style={{ backgroundColor: opt.swatchBg }}
                            />
                            <span className="truncate">{opt.shortLabel}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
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
        )}
      </div>

      {/* Navigation Links (Filtered by User Permissions) */}
      <nav
        className={`flex-1 overflow-y-auto overscroll-contain py-1.5 space-y-1 lg:space-y-0.5 ${
          isCollapsed ? 'px-2' : 'px-3'
        }`}
      >
        {visibleNavItems.length > 0 ? (
          visibleNavItems.map((item) => {
            const isActive = activeSection === item.id;
            const badge = getBadgeCount(item.id);
            const Icon = item.icon;
            const locked = isMenuSectionLocked(item.id);
            const labelText = getMenuSectionLabel(
              item.id,
              activeCompany.customMenuLabels
            );

            if (isCollapsed) {
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectSection(item.id)}
                  title={
                    badge > 0
                      ? `${labelText} (${badge})`
                      : locked
                      ? `${labelText} (Protegido por senha)`
                      : labelText
                  }
                  aria-label={labelText}
                  className={`relative w-11 h-11 mx-auto flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#DCFCE7] text-[#065F46] shadow-2xs ring-1 ring-emerald-300/70'
                      : 'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900'
                  }`}
                >
                  <Icon
                    className="w-[18px] h-[18px] shrink-0"
                    style={{ color: item.dotColor }}
                  />
                  {locked && (
                    <span className="absolute bottom-1 right-1 w-3.5 h-3.5 rounded-full bg-amber-100 text-amber-700 border border-amber-300 flex items-center justify-center">
                      <Lock className="w-2 h-2" />
                    </span>
                  )}
                  {badge > 0 && (
                    <span
                      className={`absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 tabular-nums text-[10px] font-bold rounded-full text-white flex items-center justify-center leading-none ${
                        item.id === 'setores' || item.id === 'caixa'
                          ? 'bg-red-600 animate-pulse shadow-xs ring-2 ring-red-300'
                          : isActive
                          ? 'bg-[#15803D]'
                          : item.badgeBg || 'bg-slate-500'
                      }`}
                    >
                      {badge > 99 ? '99+' : badge}
                    </span>
                  )}
                </button>
              );
            }

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectSection(item.id)}
                className={`w-full min-h-[44px] lg:min-h-0 flex items-center gap-2.5 px-3.5 py-2.5 lg:py-2 rounded-xl text-[13px] transition-colors ${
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
                  {labelText}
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
            {isCollapsed ? '—' : 'Nenhum menu liberado para este perfil.'}
          </div>
        )}
      </nav>

      {/* Cloud Sync & Minimal WhatsApp connection footer */}
      <div
        className={`border-t border-slate-100 space-y-2 ${
          isCollapsed ? 'p-2' : 'p-3'
        }`}
      >
        <button
          type="button"
          onClick={syncActiveCompanyToCloud}
          disabled={cloudSyncStatus === 'syncing'}
          className={`flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold transition-colors shadow-2xs cursor-pointer ${
            isCollapsed ? 'w-11 h-10 mx-auto px-0' : 'w-full px-3 py-2'
          }`}
          title="Salvar e sincronizar usuários e dados em todos os computadores"
          aria-label="Sincronizar em nuvem"
        >
          <Cloud
            className={`w-4 h-4 shrink-0 ${
              cloudSyncStatus === 'syncing' ? 'animate-pulse' : ''
            }`}
          />
          {!isCollapsed && (
            <span className="truncate">
              {cloudSyncStatus === 'syncing'
                ? 'Sincronizando na nuvem...'
                : 'Sincronizar em nuvem'}
            </span>
          )}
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
          title={`WhatsApp ${
            activeCompany.whatsapp.status === 'conectado'
              ? 'conectado'
              : 'desconectado'
          }`}
          className={`flex items-center rounded-xl bg-[#F8F9FB] hover:bg-slate-100 transition-colors cursor-pointer ${
            isCollapsed
              ? 'w-11 h-10 mx-auto justify-center'
              : 'w-full justify-between gap-2 px-3 py-2'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                activeCompany.whatsapp.status === 'conectado'
                  ? 'bg-emerald-500'
                  : 'bg-red-500'
              }`}
            />
            {!isCollapsed && (
              <span className="text-xs font-medium text-slate-700 truncate">
                WhatsApp {activeCompany.whatsapp.status === 'conectado' ? 'conectado' : 'desconectado'}
              </span>
            )}
          </div>
          {!isCollapsed && (
            <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
              {activeCompany.whatsapp.provider === 'meta_cloud'
                ? 'Meta Oficial'
                : activeCompany.whatsapp.number.slice(-4)}
            </span>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8F9FB] text-slate-900">
      {/* Desktop Sidebar (Expandable / Collapsible Rail) */}
      <aside
        className={`hidden lg:block shrink-0 border-r border-slate-200/70 bg-white sticky top-0 h-screen transition-[width] duration-200 ease-out ${
          sidebarCollapsed ? 'w-[72px]' : 'w-[260px]'
        }`}
      >
        {renderSidebarContent(sidebarCollapsed)}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-[300px] max-w-[88vw] h-dvh shadow-2xl z-10 pb-[env(safe-area-inset-bottom)]">
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        {/* Top Header Bar: Compact App Bar on Mobile, Signature Green Bar + Controls on Desktop */}
        <header className="sticky top-0 z-30 lg:static bg-[#F8F9FB]/95 lg:bg-transparent backdrop-blur-md lg:backdrop-blur-none border-b border-slate-200/70 lg:border-b-0 px-2.5 sm:px-5 lg:px-6 py-2 lg:pt-5 lg:pb-3 flex items-center justify-between gap-2 lg:gap-4 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden relative min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 shrink-0 shadow-2xs"
              aria-label="Abrir menu completo"
            >
              <Menu className="w-5 h-5" />
              {unreadInternalCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums ring-2 ring-red-300 shadow-xs">
                  {unreadInternalCount}
                </span>
              )}
            </button>

            {/* Mobile Active Title + Company Context */}
            <div className="lg:hidden min-w-0 flex-1">
              <div className="text-[15px] font-bold text-slate-900 leading-tight truncate">
                {currentNavLabel}
              </div>
              <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                <span className="text-[11px] font-medium text-slate-500 truncate">
                  {activeCompany.name}
                </span>
              </div>
            </div>

            {/* Desktop Sidebar Collapse / Expand Toggle + Green Accent Bar */}
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              className="hidden lg:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-purple-50 hover:border-purple-300 text-slate-600 hover:text-[#6D28D9] text-xs font-semibold shadow-2xs transition-colors shrink-0 cursor-pointer"
              title={sidebarCollapsed ? 'Expandir menu lateral' : 'Encolher menu lateral'}
              aria-label={sidebarCollapsed ? 'Expandir menu lateral' : 'Encolher menu lateral'}
            >
              {sidebarCollapsed ? (
                <>
                  <PanelLeftOpen className="w-4 h-4" />
                  <span>Menu</span>
                </>
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
            <div className="hidden lg:block flex-1 h-2 bg-[#22C55E] rounded-full max-w-full" />
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* LAEMA Master Quick Company Switcher + 1-Tap Return to LAEMA (Works on Mobile & Desktop!) */}
            {canSwitchSaasCompanies && (
              <div className="flex items-center gap-1.5" ref={companyMenuRef}>
                {isViewingClientCompany && (
                  <button
                    type="button"
                    disabled={Boolean(switchingCompanyId)}
                    onClick={() => void handleQuickCompanySwitch('laema')}
                    className="inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 rounded-full bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                    title="Voltar imediatamente para a empresa principal LAEMA"
                  >
                    {switchingCompanyId === 'laema' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="hidden sm:inline">Voltar p/ LAEMA</span>
                    <span className="sm:hidden">LAEMA</span>
                  </button>
                )}

                {orderedSaasCompanies.length > 1 && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setCompanyMenuOpen((v) => !v)}
                      className={`h-9 px-2.5 sm:px-3 rounded-full border text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isViewingClientCompany
                          ? 'border-purple-300 bg-purple-50 text-[#6D28D9] hover:bg-purple-100'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                      title="Alternar entre empresas cadastradas (Master LAEMA)"
                      aria-label="Alternar empresa"
                    >
                      {switchingCompanyId ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <Building2 className="w-3.5 h-3.5 text-[#6D28D9] shrink-0" />
                      )}
                      <span className="hidden md:inline max-w-[140px] truncate">
                        {activeCompany.name}
                      </span>
                      <span className="md:hidden text-[11px] font-bold">
                        Empresas
                      </span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                          companyMenuOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {companyMenuOpen && (
                      <div className="fixed left-2 right-2 top-[60px] sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-[300px] bg-white border border-slate-200 rounded-2xl shadow-xl z-50 overflow-hidden">
                        <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/70">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900">
                              Alternar empresa
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Acesso Master LAEMA ({orderedSaasCompanies.length})
                            </div>
                          </div>
                          {isViewingClientCompany && (
                            <button
                              type="button"
                              onClick={() => void handleQuickCompanySwitch('laema')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-[11px] font-bold shrink-0 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              LAEMA
                            </button>
                          )}
                        </div>

                        {orderedSaasCompanies.length > 5 && (
                          <div className="p-2 border-b border-slate-100">
                            <div className="relative">
                              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                              <input
                                type="text"
                                value={companySearch}
                                onChange={(e) => setCompanySearch(e.target.value)}
                                placeholder="Buscar empresa..."
                                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-800 focus:outline-none focus:border-[#6D28D9]"
                              />
                            </div>
                          </div>
                        )}

                        <div className="max-h-[300px] overflow-y-auto py-1 divide-y divide-slate-100/70">
                          {filteredSaasCompanies.map((c) => {
                            const isCurrent = c.id === activeCompany.id;
                            const isSwitching = switchingCompanyId === c.id;
                            return (
                              <button
                                key={c.id}
                                type="button"
                                disabled={Boolean(switchingCompanyId)}
                                onClick={() => void handleQuickCompanySwitch(c.id)}
                                className={`w-full min-h-[44px] px-3.5 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                                  isCurrent
                                    ? 'bg-purple-50/90 text-[#6D28D9]'
                                    : 'text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="text-xs font-bold truncate">
                                      {c.name}
                                    </span>
                                    {c.id === 'laema' && (
                                      <span className="px-1.5 py-0.5 rounded bg-purple-100 text-[#6D28D9] text-[9px] font-bold shrink-0">
                                        PRINCIPAL
                                      </span>
                                    )}
                                  </div>
                                  {c.status === 'bloqueado' && (
                                    <span className="text-[10px] font-semibold text-rose-600">
                                      Bloqueada
                                    </span>
                                  )}
                                </div>
                                {isSwitching ? (
                                  <Loader2 className="w-4 h-4 animate-spin text-[#6D28D9] shrink-0" />
                                ) : isCurrent ? (
                                  <Check className="w-4 h-4 text-[#6D28D9] shrink-0" />
                                ) : null}
                              </button>
                            );
                          })}
                          {filteredSaasCompanies.length === 0 && (
                            <div className="px-3.5 py-5 text-center text-xs text-slate-400">
                              Nenhuma empresa encontrada.
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Compact Header Update Button (stays visible even if wide banner was dismissed) */}
            {appUpdate.updateAvailable && (
              <button
                type="button"
                disabled={appUpdate.isUpdating}
                onClick={() => void applyAppUpdate()}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 h-9 rounded-full bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title={
                  appUpdate.remoteVersion
                    ? `Clique para atualizar para a versão v${appUpdate.remoteVersion}`
                    : 'Clique para aplicar a nova atualização do sistema'
                }
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${appUpdate.isUpdating ? 'animate-spin' : ''}`}
                />
                <span className="hidden sm:inline">
                  {appUpdate.isUpdating
                    ? 'Atualizando...'
                    : appUpdate.remoteVersion
                    ? `Atualizar v${appUpdate.remoteVersion}`
                    : 'Atualizar'}
                </span>
              </button>
            )}

            {/* Active User + Clickable Release Version & Date (Desktop/Tablet) */}
            <button
              type="button"
              onClick={() => void handleManualUpdateCheck()}
              disabled={appUpdate.isChecking}
              className="hidden md:flex items-center gap-1.5 px-3 h-9 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-xs text-slate-700 shadow-2xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title={`Usuário: ${activeUser.name} • Versão ${APP_VERSION} (${APP_RELEASE_DATE}) • Clique para verificar atualizações`}
            >
              <span className="font-semibold text-slate-800 max-w-[120px] truncate">
                {activeUser.name}
              </span>
              <span className="text-slate-300">•</span>
              <span className="text-[11px] font-bold text-[#6D28D9] tabular-nums">
                v{APP_VERSION}
              </span>
              <span className="hidden xl:inline text-[11px] text-slate-400 tabular-nums">
                {APP_RELEASE_DATE}
              </span>
              {appUpdate.isChecking && (
                <Loader2 className="w-3 h-3 text-[#6D28D9] animate-spin" />
              )}
            </button>

            {/* Cloud Sync Status (Desktop/Tablet — also accessible in mobile drawer) */}
            <button
              type="button"
              onClick={syncActiveCompanyToCloud}
              disabled={cloudSyncStatus === 'syncing'}
              className="hidden sm:flex px-2.5 sm:px-3 h-9 rounded-full border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 items-center gap-1.5 text-emerald-700 text-xs font-semibold transition-colors shadow-2xs whitespace-nowrap shrink-0"
              title="Sincronizar usuários, contatos e conversas com todos os computadores"
            >
              <Cloud className="w-4 h-4 shrink-0" />
              <span className="hidden xl:inline">
                {cloudSyncStatus === 'syncing' ? 'Sincronizando...' : 'Sincronizado'}
              </span>
            </button>

            {/* Install Desktop/Mobile App (PWA) */}
            <div className="hidden sm:block">
              <PWAInstallButton compact />
            </div>

            {/* Multi-Theme Quick Picker Dropdown (Claro, Escuro, Azul Escuro, Cinza Médio, Bronze, Automático) */}
            <div className="relative" ref={themeMenuRef}>
              <button
                type="button"
                onClick={() => setThemeMenuOpen((v) => !v)}
                className="h-9 w-9 sm:w-auto sm:px-3 rounded-full border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center gap-1.5 shadow-2xs text-slate-700 text-xs font-semibold transition-colors shrink-0 cursor-pointer"
                aria-label="Escolher tema visual"
                title={`Tema atual: ${activeThemeMeta.label} • Clique para escolher`}
              >
                <span
                  className="w-3.5 h-3.5 rounded-full border border-slate-300 shrink-0"
                  style={{ backgroundColor: activeThemeMeta.swatchBg }}
                />
                <span className="hidden xl:inline">{activeThemeMeta.shortLabel}</span>
              </button>

              {themeMenuOpen && (
                <div className="fixed left-2 right-2 top-[60px] sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-[230px] bg-white border border-slate-200 rounded-2xl shadow-xl z-50 overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center gap-2 bg-slate-50/70">
                    <Palette className="w-3.5 h-3.5 text-[#6D28D9]" />
                    <span className="text-xs font-bold text-slate-900">
                      Escolher tema
                    </span>
                  </div>
                  <div className="py-1 divide-y divide-slate-100/70">
                    {THEME_OPTIONS.map((opt) => {
                      const isSelected = themeMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setThemeMode(opt.id);
                            setThemeMenuOpen(false);
                            showToast(`Tema "${opt.label}" ativado.`);
                          }}
                          className={`w-full min-h-[40px] px-3.5 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-purple-50 text-[#6D28D9] font-bold'
                              : 'text-slate-700 hover:bg-slate-50 font-medium'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="w-4 h-4 rounded-full border border-slate-300 shrink-0 flex items-center justify-center overflow-hidden"
                              style={{ backgroundColor: opt.swatchBg }}
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full"
                                style={{ backgroundColor: opt.swatchAccent }}
                              />
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs leading-tight truncate">
                                {opt.label}
                              </div>
                              <div className="text-[10px] text-slate-400 truncate">
                                {opt.description}
                              </div>
                            </div>
                          </div>
                          {isSelected && (
                            <Check className="w-4 h-4 text-[#6D28D9] shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Notification Bell + Dropdown */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                className="w-9 h-9 rounded-full border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center relative shadow-2xs text-slate-700 transition-colors shrink-0"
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
                <div className="fixed left-2 right-2 top-[60px] sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-[340px] bg-white border border-slate-200 rounded-2xl shadow-xl z-50 overflow-hidden">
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

        {/* Mandatory update enforcement is handled globally by MandatoryUpdateModal */}

        {/* Desktop Section Heading */}
        <div className="hidden lg:block px-6 pt-1 pb-3">
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            {currentNavLabel}
          </h1>
        </div>

        {/* Active Screen Viewport */}
        <main className="flex-1 min-w-0 px-2.5 sm:px-5 lg:px-6 pt-2.5 lg:pt-0 pb-20 lg:pb-6">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (1-tap thumb access for admins on the go) */}
      <nav
        aria-label="Navegação rápida móvel"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200/80 shadow-[0_-4px_18px_rgba(15,23,42,0.06)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex items-stretch justify-around px-1">
          {mobileBottomTabs.map((item) => {
            const isActive = activeSection === item.id;
            const badge = getBadgeCount(item.id);
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectSection(item.id)}
                className={`relative flex-1 min-w-0 min-h-[54px] py-1.5 px-1 flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  isActive
                    ? 'text-[#065F46] font-bold'
                    : 'text-slate-500 hover:text-slate-800 font-medium'
                }`}
              >
                {isActive && (
                  <span className="absolute top-0 left-3 right-3 h-[2.5px] rounded-b-full bg-[#16A34A]" />
                )}
                <div className="relative flex items-center justify-center">
                  <Icon
                    className="w-[19px] h-[19px]"
                    style={{ color: isActive ? '#16A34A' : item.dotColor }}
                  />
                  {badge > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-red-600 text-white text-[9px] font-bold flex items-center justify-center tabular-nums leading-none shadow-xs">
                      {badge > 99 ? '99+' : badge}
                    </span>
                  )}
                </div>
                <span className="text-[10px] leading-tight truncate max-w-full">
                  {getMobileShortLabel(item.id)}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={`relative flex-1 min-w-0 min-h-[54px] py-1.5 px-1 flex flex-col items-center justify-center gap-0.5 transition-colors ${
              !mobileBottomTabs.some((t) => t.id === activeSection)
                ? 'text-[#6D28D9] font-bold'
                : 'text-slate-500 hover:text-slate-800 font-medium'
            }`}
            aria-label="Abrir todas as opções do menu"
          >
            {!mobileBottomTabs.some((t) => t.id === activeSection) && (
              <span className="absolute top-0 left-3 right-3 h-[2.5px] rounded-b-full bg-[#6D28D9]" />
            )}
            <div className="relative flex items-center justify-center">
              <Menu className="w-[19px] h-[19px]" />
              {unreadInternalCount > 0 && (
                <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-red-600 text-white text-[9px] font-bold flex items-center justify-center tabular-nums leading-none shadow-xs">
                  {unreadInternalCount > 99 ? '99+' : unreadInternalCount}
                </span>
              )}
            </div>
            <span className="text-[10px] leading-tight truncate max-w-full">
              Menu
            </span>
          </button>
        </div>
      </nav>

      {/* Pulsing Red Balloon Alert when someone calls this user in Internal Chat */}
      {unreadInternalCount > 0 && latestUnreadInternal && (
        <button
          type="button"
          onClick={handleOpenInternalChatFromAlert}
          role="alert"
          aria-live="assertive"
          className="fixed bottom-[74px] lg:bottom-6 right-3 sm:right-6 z-40 group max-w-[calc(100vw-24px)] text-left cursor-pointer"
          title="Clique para abrir e responder a nova mensagem interna"
        >
          <div className="relative bg-red-600 hover:bg-red-700 text-white rounded-2xl rounded-br-sm px-4 py-3 shadow-2xl border-2 border-red-300 ring-4 ring-red-500/45 animate-pulse flex items-center gap-3 transition-colors">
            <div className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center shrink-0">
              <MessageSquareText className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs sm:text-[13px] font-extrabold tracking-wide uppercase whitespace-nowrap">
                  NOVA MENSAGEM INTERNA
                </span>
                <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-white text-red-700 text-[11px] font-extrabold flex items-center justify-center tabular-nums shrink-0">
                  {unreadInternalCount}
                </span>
              </div>
              <div className="text-[11px] text-red-100 font-medium truncate max-w-[220px] sm:max-w-[260px] mt-0.5">
                {latestUnreadInternal.senderName} chamou você • Clique para responder
              </div>
            </div>
            {/* Speech-bubble tail */}
            <span
              aria-hidden="true"
              className="absolute -bottom-2 right-3 w-3.5 h-3.5 bg-red-600 border-r-2 border-b-2 border-red-300 rotate-45"
            />
          </div>
        </button>
      )}

      {/* Global Toast Feedback */}
      {toast && (
        <div
          role="status"
          className={`fixed ${
            unreadInternalCount > 0 ? 'bottom-[152px] lg:bottom-28' : 'bottom-[72px] lg:bottom-5'
          } left-3 right-3 sm:left-auto sm:right-5 z-50 sm:max-w-sm px-4 py-3 rounded-[12px] shadow-lg border text-sm font-medium flex items-center gap-2.5 ${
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

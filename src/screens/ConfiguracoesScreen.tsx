import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Building2,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Clock,
  Database,
  Download,
  FileText,
  HardDriveDownload,
  LayoutGrid,
  Mail,
  Monitor,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Sun,
  Tag,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import {
  applyNicheBlueprintToWorkspace,
  buildDefaultOrderConfigForNiche,
  getNicheBlueprint,
} from '../data/nicheBlueprints';
import { ThemeMode, useTheme } from '../context/ThemeContext';
import {
  ALL_MENU_SECTIONS,
  AutoClosePolicy,
  BusinessHoursConfig,
  CompanyNiche,
  DEFAULT_ADMIN_SECTIONS,
  DEFAULT_ATENDENTE_SECTIONS,
  DEFAULT_CLOSING_CLIENT_MESSAGE,
  DEFAULT_CLOSING_REASONS,
  DEFAULT_MASTER_SECTIONS,
  PROTECTED_MENU_SECTIONS,
  PixDeliveryMode,
  PixKeyType,
  SectionId,
  TeamUser,
  UserRole,
  WHATSAPP_ORDERS_DEFAULT_NICHES,
  cleanPixKeyValue,
  getMenuSectionLabel,
  isSectionAllowedForUser,
  isSectionEnabledForCompany,
  resolveCompanyAutoClosePolicy,
  resolvePixKeyType,
} from '../types/crm';
import {
  downloadFile,
  evaluateBusinessHours,
  interpolateTemplate,
  isServiceWorkerNotificationReady,
  readLocalNotificationPrefs,
} from '../utils/crmHelpers';
import { PWAInstallButton } from '../components/PWAInstallButton';

type ConfigTab =
  | 'empresa'
  | 'backup'
  | 'menu'
  | 'horarios'
  | 'motivos'
  | 'convites'
  | 'etiquetas'
  | 'followup'
  | 'rapidas'
  | 'notificacoes'
  | 'lgpd'
  | 'modelos';

interface ServerStorageDiagnostics {
  storageEngine: 'postgres' | 'disk';
  postgres: {
    hasEnvVar: boolean;
    sourceVar: string;
    connected: boolean;
    sslMode: string;
    lastError: string | null;
    lastWriteAt: number | null;
    configUpdatedAt: number | null;
    workspaceUpdatedAt: number | null;
  };
  disk: {
    exists: boolean;
    updatedAt: number | null;
  };
  serverTime: number;
}

export const ConfiguracoesScreen: React.FC = () => {
  const { themeMode, setThemeMode } = useTheme();
  const {
    activeCompany,
    activeUser,
    updateActiveCompany,
    browserNotifPermission,
    enableBackgroundAlerts,
    saveNotificationSettings,
    testAttentionAlert,
    testMinimizedAlertDelayed,
    logAudit,
    showToast,
    configInitialTab,
    clearConfigInitialTab,
    resetAllDataToClean,
    exportBackupJson,
    importBackupJson,
    syncActiveCompanyToCloud,
    saasSegments,
    refreshSaasSegments,
    refreshSaasCompanies,
  } = useCrm();

  const isMaster = activeUser.role === 'master';

  const [tab, setTab] = useState<ConfigTab>('empresa');
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [selectedUserFilter, setSelectedUserFilter] = useState<string>('ALL');

  // Backup & Storage Diagnostics state
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [serverDiag, setServerDiag] = useState<ServerStorageDiagnostics | null>(null);
  const [testResultMsg, setTestResultMsg] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [restoreFeedback, setRestoreFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Notification Settings Draft & Diagnostics state
  const resolveSavedNotifPrefs = () => {
    const local = readLocalNotificationPrefs(activeCompany.id);
    if (local) {
      return {
        notifySound: local.notifySound,
        notifyBrowser: local.notifyBrowser,
        notifyTransfer: local.notifyTransfer,
        notifyDailyEmail: local.notifyDailyEmail,
      };
    }
    return {
      notifySound: activeCompany.settings.notifySound !== false,
      notifyBrowser: activeCompany.settings.notifyBrowser !== false,
      notifyTransfer: activeCompany.settings.notifyTransfer !== false,
      notifyDailyEmail: Boolean(activeCompany.settings.notifyDailyEmail),
    };
  };

  const [notifDraft, setNotifDraft] = useState(resolveSavedNotifPrefs);
  const [savedNotifSnapshot, setSavedNotifSnapshot] = useState(resolveSavedNotifPrefs);
  const [notifSaving, setNotifSaving] = useState(false);
  const [notifSavedLabel, setNotifSavedLabel] = useState<string | null>(null);
  const [swNotifReady, setSwNotifReady] = useState<boolean>(false);
  const [minimizedTestCountdown, setMinimizedTestCountdown] = useState<number>(0);

  useEffect(() => {
    const resolved = resolveSavedNotifPrefs();
    setNotifDraft(resolved);
    setSavedNotifSnapshot(resolved);
  }, [
    activeCompany.id,
    activeCompany.settings.notifySound,
    activeCompany.settings.notifyBrowser,
    activeCompany.settings.notifyTransfer,
    activeCompany.settings.notifyDailyEmail,
  ]);

  useEffect(() => {
    if (tab !== 'notificacoes') return;
    let mounted = true;
    void isServiceWorkerNotificationReady().then((ready) => {
      if (mounted) setSwNotifReady(ready);
    });
    return () => {
      mounted = false;
    };
  }, [tab, browserNotifPermission]);

  const hasUnsavedNotifChanges =
    notifDraft.notifySound !== savedNotifSnapshot.notifySound ||
    notifDraft.notifyBrowser !== savedNotifSnapshot.notifyBrowser ||
    notifDraft.notifyTransfer !== savedNotifSnapshot.notifyTransfer ||
    notifDraft.notifyDailyEmail !== savedNotifSnapshot.notifyDailyEmail;

  const handleSaveNotificationSettings = async () => {
    setNotifSaving(true);
    try {
      await saveNotificationSettings(notifDraft);
      setSavedNotifSnapshot({ ...notifDraft });
      const now = new Date();
      setNotifSavedLabel(
        `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
      );
      logAudit(
        `Salvou configurações de notificações (Som: ${notifDraft.notifySound ? 'Sim' : 'Não'}, Minimizado: ${notifDraft.notifyBrowser ? 'Sim' : 'Não'})`,
        'Notificações'
      );
      const ready = await isServiceWorkerNotificationReady();
      setSwNotifReady(ready);
    } finally {
      setNotifSaving(false);
    }
  };

  const handleRunMinimizedCountdownTest = async () => {
    if (minimizedTestCountdown > 0) return;
    if (hasUnsavedNotifChanges) {
      await handleSaveNotificationSettings();
    }
    setMinimizedTestCountdown(5);
    void testMinimizedAlertDelayed();
    let remaining = 5;
    const timer = window.setInterval(() => {
      remaining -= 1;
      setMinimizedTestCountdown(Math.max(0, remaining));
      if (remaining <= 0) {
        window.clearInterval(timer);
      }
    }, 1000);
  };

  const fetchStorageDiagnostics = async () => {
    setDiagLoading(true);
    try {
      const res = await fetch(
        `/api/workspace/diagnostics?companyId=${encodeURIComponent(activeCompany.id || 'laema')}`,
        { cache: 'no-store' }
      );
      if (res.ok) {
        const data = (await res.json()) as ServerStorageDiagnostics;
        setServerDiag(data);
      }
    } catch {
      // Ignore error
    } finally {
      setDiagLoading(false);
    }
  };

  useEffect(() => {
    void fetchStorageDiagnostics();
  }, [tab]);

  const handleTestServerPersistence = async () => {
    setDiagLoading(true);
    setTestResultMsg(null);
    try {
      await syncActiveCompanyToCloud();
      const res = await fetch('/api/workspace/test-persistence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (res.ok) {
        const data = await res.json();
        setTestResultMsg({
          ok: Boolean(data.ok),
          message: String(data.message || ''),
        });
      }
      await fetchStorageDiagnostics();
    } catch {
      setTestResultMsg({
        ok: false,
        message: 'Não foi possível comunicar com o servidor para testar a gravação.',
      });
    } finally {
      setDiagLoading(false);
    }
  };

  const handleBackupFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRestoreFeedback(null);
    setIsRestoring(true);
    try {
      const text = await file.text();
      // Brief artificial delay so progress spinner is visible for large JSON files
      await new Promise((r) => setTimeout(r, 600));
      const result = await importBackupJson(text);
      setRestoreFeedback(result);
      await fetchStorageDiagnostics();
    } catch {
      setRestoreFeedback({
        ok: false,
        message: 'Erro ao ler o arquivo selecionado.',
      });
    } finally {
      setIsRestoring(false);
      e.target.value = '';
    }
  };

  useEffect(() => {
    if (configInitialTab) {
      if (configInitialTab === 'menu' && !isMaster) {
        showToast(
          'Apenas o usuário Master possui autoridade para configurar os módulos por usuário.',
          'warning'
        );
        setTab('empresa');
      } else {
        setTab(configInitialTab as ConfigTab);
      }
      clearConfigInitialTab();
    }
  }, [configInitialTab, clearConfigInitialTab, isMaster, showToast]);

  useEffect(() => {
    if (tab === 'menu' && !isMaster) {
      setTab('empresa');
    }
  }, [tab, isMaster]);

  // Empresa form
  const [compName, setCompName] = useState(activeCompany.name);
  const [compCnpj, setCompCnpj] = useState(activeCompany.cnpj);
  const [compLogoUrl, setCompLogoUrl] = useState(activeCompany.logoUrl || '');
  const [compNiche, setCompNiche] = useState<CompanyNiche>(activeCompany.niche);

  useEffect(() => {
    void refreshSaasSegments();
  }, []);

  useEffect(() => {
    setCompName(activeCompany.name);
    setCompCnpj(activeCompany.cnpj);
    setCompLogoUrl(activeCompany.logoUrl || '');
    setCompNiche(activeCompany.niche);
  }, [activeCompany.name, activeCompany.cnpj, activeCompany.logoUrl, activeCompany.niche]);

  // Horários de atendimento form
  const [hoursDraft, setHoursDraft] = useState<BusinessHoursConfig>(
    activeCompany.businessHours
  );
  const lastSyncedHoursRef = useRef<string>(JSON.stringify(activeCompany.businessHours));
  const [newHolidayDate, setNewHolidayDate] = useState('');
  const [newHolidayName, setNewHolidayName] = useState('');

  useEffect(() => {
    const incomingJson = JSON.stringify(activeCompany.businessHours);
    if (incomingJson !== lastSyncedHoursRef.current) {
      lastSyncedHoursRef.current = incomingJson;
      setHoursDraft(activeCompany.businessHours);
    }
  }, [activeCompany.businessHours]);

  // Invite form
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('usuario');
  const [inviteSector, setInviteSector] = useState(
    activeCompany.sectors[0]?.name || 'Comercial'
  );

  // Tag form
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState('#6D28D9');

  // Closing reason form
  const [newReasonLabel, setNewReasonLabel] = useState('');
  const [newReasonColor, setNewReasonColor] = useState('#16A34A');

  // Local drafts to prevent per-keystroke Firestore writes
  const [menuLabelsDraft, setMenuLabelsDraft] = useState<
    Partial<Record<SectionId, string>>
  >(activeCompany.customMenuLabels || {});
  const [templatesDraft, setTemplatesDraft] = useState(activeCompany.templates);
  const [followupStaleDaysDraft, setFollowupStaleDaysDraft] = useState(
    activeCompany.settings.followupStaleDays
  );
  const [followupAutoHoursDraft, setFollowupAutoHoursDraft] = useState(
    activeCompany.settings.followupAutoHours
  );

  useEffect(() => {
    setMenuLabelsDraft(activeCompany.customMenuLabels || {});
  }, [activeCompany.customMenuLabels]);

  useEffect(() => {
    setTemplatesDraft(activeCompany.templates);
  }, [activeCompany.templates]);

  useEffect(() => {
    setFollowupStaleDaysDraft(activeCompany.settings.followupStaleDays);
    setFollowupAutoHoursDraft(activeCompany.settings.followupAutoHours);
  }, [
    activeCompany.settings.followupStaleDays,
    activeCompany.settings.followupAutoHours,
  ]);

  // Quick reply form
  const [qrShortcut, setQrShortcut] = useState('/');
  const [qrTitle, setQrTitle] = useState('');
  const [qrContent, setQrContent] = useState('');
  const [qrIsPix, setQrIsPix] = useState(false);
  const [qrPixKeyType, setQrPixKeyType] = useState<PixKeyType>('AUTO');
  const [qrPixMerchantName, setQrPixMerchantName] = useState('');
  const [qrPixDeliveryMode, setQrPixDeliveryMode] =
    useState<PixDeliveryMode>('pix_button');

  // Edit + Confirmation state for automatic messages, quick replies, and templates
  const [editingOutOfHoursMsg, setEditingOutOfHoursMsg] = useState(false);
  const [editingClosingMsg, setEditingClosingMsg] = useState(false);
  const [closingMsgDraft, setClosingMsgDraft] = useState(
    activeCompany.settings.closingMessageTemplate ?? DEFAULT_CLOSING_CLIENT_MESSAGE
  );
  const [editingQuickReply, setEditingQuickReply] = useState<{
    id: string;
    shortcut: string;
    title: string;
    content: string;
    isPix: boolean;
    omitSenderName: boolean;
    pixKeyType: PixKeyType;
    pixMerchantName: string;
    pixDeliveryMode: PixDeliveryMode;
  } | null>(null);
  const [editingTemplate, setEditingTemplate] = useState<{
    id: string;
    name: string;
    content: string;
  } | null>(null);
  const [pendingAutoMsgConfirm, setPendingAutoMsgConfirm] = useState<{
    title: string;
    description: string;
    previewText: string;
    onConfirm: () => void;
  } | null>(null);

  useEffect(() => {
    setClosingMsgDraft(
      activeCompany.settings.closingMessageTemplate ?? DEFAULT_CLOSING_CLIENT_MESSAGE
    );
    setEditingClosingMsg(false);
    setEditingOutOfHoursMsg(false);
  }, [activeCompany.id, activeCompany.settings.closingMessageTemplate]);

  // LGPD target contact
  const [lgpdContactId, setLgpdContactId] = useState(
    activeCompany.contacts[0]?.id || ''
  );

  const allTabs: {
    id: ConfigTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    masterOnly?: boolean;
  }[] = [
    { id: 'empresa', label: 'Dados da empresa', icon: Building2 },
    { id: 'backup', label: 'Backup JSON e Banco', icon: HardDriveDownload },
    { id: 'menu', label: 'Menu e módulos', icon: LayoutGrid, masterOnly: true },
    { id: 'horarios', label: 'Horários de atendimento', icon: Clock },
    { id: 'motivos', label: 'Motivos de fechamento', icon: CheckCircle2 },
    { id: 'convites', label: 'Usuários e convites', icon: Mail },
    { id: 'etiquetas', label: 'Etiquetas', icon: Tag },
    { id: 'followup', label: 'Regras de follow-up', icon: CalendarClock },
    { id: 'rapidas', label: 'Respostas rápidas (/)', icon: Zap },
    { id: 'notificacoes', label: 'Notificações', icon: Bell },
    { id: 'lgpd', label: 'Privacidade e LGPD', icon: ShieldAlert },
    { id: 'modelos', label: 'Modelos de mensagens', icon: FileText },
  ];

  const tabs = allTabs.filter((t) => !t.masterOnly || isMaster);

  const getEffectiveUserSections = (u: TeamUser): SectionId[] => {
    if (u.role === 'master') return [...DEFAULT_MASTER_SECTIONS];
    if (Array.isArray(u.allowedSections)) return u.allowedSections;
    return u.role === 'administrativo'
      ? [...DEFAULT_ADMIN_SECTIONS]
      : [...DEFAULT_ATENDENTE_SECTIONS];
  };

  const handleToggleUserModule = (targetUser: TeamUser, sectionId: SectionId) => {
    if (!isMaster) {
      showToast('Apenas o usuário Master pode alterar permissões de módulos.', 'warning');
      return;
    }
    if (targetUser.role === 'master') {
      showToast('Usuários com perfil Master possuem acesso total a todos os módulos.', 'info');
      return;
    }
    const currentAllowed = getEffectiveUserSections(targetUser);
    const isCurrentlyAllowed = currentAllowed.includes(sectionId);
    const nextAllowed = isCurrentlyAllowed
      ? currentAllowed.filter((id) => id !== sectionId)
      : [...currentAllowed, sectionId];

    updateActiveCompany((comp) => ({
      ...comp,
      users: comp.users.map((u) =>
        u.id === targetUser.id ? { ...u, allowedSections: nextAllowed } : u
      ),
    }));

    const label = getMenuSectionLabel(sectionId, activeCompany.customMenuLabels);
    logAudit(
      `${isCurrentlyAllowed ? 'Desabilitou' : 'Habilitou'} módulo "${label}" para o usuário ${targetUser.name}`,
      targetUser.email
    );
    showToast(
      `Módulo "${label}" ${isCurrentlyAllowed ? 'desabilitado' : 'habilitado'} para ${targetUser.name}.`,
      'success'
    );
  };

  const handleSetAllModulesForUser = (targetUser: TeamUser, mode: 'all' | 'default') => {
    if (!isMaster || targetUser.role === 'master') return;
    const nextAllowed =
      mode === 'all'
        ? [...DEFAULT_MASTER_SECTIONS]
        : targetUser.role === 'administrativo'
        ? [...DEFAULT_ADMIN_SECTIONS]
        : [...DEFAULT_ATENDENTE_SECTIONS];

    updateActiveCompany((comp) => ({
      ...comp,
      users: comp.users.map((u) =>
        u.id === targetUser.id ? { ...u, allowedSections: nextAllowed } : u
      ),
    }));

    logAudit(
      mode === 'all'
        ? `Liberou todos os módulos para ${targetUser.name}`
        : `Restaurou módulos padrão do perfil para ${targetUser.name}`,
      targetUser.email
    );
    showToast(
      mode === 'all'
        ? `Todos os módulos foram habilitados para ${targetUser.name}.`
        : `Módulos restaurados para o padrão do perfil de ${targetUser.name}.`,
      'success'
    );
  };

  const handleToggleMenuModule = (sectionId: SectionId) => {
    if (!isMaster) return;
    if (PROTECTED_MENU_SECTIONS.includes(sectionId)) return;
    const currentlyEnabled = isSectionEnabledForCompany(activeCompany, sectionId);
    updateActiveCompany((comp) => {
      const currentDisabled = Array.isArray(comp.disabledSections)
        ? comp.disabledSections
        : [];
      const nextDisabled = currentlyEnabled
        ? Array.from(new Set([...currentDisabled, sectionId]))
        : currentDisabled.filter((id) => id !== sectionId);
      return {
        ...comp,
        disabledSections: nextDisabled,
      };
    });
    const label = getMenuSectionLabel(sectionId, activeCompany.customMenuLabels);
    logAudit(
      `${currentlyEnabled ? 'Desabilitou' : 'Habilitou'} módulo no menu: ${label}`,
      activeCompany.name
    );
    showToast(
      `Módulo "${label}" ${currentlyEnabled ? 'desabilitado' : 'habilitado'} no menu.`,
      'success'
    );
  };

  const handleChangeMenuLabel = (sectionId: SectionId, value: string) => {
    setMenuLabelsDraft((prev) => ({
      ...prev,
      [sectionId]: value,
    }));
  };

  const handleSaveMenuLabels = () => {
    if (!isMaster) return;
    updateActiveCompany((comp) => ({
      ...comp,
      customMenuLabels: { ...menuLabelsDraft },
    }));
    showToast(
      'Personalização do menu salva e sincronizada com todos os computadores!',
      'success'
    );
  };

  const handleResetMenuLabel = (sectionId: SectionId) => {
    if (!isMaster) return;
    setMenuLabelsDraft((prev) => {
      const next = { ...prev };
      delete next[sectionId];
      return next;
    });
    updateActiveCompany((comp) => {
      const next = { ...(comp.customMenuLabels || {}) };
      delete next[sectionId];
      return {
        ...comp,
        customMenuLabels: next,
      };
    });
    showToast('Nome padrão restaurado no menu.', 'info');
  };

  const liveHoursStatus = evaluateBusinessHours(hoursDraft);

  const handleSaveBusinessHours = () => {
    lastSyncedHoursRef.current = JSON.stringify(hoursDraft);
    updateActiveCompany((comp) => ({
      ...comp,
      businessHours: hoursDraft,
    }));
    logAudit('Atualizou horários de atendimento e mensagem fora de expediente', activeCompany.name);
    showToast('Horários de atendimento e mensagem fora de horário salvos na nuvem!', 'success');
  };

  const handleApplyStandardWeek = () => {
    setHoursDraft((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.dayIndex >= 1 && d.dayIndex <= 5
          ? {
              ...d,
              enabled: true,
              openTime: '08:00',
              closeTime: '18:00',
              hasBreak: true,
              breakStart: '12:00',
              breakEnd: '13:00',
            }
          : d
      ),
    }));
    showToast('Horário comercial (08:00 às 18:00) aplicado de segunda a sexta.', 'info');
  };

  const handleAddHoliday = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHolidayDate || !newHolidayName.trim()) return;
    setHoursDraft((prev) => ({
      ...prev,
      holidays: [
        ...prev.holidays,
        {
          id: `hol-${Date.now()}`,
          date: newHolidayDate,
          name: newHolidayName.trim(),
        },
      ],
    }));
    setNewHolidayDate('');
    setNewHolidayName('');
  };

  const insertOutHoursVar = (token: string) => {
    setHoursDraft((prev) => ({
      ...prev,
      outOfHoursMessage: `${prev.outOfHoursMessage}${
        prev.outOfHoursMessage.endsWith(' ') ? '' : ' '
      }${token}`,
    }));
  };

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = reader.result as string;
      const img = new Image();
      img.onload = () => {
        try {
          const maxSize = 256;
          let targetW = img.width || maxSize;
          let targetH = img.height || maxSize;
          if (targetW > maxSize || targetH > maxSize) {
            const ratio = Math.min(maxSize / targetW, maxSize / targetH);
            targetW = Math.max(1, Math.round(targetW * ratio));
            targetH = Math.max(1, Math.round(targetH * ratio));
          }
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            setCompLogoUrl(rawDataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, targetW, targetH);
          let compressed = canvas.toDataURL('image/png');
          if (compressed.length > 95000) {
            compressed = canvas.toDataURL('image/jpeg', 0.85);
          }
          setCompLogoUrl(compressed);
          showToast('Logo carregada! Clique em "Salvar dados da empresa" para aplicar.', 'info');
        } catch {
          setCompLogoUrl(rawDataUrl);
        }
      };
      img.onerror = () => {
        setCompLogoUrl(rawDataUrl);
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSaveCompany = (e: React.FormEvent) => {
    e.preventDefault();
    const nextName = compName.trim() || activeCompany.name;
    const nextCnpj = compCnpj.trim();
    const nextLogo = compLogoUrl.trim();
    const nicheChanged = compNiche !== activeCompany.niche;
    const matchedSeg = saasSegments.find((s) => s.id === compNiche);
    const bp = getNicheBlueprint(compNiche);

    updateActiveCompany((comp) => {
      const nextHasScheduling = nicheChanged
        ? bp
          ? bp.defaultFeatures.scheduling
          : matchedSeg && typeof matchedSeg.hasScheduling === 'boolean'
          ? matchedSeg.hasScheduling
          : comp.hasScheduling
        : comp.hasScheduling;

      const nextHasOrders = nicheChanged
        ? bp
          ? bp.defaultFeatures.whatsappOrders
          : matchedSeg && typeof matchedSeg.hasWhatsappOrders === 'boolean'
          ? matchedSeg.hasWhatsappOrders
          : WHATSAPP_ORDERS_DEFAULT_NICHES.has(compNiche)
        : Boolean(comp.enabledFeatures?.whatsappOrders);

      const baseDisabled = Array.isArray(comp.disabledSections)
        ? comp.disabledSections.filter((s) => s !== 'agendamentos' && s !== 'pedidos')
        : comp.id === 'laema'
        ? []
        : (['redes_sociais'] as SectionId[]);
      const nextDisabledSet = new Set<SectionId>(baseDisabled);
      if (!nextHasScheduling) nextDisabledSet.add('agendamentos');
      if (!nextHasOrders) nextDisabledSet.add('pedidos');
      const nextDisabled = Array.from(nextDisabledSet);

      return {
        ...comp,
        name: nextName,
        cnpj: nextCnpj,
        logoUrl: nextLogo,
        niche: compNiche,
        hasScheduling: nextHasScheduling,
        enabledFeatures: nicheChanged
          ? {
              ...(comp.enabledFeatures || {}),
              scheduling: Boolean(nextHasScheduling),
              whatsappSelfBooking: bp
                ? bp.defaultFeatures.whatsappSelfBooking
                : Boolean(nextHasScheduling),
              publicBookingLink: bp
                ? bp.defaultFeatures.publicBookingLink
                : Boolean(nextHasScheduling),
              whatsappOrders: nextHasOrders,
            }
          : comp.enabledFeatures,
        schedulingConfig: comp.schedulingConfig
          ? { ...comp.schedulingConfig, enabled: Boolean(nextHasScheduling) }
          : comp.schedulingConfig,
        orderConfig:
          nicheChanged && nextHasOrders && !comp.orderConfig
            ? buildDefaultOrderConfigForNiche(compNiche, true)
            : comp.orderConfig,
        disabledSections: nicheChanged ? nextDisabled : comp.disabledSections,
      };
    });
    void refreshSaasCompanies();
    logAudit('Atualizou dados cadastrais e logo da empresa', nextName);
    showToast('Dados da empresa e logomarca salvos com sucesso!', 'success');
  };

  const handleApplyNicheBlueprint = () => {
    const bp = getNicheBlueprint(compNiche);
    if (!bp) return;
    const nextName = compName.trim() || activeCompany.name;
    updateActiveCompany((comp) =>
      applyNicheBlueprintToWorkspace(comp, compNiche, {
        preserveExistingContactsAndConversations: true,
        companyNameOverride: nextName,
      })
    );
    void refreshSaasCompanies();
    logAudit(`Aplicou modelo pré-configurado do nicho ${bp.label}`, nextName);
    showToast(
      `Modelo "${bp.label}" aplicado! Etiquetas, respostas rápidas, horários, menu do bot e ${
        bp.category === 'pedidos' ? 'cardápio de pedidos' : 'serviços de agendamento'
      } foram configurados sem apagar seus contatos ou conversas.`,
      'success'
    );
  };

  const handleSendInvite = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    updateActiveCompany((comp) => ({
      ...comp,
      invites: [
        {
          id: `invt-${Date.now()}`,
          email: inviteEmail.trim(),
          role: inviteRole,
          sectorName: inviteSector,
          sentAt: new Date().toLocaleDateString('pt-BR'),
        },
        ...comp.invites,
      ],
    }));
    logAudit(`Enviou convite (${inviteRole})`, inviteEmail.trim());
    setInviteEmail('');
    showToast('Convite enviado por e-mail!', 'success');
  };

  const canManageTags = activeUser.role !== 'usuario';

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageTags) {
      showToast('Apenas administradores ou master podem criar etiquetas.', 'warning');
      return;
    }
    if (!newTagName.trim()) return;
    updateActiveCompany((comp) => ({
      ...comp,
      tags: [
        ...comp.tags,
        { id: `tag-${Date.now()}`, name: newTagName.trim(), color: newTagColor },
      ],
    }));
    setNewTagName('');
    showToast('Etiqueta criada.', 'success');
  };

  const handleRemoveTag = (id: string) => {
    if (!canManageTags) {
      showToast('Apenas administradores ou master podem remover etiquetas.', 'warning');
      return;
    }
    updateActiveCompany((comp) => ({
      ...comp,
      tags: comp.tags.filter((t) => t.id !== id),
    }));
  };

  const currentClosingReasons =
    Array.isArray(activeCompany.closingReasons) &&
    activeCompany.closingReasons.length > 0
      ? activeCompany.closingReasons
      : DEFAULT_CLOSING_REASONS;

  const handleAddClosingReason = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newReasonLabel.trim();
    if (!label) return;
    updateActiveCompany((comp) => {
      const existing =
        Array.isArray(comp.closingReasons) && comp.closingReasons.length > 0
          ? comp.closingReasons
          : DEFAULT_CLOSING_REASONS;
      return {
        ...comp,
        closingReasons: [
          ...existing,
          { id: `cr-${Date.now()}`, label, color: newReasonColor },
        ],
      };
    });
    logAudit(`Adicionou motivo de fechamento: ${label}`, activeCompany.name);
    setNewReasonLabel('');
    showToast(`Motivo "${label}" salvo na nuvem!`, 'success');
  };

  const handleRemoveClosingReason = (id: string) => {
    if (currentClosingReasons.length <= 1) {
      showToast('Mantenha pelo menos 1 motivo de fechamento cadastrado.', 'warning');
      return;
    }
    updateActiveCompany((comp) => {
      const existing =
        Array.isArray(comp.closingReasons) && comp.closingReasons.length > 0
          ? comp.closingReasons
          : DEFAULT_CLOSING_REASONS;
      return {
        ...comp,
        closingReasons: existing.filter((r) => r.id !== id),
      };
    });
    showToast('Motivo de fechamento removido.', 'info');
  };

  const handleChangeClosingReasonStage = (id: string, targetStageId: string) => {
    if (!isMaster) {
      showToast('Apenas o usuário Master pode alterar o destino no Kanban.', 'warning');
      return;
    }
    updateActiveCompany((comp) => {
      const existing =
        Array.isArray(comp.closingReasons) && comp.closingReasons.length > 0
          ? comp.closingReasons
          : DEFAULT_CLOSING_REASONS;
      return {
        ...comp,
        closingReasons: existing.map((r) =>
          r.id === id
            ? { ...r, targetStageId: targetStageId || undefined }
            : r
        ),
      };
    });
    showToast('Etapa de destino do motivo atualizada!', 'success');
  };

  const handleAddQuickReply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!qrShortcut.trim() || !qrContent.trim()) return;
    const normalized = qrShortcut.startsWith('/')
      ? qrShortcut.trim()
      : `/${qrShortcut.trim()}`;
    const finalContent = qrIsPix
      ? cleanPixKeyValue(qrContent)
      : qrContent.trim();
    if (!finalContent) {
      showToast('Informe a chave Pix ou o conteúdo da resposta rápida.', 'warning');
      return;
    }
    updateActiveCompany((comp) => ({
      ...comp,
      quickReplies: [
        ...comp.quickReplies,
        {
          id: `qr-${Date.now()}`,
          shortcut: normalized,
          title: qrTitle.trim() || (qrIsPix ? 'Chave Pix' : normalized),
          content: finalContent,
          omitSenderName: true,
          isPix: qrIsPix || undefined,
          pixKeyType: qrIsPix ? qrPixKeyType : undefined,
          pixMerchantName:
            qrIsPix && qrPixMerchantName.trim()
              ? qrPixMerchantName.trim()
              : undefined,
          pixDeliveryMode: qrIsPix ? qrPixDeliveryMode : undefined,
        },
      ],
    }));
    setQrShortcut('/');
    setQrTitle('');
    setQrContent('');
    setQrIsPix(false);
    setQrPixKeyType('AUTO');
    setQrPixMerchantName('');
    setQrPixDeliveryMode('pix_button');
    showToast(`Resposta rápida ${normalized} adicionada.`, 'success');
  };

  const handleExportLgpdContact = () => {
    const contact = activeCompany.contacts.find((c) => c.id === lgpdContactId);
    if (!contact) return;
    const convs = activeCompany.conversations.filter(
      (c) => c.contactId === contact.id
    );
    const payload = JSON.stringify(
      {
        empresa: activeCompany.name,
        exportadoEm: new Date().toISOString(),
        titular: contact,
        conversas: convs,
      },
      null,
      2
    );
    downloadFile(
      payload,
      `lgpd_dados_${contact.name.toLowerCase().replace(/\s+/g, '_')}.json`,
      'application/json;charset=utf-8'
    );
    logAudit('Exportou pacote de dados pessoais (LGPD)', contact.name);
    showToast(`Dados de ${contact.name} exportados e registrados no histórico.`, 'success');
  };

  const handleDeleteLgpdContact = () => {
    const contact = activeCompany.contacts.find((c) => c.id === lgpdContactId);
    if (!contact) return;
    updateActiveCompany((comp) => ({
      ...comp,
      contacts: comp.contacts.filter((c) => c.id !== contact.id),
      conversations: comp.conversations.filter((c) => c.contactId !== contact.id),
      followups: comp.followups.filter((f) => f.contactId !== contact.id),
    }));
    logAudit('Excluiu definitivamente dados do titular (LGPD)', contact.name);
    setLgpdContactId(
      activeCompany.contacts.find((c) => c.id !== contact.id)?.id || ''
    );
    showToast(
      `Dados de ${contact.name} removidos e registrados na auditoria LGPD.`,
      'warning'
    );
  };

  return (
    <div className="p-4 lg:p-6 max-w-[1440px] mx-auto space-y-6">
      <input
        ref={backupInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleBackupFileSelected}
        className="hidden"
      />

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            Configurações da empresa
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Personalize identidade, etiquetas, respostas rápidas, notificações, modelos, backup JSON e banco de dados.
          </p>
        </div>

        {/* Quick Backup & Restore Toolbar always visible at top of Configurações */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => exportBackupJson(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 text-[#6D28D9] text-xs font-bold transition-colors cursor-pointer"
            title="Salva todas as configurações, mensagens automáticas, horários, usuários e módulos em um arquivo .json"
          >
            <Download className="w-3.5 h-3.5" />
            Salvar Backup Configurações (.json)
          </button>
          <button
            type="button"
            onClick={() => exportBackupJson(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition-colors cursor-pointer"
            title="Salva configurações + contatos, conversas e follow-ups em um arquivo .json"
          >
            <HardDriveDownload className="w-3.5 h-3.5" />
            Backup Completo (.json)
          </button>
          <button
            type="button"
            onClick={() => backupInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold transition-colors cursor-pointer shadow-2xs"
            title="Restaura todas as configurações a partir de um arquivo .json salvo antes do deploy"
          >
            <Upload className="w-3.5 h-3.5" />
            Restaurar Backup (.json)
          </button>
        </div>
      </div>

      {/* Live Database Persistence Status Banner */}
      {serverDiag && (
        <div
          className={`p-4 rounded-[12px] border flex flex-col md:flex-row md:items-center justify-between gap-3 ${
            serverDiag.postgres.connected
              ? 'bg-emerald-50/90 border-emerald-200 text-emerald-950'
              : 'bg-amber-50/90 border-amber-300 text-amber-950'
          }`}
        >
          <div className="flex items-start gap-3">
            {serverDiag.postgres.connected ? (
              <Database className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            )}
            <div className="text-xs space-y-1">
              <div className="font-bold text-sm">
                {serverDiag.postgres.connected
                  ? 'Banco PostgreSQL (Railway) Conectado e Ativo — Configurações 100% salvas contra novos deploys'
                  : 'Atenção: Servidor usando disco temporário do container (DATABASE_URL ainda não vinculada ao serviço Node.js)'}
              </div>
              {serverDiag.postgres.connected ? (
                <p className="text-emerald-800">
                  Suas configurações estão sendo gravadas diretamente na tabela{' '}
                  <code className="font-mono font-semibold">laema_crm_storage</code> do PostgreSQL via{' '}
                  <code className="font-mono font-semibold">{serverDiag.postgres.sourceVar}</code>.
                </p>
              ) : (
                <p className="text-amber-900 leading-relaxed">
                  {serverDiag.postgres.hasEnvVar ? (
                    <>
                      A variável <code className="font-mono font-semibold">{serverDiag.postgres.sourceVar}</code> foi detectada, mas houve erro ao conectar:{' '}
                      <strong>{serverDiag.postgres.lastError}</strong>.
                    </>
                  ) : (
                    <>
                      <strong>Por que zerava no deploy:</strong> Na Railway, o banco PostgreSQL existe no projeto, mas a variável{' '}
                      <code className="font-mono font-bold bg-amber-100 px-1 py-0.5 rounded">DATABASE_URL</code> precisa ser adicionada na aba{' '}
                      <strong>Variables</strong> do serviço do sistema (Node.js) com o valor{' '}
                      <code className="font-mono font-bold bg-amber-100 px-1 py-0.5 rounded">{'${{Postgres.DATABASE_URL}}'}</code>. Enquanto não vincular, use os botões{' '}
                      <strong>Salvar Backup (.json)</strong> e <strong>Restaurar Backup (.json)</strong> acima!
                    </>
                  )}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTab('backup')}
              className="px-3 py-1.5 rounded-lg border border-current/25 bg-white/80 hover:bg-white text-xs font-bold transition-colors cursor-pointer"
            >
              Ver diagnóstico detalhado
            </button>
          </div>
        </div>
      )}

      {isRestoring && (
        <div className="p-4 rounded-xl border border-purple-200 bg-purple-50 text-purple-950 flex items-center gap-3 text-xs font-semibold shadow-sm">
          <RefreshCw className="w-5 h-5 text-[#6D28D9] animate-spin shrink-0" />
          <div>
            <div className="font-bold text-sm">Restaurando backup e sincronizando...</div>
            <div className="text-purple-800 font-normal mt-0.5">
              Aplicando dados da empresa, usuários, mensagens automáticas e horários no banco e na nuvem. Aguarde um instante.
            </div>
          </div>
        </div>
      )}

      {restoreFeedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${
            restoreFeedback.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span>{restoreFeedback.message}</span>
          <button
            type="button"
            onClick={() => setRestoreFeedback(null)}
            className="text-xs underline opacity-75 hover:opacity-100"
          >
            Fechar
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Sub-navigation */}
        <aside className="lg:col-span-3 bg-white border border-slate-200/80 rounded-[12px] p-2 space-y-0.5">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors text-left ${
                  active
                    ? 'bg-purple-50 text-[#6D28D9] font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </aside>

        {/* Active Settings Content */}
        <div className="lg:col-span-9 bg-white border border-slate-200/80 rounded-[12px] p-6">
          {/* 0. Backup JSON e Diagnóstico do Banco de Dados */}
          {tab === 'backup' && (
            <div className="space-y-6">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  Backup em arquivo JSON e Diagnóstico de Gravação (Railway / PostgreSQL)
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Exporte todas as configurações para um arquivo <code className="font-mono">.json</code> no seu computador e restaure com 1 clique após qualquer deploy, ou verifique a conexão direta com o PostgreSQL da Railway.
                </p>
              </div>

              {/* Card 1: Backup & Restore JSON */}
              <div className="p-5 rounded-[12px] bg-[#F4F6F8] border border-slate-200/90 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="font-display font-bold text-sm text-slate-900">
                      1. Backup e Restauração em Arquivo (.json)
                    </h4>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Salve o arquivo no seu computador antes de fazer deploy e clique em &ldquo;Restaurar Backup&rdquo; caso precise recuperar tudo instantaneamente.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="p-4 rounded-xl bg-white border border-slate-200 flex flex-col justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        Backup das Configurações
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">
                        Salva CNPJ, logomarca, mensagens de boas-vindas e fora de horário, horários, setores, usuários, senhas, módulos por usuário, abas do funil e motivos de fechamento.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => exportBackupJson(false)}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-purple-50 hover:bg-purple-100 text-[#6D28D9] border border-purple-200 text-xs font-bold transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Baixar Configurações (.json)
                    </button>
                  </div>

                  <div className="p-4 rounded-xl bg-white border border-slate-200 flex flex-col justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        Backup Completo do Sistema
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">
                        Inclui todas as configurações acima + todos os contatos, histórico de conversas, cards do funil, follow-ups e cobranças.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => exportBackupJson(true)}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-colors cursor-pointer"
                    >
                      <HardDriveDownload className="w-3.5 h-3.5" />
                      Baixar Backup Completo (.json)
                    </button>
                  </div>

                  <div className="p-4 rounded-xl bg-purple-50/60 border border-purple-200 flex flex-col justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-[#6D28D9]">
                        Restaurar Arquivo de Backup
                      </div>
                      <p className="text-[11px] text-slate-600 mt-1">
                        Selecione o arquivo <code className="font-mono">.json</code> salvo no seu computador. O sistema restaura tudo na hora e sincroniza com todos os computadores.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => backupInputRef.current?.click()}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold transition-colors cursor-pointer shadow-2xs"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Escolher arquivo .json e Restaurar
                    </button>
                  </div>
                </div>
              </div>

              {/* Card 2: Real-Time Database Diagnostics */}
              <div className="p-5 rounded-[12px] border border-slate-200 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h4 className="font-display font-bold text-sm text-slate-900">
                      2. Verificação técnica: Onde o servidor está gravando os dados agora?
                    </h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Diagnóstico em tempo real da conexão entre o servidor Node.js e o banco PostgreSQL na Railway.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={diagLoading}
                      onClick={() => void fetchStorageDiagnostics()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${diagLoading ? 'animate-spin' : ''}`} />
                      Atualizar status
                    </button>
                    <button
                      type="button"
                      disabled={diagLoading}
                      onClick={() => void handleTestServerPersistence()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold cursor-pointer"
                    >
                      <Database className="w-3.5 h-3.5" />
                      Testar gravação no banco agora
                    </button>
                  </div>
                </div>

                {testResultMsg && (
                  <div
                    className={`p-3.5 rounded-xl border text-xs font-semibold ${
                      testResultMsg.ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-amber-50 border-amber-300 text-amber-950'
                    }`}
                  >
                    {testResultMsg.message}
                  </div>
                )}

                {serverDiag ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                    <div className="p-3.5 rounded-xl bg-[#F4F6F8] border border-slate-200/80">
                      <div className="text-[11px] text-slate-500">Motor de gravação ativo</div>
                      <div className="font-bold text-slate-900 mt-1">
                        {serverDiag.storageEngine === 'postgres'
                          ? 'PostgreSQL (Permanente)'
                          : 'Disco do Container (Temporário)'}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl bg-[#F4F6F8] border border-slate-200/80">
                      <div className="text-[11px] text-slate-500">Variável DATABASE_URL</div>
                      <div
                        className={`font-bold mt-1 ${
                          serverDiag.postgres.hasEnvVar ? 'text-emerald-700' : 'text-rose-600'
                        }`}
                      >
                        {serverDiag.postgres.hasEnvVar
                          ? `Detectada (${serverDiag.postgres.sourceVar})`
                          : 'Não encontrada no serviço Node.js'}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl bg-[#F4F6F8] border border-slate-200/80">
                      <div className="text-[11px] text-slate-500">Status do PostgreSQL</div>
                      <div
                        className={`font-bold mt-1 ${
                          serverDiag.postgres.connected ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {serverDiag.postgres.connected
                          ? `Conectado (SSL: ${serverDiag.postgres.sslMode})`
                          : 'Desconectado'}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl bg-[#F4F6F8] border border-slate-200/80">
                      <div className="text-[11px] text-slate-500">Última gravação confirmada</div>
                      <div className="font-bold text-slate-900 mt-1 tabular-nums">
                        {serverDiag.postgres.configUpdatedAt
                          ? new Date(serverDiag.postgres.configUpdatedAt).toLocaleString('pt-BR')
                          : serverDiag.disk.updatedAt
                          ? `${new Date(serverDiag.disk.updatedAt).toLocaleString('pt-BR')} (disco)`
                          : 'Ainda não gravado'}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-slate-400">Carregando diagnóstico...</div>
                )}

                {serverDiag && !serverDiag.postgres.connected && (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-2">
                    <div className="font-bold">
                      Como conectar definitivamente o PostgreSQL na Railway em 30 segundos:
                    </div>
                    <ol className="list-decimal list-inside space-y-1 text-amber-900">
                      <li>
                        Abra o seu painel da <strong>Railway</strong> e clique no card do seu aplicativo (serviço Web / Node.js, não no card do Postgres).
                      </li>
                      <li>
                        Clique na aba <strong>Variables</strong> → clique em <strong>+ New Variable</strong> (ou <strong>Add Reference</strong>).
                      </li>
                      <li>
                        No nome coloque <code className="font-mono font-bold bg-amber-100 px-1.5 py-0.5 rounded">DATABASE_URL</code> e no valor selecione a referência{' '}
                        <code className="font-mono font-bold bg-amber-100 px-1.5 py-0.5 rounded">{'${{Postgres.DATABASE_URL}}'}</code>.
                      </li>
                      <li>
                        Assim que a Railway reiniciar o serviço, o aviso acima ficará <strong>Verde (PostgreSQL Conectado)</strong> e nenhum deploy futuro apagará suas configurações!
                      </li>
                    </ol>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 1. Dados da empresa */}
          {tab === 'empresa' && (
            <div className="space-y-6 max-w-2xl">
              {/* Aparência do sistema (Tema Claro / Escuro / Automático) */}
              <div className="p-4 sm:p-5 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-3.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                  <div>
                    <h3 className="font-display font-bold text-base text-slate-900">
                      Aparência do sistema
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Escolha entre Claro, Escuro, Azul Escuro, Cinza Médio, Bronze ou Automático. Sua preferência fica salva neste navegador.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {(
                    [
                      {
                        id: 'light' as ThemeMode,
                        label: 'Tema Claro',
                        desc: 'Fundo branco clássico',
                        icon: Sun,
                        bg: '#F4F6F8',
                        card: '#FFFFFF',
                        border: '#E2E8F0',
                        accent: '#22C55E',
                        bar1: '#CBD5E1',
                        bar2: '#E2E8F0',
                      },
                      {
                        id: 'dark' as ThemeMode,
                        label: 'Tema Escuro',
                        desc: 'Confortável à noite',
                        icon: Moon,
                        bg: '#0B1120',
                        card: '#111827',
                        border: '#243044',
                        accent: '#22C55E',
                        bar1: '#94A3B8',
                        bar2: '#475569',
                      },
                      {
                        id: 'navy' as ThemeMode,
                        label: 'Azul Escuro',
                        desc: 'Azul marinho corporativo',
                        icon: Moon,
                        bg: '#07152B',
                        card: '#0E213D',
                        border: '#22416E',
                        accent: '#38BDF8',
                        bar1: '#93C5FD',
                        bar2: '#3B82F6',
                      },
                      {
                        id: 'gray' as ThemeMode,
                        label: 'Cinza Médio',
                        desc: 'Grafite neutro confortável',
                        icon: Monitor,
                        bg: '#3A414B',
                        card: '#464E59',
                        border: '#646E7D',
                        accent: '#22C55E',
                        bar1: '#E2E8F0',
                        bar2: '#94A3B8',
                      },
                      {
                        id: 'bronze' as ThemeMode,
                        label: 'Bronze',
                        desc: 'Tons quentes cobre e espresso',
                        icon: Sun,
                        bg: '#1C130C',
                        card: '#2A1D13',
                        border: '#563C29',
                        accent: '#D99B52',
                        bar1: '#E8B16D',
                        bar2: '#8B6342',
                      },
                      {
                        id: 'system' as ThemeMode,
                        label: 'Automático',
                        desc: 'Segue o dispositivo',
                        icon: Monitor,
                        bg: '#0B1120',
                        card: '#111827',
                        border: '#334155',
                        accent: '#22C55E',
                        bar1: '#94A3B8',
                        bar2: '#475569',
                      },
                    ] as const
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const active = themeMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setThemeMode(opt.id);
                          showToast(`Tema "${opt.label}" ativado.`);
                        }}
                        className={`group text-left p-3 rounded-xl border transition-all cursor-pointer ${
                          active
                            ? 'border-[#6D28D9] ring-2 ring-[#6D28D9]/20 bg-white shadow-xs'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        {/* Mini visual preview */}
                        {opt.id === 'light' ? (
                          <div className="theme-preview-light h-14 rounded-lg border border-slate-200 bg-[#F4F6F8] p-2 mb-2.5 flex gap-1.5 overflow-hidden">
                            <div className="w-5 rounded bg-white border border-slate-200 flex flex-col gap-1 p-1">
                              <span className="h-1.5 rounded bg-[#22C55E]" />
                              <span className="h-1 rounded bg-slate-200" />
                              <span className="h-1 rounded bg-slate-200" />
                            </div>
                            <div className="flex-1 flex flex-col gap-1.5">
                              <div className="h-2 rounded-full bg-[#22C55E]" />
                              <div className="flex-1 rounded bg-white border border-slate-200 p-1.5 space-y-1">
                                <div className="h-1.5 w-2/3 rounded bg-slate-300" />
                                <div className="h-1 w-1/2 rounded bg-slate-200" />
                              </div>
                            </div>
                          </div>
                        ) : opt.id === 'system' ? (
                          <div className="h-14 rounded-lg border border-slate-300 overflow-hidden mb-2.5 flex">
                            <div className="theme-preview-light w-1/2 bg-[#F4F6F8] p-2 flex flex-col gap-1.5">
                              <div className="h-1.5 rounded-full bg-[#22C55E]" />
                              <div className="flex-1 rounded bg-white border border-slate-200 p-1 space-y-1">
                                <div className="h-1 w-4/5 rounded bg-slate-300" />
                                <div className="h-1 w-3/5 rounded bg-slate-200" />
                              </div>
                            </div>
                            <div
                              className="w-1/2 p-2 flex flex-col gap-1.5"
                              style={{ backgroundColor: '#0B1120' }}
                            >
                              <div className="h-1.5 rounded-full" style={{ backgroundColor: '#22C55E' }} />
                              <div
                                className="flex-1 rounded border p-1 space-y-1"
                                style={{ backgroundColor: '#111827', borderColor: '#243044' }}
                              >
                                <div className="h-1 w-4/5 rounded" style={{ backgroundColor: '#94A3B8' }} />
                                <div className="h-1 w-3/5 rounded" style={{ backgroundColor: '#475569' }} />
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div
                            className="h-14 rounded-lg border p-2 mb-2.5 flex gap-1.5 overflow-hidden"
                            style={{ backgroundColor: opt.bg, borderColor: opt.border }}
                          >
                            <div
                              className="w-5 rounded border flex flex-col gap-1 p-1"
                              style={{ backgroundColor: opt.card, borderColor: opt.border }}
                            >
                              <span className="h-1.5 rounded" style={{ backgroundColor: opt.accent }} />
                              <span className="h-1 rounded" style={{ backgroundColor: opt.bar2 }} />
                              <span className="h-1 rounded" style={{ backgroundColor: opt.bar2 }} />
                            </div>
                            <div className="flex-1 flex flex-col gap-1.5">
                              <div className="h-2 rounded-full" style={{ backgroundColor: opt.accent }} />
                              <div
                                className="flex-1 rounded border p-1.5 space-y-1"
                                style={{ backgroundColor: opt.card, borderColor: opt.border }}
                              >
                                <div className="h-1.5 w-2/3 rounded" style={{ backgroundColor: opt.bar1 }} />
                                <div className="h-1 w-1/2 rounded" style={{ backgroundColor: opt.bar2 }} />
                              </div>
                            </div>
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Icon
                              className={`w-4 h-4 shrink-0 ${
                                active
                                  ? 'text-[#6D28D9]'
                                  : opt.id === 'light'
                                  ? 'text-amber-500'
                                  : opt.id === 'navy'
                                  ? 'text-sky-500'
                                  : opt.id === 'bronze'
                                  ? 'text-amber-600'
                                  : opt.id === 'dark'
                                  ? 'text-indigo-500'
                                  : 'text-slate-500'
                              }`}
                            />
                            <span className="text-xs font-bold text-slate-900 truncate">
                              {opt.label}
                            </span>
                          </div>
                          {active && (
                            <CheckCircle2 className="w-4 h-4 text-[#6D28D9] shrink-0" />
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {opt.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <form onSubmit={handleSaveCompany} className="space-y-4 max-w-xl">
              <h3 className="font-display font-bold text-base text-slate-900">
                Dados cadastrais e nicho de atuação
              </h3>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nome da empresa
                </label>
                <input
                  type="text"
                  value={compName}
                  onChange={(e) => setCompName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  CNPJ
                </label>
                <input
                  type="text"
                  value={compCnpj}
                  onChange={(e) => setCompCnpj(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Logo da empresa (Imagem ou URL)
                </label>
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-[10px] border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                    {compLogoUrl ? (
                      <img src={compLogoUrl} alt="Logo" className="w-full h-full object-cover" />
                    ) : (
                      <span className="font-display font-bold text-slate-400 text-lg">
                        {compName ? compName.charAt(0).toUpperCase() : 'L'}
                      </span>
                    )}
                  </div>
                  <div className="flex-1 space-y-1.5">
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleLogoFileChange}
                      className="block w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-purple-50 file:text-[#6D28D9] hover:file:bg-purple-100 cursor-pointer"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={compLogoUrl}
                        onChange={(e) => setCompLogoUrl(e.target.value)}
                        placeholder="Ou cole a URL da imagem aqui"
                        className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                      />
                      {compLogoUrl && (
                        <button
                          type="button"
                          onClick={() => setCompLogoUrl('')}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-rose-600 hover:bg-rose-50 shrink-0"
                        >
                          Remover
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nicho da empresa (adapta campos dos contatos)
                </label>
                <select
                  value={compNiche}
                  onChange={(e) => setCompNiche(e.target.value as CompanyNiche)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {saasSegments.map((seg) => (
                    <option key={seg.id} value={seg.id}>
                      {seg.label}
                      {seg.hasScheduling ? ' • (Agendamento)' : ''}
                      {seg.hasWhatsappOrders ? ' • (Pedidos WhatsApp)' : ''}
                    </option>
                  ))}
                  {!saasSegments.some((s) => s.id === compNiche) && compNiche && (
                    <option value={compNiche}>{compNiche}</option>
                  )}
                </select>
                {(() => {
                  const bp = getNicheBlueprint(compNiche);
                  if (!bp) return null;
                  return (
                    <div className="mt-3 rounded-xl border border-violet-200 bg-violet-50/50 p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-bold text-violet-950">
                          {bp.category === 'pedidos' ? (
                            <ShoppingBag className="w-4 h-4 text-amber-600" />
                          ) : (
                            <Calendar className="w-4 h-4 text-sky-600" />
                          )}
                          Modelo pronto para {bp.label}
                        </div>
                        <button
                          type="button"
                          onClick={handleApplyNicheBlueprint}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          Aplicar modelo do nicho
                        </button>
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">{bp.summary}</p>
                      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {bp.highlights.map((hl, idx) => (
                          <li
                            key={idx}
                            className="flex items-start gap-1.5 text-xs text-slate-700"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                            <span>{hl}</span>
                          </li>
                        ))}
                      </ul>
                      <p className="text-[11px] text-slate-500">
                        Seguro: aplicar o modelo configura etiquetas, respostas rápidas, horários, menu do bot e {bp.category === 'pedidos' ? 'cardápio de pedidos WhatsApp' : 'serviços e agenda online'} preservando seus contatos e conversas atuais.
                      </p>
                    </div>
                  );
                })()}
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium"
              >
                <Save className="w-4 h-4" />
                Salvar dados da empresa
              </button>

              {/* Maintenance / Clean Test Data Card */}
              <div className="pt-6 border-t border-slate-200 mt-6">
                <div className="p-4 rounded-xl border border-red-200 bg-red-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h4 className="text-sm font-bold text-red-900">
                      Zerar dados de teste
                    </h4>
                    <p className="text-xs text-red-700/80 mt-0.5">
                      Apaga todas as conversas, contatos, follow-ups e cobranças de demonstração para você iniciar seus testes com clientes reais.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setConfirmResetOpen(true)}
                    className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold shrink-0 transition-colors cursor-pointer shadow-2xs"
                  >
                    Zerar dados agora
                  </button>
                </div>
              </div>

              {confirmResetOpen && (
                <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
                  <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full p-6 space-y-4">
                    <h3 className="text-base font-bold text-slate-900">
                      Confirmar limpeza dos dados de teste
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Esta ação irá remover todas as conversas de exemplo, contatos fictícios, lembretes de follow-up e cobranças de teste. As configurações da empresa, setores e usuários serão preservados. Deseja continuar?
                    </p>
                    <div className="flex justify-end gap-2.5 pt-2">
                      <button
                        type="button"
                        onClick={() => setConfirmResetOpen(false)}
                        className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmResetOpen(false);
                          resetAllDataToClean();
                        }}
                        className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold shadow-2xs"
                      >
                        Sim, zerar dados
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </form>
            </div>
          )}

          {/* 1.5 Horários de atendimento e mensagem fora de horário */}
          {tab === 'horarios' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="font-display font-bold text-base text-slate-900">
                    Horários de atendimento e ausência
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Defina os dias e horários de expediente para disparar a mensagem automática fora do horário.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSaveBusinessHours}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  <Save className="w-4 h-4" />
                  Salvar horários e mensagem
                </button>
              </div>

              {/* Live Current Status */}
              <div
                className={`p-3.5 rounded-[10px] border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                  liveHoursStatus.isOpen
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50 border-amber-200 text-amber-950'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  {liveHoursStatus.isOpen ? (
                    <Sun className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <Moon className="w-4 h-4 text-amber-600 shrink-0" />
                  )}
                  <div>
                    <span className="font-bold">
                      {liveHoursStatus.isOpen
                        ? 'Agora: Dentro do horário de atendimento'
                        : 'Agora: Fora do horário de atendimento'}
                    </span>
                    <span className="ml-1.5 opacity-80">
                      · {liveHoursStatus.reason}
                    </span>
                  </div>
                </div>
                <span className="text-[11px] font-medium opacity-80 tabular-nums">
                  Fuso: Brasília (GMT-3)
                </span>
              </div>

              {/* Weekly Schedule */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-slate-800">
                    Grade semanal de expediente
                  </h4>
                  <button
                    type="button"
                    onClick={handleApplyStandardWeek}
                    className="text-xs font-semibold text-[#6D28D9] hover:underline"
                  >
                    Aplicar padrão comercial (Seg–Sex, 08h às 18h)
                  </button>
                </div>

                <div className="border border-slate-200 rounded-[10px] divide-y divide-slate-100">
                  {hoursDraft.days.map((day) => (
                    <div
                      key={day.dayIndex}
                      className={`p-3 flex flex-col xl:flex-row xl:items-center justify-between gap-3 ${
                        day.enabled ? 'bg-white' : 'bg-slate-50/80'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-[165px]">
                        <input
                          type="checkbox"
                          checked={day.enabled}
                          onChange={(e) =>
                            setHoursDraft((prev) => ({
                              ...prev,
                              days: prev.days.map((d) =>
                                d.dayIndex === day.dayIndex
                                  ? { ...d, enabled: e.target.checked }
                                  : d
                              ),
                            }))
                          }
                          className="w-4 h-4 accent-[#6D28D9]"
                        />
                        <span
                          className={`text-xs font-semibold ${
                            day.enabled ? 'text-slate-900' : 'text-slate-400'
                          }`}
                        >
                          {day.label}
                        </span>
                      </div>

                      {day.enabled ? (
                        <div className="flex flex-wrap items-center gap-2.5 text-xs">
                          <div className="flex items-center gap-1.5">
                            <span className="text-slate-500">Das</span>
                            <input
                              type="time"
                              value={day.openTime}
                              onChange={(e) =>
                                setHoursDraft((prev) => ({
                                  ...prev,
                                  days: prev.days.map((d) =>
                                    d.dayIndex === day.dayIndex
                                      ? { ...d, openTime: e.target.value }
                                      : d
                                  ),
                                }))
                              }
                              className="rounded-md border border-slate-300 px-2 py-1 text-xs tabular-nums"
                            />
                            <span className="text-slate-500">às</span>
                            <input
                              type="time"
                              value={day.closeTime}
                              onChange={(e) =>
                                setHoursDraft((prev) => ({
                                  ...prev,
                                  days: prev.days.map((d) =>
                                    d.dayIndex === day.dayIndex
                                      ? { ...d, closeTime: e.target.value }
                                      : d
                                  ),
                                }))
                              }
                              className="rounded-md border border-slate-300 px-2 py-1 text-xs tabular-nums"
                            />
                          </div>

                          <span className="text-slate-300 hidden sm:inline">|</span>

                          <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={day.hasBreak}
                              onChange={(e) =>
                                setHoursDraft((prev) => ({
                                  ...prev,
                                  days: prev.days.map((d) =>
                                    d.dayIndex === day.dayIndex
                                      ? { ...d, hasBreak: e.target.checked }
                                      : d
                                  ),
                                }))
                              }
                              className="accent-[#6D28D9]"
                            />
                            <span>Intervalo</span>
                          </label>

                          {day.hasBreak && (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="time"
                                value={day.breakStart}
                                onChange={(e) =>
                                  setHoursDraft((prev) => ({
                                    ...prev,
                                    days: prev.days.map((d) =>
                                      d.dayIndex === day.dayIndex
                                        ? { ...d, breakStart: e.target.value }
                                        : d
                                    ),
                                  }))
                                }
                                className="rounded-md border border-slate-300 px-2 py-1 text-xs tabular-nums"
                              />
                              <span className="text-slate-400">–</span>
                              <input
                                type="time"
                                value={day.breakEnd}
                                onChange={(e) =>
                                  setHoursDraft((prev) => ({
                                    ...prev,
                                    days: prev.days.map((d) =>
                                      d.dayIndex === day.dayIndex
                                        ? { ...d, breakEnd: e.target.value }
                                        : d
                                    ),
                                  }))
                                }
                                className="rounded-md border border-slate-300 px-2 py-1 text-xs tabular-nums"
                              />
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">
                          Fechado (mensagem fora do horário ativa o dia todo)
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Out-of-hours Message Configuration */}
              <div className="p-4 rounded-[12px] bg-[#F4F6F8] border border-slate-200/80 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h4 className="font-display font-bold text-sm text-slate-900">
                      Mensagem automática fora do horário
                    </h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Enviada automaticamente quando um cliente chamar fora do expediente, no intervalo ou em feriados.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={hoursDraft.outOfHoursEnabled}
                    onClick={() =>
                      setHoursDraft((p) => ({
                        ...p,
                        outOfHoursEnabled: !p.outOfHoursEnabled,
                      }))
                    }
                    className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${
                      hoursDraft.outOfHoursEnabled ? 'bg-emerald-600' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`block w-4 h-4 rounded-full bg-white shadow-xs transition-transform ${
                        hoursDraft.outOfHoursEnabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  {editingOutOfHoursMsg ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-slate-500">Variáveis:</span>
                      <button
                        type="button"
                        onClick={() => insertOutHoursVar('{empresa}')}
                        className="px-2 py-1 rounded-md bg-purple-50 text-[#6D28D9] text-[11px] font-semibold hover:bg-purple-100"
                      >
                        + {'{empresa}'}
                      </button>
                      <button
                        type="button"
                        onClick={() => insertOutHoursVar('{horario_retorno}')}
                        className="px-2 py-1 rounded-md bg-purple-50 text-[#6D28D9] text-[11px] font-semibold hover:bg-purple-100"
                      >
                        + {'{horario_retorno}'}
                      </button>
                    </div>
                  ) : (
                    <span className="text-[11px] text-slate-500">
                      Clique em Editar para alterar o texto da mensagem automática.
                    </span>
                  )}

                  {!editingOutOfHoursMsg ? (
                    <button
                      type="button"
                      onClick={() => setEditingOutOfHoursMsg(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-violet-50 hover:border-violet-300 hover:text-[#6D28D9] text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Editar
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setHoursDraft((p) => ({
                            ...p,
                            outOfHoursMessage:
                              activeCompany.businessHours.outOfHoursMessage,
                          }));
                          setEditingOutOfHoursMsg(false);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const cleaned = hoursDraft.outOfHoursMessage.trim();
                          if (!cleaned) {
                            showToast(
                              'Digite o texto da mensagem fora do horário antes de salvar.',
                              'warning'
                            );
                            return;
                          }
                          setPendingAutoMsgConfirm({
                            title: 'Confirmar alteração da mensagem fora do horário?',
                            description:
                              'Esta mensagem automática passará a ser enviada aos clientes que chamarem fora do expediente.',
                            previewText: cleaned,
                            onConfirm: () => {
                              const nextHours: BusinessHoursConfig = {
                                ...hoursDraft,
                                outOfHoursMessage: cleaned,
                              };
                              setHoursDraft(nextHours);
                              updateActiveCompany((comp) => ({
                                ...comp,
                                businessHours: nextHours,
                              }));
                              logAudit(
                                'Editou mensagem automática fora do horário',
                                activeCompany.name
                              );
                              setEditingOutOfHoursMsg(false);
                              showToast(
                                'Mensagem automática fora do horário atualizada e salva!',
                                'success'
                              );
                            },
                          });
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        Salvar mensagem
                      </button>
                    </div>
                  )}
                </div>

                {editingOutOfHoursMsg ? (
                  <textarea
                    rows={3}
                    value={hoursDraft.outOfHoursMessage}
                    onChange={(e) =>
                      setHoursDraft((p) => ({
                        ...p,
                        outOfHoursMessage: e.target.value,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-[#6D28D9]"
                    autoFocus
                  />
                ) : (
                  <div className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800 whitespace-pre-wrap leading-relaxed min-h-[72px]">
                    {hoursDraft.outOfHoursMessage || (
                      <span className="text-slate-400 italic">
                        Nenhuma mensagem definida.
                      </span>
                    )}
                  </div>
                )}

                <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hoursDraft.includeMenuOutOfHours}
                    onChange={(e) =>
                      setHoursDraft((p) => ({
                        ...p,
                        includeMenuOutOfHours: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 accent-[#6D28D9]"
                  />
                  <span>
                    Enviar também o menu numerado de opções (do Atendimento automático) logo abaixo da mensagem de ausência
                  </span>
                </label>

                {/* Live WhatsApp Preview Bubble */}
                <div className="rounded-[10px] whatsapp-canvas p-3.5 border border-slate-200">
                  <div className="text-[10px] font-semibold text-slate-500 mb-1.5">
                    Prévia do que o cliente recebe fora do horário
                  </div>
                  <div className="bg-white rounded-[10px] px-3 py-2.5 text-xs text-slate-800 shadow-2xs max-w-lg whitespace-pre-wrap leading-relaxed">
                    {interpolateTemplate(hoursDraft.outOfHoursMessage, {
                      empresa: activeCompany.name,
                      horario_retorno: liveHoursStatus.nextOpeningLabel,
                    })}
                    {hoursDraft.includeMenuOutOfHours &&
                      activeCompany.chatbot.options.length > 0 && (
                        <div className="mt-2.5 pt-2 border-t border-slate-100 text-slate-700 space-y-0.5">
                          {activeCompany.chatbot.options.map((o) => (
                            <div key={o.id}>
                              <strong>{o.number}</strong> – {o.label}
                            </div>
                          ))}
                        </div>
                      )}
                  </div>
                </div>
              </div>

              {/* Holidays / Closed Dates */}
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-slate-500" />
                  <h4 className="text-xs font-bold text-slate-800">
                    Feriados e datas fechadas (dia inteiro fora de horário)
                  </h4>
                </div>
                <form
                  onSubmit={handleAddHoliday}
                  className="flex flex-wrap items-center gap-2"
                >
                  <input
                    type="date"
                    required
                    value={newHolidayDate}
                    onChange={(e) => setNewHolidayDate(e.target.value)}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs tabular-nums"
                  />
                  <input
                    type="text"
                    required
                    value={newHolidayName}
                    onChange={(e) => setNewHolidayName(e.target.value)}
                    placeholder="Nome do feriado ou recesso (ex.: Carnaval)"
                    className="flex-1 min-w-[200px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Adicionar data
                  </button>
                </form>

                {hoursDraft.holidays.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {hoursDraft.holidays.map((hol) => (
                      <div
                        key={hol.id}
                        className="flex items-center justify-between px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs"
                      >
                        <div>
                          <span className="font-semibold text-slate-900 tabular-nums">
                            {hol.date.split('-').reverse().join('/')}
                          </span>
                          <span className="text-slate-600"> · {hol.name}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setHoursDraft((prev) => ({
                              ...prev,
                              holidays: prev.holidays.filter((h) => h.id !== hol.id),
                            }))
                          }
                          className="text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2. Usuários e convites */}
          {tab === 'convites' && (
            <div className="space-y-6">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  Convidar novos membros por e-mail
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  O convidado receberá um link para criar sua senha e acessar a empresa.
                </p>
              </div>
              <form
                onSubmit={handleSendInvite}
                className="grid grid-cols-1 sm:grid-cols-12 gap-3"
              >
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="novo.atendente@empresa.com.br"
                  className="sm:col-span-5 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as UserRole)}
                  className="sm:col-span-2 rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="usuario">Atendente normal</option>
                  <option value="administrativo">Administrativo</option>
                  <option value="master">Master</option>
                </select>
                <select
                  value={inviteSector}
                  onChange={(e) => setInviteSector(e.target.value)}
                  className="sm:col-span-3 rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {activeCompany.sectors.map((s) => (
                    <option key={s.id} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#6D28D9] text-white text-xs font-semibold hover:bg-[#5B21B6]"
                >
                  Enviar convite
                </button>
              </form>

              <div className="border-t border-slate-100 pt-4">
                <h4 className="text-xs font-semibold text-slate-500 mb-2">
                  Convites pendentes ({activeCompany.invites.length})
                </h4>
                {activeCompany.invites.length === 0 ? (
                  <p className="text-xs text-slate-400">Nenhum convite pendente.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {activeCompany.invites.map((inv) => (
                      <div
                        key={inv.id}
                        className="py-2.5 flex items-center justify-between text-xs"
                      >
                        <div>
                          <span className="font-semibold text-slate-900">
                            {inv.email}
                          </span>
                          <span className="text-slate-500">
                            {' '}
                            · {inv.role === 'master' ? 'Master' : inv.role === 'administrativo' ? 'Administrativo' : 'Atendente normal'} ·{' '}
                            {inv.sectorName}
                          </span>
                        </div>
                        <span className="text-slate-400 tabular-nums">
                          Enviado em {inv.sentAt}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3. Etiquetas coloridas */}
          {tab === 'etiquetas' && (
            <div className="space-y-5">
              <h3 className="font-display font-bold text-base text-slate-900">
                Etiquetas coloridas de segmentação
              </h3>
              {canManageTags ? (
                <form
                  onSubmit={handleAddTag}
                  className="flex flex-wrap items-center gap-2.5"
                >
                  <input
                    type="text"
                    required
                    value={newTagName}
                    onChange={(e) => setNewTagName(e.target.value)}
                    placeholder="Nova etiqueta (ex.: Contrato Anual)"
                    className="flex-1 min-w-[200px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <input
                    type="color"
                    value={newTagColor}
                    onChange={(e) => setNewTagColor(e.target.value)}
                    className="w-10 h-9 rounded-lg border border-slate-300 cursor-pointer"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#6D28D9] text-white text-xs font-semibold"
                  >
                    <Plus className="w-4 h-4" />
                    Adicionar
                  </button>
                </form>
              ) : (
                <p className="text-xs text-slate-500">
                  Apenas usuários Master ou Administrativo podem criar ou excluir etiquetas.
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                {activeCompany.tags.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between px-3 py-2.5 rounded-lg border border-slate-200 bg-[#F4F6F8]"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: t.color }}
                      />
                      <span className="text-xs font-semibold text-slate-800">
                        {t.name}
                      </span>
                    </div>
                    {canManageTags && (
                      <button
                        type="button"
                        onClick={() => handleRemoveTag(t.id)}
                        className="text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 4. Regras de follow-up */}
          {tab === 'followup' && (
            <div className="space-y-4 max-w-lg">
              <h3 className="font-display font-bold text-base text-slate-900">
                Parâmetros de follow-up automático
              </h3>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Dias sem interação para avisar lead parado (borda laranja no Funil)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={followupStaleDaysDraft}
                  onChange={(e) =>
                    setFollowupStaleDaysDraft(Number(e.target.value) || 3)
                  }
                  className="w-28 rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Janela de horário para envios automáticos
                </label>
                <input
                  type="text"
                  value={followupAutoHoursDraft}
                  onChange={(e) => setFollowupAutoHoursDraft(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  updateActiveCompany((comp) => ({
                    ...comp,
                    settings: {
                      ...comp.settings,
                      followupStaleDays: followupStaleDaysDraft,
                      followupAutoHours: followupAutoHoursDraft,
                    },
                  }));
                  showToast('Regras de follow-up salvas!', 'success');
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#6D28D9] text-white text-sm font-medium"
              >
                <Save className="w-4 h-4" />
                Salvar regras
              </button>
            </div>
          )}

          {/* 5. Respostas rápidas (/) */}
          {tab === 'rapidas' && (
            <div className="space-y-5">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  Respostas rápidas acionadas com &ldquo;/&rdquo;
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Digite o atalho na Caixa de entrada para inserir a mensagem instantaneamente.
                </p>
              </div>
              <form
                onSubmit={handleAddQuickReply}
                className="p-4 rounded-[10px] bg-[#F4F6F8] border border-slate-200 space-y-3"
              >
                {/* Tipo: Mensagem normal ou Chave Pix */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setQrIsPix(false)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                      !qrIsPix
                        ? 'bg-[#6D28D9] text-white border-[#6D28D9]'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Texto normal
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQrIsPix(true);
                      if (qrShortcut === '/' || !qrShortcut.trim()) setQrShortcut('/pix');
                      if (!qrTitle.trim()) setQrTitle('Chave Pix');
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                      qrIsPix
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                    }`}
                  >
                    Chave Pix (Copiar com 1 toque)
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    required
                    value={qrShortcut}
                    onChange={(e) => setQrShortcut(e.target.value)}
                    placeholder={qrIsPix ? '/pix' : '/endereco'}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                  />
                  <input
                    type="text"
                    value={qrTitle}
                    onChange={(e) => setQrTitle(e.target.value)}
                    placeholder={
                      qrIsPix
                        ? 'Nome interno no CRM (ex.: Pix CNPJ — não vai pro cliente)'
                        : 'Título descritivo'
                    }
                    className="sm:col-span-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>

                {qrIsPix ? (
                  <div className="space-y-3 p-3 rounded-lg bg-emerald-50/70 border border-emerald-200/90">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-emerald-900 mb-1">
                          Chave Pix (apenas a chave, sem título e sem crases ```)
                        </label>
                        <input
                          type="text"
                          required
                          value={qrContent}
                          onChange={(e) => setQrContent(e.target.value)}
                          placeholder="Ex.: 19867464000128, financeiro@empresa.com ou +5511999999999"
                          className="w-full rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-emerald-900 mb-1">
                          Tipo da chave
                        </label>
                        <select
                          value={qrPixKeyType}
                          onChange={(e) => setQrPixKeyType(e.target.value as PixKeyType)}
                          className="w-full rounded-lg border border-emerald-300 bg-white px-2.5 py-2 text-xs text-slate-800"
                        >
                          <option value="AUTO">Detectar automático</option>
                          <option value="CNPJ">CNPJ</option>
                          <option value="CPF">CPF</option>
                          <option value="EMAIL">E-mail</option>
                          <option value="PHONE">Telefone</option>
                          <option value="EVP">Chave aleatória (EVP)</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-emerald-900 mb-1">
                          Formato de envio no WhatsApp
                        </label>
                        <select
                          value={qrPixDeliveryMode}
                          onChange={(e) =>
                            setQrPixDeliveryMode(e.target.value as PixDeliveryMode)
                          }
                          className="w-full rounded-lg border border-emerald-300 bg-white px-2.5 py-2 text-xs text-slate-800"
                        >
                          <option value="pix_button">
                            Botão clicável &ldquo;Copiar chave Pix&rdquo; (nativo WhatsApp)
                          </option>
                          <option value="pix_button_and_text">
                            Botão &ldquo;Copiar chave Pix&rdquo; + chave pura sozinha
                          </option>
                          <option value="clean_text">
                            Somente a chave Pix limpa (sem título do atendente)
                          </option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-emerald-900 mb-1">
                          Nome do recebedor no cartão Pix (opcional)
                        </label>
                        <input
                          type="text"
                          value={qrPixMerchantName}
                          onChange={(e) => setQrPixMerchantName(e.target.value)}
                          placeholder={activeCompany.name}
                          className="w-full rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs text-slate-800"
                        />
                      </div>
                    </div>

                    <p className="text-[11px] text-emerald-800 leading-relaxed">
                      <strong>Enviada sempre sem título do atendente:</strong> o nome da empresa/atendente não será colocado acima da chave, evitando ser copiado junto. No modo botão nativo, o cliente toca em <strong>Copiar chave Pix</strong> direto no WhatsApp.
                    </p>
                  </div>
                ) : (
                  <>
                    <textarea
                      rows={2}
                      required
                      value={qrContent}
                      onChange={(e) => setQrContent(e.target.value)}
                      placeholder="Conteúdo completo da resposta rápida..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                    <p className="text-[11px] text-slate-600">
                      <strong>Envio limpo automático:</strong> todas as mensagens rápidas são enviadas <strong>sem o título/nome da empresa ou atendente</strong> acima do texto, facilitando copiar chaves Pix, links e códigos.
                    </p>
                  </>
                )}

                <button
                  type="submit"
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-white text-xs font-semibold ${
                    qrIsPix
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-[#6D28D9] hover:bg-[#5B21B6]'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  {qrIsPix ? 'Adicionar chave Pix rápida' : 'Adicionar resposta rápida'}
                </button>
              </form>

              <div className="space-y-2.5">
                {activeCompany.quickReplies.map((qr) => {
                  const pixTypeLabel = qr.isPix
                    ? resolvePixKeyType(qr.content, qr.pixKeyType)
                    : null;
                  const pixModeLabel =
                    qr.pixDeliveryMode === 'clean_text'
                      ? 'Somente chave limpa'
                      : qr.pixDeliveryMode === 'pix_button_and_text'
                      ? 'Botão Pix + chave limpa'
                      : 'Botão Copiar Pix';
                  return (
                    <div
                      key={qr.id}
                      className={`p-3.5 rounded-lg border flex items-start justify-between gap-3 ${
                        qr.isPix
                          ? 'border-emerald-200 bg-emerald-50/30'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`text-xs font-bold ${
                              qr.isPix ? 'text-emerald-700' : 'text-[#6D28D9]'
                            }`}
                          >
                            {qr.shortcut}
                          </span>
                          <span className="text-xs font-medium text-slate-700">
                            · {qr.title}
                          </span>
                          {qr.isPix && (
                            <>
                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                                PIX · {pixTypeLabel}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-white text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                                {pixModeLabel}
                              </span>
                            </>
                          )}
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-semibold">
                            Sem título
                          </span>
                        </div>
                        <p
                          className={`text-xs text-slate-600 mt-1 whitespace-pre-wrap ${
                            qr.isPix ? 'font-mono text-slate-900 font-semibold' : ''
                          }`}
                        >
                          {qr.content}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setEditingQuickReply({
                              id: qr.id,
                              shortcut: qr.shortcut,
                              title: qr.title,
                              content: qr.content,
                              isPix: Boolean(qr.isPix),
                              omitSenderName: Boolean(qr.omitSenderName || qr.isPix),
                              pixKeyType: qr.pixKeyType || 'AUTO',
                              pixMerchantName: qr.pixMerchantName || '',
                              pixDeliveryMode: qr.pixDeliveryMode || 'pix_button',
                            })
                          }
                          title="Editar resposta rápida"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white hover:bg-violet-50 hover:border-violet-300 text-slate-600 hover:text-[#6D28D9] text-[11px] font-semibold transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateActiveCompany((comp) => ({
                              ...comp,
                              quickReplies: comp.quickReplies.filter((x) => x.id !== qr.id),
                            }))
                          }
                          title="Excluir resposta rápida"
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded-md cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 6. Notificações */}
          {tab === 'notificacoes' && (
            <div className="space-y-4 max-w-xl">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h3 className="font-display font-bold text-base text-slate-900">
                  Alertas e notificações
                </h3>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => void testAttentionAlert()}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Testar agora
                  </button>
                  <button
                    type="button"
                    disabled={minimizedTestCountdown > 0}
                    onClick={() => void handleRunMinimizedCountdownTest()}
                    className="px-3 py-1.5 rounded-lg border border-violet-300 bg-violet-50 text-xs font-semibold text-[#6D28D9] hover:bg-violet-100 disabled:opacity-75 cursor-pointer"
                    title="Dá 5 segundos para você minimizar o navegador e ver a notificação chegar na área de trabalho"
                  >
                    {minimizedTestCountdown > 0
                      ? `Minimize agora (${minimizedTestCountdown}s)...`
                      : 'Testar minimizado (5s)'}
                  </button>
                </div>
              </div>

              {/* Minimized / Background Attention Status Card */}
              <div className="p-4 rounded-[12px] border border-violet-200 bg-violet-50/60 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 flex items-center gap-2">
                      <Bell className="w-4 h-4 text-[#6D28D9] shrink-0" />
                      Chamar atenção com navegador ou app minimizado
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                      Quando o navegador ou aplicativo estiver minimizado, o sistema continua buscando mensagens em segundo plano e dispara aviso sonoro reforçado, notificação fixa na área de trabalho e aba piscando até você voltar.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-violet-200/60">
                  {browserNotifPermission === 'granted' ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                      <CheckCircle2 className="w-4 h-4" />
                      Permissão concedida — alertas em segundo plano ativos
                    </span>
                  ) : browserNotifPermission === 'denied' ? (
                    <span className="text-xs font-medium text-amber-800">
                      Bloqueado no navegador: clique no cadeado ao lado da URL, altere &ldquo;Notificações&rdquo; para Permitir e atualize a página.
                    </span>
                  ) : browserNotifPermission === 'unsupported' ? (
                    <span className="text-xs text-slate-600">
                      Pop-up do sistema indisponível neste navegador (som e aba piscando continuam ativos).
                    </span>
                  ) : (
                    <>
                      <span className="text-xs font-medium text-slate-700">
                        Clique ao lado para liberar avisos na área de trabalho quando minimizado:
                      </span>
                      <button
                        type="button"
                        onClick={() => void enableBackgroundAlerts()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold cursor-pointer"
                      >
                        <Bell className="w-3.5 h-3.5" />
                        Ativar alertas minimizado
                      </button>
                    </>
                  )}
                </div>

                {/* Live status checklist for Windows / Chrome minimized alerts */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                  <div className="px-2.5 py-2 rounded-lg bg-white/90 border border-violet-200/60 text-[11px]">
                    <div className="text-slate-500">Navegador</div>
                    <div
                      className={`font-semibold mt-0.5 ${
                        browserNotifPermission === 'granted'
                          ? 'text-emerald-700'
                          : browserNotifPermission === 'denied'
                          ? 'text-red-600'
                          : 'text-amber-700'
                      }`}
                    >
                      {browserNotifPermission === 'granted'
                        ? 'Permitido'
                        : browserNotifPermission === 'denied'
                        ? 'Bloqueado'
                        : browserNotifPermission === 'unsupported'
                        ? 'Indisponível'
                        : 'Aguardando permissão'}
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-white/90 border border-violet-200/60 text-[11px]">
                    <div className="text-slate-500">Segundo plano</div>
                    <div
                      className={`font-semibold mt-0.5 ${
                        swNotifReady ? 'text-emerald-700' : 'text-slate-700'
                      }`}
                    >
                      {swNotifReady ? 'Service Worker ativo' : 'Modo padrão ativo'}
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-white/90 border border-violet-200/60 text-[11px]">
                    <div className="text-slate-500">Preferências</div>
                    <div
                      className={`font-semibold mt-0.5 ${
                        hasUnsavedNotifChanges ? 'text-amber-700' : 'text-emerald-700'
                      }`}
                    >
                      {hasUnsavedNotifChanges
                        ? 'Clique em Salvar'
                        : notifSavedLabel
                        ? `Salvo às ${notifSavedLabel}`
                        : 'Salvas e ativas'}
                    </div>
                  </div>
                </div>

                <div className="text-[11px] text-slate-600 bg-white/80 border border-violet-200/60 rounded-lg px-3 py-2 leading-relaxed">
                  <strong className="text-slate-800">Dica no Windows:</strong> se o banner não aparecer com o Chrome minimizado, confira em{' '}
                  <span className="font-semibold text-slate-800">
                    Configurações do Windows → Sistema → Notificações
                  </span>{' '}
                  se o Google Chrome está ativado e se o modo{' '}
                  <span className="font-semibold text-slate-800">Não Perturbe</span> está desligado.
                </div>

                {/* Taskbar Badge via Installed App (PWA) */}
                <div className="p-3 rounded-lg bg-white border border-violet-200/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-[11px] text-slate-600 leading-relaxed">
                    <strong className="text-slate-900 block mb-0.5">
                      Quer o selo vermelho com número direto no ícone da barra de tarefas do Windows?
                    </strong>
                    O Google Chrome só permite exibir o selo vermelho na barra de tarefas quando o CRM está instalado como aplicativo próprio. Instale com 1 clique ao lado.
                  </div>
                  <div className="shrink-0">
                    <PWAInstallButton />
                  </div>
                </div>
              </div>

              {(
                [
                  ['notifySound', 'Alerta sonoro ao receber mensagem ou transferência (reforçado quando minimizado)'],
                  ['notifyBrowser', 'Notificação na tela do computador/celular quando o navegador estiver minimizado'],
                  ['notifyTransfer', 'Aviso imediato de conversa transferida para mim'],
                  ['notifyDailyEmail', 'Resumo diário de atendimentos e boletos por e-mail'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center justify-between gap-4 p-3.5 rounded-lg bg-[#F4F6F8] border border-slate-200/70 cursor-pointer"
                >
                  <span className="text-xs font-medium text-slate-800">{label}</span>
                  <input
                    type="checkbox"
                    checked={notifDraft[key]}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setNotifDraft((prev) => ({ ...prev, [key]: checked }));
                    }}
                    className="w-4 h-4 accent-[#6D28D9]"
                  />
                </label>
              ))}

              {/* Explicit Save Notification Settings Bar */}
              <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200">
                <div className="text-xs text-slate-600">
                  {hasUnsavedNotifChanges ? (
                    <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      Você alterou as opções — clique em Salvar para aplicar.
                    </span>
                  ) : notifSavedLabel ? (
                    <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      Configurações salvas e em vigor (último salvamento às {notifSavedLabel}).
                    </span>
                  ) : (
                    <span>
                      Clique em salvar após alterar qualquer opção para garantir que ela entre em vigor.
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={notifSaving}
                  onClick={() => void handleSaveNotificationSettings()}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-60 ${
                    hasUnsavedNotifChanges
                      ? 'bg-[#6D28D9] hover:bg-[#5B21B6] shadow-sm'
                      : 'bg-slate-800 hover:bg-slate-900'
                  }`}
                >
                  <Save className="w-3.5 h-3.5" />
                  {notifSaving ? 'Salvando...' : 'Salvar configurações'}
                </button>
              </div>
            </div>
          )}

          {/* 7. Privacidade e LGPD */}
          {tab === 'lgpd' && (
            <div className="space-y-6">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  Privacidade e conformidade LGPD
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Proteja dados pessoais dos contatos e mantenha trilha completa de auditoria.
                </p>
              </div>

              <div className="space-y-3">
                <label className="flex items-center justify-between gap-4 p-3.5 rounded-lg bg-[#F4F6F8] border border-slate-200/70 cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      Parar mensagens automáticas quando o cliente responder &ldquo;SAIR&rdquo;
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Bloqueia follow-ups e lembretes automáticos imediatamente para o contato.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={activeCompany.settings.lgpdStopOnSair}
                    onChange={(e) => {
                      updateActiveCompany((comp) => ({
                        ...comp,
                        settings: { ...comp.settings, lgpdStopOnSair: e.target.checked },
                      }));
                      logAudit(
                        `${e.target.checked ? 'Ativou' : 'Desativou'} bloqueio automático ao responder SAIR`,
                        'LGPD'
                      );
                    }}
                    className="w-4 h-4 accent-[#6D28D9]"
                  />
                </label>

                <label className="flex items-center justify-between gap-4 p-3.5 rounded-lg bg-[#F4F6F8] border border-slate-200/70 cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      Esconder parte do número de celular para perfil Usuário
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Exibe no formato (11) 9••••-8834 para atendentes sem perfil Master.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={activeCompany.settings.lgpdMaskPhone}
                    onChange={(e) => {
                      updateActiveCompany((comp) => ({
                        ...comp,
                        settings: { ...comp.settings, lgpdMaskPhone: e.target.checked },
                      }));
                      logAudit(
                        `${e.target.checked ? 'Ativou' : 'Desativou'} mascaramento de celular para Usuário`,
                        'LGPD'
                      );
                    }}
                    className="w-4 h-4 accent-[#6D28D9]"
                  />
                </label>

                <div className="p-3.5 rounded-lg bg-[#F4F6F8] border border-slate-200/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      Tempo de retenção das conversas
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Após este prazo, históricos antigos são anonimizados automaticamente.
                    </div>
                  </div>
                  <select
                    value={activeCompany.settings.lgpdRetentionMonths}
                    onChange={(e) => {
                      const val = Number(e.target.value) as 12 | 24 | 60;
                      updateActiveCompany((comp) => ({
                        ...comp,
                        settings: { ...comp.settings, lgpdRetentionMonths: val },
                      }));
                      logAudit(`Alterou retenção LGPD para ${val} meses`, 'LGPD');
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
                  >
                    <option value={12}>12 meses</option>
                    <option value={24}>24 meses</option>
                    <option value={60}>5 anos (60 meses)</option>
                  </select>
                </div>
              </div>

              {/* Rights of the Data Subject */}
              <div className="p-4 rounded-[10px] border border-slate-200 space-y-3">
                <div className="text-xs font-bold text-slate-900">
                  Direitos do titular: Exportar ou excluir dados de um contato
                </div>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <select
                    value={lgpdContactId}
                    onChange={(e) => setLgpdContactId(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                  >
                    {activeCompany.contacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} — {c.phone}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleExportLgpdContact}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Exportar dados
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteLgpdContact}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Excluir titular
                  </button>
                </div>
              </div>

              {/* Audit Log */}
              <div>
                <h4 className="text-xs font-bold text-slate-900 mb-2">
                  Histórico de ações (Auditoria LGPD)
                </h4>
                <div className="border border-slate-200 rounded-[10px] divide-y divide-slate-100 max-h-56 overflow-y-auto">
                  {activeCompany.auditLogs.length === 0 ? (
                    <div className="p-4 text-xs text-slate-400">
                      Nenhuma ação registrada ainda.
                    </div>
                  ) : (
                    activeCompany.auditLogs.map((log) => (
                      <div
                        key={log.id}
                        className="px-3.5 py-2.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                      >
                        <div>
                          <span className="font-semibold text-slate-900">
                            {log.actorName}
                          </span>{' '}
                          <span className="text-slate-600">{log.action}</span>{' '}
                          <span className="text-slate-400">· {log.target}</span>
                        </div>
                        <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                          {log.timestamp}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 8. Modelos de mensagens */}
          {tab === 'modelos' && (
            <div className="space-y-4">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  Modelos de mensagens prontos
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Clique em Editar em qualquer modelo para corrigir ou atualizar o texto com confirmação.
                </p>
              </div>
              <div className="space-y-4">
                {templatesDraft.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="p-4 rounded-[10px] bg-[#F4F6F8] border border-slate-200/80 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-bold text-slate-900">{tpl.name}</div>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingTemplate({
                            id: tpl.id,
                            name: tpl.name,
                            content: tpl.content,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-violet-50 hover:border-violet-300 hover:text-[#6D28D9] text-slate-700 text-[11px] font-semibold transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        Editar
                      </button>
                    </div>
                    <div className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed min-h-[48px]">
                      {tpl.content}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {/* 9. Personalização de Menu e Módulos por Usuário (Exclusivo Master) */}
          {tab === 'menu' && isMaster && (
            <div className="space-y-8">
              {/* Section A: Per-User Module Permissions (All Users View for Master) */}
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-purple-50 border border-purple-200 text-[#6D28D9] text-[11px] font-bold mb-1.5">
                      Exclusivo Master · Controle por usuário
                    </div>
                    <h3 className="font-display font-bold text-base text-slate-900">
                      Habilitar ou desabilitar módulos por usuário ({activeCompany.users.length} usuários)
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Como usuário Master, você visualiza todos os colaboradores abaixo e define exatamente quais módulos do menu lateral cada usuário pode acessar.
                    </p>
                  </div>
                </div>

                {/* User Filter Pills */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setSelectedUserFilter('ALL')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                      selectedUserFilter === 'ALL'
                        ? 'bg-[#6D28D9] text-white border-[#6D28D9]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Todos os usuários ({activeCompany.users.length})
                  </button>
                  {[...activeCompany.users]
                    .sort((a, b) =>
                      a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' })
                    )
                    .map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => setSelectedUserFilter(u.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        selectedUserFilter === u.id
                          ? 'bg-[#6D28D9] text-white border-[#6D28D9]'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {u.name}
                    </button>
                  ))}
                </div>

                {/* All Users Module Permission Cards */}
                <div className="space-y-4">
                  {[...activeCompany.users]
                    .sort((a, b) =>
                      a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' })
                    )
                    .filter((u) => selectedUserFilter === 'ALL' || u.id === selectedUserFilter)
                    .map((u) => {
                      const isTargetMaster = u.role === 'master';
                      const enabledCount = ALL_MENU_SECTIONS.filter((sec) =>
                        isSectionAllowedForUser(u, sec.id)
                      ).length;

                      return (
                        <div
                          key={u.id}
                          className="border border-slate-200/90 rounded-[12px] bg-white overflow-hidden shadow-2xs"
                        >
                          {/* User Card Header */}
                          <div className="p-4 bg-[#F4F6F8] border-b border-slate-200/80 flex flex-col md:flex-row md:items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-10 h-10 rounded-xl bg-purple-100 text-[#6D28D9] font-display font-bold text-xs flex items-center justify-center shrink-0 border border-purple-200">
                                {u.initials || u.name.slice(0, 2).toUpperCase()}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-sm font-bold text-slate-900">
                                    {u.name}
                                  </span>
                                  <span
                                    className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                                      u.role === 'master'
                                        ? 'bg-purple-100 text-[#6D28D9] border-purple-200'
                                        : u.role === 'administrativo'
                                        ? 'bg-blue-50 text-blue-700 border-blue-200'
                                        : 'bg-slate-100 text-slate-700 border-slate-200'
                                    }`}
                                  >
                                    {u.role === 'master'
                                      ? 'Master'
                                      : u.role === 'administrativo'
                                      ? 'Administrativo'
                                      : 'Atendente normal'}
                                  </span>
                                  <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                                    {enabledCount} de {ALL_MENU_SECTIONS.length} módulos ativos
                                  </span>
                                </div>
                                <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span>{u.email}</span>
                                  {u.sectorIds && u.sectorIds.length > 0 && (
                                    <span>
                                      · Setores:{' '}
                                      {u.sectorIds
                                        .map(
                                          (sid) =>
                                            activeCompany.sectors.find((s) => s.id === sid)
                                              ?.name || sid
                                        )
                                        .join(', ')}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            {!isTargetMaster ? (
                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleSetAllModulesForUser(u, 'all')}
                                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700"
                                >
                                  Liberar todos
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSetAllModulesForUser(u, 'default')}
                                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700"
                                >
                                  Padrão do perfil
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] font-semibold text-[#6D28D9] bg-purple-50 border border-purple-200 px-2.5 py-1 rounded-lg shrink-0">
                                Acesso total Master (todos os módulos liberados)
                              </span>
                            )}
                          </div>

                          {/* Modules Grid for this User */}
                          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                            {ALL_MENU_SECTIONS.map((sec) => {
                              const allowedForUser = isSectionAllowedForUser(u, sec.id);
                              const companyEnabled = isSectionEnabledForCompany(
                                activeCompany,
                                sec.id
                              );
                              const displayLabel = getMenuSectionLabel(
                                sec.id,
                                activeCompany.customMenuLabels
                              );

                              return (
                                <div
                                  key={`${u.id}-${sec.id}`}
                                  className={`p-3 rounded-xl border flex items-center justify-between gap-2.5 transition-colors ${
                                    allowedForUser
                                      ? 'bg-white border-slate-200'
                                      : 'bg-slate-50/80 border-slate-200/70 opacity-75'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <span
                                      className="w-2.5 h-2.5 rounded-full shrink-0"
                                      style={{ backgroundColor: sec.dotColor }}
                                    />
                                    <div className="min-w-0">
                                      <div className="text-xs font-bold text-slate-900 truncate">
                                        {displayLabel}
                                      </div>
                                      {!companyEnabled && (
                                        <div className="text-[10px] font-medium text-amber-700">
                                          Desativado globalmente
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  <button
                                    type="button"
                                    disabled={isTargetMaster}
                                    onClick={() => handleToggleUserModule(u, sec.id)}
                                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors shrink-0 ${
                                      isTargetMaster
                                        ? 'bg-purple-50 text-[#6D28D9] border-purple-200 cursor-not-allowed'
                                        : allowedForUser
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                        : 'bg-slate-200 text-slate-700 border-slate-300 hover:bg-slate-300'
                                    }`}
                                  >
                                    {allowedForUser ? 'Habilitado' : 'Desabilitado'}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>

              {/* Section B: Global Module Names & Company-wide Visibility */}
              <div className="pt-6 border-t border-slate-200 space-y-5">
                <div>
                  <h3 className="font-display font-bold text-base text-slate-900">
                    Nomes personalizados dos módulos e visibilidade geral na empresa
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Renomeie módulos conforme o setor da empresa (por exemplo, mudar &ldquo;Funil de vendas&rdquo; para &ldquo;Fluxo Fiscal&rdquo;) ou oculte um módulo para toda a empresa.
                  </p>
                </div>

                <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-[12px] overflow-hidden bg-white">
                  {ALL_MENU_SECTIONS.map((sec) => {
                    const isProtected = PROTECTED_MENU_SECTIONS.includes(sec.id);
                    const isEnabled = isSectionEnabledForCompany(activeCompany, sec.id);
                    const customVal = menuLabelsDraft[sec.id] ?? '';
                    const hasCustomName =
                      customVal.trim().length > 0 && customVal.trim() !== sec.label;

                    return (
                      <div
                        key={sec.id}
                        className={`p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 transition-colors ${
                          isEnabled ? 'bg-white' : 'bg-slate-50/90 opacity-75'
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <span
                            className="w-3 h-3 rounded-full mt-1 shrink-0"
                            style={{ backgroundColor: sec.dotColor }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-bold text-slate-900">
                                {sec.label}
                              </span>
                              {isProtected && (
                                <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                                  Obrigatório na empresa
                                </span>
                              )}
                              {!isEnabled && (
                                <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                                  Oculto para toda a empresa
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {sec.description}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 shrink-0">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={customVal}
                              onChange={(e) =>
                                handleChangeMenuLabel(sec.id, e.target.value)
                              }
                              placeholder={
                                sec.id === 'funil'
                                  ? 'Ex.: Fluxo Fiscal'
                                  : `Nome no menu (${sec.label})`
                              }
                              className="w-48 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-800 bg-white focus:outline-none focus:border-[#6D28D9]"
                            />
                            {hasCustomName && (
                              <button
                                type="button"
                                onClick={() => handleResetMenuLabel(sec.id)}
                                className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-50"
                                title="Restaurar nome padrão"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={isProtected}
                            onClick={() => handleToggleMenuModule(sec.id)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors min-w-[130px] ${
                              isProtected
                                ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                                : isEnabled
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                : 'bg-slate-200 text-slate-700 border-slate-300 hover:bg-slate-300'
                            }`}
                          >
                            {isEnabled ? 'Ativo na empresa' : 'Oculto na empresa'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleSaveMenuLabels}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium"
                  >
                    <Save className="w-4 h-4" />
                    Salvar nomes personalizados do menu
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Motivos de fechamento de atendimento */}
          {tab === 'motivos' && (
            <div className="space-y-5">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  Motivos de fechamento de atendimento
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Estes motivos aparecem na tela de confirmação sempre que um colaborador clicar em &quot;Finalizar&quot; na Caixa de entrada.
                </p>
              </div>

              <form
                onSubmit={handleAddClosingReason}
                className="flex flex-wrap items-center gap-2.5"
              >
                <input
                  type="text"
                  required
                  value={newReasonLabel}
                  onChange={(e) => setNewReasonLabel(e.target.value)}
                  placeholder="Novo motivo (ex.: Guia fiscal enviada, Orçamento aprovado...)"
                  className="flex-1 min-w-[220px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="color"
                  value={newReasonColor}
                  onChange={(e) => setNewReasonColor(e.target.value)}
                  className="w-10 h-9 rounded-lg border border-slate-300 cursor-pointer"
                  title="Cor do motivo"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold"
                >
                  <Plus className="w-4 h-4" />
                  Adicionar motivo
                </button>
              </form>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {currentClosingReasons.map((reason) => (
                  <div
                    key={reason.id}
                    className="flex flex-col gap-2 px-3.5 py-2.5 rounded-lg border border-slate-200 bg-[#F4F6F8]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: reason.color }}
                        />
                        <span className="text-xs font-semibold text-slate-800 truncate">
                          {reason.label}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveClosingReason(reason.id)}
                        className="text-slate-400 hover:text-red-600 p-1 rounded shrink-0"
                        title="Remover motivo"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-slate-500 shrink-0">
                        Mover no Kanban para:
                      </span>
                      <select
                        value={reason.targetStageId || ''}
                        disabled={!isMaster}
                        onChange={(e) =>
                          handleChangeClosingReasonStage(reason.id, e.target.value)
                        }
                        title={
                          isMaster
                            ? 'Definir etapa de destino no Kanban ao finalizar com este motivo'
                            : 'Apenas o usuário Master pode alterar o destino no Kanban'
                        }
                        className="flex-1 min-w-0 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 disabled:bg-slate-50 disabled:text-slate-500 disabled:cursor-not-allowed"
                      >
                        <option value="">Padrão (FECHAMENTO / Etapa final)</option>
                        {activeCompany.funnelColumns.map((col) => (
                          <option key={col.id} value={col.id}>
                            {col.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ))}
              </div>

              {/* Regra de permanência na aba TODAS e fechamento automático */}
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="font-display font-bold text-sm text-slate-900">
                      Regra de permanência na aba TODAS e fechamento automático
                    </h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Defina quando as conversas abertas passam automaticamente para a aba FECHADAS na Caixa de Entrada desta empresa.
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 border ${
                      resolveCompanyAutoClosePolicy(activeCompany) === 'fim_do_dia'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    {resolveCompanyAutoClosePolicy(activeCompany) === 'fim_do_dia'
                      ? 'Dia corrente ativo'
                      : 'Somente manual'}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {(
                    [
                      {
                        id: 'padrao' as AutoClosePolicy,
                        title: 'Somente fechamento manual (Padrão)',
                        desc: 'Nenhum atendimento é fechado automaticamente. As conversas permanecem em aberto até que um operador finalize manualmente (individualmente ou em lote).',
                      },
                      {
                        id: 'fim_do_dia' as AutoClosePolicy,
                        title: 'Dia corrente (Manter em TODAS até o fim do dia)',
                        desc: 'Toda mensagem recebida fica na aba TODAS durante o dia corrente inteiro (sem fechar por inatividade). Ao terminar o dia (00:00), vai automaticamente para FECHADAS. Antes disso, só fecha se o operador finalizar manualmente.',
                      },
                    ] as const
                  ).map((opt) => {
                    const currentPolicy = resolveCompanyAutoClosePolicy(activeCompany);
                    const isSelected = currentPolicy === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          updateActiveCompany((comp) => ({
                            ...comp,
                            settings: {
                              ...comp.settings,
                              autoClosePolicy: opt.id,
                            },
                          }));
                          showToast(
                            opt.id === 'fim_do_dia'
                              ? 'Regra "Dia corrente" ativada: conversas ficam em TODAS até o fim do dia e passam para FECHADAS automaticamente à 00:00.'
                              : 'Regra "Somente manual" ativada: apenas os operadores podem finalizar conversas.',
                            'success'
                          );
                        }}
                        className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
                          isSelected
                            ? 'border-[#6D28D9] ring-2 ring-[#6D28D9]/20 bg-purple-50/40'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900">
                            {opt.title}
                          </span>
                          {isSelected && (
                            <CheckCircle2 className="w-4 h-4 text-[#6D28D9] shrink-0" />
                          )}
                        </div>
                        <p className="text-[11px] text-slate-600 mt-1.5 leading-relaxed">
                          {opt.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Automatic Closing Message to Client */}
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="font-display font-bold text-sm text-slate-900">
                      Mensagem automática ao finalizar atendimento
                    </h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Enviada para o cliente tanto quando um atendente finaliza a conversa quanto no encerramento automático por inatividade.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={activeCompany.settings.sendClosingMessageToClient !== false}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        updateActiveCompany((comp) => ({
                          ...comp,
                          settings: {
                            ...comp.settings,
                            sendClosingMessageToClient: enabled,
                          },
                        }));
                        showToast(
                          enabled
                            ? 'Envio de mensagem ao finalizar ativado.'
                            : 'Envio de mensagem ao finalizar desativado.',
                          'info'
                        );
                      }}
                      className="rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                    />
                    <span className="text-xs font-semibold text-slate-800">
                      Enviar aviso ao cliente
                    </span>
                  </label>
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                      Variáveis disponíveis:{' '}
                      <code className="px-1 py-0.5 rounded bg-slate-100 text-slate-700">{'{{nome}}'}</code>{' '}
                      <code className="px-1 py-0.5 rounded bg-slate-100 text-slate-700">{'{{empresa}}'}</code>{' '}
                      <code className="px-1 py-0.5 rounded bg-slate-100 text-slate-700">{'{{motivo}}'}</code>
                    </span>
                    <div className="flex items-center gap-2">
                      {!editingClosingMsg ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setClosingMsgDraft(
                                activeCompany.settings.closingMessageTemplate ??
                                  DEFAULT_CLOSING_CLIENT_MESSAGE
                              );
                              setEditingClosingMsg(true);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-violet-50 hover:border-violet-300 hover:text-[#6D28D9] text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPendingAutoMsgConfirm({
                                title: 'Restaurar mensagem padrão de finalização?',
                                description:
                                  'A mensagem automática atual de encerramento será substituída pelo texto padrão do sistema.',
                                previewText: DEFAULT_CLOSING_CLIENT_MESSAGE,
                                onConfirm: () => {
                                  setClosingMsgDraft(DEFAULT_CLOSING_CLIENT_MESSAGE);
                                  updateActiveCompany((comp) => ({
                                    ...comp,
                                    settings: {
                                      ...comp.settings,
                                      closingMessageTemplate:
                                        DEFAULT_CLOSING_CLIENT_MESSAGE,
                                    },
                                  }));
                                  logAudit(
                                    'Restaurou mensagem padrão automática de finalização',
                                    activeCompany.name
                                  );
                                  showToast(
                                    'Mensagem padrão de finalização restaurada.',
                                    'info'
                                  );
                                },
                              });
                            }}
                            className="text-[11px] font-semibold text-[#6D28D9] hover:text-[#5B21B6] cursor-pointer"
                          >
                            Restaurar padrão
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setClosingMsgDraft(
                                activeCompany.settings.closingMessageTemplate ??
                                  DEFAULT_CLOSING_CLIENT_MESSAGE
                              );
                              setEditingClosingMsg(false);
                            }}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const cleaned = closingMsgDraft.trim();
                              if (!cleaned) {
                                showToast(
                                  'Digite a mensagem automática de finalização antes de salvar.',
                                  'warning'
                                );
                                return;
                              }
                              setPendingAutoMsgConfirm({
                                title: 'Confirmar alteração da mensagem de finalização?',
                                description:
                                  'Esta mensagem automática passará a ser enviada ao cliente ao finalizar um atendimento ou no encerramento automático.',
                                previewText: cleaned,
                                onConfirm: () => {
                                  setClosingMsgDraft(cleaned);
                                  updateActiveCompany((comp) => ({
                                    ...comp,
                                    settings: {
                                      ...comp.settings,
                                      closingMessageTemplate: cleaned,
                                    },
                                  }));
                                  logAudit(
                                    'Editou mensagem automática de finalização',
                                    activeCompany.name
                                  );
                                  setEditingClosingMsg(false);
                                  showToast(
                                    'Mensagem automática de finalização salva com sucesso!',
                                    'success'
                                  );
                                },
                              });
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold cursor-pointer"
                          >
                            <Save className="w-3.5 h-3.5" />
                            Salvar mensagem
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  {editingClosingMsg ? (
                    <textarea
                      rows={3}
                      value={closingMsgDraft}
                      onChange={(e) => setClosingMsgDraft(e.target.value)}
                      placeholder={DEFAULT_CLOSING_CLIENT_MESSAGE}
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/20 focus:border-[#6D28D9]"
                      autoFocus
                    />
                  ) : (
                    <div className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-800 whitespace-pre-wrap leading-relaxed min-h-[72px]">
                      {activeCompany.settings.closingMessageTemplate ??
                        DEFAULT_CLOSING_CLIENT_MESSAGE}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modal: Editar Resposta Rápida */}
      {editingQuickReply && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-[14px] border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-[#6D28D9]" />
                <h3 className="font-display font-bold text-sm text-slate-900">
                  Editar resposta rápida
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingQuickReply(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const shortcut = editingQuickReply.shortcut.trim().startsWith('/')
                  ? editingQuickReply.shortcut.trim()
                  : `/${editingQuickReply.shortcut.trim()}`;
                const title = editingQuickReply.title.trim() || shortcut;
                const content = editingQuickReply.isPix
                  ? cleanPixKeyValue(editingQuickReply.content)
                  : editingQuickReply.content.trim();
                if (!content) {
                  showToast('Informe o conteúdo da resposta rápida.', 'warning');
                  return;
                }
                const targetId = editingQuickReply.id;
                const isPix = editingQuickReply.isPix;
                const omitSenderName = isPix ? true : editingQuickReply.omitSenderName;
                const pixKeyType = isPix ? editingQuickReply.pixKeyType : undefined;
                const pixMerchantName =
                  isPix && editingQuickReply.pixMerchantName.trim()
                    ? editingQuickReply.pixMerchantName.trim()
                    : undefined;
                const pixDeliveryMode = isPix
                  ? editingQuickReply.pixDeliveryMode
                  : undefined;

                setPendingAutoMsgConfirm({
                  title: 'Confirmar alteração da resposta rápida?',
                  description: `Deseja salvar as alterações do atalho "${shortcut}" (${title})?`,
                  previewText: content,
                  onConfirm: () => {
                    updateActiveCompany((comp) => ({
                      ...comp,
                      quickReplies: comp.quickReplies.map((x) =>
                        x.id === targetId
                          ? {
                              ...x,
                              shortcut,
                              title,
                              content,
                              isPix: isPix || undefined,
                              omitSenderName: omitSenderName || undefined,
                              pixKeyType,
                              pixMerchantName,
                              pixDeliveryMode,
                            }
                          : x
                      ),
                    }));
                    logAudit(`Editou resposta rápida ${shortcut}`, activeCompany.name);
                    setEditingQuickReply(null);
                    showToast('Resposta rápida atualizada com sucesso!', 'success');
                  },
                });
              }}
              className="p-5 space-y-3.5"
            >
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setEditingQuickReply((prev) =>
                      prev ? { ...prev, isPix: false } : null
                    )
                  }
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    !editingQuickReply.isPix
                      ? 'bg-[#6D28D9] text-white border-[#6D28D9]'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Texto normal
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setEditingQuickReply((prev) =>
                      prev
                        ? { ...prev, isPix: true, omitSenderName: true }
                        : null
                    )
                  }
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    editingQuickReply.isPix
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                  }`}
                >
                  Chave Pix (Copiar com 1 toque)
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Atalho
                  </label>
                  <input
                    type="text"
                    required
                    value={editingQuickReply.shortcut}
                    onChange={(e) =>
                      setEditingQuickReply((prev) =>
                        prev ? { ...prev, shortcut: e.target.value } : null
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Título descritivo (uso interno)
                  </label>
                  <input
                    type="text"
                    value={editingQuickReply.title}
                    onChange={(e) =>
                      setEditingQuickReply((prev) =>
                        prev ? { ...prev, title: e.target.value } : null
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              {editingQuickReply.isPix ? (
                <div className="space-y-3 p-3 rounded-lg bg-emerald-50/70 border border-emerald-200">
                  <div>
                    <label className="block text-[11px] font-semibold text-emerald-900 mb-1">
                      Chave Pix (sem crases ``` e sem título)
                    </label>
                    <input
                      type="text"
                      required
                      value={editingQuickReply.content}
                      onChange={(e) =>
                        setEditingQuickReply((prev) =>
                          prev ? { ...prev, content: e.target.value } : null
                        )
                      }
                      className="w-full rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-emerald-900 mb-1">
                        Tipo da chave
                      </label>
                      <select
                        value={editingQuickReply.pixKeyType}
                        onChange={(e) =>
                          setEditingQuickReply((prev) =>
                            prev
                              ? { ...prev, pixKeyType: e.target.value as PixKeyType }
                              : null
                          )
                        }
                        className="w-full rounded-lg border border-emerald-300 bg-white px-2.5 py-2 text-xs text-slate-800"
                      >
                        <option value="AUTO">Detectar automático</option>
                        <option value="CNPJ">CNPJ</option>
                        <option value="CPF">CPF</option>
                        <option value="EMAIL">E-mail</option>
                        <option value="PHONE">Telefone</option>
                        <option value="EVP">Chave aleatória (EVP)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-emerald-900 mb-1">
                        Recebedor (opcional)
                      </label>
                      <input
                        type="text"
                        value={editingQuickReply.pixMerchantName}
                        onChange={(e) =>
                          setEditingQuickReply((prev) =>
                            prev ? { ...prev, pixMerchantName: e.target.value } : null
                          )
                        }
                        placeholder={activeCompany.name}
                        className="w-full rounded-lg border border-emerald-300 bg-white px-2.5 py-2 text-xs text-slate-800"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-emerald-900 mb-1">
                      Formato de envio no WhatsApp
                    </label>
                    <select
                      value={editingQuickReply.pixDeliveryMode}
                      onChange={(e) =>
                        setEditingQuickReply((prev) =>
                          prev
                            ? {
                                ...prev,
                                pixDeliveryMode: e.target.value as PixDeliveryMode,
                              }
                            : null
                        )
                      }
                      className="w-full rounded-lg border border-emerald-300 bg-white px-2.5 py-2 text-xs text-slate-800"
                    >
                      <option value="pix_button">
                        Botão clicável &ldquo;Copiar chave Pix&rdquo; (nativo WhatsApp)
                      </option>
                      <option value="pix_button_and_text">
                        Botão &ldquo;Copiar chave Pix&rdquo; + chave pura sozinha
                      </option>
                      <option value="clean_text">
                        Somente a chave Pix limpa (sem título do atendente)
                      </option>
                    </select>
                  </div>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Conteúdo da mensagem
                    </label>
                    <textarea
                      rows={4}
                      required
                      value={editingQuickReply.content}
                      onChange={(e) =>
                        setEditingQuickReply((prev) =>
                          prev ? { ...prev, content: e.target.value } : null
                        )
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800"
                    />
                  </div>
                  <p className="text-[11px] text-slate-600">
                    <strong>Envio limpo automático:</strong> mensagens rápidas são enviadas sem o nome da empresa/atendente acima do texto.
                  </p>
                </>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingQuickReply(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Salvar alteração
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Editar Modelo de Mensagem */}
      {editingTemplate && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-[14px] border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-[#6D28D9]" />
                <h3 className="font-display font-bold text-sm text-slate-900">
                  Editar modelo — {editingTemplate.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingTemplate(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const content = editingTemplate.content.trim();
                if (!content) {
                  showToast('Digite o texto do modelo antes de salvar.', 'warning');
                  return;
                }
                const targetId = editingTemplate.id;
                const targetName = editingTemplate.name;
                setPendingAutoMsgConfirm({
                  title: `Confirmar alteração do modelo "${targetName}"?`,
                  description:
                    'O texto atualizado ficará disponível imediatamente para todos os usuários desta empresa.',
                  previewText: content,
                  onConfirm: () => {
                    const nextTemplates = templatesDraft.map((t) =>
                      t.id === targetId ? { ...t, content } : t
                    );
                    setTemplatesDraft(nextTemplates);
                    updateActiveCompany((comp) => ({
                      ...comp,
                      templates: nextTemplates,
                    }));
                    logAudit(`Editou modelo de mensagem "${targetName}"`, activeCompany.name);
                    setEditingTemplate(null);
                    showToast('Modelo de mensagem atualizado com sucesso!', 'success');
                  },
                });
              }}
              className="p-5 space-y-3.5"
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Texto do modelo
                </label>
                <textarea
                  rows={4}
                  required
                  value={editingTemplate.content}
                  onChange={(e) =>
                    setEditingTemplate((prev) =>
                      prev ? { ...prev, content: e.target.value } : null
                    )
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800"
                  autoFocus
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingTemplate(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Salvar alteração
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Confirmação de Alteração em Mensagem Automática */}
      {pendingAutoMsgConfirm && (
        <div className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-[14px] border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-full bg-amber-100 text-amber-700 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-display font-bold text-base text-slate-900">
                  {pendingAutoMsgConfirm.title}
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  {pendingAutoMsgConfirm.description}
                </p>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed max-h-44 overflow-y-auto">
              {pendingAutoMsgConfirm.previewText}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setPendingAutoMsgConfirm(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                Voltar e ajustar
              </button>
              <button
                type="button"
                onClick={() => {
                  const fn = pendingAutoMsgConfirm.onConfirm;
                  setPendingAutoMsgConfirm(null);
                  fn();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Confirmar e salvar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

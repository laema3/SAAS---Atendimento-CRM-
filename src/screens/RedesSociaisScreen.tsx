import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Ban,
  Bot,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Crown,
  DollarSign,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Facebook,
  Instagram,
  Kanban,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  Mail,
  Megaphone,
  MessageSquare,
  Plus,
  Power,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Tag,
  Trash2,
  Unlock,
  Users,
  Webhook,
  X,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import { SegmentPicker } from '../components/SegmentPicker';
import { getNicheBlueprint } from '../data/nicheBlueprints';
import {
  disconnectMeta,
  getMetaOAuthUrl,
  getMetaStatus,
  isTrustedOAuthOrigin,
  MetaStatusResponse,
} from '../services/metaApi';
import {
  DEFAULT_PLAN_FEATURES,
  NicheType,
  SCHEDULING_DEFAULT_NICHES,
  WHATSAPP_ORDERS_DEFAULT_NICHES,
  resolveCompanyFeatures,
  SaasCompanyStatus,
  SaasCompanySummary,
  SaasPlanId,
  SaasSegmentItem,
} from '../types/crm';

const PLAN_LABELS: Record<SaasPlanId, { label: string; color: string; defaultPrice: number; defaultUsers: number }> = {
  starter: {
    label: 'Starter',
    color: 'bg-slate-100 text-slate-700 border-slate-200',
    defaultPrice: 147,
    defaultUsers: 5,
  },
  profissional: {
    label: 'Profissional',
    color: 'bg-purple-50 text-[#6D28D9] border-purple-200',
    defaultPrice: 297,
    defaultUsers: 15,
  },
  enterprise: {
    label: 'Enterprise',
    color: 'bg-amber-50 text-amber-800 border-amber-200',
    defaultPrice: 597,
    defaultUsers: 50,
  },
};

const NICHE_LABELS: Record<string, string> = {
  advocacia: 'Advocacia',
  barbearia: 'Barbearia',
  clinica_odontologica: 'Clínica Odontológica',
  clinica_estetica: 'Clínica de Estética',
  salao_beleza: 'Salão de Beleza',
  padaria: 'Padaria',
  lanchonete: 'Lanchonete',
  hamburgueria: 'Hamburgueria',
  supermercado: 'Supermercado',
  academia: 'Academia / Studio',
  profissionais_agendamento: 'Profissionais / Consultório (Com Agendamento)',
  controle_de_pragas: 'Controle de Pragas / Serviços',
  madeireira: 'Madeireira / Materiais',
  outro: 'Outro Segmento / Geral',
};

export const RedesSociaisScreen: React.FC = () => {
  const {
    activeCompany,
    metaStatus,
    refreshMetaStatus,
    setActiveSection,
    logAudit,
    showToast,
    saasCompanies,
    refreshSaasCompanies,
    saasSegments: segments,
    setSaasSegments: setSegments,
    refreshSaasSegments,
    saveSaasCompany,
    toggleSaasCompanyStatus,
    deleteSaasCompany,
    recoverableLocalCompanies,
    restoreCompanyFromLocalCache,
    switchActiveCompanyById,
  } = useCrm();

  const [restoringLocalCompanyId, setRestoringLocalCompanyId] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'empresas_saas' | 'meta_integracao'>('empresas_saas');

  // Meta Integration state
  const [status, setStatus] = useState<MetaStatusResponse | null>(metaStatus);
  const [loading, setLoading] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const metaPopupRef = useRef<Window | null>(null);
  const metaPollTimerRef = useRef<number | null>(null);

  // SaaS Multi-Tenant Panel state
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'todos' | SaasCompanyStatus>('todos');
  const [refreshingSaas, setRefreshingSaas] = useState(false);
  const [switchingCompanyId, setSwitchingCompanyId] = useState<string | null>(null);
  const [togglingStatusId, setTogglingStatusId] = useState<string | null>(null);

  // Create / Edit Company Modal state
  const [companyModalOpen, setCompanyModalOpen] = useState(false);
  const [editingCompanyId, setEditingCompanyId] = useState<string | null>(null);
  const [compName, setCompName] = useState('');
  const [compCnpj, setCompCnpj] = useState('');
  const [compNiche, setCompNiche] = useState<NicheType>('clinica_estetica');
  const [compHasScheduling, setCompHasScheduling] = useState<boolean>(true);
  const [compWhatsappSelfBooking, setCompWhatsappSelfBooking] = useState<boolean>(true);
  const [compPublicBookingLink, setCompPublicBookingLink] = useState<boolean>(true);
  const [compWhatsappOrders, setCompWhatsappOrders] = useState<boolean>(false);
  const [compSocialChannels, setCompSocialChannels] = useState<boolean>(false);
  const [compSocialAiTriage, setCompSocialAiTriage] = useState<boolean>(false);
  const [compSocialKanbanSync, setCompSocialKanbanSync] = useState<boolean>(false);
  const [compMarketingHub, setCompMarketingHub] = useState<boolean>(false);
  const [compPlan, setCompPlan] = useState<SaasPlanId>('profissional');
  const [compStatus, setCompStatus] = useState<SaasCompanyStatus>('ativo');
  const [compPrice, setCompPrice] = useState<number>(297);
  const [compMaxUsers, setCompMaxUsers] = useState<number>(15);
  const [compExpiresAt, setCompExpiresAt] = useState('');
  const [masterName, setMasterName] = useState('');
  const [masterEmail, setMasterEmail] = useState('');
  const [masterPassword, setMasterPassword] = useState('');
  const [masterLinkedCompanyIds, setMasterLinkedCompanyIds] = useState<string[]>([]);
  const [showMasterPassword, setShowMasterPassword] = useState(false);
  const [savingCompany, setSavingCompany] = useState(false);
  const companyModalScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (companyModalOpen) {
      requestAnimationFrame(() => {
        if (companyModalScrollRef.current) {
          companyModalScrollRef.current.scrollTop = 0;
        }
      });
    }
  }, [companyModalOpen, editingCompanyId]);

  const scrollCompanyModalBy = (delta: number) => {
    companyModalScrollRef.current?.scrollBy({
      top: delta,
      behavior: 'smooth',
    });
  };

  const scrollCompanyModalToTop = () => {
    companyModalScrollRef.current?.scrollTo({
      top: 0,
      behavior: 'smooth',
    });
  };

  // Delete Confirmation Modal state
  const [companyToDelete, setCompanyToDelete] = useState<SaasCompanySummary | null>(null);
  const [deletingCompany, setDeletingCompany] = useState(false);

  // Custom Segments / Niches modal & inline creation/editing state
  const [segmentsModalOpen, setSegmentsModalOpen] = useState(false);
  const [newSegmentLabel, setNewSegmentLabel] = useState('');
  const [newSegmentHasScheduling, setNewSegmentHasScheduling] = useState(true);
  const [editingSegmentId, setEditingSegmentId] = useState<string | null>(null);
  const [editingSegmentLabel, setEditingSegmentLabel] = useState('');
  const [inlineNewSegmentOpen, setInlineNewSegmentOpen] = useState(false);
  const [inlineNewSegmentLabel, setInlineNewSegmentLabel] = useState('');
  const [inlineNewSegmentHasScheduling, setInlineNewSegmentHasScheduling] = useState(true);
  const [savingSegment, setSavingSegment] = useState(false);

  const loadSegments = refreshSaasSegments;

  const handleSelectCompanyNiche = (nextNiche: NicheType) => {
    setCompNiche(nextNiche);
    const bp = getNicheBlueprint(nextNiche);
    const seg = segments.find((s) => s.id === nextNiche);
    const nextSched =
      bp !== null
        ? bp.defaultFeatures.scheduling
        : seg && typeof seg.hasScheduling === 'boolean'
        ? seg.hasScheduling
        : SCHEDULING_DEFAULT_NICHES.has(nextNiche);
    const nextOrders =
      bp !== null
        ? bp.defaultFeatures.whatsappOrders
        : seg && typeof seg.hasWhatsappOrders === 'boolean'
        ? seg.hasWhatsappOrders
        : WHATSAPP_ORDERS_DEFAULT_NICHES.has(nextNiche);

    setCompHasScheduling(nextSched);
    if (nextSched) {
      setCompWhatsappSelfBooking(
        bp ? bp.defaultFeatures.whatsappSelfBooking : DEFAULT_PLAN_FEATURES[compPlan].whatsappSelfBooking
      );
      setCompPublicBookingLink(
        bp ? bp.defaultFeatures.publicBookingLink : DEFAULT_PLAN_FEATURES[compPlan].publicBookingLink
      );
    } else {
      setCompWhatsappSelfBooking(false);
      setCompPublicBookingLink(false);
    }
    setCompWhatsappOrders(nextOrders);
  };

  const handleToggleCompanySchedulingChoice = async (useScheduling: boolean) => {
    setCompHasScheduling(useScheduling);
    if (!useScheduling) {
      setCompWhatsappSelfBooking(false);
      setCompPublicBookingLink(false);
    }
    const seg = segments.find((s) => s.id === compNiche);
    if (seg && seg.hasScheduling !== useScheduling) {
      try {
        const res = await fetch('/api/saas/segments', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'LaemaCRM',
          },
          body: JSON.stringify({
            id: seg.id,
            label: seg.label,
            hasScheduling: useScheduling,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          segments?: SaasSegmentItem[];
        };
        if (res.ok && data.ok && Array.isArray(data.segments)) {
          setSegments(data.segments);
          if (useScheduling) {
            showToast(
              `Categoria "${seg.label}" vinculada automaticamente ao sistema de Agendamento (08:00 às 18:00)!`,
              'success'
            );
          }
        }
      } catch {
        // ignore transient network error; saveSaasCompany also syncs hasScheduling
      }
    }
  };

  const handleCreateSegment = async (
    labelToCreate: string,
    selectAfter = false,
    hasSchedulingFlag = true
  ) => {
    const trimmed = labelToCreate.trim();
    if (!trimmed) {
      showToast('Digite o nome do segmento para cadastrar.', 'warning');
      return;
    }
    setSavingSegment(true);
    try {
      const res = await fetch('/api/saas/segments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'LaemaCRM',
        },
        body: JSON.stringify({ label: trimmed, hasScheduling: hasSchedulingFlag }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        segments?: SaasSegmentItem[];
        created?: SaasSegmentItem;
        error?: string;
      };
      if (res.ok && data.ok && Array.isArray(data.segments)) {
        setSegments(data.segments);
        if (selectAfter && data.created) {
          setCompNiche(data.created.id);
          setCompHasScheduling(Boolean(data.created.hasScheduling));
          setInlineNewSegmentOpen(false);
          setInlineNewSegmentLabel('');
        } else {
          setNewSegmentLabel('');
        }
        showToast(
          hasSchedulingFlag
            ? `Categoria "${trimmed}" cadastrada e vinculada ao Agendamento!`
            : `Categoria "${trimmed}" cadastrada com sucesso!`,
          'success'
        );
      } else {
        showToast(data.error || 'Não foi possível salvar o segmento.', 'warning');
      }
    } catch {
      showToast('Erro de conexão ao salvar segmento.', 'warning');
    } finally {
      setSavingSegment(false);
    }
  };

  const handleToggleSegmentScheduling = async (seg: SaasSegmentItem) => {
    const nextVal = !seg.hasScheduling;
    try {
      const res = await fetch('/api/saas/segments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'LaemaCRM',
        },
        body: JSON.stringify({
          id: seg.id,
          label: seg.label,
          hasScheduling: nextVal,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; segments?: SaasSegmentItem[] };
      if (res.ok && data.ok && Array.isArray(data.segments)) {
        setSegments(data.segments);
        if (compNiche === seg.id) {
          setCompHasScheduling(nextVal);
        }
        showToast(
          nextVal
            ? `Categoria "${seg.label}" vinculada ao Agendamento!`
            : `Agendamento desvinculado da categoria "${seg.label}".`,
          'info'
        );
      }
    } catch {
      showToast('Erro ao atualizar vínculo de agendamento.', 'warning');
    }
  };

  const handleDeleteSegment = async (segId: string) => {
    try {
      const res = await fetch(`/api/saas/segments/${encodeURIComponent(segId)}`, {
        method: 'DELETE',
        headers: {
          'X-Requested-With': 'LaemaCRM',
        },
      });
      const data = (await res.json()) as {
        ok?: boolean;
        segments?: SaasSegmentItem[];
        error?: string;
      };
      if (res.ok && Array.isArray(data.segments)) {
        setSegments(data.segments);
        showToast('Segmento removido.', 'info');
      } else {
        showToast(data.error || 'Não foi possível remover o segmento.', 'warning');
      }
    } catch {
      showToast('Erro ao remover segmento.', 'warning');
    }
  };

  const handleRenameSegment = async (seg: SaasSegmentItem) => {
    const trimmed = editingSegmentLabel.trim();
    if (!trimmed) {
      showToast('Informe o novo nome do segmento.', 'warning');
      return;
    }
    setSavingSegment(true);
    try {
      const res = await fetch('/api/saas/segments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'LaemaCRM',
        },
        body: JSON.stringify({
          id: seg.id,
          label: trimmed,
          hasScheduling: Boolean(seg.hasScheduling),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        segments?: SaasSegmentItem[];
        error?: string;
      };
      if (res.ok && data.ok && Array.isArray(data.segments)) {
        setSegments(data.segments);
        setEditingSegmentId(null);
        setEditingSegmentLabel('');
        showToast(`Segmento atualizado para "${trimmed}".`, 'success');
      } else {
        showToast(data.error || 'Não foi possível renomear o segmento.', 'warning');
      }
    } catch {
      showToast('Erro ao atualizar segmento.', 'warning');
    } finally {
      setSavingSegment(false);
    }
  };

  const getSegmentLabel = (nicheId: string): string => {
    const found = segments.find((s) => s.id === nicheId);
    if (found) return found.label;
    return NICHE_LABELS[nicheId] || nicheId || 'Outro Segmento / Geral';
  };

  const isSegmentLinkedToScheduling = (nicheId: string): boolean => {
    const found = segments.find((s) => s.id === nicheId);
    return Boolean(found?.hasScheduling);
  };

  useEffect(() => {
    if (metaStatus) setStatus(metaStatus);
  }, [metaStatus]);

  const oauthCallbacksRef = useRef({
    logAudit,
    refreshMetaStatus,
    showToast,
  });
  oauthCallbacksRef.current = {
    logAudit,
    refreshMetaStatus,
    showToast,
  };

  useEffect(() => {
    void refreshSaasCompanies();
    void loadSegments();
    // Load once on mount; manual refresh button and mutations trigger updates explicitly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const snap = await getMetaStatus();
        if (active) setStatus(snap);
      } catch {
        // Ignore transient status fetch error
      }
    };
    void load();

    const stopMetaPolling = () => {
      if (metaPollTimerRef.current !== null) {
        window.clearInterval(metaPollTimerRef.current);
        metaPollTimerRef.current = null;
      }
    };

    const handlePopupMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!metaPopupRef.current || event.source !== metaPopupRef.current) return;
      if (event.data?.type === 'META_OAUTH_SUCCESS') {
        stopMetaPolling();
        metaPopupRef.current = null;
        setLoading(false);
        oauthCallbacksRef.current.showToast(
          'Instagram e Facebook conectados com sucesso!',
          'success'
        );
        oauthCallbacksRef.current.logAudit(
          'Conectou canais Meta (Instagram/Facebook)',
          'Meta Graph API'
        );
        void oauthCallbacksRef.current.refreshMetaStatus();
        void load();
      } else if (event.data?.type === 'META_OAUTH_ERROR') {
        stopMetaPolling();
        metaPopupRef.current = null;
        setLoading(false);
        oauthCallbacksRef.current.showToast(
          typeof event.data?.error === 'string'
            ? event.data.error
            : 'Não foi possível concluir a autenticação com a Meta.',
          'warning'
        );
        void load();
      }
    };

    window.addEventListener('message', handlePopupMessage);
    return () => {
      active = false;
      window.removeEventListener('message', handlePopupMessage);
      stopMetaPolling();
    };
  }, []);

  const handleRefreshSaas = async () => {
    setRefreshingSaas(true);
    await refreshSaasCompanies();
    setRefreshingSaas(false);
    showToast('Lista de empresas atualizada.', 'info');
  };

  const openNewCompanyModal = () => {
    setEditingCompanyId(null);
    setCompName('');
    setCompCnpj('');
    const defaultSeg = segments[0] || {
      id: 'advocacia',
      hasScheduling: true,
      hasWhatsappOrders: false,
    };
    setCompNiche(defaultSeg.id);
    const bp = getNicheBlueprint(defaultSeg.id);
    const initialScheduling = bp
      ? bp.defaultFeatures.scheduling
      : Boolean(defaultSeg.hasScheduling ?? true);
    const initialOrders = bp
      ? bp.defaultFeatures.whatsappOrders
      : Boolean(defaultSeg.hasWhatsappOrders ?? WHATSAPP_ORDERS_DEFAULT_NICHES.has(defaultSeg.id));
    setCompHasScheduling(initialScheduling);
    setCompWhatsappOrders(initialOrders);
    const defaultPlan: SaasPlanId = 'profissional';
    setCompPlan(defaultPlan);
    setCompWhatsappSelfBooking(
      initialScheduling &&
        (bp ? bp.defaultFeatures.whatsappSelfBooking : DEFAULT_PLAN_FEATURES[defaultPlan].whatsappSelfBooking)
    );
    setCompPublicBookingLink(
      initialScheduling &&
        (bp ? bp.defaultFeatures.publicBookingLink : DEFAULT_PLAN_FEATURES[defaultPlan].publicBookingLink)
    );
    setCompSocialChannels(DEFAULT_PLAN_FEATURES[defaultPlan].socialChannels);
    setCompSocialAiTriage(DEFAULT_PLAN_FEATURES[defaultPlan].socialAiTriage);
    setCompSocialKanbanSync(DEFAULT_PLAN_FEATURES[defaultPlan].socialKanbanSync);
    setCompMarketingHub(DEFAULT_PLAN_FEATURES[defaultPlan].marketingHub);
    setCompStatus('ativo');
    setCompPrice(297);
    setCompMaxUsers(15);
    setCompExpiresAt('');
    setMasterName('');
    setMasterEmail('');
    setMasterPassword('123456');
    setMasterLinkedCompanyIds([]);
    setShowMasterPassword(true);
    setCompanyModalOpen(true);
  };

  const openEditCompanyModal = (comp: SaasCompanySummary) => {
    setEditingCompanyId(comp.id);
    setCompName(comp.name);
    setCompCnpj(comp.cnpj || '');
    const targetNiche = comp.niche || 'outro';
    setCompNiche(targetNiche);
    const seg = segments.find((s) => s.id === targetNiche);
    const resolvedFeatures = resolveCompanyFeatures({
      id: comp.id,
      niche: targetNiche,
      hasScheduling:
        typeof comp.hasScheduling === 'boolean'
          ? comp.hasScheduling
          : Boolean(seg?.hasScheduling),
      enabledFeatures: comp.enabledFeatures,
    });
    setCompHasScheduling(resolvedFeatures.scheduling);
    setCompWhatsappSelfBooking(resolvedFeatures.whatsappSelfBooking);
    setCompPublicBookingLink(resolvedFeatures.publicBookingLink);
    setCompWhatsappOrders(resolvedFeatures.whatsappOrders);
    setCompSocialChannels(resolvedFeatures.socialChannels);
    setCompSocialAiTriage(resolvedFeatures.socialAiTriage);
    setCompSocialKanbanSync(resolvedFeatures.socialKanbanSync);
    setCompMarketingHub(resolvedFeatures.marketingHub);
    setCompPlan(comp.plan || 'profissional');
    setCompStatus(comp.status || 'ativo');
    setCompPrice(comp.monthlyPrice ?? PLAN_LABELS[comp.plan || 'profissional'].defaultPrice);
    setCompMaxUsers(comp.maxUsers ?? PLAN_LABELS[comp.plan || 'profissional'].defaultUsers);
    setCompExpiresAt(comp.expiresAt || '');
    setMasterName(comp.masterName || '');
    setMasterEmail(comp.masterEmail || '');
    setMasterPassword('');
    setMasterLinkedCompanyIds(
      Array.isArray(comp.masterLinkedCompanyIds) ? comp.masterLinkedCompanyIds : []
    );
    setShowMasterPassword(false);
    setCompanyModalOpen(true);
  };

  const handleToggleMasterLinkedCompany = (companyId: string) => {
    setMasterLinkedCompanyIds((prev) =>
      prev.includes(companyId)
        ? prev.filter((id) => id !== companyId)
        : [...prev, companyId]
    );
  };

  const applyPlanFeatureDefaults = (plan: SaasPlanId) => {
    const preset = DEFAULT_PLAN_FEATURES[plan];
    setCompWhatsappSelfBooking(compHasScheduling && preset.whatsappSelfBooking);
    setCompPublicBookingLink(compHasScheduling && preset.publicBookingLink);
    setCompSocialChannels(preset.socialChannels);
    setCompSocialAiTriage(preset.socialAiTriage);
    setCompSocialKanbanSync(preset.socialKanbanSync);
    setCompMarketingHub(preset.marketingHub);
  };

  const handlePlanChange = (nextPlan: SaasPlanId) => {
    setCompPlan(nextPlan);
    if (!editingCompanyId) {
      setCompPrice(PLAN_LABELS[nextPlan].defaultPrice);
      setCompMaxUsers(PLAN_LABELS[nextPlan].defaultUsers);
      applyPlanFeatureDefaults(nextPlan);
    }
  };

  const handleSaveCompanySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!compName.trim()) {
      showToast('Informe o nome da empresa cliente.', 'warning');
      return;
    }
    if (!masterEmail.trim()) {
      showToast('Informe o e-mail de login do usuário Master.', 'warning');
      return;
    }
    if (!editingCompanyId && !masterPassword.trim()) {
      showToast('Defina uma senha inicial para o usuário Master.', 'warning');
      return;
    }
    if (masterPassword.trim().length > 0 && masterPassword.trim().length < 4) {
      showToast('A nova senha deve ter pelo menos 4 caracteres.', 'warning');
      return;
    }

    setSavingCompany(true);
    const res = await saveSaasCompany({
      id: editingCompanyId || undefined,
      name: compName.trim(),
      cnpj: compCnpj.trim(),
      niche: compNiche,
      hasScheduling: compHasScheduling,
      enabledFeatures: {
        scheduling: compHasScheduling,
        whatsappSelfBooking: compHasScheduling && compWhatsappSelfBooking,
        publicBookingLink: compHasScheduling && compPublicBookingLink,
        whatsappOrders: compWhatsappOrders,
        socialChannels: compSocialChannels,
        socialAiTriage: compSocialChannels && compSocialAiTriage,
        socialKanbanSync: compSocialChannels && compSocialKanbanSync,
        marketingHub: compMarketingHub,
      },
      plan: compPlan,
      status: compStatus,
      monthlyPrice: Number(compPrice) || 0,
      maxUsers: Number(compMaxUsers) || 10,
      expiresAt: compExpiresAt.trim() || undefined,
      masterName: masterName.trim() || `Admin ${compName.trim()}`,
      masterEmail: masterEmail.trim().toLowerCase(),
      masterPassword: masterPassword.trim() || undefined,
      masterLinkedCompanyIds: masterLinkedCompanyIds.filter(
        (cid) => cid && cid !== editingCompanyId && cid !== 'laema'
      ),
    });
    setSavingCompany(false);

    if (res.ok) {
      void loadSegments();
      setCompanyModalOpen(false);
      showToast(
        editingCompanyId
          ? masterPassword.trim()
            ? `Dados e nova senha de "${compName.trim()}" salvos com sucesso!`
            : `Dados de "${compName.trim()}" atualizados com sucesso!`
          : `Empresa "${compName.trim()}" cadastrada com sucesso!`,
        'success'
      );
      logAudit(
        editingCompanyId
          ? `Editou empresa SaaS: ${compName.trim()}`
          : `Cadastrou nova empresa SaaS: ${compName.trim()}`,
        'Painel Super Admin'
      );
    } else {
      showToast(
        res.error || 'Não foi possível salvar os dados da empresa.',
        'warning'
      );
    }
  };

  const handleToggleStatus = async (comp: SaasCompanySummary) => {
    const nextStatus: SaasCompanyStatus = comp.status === 'ativo' ? 'bloqueado' : 'ativo';
    setTogglingStatusId(comp.id);
    await toggleSaasCompanyStatus(comp.id, nextStatus);
    setTogglingStatusId(null);
  };

  const handleAccessCompanyWorkspace = async (comp: SaasCompanySummary) => {
    setSwitchingCompanyId(comp.id);
    const ok = await switchActiveCompanyById(comp.id);
    setSwitchingCompanyId(null);
    if (ok) {
      setActiveSection('painel');
    }
  };

  const handleConfirmDeleteCompany = async () => {
    if (!companyToDelete) return;
    setDeletingCompany(true);
    const ok = await deleteSaasCompany(companyToDelete.id);
    setDeletingCompany(false);
    if (ok) {
      setCompanyToDelete(null);
    }
  };

  // Filtered SaaS companies & KPIs
  const filteredCompanies = useMemo(() => {
    return saasCompanies.filter((c) => {
      if (statusFilter !== 'todos' && c.status !== statusFilter) return false;
      if (!searchTerm.trim()) return true;
      const q = searchTerm.toLowerCase();
      return (
        c.name.toLowerCase().includes(q) ||
        c.cnpj.toLowerCase().includes(q) ||
        c.masterEmail.toLowerCase().includes(q) ||
        c.masterName.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q)
      );
    });
  }, [saasCompanies, searchTerm, statusFilter]);

  const saasKpis = useMemo(() => {
    const total = saasCompanies.length;
    const active = saasCompanies.filter((c) => c.status === 'ativo').length;
    const blocked = saasCompanies.filter((c) => c.status === 'bloqueado').length;
    const totalUsers = saasCompanies.reduce((acc, c) => acc + (c.usersCount || 0), 0);
    const mrr = saasCompanies
      .filter((c) => c.status === 'ativo')
      .reduce((acc, c) => acc + (Number(c.monthlyPrice) || 0), 0);
    return { total, active, blocked, totalUsers, mrr };
  }, [saasCompanies]);

  const handleConnectMeta = async () => {
    setLoading(true);
    try {
      const res = await getMetaOAuthUrl(activeCompany.id);
      if (!res.ok || !res.url) {
        setLoading(false);
        showToast(
          res.error ||
            'Configure META_APP_ID e META_APP_SECRET nos Segredos para iniciar a conexão.',
          'warning'
        );
        return;
      }

      const popup = window.open(
        res.url,
        'laema_meta_oauth',
        'width=620,height=720,noopener=no,noreferrer=no'
      );
      if (!popup) {
        setLoading(false);
        showToast(
          'Pop-up bloqueado pelo navegador. Libere pop-ups para este site e clique novamente.',
          'warning'
        );
        return;
      }

      metaPopupRef.current = popup;
      if (metaPollTimerRef.current !== null) {
        window.clearInterval(metaPollTimerRef.current);
      }
      metaPollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        if (metaPollTimerRef.current !== null) {
          window.clearInterval(metaPollTimerRef.current);
          metaPollTimerRef.current = null;
        }
        metaPopupRef.current = null;
        setLoading(false);
        await refreshMetaStatus();
        try {
          const snap = await getMetaStatus(activeCompany.id);
          setStatus(snap);
        } catch {}
      }, 500);
    } catch {
      setLoading(false);
      showToast('Erro ao iniciar conexão OAuth com a Meta.', 'warning');
    }
  };

  const handleDisconnect = async () => {
    setLoading(true);
    try {
      const res = await disconnectMeta(activeCompany.id);
      if (res.ok && res.status) {
        setStatus(res.status);
        await refreshMetaStatus();
        logAudit('Desconectou canais Meta (Instagram/Facebook)', 'Meta Graph API');
        showToast('Instagram e Facebook desconectados.', 'info');
      } else {
        showToast(res.error || 'Erro ao desconectar Meta.', 'warning');
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Erro ao desconectar Meta.',
        'warning'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      showToast('Copiado para a área de transferência.', 'success');
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2200);
    } catch {
      showToast('Não foi possível copiar automaticamente.', 'warning');
    }
  };

  const fbConnected = Boolean(status?.facebook.connected);
  const igConnected = Boolean(status?.instagram.connected);
  const anyConnected = fbConnected || igConnected;

  const fallbackOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';
  const webhookUrl =
    status?.webhookUrl || `${fallbackOrigin}/api/meta/webhook`;
  const oauthCallbackUrl =
    status?.oauthCallbackUrl || `${fallbackOrigin}/api/meta/oauth/callback`;

  return (
    <div className="p-4 lg:p-6 max-w-[1440px] mx-auto space-y-6">
      {/* Top Banner & Navigation Tabs */}
      <div className="bg-white border border-slate-200/80 rounded-[16px] p-5 shadow-2xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-[#6D28D9] text-white flex items-center justify-center shrink-0 shadow-sm">
              <Crown className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display text-xl font-bold text-slate-900">
                  Painel Super Admin · Laema SaaS Multi-Empresas
                </h2>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-purple-100 text-[#6D28D9] border border-purple-200">
                  DONO DO SAAS
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Cadastre empresas clientes, crie usuários Master, gerencie planos/bloqueios e acesse qualquer ambiente com isolamento 100% independente no PostgreSQL e no WhatsApp.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('empresas_saas')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors ${
                activeTab === 'empresas_saas'
                  ? 'bg-[#6D28D9] text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Building2 className="w-4 h-4" />
              Empresas Clientes ({saasCompanies.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('meta_integracao')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors ${
                activeTab === 'meta_integracao'
                  ? 'bg-[#6D28D9] text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Instagram className="w-4 h-4" />
              Instagram & Facebook (Meta)
            </button>
          </div>
        </div>
      </div>

      {activeTab === 'empresas_saas' ? (
        <div className="space-y-6">
          {/* SaaS KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white border border-slate-200/80 rounded-[14px] p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
                <span>Total de Empresas</span>
                <Building2 className="w-4 h-4 text-[#6D28D9]" />
              </div>
              <div className="font-display text-2xl font-bold text-slate-900 tabular-nums">
                {saasKpis.total}
              </div>
              <div className="text-[11px] text-slate-400">
                Ambientes isolados por companyId
              </div>
            </div>

            <div className="bg-white border border-slate-200/80 rounded-[14px] p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
                <span>Empresas Ativas</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="font-display text-2xl font-bold text-emerald-700 tabular-nums">
                {saasKpis.active}
              </div>
              <div className="text-[11px] text-slate-400">
                Acesso e WhatsApp liberados
              </div>
            </div>

            <div className="bg-white border border-slate-200/80 rounded-[14px] p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
                <span>Empresas Bloqueadas</span>
                <Ban className="w-4 h-4 text-red-600" />
              </div>
              <div className="font-display text-2xl font-bold text-red-600 tabular-nums">
                {saasKpis.blocked}
              </div>
              <div className="text-[11px] text-slate-400">
                Login suspenso automaticamente
              </div>
            </div>

            <div className="bg-white border border-slate-200/80 rounded-[14px] p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
                <span>Total de Usuários</span>
                <Users className="w-4 h-4 text-blue-600" />
              </div>
              <div className="font-display text-2xl font-bold text-slate-900 tabular-nums">
                {saasKpis.totalUsers}
              </div>
              <div className="text-[11px] text-slate-400">
                Login inteligente multi-empresa
              </div>
            </div>

            <div className="bg-white border border-slate-200/80 rounded-[14px] p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
                <span>Receita Mensal (MRR)</span>
                <DollarSign className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="font-display text-2xl font-bold text-slate-900 tabular-nums">
                R$ {saasKpis.mrr.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </div>
              <div className="text-[11px] text-slate-400">
                Soma dos planos ativos
              </div>
            </div>
          </div>

          {/* Action Bar: Search, Filter & Add New Company */}
          <div className="bg-white border border-slate-200/80 rounded-[14px] p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-1 flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[240px] max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Buscar por nome da empresa, CNPJ, e-mail do Master..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-[#F8F9FB] text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/20 focus:border-[#6D28D9]"
                />
              </div>

              <div className="inline-flex rounded-xl border border-slate-200 bg-[#F8F9FB] p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setStatusFilter('todos')}
                  className={`px-3 py-1.5 rounded-lg transition-colors ${
                    statusFilter === 'todos'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Todas ({saasCompanies.length})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('ativo')}
                  className={`px-3 py-1.5 rounded-lg transition-colors ${
                    statusFilter === 'ativo'
                      ? 'bg-emerald-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Ativas ({saasKpis.active})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('bloqueado')}
                  className={`px-3 py-1.5 rounded-lg transition-colors ${
                    statusFilter === 'bloqueado'
                      ? 'bg-red-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Bloqueadas ({saasKpis.blocked})
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={refreshingSaas}
                onClick={() => void handleRefreshSaas()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingSaas ? 'animate-spin' : ''}`} />
                Atualizar
              </button>
              <button
                type="button"
                onClick={() => setSegmentsModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-purple-200 bg-purple-50 hover:bg-purple-100 text-[#6D28D9] text-xs sm:text-sm font-semibold transition-colors"
              >
                <Tag className="w-4 h-4" />
                Cadastrar Segmentos ({segments.length})
              </button>
              <button
                type="button"
                onClick={openNewCompanyModal}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs sm:text-sm font-semibold shadow-sm transition-colors"
              >
                <Plus className="w-4 h-4" />
                Cadastrar Nova Empresa Cliente
              </button>
            </div>
          </div>

          {/* Recoverable Companies from Browser Cache Banner */}
          {recoverableLocalCompanies.length > 0 && (
            <div className="space-y-2">
              {recoverableLocalCompanies.map((rec) => (
                <div
                  key={rec.id}
                  className="bg-amber-50/90 border border-amber-300 rounded-[14px] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs"
                >
                  <div className="flex items-start gap-3">
                    <div className="p-2 bg-amber-100 rounded-lg text-amber-800 shrink-0 mt-0.5">
                      <Sparkles className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm">
                          {rec.name}
                        </span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-200 text-amber-900">
                          Detectada no cache do seu navegador
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Identificamos os dados salvos desta empresa com{' '}
                        <strong>{rec.usersCount} usuário(s)</strong> e{' '}
                        <strong>{rec.sectorsCount} setor(es)</strong> configurados antes da exclusão.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={restoringLocalCompanyId === rec.id}
                    onClick={async () => {
                      setRestoringLocalCompanyId(rec.id);
                      await restoreCompanyFromLocalCache(rec.id);
                      setRestoringLocalCompanyId(null);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap shadow-sm transition-colors shrink-0 disabled:opacity-50 cursor-pointer"
                  >
                    {restoringLocalCompanyId === rec.id ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Restaurando empresa...
                      </>
                    ) : (
                      <>
                        <RefreshCw className="w-3.5 h-3.5" />
                        Restaurar Empresa Agora
                      </>
                    )}
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Companies List */}
          <div className="space-y-3">
            {filteredCompanies.length === 0 ? (
              <div className="bg-white border border-slate-200/80 rounded-[14px] p-10 text-center space-y-3">
                <Building2 className="w-10 h-10 text-slate-300 mx-auto" />
                <div className="text-sm font-semibold text-slate-800">
                  Nenhuma empresa encontrada
                </div>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Clique em &ldquo;Cadastrar Nova Empresa Cliente&rdquo; para criar um ambiente isolado com banco de dados próprio, QR Code do WhatsApp exclusivo e usuário Master.
                </p>
              </div>
            ) : (
              filteredCompanies.map((comp) => {
                const isCurrentActive = activeCompany.id === comp.id;
                const isPrimaryOwner = comp.id === 'laema';
                const planMeta = PLAN_LABELS[comp.plan || 'profissional'] || PLAN_LABELS.profissional;
                const waConnected = comp.whatsappStatus === 'conectado';

                return (
                  <div
                    key={comp.id}
                    className={`bg-white border rounded-[14px] p-5 transition-all ${
                      isCurrentActive
                        ? 'border-[#6D28D9] ring-2 ring-[#6D28D9]/15'
                        : comp.status === 'bloqueado'
                        ? 'border-red-200 bg-red-50/20'
                        : 'border-slate-200/80 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      {/* Left: Company Info */}
                      <div className="space-y-2 min-w-0 flex-1">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <h3 className="font-display font-bold text-base text-slate-900">
                            {comp.name}
                          </h3>

                          {isPrimaryOwner && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-100 text-[#6D28D9] border border-purple-200">
                              MATRIZ / DONO DO SAAS
                            </span>
                          )}

                          {isCurrentActive && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                              AMBIENTE ABERTO AGORA
                            </span>
                          )}

                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold border ${
                              comp.status === 'ativo'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-red-50 text-red-700 border-red-200'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                comp.status === 'ativo' ? 'bg-emerald-500' : 'bg-red-500'
                              }`}
                            />
                            {comp.status === 'ativo' ? 'Ativo' : 'Bloqueado'}
                          </span>

                          <span
                            className={`px-2.5 py-0.5 rounded-md text-xs font-semibold border ${planMeta.color}`}
                          >
                            Plano {planMeta.label}
                          </span>

                          {(comp.hasScheduling || isSegmentLinkedToScheduling(comp.niche)) && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold bg-sky-50 text-sky-700 border border-sky-200">
                              <Calendar className="w-3.5 h-3.5" />
                              Agendamento
                            </span>
                          )}

                          {resolveCompanyFeatures(comp).whatsappSelfBooking && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <MessageSquare className="w-3.5 h-3.5" />
                              Autoagenda WhatsApp
                            </span>
                          )}

                          {resolveCompanyFeatures(comp).publicBookingLink && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold bg-teal-50 text-teal-700 border border-teal-200">
                              <Link2 className="w-3.5 h-3.5" />
                              Link Agendamento
                            </span>
                          )}

                          {resolveCompanyFeatures(comp).whatsappOrders && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                              <ShoppingBag className="w-3.5 h-3.5" />
                              Pedidos WhatsApp
                            </span>
                          )}

                          {resolveCompanyFeatures(comp).socialChannels && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold bg-pink-50 text-[#E1306C] border border-pink-200">
                              <Instagram className="w-3.5 h-3.5" />
                              Redes Sociais
                            </span>
                          )}

                          {resolveCompanyFeatures(comp).socialAiTriage && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold bg-purple-50 text-[#6D28D9] border border-purple-200">
                              <Bot className="w-3.5 h-3.5" />
                              IA Social
                            </span>
                          )}

                          {resolveCompanyFeatures(comp).socialKanbanSync && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                              <Kanban className="w-3.5 h-3.5" />
                              Kanban Social
                            </span>
                          )}

                          {resolveCompanyFeatures(comp).marketingHub && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold bg-violet-50 text-[#7C3AED] border border-violet-200">
                              <Megaphone className="w-3.5 h-3.5" />
                              Marketing & Campanhas
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 pt-1 text-xs">
                          <div className="bg-[#F8F9FB] rounded-xl p-2.5 border border-slate-100">
                            <div className="text-[11px] text-slate-400 font-medium">
                              Usuário Master (Login do Cliente)
                            </div>
                            <div className="font-semibold text-slate-800 truncate mt-0.5">
                              {comp.masterName || 'Administrador'}
                            </div>
                            <div className="text-slate-600 font-mono text-[11px] truncate flex items-center gap-1 mt-0.5">
                              <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                              <span className="truncate">{comp.masterEmail}</span>
                            </div>
                          </div>

                          <div className="bg-[#F8F9FB] rounded-xl p-2.5 border border-slate-100">
                            <div className="text-[11px] text-slate-400 font-medium">
                              Sessão WhatsApp Isolada
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <Smartphone
                                className={`w-3.5 h-3.5 ${
                                  waConnected ? 'text-emerald-600' : 'text-slate-400'
                                }`}
                              />
                              <span
                                className={`font-semibold ${
                                  waConnected ? 'text-emerald-700' : 'text-slate-600'
                                }`}
                              >
                                {waConnected ? 'Conectado' : 'Aguardando QR Code'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 truncate mt-0.5">
                              {comp.whatsappNumber || 'Sem número vinculado'}
                            </div>
                          </div>

                          <div className="bg-[#F8F9FB] rounded-xl p-2.5 border border-slate-100">
                            <div className="text-[11px] text-slate-400 font-medium">
                              Usuários & Mensalidade
                            </div>
                            <div className="font-semibold text-slate-800 mt-0.5">
                              {comp.usersCount || 1} / {comp.maxUsers || 10} usuários
                            </div>
                            <div className="text-[11px] text-emerald-700 font-semibold mt-0.5">
                              R$ {(Number(comp.monthlyPrice) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}/mês
                            </div>
                          </div>

                          <div className="bg-[#F8F9FB] rounded-xl p-2.5 border border-slate-100">
                            <div className="text-[11px] text-slate-400 font-medium">
                              ID Isolado & Segmento
                            </div>
                            <div className="font-mono text-[11px] text-slate-700 truncate mt-0.5">
                              ID: {comp.id}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate mt-0.5">
                              {getSegmentLabel(comp.niche)}
                              {comp.cnpj ? ` · ${comp.cnpj}` : ''}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Right: Actions */}
                      <div className="flex flex-wrap lg:flex-col items-stretch justify-end gap-2 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-slate-100">
                        <button
                          type="button"
                          disabled={switchingCompanyId === comp.id}
                          onClick={() => void handleAccessCompanyWorkspace(comp)}
                          className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                            isCurrentActive
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              : 'bg-[#6D28D9] hover:bg-[#5B21B6] text-white'
                          }`}
                        >
                          {switchingCompanyId === comp.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          )}
                          {isCurrentActive ? 'Ir para o Painel' : 'Acessar Ambiente'}
                        </button>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditCompanyModal(comp)}
                            className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Editar
                          </button>

                          {!isPrimaryOwner && (
                            <>
                              <button
                                type="button"
                                disabled={togglingStatusId === comp.id}
                                onClick={() => void handleToggleStatus(comp)}
                                className={`inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                                  comp.status === 'ativo'
                                    ? 'border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800'
                                    : 'border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                                }`}
                                title={
                                  comp.status === 'ativo'
                                    ? 'Bloquear acesso desta empresa'
                                    : 'Desbloquear acesso desta empresa'
                                }
                              >
                                {togglingStatusId === comp.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : comp.status === 'ativo' ? (
                                  <Lock className="w-3.5 h-3.5" />
                                ) : (
                                  <Unlock className="w-3.5 h-3.5" />
                                )}
                                {comp.status === 'ativo' ? 'Bloquear' : 'Ativar'}
                              </button>

                              <button
                                type="button"
                                onClick={() => setCompanyToDelete(comp)}
                                className="inline-flex items-center justify-center p-1.5 rounded-xl border border-red-200 bg-white hover:bg-red-50 text-red-600 transition-colors"
                                title="Excluir empresa cliente"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        /* Tab 2: Existing Meta (Instagram & Facebook) Integration */
        <div className="space-y-6">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                Instagram e Facebook (Meta)
              </h2>
              <p className="text-sm text-slate-500 mt-0.5">
                Integre Instagram Direct e Facebook Messenger à mesma Caixa de entrada do WhatsApp via API oficial da Meta.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {anyConnected && (
                <button
                  type="button"
                  onClick={() => setActiveSection('caixa')}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-[10px] border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium whitespace-nowrap"
                >
                  <MessageSquare className="w-4 h-4 text-emerald-600" />
                  Abrir Caixa de entrada
                </button>
              )}
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleConnectMeta()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-sm font-medium whitespace-nowrap"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Link2 className="w-4 h-4" />
                )}
                {anyConnected
                  ? 'Reconectar conta Meta'
                  : 'Conectar Instagram e Facebook'}
              </button>
              {anyConnected && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleDisconnect()}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-[10px] border border-slate-300 bg-white text-red-700 hover:bg-red-50 disabled:opacity-60 text-sm font-medium whitespace-nowrap"
                >
                  <Power className="w-4 h-4" />
                  Desconectar
                </button>
              )}
            </div>
          </div>

          {status?.lastError && (
            <div className="bg-red-50 border border-red-200 rounded-[12px] p-4 flex items-start gap-3 text-red-900 text-xs">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{status.lastError}</span>
            </div>
          )}

          {/* Channel Status Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Instagram Direct Card */}
            <div className="bg-white border border-slate-200/80 rounded-[12px] p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-[12px] bg-pink-50 text-[#E1306C] flex items-center justify-center shrink-0">
                    <Instagram className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="font-display font-bold text-base text-slate-900">
                      Instagram Direct
                    </h3>
                    <p className="text-xs text-slate-500">
                      Mensagens diretas e respostas de Stories
                    </p>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold ${
                    igConnected
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border border-slate-200'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      igConnected ? 'bg-emerald-500' : 'bg-slate-400'
                    }`}
                  />
                  {igConnected ? 'Conectado' : 'Aguardando conexão'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100 text-xs">
                <div>
                  <div className="text-slate-500">Conta vinculada</div>
                  <div className="font-semibold text-slate-900 mt-0.5 truncate">
                    {igConnected
                      ? status?.instagram.username
                        ? `@${status.instagram.username}`
                        : status?.instagram.name || 'Instagram Profissional'
                      : 'Nenhuma conta'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Mensagens hoje</div>
                  <div className="font-display font-bold text-base text-slate-900 mt-0.5 tabular-nums">
                    {status?.instagram.messagesToday ?? 0}
                  </div>
                </div>
              </div>
            </div>

            {/* Facebook Messenger Card */}
            <div className="bg-white border border-slate-200/80 rounded-[12px] p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-[12px] bg-blue-50 text-[#1877F2] flex items-center justify-center shrink-0">
                    <Facebook className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="font-display font-bold text-base text-slate-900">
                      Facebook Messenger
                    </h3>
                    <p className="text-xs text-slate-500">
                      Mensagens da Página comercial no Facebook
                    </p>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold ${
                    fbConnected
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border border-slate-200'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      fbConnected ? 'bg-emerald-500' : 'bg-slate-400'
                    }`}
                  />
                  {fbConnected ? 'Conectado' : 'Aguardando conexão'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100 text-xs">
                <div>
                  <div className="text-slate-500">Página vinculada</div>
                  <div className="font-semibold text-slate-900 mt-0.5 truncate">
                    {fbConnected
                      ? status?.facebook.pageName || `Página #${status?.facebook.pageId}`
                      : 'Nenhuma página'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Mensagens hoje</div>
                  <div className="font-display font-bold text-base text-slate-900 mt-0.5 tabular-nums">
                    {status?.facebook.messagesToday ?? 0}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Meta Developer Setup Guide & Webhook URLs */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 bg-white border border-slate-200/80 rounded-[12px] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Webhook className="w-4 h-4 text-[#6D28D9]" />
                  <h3 className="font-display font-bold text-base text-slate-900">
                    URLs para cadastrar no Meta for Developers
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => void refreshMetaStatus()}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Atualizar status
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    1. URI de redirecionamento OAuth (Login do Facebook)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={oauthCallbackUrl}
                      className="flex-1 rounded-lg border border-slate-200 bg-[#F4F6F8] px-3 py-2 text-xs text-slate-800 font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopy('oauth', oauthCallbackUrl)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 shrink-0"
                    >
                      {copiedKey === 'oauth' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      Copiar
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    2. URL de retorno de chamada do Webhook (Messenger e Instagram)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={webhookUrl}
                      className="flex-1 rounded-lg border border-slate-200 bg-[#F4F6F8] px-3 py-2 text-xs text-slate-800 font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopy('webhook', webhookUrl)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 shrink-0"
                    >
                      {copiedKey === 'webhook' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      Copiar
                    </button>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-2 text-xs text-slate-600">
                <div className="font-semibold text-slate-800">
                  Passo a passo rápido na Meta:
                </div>
                <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
                  <li>
                    Vincule sua conta <strong>Instagram Profissional</strong> a uma{' '}
                    <strong>Página do Facebook</strong> no Meta Business Suite.
                  </li>
                  <li>
                    Crie um app do tipo <strong>Empresa</strong> em{' '}
                    <a
                      href="https://developers.facebook.com/apps"
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#6D28D9] font-medium hover:underline inline-flex items-center gap-0.5"
                    >
                      Meta for Developers
                      <ExternalLink className="w-3 h-3" />
                    </a>{' '}
                    e adicione os produtos <strong>Login do Facebook</strong>,{' '}
                    <strong>Messenger</strong> e <strong>Instagram</strong>.
                  </li>
                  <li>
                    Cole as duas URLs acima nas configurações de OAuth e Webhook (inscreva o campo{' '}
                    <code className="bg-slate-100 px-1 py-0.5 rounded">messages</code>).
                  </li>
                  <li>
                    Cadastre as chaves no painel de <strong>Segredos</strong> do ambiente e clique em{' '}
                    <strong>Conectar Instagram e Facebook</strong> no topo desta página.
                  </li>
                </ol>
              </div>
            </div>

            {/* Server Environment Checklist */}
            <div className="lg:col-span-5 bg-white border border-slate-200/80 rounded-[12px] p-5 space-y-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <h3 className="font-display font-bold text-base text-slate-900">
                  Credenciais no servidor (Segredos)
                </h3>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Por segurança, as chaves da Meta ficam apenas nos Segredos do servidor e nunca são digitadas ou expostas no navegador.
              </p>

              <div className="space-y-2.5 text-xs">
                <div className="p-3 rounded-[10px] bg-[#F4F6F8] border border-slate-200/70 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-mono font-semibold text-slate-900">
                      META_APP_ID / META_APP_SECRET
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Login OAuth e assinatura HMAC do Webhook
                    </div>
                  </div>
                  {status?.oauthConfigured ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold shrink-0">
                      <CheckCircle2 className="w-4 h-4" />
                      OK
                    </span>
                  ) : (
                    <span className="text-amber-700 font-semibold shrink-0">
                      Pendente
                    </span>
                  )}
                </div>

                <div className="p-3 rounded-[10px] bg-[#F4F6F8] border border-slate-200/70 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-mono font-semibold text-slate-900">
                      META_WEBHOOK_VERIFY_TOKEN
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Token secreto para validar o Webhook na Meta
                    </div>
                  </div>
                  {status?.verifyTokenConfigured ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold shrink-0">
                      <CheckCircle2 className="w-4 h-4" />
                      OK
                    </span>
                  ) : (
                    <span className="text-amber-700 font-semibold shrink-0">
                      Pendente
                    </span>
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 text-[11px] text-slate-500 leading-relaxed">
                <strong>Alternativa sem OAuth:</strong> você também pode definir{' '}
                <code className="bg-slate-100 px-1 rounded">META_PAGE_ACCESS_TOKEN</code>,{' '}
                <code className="bg-slate-100 px-1 rounded">META_PAGE_ID</code> e{' '}
                <code className="bg-slate-100 px-1 rounded">META_IG_ACCOUNT_ID</code> nos Segredos para conectar diretamente com um System User Token.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Cadastrar / Editar Empresa Cliente SaaS */}
      {companyModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl h-[min(92vh,880px)] max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="shrink-0 flex items-center justify-between gap-2 border-b border-slate-200 px-4 sm:px-6 py-3.5 bg-white">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-purple-100 text-[#6D28D9] flex items-center justify-center shrink-0">
                  <Building2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-display font-bold text-sm sm:text-base text-slate-900 truncate">
                    {editingCompanyId === 'laema'
                      ? 'Editar Conta Principal (Matriz) e Senha Master'
                      : editingCompanyId
                      ? 'Editar Empresa Cliente e Usuário Master'
                      : 'Cadastrar Nova Empresa Cliente (Multi-Tenant)'}
                  </h3>
                  <p className="text-[11px] sm:text-xs text-slate-500 truncate">
                    {editingCompanyId
                      ? `ID do ambiente isolado: ${editingCompanyId}`
                      : 'Cria banco de dados isolado, QR Code do WhatsApp independente e login Master.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => scrollCompanyModalBy(-260)}
                  title="Rolar para cima"
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-[11px] font-semibold"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Subir</span>
                </button>
                <button
                  type="button"
                  onClick={() => scrollCompanyModalBy(260)}
                  title="Rolar para baixo"
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-[11px] font-semibold"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Descer</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCompanyModalOpen(false)}
                  title="Fechar"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 ml-0.5"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <form
              onSubmit={(e) => void handleSaveCompanySubmit(e)}
              className="flex flex-col flex-1 min-h-0"
            >
              <div
                ref={companyModalScrollRef}
                className="flex-1 min-h-0 overflow-y-scroll modal-scrollbar overscroll-contain px-4 sm:px-6 py-4 sm:py-5 space-y-5"
              >
              {/* Section 1: Dados da Empresa */}
              <div className="space-y-3">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  1. Dados da Empresa Cliente
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nome da Empresa / Razão Social *
                    </label>
                    <input
                      type="text"
                      required
                      value={compName}
                      onChange={(e) => setCompName(e.target.value)}
                      placeholder="Ex: Clínica Bella Estética LTDA"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      CNPJ ou CPF
                    </label>
                    <input
                      type="text"
                      value={compCnpj}
                      onChange={(e) => setCompCnpj(e.target.value)}
                      placeholder="00.000.000/0001-00"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        Categoria / Segmento
                      </label>
                      <button
                        type="button"
                        onClick={() => setInlineNewSegmentOpen((v) => !v)}
                        className="text-[11px] font-semibold text-[#6D28D9] hover:underline inline-flex items-center gap-0.5"
                      >
                        <Plus className="w-3 h-3" />
                        Nova categoria
                      </button>
                    </div>
                    <SegmentPicker
                      variant="light"
                      segments={segments}
                      value={compNiche}
                      fallbackLabel={getSegmentLabel(compNiche)}
                      onChange={(id) => handleSelectCompanyNiche(id as NicheType)}
                      placeholder="Selecione a categoria / segmento..."
                    />

                    {inlineNewSegmentOpen && (
                      <div className="mt-2 p-2.5 rounded-xl bg-purple-50/70 border border-purple-200 space-y-2">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={inlineNewSegmentLabel}
                            onChange={(e) => setInlineNewSegmentLabel(e.target.value)}
                            placeholder="Ex: Clínica de Estética, Barbearia, Academia..."
                            className="flex-1 rounded-lg border border-purple-300 bg-white px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25"
                          />
                          <button
                            type="button"
                            disabled={savingSegment}
                            onClick={() =>
                              void handleCreateSegment(
                                inlineNewSegmentLabel,
                                true,
                                inlineNewSegmentHasScheduling
                              )
                            }
                            className="px-3 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold shrink-0"
                          >
                            Salvar
                          </button>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-700">
                          <span className="font-semibold">
                            Esta nova categoria trabalha com agendamento?
                          </span>
                          <div className="inline-flex rounded-lg border border-purple-200 bg-white p-0.5 font-semibold">
                            <button
                              type="button"
                              onClick={() => setInlineNewSegmentHasScheduling(true)}
                              className={`px-2 py-0.5 rounded-md ${
                                inlineNewSegmentHasScheduling
                                  ? 'bg-[#6D28D9] text-white'
                                  : 'text-slate-600'
                              }`}
                            >
                              Sim
                            </button>
                            <button
                              type="button"
                              onClick={() => setInlineNewSegmentHasScheduling(false)}
                              className={`px-2 py-0.5 rounded-md ${
                                !inlineNewSegmentHasScheduling
                                  ? 'bg-slate-700 text-white'
                                  : 'text-slate-600'
                              }`}
                            >
                              Não
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Pergunta: Vai trabalhar com agendamento? (Vincula automaticamente a categoria) */}
                  <div className="sm:col-span-2 rounded-xl border border-sky-200 bg-sky-50/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <div className="w-8 h-8 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0 mt-0.5">
                        <Calendar className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          Vai trabalhar com agendamento por dia e horário?
                        </div>
                        <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                          Ao clicar em <strong>Sim</strong>, a categoria{' '}
                          <strong>{getSegmentLabel(compNiche)}</strong> já fica vinculada automaticamente ao sistema de Agendamento (padrão <strong>08:00 às 18:00</strong>, com dias e horários personalizáveis).
                        </p>
                      </div>
                    </div>

                    <div className="inline-flex rounded-xl border border-sky-200 bg-white p-1 text-xs font-bold shrink-0 self-start sm:self-center">
                      <button
                        type="button"
                        onClick={() => void handleToggleCompanySchedulingChoice(true)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-colors ${
                          compHasScheduling
                            ? 'bg-sky-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                        Sim (Vincular Agendamento)
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleCompanySchedulingChoice(false)}
                        className={`px-3.5 py-1.5 rounded-lg transition-colors ${
                          !compHasScheduling
                            ? 'bg-slate-800 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Não
                      </button>
                    </div>
                  </div>

                  {/* Preview automático das particularidades do nicho */}
                  {(() => {
                    const activeBlueprint = getNicheBlueprint(compNiche);
                    if (!activeBlueprint) return null;
                    return (
                      <div className="sm:col-span-2 rounded-xl border border-violet-200 bg-violet-50/60 p-3.5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs font-bold text-violet-950">
                            <Sparkles className="w-4 h-4 text-[#6D28D9]" />
                            Pacote pronto do nicho: {activeBlueprint.label}
                          </div>
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white border border-violet-200 text-violet-800">
                            {activeBlueprint.category === 'pedidos'
                              ? 'Pedidos & Cardápio WhatsApp'
                              : 'Autoagendamento & Agenda'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 leading-relaxed">
                          {activeBlueprint.summary}
                        </p>
                        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-0.5">
                          {activeBlueprint.highlights.map((hl, idx) => (
                            <li
                              key={idx}
                              className="flex items-start gap-1.5 text-[11px] text-slate-700"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                              <span>{hl}</span>
                            </li>
                          ))}
                        </ul>
                        {!editingCompanyId && (
                          <div className="text-[11px] text-violet-700 font-medium pt-0.5">
                            Ao cadastrar a empresa, setores, etiquetas, funil, respostas rápidas, horários, menu do bot e {activeBlueprint.category === 'pedidos' ? 'cardápio inicial' : 'serviços/profissionais de agenda'} já vêm prontos automaticamente.
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Section 2: Plano, Limites e Status */}
              <div className="space-y-3 pt-3 border-t border-slate-100">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  2. Plano, Mensalidade e Status de Acesso
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Plano SaaS
                    </label>
                    <select
                      value={compPlan}
                      onChange={(e) => handlePlanChange(e.target.value as SaasPlanId)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]"
                    >
                      <option value="starter">Starter</option>
                      <option value="profissional">Profissional</option>
                      <option value="enterprise">Enterprise</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Mensalidade (R$)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={compPrice}
                      onChange={(e) => setCompPrice(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Limite de Usuários
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={compMaxUsers}
                      onChange={(e) => setCompMaxUsers(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Status da Conta
                    </label>
                    <select
                      value={compStatus}
                      disabled={editingCompanyId === 'laema'}
                      onChange={(e) => setCompStatus(e.target.value as SaasCompanyStatus)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9] disabled:bg-slate-100"
                    >
                      <option value="ativo">Ativo (Liberado)</option>
                      <option value="bloqueado">Bloqueado (Suspenso)</option>
                    </select>
                  </div>
                </div>

                {/* Recursos opcionais habilitáveis via checkbox por empresa/plano */}
                <div className="rounded-xl border border-purple-200/80 bg-purple-50/40 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        Recursos habilitados para esta empresa (Checkboxes)
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Marque ou desmarque livremente quais módulos entram no plano contratado pelo cliente.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => applyPlanFeatureDefaults(compPlan)}
                      className="text-[11px] font-semibold text-[#6D28D9] hover:underline"
                    >
                      Aplicar padrão do plano {PLAN_LABELS[compPlan].label}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white border border-slate-200 hover:border-purple-300 cursor-pointer transition-colors">
                      <input
                        type="checkbox"
                        checked={compSocialChannels}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setCompSocialChannels(next);
                          if (!next) {
                            setCompSocialAiTriage(false);
                            setCompSocialKanbanSync(false);
                          }
                        }}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                          <Instagram className="w-3.5 h-3.5 text-[#E1306C] shrink-0" />
                          Redes Sociais (Instagram + Facebook)
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          Libera a conexão isolada do Instagram Direct e Facebook Messenger na Caixa de entrada.
                        </p>
                      </div>
                    </label>

                    <label
                      className={`flex items-start gap-2.5 p-2.5 rounded-xl border transition-colors ${
                        compSocialChannels
                          ? 'bg-white border-slate-200 hover:border-purple-300 cursor-pointer'
                          : 'bg-slate-50 border-slate-200/70 opacity-60 cursor-not-allowed'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={compSocialChannels && compSocialAiTriage}
                        disabled={!compSocialChannels}
                        onChange={(e) => setCompSocialAiTriage(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                          <Bot className="w-3.5 h-3.5 text-[#6D28D9] shrink-0" />
                          IA nas Redes Sociais
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          Ativa o Agente de IA, triagem e fora de horário para mensagens do Direct e Messenger.
                        </p>
                      </div>
                    </label>

                    <label
                      className={`flex items-start gap-2.5 p-2.5 rounded-xl border transition-colors ${
                        compSocialChannels
                          ? 'bg-white border-slate-200 hover:border-purple-300 cursor-pointer'
                          : 'bg-slate-50 border-slate-200/70 opacity-60 cursor-not-allowed'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={compSocialChannels && compSocialKanbanSync}
                        disabled={!compSocialChannels}
                        onChange={(e) => setCompSocialKanbanSync(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                          <Kanban className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                          Kanban Automático (Redes Sociais)
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          Cria e movimenta leads de Instagram e Facebook automaticamente no funil de vendas.
                        </p>
                      </div>
                    </label>

                    <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white border border-slate-200 hover:border-purple-300 cursor-pointer transition-colors">
                      <input
                        type="checkbox"
                        checked={compMarketingHub}
                        onChange={(e) => setCompMarketingHub(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                          <Megaphone className="w-3.5 h-3.5 text-[#7C3AED] shrink-0" />
                          Marketing & Campanhas (Posts + Métricas + Ads)
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          Libera calendário de postagens automáticas, métricas de acessos e controle de campanhas Meta Ads.
                        </p>
                      </div>
                    </label>

                    <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white border border-slate-200 hover:border-purple-300 cursor-pointer transition-colors">
                      <input
                        type="checkbox"
                        checked={compHasScheduling}
                        onChange={(e) =>
                          void handleToggleCompanySchedulingChoice(e.target.checked)
                        }
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                          Módulo de Agendamentos
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          Habilita agenda por dia e horário (08:00 às 18:00 personalizável) para esta empresa.
                        </p>
                      </div>
                    </label>

                    <label
                      className={`flex items-start gap-2.5 p-2.5 rounded-xl border transition-colors ${
                        compHasScheduling
                          ? 'bg-white border-slate-200 hover:border-emerald-300 cursor-pointer'
                          : 'bg-slate-50 border-slate-200/70 opacity-60 cursor-not-allowed'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={compHasScheduling && compWhatsappSelfBooking}
                        disabled={!compHasScheduling}
                        onChange={(e) => setCompWhatsappSelfBooking(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                          <MessageSquare className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          Autoagendamento pelo WhatsApp
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          Cliente escolhe serviço, profissional, dia e horário livre direto na conversa do WhatsApp.
                        </p>
                      </div>
                    </label>

                    <label
                      className={`flex items-start gap-2.5 p-2.5 rounded-xl border transition-colors ${
                        compHasScheduling
                          ? 'bg-white border-slate-200 hover:border-teal-300 cursor-pointer'
                          : 'bg-slate-50 border-slate-200/70 opacity-60 cursor-not-allowed'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={compHasScheduling && compPublicBookingLink}
                        disabled={!compHasScheduling}
                        onChange={(e) => setCompPublicBookingLink(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                          <Link2 className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                          Link de Agendamento Online
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          Página exclusiva para o cliente agendar pelo celular (enviada no WhatsApp e copiável na Agenda).
                        </p>
                      </div>
                    </label>

                    <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white border border-slate-200 hover:border-amber-300 cursor-pointer transition-colors">
                      <input
                        type="checkbox"
                        checked={compWhatsappOrders}
                        onChange={(e) => setCompWhatsappOrders(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-600"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                          <ShoppingBag className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          Pedidos pelo WhatsApp (Cardápio / Delivery)
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          Libera a aba Pedidos WhatsApp, cardápio/catálogo interativo 24h, cálculo de entrega e avisos de status.
                        </p>
                      </div>
                    </label>
                  </div>
                </div>
              </div>

              {/* Section 3: Usuário Master do Cliente */}
              <div className="space-y-3 pt-3 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    3. Credenciais do Usuário Master do Cliente
                  </div>
                  <span className="text-[11px] text-[#6D28D9] font-medium">
                    Identificado automaticamente no Login Inteligente
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nome do Master *
                    </label>
                    <input
                      type="text"
                      required
                      value={masterName}
                      onChange={(e) => setMasterName(e.target.value)}
                      placeholder="Ex: Carlos Silva"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      E-mail de Login *
                    </label>
                    <input
                      type="email"
                      required
                      value={masterEmail}
                      onChange={(e) => setMasterEmail(e.target.value)}
                      placeholder="carlos@empresa.com.br"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {editingCompanyId ? 'Alterar Senha (opcional)' : 'Senha Inicial *'}
                    </label>
                    <div className="relative">
                      <input
                        type={showMasterPassword ? 'text' : 'password'}
                        required={!editingCompanyId}
                        value={masterPassword}
                        onChange={(e) => setMasterPassword(e.target.value)}
                        placeholder={editingCompanyId ? 'Digite a nova senha (mín. 4 dígitos)' : 'Ex: 123456'}
                        className="w-full rounded-xl border border-slate-300 pl-3 pr-9 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowMasterPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        tabIndex={-1}
                      >
                        {showMasterPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {editingCompanyId !== 'laema' && (
                  <div className="space-y-2 pt-2 border-t border-slate-100">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-[#6D28D9]" />
                        <span className="text-xs font-semibold text-slate-800">
                          Vincular este Master a outros módulos / empresas (acesso mediante senha)
                        </span>
                      </div>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-purple-50 text-[#6D28D9] border border-purple-200">
                        {masterLinkedCompanyIds.length} vinculado
                        {masterLinkedCompanyIds.length === 1 ? '' : 's'}
                      </span>
                    </div>
                    {saasCompanies.filter(
                      (c) => c.id !== editingCompanyId && c.id !== 'laema'
                    ).length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        Cadastre outras empresas clientes para vinculá-las ao acesso deste Master.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-2.5 bg-slate-50 rounded-xl border border-slate-200 max-h-36 overflow-y-auto">
                        {saasCompanies
                          .filter((c) => c.id !== editingCompanyId && c.id !== 'laema')
                          .map((c) => {
                            const checked = masterLinkedCompanyIds.includes(c.id);
                            return (
                              <label
                                key={c.id}
                                className={`flex items-center gap-2 p-2 rounded-lg border cursor-pointer select-none transition-colors ${
                                  checked
                                    ? 'bg-white border-[#6D28D9]/60 ring-1 ring-[#6D28D9]/20'
                                    : 'bg-white/60 border-slate-200 hover:border-purple-300'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => handleToggleMasterLinkedCompany(c.id)}
                                  className="rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-semibold text-slate-900 truncate">
                                    {c.name}
                                  </div>
                                  <div className="text-[10px] text-slate-500 truncate">
                                    {c.cnpj || getSegmentLabel(c.niche)}
                                  </div>
                                </div>
                                <Lock
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    checked ? 'text-[#6D28D9]' : 'text-slate-300'
                                  }`}
                                />
                              </label>
                            );
                          })}
                      </div>
                    )}
                  </div>
                )}

                <div className="p-3 rounded-xl bg-purple-50/70 border border-purple-200/70 flex items-start gap-2.5 text-xs text-slate-700">
                  <KeyRound className="w-4 h-4 text-[#6D28D9] shrink-0 mt-0.5" />
                  <div>
                    Quando este usuário Master (ou qualquer atendente criado por ele) digitar o e-mail e a senha na tela de login, o sistema identificará automaticamente a empresa <strong>{compName || 'do cliente'}</strong> e abrirá apenas o ambiente e o WhatsApp isolado dela. Caso possua módulos vinculados, poderá alternar mediante confirmação de senha.
                  </div>
                </div>
              </div>

              </div>

              <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5 px-4 sm:px-6 py-3.5 border-t border-slate-200 bg-white">
                <button
                  type="button"
                  onClick={scrollCompanyModalToTop}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                  Ir ao topo
                </button>
                <div className="flex items-center gap-2.5 ml-auto">
                  <button
                    type="button"
                    onClick={() => setCompanyModalOpen(false)}
                    className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingCompany}
                    className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold shadow-sm"
                  >
                    {savingCompany && <Loader2 className="w-4 h-4 animate-spin" />}
                    {editingCompanyId ? 'Salvar Alterações' : 'Criar Empresa e Usuário Master'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Confirmação de Exclusão de Empresa */}
      {companyToDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-red-200 w-full max-w-md p-6 space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-100 text-red-600 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  Excluir empresa cliente?
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Tem certeza que deseja excluir o ambiente de <strong>{companyToDelete.name}</strong>? Esta ação removerá o espaço de trabalho e desconectará a instância de WhatsApp desta empresa.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={deletingCompany}
                onClick={() => setCompanyToDelete(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingCompany}
                onClick={() => void handleConfirmDeleteCompany()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-semibold"
              >
                {deletingCompany ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                Confirmar Exclusão
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Gerenciar / Cadastrar Segmentos de Empresas */}
      {segmentsModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg p-6 space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-purple-100 text-[#6D28D9] flex items-center justify-center">
                  <Tag className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-base text-slate-900">
                    Cadastrar e Gerenciar Segmentos
                  </h3>
                  <p className="text-xs text-slate-500">
                    Adicione novos ramos de atuação para classificar suas empresas clientes.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSegmentsModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleCreateSegment(newSegmentLabel, false, newSegmentHasScheduling);
              }}
              className="space-y-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200"
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newSegmentLabel}
                  onChange={(e) => setNewSegmentLabel(e.target.value)}
                  placeholder="Ex: Clínica de Estética, Academia, Salão de Beleza, Barbearia..."
                  className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]"
                />
                <button
                  type="submit"
                  disabled={savingSegment}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold shrink-0"
                >
                  {savingSegment ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                  Adicionar
                </button>
              </div>

              <div className="flex items-center justify-between text-xs text-slate-700 pt-1">
                <span className="font-semibold flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-sky-600" />
                  Vai trabalhar com agendamento (08:00 às 18:00)?
                </span>
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 font-semibold">
                  <button
                    type="button"
                    onClick={() => setNewSegmentHasScheduling(true)}
                    className={`px-2.5 py-1 rounded-md text-xs ${
                      newSegmentHasScheduling
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Sim (Vincular Agendamento)
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewSegmentHasScheduling(false)}
                    className={`px-2.5 py-1 rounded-md text-xs ${
                      !newSegmentHasScheduling
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Não
                  </button>
                </div>
              </div>
            </form>

            <div className="max-h-72 overflow-y-scroll modal-scrollbar divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {segments.map((seg) => {
                const isProtected = seg.id === 'outro';
                const isEditingSeg = editingSegmentId === seg.id;
                return (
                  <div
                    key={seg.id}
                    className="flex items-center justify-between px-3.5 py-2.5 text-xs hover:bg-slate-50 gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      {isEditingSeg ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={editingSegmentLabel}
                            onChange={(e) => setEditingSegmentLabel(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleRenameSegment(seg);
                              } else if (e.key === 'Escape') {
                                setEditingSegmentId(null);
                              }
                            }}
                            autoFocus
                            className="flex-1 rounded-lg border border-purple-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25"
                          />
                          <button
                            type="button"
                            disabled={savingSegment}
                            onClick={() => void handleRenameSegment(seg)}
                            className="p-1.5 rounded-lg bg-[#6D28D9] text-white hover:bg-[#5B21B6]"
                            title="Salvar nome"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingSegmentId(null)}
                            className="p-1.5 rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200"
                            title="Cancelar edição"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="font-semibold text-slate-800 flex items-center gap-2 flex-wrap">
                            <span>{seg.label}</span>
                            {seg.hasScheduling ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                                <Clock className="w-3 h-3" />
                                Vinculado ao Agendamento
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-slate-100 text-slate-500">
                                Sem agendamento
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">ID: {seg.id}</div>
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleToggleSegmentScheduling(seg)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                          seg.hasScheduling
                            ? 'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                        }`}
                        title="Ativar ou desativar vínculo com Agendamento"
                      >
                        {seg.hasScheduling ? 'Agendamento: SIM' : 'Agendamento: NÃO'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSegmentId(seg.id);
                          setEditingSegmentLabel(seg.label);
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-[#6D28D9] hover:bg-purple-50 transition-colors"
                        title="Editar nome do segmento"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      {!isProtected && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteSegment(seg.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                          title="Remover segmento"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setSegmentsModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
              >
                Concluir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

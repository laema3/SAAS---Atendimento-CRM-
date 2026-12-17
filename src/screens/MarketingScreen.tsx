import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  Facebook,
  Film,
  Image as ImageIcon,
  Instagram,
  Link2,
  List,
  Loader2,
  Megaphone,
  MousePointerClick,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useCrm } from '../context/CrmContext';
import {
  getMetaOAuthUrl,
  getMetaStatus,
  isTrustedOAuthOrigin,
  MetaStatusResponse,
} from '../services/metaApi';
import {
  deleteMarketingPost,
  fetchAdAccounts,
  fetchMarketingCampaigns,
  fetchMarketingInsights,
  generateMarketingCaption,
  listMarketingPosts,
  MarketingCampaignsResponse,
  MarketingInsightsResponse,
  MarketingPlatform,
  MarketingPost,
  MarketingPostFormat,
  MarketingPostStatus,
  MetaAdAccountItem,
  MetaCampaignItem,
  publishMarketingPostNow,
  saveMarketingPost,
  selectAdAccount,
  updateCampaignBudget,
  updateCampaignStatus,
  uploadMarketingMedia,
} from '../services/marketingApi';

type MarketingTab = 'metricas' | 'postagens' | 'campanhas' | 'config';
type PeriodOption = '7d' | '30d' | '90d';

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTH_NAMES = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

const STATUS_BADGE: Record<
  MarketingPostStatus,
  { label: string; cls: string }
> = {
  rascunho: {
    label: 'Rascunho',
    cls: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  agendado: {
    label: 'Agendado',
    cls: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  publicando: {
    label: 'Publicando',
    cls: 'bg-purple-50 text-[#6D28D9] border-purple-200',
  },
  publicado: {
    label: 'Publicado',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  erro: {
    label: 'Erro',
    cls: 'bg-red-50 text-red-700 border-red-200',
  },
};

function formatCurrencyBrl(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0);
}

function formatNumberPt(value: number): string {
  return new Intl.NumberFormat('pt-BR').format(
    Number.isFinite(value) ? Math.round(value) : 0
  );
}

function formatDateTimePt(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function defaultScheduleDateLocal(dateOverride?: Date): string {
  const base = dateOverride ? new Date(dateOverride) : new Date(Date.now() + 2 * 3600 * 1000);
  if (dateOverride) {
    base.setHours(10, 0, 0, 0);
  } else {
    base.setMinutes(0, 0, 0);
  }
  return toDatetimeLocalValue(base.toISOString());
}

export const MarketingScreen: React.FC = () => {
  const {
    activeCompany,
    activeUser,
    refreshMetaStatus,
    showToast,
    logAudit,
  } = useCrm();

  const canManage =
    activeUser.role === 'master' || activeUser.role === 'administrativo';

  const [activeTab, setActiveTab] = useState<MarketingTab>('metricas');
  const [period, setPeriod] = useState<PeriodOption>('30d');

  // Meta status & OAuth popup
  const [metaStatus, setMetaStatus] = useState<MetaStatusResponse | null>(null);
  const [oauthLoading, setOauthLoading] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  // Insights state
  const [insights, setInsights] = useState<MarketingInsightsResponse | null>(null);
  const [loadingInsights, setLoadingInsights] = useState(false);

  // Posts state
  const [posts, setPosts] = useState<MarketingPost[]>([]);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [postViewMode, setPostViewMode] = useState<'calendario' | 'lista'>('calendario');
  const [postStatusFilter, setPostStatusFilter] = useState<'todos' | MarketingPostStatus>('todos');
  const [postSearch, setPostSearch] = useState('');
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [publishingPostId, setPublishingPostId] = useState<string | null>(null);

  // Campaigns state
  const [adAccounts, setAdAccounts] = useState<MetaAdAccountItem[]>([]);
  const [selectedAdAccountId, setSelectedAdAccountId] = useState<string | null>(null);
  const [campaignsData, setCampaignsData] = useState<MarketingCampaignsResponse | null>(null);
  const [loadingCampaigns, setLoadingCampaigns] = useState(false);
  const [togglingCampaignId, setTogglingCampaignId] = useState<string | null>(null);

  // Edit campaign budget modal
  const [budgetModalCampaign, setBudgetModalCampaign] = useState<MetaCampaignItem | null>(null);
  const [budgetInput, setBudgetInput] = useState('');
  const [savingBudget, setSavingBudget] = useState(false);

  // Create / Edit Post Modal
  const [postModalOpen, setPostModalOpen] = useState(false);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [postTitle, setPostTitle] = useState('');
  const [postCaption, setPostCaption] = useState('');
  const [postPlatforms, setPostPlatforms] = useState<MarketingPlatform[]>([
    'instagram',
    'facebook',
  ]);
  const [postFormat, setPostFormat] = useState<MarketingPostFormat>('feed');
  const [postMediaUrl, setPostMediaUrl] = useState<string>('');
  const [postMediaType, setPostMediaType] = useState<'image' | 'video' | null>(null);
  const [postScheduledAt, setPostScheduledAt] = useState<string>('');
  const [postCampaignTag, setPostCampaignTag] = useState('');
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [savingPost, setSavingPost] = useState(false);

  // AI caption assistant inside modal
  const [aiOpen, setAiOpen] = useState(false);
  const [aiTopic, setAiTopic] = useState('');
  const [aiTone, setAiTone] = useState('comercial');
  const [generatingAi, setGeneratingAi] = useState(false);

  // Delete confirmation modal
  const [postToDelete, setPostToDelete] = useState<MarketingPost | null>(null);
  const [deletingPost, setDeletingPost] = useState(false);

  // Copy feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const stopPopupPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const loadAllBase = useCallback(async () => {
    try {
      const [statusRes, postsRes] = await Promise.all([
        getMetaStatus(activeCompany.id),
        listMarketingPosts(activeCompany.id),
      ]);
      setMetaStatus(statusRes);
      setPosts(postsRes);
    } catch {
      // Non-fatal
    }
  }, [activeCompany.id]);

  const loadInsightsData = useCallback(async () => {
    setLoadingInsights(true);
    try {
      const data = await fetchMarketingInsights(period, activeCompany.id);
      setInsights(data);
    } catch {
      // Ignore
    } finally {
      setLoadingInsights(false);
    }
  }, [activeCompany.id, period]);

  const loadCampaignsData = useCallback(
    async (overrideAccountId?: string | null) => {
      setLoadingCampaigns(true);
      try {
        const accRes = await fetchAdAccounts(activeCompany.id);
        setAdAccounts(accRes.accounts || []);
        const chosenId =
          overrideAccountId !== undefined
            ? overrideAccountId
            : selectedAdAccountId || accRes.selectedAdAccountId || null;
        if (chosenId !== selectedAdAccountId) {
          setSelectedAdAccountId(chosenId);
        }
        const campRes = await fetchMarketingCampaigns(
          period,
          chosenId,
          activeCompany.id
        );
        setCampaignsData(campRes);
      } catch {
        // Ignore
      } finally {
        setLoadingCampaigns(false);
      }
    },
    [activeCompany.id, period, selectedAdAccountId]
  );

  const refreshPostsOnly = useCallback(async () => {
    setLoadingPosts(true);
    try {
      const list = await listMarketingPosts(activeCompany.id);
      setPosts(list);
    } catch {
      // Ignore
    } finally {
      setLoadingPosts(false);
    }
  }, [activeCompany.id]);

  useEffect(() => {
    void loadAllBase();
  }, [loadAllBase]);

  useEffect(() => {
    if (activeTab === 'metricas') {
      void loadInsightsData();
    } else if (activeTab === 'campanhas') {
      void loadCampaignsData();
    } else if (activeTab === 'postagens') {
      void refreshPostsOnly();
    }
  }, [activeTab, period, loadInsightsData, loadCampaignsData, refreshPostsOnly]);

  // Listen for OAuth popup completion
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'META_OAUTH_SUCCESS') {
        stopPopupPolling();
        popupRef.current = null;
        setOauthLoading(false);
        showToast('Conta Meta Oficial conectada com permissões de Marketing!', 'success');
        logAudit('Conectou Meta Oficial (OAuth) no Módulo de Marketing', 'Marketing & Campanhas');
        void refreshMetaStatus();
        void loadAllBase();
        void loadInsightsData();
        void loadCampaignsData();
      } else if (event.data?.type === 'META_OAUTH_ERROR') {
        stopPopupPolling();
        popupRef.current = null;
        setOauthLoading(false);
        showToast(
          typeof event.data?.error === 'string'
            ? event.data.error
            : 'Não foi possível concluir a autenticação com a Meta.',
          'warning'
        );
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      stopPopupPolling();
    };
  }, [
    loadAllBase,
    loadCampaignsData,
    loadInsightsData,
    logAudit,
    refreshMetaStatus,
    showToast,
    stopPopupPolling,
  ]);

  const handleConnectMetaOAuth = async () => {
    if (!canManage) {
      showToast('Apenas usuários Master ou Administrativo podem conectar a conta Meta.', 'warning');
      return;
    }
    setOauthLoading(true);
    try {
      const res = await getMetaOAuthUrl(activeCompany.id);
      if (!res.ok || !res.url) {
        setOauthLoading(false);
        showToast(
          res.error ||
            'Configure META_APP_ID e META_APP_SECRET nas variáveis de ambiente do servidor.',
          'warning'
        );
        setActiveTab('config');
        return;
      }

      const popup = window.open(
        res.url,
        'meta_marketing_oauth',
        'width=640,height=740,noopener=no,noreferrer=no'
      );
      if (!popup) {
        setOauthLoading(false);
        showToast('Pop-up bloqueado pelo navegador. Libere pop-ups para continuar.', 'warning');
        return;
      }

      popupRef.current = popup;
      stopPopupPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPopupPolling();
        popupRef.current = null;
        setOauthLoading(false);
        await refreshMetaStatus();
        await loadAllBase();
        await loadInsightsData();
      }, 600);
    } catch {
      setOauthLoading(false);
      showToast('Erro ao iniciar autenticação com a Meta.', 'warning');
    }
  };

  // Real CRM pipeline metrics to cross-reference Marketing ROI
  const crmMetrics = useMemo(() => {
    const contacts = activeCompany.contacts || [];
    const deals = activeCompany.deals || [];
    const stages = activeCompany.funnelColumns || [];
    const wonStageIds = new Set(
      stages
        .filter((s) => /fechad|ganh|aprovad|venda|conclu/i.test(s.title))
        .map((s) => s.id)
    );
    const socialLeads = contacts.filter(
      (c) => c.channel === 'instagram' || c.channel === 'facebook' || c.source === 'instagram' || c.source === 'facebook'
    ).length;
    const totalContacts = contacts.length;
    const wonDeals = deals.filter((d) => wonStageIds.has(d.stageId));
    const wonRevenue = wonDeals.reduce((sum, d) => sum + (Number(d.value) || 0), 0);
    const pipelineValue = deals.reduce((sum, d) => sum + (Number(d.value) || 0), 0);
    return {
      socialLeads,
      totalContacts,
      wonDealsCount: wonDeals.length,
      wonRevenue,
      pipelineValue,
      totalDeals: deals.length,
    };
  }, [activeCompany.contacts, activeCompany.deals, activeCompany.funnelColumns]);

  const realOAuthConnected = Boolean(metaStatus?.realOAuthConnected);
  const scheduledCount = useMemo(
    () => posts.filter((p) => p.status === 'agendado').length,
    [posts]
  );
  const publishedCount = useMemo(
    () => posts.filter((p) => p.status === 'publicado').length,
    [posts]
  );

  // Filtered posts list
  const filteredPosts = useMemo(() => {
    const q = postSearch.trim().toLowerCase();
    return posts.filter((p) => {
      if (postStatusFilter !== 'todos' && p.status !== postStatusFilter) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.caption.toLowerCase().includes(q) ||
        (p.campaignTag || '').toLowerCase().includes(q)
      );
    });
  }, [posts, postSearch, postStatusFilter]);

  // Calendar grid days
  const calendarDays = useMemo(() => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const cells: Array<{ date: Date | null; key: string; posts: MarketingPost[] }> = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ date: null, key: `pad-start-${i}`, posts: [] });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(year, month, day);
      const dayKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const dayPosts = posts.filter((p) => {
        const refIso = p.scheduledAt || p.publishedAt || p.createdAt;
        if (!refIso) return false;
        const parsed = new Date(refIso);
        if (Number.isNaN(parsed.getTime())) return false;
        const pKey = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(
          2,
          '0'
        )}-${String(parsed.getDate()).padStart(2, '0')}`;
        return pKey === dayKey;
      });
      cells.push({ date: d, key: dayKey, posts: dayPosts });
    }
    return cells;
  }, [calendarMonth, posts]);

  // Modal helpers
  const openCreatePostModal = (dateOverride?: Date) => {
    setEditingPostId(null);
    setPostTitle('');
    setPostCaption('');
    setPostPlatforms(['instagram', 'facebook']);
    setPostFormat('feed');
    setPostMediaUrl('');
    setPostMediaType(null);
    setPostScheduledAt(defaultScheduleDateLocal(dateOverride));
    setPostCampaignTag('');
    setAiOpen(false);
    setAiTopic('');
    setPostModalOpen(true);
  };

  const openEditPostModal = (post: MarketingPost) => {
    setEditingPostId(post.id);
    setPostTitle(post.title);
    setPostCaption(post.caption);
    setPostPlatforms(post.platforms.length > 0 ? post.platforms : ['instagram']);
    setPostFormat(post.postType || 'feed');
    setPostMediaUrl(post.mediaUrl || '');
    setPostMediaType(post.mediaType || null);
    setPostScheduledAt(toDatetimeLocalValue(post.scheduledAt));
    setPostCampaignTag(post.campaignTag || '');
    setAiOpen(false);
    setAiTopic('');
    setPostModalOpen(true);
  };

  const togglePostPlatform = (platform: MarketingPlatform) => {
    setPostPlatforms((prev) =>
      prev.includes(platform)
        ? prev.filter((p) => p !== platform)
        : [...prev, platform]
    );
  };

  const handleMediaFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > 20 * 1024 * 1024) {
      showToast('Arquivo muito grande. Limite máximo de 20 MB.', 'warning');
      return;
    }

    setUploadingMedia(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Falha ao ler arquivo'));
        reader.readAsDataURL(file);
      });

      const res = await uploadMarketingMedia(dataUrl, activeCompany.id);
      if (res.ok && res.mediaUrl) {
        setPostMediaUrl(res.mediaUrl);
        setPostMediaType(res.mediaType || (file.type.startsWith('video/') ? 'video' : 'image'));
        if (res.mediaType === 'video' && postFormat === 'feed') {
          setPostFormat('reel');
        }
        showToast('Mídia carregada e pronta para publicação!', 'success');
      } else {
        showToast(res.error || 'Formato não suportado. Use JPG, PNG, WEBP ou MP4.', 'warning');
      }
    } catch {
      showToast('Erro ao enviar mídia para o servidor.', 'warning');
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleGenerateAiCaption = async () => {
    if (!aiTopic.trim()) {
      showToast('Descreva o produto, oferta ou assunto da postagem.', 'warning');
      return;
    }
    setGeneratingAi(true);
    try {
      const res = await generateMarketingCaption(
        {
          companyName: activeCompany.name,
          niche: activeCompany.niche || 'outro',
          topic: aiTopic.trim(),
          tone: aiTone,
          postType: postFormat,
          whatsappCta: activeCompany.whatsapp?.number
            ? `Chame no WhatsApp ${activeCompany.whatsapp.number} e peça seu orçamento!`
            : undefined,
        },
        activeCompany.id
      );
      if (res.ok && res.caption) {
        setPostCaption(res.caption);
        if (!postTitle.trim()) {
          setPostTitle(aiTopic.trim().slice(0, 60));
        }
        setAiOpen(false);
        showToast('Legenda gerada! Revise e ajuste como preferir.', 'success');
      } else {
        showToast(res.error || 'Não foi possível gerar a legenda.', 'warning');
      }
    } catch {
      showToast('Erro ao gerar legenda com IA.', 'warning');
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleSubmitPost = async (mode: 'rascunho' | 'agendado' | 'publicar') => {
    if (postPlatforms.length === 0) {
      showToast('Selecione Instagram e/ou Facebook.', 'warning');
      return;
    }
    if (!postCaption.trim() && !postMediaUrl.trim()) {
      showToast('Escreva uma legenda ou adicione uma imagem/vídeo.', 'warning');
      return;
    }
    if (postPlatforms.includes('instagram') && !postMediaUrl.trim() && mode === 'publicar') {
      showToast('O Instagram exige uma imagem ou vídeo para publicar.', 'warning');
      return;
    }
    if (mode === 'agendado' && !postScheduledAt) {
      showToast('Defina a data e hora do agendamento.', 'warning');
      return;
    }

    setSavingPost(true);
    try {
      const scheduledIso = postScheduledAt ? new Date(postScheduledAt).toISOString() : null;
      const res = await saveMarketingPost(
        {
          id: editingPostId || undefined,
          title: postTitle.trim() || postCaption.trim().slice(0, 60),
          caption: postCaption.trim(),
          platforms: postPlatforms,
          postType: postFormat,
          mediaUrl: postMediaUrl.trim() || null,
          mediaType: postMediaUrl.trim()
            ? postMediaType ||
              (postMediaUrl.trim().toLowerCase().endsWith('.mp4') ? 'video' : 'image')
            : null,
          status: mode === 'agendado' ? 'agendado' : 'rascunho',
          scheduledAt: scheduledIso,
          campaignTag: postCampaignTag.trim() || undefined,
          createdBy: activeUser.name,
          publishNow: mode === 'publicar',
        },
        activeCompany.id
      );

      await refreshPostsOnly();
      if (res.ok) {
        setPostModalOpen(false);
        if (mode === 'publicar') {
          showToast(
            res.error || 'Postagem publicada com sucesso nas redes selecionadas!',
            res.error ? 'warning' : 'success'
          );
          logAudit(`Publicou post "${postTitle || 'Marketing'}"`, 'Marketing & Campanhas');
        } else if (mode === 'agendado') {
          showToast('Postagem agendada! O servidor publicará automaticamente no horário.', 'success');
          logAudit(`Agendou post "${postTitle || 'Marketing'}"`, 'Marketing & Campanhas');
        } else {
          showToast('Rascunho salvo com sucesso.', 'success');
        }
      } else {
        showToast(res.error || 'Não foi possível concluir a operação.', 'warning');
        if (mode === 'publicar') {
          setPostModalOpen(false);
        }
      }
    } catch {
      showToast('Erro de comunicação ao salvar postagem.', 'warning');
    } finally {
      setSavingPost(false);
    }
  };

  const handlePublishExistingPost = async (post: MarketingPost) => {
    setPublishingPostId(post.id);
    try {
      const res = await publishMarketingPostNow(post.id, activeCompany.id);
      await refreshPostsOnly();
      if (res.ok) {
        showToast(res.error || 'Postagem publicada com sucesso!', res.error ? 'warning' : 'success');
        logAudit(`Publicou post agendado "${post.title}"`, 'Marketing & Campanhas');
      } else {
        showToast(res.error || 'Falha ao publicar postagem.', 'warning');
      }
    } catch {
      showToast('Erro ao publicar postagem.', 'warning');
    } finally {
      setPublishingPostId(null);
    }
  };

  const handleConfirmDeletePost = async () => {
    if (!postToDelete) return;
    setDeletingPost(true);
    try {
      const res = await deleteMarketingPost(postToDelete.id, activeCompany.id);
      if (res.ok) {
        setPosts((prev) => prev.filter((p) => p.id !== postToDelete.id));
        showToast('Postagem removida.', 'info');
      } else {
        showToast(res.error || 'Não foi possível remover a postagem.', 'warning');
      }
    } catch {
      showToast('Erro ao remover postagem.', 'warning');
    } finally {
      setDeletingPost(false);
      setPostToDelete(null);
    }
  };

  const handleSelectAdAccount = async (accountId: string) => {
    setSelectedAdAccountId(accountId);
    const acc = adAccounts.find((a) => a.id === accountId);
    if (acc) {
      await selectAdAccount(acc.id, acc.name, activeCompany.id);
    }
    await loadCampaignsData(accountId);
  };

  const handleToggleCampaignStatus = async (camp: MetaCampaignItem) => {
    if (!canManage) {
      showToast('Apenas Master ou Administrativo podem pausar/ativar campanhas.', 'warning');
      return;
    }
    const nextStatus = camp.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
    setTogglingCampaignId(camp.id);
    try {
      const res = await updateCampaignStatus(camp.id, nextStatus, activeCompany.id);
      if (res.ok) {
        showToast(
          nextStatus === 'ACTIVE'
            ? `Campanha "${camp.name}" ativada no Meta Ads!`
            : `Campanha "${camp.name}" pausada no Meta Ads.`,
          'success'
        );
        logAudit(
          `${nextStatus === 'ACTIVE' ? 'Ativou' : 'Pausou'} campanha Meta Ads "${camp.name}"`,
          'Marketing & Campanhas'
        );
        await loadCampaignsData(selectedAdAccountId);
      } else {
        showToast(res.error || 'A Meta recusou a alteração de status.', 'warning');
      }
    } catch {
      showToast('Erro ao atualizar campanha.', 'warning');
    } finally {
      setTogglingCampaignId(null);
    }
  };

  const handleSaveCampaignBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!budgetModalCampaign) return;
    const val = Number(budgetInput.replace(',', '.'));
    if (!Number.isFinite(val) || val < 5) {
      showToast('Informe um orçamento diário a partir de R$ 5,00.', 'warning');
      return;
    }
    setSavingBudget(true);
    try {
      const res = await updateCampaignBudget(
        budgetModalCampaign.id,
        val,
        activeCompany.id
      );
      if (res.ok) {
        showToast('Orçamento diário atualizado no Meta Ads!', 'success');
        logAudit(
          `Ajustou orçamento da campanha "${budgetModalCampaign.name}" para ${formatCurrencyBrl(val)}/dia`,
          'Marketing & Campanhas'
        );
        setBudgetModalCampaign(null);
        await loadCampaignsData(selectedAdAccountId);
      } else {
        showToast(res.error || 'Erro ao atualizar orçamento.', 'warning');
      }
    } catch {
      showToast('Erro de comunicação ao atualizar orçamento.', 'warning');
    } finally {
      setSavingBudget(false);
    }
  };

  const handleCopyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      showToast('Copiado para a área de transferência.', 'success');
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      showToast('Não foi possível copiar automaticamente.', 'warning');
    }
  };

  const roasValue = useMemo(() => {
    const spend = campaignsData?.totals.spend || 0;
    if (spend <= 0 || crmMetrics.wonRevenue <= 0) return null;
    return crmMetrics.wonRevenue / spend;
  }, [campaignsData?.totals.spend, crmMetrics.wonRevenue]);

  const fallbackOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';
  const oauthCallbackUrl =
    metaStatus?.oauthCallbackUrl || `${fallbackOrigin}/api/meta/oauth/callback`;

  return (
    <div className="space-y-5">
      {/* Top Workspace Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold text-slate-800">{activeCompany.name}</span>
            <span>·</span>
            <span>
              {realOAuthConnected
                ? `Meta Oficial ativa${metaStatus?.instagram.username ? ` (@${metaStatus.instagram.username})` : ''}`
                : 'Aguardando conexão Meta Oficial (OAuth)'}
            </span>
            {metaStatus?.facebook.pageName && (
              <>
                <span>·</span>
                <span>Página: {metaStatus.facebook.pageName}</span>
              </>
            )}
            <span>·</span>
            <span className="tabular-nums">
              {scheduledCount} agendada{scheduledCount === 1 ? '' : 's'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!realOAuthConnected && canManage ? (
            <button
              type="button"
              disabled={oauthLoading}
              onClick={() => void handleConnectMetaOAuth()}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {oauthLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Link2 className="w-3.5 h-3.5 text-[#1877F2]" />
              )}
              Conectar Meta Oficial
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                void loadAllBase();
                if (activeTab === 'metricas') void loadInsightsData();
                if (activeTab === 'campanhas') void loadCampaignsData();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Atualizar
            </button>
          )}

          <button
            type="button"
            onClick={() => openCreatePostModal()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Nova postagem
          </button>
        </div>
      </div>

      {/* Segmented Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100/90 border border-slate-200/70">
          {(
            [
              { id: 'metricas', label: 'Métricas & Acessos', icon: BarChart3 },
              { id: 'postagens', label: `Postagens (${posts.length})`, icon: CalendarIcon },
              { id: 'campanhas', label: 'Campanhas (Meta Ads)', icon: Megaphone },
              { id: 'config', label: 'Conexão Meta Oficial', icon: ShieldCheck },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-2xs border border-slate-200/80'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {(activeTab === 'metricas' || activeTab === 'campanhas') && (
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-white border border-slate-200">
            {(
              [
                { id: '7d', label: '7 dias' },
                { id: '30d', label: '30 dias' },
                { id: '90d', label: '90 dias' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriod(opt.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  period === opt.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* TAB 1: MÉTRICAS & ACESSOS */}
      {activeTab === 'metricas' && (
        <div className="space-y-5">
          {!realOAuthConnected && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1 max-w-2xl">
                <div className="text-sm font-bold text-slate-900">
                  Conecte sua conta oficial da Meta para sincronizar acessos, alcance e publicações automáticas
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Você já pode criar, organizar e agendar o calendário editorial agora. Para publicar automaticamente no Instagram/Facebook e importar alcance, visitas ao perfil e campanhas do Meta Ads em tempo real, autorize sua Página pela Meta Oficial.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveTab('config')}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  Ver checklist
                </button>
                {canManage && (
                  <button
                    type="button"
                    disabled={oauthLoading}
                    onClick={() => void handleConnectMetaOAuth()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                  >
                    {oauthLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Facebook className="w-3.5 h-3.5" />
                    )}
                    Autorizar Meta Oficial
                  </button>
                )}
              </div>
            </div>
          )}

          {/* KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Alcance Social ({period})</span>
                <Eye className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {loadingInsights ? '...' : formatNumberPt(insights?.summary.reach || 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {formatNumberPt(insights?.account.followersCount || 0)} seguidores no Instagram
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Impressões & Visitas</span>
                <TrendingUp className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {loadingInsights
                  ? '...'
                  : formatNumberPt(
                      (insights?.summary.impressions || 0) +
                        (insights?.summary.profileViews || 0)
                    )}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {formatNumberPt(insights?.summary.profileViews || 0)} visitas perfil ·{' '}
                {formatNumberPt(insights?.summary.pageViews || 0)} acessos página
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Engajamento & Cliques</span>
                <MousePointerClick className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {loadingInsights
                  ? '...'
                  : `${(insights?.summary.engagementRate || 0).toFixed(2)}%`}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {formatNumberPt(insights?.summary.websiteClicks || 0)} cliques no link ·{' '}
                {formatNumberPt(insights?.summary.accountsEngaged || 0)} contas engajadas
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Resultados no CRM</span>
                <Users className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {formatCurrencyBrl(crmMetrics.wonRevenue)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {crmMetrics.totalContacts} contatos · {crmMetrics.totalDeals} negócios no funil
              </div>
            </div>
          </div>

          {/* Chart + Top Posts */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between gap-2 mb-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Evolução de Alcance e Acessos
                  </h3>
                  <p className="text-xs text-slate-500">
                    Dados diários sincronizados da Meta Graph API ({period})
                  </p>
                </div>
                {insights?.warning && realOAuthConnected && (
                  <span className="text-[11px] text-amber-700 max-w-xs truncate" title={insights.warning}>
                    {insights.warning}
                  </span>
                )}
              </div>

              {loadingInsights ? (
                <div className="h-[270px] flex items-center justify-center text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin mr-2" />
                  Consultando Meta Insights...
                </div>
              ) : insights && insights.timeline.length > 0 ? (
                <div className="h-[270px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={insights.timeline}
                      margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="mktReachGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#6D28D9" stopOpacity={0.22} />
                          <stop offset="95%" stopColor="#6D28D9" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="mktImpGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#16A34A" stopOpacity={0.18} />
                          <stop offset="95%" stopColor="#16A34A" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: '#64748B' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        tick={{ fontSize: 11, fill: '#64748B' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={{
                          borderRadius: '10px',
                          borderColor: '#E2E8F0',
                          fontSize: '12px',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="reach"
                        name="Alcance IG"
                        stroke="#6D28D9"
                        strokeWidth={2}
                        fill="url(#mktReachGrad)"
                      />
                      <Area
                        type="monotone"
                        dataKey="impressions"
                        name="Impressões FB"
                        stroke="#16A34A"
                        strokeWidth={2}
                        fill="url(#mktImpGrad)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-[270px] flex flex-col items-center justify-center text-center px-6 border border-dashed border-slate-200 rounded-lg bg-slate-50/50">
                  <BarChart3 className="w-7 h-7 text-slate-300 mb-2" />
                  <div className="text-xs font-semibold text-slate-700">
                    {realOAuthConnected
                      ? 'Nenhum dado diário retornado neste período'
                      : 'Gráfico aguardando conexão Meta Oficial'}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1 max-w-sm">
                    {realOAuthConnected
                      ? 'Assim que sua conta tiver publicações e impressões registradas pela Meta, o gráfico será preenchido automaticamente.'
                      : 'Autorize sua Página do Facebook e Instagram Profissional para visualizar a curva real de alcance e acessos.'}
                  </p>
                </div>
              )}
            </div>

            {/* Right column: Top Posts or Editorial Summary */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-slate-900">
                  Publicações Recentes
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveTab('postagens')}
                  className="text-xs font-semibold text-[#6D28D9] hover:underline cursor-pointer"
                >
                  Ver calendário
                </button>
              </div>

              {insights && insights.topPosts.length > 0 ? (
                <div className="divide-y divide-slate-100 flex-1 overflow-y-auto max-h-[270px]">
                  {insights.topPosts.map((tp) => (
                    <div key={tp.id} className="py-2.5 flex items-start gap-2.5">
                      {tp.thumbnailUrl ? (
                        <img
                          src={tp.thumbnailUrl}
                          alt=""
                          className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center text-slate-400 shrink-0">
                          <ImageIcon className="w-4 h-4" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-slate-800 line-clamp-2 leading-snug">
                          {tp.caption}
                        </p>
                        <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500 tabular-nums">
                          <span>{formatNumberPt(tp.likes)} curtidas</span>
                          <span>·</span>
                          <span>{formatNumberPt(tp.comments)} comentários</span>
                          {tp.permalink && (
                            <a
                              href={tp.permalink}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#6D28D9] hover:underline inline-flex items-center gap-0.5 ml-auto"
                            >
                              Abrir
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex-1 flex flex-col justify-between space-y-3">
                  <div className="space-y-2 text-xs text-slate-600">
                    <div className="flex items-center justify-between py-2 border-b border-slate-100">
                      <span>Postagens agendadas</span>
                      <span className="font-bold text-slate-900 tabular-nums">
                        {scheduledCount}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-2 border-b border-slate-100">
                      <span>Publicadas pelo CRM</span>
                      <span className="font-bold text-slate-900 tabular-nums">
                        {publishedCount}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <span>Leads de Redes Sociais</span>
                      <span className="font-bold text-slate-900 tabular-nums">
                        {crmMetrics.socialLeads}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openCreatePostModal()}
                    className="w-full py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                  >
                    Programar próxima postagem
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: CALENDÁRIO & POSTAGENS */}
      {activeTab === 'postagens' && (
        <div className="space-y-4">
          {/* Toolbar */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                <button
                  type="button"
                  onClick={() => setPostViewMode('calendario')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                    postViewMode === 'calendario'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <CalendarIcon className="w-3.5 h-3.5" />
                  Calendário
                </button>
                <button
                  type="button"
                  onClick={() => setPostViewMode('lista')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                    postViewMode === 'lista'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  Lista ({filteredPosts.length})
                </button>
              </div>

              {postViewMode === 'lista' && (
                <div className="inline-flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: 'todos', label: 'Todos' },
                      { id: 'agendado', label: 'Agendadas' },
                      { id: 'publicado', label: 'Publicadas' },
                      { id: 'rascunho', label: 'Rascunhos' },
                      { id: 'erro', label: 'Com erro' },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setPostStatusFilter(st.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        postStatusFilter === st.id
                          ? 'bg-purple-50 text-[#6D28D9] border-purple-200 font-semibold'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {postViewMode === 'calendario' ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setCalendarMonth(
                      new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1)
                    )
                  }
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer"
                  aria-label="Mês anterior"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-sm font-bold text-slate-900 min-w-[140px] text-center">
                  {MONTH_NAMES[calendarMonth.getMonth()]} {calendarMonth.getFullYear()}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setCalendarMonth(
                      new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1)
                    )
                  }
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer"
                  aria-label="Próximo mês"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <input
                type="search"
                value={postSearch}
                onChange={(e) => setPostSearch(e.target.value)}
                placeholder="Buscar por título, legenda ou campanha..."
                className="w-full md:w-64 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/20 focus:border-[#6D28D9]"
              />
            )}
          </div>

          {/* Calendar Grid View */}
          {postViewMode === 'calendario' ? (
            <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
              <div className="min-w-[600px]">
              <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50">
                {WEEKDAYS.map((day) => (
                  <div
                    key={day}
                    className="py-2 px-2 text-center text-[11px] font-semibold text-slate-500 uppercase tracking-wide"
                  >
                    {day}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 divide-x divide-y divide-slate-100">
                {calendarDays.map((cell) => {
                  if (!cell.date) {
                    return <div key={cell.key} className="min-h-[104px] bg-slate-50/40" />;
                  }
                  const isToday =
                    cell.date.toDateString() === new Date().toDateString();
                  return (
                    <div
                      key={cell.key}
                      className="min-h-[108px] p-1.5 flex flex-col group hover:bg-slate-50/60 transition-colors"
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span
                          className={`text-xs font-semibold tabular-nums w-6 h-6 rounded-full flex items-center justify-center ${
                            isToday
                              ? 'bg-[#6D28D9] text-white'
                              : 'text-slate-700'
                          }`}
                        >
                          {cell.date.getDate()}
                        </span>
                        <button
                          type="button"
                          onClick={() => openCreatePostModal(cell.date!)}
                          className="opacity-0 group-hover:opacity-100 p-1 rounded text-slate-400 hover:text-[#6D28D9] hover:bg-purple-50 transition-opacity cursor-pointer"
                          title="Agendar postagem neste dia"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="space-y-1 flex-1 overflow-y-auto max-h-[84px]">
                        {cell.posts.map((p) => {
                          const badge = STATUS_BADGE[p.status] || STATUS_BADGE.rascunho;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => openEditPostModal(p)}
                              className={`w-full text-left px-1.5 py-1 rounded-md border text-[11px] truncate transition-colors cursor-pointer ${badge.cls}`}
                              title={`${p.title} (${badge.label})`}
                            >
                              <span className="font-semibold">
                                {p.scheduledAt
                                  ? new Date(p.scheduledAt).toLocaleTimeString('pt-BR', {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })
                                  : '•'}{' '}
                              </span>
                              {p.title}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
              </div>
            </div>
          ) : (
            /* List View */
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              {loadingPosts ? (
                <div className="p-10 text-center text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin inline mr-2" />
                  Carregando postagens...
                </div>
              ) : filteredPosts.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <CalendarIcon className="w-8 h-8 text-slate-300 mx-auto" />
                  <div className="text-sm font-semibold text-slate-800">
                    Nenhuma postagem encontrada
                  </div>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Crie sua primeira publicação com foto ou vídeo, gere a legenda com IA e agende para publicação automática no Instagram e Facebook.
                  </p>
                  <button
                    type="button"
                    onClick={() => openCreatePostModal()}
                    className="mt-2 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Criar primeira postagem
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
                        <th className="py-2.5 px-4">Postagem</th>
                        <th className="py-2.5 px-3">Canais & Formato</th>
                        <th className="py-2.5 px-3">Agendamento / Envio</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-4 text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {filteredPosts.map((post) => {
                        const badge = STATUS_BADGE[post.status] || STATUS_BADGE.rascunho;
                        const isPublishing = publishingPostId === post.id;
                        return (
                          <tr key={post.id} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4 max-w-md">
                              <div className="flex items-start gap-3">
                                {post.mediaUrl ? (
                                  post.mediaType === 'video' ? (
                                    <div className="w-11 h-11 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                                      <Film className="w-4 h-4" />
                                    </div>
                                  ) : (
                                    <img
                                      src={post.mediaUrl}
                                      alt=""
                                      className="w-11 h-11 rounded-lg object-cover border border-slate-200 shrink-0"
                                    />
                                  )
                                ) : (
                                  <div className="w-11 h-11 rounded-lg bg-slate-100 text-slate-400 flex items-center justify-center shrink-0">
                                    <ImageIcon className="w-4 h-4" />
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-900 truncate">
                                    {post.title}
                                  </div>
                                  <p className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">
                                    {post.caption || 'Sem legenda'}
                                  </p>
                                  {post.lastError && (
                                    <p className="text-[11px] text-red-600 mt-1 flex items-start gap-1">
                                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                      <span>{post.lastError}</span>
                                    </p>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <div className="flex items-center gap-1.5 text-slate-700 font-medium">
                                {post.platforms.includes('instagram') && (
                                  <Instagram className="w-3.5 h-3.5 text-[#E1306C]" />
                                )}
                                {post.platforms.includes('facebook') && (
                                  <Facebook className="w-3.5 h-3.5 text-[#1877F2]" />
                                )}
                                <span className="capitalize">{post.postType}</span>
                              </div>
                              {post.campaignTag && (
                                <div className="text-[11px] text-slate-400 mt-0.5">
                                  {post.campaignTag}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap text-slate-600 tabular-nums">
                              {post.status === 'publicado'
                                ? formatDateTimePt(post.publishedAt)
                                : formatDateTimePt(post.scheduledAt)}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${badge.cls}`}
                              >
                                {badge.label}
                              </span>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap text-right">
                              <div className="inline-flex items-center gap-1">
                                {post.status !== 'publicado' && (
                                  <button
                                    type="button"
                                    disabled={isPublishing}
                                    onClick={() => void handlePublishExistingPost(post)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-60 cursor-pointer"
                                    title="Publicar agora na Meta"
                                  >
                                    {isPublishing ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Send className="w-3 h-3" />
                                    )}
                                    Publicar
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openEditPostModal(post)}
                                  className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                                  title="Editar postagem"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPostToDelete(post)}
                                  className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                                  title="Excluir postagem"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: CAMPANHAS (META ADS & ROI NO CRM) */}
      {activeTab === 'campanhas' && (
        <div className="space-y-4">
          {/* Ad Account Selector Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-slate-900">
                Conta de Anúncios (Meta Ads Manager)
              </div>
              <div className="text-[11px] text-slate-500">
                Controle status, orçamento diário e compare investimento com a receita fechada no Funil de Vendas.
              </div>
            </div>

            {adAccounts.length > 0 ? (
              <select
                value={selectedAdAccountId || ''}
                onChange={(e) => void handleSelectAdAccount(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/20"
              >
                {adAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({acc.id})
                  </option>
                ))}
              </select>
            ) : !realOAuthConnected && canManage ? (
              <button
                type="button"
                disabled={oauthLoading}
                onClick={() => void handleConnectMetaOAuth()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                <Facebook className="w-3.5 h-3.5" />
                Conectar Meta Ads (OAuth)
              </button>
            ) : null}
          </div>

          {/* Campaigns + CRM ROI KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Investimento Meta Ads ({period})</div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
                {formatCurrencyBrl(campaignsData?.totals.spend || 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {formatNumberPt(campaignsData?.totals.impressions || 0)} impressões
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Cliques & CTR</div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
                {formatNumberPt(campaignsData?.totals.clicks || 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                CTR {(campaignsData?.totals.ctr || 0).toFixed(2)}%
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Leads de Campanha & CPL</div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
                {formatNumberPt(campaignsData?.totals.leads || 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                Custo/lead: {formatCurrencyBrl(campaignsData?.totals.cpl || 0)}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Receita Fechada no CRM</div>
              <div className="mt-1.5 text-2xl font-bold text-emerald-700 tabular-nums">
                {formatCurrencyBrl(crmMetrics.wonRevenue)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {roasValue !== null
                  ? `ROAS estimado: ${roasValue.toFixed(2)}x`
                  : `${crmMetrics.wonDealsCount} venda${crmMetrics.wonDealsCount === 1 ? '' : 's'} fechada${crmMetrics.wonDealsCount === 1 ? '' : 's'}`}
              </div>
            </div>
          </div>

          {/* Campaigns Data Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loadingCampaigns ? (
              <div className="p-10 text-center text-xs text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin inline mr-2" />
                Carregando campanhas do Meta Ads...
              </div>
            ) : campaignsData && campaignsData.campaigns.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
                      <th className="py-2.5 px-4">Campanha</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Orçamento/dia</th>
                      <th className="py-2.5 px-3 text-right">Investido</th>
                      <th className="py-2.5 px-3 text-right">Cliques (CTR)</th>
                      <th className="py-2.5 px-3 text-right">Leads (CPL)</th>
                      <th className="py-2.5 px-4 text-right">Controles</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {campaignsData.campaigns.map((camp) => {
                      const isActive = camp.status === 'ACTIVE';
                      const busy = togglingCampaignId === camp.id;
                      return (
                        <tr key={camp.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">
                              {camp.name}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {camp.objective.replace(/^OUTCOME_/, '')} · ID {camp.id}
                            </div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                                isActive
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-slate-100 text-slate-600 border-slate-200'
                              }`}
                            >
                              {isActive ? 'Ativa' : 'Pausada'}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap font-medium text-slate-800">
                            {camp.dailyBudgetBrl !== null
                              ? formatCurrencyBrl(camp.dailyBudgetBrl)
                              : 'Conjunto'}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap font-semibold text-slate-900">
                            {formatCurrencyBrl(camp.spend)}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap text-slate-700">
                            {formatNumberPt(camp.clicks)}{' '}
                            <span className="text-slate-400">({camp.ctr.toFixed(1)}%)</span>
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap text-slate-700">
                            {formatNumberPt(camp.leads)}{' '}
                            <span className="text-slate-400">
                              ({formatCurrencyBrl(camp.cpl)})
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busy || !canManage}
                                onClick={() => void handleToggleCampaignStatus(camp)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                                  isActive
                                    ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                    : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                }`}
                              >
                                {busy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : isActive ? (
                                  <Pause className="w-3 h-3" />
                                ) : (
                                  <Play className="w-3 h-3" />
                                )}
                                {isActive ? 'Pausar' : 'Ativar'}
                              </button>
                              {camp.dailyBudgetBrl !== null && canManage && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBudgetModalCampaign(camp);
                                    setBudgetInput(String(camp.dailyBudgetBrl));
                                  }}
                                  className="px-2 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium cursor-pointer"
                                >
                                  Orçamento
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-10 text-center space-y-2">
                <Megaphone className="w-8 h-8 text-slate-300 mx-auto" />
                <div className="text-sm font-semibold text-slate-800">
                  {campaignsData?.warning || 'Nenhuma campanha encontrada nesta conta de anúncios'}
                </div>
                <p className="text-xs text-slate-500 max-w-lg mx-auto">
                  As campanhas criadas no Meta Ads (anúncios para WhatsApp, Instagram Direct ou tráfego local) aparecem automaticamente aqui assim que a conta de anúncios estiver autorizada via Meta Oficial.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: CHECKLIST & CONFIGURAÇÃO META OFICIAL */}
      {activeTab === 'config' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Status da Integração Oficial Meta
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Checklist de requisitos para publicação automática, métricas reais e controle de campanhas.
              </p>
            </div>

            <div className="divide-y divide-slate-100 text-xs">
              <div className="py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-900">
                    1. App Meta no Servidor (META_APP_ID / META_APP_SECRET)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Configurado uma única vez pela LAEMA nas variáveis de ambiente do servidor.
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold shrink-0 ${
                    metaStatus?.oauthConfigured
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {metaStatus?.oauthConfigured ? 'Configurado' : 'Pendente'}
                </span>
              </div>

              <div className="py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-900">
                    2. Autorização OAuth da Empresa ({activeCompany.name})
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {realOAuthConnected
                      ? `Conectado à Página "${metaStatus?.facebook.pageName}"${metaStatus?.instagram.username ? ` e @${metaStatus.instagram.username}` : ''}.`
                      : 'Clique no botão abaixo para autorizar a Página do Facebook e Instagram Profissional.'}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold shrink-0 ${
                    realOAuthConnected
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}
                >
                  {realOAuthConnected ? 'Ativo' : 'Desconectado'}
                </span>
              </div>

              <div className="py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-900">
                    3. Conta de Anúncios (Meta Ads)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {metaStatus?.adAccountId
                      ? `${metaStatus.adAccountName || metaStatus.adAccountId}`
                      : 'Detectada automaticamente após o login OAuth com permissão de anúncios.'}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold shrink-0 ${
                    metaStatus?.adAccountId
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}
                >
                  {metaStatus?.adAccountId ? 'Vinculada' : 'Opcional'}
                </span>
              </div>

              <div className="py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-900">
                    4. Publicador Automático em Segundo Plano
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Verifica postagens agendadas a cada 30 segundos no servidor mesmo com o navegador fechado.
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-md border text-[11px] font-semibold bg-emerald-50 text-emerald-700 border-emerald-200 shrink-0">
                  Operacional
                </span>
              </div>
            </div>

            {canManage && (
              <button
                type="button"
                disabled={oauthLoading}
                onClick={() => void handleConnectMetaOAuth()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold cursor-pointer"
              >
                {oauthLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Facebook className="w-4 h-4" />
                )}
                {realOAuthConnected
                  ? 'Reconectar / Renovar permissões Meta Oficial'
                  : 'Conectar Meta Oficial (Instagram + Facebook + Ads)'}
              </button>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Configuração no Meta for Developers
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Cadastre esta URL de redirecionamento OAuth e solicite as permissões abaixo no seu App Meta.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-slate-700">
                URL de Redirecionamento OAuth Válida
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={oauthCallbackUrl}
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-mono text-slate-700"
                />
                <button
                  type="button"
                  onClick={() => void handleCopyText('oauth', oauthCallbackUrl)}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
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

            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-slate-700">
                Permissões Meta utilizadas por este módulo
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-slate-600 font-mono">
                {[
                  'pages_manage_posts',
                  'pages_read_engagement',
                  'read_insights',
                  'instagram_content_publish',
                  'instagram_manage_insights',
                  'ads_read',
                  'ads_management',
                  'instagram_basic',
                ].map((scope) => (
                  <div
                    key={scope}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200/70"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="truncate">{scope}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CRIAR / EDITAR POSTAGEM */}
      {postModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl border border-slate-200 my-6 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {editingPostId ? 'Editar postagem' : 'Nova postagem'}
                </h3>
                <p className="text-xs text-slate-500">
                  Programe para publicação automática ou envie agora para o Instagram e Facebook.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPostModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
              {/* Platforms & Format */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Onde publicar
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => togglePostPlatform('instagram')}
                      className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        postPlatforms.includes('instagram')
                          ? 'bg-pink-50 border-pink-300 text-[#C13584]'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Instagram className="w-3.5 h-3.5" />
                      Instagram
                    </button>
                    <button
                      type="button"
                      onClick={() => togglePostPlatform('facebook')}
                      className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        postPlatforms.includes('facebook')
                          ? 'bg-blue-50 border-blue-300 text-[#1877F2]'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Facebook className="w-3.5 h-3.5" />
                      Facebook
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Formato
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'feed', label: 'Feed' },
                        { id: 'reel', label: 'Reels' },
                        { id: 'story', label: 'Stories' },
                      ] as const
                    ).map((fmt) => (
                      <button
                        key={fmt.id}
                        type="button"
                        onClick={() => setPostFormat(fmt.id)}
                        className={`py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                          postFormat === fmt.id
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {fmt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Title + Campaign Tag */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Título interno (calendário)
                  </label>
                  <input
                    type="text"
                    value={postTitle}
                    onChange={(e) => setPostTitle(e.target.value)}
                    placeholder="Ex: Promoção Vigas de Peroba"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/20 focus:border-[#6D28D9]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Campanha / Etiqueta (opcional)
                  </label>
                  <input
                    type="text"
                    value={postCampaignTag}
                    onChange={(e) => setPostCampaignTag(e.target.value)}
                    placeholder="Ex: Feirão de Telhados"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/20 focus:border-[#6D28D9]"
                  />
                </div>
              </div>

              {/* Media Upload */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-700">
                    Mídia (Imagem JPG/PNG/WEBP ou Vídeo MP4 até 20 MB)
                  </label>
                  {postMediaUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setPostMediaUrl('');
                        setPostMediaType(null);
                      }}
                      className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer"
                    >
                      Remover mídia
                    </button>
                  )}
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,video/mp4"
                  onChange={handleMediaFileSelected}
                  className="hidden"
                />

                {postMediaUrl ? (
                  <div className="flex items-center gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50">
                    {postMediaType === 'video' ? (
                      <video
                        src={postMediaUrl}
                        controls
                        className="w-24 h-24 rounded-lg object-cover bg-black shrink-0"
                      />
                    ) : (
                      <img
                        src={postMediaUrl}
                        alt="Pré-visualização"
                        className="w-24 h-24 rounded-lg object-cover border border-slate-200 shrink-0"
                      />
                    )}
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="text-xs font-semibold text-slate-800">
                        {postMediaType === 'video' ? 'Vídeo pronto para envio' : 'Imagem pronta para envio'}
                      </div>
                      <input
                        type="text"
                        value={postMediaUrl}
                        onChange={(e) => setPostMediaUrl(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-mono text-slate-600"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <button
                      type="button"
                      disabled={uploadingMedia}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer shrink-0"
                    >
                      {uploadingMedia ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Upload className="w-4 h-4" />
                      )}
                      Enviar foto ou vídeo
                    </button>
                    <input
                      type="url"
                      value={postMediaUrl}
                      onChange={(e) => {
                        setPostMediaUrl(e.target.value);
                        setPostMediaType(
                          e.target.value.toLowerCase().endsWith('.mp4') ? 'video' : 'image'
                        );
                      }}
                      placeholder="Ou cole um link público HTTPS de imagem/vídeo..."
                      className="flex-1 px-3 py-2.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/20"
                    />
                  </div>
                )}
              </div>

              {/* Caption + AI Generator */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-700">
                    Legenda da publicação
                  </label>
                  <button
                    type="button"
                    onClick={() => setAiOpen((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#6D28D9] hover:underline cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Gerar legenda com IA
                  </button>
                </div>

                {aiOpen && (
                  <div className="mb-2.5 p-3 rounded-xl border border-purple-200 bg-purple-50/50 space-y-2.5">
                    <div className="text-[11px] font-semibold text-[#6D28D9]">
                      Assistente de Legendas ({activeCompany.name})
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={aiTopic}
                        onChange={(e) => setAiTopic(e.target.value)}
                        placeholder="Ex: Lote novo de madeira tratada para pergolado com 10% de desconto"
                        className="flex-1 px-3 py-1.5 rounded-lg border border-purple-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/20"
                      />
                      <select
                        value={aiTone}
                        onChange={(e) => setAiTone(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-purple-200 bg-white text-xs font-medium text-slate-700"
                      >
                        <option value="comercial">Comercial</option>
                        <option value="promocional">Promocional</option>
                        <option value="tecnico">Técnico / Profissional</option>
                        <option value="institucional">Institucional</option>
                      </select>
                      <button
                        type="button"
                        disabled={generatingAi}
                        onClick={() => void handleGenerateAiCaption()}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-60"
                      >
                        {generatingAi ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        Gerar
                      </button>
                    </div>
                  </div>
                )}

                <textarea
                  rows={5}
                  maxLength={2200}
                  value={postCaption}
                  onChange={(e) => setPostCaption(e.target.value)}
                  placeholder="Escreva a legenda, chamada para o WhatsApp e hashtags..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/20 focus:border-[#6D28D9]"
                />
                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                  <span>Dica: inclua chamada para o WhatsApp para converter seguidores em leads.</span>
                  <span>{postCaption.length} / 2200</span>
                </div>
              </div>

              {/* Schedule Date/Time */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Data e horário do agendamento
                </label>
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                  <input
                    type="datetime-local"
                    value={postScheduledAt}
                    onChange={(e) => setPostScheduledAt(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-300 text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/20 focus:border-[#6D28D9]"
                  />
                </div>
              </div>
            </div>

            <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={savingPost}
                onClick={() => void handleSubmitPost('rascunho')}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                Salvar rascunho
              </button>
              <button
                type="button"
                disabled={savingPost}
                onClick={() => void handleSubmitPost('agendado')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {savingPost ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CalendarIcon className="w-3.5 h-3.5" />
                )}
                Agendar postagem
              </button>
              <button
                type="button"
                disabled={savingPost}
                onClick={() => void handleSubmitPost('publicar')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {savingPost ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                Publicar agora
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: EDITAR ORÇAMENTO DIÁRIO META ADS */}
      {budgetModalCampaign && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm border border-slate-200 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Ajustar orçamento diário
              </h3>
              <button
                type="button"
                onClick={() => setBudgetModalCampaign(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Campanha: <span className="font-semibold text-slate-900">{budgetModalCampaign.name}</span>
            </p>
            <form onSubmit={handleSaveCampaignBudget} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Novo orçamento diário (R$)
                </label>
                <input
                  type="number"
                  min={5}
                  max={100000}
                  step="0.01"
                  required
                  value={budgetInput}
                  onChange={(e) => setBudgetInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/20"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setBudgetModalCampaign(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingBudget}
                  className="px-3.5 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {savingBudget ? 'Salvando...' : 'Atualizar no Meta Ads'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: CONFIRMAR EXCLUSÃO DE POSTAGEM */}
      {postToDelete && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm border border-slate-200 p-6 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Excluir postagem?</h3>
            <p className="text-xs text-slate-600">
              Tem certeza que deseja remover <span className="font-semibold text-slate-900">{postToDelete.title}</span> do calendário?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deletingPost}
                onClick={() => setPostToDelete(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingPost}
                onClick={() => void handleConfirmDeletePost()}
                className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {deletingPost ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

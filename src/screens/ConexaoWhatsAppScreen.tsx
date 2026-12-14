import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BadgeCheck,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  Power,
  QrCode,
  RefreshCw,
  Send,
  Server,
  ShieldCheck,
  Smartphone,
  Trash2,
  Users,
  Webhook,
  WifiOff,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import {
  BaileysStatusResponse,
  WaAntiBanProfile,
  WaAntiBanSnapshot,
  WaProviderType,
  connectWhatsApp,
  disconnectMetaCloud,
  disconnectWhatsApp,
  getWhatsAppStatus,
  restartWhatsAppSession,
  saveMetaCloudConfig,
  sendWhatsAppMessage,
  switchWhatsAppProvider,
  testMetaCloudConnection,
  updateWhatsAppAntiBanConfig,
} from '../services/whatsappApi';

export const ConexaoWhatsAppScreen: React.FC = () => {
  const {
    activeCompany,
    updateActiveCompany,
    setActiveSection,
    syncContactsFromWhatsApp,
    clearAndResyncContacts,
    syncOldConversations,
    logAudit,
    showToast,
  } = useCrm();

  const [wa, setWa] = useState<BaileysStatusResponse>({
    status:
      activeCompany.whatsapp.status === 'conectado'
        ? 'connected'
        : 'disconnected',
    qrDataUrl: null,
    qrUpdatedAt: null,
    phoneNumber: activeCompany.whatsapp.number,
    pushName: null,
    deviceLabel: activeCompany.whatsapp.device || 'WhatsApp Web (Baileys)',
    lastSync: activeCompany.whatsapp.lastSync,
    messagesToday: activeCompany.whatsapp.messagesToday,
    contactsCount: 0,
    lastError: null,
    provider: activeCompany.whatsapp.provider || 'baileys',
  });

  const [actionLoading, setActionLoading] = useState(false);
  const [switchingProvider, setSwitchingProvider] = useState(false);
  const [syncingContacts, setSyncingContacts] = useState(false);
  const [syncingChats, setSyncingChats] = useState(false);
  const [serverOffline, setServerOffline] = useState(false);

  // Baileys test send state
  const [testPhone, setTestPhone] = useState('');
  const [testMessage, setTestMessage] = useState(
    'Olá! Esta é uma mensagem de teste enviada pelo Laema CRM via WhatsApp.'
  );
  const [sendingTest, setSendingTest] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  // Meta Cloud API form state
  const [metaPhoneNumberId, setMetaPhoneNumberId] = useState('');
  const [metaWabaId, setMetaWabaId] = useState('');
  const [metaAccessToken, setMetaAccessToken] = useState('');
  const [metaAppSecret, setMetaAppSecret] = useState('');
  const [metaVerifyToken, setMetaVerifyToken] = useState('');
  const [metaApiVersion, setMetaApiVersion] = useState('v21.0');
  const [showMetaToken, setShowMetaToken] = useState(false);
  const [showMetaSecret, setShowMetaSecret] = useState(false);
  const [savingMetaConfig, setSavingMetaConfig] = useState(false);
  const [testingMetaConn, setTestingMetaConn] = useState(false);
  const [copiedField, setCopiedField] = useState<'webhook' | 'verify' | null>(null);

  // Meta Cloud API test send state (supports both template & free text)
  const [metaTestMode, setMetaTestMode] = useState<'template' | 'text'>('template');
  const [metaTestPhone, setMetaTestPhone] = useState('');
  const [metaTestTemplateName, setMetaTestTemplateName] = useState('hello_world');
  const [metaTestTemplateLang, setMetaTestTemplateLang] = useState('en_US');
  const [metaTestText, setMetaTestText] = useState(
    'Olá! Esta é uma mensagem de teste enviada via API Oficial da Meta pelo Laema CRM.'
  );
  const [sendingMetaTest, setSendingMetaTest] = useState(false);
  const [metaTestFeedback, setMetaTestFeedback] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  const hydratedCompanyRef = useRef<string | null>(null);

  // Reset local form hydration whenever active company changes
  useEffect(() => {
    hydratedCompanyRef.current = null;
    setMetaAccessToken('');
    setMetaAppSecret('');
    setMetaTestFeedback(null);
    setTestFeedback(null);
  }, [activeCompany.id]);

  const syncCompanyState = useCallback(
    (snapshot: BaileysStatusResponse) => {
      const nextProvider: WaProviderType =
        snapshot.provider === 'meta_cloud' ? 'meta_cloud' : 'baileys';
      updateActiveCompany((comp) => ({
        ...comp,
        whatsapp: {
          ...comp.whatsapp,
          status: snapshot.status === 'connected' ? 'conectado' : 'desconectado',
          provider: nextProvider,
          number: snapshot.phoneNumber || comp.whatsapp.number,
          device: snapshot.deviceLabel || comp.whatsapp.device,
          lastSync: snapshot.lastSync || comp.whatsapp.lastSync,
        },
      }));
    },
    [updateActiveCompany]
  );

  const hydrateMetaFormFromSnapshot = useCallback(
    (snapshot: BaileysStatusResponse, force = false) => {
      const mc = snapshot.metaCloud;
      if (!mc) return;
      if (!force && hydratedCompanyRef.current === activeCompany.id) return;
      hydratedCompanyRef.current = activeCompany.id;
      setMetaPhoneNumberId(mc.phoneNumberId || '');
      setMetaWabaId(mc.wabaId || '');
      setMetaVerifyToken(mc.verifyToken || '');
      setMetaApiVersion(mc.apiVersion || 'v21.0');
    },
    [activeCompany.id]
  );

  const pollCallbacksRef = useRef({ logAudit, showToast, syncCompanyState });
  pollCallbacksRef.current = { logAudit, showToast, syncCompanyState };

  const pollStatus = useCallback(async () => {
    try {
      const snapshot = await getWhatsAppStatus();
      setServerOffline(false);
      hydrateMetaFormFromSnapshot(snapshot, false);
      setWa((prev) => {
        if (
          prev.provider === 'baileys' &&
          snapshot.provider === 'baileys' &&
          prev.status !== 'connected' &&
          snapshot.status === 'connected'
        ) {
          pollCallbacksRef.current.showToast('WhatsApp pareado com sucesso via Baileys!', 'success');
          pollCallbacksRef.current.logAudit(
            'Conectou sessão real do WhatsApp (Baileys)',
            snapshot.phoneNumber || 'WhatsApp Web'
          );
        }
        return snapshot;
      });
      pollCallbacksRef.current.syncCompanyState(snapshot);
    } catch {
      setServerOffline(true);
    }
  }, [hydrateMetaFormFromSnapshot]);

  useEffect(() => {
    void pollStatus();
    const timer = window.setInterval(() => {
      void pollStatus();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [pollStatus]);

  const activeProvider: WaProviderType =
    wa.provider === 'meta_cloud' ? 'meta_cloud' : 'baileys';
  const metaCloud = wa.metaCloud;

  const handleSwitchProvider = async (nextProvider: WaProviderType) => {
    if (nextProvider === activeProvider || switchingProvider) return;
    setSwitchingProvider(true);
    const res = await switchWhatsAppProvider(nextProvider);
    setSwitchingProvider(false);
    if (!res.ok || !res.status) {
      showToast(res.error || 'Não foi possível alternar a plataforma.', 'warning');
      return;
    }
    setWa(res.status);
    hydrateMetaFormFromSnapshot(res.status, true);
    syncCompanyState(res.status);
    showToast(
      nextProvider === 'meta_cloud'
        ? 'Modo API Oficial da Meta (WhatsApp Cloud API) ativado para esta empresa!'
        : 'Modo Baileys (WhatsApp Web · Padrão) ativado para esta empresa!',
      'success'
    );
    logAudit(
      `Alterou plataforma WhatsApp para ${
        nextProvider === 'meta_cloud' ? 'API Oficial da Meta (Cloud API)' : 'Baileys'
      }`,
      activeCompany.name
    );
  };

  const handleCopyText = async (value: string, field: 'webhook' | 'verify') => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      showToast('Copiado para a área de transferência!', 'success');
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 2000);
    } catch {
      showToast('Não foi possível copiar automaticamente. Selecione e copie o texto.', 'warning');
    }
  };

  const handleSaveMetaConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhoneId = metaPhoneNumberId.trim();
    const cleanWabaId = metaWabaId.trim();
    if (!/^\d{6,30}$/.test(cleanPhoneId)) {
      showToast(
        'Informe o Phone Number ID válido (apenas números, obtido no Meta for Developers).',
        'warning'
      );
      return;
    }
    if (!metaAccessToken.trim() && !metaCloud?.hasAccessToken) {
      showToast(
        'Informe o Token de Acesso Permanente (System User Token) da Meta.',
        'warning'
      );
      return;
    }

    setSavingMetaConfig(true);
    const res = await saveMetaCloudConfig({
      phoneNumberId: cleanPhoneId,
      wabaId: cleanWabaId || undefined,
      accessToken: metaAccessToken.trim() || undefined,
      appSecret: metaAppSecret.trim() || undefined,
      verifyToken: metaVerifyToken.trim() || undefined,
      apiVersion: metaApiVersion,
      activateProvider: true,
      verifyNow: true,
    });
    setSavingMetaConfig(false);

    if (res.status) {
      setWa(res.status);
      hydrateMetaFormFromSnapshot(res.status, true);
      syncCompanyState(res.status);
    }

    if (res.ok && res.verified) {
      setMetaAccessToken('');
      setMetaAppSecret('');
      showToast(
        'Credenciais salvas e validadas com sucesso na API Oficial da Meta!',
        'success'
      );
      logAudit(
        'Configurou e validou API Oficial da Meta (WhatsApp Cloud API)',
        res.status?.metaCloud?.displayPhoneNumber || cleanPhoneId
      );
    } else {
      showToast(
        res.error ||
          'Credenciais salvas, mas a Meta retornou erro na validação. Verifique o Phone Number ID e o Token.',
        'warning'
      );
    }
  };

  const handleTestMetaConnection = async () => {
    setTestingMetaConn(true);
    const res = await testMetaCloudConnection();
    setTestingMetaConn(false);
    if (res.status) {
      setWa(res.status);
      syncCompanyState(res.status);
    }
    if (res.ok && res.verified) {
      showToast(
        `Conexão oficial validada! Número: ${
          res.status?.metaCloud?.displayPhoneNumber || metaPhoneNumberId
        }`,
        'success'
      );
    } else {
      showToast(
        res.error || 'Não foi possível validar a conexão com a API Oficial da Meta.',
        'warning'
      );
    }
  };

  const handleDisconnectMetaCloud = async () => {
    setActionLoading(true);
    const res = await disconnectMetaCloud();
    setActionLoading(false);
    if (res.status) {
      setWa(res.status);
      hydrateMetaFormFromSnapshot(res.status, true);
      syncCompanyState(res.status);
    }
    if (res.ok) {
      setMetaAccessToken('');
      setMetaAppSecret('');
      showToast(
        'Credenciais da API Oficial da Meta removidas com segurança.',
        'warning'
      );
      logAudit('Desconectou API Oficial da Meta (WhatsApp Cloud API)', activeCompany.name);
    } else {
      showToast(res.error || 'Erro ao desconectar API Oficial da Meta.', 'warning');
    }
  };

  const handleSendMetaTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setMetaTestFeedback(null);
    if (!metaTestPhone.trim()) {
      const msg = 'Informe o número de destino com DDD (ex.: 34999998888).';
      setMetaTestFeedback({ tone: 'error', message: msg });
      showToast(msg, 'warning');
      return;
    }
    if (metaTestMode === 'template' && !metaTestTemplateName.trim()) {
      const msg = 'Informe o nome do template aprovado na Meta (ex.: hello_world).';
      setMetaTestFeedback({ tone: 'error', message: msg });
      showToast(msg, 'warning');
      return;
    }
    if (metaTestMode === 'text' && !metaTestText.trim()) {
      const msg = 'Digite a mensagem de teste.';
      setMetaTestFeedback({ tone: 'error', message: msg });
      showToast(msg, 'warning');
      return;
    }

    setSendingMetaTest(true);
    const res =
      metaTestMode === 'template'
        ? await sendWhatsAppMessage(
            metaTestPhone,
            '',
            undefined,
            undefined,
            undefined,
            {
              templateName: metaTestTemplateName.trim(),
              templateLang: metaTestTemplateLang.trim() || 'en_US',
            }
          )
        : await sendWhatsAppMessage(metaTestPhone, metaTestText.trim());
    setSendingMetaTest(false);

    if (res.ok) {
      const targetLabel = res.phone || metaTestPhone;
      const msg =
        metaTestMode === 'template'
          ? `Template "${metaTestTemplateName.trim()}" enviado com sucesso via API Oficial Meta para ${targetLabel}!`
          : `Mensagem enviada com sucesso via API Oficial Meta para ${targetLabel}!`;
      setMetaTestFeedback({ tone: 'success', message: msg });
      showToast(msg, 'success');
      logAudit('Enviou mensagem de teste via API Oficial Meta', targetLabel);
    } else {
      const errMsg = res.error || 'Erro ao enviar via API Oficial da Meta.';
      setMetaTestFeedback({ tone: 'error', message: errMsg });
      showToast(errMsg, 'warning');
    }
  };

  // --- Baileys handlers ---
  const handleSyncOldChats = async () => {
    setSyncingChats(true);
    const res = await syncOldConversations();
    setSyncingChats(false);
    if (!res.ok) {
      showToast(res.error || 'Erro ao sincronizar conversas antigas.', 'warning');
      return;
    }
    if ((res.importedMessages || 0) > 0) {
      showToast(
        `Sincronização concluída! ${res.importedMessages} mensagem(ns) antiga(s) importada(s) em ${res.importedConversations || 1} conversa(s).`,
        'success'
      );
    } else {
      showToast(
        `Agenda atualizada (${res.total || 0} contatos). Nenhuma mensagem mais antiga nova foi retornada pelo aparelho agora — para puxar o histórico inicial completo, desconecte e reconecte via QR Code.`,
        'info'
      );
    }
    void pollStatus();
  };

  const handleGenerateQr = async (forceFresh = false) => {
    setActionLoading(true);
    try {
      const snapshot = await connectWhatsApp(forceFresh);
      setServerOffline(false);
      setWa((prev) => ({ ...prev, ...snapshot, provider: 'baileys' }));
      showToast(
        'Solicitando QR Code oficial do WhatsApp via Baileys...',
        'info'
      );
      window.setTimeout(() => {
        void pollStatus();
      }, 1000);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Erro ao gerar QR Code.',
        'warning'
      );
    } finally {
      setActionLoading(false);
    }
  };

  const handleDisconnect = async () => {
    setActionLoading(true);
    try {
      const snapshot = await disconnectWhatsApp();
      setWa((prev) => ({ ...prev, ...snapshot }));
      syncCompanyState(snapshot);
      logAudit(
        'Desconectou sessão do WhatsApp (Baileys)',
        wa.phoneNumber || activeCompany.whatsapp.number
      );
      showToast(
        'Sessão desconectada e credenciais limpas. Gere um novo QR Code para parear novamente.',
        'warning'
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Erro ao desconectar sessão.',
        'warning'
      );
    } finally {
      setActionLoading(false);
    }
  };

  const handleRestartSession = async () => {
    setActionLoading(true);
    try {
      const snapshot = await restartWhatsAppSession();
      setWa((prev) => ({ ...prev, ...snapshot }));
      syncCompanyState(snapshot);
      showToast(
        'Reiniciando sessão do WhatsApp para retomar recebimento de chamadas...',
        'success'
      );
      window.setTimeout(() => {
        void pollStatus();
      }, 2000);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Erro ao reiniciar sessão.',
        'warning'
      );
    } finally {
      setActionLoading(false);
    }
  };

  const handleSyncContacts = async () => {
    setSyncingContacts(true);
    const res = await syncContactsFromWhatsApp(true);
    setSyncingContacts(false);
    if (res.error) {
      showToast(res.error, 'warning');
      return;
    }
    void pollStatus();
    showToast(
      res.total > 0
        ? `${res.total} contato(s) do WhatsApp sincronizado(s) na aba Contatos.`
        : 'Sincronização solicitada. Novos contatos aparecerão na aba Contatos.',
      res.total > 0 ? 'success' : 'info'
    );
  };

  const handleClearAndResync = async () => {
    setSyncingContacts(true);
    const res = await clearAndResyncContacts();
    setSyncingContacts(false);
    if (res.error) {
      showToast(res.error, 'warning');
      return;
    }
    void pollStatus();
    showToast(
      res.resynced && res.total > 0
        ? `Contatos antigos apagados! ${res.total} contato(s) sincronizados do número oficial.`
        : 'Contatos antigos zerados com sucesso! Prontos para sincronizar o número oficial.',
      'success'
    );
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestFeedback(null);
    if (!testPhone.trim() || !testMessage.trim()) {
      const msg = 'Informe o número com DDD e a mensagem de teste.';
      setTestFeedback({ tone: 'error', message: msg });
      showToast(msg, 'warning');
      return;
    }
    setSendingTest(true);
    const res = await sendWhatsAppMessage(testPhone, testMessage);
    setSendingTest(false);
    if (res.ok) {
      const targetLabel = res.phone || testPhone;
      const msg = `Mensagem enviada com sucesso para ${targetLabel}!`;
      setTestFeedback({ tone: 'success', message: msg });
      showToast(msg, 'success');
      logAudit('Enviou mensagem de teste via Baileys', targetLabel);
    } else {
      const errMsg = res.error || 'Não foi possível enviar a mensagem.';
      setTestFeedback({ tone: 'error', message: errMsg });
      showToast(errMsg, 'warning');
    }
  };

  const [savingAntiBan, setSavingAntiBan] = useState(false);
  const currentAntiBan: WaAntiBanSnapshot = wa.antiBan || {
    enabled: true,
    profile: 'aquecido',
    minDelaySec: 15,
    maxDelaySec: 35,
    batchSize: 20,
    batchPauseMinutes: 6,
    dailyLimit: 160,
    simulateTyping: true,
    sentTodayProactive: 0,
    currentBatchCount: 0,
    cooldownUntil: null,
    nextAllowedSendAt: null,
    dayKey: '',
  };

  const handleApplyAntiBanProfile = async (
    profile: WaAntiBanProfile,
    overrides?: Partial<WaAntiBanSnapshot>
  ) => {
    setSavingAntiBan(true);
    const res = await updateWhatsAppAntiBanConfig({
      profile,
      ...overrides,
    });
    setSavingAntiBan(false);
    if (res.ok && res.antiBan) {
      setWa((prev) => ({ ...prev, antiBan: res.antiBan }));
      showToast(
        `Limitador Anti-Banimento atualizado para esta conta (${activeCompany.name})!`,
        'success'
      );
      logAudit(
        `Atualizou limitador Anti-Banimento (${profile})`,
        activeCompany.name
      );
    } else {
      showToast(res.error || 'Erro ao atualizar limitador.', 'warning');
    }
  };

  const isConnected = wa.status === 'connected';
  const isConnecting = wa.status === 'connecting';
  const hasValidQr =
    activeProvider === 'baileys' &&
    wa.status === 'qr' &&
    typeof wa.qrDataUrl === 'string' &&
    wa.qrDataUrl.startsWith('data:image/png;base64,');

  const metaWebhookUrl =
    metaCloud?.webhookUrl ||
    `${window.location.origin}/api/whatsapp/meta-cloud/webhook/${encodeURIComponent(
      activeCompany.id || 'laema'
    )}`;

  return (
    <div className="p-4 lg:p-6 max-w-[1440px] mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            Conexão WhatsApp
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Escolha a plataforma de conexão desta empresa ({activeCompany.name}):{' '}
            <strong>Baileys (QR Code · Padrão)</strong> ou{' '}
            <strong>API Oficial da Meta (WhatsApp Cloud API)</strong>.
          </p>
        </div>
      </div>

      {/* Platform Selector (Available for all existing & newly registered companies) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <button
          type="button"
          disabled={switchingProvider}
          onClick={() => handleSwitchProvider('baileys')}
          className={`text-left p-5 rounded-[14px] border-2 transition-all cursor-pointer relative ${
            activeProvider === 'baileys'
              ? 'border-[#6D28D9] bg-purple-50/40 shadow-xs'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className={`w-11 h-11 rounded-[12px] flex items-center justify-center shrink-0 ${
                  activeProvider === 'baileys'
                    ? 'bg-[#6D28D9] text-white'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                <QrCode className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-display font-bold text-base text-slate-900">
                    Baileys (WhatsApp Web)
                  </span>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-slate-100 text-slate-700 border border-slate-200">
                    Padrão
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pareamento imediato via QR Code · Sem taxa por mensagem
                </p>
              </div>
            </div>
            {activeProvider === 'baileys' && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 text-[11px] font-bold shrink-0">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Ativo
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600 mt-3 leading-relaxed">
            Ideal para conectar seu aparelho WhatsApp ou WhatsApp Business em segundos, com sincronização de agenda, envio de mídias e Escudo Anti-Banimento integrado.
          </p>
        </button>

        <button
          type="button"
          disabled={switchingProvider}
          onClick={() => handleSwitchProvider('meta_cloud')}
          className={`text-left p-5 rounded-[14px] border-2 transition-all cursor-pointer relative ${
            activeProvider === 'meta_cloud'
              ? 'border-blue-600 bg-blue-50/40 shadow-xs'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className={`w-11 h-11 rounded-[12px] flex items-center justify-center shrink-0 ${
                  activeProvider === 'meta_cloud'
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                <BadgeCheck className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-display font-bold text-base text-slate-900">
                    API Oficial da Meta (Cloud API)
                  </span>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-blue-100 text-blue-800 border border-blue-200">
                    Oficial Meta
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Integração oficial Meta Business · Alta estabilidade e escala
                </p>
              </div>
            </div>
            {activeProvider === 'meta_cloud' ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 text-[11px] font-bold shrink-0">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Ativo
              </span>
            ) : (
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-semibold shrink-0">
                Usar Meta
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600 mt-3 leading-relaxed">
            Conecte diretamente via WhatsApp Business Cloud API usando o Phone Number ID e Token Permanente da Meta. Sem necessidade de celular ligado e com recebimento via Webhook em tempo real.
          </p>
        </button>
      </div>

      {serverOffline && (
        <div className="bg-amber-50 border border-amber-200 rounded-[12px] p-4 flex items-start gap-3 text-amber-900">
          <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-sm">
            <div className="font-semibold">
              Servidor de conexão WhatsApp não respondeu
            </div>
            <p className="text-xs text-amber-800 mt-0.5">
              Aguarde alguns segundos após o reinício do servidor e tente novamente.
            </p>
          </div>
        </div>
      )}

      {/* ==================== META CLOUD API (OFICIAL) MODE ==================== */}
      {activeProvider === 'meta_cloud' ? (
        <div className="space-y-6">
          {/* Meta Cloud Status Banner */}
          <div className="bg-white border border-slate-200/80 rounded-[12px] p-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-100">
              <div className="flex items-center gap-3.5">
                <div
                  className={`w-12 h-12 rounded-[12px] flex items-center justify-center shrink-0 ${
                    metaCloud?.verified
                      ? 'bg-emerald-50 text-emerald-600'
                      : metaCloud?.configured
                      ? 'bg-amber-50 text-amber-600'
                      : 'bg-blue-50 text-blue-600'
                  }`}
                >
                  {metaCloud?.verified ? (
                    <BadgeCheck className="w-6 h-6" />
                  ) : (
                    <Globe className="w-6 h-6" />
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        metaCloud?.verified
                          ? 'bg-emerald-500'
                          : metaCloud?.configured
                          ? 'bg-amber-500'
                          : 'bg-slate-400'
                      }`}
                    />
                    <h3 className="font-display font-bold text-lg text-slate-900">
                      {metaCloud?.verified
                        ? 'API Oficial da Meta conectada'
                        : metaCloud?.configured
                        ? 'Credenciais salvas — aguardando validação'
                        : 'Configure sua conta WhatsApp Business (Meta)'}
                    </h3>
                  </div>
                  <p className="text-sm text-slate-600 tabular-nums">
                    {metaCloud?.verified
                      ? `${metaCloud.displayPhoneNumber || metaCloud.phoneNumberId}${
                          metaCloud.verifiedName ? ` · ${metaCloud.verifiedName}` : ''
                        }`
                      : 'Preencha o Phone Number ID e o Token Permanente abaixo para ativar'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {metaCloud?.configured && (
                  <>
                    <button
                      type="button"
                      disabled={testingMetaConn}
                      onClick={handleTestMetaConnection}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] border border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100 disabled:opacity-60 text-sm font-medium whitespace-nowrap"
                    >
                      <RefreshCw
                        className={`w-4 h-4 ${testingMetaConn ? 'animate-spin' : ''}`}
                      />
                      Validar na Meta
                    </button>
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={handleDisconnectMetaCloud}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] border border-slate-300 bg-white text-red-700 hover:bg-red-50 disabled:opacity-60 text-sm font-medium whitespace-nowrap"
                    >
                      <Power className="w-4 h-4" />
                      Desconectar API Oficial
                    </button>
                  </>
                )}
              </div>
            </div>

            {metaCloud?.lastError && (
              <div className="mt-4 p-3 rounded-[10px] bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{metaCloud.lastError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-5">
              <div>
                <div className="text-xs text-slate-500">Número oficial verificado</div>
                <div className="font-semibold text-sm text-slate-900 mt-0.5 tabular-nums">
                  {metaCloud?.displayPhoneNumber || 'Não validado'}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Qualidade na Meta</div>
                <div className="font-semibold text-sm text-slate-900 mt-0.5">
                  {metaCloud?.qualityRating || (metaCloud?.verified ? 'GREEN' : '—')}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Mensagens via Meta hoje</div>
                <div className="font-display font-bold text-lg text-slate-900 mt-0.5 tabular-nums">
                  {metaCloud?.messagesToday ?? 0}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Último evento Webhook</div>
                <div className="font-semibold text-sm text-slate-900 mt-0.5 tabular-nums">
                  {metaCloud?.lastWebhookAt
                    ? new Date(metaCloud.lastWebhookAt).toLocaleString('pt-BR', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : 'Aguardando primeiro evento'}
                </div>
              </div>
            </div>
          </div>

          {/* Credentials Form + Webhook Setup Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Credentials Form */}
            <form
              onSubmit={handleSaveMetaConfig}
              className="lg:col-span-7 bg-white border border-slate-200/80 rounded-[12px] p-6 space-y-4"
            >
              <div className="flex items-start gap-3 pb-3 border-b border-slate-100">
                <div className="w-10 h-10 rounded-[10px] bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-base text-slate-900">
                    Credenciais da API Oficial (WhatsApp Cloud API)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    As chaves desta empresa ficam criptografadas no servidor (AES-256) e nunca são expostas no navegador.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ID do Número de Telefone (Phone Number ID) *
                  </label>
                  <input
                    type="text"
                    required
                    value={metaPhoneNumberId}
                    onChange={(e) => setMetaPhoneNumberId(e.target.value.replace(/\D/g, ''))}
                    placeholder="Ex.: 109876543210987"
                    className="w-full rounded-[10px] border border-slate-300 px-3 py-2 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ID da Conta WhatsApp Business (WABA ID)
                  </label>
                  <input
                    type="text"
                    value={metaWabaId}
                    onChange={(e) => setMetaWabaId(e.target.value.replace(/\D/g, ''))}
                    placeholder="Ex.: 101234567890123 (opcional)"
                    className="w-full rounded-[10px] border border-slate-300 px-3 py-2 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Token de Acesso Permanente (System User Token) *
                  </label>
                  {metaCloud?.hasAccessToken && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                      <Lock className="w-3 h-3" />
                      Salvo ({metaCloud.accessTokenMasked})
                    </span>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showMetaToken ? 'text' : 'password'}
                    value={metaAccessToken}
                    onChange={(e) => setMetaAccessToken(e.target.value)}
                    placeholder={
                      metaCloud?.hasAccessToken
                        ? 'Deixe em branco para manter o token salvo, ou cole um novo'
                        : 'Cole o token permanente gerado no Meta Business Suite (EAA...)'
                    }
                    className="w-full rounded-[10px] border border-slate-300 pl-3 pr-10 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowMetaToken((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    title={showMetaToken ? 'Ocultar token' : 'Mostrar token'}
                  >
                    {showMetaToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-xs font-semibold text-slate-700">
                      App Secret da Meta (Recomendado)
                    </label>
                    {metaCloud?.hasAppSecret && (
                      <span className="text-[10px] font-semibold text-emerald-700">
                        Assinatura ativa
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={showMetaSecret ? 'text' : 'password'}
                      value={metaAppSecret}
                      onChange={(e) => setMetaAppSecret(e.target.value)}
                      placeholder={
                        metaCloud?.hasAppSecret
                          ? 'Deixe em branco para manter o salvo'
                          : 'Valida assinatura HMAC do Webhook'
                      }
                      className="w-full rounded-[10px] border border-slate-300 pl-3 pr-10 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowMetaSecret((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      title={showMetaSecret ? 'Ocultar secret' : 'Mostrar secret'}
                    >
                      {showMetaSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Versão da Graph API
                  </label>
                  <select
                    value={metaApiVersion}
                    onChange={(e) => setMetaApiVersion(e.target.value)}
                    className="w-full rounded-[10px] border border-slate-300 px-3 py-2 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  >
                    <option value="v22.0">v22.0</option>
                    <option value="v21.0">v21.0 (Recomendado)</option>
                    <option value="v20.0">v20.0</option>
                  </select>
                </div>
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                <p className="text-[11px] text-slate-500">
                  Ao salvar, o sistema testa as credenciais diretamente na Graph API da Meta.
                </p>
                <button
                  type="submit"
                  disabled={savingMetaConfig}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[10px] bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold shadow-2xs"
                >
                  {savingMetaConfig ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <BadgeCheck className="w-4 h-4" />
                  )}
                  {savingMetaConfig
                    ? 'Validando na Meta...'
                    : 'Salvar e validar conexão na Meta'}
                </button>
              </div>
            </form>

            {/* Webhook Configuration Card */}
            <div className="lg:col-span-5 bg-white border border-slate-200/80 rounded-[12px] p-6 space-y-4">
              <div className="flex items-start gap-3 pb-3 border-b border-slate-100">
                <div className="w-10 h-10 rounded-[10px] bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  <Webhook className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-base text-slate-900">
                    Webhook para Receber Mensagens
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Cole estes dois dados em <strong>WhatsApp &gt; Configuração &gt; Webhook</strong> no painel Meta for Developers.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  URL de Callback (exclusiva desta empresa)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={metaWebhookUrl}
                    className="flex-1 rounded-[10px] border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 font-mono truncate"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopyText(metaWebhookUrl, 'webhook')}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-[10px] border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 shrink-0"
                  >
                    {copiedField === 'webhook' ? (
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
                  Token de Verificação (Verify Token)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={metaVerifyToken}
                    onChange={(e) => setMetaVerifyToken(e.target.value)}
                    placeholder="Token de verificação do Webhook"
                    className="flex-1 rounded-[10px] border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopyText(metaVerifyToken, 'verify')}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-[10px] border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 shrink-0"
                  >
                    {copiedField === 'verify' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    Copiar
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Gerado automaticamente para esta empresa. Se editar, clique em &ldquo;Salvar e validar&rdquo; ao lado.
                </p>
              </div>

              <div className="rounded-[10px] bg-slate-50 border border-slate-200/80 p-3.5 space-y-1.5 text-xs text-slate-600">
                <div className="font-bold text-slate-800">Passo a passo rápido na Meta:</div>
                <ol className="list-decimal list-inside space-y-1">
                  <li>
                    Acesse <strong>developers.facebook.com</strong> e abra seu app com produto <strong>WhatsApp</strong>.
                  </li>
                  <li>
                    Em <strong>Configuração da API</strong>, copie o <strong>Phone Number ID</strong> e gere um <strong>Token Permanente</strong> no Gerenciador de Negócios.
                  </li>
                  <li>
                    Em <strong>Configuração &gt; Webhook</strong>, cole a URL e o Verify Token acima e assine o campo <strong>messages</strong>.
                  </li>
                  <li>
                    Pronto! Mensagens, fotos, PDFs, áudios e vídeos recebidos entram automaticamente na <strong>Caixa de entrada</strong>.
                  </li>
                </ol>
              </div>
            </div>
          </div>

          {/* Test Send via Meta Cloud API */}
          <div className="bg-white border border-slate-200/80 rounded-[12px] p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  Testar envio pela API Oficial da Meta
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pela regra da Meta, use um <strong>Template aprovado</strong> (como <code>hello_world</code>) para iniciar o primeiro contato, ou <strong>Texto livre</strong> se o cliente já respondeu nas últimas 24 horas.
                </p>
              </div>
              <div className="inline-flex rounded-[10px] bg-slate-100 p-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setMetaTestMode('template')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    metaTestMode === 'template'
                      ? 'bg-white text-blue-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Template Oficial
                </button>
                <button
                  type="button"
                  onClick={() => setMetaTestMode('text')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    metaTestMode === 'text'
                      ? 'bg-white text-blue-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Texto Livre (24h)
                </button>
              </div>
            </div>

            <form onSubmit={handleSendMetaTest} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Número de destino (com DDD)
                  </label>
                  <input
                    type="text"
                    value={metaTestPhone}
                    onChange={(e) => setMetaTestPhone(e.target.value)}
                    placeholder="Ex.: 34999998888 ou 5534999998888"
                    className="w-full rounded-[10px] border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  />
                </div>

                {metaTestMode === 'template' ? (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Nome do Template na Meta
                      </label>
                      <input
                        type="text"
                        value={metaTestTemplateName}
                        onChange={(e) => setMetaTestTemplateName(e.target.value)}
                        placeholder="Ex.: hello_world"
                        className="w-full rounded-[10px] border border-slate-300 px-3 py-2 text-sm text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Idioma do Template
                      </label>
                      <select
                        value={metaTestTemplateLang}
                        onChange={(e) => setMetaTestTemplateLang(e.target.value)}
                        className="w-full rounded-[10px] border border-slate-300 px-3 py-2 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                      >
                        <option value="en_US">en_US (padrão hello_world)</option>
                        <option value="pt_BR">pt_BR (Português Brasil)</option>
                      </select>
                    </div>
                  </>
                ) : (
                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Mensagem de texto livre
                    </label>
                    <input
                      type="text"
                      value={metaTestText}
                      onChange={(e) => setMetaTestText(e.target.value)}
                      className="w-full rounded-[10px] border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                    />
                  </div>
                )}
              </div>

              {metaTestFeedback && (
                <div
                  className={`p-2.5 rounded-[10px] text-xs flex items-start gap-2 ${
                    metaTestFeedback.tone === 'success'
                      ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border border-red-200 text-red-800'
                  }`}
                >
                  {metaTestFeedback.tone === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  )}
                  <span>{metaTestFeedback.message}</span>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={sendingMetaTest || !metaCloud?.configured}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[10px] bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium"
                >
                  <Send className="w-4 h-4" />
                  {sendingMetaTest ? 'Enviando via Meta...' : 'Enviar teste oficial'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : (
        /* ==================== BAILEYS (WHATSAPP WEB · PADRÃO) MODE ==================== */
        <>
          {/* Status Card */}
          <div className="bg-white border border-slate-200/80 rounded-[12px] p-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-100">
              <div className="flex items-center gap-3.5">
                <div
                  className={`w-12 h-12 rounded-[12px] flex items-center justify-center shrink-0 ${
                    isConnected
                      ? 'bg-emerald-50 text-emerald-600'
                      : isConnecting || hasValidQr
                      ? 'bg-amber-50 text-amber-600'
                      : 'bg-red-50 text-red-600'
                  }`}
                >
                  {isConnected ? (
                    <CheckCircle2 className="w-6 h-6" />
                  ) : isConnecting ? (
                    <Loader2 className="w-6 h-6 animate-spin" />
                  ) : hasValidQr ? (
                    <QrCode className="w-6 h-6" />
                  ) : (
                    <WifiOff className="w-6 h-6" />
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        isConnected
                          ? 'bg-emerald-500'
                          : isConnecting || hasValidQr
                          ? 'bg-amber-500 animate-pulse'
                          : 'bg-red-500'
                      }`}
                    />
                    <h3 className="font-display font-bold text-lg text-slate-900">
                      {isConnected
                        ? 'Número conectado'
                        : hasValidQr
                        ? 'Aguardando leitura do QR Code'
                        : isConnecting
                        ? 'Conectando aos servidores do WhatsApp...'
                        : 'Número desconectado'}
                    </h3>
                  </div>
                  <p className="text-sm text-slate-600 tabular-nums">
                    {isConnected
                      ? `${wa.phoneNumber || activeCompany.whatsapp.number}${
                          wa.pushName ? ` · ${wa.pushName}` : ''
                        }`
                      : 'Nenhum aparelho pareado nesta sessão'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                {!isConnected && (
                  <button
                    type="button"
                    disabled={actionLoading || isConnecting}
                    onClick={() => handleGenerateQr(wa.status === 'error' || hasValidQr)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-sm font-medium whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`w-4 h-4 ${actionLoading || isConnecting ? 'animate-spin' : ''}`}
                    />
                    {hasValidQr ? 'Gerar novo QR Code' : 'Gerar QR Code'}
                  </button>
                )}
                {(isConnected || hasValidQr || isConnecting) && (
                  <>
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={handleRestartSession}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 disabled:opacity-60 text-sm font-medium whitespace-nowrap"
                      title="Reiniciar sessão do WhatsApp sem perder o pareamento para retomar mensagens travadas"
                    >
                      <RefreshCw className={`w-4 h-4 ${actionLoading ? 'animate-spin' : ''}`} />
                      Reiniciar sessão
                    </button>
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={handleDisconnect}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] border border-slate-300 bg-white text-red-700 hover:bg-red-50 disabled:opacity-60 text-sm font-medium whitespace-nowrap"
                    >
                      <Power className="w-4 h-4" />
                      Desconectar
                    </button>
                  </>
                )}
              </div>
            </div>

            {wa.lastError && (
              <div className="mt-4 p-3 rounded-[10px] bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{wa.lastError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-5">
              <div>
                <div className="text-xs text-slate-500">Última sincronização</div>
                <div className="font-semibold text-sm text-slate-900 mt-0.5 tabular-nums">
                  {wa.lastSync || 'Ainda não sincronizado'}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Contatos sincronizados</div>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="font-display font-bold text-lg text-slate-900 tabular-nums">
                    {wa.contactsCount ?? 0}
                  </span>
                  {isConnected && (
                    <button
                      type="button"
                      onClick={() => setActiveSection('contatos')}
                      className="text-xs font-medium text-[#6D28D9] hover:underline"
                    >
                      Ver contatos
                    </button>
                  )}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Mensagens via Baileys hoje</div>
                <div className="font-display font-bold text-lg text-slate-900 mt-0.5 tabular-nums">
                  {wa.messagesToday}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Sessão / Aparelho</div>
                <div className="font-semibold text-sm text-slate-900 mt-0.5 flex items-center gap-1.5">
                  <Smartphone className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="truncate">{wa.deviceLabel}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Real Baileys QR Code & Server Persistence Card */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-7 bg-white border border-slate-200/80 rounded-[12px] p-6 flex flex-col sm:flex-row items-center gap-6">
              <div className="shrink-0 flex flex-col items-center">
                {isConnected ? (
                  <div className="w-56 h-56 rounded-[12px] bg-emerald-50 border border-emerald-200 flex flex-col items-center justify-center p-5 text-center">
                    <CheckCircle2 className="w-12 h-12 text-emerald-600 mb-2" />
                    <div className="font-display font-bold text-sm text-emerald-900">
                      WhatsApp conectado
                    </div>
                    <p className="text-xs text-emerald-700 mt-1 tabular-nums">
                      {wa.phoneNumber || 'Sessão ativa'}
                    </p>
                  </div>
                ) : hasValidQr ? (
                  <div className="flex flex-col items-center">
                    <div className="p-2.5 bg-white rounded-[12px] border-2 border-emerald-500/40 shadow-sm">
                      <img
                        src={wa.qrDataUrl!}
                        alt="QR Code real do WhatsApp (Baileys)"
                        className="w-52 h-52 object-contain rounded-md"
                      />
                    </div>
                    <span className="mt-2.5 text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-md">
                      QR Code real ativo · Atualiza automaticamente
                    </span>
                  </div>
                ) : isConnecting ? (
                  <div className="w-56 h-56 rounded-[12px] bg-slate-50 border border-slate-200 flex flex-col items-center justify-center p-5 text-center">
                    <Loader2 className="w-10 h-10 text-[#6D28D9] animate-spin mb-3" />
                    <div className="font-semibold text-sm text-slate-900">
                      Gerando QR Code real...
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      Conectando ao WhatsApp Web via Baileys
                    </p>
                  </div>
                ) : (
                  <div className="w-56 h-56 rounded-[12px] bg-slate-50 border border-dashed border-slate-300 flex flex-col items-center justify-center p-5 text-center">
                    <QrCode className="w-11 h-11 text-slate-400 mb-3" />
                    <div className="font-semibold text-sm text-slate-800">
                      Sessão desconectada
                    </div>
                    <p className="text-xs text-slate-500 mt-1 mb-3">
                      Gere um QR Code oficial para escanear com seu WhatsApp.
                    </p>
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={() => handleGenerateQr(false)}
                      className="px-3.5 py-2 rounded-[10px] bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-xs font-semibold"
                    >
                      Gerar QR Code
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <h3 className="font-display font-bold text-base text-slate-900">
                  Como conectar ou trocar o aparelho
                </h3>
                <ol className="space-y-2 text-sm text-slate-600 list-decimal list-inside">
                  <li>
                    Clique em <strong>Gerar QR Code</strong> para iniciar uma sessão real via Baileys.
                  </li>
                  <li>
                    Abra o WhatsApp ou WhatsApp Business no celular da empresa.
                  </li>
                  <li>
                    Toque no menu (<strong>⋮</strong> no Android ou{' '}
                    <strong>Configurações</strong> no iPhone) e selecione{' '}
                    <strong>Aparelhos conectados</strong>.
                  </li>
                  <li>
                    Toque em <strong>Conectar um aparelho</strong> e aponte a câmera para o QR Code ao lado.
                  </li>
                </ol>
                <p className="text-xs text-slate-500 pt-1">
                  O código QR expira e é renovado automaticamente pelo WhatsApp a cada poucos segundos até ser escaneado.
                </p>
              </div>
            </div>

            <div className="lg:col-span-5 bg-white border border-slate-200/80 rounded-[12px] p-6 flex flex-col justify-between">
              {isConnected ? (
                <form onSubmit={handleSendTest} className="space-y-4">
                  <div>
                    <h3 className="font-display font-bold text-base text-slate-900">
                      Testar envio real
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                      O sistema verifica automaticamente o número (com ou sem o 9º dígito) diretamente no WhatsApp antes de enviar.
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Número de destino (com DDD)
                    </label>
                    <input
                      type="text"
                      value={testPhone}
                      onChange={(e) => setTestPhone(e.target.value)}
                      placeholder="Ex.: 34999998888 ou 5534999998888"
                      className="w-full rounded-[10px] border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-[#6D28D9]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Mensagem
                    </label>
                    <textarea
                      rows={3}
                      value={testMessage}
                      onChange={(e) => setTestMessage(e.target.value)}
                      className="w-full rounded-[10px] border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-[#6D28D9]"
                    />
                  </div>
                  {testFeedback && (
                    <div
                      className={`p-2.5 rounded-[10px] text-xs flex items-start gap-2 ${
                        testFeedback.tone === 'success'
                          ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border border-red-200 text-red-800'
                      }`}
                    >
                      {testFeedback.tone === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      )}
                      <span>{testFeedback.message}</span>
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={sendingTest}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[10px] bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-sm font-medium"
                  >
                    <Send className="w-4 h-4" />
                    {sendingTest ? 'Validando e enviando...' : 'Enviar mensagem de teste'}
                  </button>
                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        disabled={syncingContacts}
                        onClick={handleSyncContacts}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 hover:text-emerald-800 disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${syncingContacts ? 'animate-spin' : ''}`}
                        />
                        {syncingContacts ? 'Sincronizando...' : 'Sincronizar agenda'}
                      </button>
                      <button
                        type="button"
                        disabled={syncingChats}
                        onClick={handleSyncOldChats}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-purple-700 hover:text-purple-800 disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${syncingChats ? 'animate-spin' : ''}`}
                        />
                        {syncingChats
                          ? 'Sincronizando conversas...'
                          : 'Sincronizar conversas antigas'}
                      </button>
                      <button
                        type="button"
                        disabled={syncingContacts}
                        onClick={handleClearAndResync}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 hover:text-rose-800 disabled:opacity-60"
                        title="Apagar contatos do número anterior e puxar apenas do número oficial conectado"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Zerar contatos antigos e ressincronizar
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveSection('contatos')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#6D28D9] hover:underline"
                    >
                      <Users className="w-3.5 h-3.5" />
                      Abrir Contatos
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <div>
                    <div className="w-10 h-10 rounded-[10px] bg-purple-50 text-[#6D28D9] flex items-center justify-center mb-3">
                      <Server className="w-5 h-5" />
                    </div>
                    <h3 className="font-display font-bold text-base text-slate-900">
                      Sessão salva no servidor
                    </h3>
                    <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                      Assim que o QR Code for lido, as credenciais criptografadas do Baileys ficam salvas no servidor. As mensagens recebidas chegam automaticamente na <strong>Caixa de entrada</strong> e as respostas enviadas por lá são disparadas no WhatsApp real.
                    </p>
                  </div>
                  <div className="mt-5 pt-4 border-t border-slate-100 text-xs text-slate-500">
                    Reconexão automática ativa · Mensagem fora do horário integrada.
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Escudo Anti-Banimento & Limitador Inteligente de Disparos (Padrão ativo para contas existentes e novas) */}
          <div className="bg-white border border-slate-200/80 rounded-[12px] p-6 space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="flex items-start gap-3.5">
                <div className="w-11 h-11 rounded-[12px] bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display font-bold text-base text-slate-900">
                      Escudo Anti-Banimento &amp; Limitador de Disparos (Baileys)
                    </h3>
                    <span
                      className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold uppercase tracking-wider ${
                        currentAntiBan.enabled
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                          : 'bg-amber-100 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {currentAntiBan.enabled ? 'Proteção Ativa' : 'Pausado'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Aplicado automaticamente em todas as empresas existentes e futuras do SaaS. Protege o chip com atraso aleatório entre envios, pausa entre lotes e simulação de digitação humana (&ldquo;digitando...&rdquo;). Respostas diretas a clientes que acabaram de chamar na Caixa de Entrada nunca ficam retidas.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={savingAntiBan}
                  onClick={() =>
                    handleApplyAntiBanProfile(currentAntiBan.profile, {
                      enabled: !currentAntiBan.enabled,
                    })
                  }
                  className={`px-3.5 py-2 rounded-[10px] text-xs font-semibold border transition-colors ${
                    currentAntiBan.enabled
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                      : 'border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {currentAntiBan.enabled ? 'Escudo Ativado' : 'Ativar Escudo'}
                </button>
              </div>
            </div>

            {/* Seleção de Perfil do Chip */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              <button
                type="button"
                disabled={savingAntiBan}
                onClick={() => handleApplyAntiBanProfile('novo')}
                className={`text-left p-4 rounded-[12px] border transition-all cursor-pointer ${
                  currentAntiBan.profile === 'novo'
                    ? 'border-emerald-500 bg-emerald-50/50 ring-2 ring-emerald-500/15'
                    : 'border-slate-200 hover:border-slate-300 bg-slate-50/40'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">
                    1. Chip Novo (Aquecimento &lt; 30 dias)
                  </span>
                  {currentAntiBan.profile === 'novo' && (
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded">
                      Selecionado
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 mt-1.5 leading-relaxed">
                  Intervalo aleatório de <strong>25s a 50s</strong> · Lotes de{' '}
                  <strong>15 mensagens</strong> com pausa de <strong>8 min</strong> · Teto de{' '}
                  <strong>45 disparos/dia</strong>.
                </p>
              </button>

              <button
                type="button"
                disabled={savingAntiBan}
                onClick={() => handleApplyAntiBanProfile('aquecido')}
                className={`text-left p-4 rounded-[12px] border transition-all cursor-pointer ${
                  currentAntiBan.profile === 'aquecido'
                    ? 'border-emerald-500 bg-emerald-50/50 ring-2 ring-emerald-500/15'
                    : 'border-slate-200 hover:border-slate-300 bg-slate-50/40'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">
                    2. Chip Aquecido (Padrão Recomendado)
                  </span>
                  {currentAntiBan.profile === 'aquecido' && (
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded">
                      Padrão Ativo
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 mt-1.5 leading-relaxed">
                  Intervalo aleatório de <strong>15s a 35s</strong> · Lotes de{' '}
                  <strong>20 mensagens</strong> com pausa de <strong>6 min</strong> · Teto de{' '}
                  <strong>160 disparos/dia</strong>.
                </p>
              </button>

              <button
                type="button"
                disabled={savingAntiBan}
                onClick={() => handleApplyAntiBanProfile('veterano')}
                className={`text-left p-4 rounded-[12px] border transition-all cursor-pointer ${
                  currentAntiBan.profile === 'veterano'
                    ? 'border-emerald-500 bg-emerald-50/50 ring-2 ring-emerald-500/15'
                    : 'border-slate-200 hover:border-slate-300 bg-slate-50/40'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">
                    3. Chip Consolidado (&gt; 6 meses ativo)
                  </span>
                  {currentAntiBan.profile === 'veterano' && (
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded">
                      Selecionado
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 mt-1.5 leading-relaxed">
                  Intervalo aleatório de <strong>15s a 30s</strong> · Lotes de{' '}
                  <strong>25 mensagens</strong> com pausa de <strong>5 min</strong> · Teto de{' '}
                  <strong>260 disparos/dia</strong>.
                </p>
              </button>
            </div>

            {/* Métricas em Tempo Real do Limitador */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
              <div className="p-3.5 rounded-[10px] bg-slate-50 border border-slate-200/80">
                <div className="text-[11px] text-slate-500">
                  Intervalo Aleatório (Anti-Robô)
                </div>
                <div className="font-display font-bold text-base text-slate-900 mt-0.5 tabular-nums">
                  {currentAntiBan.minDelaySec}s – {currentAntiBan.maxDelaySec}s
                </div>
                <div className="text-[10px] text-emerald-700 font-medium mt-0.5">
                  + Simulação &ldquo;digitando...&rdquo;
                </div>
              </div>

              <div className="p-3.5 rounded-[10px] bg-slate-50 border border-slate-200/80">
                <div className="text-[11px] text-slate-500">
                  Lote Atual / Pausa Automática
                </div>
                <div className="font-display font-bold text-base text-slate-900 mt-0.5 tabular-nums">
                  {currentAntiBan.currentBatchCount} / {currentAntiBan.batchSize} envios
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Respiro de {currentAntiBan.batchPauseMinutes} min a cada lote
                </div>
              </div>

              <div className="p-3.5 rounded-[10px] bg-slate-50 border border-slate-200/80">
                <div className="text-[11px] text-slate-500">
                  Disparos Proativos Hoje
                </div>
                <div className="font-display font-bold text-base text-slate-900 mt-0.5 tabular-nums">
                  {currentAntiBan.sentTodayProactive} / {currentAntiBan.dailyLimit}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Zera automaticamente à meia-noite
                </div>
              </div>

              <div className="p-3.5 rounded-[10px] bg-slate-50 border border-slate-200/80">
                <div className="text-[11px] text-slate-500">
                  Status da Fila Anti-Ban
                </div>
                <div className="font-semibold text-xs text-slate-900 mt-1 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  {currentAntiBan.cooldownUntil &&
                  currentAntiBan.cooldownUntil > Date.now() ? (
                    <span className="text-amber-700 font-bold tabular-nums">
                      Em respiro ({Math.ceil((currentAntiBan.cooldownUntil - Date.now()) / 60000)} min)
                    </span>
                  ) : currentAntiBan.nextAllowedSendAt &&
                    currentAntiBan.nextAllowedSendAt > Date.now() ? (
                    <span className="text-purple-700 font-bold tabular-nums">
                      Aguardando delay ({Math.ceil((currentAntiBan.nextAllowedSendAt - Date.now()) / 1000)}s)
                    </span>
                  ) : (
                    <span className="text-emerald-700 font-bold">
                      Pronto para envio seguro
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Chat 1-a-1 sempre liberado
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

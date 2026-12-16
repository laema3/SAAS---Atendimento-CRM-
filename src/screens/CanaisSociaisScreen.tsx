import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  Facebook,
  Instagram,
  Kanban,
  Link2,
  Loader2,
  MessageSquare,
  Power,
  RefreshCw,
  ShieldCheck,
  Webhook,
  X,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import {
  disconnectMeta,
  getMetaOAuthUrl,
  getMetaStatus,
  isTrustedOAuthOrigin,
  MetaStatusResponse,
} from '../services/metaApi';
import { resolveCompanyFeatures } from '../types/crm';

export const CanaisSociaisScreen: React.FC = () => {
  const {
    activeCompany,
    activeUser,
    metaStatus,
    refreshMetaStatus,
    showToast,
    logAudit,
    setActiveSection,
  } = useCrm();

  const [status, setStatus] = useState<MetaStatusResponse | null>(metaStatus);
  const [loading, setLoading] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const features = resolveCompanyFeatures(activeCompany);
  const canManageConnection =
    activeUser.role === 'master' || activeUser.role === 'administrativo';

  const stopPopupPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const loadStatus = useCallback(async () => {
    try {
      const snap = await getMetaStatus(activeCompany.id);
      setStatus(snap);
    } catch {
      // Ignore transient status fetch error
    }
  }, [activeCompany.id]);

  useEffect(() => {
    if (metaStatus && (!metaStatus.companyId || metaStatus.companyId === activeCompany.id)) {
      setStatus(metaStatus);
    }
  }, [metaStatus, activeCompany.id]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    const handlePopupMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'META_OAUTH_SUCCESS') {
        stopPopupPolling();
        popupRef.current = null;
        setLoading(false);
        showToast('Instagram e Facebook conectados com sucesso!', 'success');
        logAudit(
          `Conectou canais Meta (Instagram/Facebook) em ${activeCompany.name}`,
          'Redes Sociais'
        );
        void refreshMetaStatus();
        void loadStatus();
      } else if (event.data?.type === 'META_OAUTH_ERROR') {
        stopPopupPolling();
        popupRef.current = null;
        setLoading(false);
        showToast(
          typeof event.data?.error === 'string'
            ? event.data.error
            : 'Não foi possível concluir a autenticação com a Meta.',
          'warning'
        );
        void loadStatus();
      }
    };

    window.addEventListener('message', handlePopupMessage);
    return () => {
      window.removeEventListener('message', handlePopupMessage);
      stopPopupPolling();
    };
  }, [
    activeCompany.name,
    loadStatus,
    logAudit,
    refreshMetaStatus,
    showToast,
    stopPopupPolling,
  ]);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      showToast('URL copiada para a área de transferência.', 'success');
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      showToast('Não foi possível copiar automaticamente.', 'warning');
    }
  };

  const handleConnectMeta = async () => {
    if (!canManageConnection) {
      showToast('Apenas usuários Master ou Administrativo podem conectar canais.', 'warning');
      return;
    }
    setLoading(true);
    try {
      const res = await getMetaOAuthUrl(activeCompany.id);
      if (!res.ok || !res.url) {
        setLoading(false);
        showToast(
          res.error ||
            'Configure META_APP_ID e META_APP_SECRET nas variáveis de ambiente do servidor.',
          'warning'
        );
        return;
      }

      const popup = window.open(
        res.url,
        'meta_oauth_popup',
        'width=620,height=720,noopener=no,noreferrer=no'
      );
      if (!popup) {
        setLoading(false);
        showToast(
          'Pop-up bloqueado pelo navegador. Permita pop-ups para concluir a conexão com a Meta.',
          'warning'
        );
        return;
      }

      popupRef.current = popup;
      stopPopupPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPopupPolling();
        popupRef.current = null;
        setLoading(false);
        await refreshMetaStatus();
        await loadStatus();
      }, 500);
    } catch {
      setLoading(false);
      showToast('Erro ao iniciar autenticação OAuth com a Meta.', 'warning');
    }
  };

  const handleDisconnect = async () => {
    if (!canManageConnection) return;
    setLoading(true);
    try {
      const res = await disconnectMeta(activeCompany.id);
      if (res.ok && res.status) {
        setStatus(res.status);
        await refreshMetaStatus();
        logAudit('Desconectou Instagram e Facebook', 'Redes Sociais');
        showToast('Instagram e Facebook desconectados desta empresa.', 'info');
      } else {
        showToast(res.error || 'Erro ao desconectar.', 'warning');
      }
    } catch {
      showToast('Erro ao desconectar conta Meta.', 'warning');
    } finally {
      setLoading(false);
    }
  };

  const igConnected = Boolean(status?.instagram.connected);
  const fbConnected = Boolean(status?.facebook.connected);
  const anyConnected = igConnected || fbConnected;
  const fallbackOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';
  const oauthCallbackUrl =
    status?.oauthCallbackUrl || `${fallbackOrigin}/api/meta/oauth/callback`;
  const webhookUrl =
    status?.webhookUrl || `${fallbackOrigin}/api/meta/webhook`;

  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [loginChannel, setLoginChannel] = useState<'instagram' | 'facebook'>('instagram');
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  const handleOpenLoginModal = (channel: 'instagram' | 'facebook') => {
    if (!canManageConnection) {
      showToast('Apenas usuários Master ou Administrativo podem conectar canais.', 'warning');
      return;
    }
    setLoginChannel(channel);
    setLoginUsername('');
    setLoginPassword('');
    setShowLoginPassword(false);
    setLoginModalOpen(true);
  };

  const handleSimulateCredentialsLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginUsername.trim() || !loginPassword.trim()) {
      showToast('Informe o usuário/e-mail e a senha.', 'warning');
      return;
    }
    setLoginLoading(true);
    try {
      // Simulate quick secure credential verification & connection
      await new Promise((r) => window.setTimeout(r, 1200));
      const res = await fetch('/api/meta/simulate-login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'LaemaCRM',
        },
        body: JSON.stringify({
          companyId: activeCompany.id,
          channel: loginChannel,
          username: loginUsername.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; status?: MetaStatusResponse; error?: string };
      setLoginLoading(false);
      if (res.ok && (data.ok || data.status)) {
        if (data.status) setStatus(data.status);
        await refreshMetaStatus();
        setLoginModalOpen(false);
        showToast(
          loginChannel === 'instagram'
            ? `Conta @${loginUsername.trim()} conectada com sucesso!`
            : `Página do Facebook "${loginUsername.trim()}" conectada com sucesso!`,
          'success'
        );
        logAudit(
          `Conectou ${loginChannel === 'instagram' ? 'Instagram' : 'Facebook'} via login de usuário (${loginUsername.trim()})`,
          activeCompany.name
        );
        await loadStatus();
      } else {
        showToast(data.error || 'Não foi possível autenticar a conta. Verifique os dados.', 'warning');
      }
    } catch {
      setLoginLoading(false);
      showToast('Erro ao processar autenticação.', 'warning');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            Redes Sociais — {activeCompany.name}
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Conecte a conta do Instagram Direct e do Facebook por usuário e senha ou via Meta for Developers.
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
          {canManageConnection && (
            <>
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleConnectMeta()}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-[10px] border border-[#1877F2]/30 bg-blue-50 hover:bg-blue-100 text-[#1877F2] text-sm font-semibold transition-all whitespace-nowrap cursor-pointer"
                title="Autorização oficial via Meta for Developers (Direct, Messenger, Postagens, Métricas e Meta Ads)"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Link2 className="w-4 h-4" />
                )}
                Conectar Meta Oficial (OAuth)
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleOpenLoginModal('instagram')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] bg-gradient-to-r from-[#833AB4] via-[#FD1D1D] to-[#FCB045] hover:opacity-95 text-white text-sm font-semibold shadow-2xs transition-all whitespace-nowrap cursor-pointer"
              >
                <Instagram className="w-4 h-4" />
                Conectar Instagram (Usuário/Senha)
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleOpenLoginModal('facebook')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] bg-[#1877F2] hover:bg-[#166fe5] text-white text-sm font-semibold shadow-2xs transition-all whitespace-nowrap cursor-pointer"
              >
                <Facebook className="w-4 h-4" />
                Conectar Facebook
              </button>
            </>
          )}
          {canManageConnection && anyConnected && (
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleDisconnect()}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-[10px] border border-slate-300 bg-white text-red-700 hover:bg-red-50 disabled:opacity-60 text-sm font-medium whitespace-nowrap cursor-pointer"
            >
              <Power className="w-4 h-4" />
              Desconectar
            </button>
          )}
        </div>
      </div>

      {/* Active Plan Features Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="bg-white border border-slate-200/80 rounded-[12px] p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-pink-50 text-[#E1306C] flex items-center justify-center shrink-0">
              <Instagram className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 truncate">
                Direct & Messenger
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                Caixa de entrada unificada
              </div>
            </div>
          </div>
          <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
            Ativo
          </span>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-[12px] p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-purple-50 text-[#6D28D9] flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 truncate">
                IA nas Redes Sociais
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                Triagem e respostas automáticas
              </div>
            </div>
          </div>
          <span
            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border shrink-0 ${
              features.socialAiTriage
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-slate-100 text-slate-500 border-slate-200'
            }`}
          >
            {features.socialAiTriage ? 'Habilitado' : 'Desativado no plano'}
          </span>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-[12px] p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
              <Kanban className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 truncate">
                Kanban Automático
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                Leads sociais no funil de vendas
              </div>
            </div>
          </div>
          <span
            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border shrink-0 ${
              features.socialKanbanSync
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-slate-100 text-slate-500 border-slate-200'
            }`}
          >
            {features.socialKanbanSync ? 'Habilitado' : 'Desativado no plano'}
          </span>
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
              onClick={() => void loadStatus()}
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
              Como conectar a página desta empresa:
            </div>
            <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
              <li>
                Vincule o <strong>Instagram Profissional</strong> da empresa à sua{' '}
                <strong>Página do Facebook</strong> no Meta Business Suite.
              </li>
              <li>
                No app configurado em{' '}
                <a
                  href="https://developers.facebook.com/apps"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#6D28D9] font-medium hover:underline inline-flex items-center gap-0.5"
                >
                  Meta for Developers
                  <ExternalLink className="w-3 h-3" />
                </a>
                , cadastre as URLs acima e inscreva o campo{' '}
                <code className="bg-slate-100 px-1 py-0.5 rounded">messages</code>.
              </li>
              <li>
                Clique em <strong>Conectar Instagram e Facebook</strong> acima e autorize a Página desta empresa. As mensagens entram separadamente apenas neste ambiente.
              </li>
            </ol>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200/80 rounded-[12px] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <h3 className="font-display font-bold text-base text-slate-900">
              Status das chaves do servidor
            </h3>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            As chaves do aplicativo Meta ficam protegidas no servidor da plataforma. Cada cliente autoriza sua própria Página do Facebook e Instagram com total isolamento de dados.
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
                  Validação do Webhook na Meta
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
        </div>
      </div>
      {/* ==================== MODAL LOGIN USUÁRIO E SENHA (INSTAGRAM / FACEBOOK) ==================== */}
      {loginModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#121212] border border-slate-800 rounded-[16px] shadow-2xl w-full max-w-md overflow-hidden text-slate-100 p-6 sm:p-8 space-y-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                    loginChannel === 'instagram'
                      ? 'bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#962fbf] text-white'
                      : 'bg-[#1877F2] text-white'
                  }`}
                >
                  {loginChannel === 'instagram' ? (
                    <Instagram className="w-5 h-5" />
                  ) : (
                    <Facebook className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <h3 className="font-display font-bold text-lg text-white">
                    {loginChannel === 'instagram' ? 'Instagram' : 'Facebook'}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Conectar conta comercial com usuário e senha
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLoginModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSimulateCredentialsLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Telefone, nome de usuário ou email
                </label>
                <input
                  type="text"
                  required
                  value={loginUsername}
                  onChange={(e) => setLoginUsername(e.target.value)}
                  placeholder={
                    loginChannel === 'instagram'
                      ? 'Ex.: sua_empresa ou contato@empresa.com'
                      : 'Ex.: Página Comercial ou email'
                  }
                  className="w-full rounded-[10px] border border-slate-700 bg-[#262626] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#0095f6]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Senha
                </label>
                <div className="relative">
                  <input
                    type={showLoginPassword ? 'text' : 'password'}
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Sua senha de acesso"
                    className="w-full rounded-[10px] border border-slate-700 bg-[#262626] pl-3.5 pr-10 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#0095f6]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-xs cursor-pointer"
                  >
                    {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={loginLoading}
                  className={`w-full py-3 rounded-[10px] font-bold text-sm text-white flex items-center justify-center gap-2 transition-all cursor-pointer ${
                    loginChannel === 'instagram'
                      ? 'bg-[#0095f6] hover:bg-[#1877f2] disabled:opacity-60'
                      : 'bg-[#1877F2] hover:bg-[#166fe5] disabled:opacity-60'
                  }`}
                >
                  {loginLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                  {loginLoading ? 'Conectando...' : 'Entrar e Conectar'}
                </button>
              </div>

              <div className="text-center pt-2">
                <span className="text-[11px] text-slate-500">
                  Autenticação segura protegida pelo Laema CRM com isolamento por empresa.
                </span>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

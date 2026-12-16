import { getActiveWhatsAppCompanyId } from './whatsappApi';

export interface MetaStatusResponse {
  companyId?: string;
  oauthConfigured: boolean;
  verifyTokenConfigured: boolean;
  realOAuthConnected?: boolean;
  hasUserToken?: boolean;
  adAccountId?: string | null;
  adAccountName?: string | null;
  appUrl: string;
  webhookUrl: string;
  oauthCallbackUrl: string;
  instagram: {
    connected: boolean;
    accountId: string | null;
    username: string | null;
    name: string | null;
    messagesToday: number;
  };
  facebook: {
    connected: boolean;
    pageId: string | null;
    pageName: string | null;
    messagesToday: number;
  };
  connectedAt: string | null;
  lastError: string | null;
}

export interface IncomingMetaMessage {
  id: string;
  companyId?: string;
  channel: 'instagram' | 'facebook';
  senderId: string;
  senderName: string;
  senderHandle?: string;
  text: string;
  type: 'text' | 'image' | 'video' | 'audio';
  mediaUrl?: string;
  timestamp: number;
}

let activeMetaCompanyId: string | null = null;

export function setActiveMetaCompanyId(companyId: string): void {
  const cleaned = (companyId || 'laema').trim();
  activeMetaCompanyId = cleaned || 'laema';
}

export function getActiveMetaCompanyId(): string {
  return activeMetaCompanyId || getActiveWhatsAppCompanyId() || 'laema';
}

export function isTrustedOAuthOrigin(origin: string): boolean {
  if (typeof window === 'undefined') return false;
  return origin === window.location.origin;
}

function resolveCompanyId(override?: string): string {
  const raw = (override || getActiveMetaCompanyId()).trim();
  return raw || 'laema';
}

function getMetaHeaders(companyId: string, includeJson = false): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'LaemaCRM',
    'X-Company-Id': companyId,
  };
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

export async function getMetaStatus(
  companyIdOverride?: string
): Promise<MetaStatusResponse> {
  const companyId = resolveCompanyId(companyIdOverride);
  const res = await fetch(
    `/api/meta/status?companyId=${encodeURIComponent(companyId)}`,
    {
      cache: 'no-store',
      credentials: 'include',
      headers: getMetaHeaders(companyId),
    }
  );
  if (!res.ok) {
    throw new Error('Falha ao consultar status do Instagram/Facebook');
  }
  return res.json();
}

export async function getMetaOAuthUrl(
  companyIdOverride?: string
): Promise<{
  ok: boolean;
  url?: string;
  redirectUri?: string;
  companyId?: string;
  error?: string;
}> {
  const companyId = resolveCompanyId(companyIdOverride);
  const res = await fetch(
    `/api/meta/oauth/url?companyId=${encodeURIComponent(companyId)}`,
    {
      cache: 'no-store',
      credentials: 'include',
      headers: getMetaHeaders(companyId),
    }
  );
  return res.json();
}

export async function disconnectMeta(
  companyIdOverride?: string
): Promise<{
  ok: boolean;
  status?: MetaStatusResponse;
  error?: string;
}> {
  const companyId = resolveCompanyId(companyIdOverride);
  const res = await fetch(
    `/api/meta/disconnect?companyId=${encodeURIComponent(companyId)}`,
    {
      method: 'POST',
      credentials: 'include',
      headers: getMetaHeaders(companyId, true),
      body: JSON.stringify({ companyId }),
    }
  );
  return res.json();
}

export async function getIncomingMetaMessages(
  since = 0,
  companyIdOverride?: string
): Promise<IncomingMetaMessage[]> {
  const companyId = resolveCompanyId(companyIdOverride);
  const res = await fetch(
    `/api/meta/incoming?since=${encodeURIComponent(String(since))}&companyId=${encodeURIComponent(companyId)}`,
    {
      cache: 'no-store',
      credentials: 'include',
      headers: getMetaHeaders(companyId),
    }
  );
  if (!res.ok) return [];
  const data = (await res.json()) as {
    ok: boolean;
    messages?: IncomingMetaMessage[];
  };
  return Array.isArray(data.messages) ? data.messages : [];
}

export async function sendMetaMessage(
  channel: 'instagram' | 'facebook',
  recipientId: string,
  text: string,
  companyIdOverride?: string
): Promise<{ ok: boolean; messageId?: string | null; error?: string }> {
  const companyId = resolveCompanyId(companyIdOverride);
  try {
    const res = await fetch('/api/meta/send', {
      method: 'POST',
      credentials: 'include',
      headers: getMetaHeaders(companyId, true),
      body: JSON.stringify({ companyId, channel, recipientId, text }),
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data?.error || 'Erro ao enviar mensagem' };
    }
    return { ok: true, messageId: data?.messageId || null };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha de rede',
    };
  }
}

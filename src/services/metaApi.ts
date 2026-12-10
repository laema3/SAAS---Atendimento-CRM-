export type MetaChannel = 'instagram' | 'facebook';

export interface MetaStatusResponse {
  configured: boolean;
  oauthConfigured: boolean;
  verifyTokenConfigured: boolean;
  webhookUrl: string;
  oauthCallbackUrl: string;
  facebook: {
    connected: boolean;
    pageId: string | null;
    pageName: string | null;
    messagesToday: number;
  };
  instagram: {
    connected: boolean;
    accountId: string | null;
    username: string | null;
    name: string | null;
    messagesToday: number;
  };
  lastSync: string | null;
  lastError: string | null;
}

export interface IncomingMetaMessage {
  id: string;
  channel: MetaChannel;
  senderId: string;
  senderName: string;
  senderHandle?: string;
  text: string;
  type?: 'text' | 'image' | 'video' | 'audio' | 'pdf';
  mediaUrl?: string;
  timestamp: number;
}

const POST_HEADERS = {
  'Content-Type': 'application/json',
  'X-Requested-With': 'LaemaCRM',
};

export async function getMetaStatus(): Promise<MetaStatusResponse> {
  const res = await fetch('/api/meta/status', {
    method: 'GET',
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error('Servidor de integração Meta indisponível.');
  }
  return (await res.json()) as MetaStatusResponse;
}

export async function getMetaOAuthUrl(): Promise<{
  ok: boolean;
  url?: string;
  error?: string;
}> {
  const res = await fetch('/api/meta/oauth/url', {
    method: 'GET',
    cache: 'no-store',
  });
  const data = (await res.json().catch(() => ({}))) as {
    url?: string;
    error?: string;
  };
  if (!res.ok || !data.url) {
    return {
      ok: false,
      error:
        data.error ||
        'Configure META_APP_ID e META_APP_SECRET nos Segredos para conectar.',
    };
  }
  return { ok: true, url: data.url };
}

export async function disconnectMeta(): Promise<MetaStatusResponse> {
  const res = await fetch('/api/meta/disconnect', {
    method: 'POST',
    headers: POST_HEADERS,
    body: JSON.stringify({}),
  });
  if (!res.ok) {
    throw new Error('Falha ao desconectar contas da Meta.');
  }
  return (await res.json()) as MetaStatusResponse;
}

export async function getIncomingMetaMessages(
  since: number
): Promise<IncomingMetaMessage[]> {
  const res = await fetch(`/api/meta/incoming?since=${since}`, {
    method: 'GET',
    cache: 'no-store',
  });
  if (!res.ok) return [];
  const data = (await res.json().catch(() => ({}))) as {
    messages?: IncomingMetaMessage[];
  };
  return Array.isArray(data.messages) ? data.messages : [];
}

export async function sendMetaMessage(
  channel: MetaChannel,
  recipientId: string,
  text: string
): Promise<{ ok: boolean; messageId?: string | null; error?: string }> {
  const res = await fetch('/api/meta/send', {
    method: 'POST',
    headers: POST_HEADERS,
    body: JSON.stringify({ channel, recipientId, text }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    messageId?: string | null;
    error?: string;
  };
  if (!res.ok) {
    return {
      ok: false,
      error: data.error || 'Erro ao enviar mensagem via Meta.',
    };
  }
  return { ok: true, messageId: data.messageId ?? null };
}

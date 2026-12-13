export type BaileysConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'qr'
  | 'connected'
  | 'error';

export type WaAntiBanProfile = 'novo' | 'aquecido' | 'veterano' | 'personalizado';

export interface WaAntiBanSnapshot {
  enabled: boolean;
  profile: WaAntiBanProfile;
  minDelaySec: number;
  maxDelaySec: number;
  batchSize: number;
  batchPauseMinutes: number;
  dailyLimit: number;
  simulateTyping: boolean;
  sentTodayProactive: number;
  currentBatchCount: number;
  cooldownUntil: number | null;
  nextAllowedSendAt: number | null;
  dayKey: string;
}

export type WaProviderType = 'baileys' | 'meta_cloud';

export interface MetaCloudPublicStatus {
  configured: boolean;
  verified: boolean;
  phoneNumberId: string;
  wabaId: string;
  displayPhoneNumber: string;
  verifiedName: string;
  qualityRating: string | null;
  apiVersion: string;
  verifyToken: string;
  hasAccessToken: boolean;
  accessTokenMasked: string;
  hasAppSecret: boolean;
  webhookUrl: string;
  globalWebhookUrl: string;
  lastVerifiedAt: number | null;
  lastWebhookAt: number | null;
  lastError: string | null;
  messagesToday: number;
}

export interface BaileysStatusResponse {
  status: BaileysConnectionStatus;
  qrDataUrl: string | null;
  qrUpdatedAt: number | null;
  phoneNumber: string | null;
  pushName: string | null;
  deviceLabel: string;
  lastSync: string | null;
  messagesToday: number;
  contactsCount?: number;
  lastError: string | null;
  antiBan?: WaAntiBanSnapshot;
  provider?: WaProviderType;
  metaCloud?: MetaCloudPublicStatus;
}

export interface IncomingBaileysMessage {
  id: string;
  remoteJid: string;
  replyJid?: string;
  lidJid?: string;
  phone: string;
  pushName: string;
  text: string;
  type?: 'text' | 'image' | 'video' | 'audio' | 'pdf';
  mediaUrl?: string;
  duration?: string;
  fileName?: string;
  fromMe?: boolean;
  timestamp: number;
  queuedAt?: number;
}

export interface SyncedWaContact {
  id: string;
  jid: string;
  lid?: string;
  phone: string;
  name: string;
  notify?: string;
  avatarUrl?: string;
  source: 'agenda' | 'mensagem' | 'chat';
  updatedAt: number;
}

let activeWhatsAppCompanyId = 'laema';

export function setActiveWhatsAppCompanyId(companyId: string): void {
  const cleaned = (companyId || 'laema').trim();
  activeWhatsAppCompanyId = cleaned || 'laema';
}

export function getActiveWhatsAppCompanyId(): string {
  return activeWhatsAppCompanyId;
}

function getHeaders(includeJson = true): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'LaemaCRM',
    'X-Company-Id': activeWhatsAppCompanyId,
  };
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

function withCompanyQuery(baseUrl: string): string {
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}companyId=${encodeURIComponent(activeWhatsAppCompanyId)}`;
}

export async function getWhatsAppStatus(): Promise<BaileysStatusResponse> {
  const res = await fetch(withCompanyQuery('/api/whatsapp/status'), {
    method: 'GET',
    headers: getHeaders(false),
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error('Servidor Baileys indisponível.');
  }
  return (await res.json()) as BaileysStatusResponse;
}

export async function connectWhatsApp(
  forceFresh = false
): Promise<BaileysStatusResponse> {
  const res = await fetch(withCompanyQuery('/api/whatsapp/connect'), {
    method: 'POST',
    headers: getHeaders(true),
    body: JSON.stringify({ forceFresh, companyId: activeWhatsAppCompanyId }),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Falha ao iniciar conexão Baileys.');
  }
  return (await res.json()) as BaileysStatusResponse;
}

export async function disconnectWhatsApp(): Promise<BaileysStatusResponse> {
  const res = await fetch(withCompanyQuery('/api/whatsapp/disconnect'), {
    method: 'POST',
    headers: getHeaders(true),
    body: JSON.stringify({ companyId: activeWhatsAppCompanyId }),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Falha ao desconectar sessão.');
  }
  return (await res.json()) as BaileysStatusResponse;
}

export async function storeMessageMediaOnServer(
  msgId: string,
  mediaUrl: string,
  fileName?: string,
  mediaType?: 'image' | 'video' | 'audio' | 'pdf'
): Promise<string | null> {
  try {
    const res = await fetch(withCompanyQuery('/api/whatsapp/media-store'), {
      method: 'POST',
      headers: getHeaders(true),
      body: JSON.stringify({
        msgId,
        mediaUrl,
        fileName,
        mediaType,
        companyId: activeWhatsAppCompanyId,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; rawUrl?: string };
    return data.ok && data.rawUrl ? data.rawUrl : null;
  } catch {
    return null;
  }
}

export async function sendWhatsAppMessage(
  phone: string,
  text: string,
  jid?: string,
  dedupeKey?: string,
  media?: {
    mediaUrl: string;
    mediaType: 'image' | 'video' | 'audio' | 'pdf';
    fileName?: string;
    clientMsgId?: string;
  },
  template?: {
    templateName: string;
    templateLang?: string;
  }
): Promise<{
  ok: boolean;
  jid?: string;
  phone?: string;
  messageId?: string;
  provider?: WaProviderType;
  error?: string;
}> {
  const res = await fetch(withCompanyQuery('/api/whatsapp/send'), {
    method: 'POST',
    headers: getHeaders(true),
    body: JSON.stringify({
      phone,
      text,
      jid,
      dedupeKey,
      clientMsgId: media?.clientMsgId,
      mediaUrl: media?.mediaUrl,
      mediaType: media?.mediaType,
      fileName: media?.fileName,
      templateName: template?.templateName,
      templateLang: template?.templateLang,
      companyId: activeWhatsAppCompanyId,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    jid?: string;
    phone?: string;
    messageId?: string;
    provider?: WaProviderType;
    error?: string;
  };
  if (!res.ok) {
    return { ok: false, error: data.error || 'Erro ao enviar mensagem.' };
  }
  return {
    ok: true,
    jid: data.jid,
    phone: data.phone,
    messageId: data.messageId,
    provider: data.provider,
  };
}

export async function getIncomingWhatsAppMessagesBatch(
  since: number
): Promise<{ messages: IncomingBaileysMessage[]; hasMore: boolean }> {
  const res = await fetch(withCompanyQuery(`/api/whatsapp/incoming?since=${since}`), {
    method: 'GET',
    headers: getHeaders(false),
    cache: 'no-store',
  });
  if (!res.ok) return { messages: [], hasMore: false };
  const data = (await res.json()) as {
    messages?: IncomingBaileysMessage[];
    hasMore?: boolean;
  };
  return {
    messages: Array.isArray(data.messages) ? data.messages : [],
    hasMore: Boolean(data.hasMore),
  };
}

export async function getIncomingWhatsAppMessages(
  since: number
): Promise<IncomingBaileysMessage[]> {
  const batch = await getIncomingWhatsAppMessagesBatch(since);
  return batch.messages;
}

export async function getWhatsAppContacts(
  query = '',
  limit = 600
): Promise<{ contacts: SyncedWaContact[]; total: number }> {
  const params = new URLSearchParams();
  if (query.trim()) params.set('q', query.trim());
  params.set('limit', String(limit));
  params.set('companyId', activeWhatsAppCompanyId);
  const res = await fetch(`/api/whatsapp/contacts?${params.toString()}`, {
    method: 'GET',
    headers: getHeaders(false),
    cache: 'no-store',
  });
  if (!res.ok) {
    return { contacts: [], total: 0 };
  }
  const data = (await res.json()) as {
    contacts?: SyncedWaContact[];
    total?: number;
  };
  return {
    contacts: Array.isArray(data.contacts) ? data.contacts : [],
    total: typeof data.total === 'number' ? data.total : 0,
  };
}

export async function syncWhatsAppContacts(resetFirst = false): Promise<{
  ok: boolean;
  contacts: SyncedWaContact[];
  total: number;
  error?: string;
}> {
  const res = await fetch(withCompanyQuery('/api/whatsapp/sync-contacts'), {
    method: 'POST',
    headers: getHeaders(true),
    body: JSON.stringify({ resetFirst, companyId: activeWhatsAppCompanyId }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    contacts?: SyncedWaContact[];
    total?: number;
    error?: string;
  };
  if (!res.ok) {
    return {
      ok: false,
      contacts: [],
      total: 0,
      error: data.error || 'Não foi possível sincronizar os contatos.',
    };
  }
  return {
    ok: true,
    contacts: Array.isArray(data.contacts) ? data.contacts : [],
    total: typeof data.total === 'number' ? data.total : 0,
  };
}

export async function clearAndResyncWhatsAppContacts(): Promise<{
  ok: boolean;
  contacts: SyncedWaContact[];
  total: number;
  resynced: boolean;
  error?: string;
}> {
  const res = await fetch(withCompanyQuery('/api/whatsapp/clear-contacts'), {
    method: 'POST',
    headers: getHeaders(true),
    body: JSON.stringify({ companyId: activeWhatsAppCompanyId }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    contacts?: SyncedWaContact[];
    total?: number;
    resynced?: boolean;
    error?: string;
  };
  if (!res.ok) {
    return {
      ok: false,
      contacts: [],
      total: 0,
      resynced: false,
      error: data.error || 'Não foi possível zerar os contatos.',
    };
  }
  return {
    ok: true,
    contacts: Array.isArray(data.contacts) ? data.contacts : [],
    total: typeof data.total === 'number' ? data.total : 0,
    resynced: Boolean(data.resynced),
  };
}

export interface ScheduledFollowUpJob {
  id: string;
  contactId: string;
  contactName: string;
  phone: string;
  jid?: string;
  message: string;
  scheduledAt: number;
  status: 'pending' | 'sent' | 'failed';
  sentAt?: number;
  resolvedJid?: string;
  resolvedPhone?: string;
  lastError?: string;
  updatedAt: number;
}

export async function getScheduledFollowUps(): Promise<ScheduledFollowUpJob[]> {
  const res = await fetch(withCompanyQuery('/api/whatsapp/followups'), {
    method: 'GET',
    headers: getHeaders(false),
    cache: 'no-store',
  });
  if (!res.ok) return [];
  const data = (await res.json().catch(() => ({}))) as {
    jobs?: ScheduledFollowUpJob[];
  };
  return Array.isArray(data.jobs) ? data.jobs : [];
}

export async function scheduleAutoFollowUp(payload: {
  id: string;
  contactId: string;
  contactName: string;
  phone: string;
  jid?: string;
  message: string;
  scheduledAt: number;
}): Promise<{ ok: boolean; job?: ScheduledFollowUpJob; error?: string }> {
  const res = await fetch(withCompanyQuery('/api/whatsapp/followups/schedule'), {
    method: 'POST',
    headers: getHeaders(true),
    body: JSON.stringify({ ...payload, companyId: activeWhatsAppCompanyId }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    job?: ScheduledFollowUpJob;
    error?: string;
  };
  if (!res.ok) {
    return {
      ok: false,
      error: data.error || 'Não foi possível agendar o follow-up automático.',
    };
  }
  return { ok: true, job: data.job };
}

export async function cancelAutoFollowUp(id: string): Promise<{ ok: boolean }> {
  const res = await fetch(
    withCompanyQuery(`/api/whatsapp/followups/${encodeURIComponent(id)}`),
    {
      method: 'DELETE',
      headers: getHeaders(true),
    }
  );
  return { ok: res.ok };
}

export interface WhatsAppChatHistoryAnchor {
  remoteJid?: string;
  phone?: string;
  oldestMsgId: string;
  fromMe?: boolean;
  oldestTimestampMs: number;
}

export async function syncOldWhatsAppChats(
  chatAnchors: WhatsAppChatHistoryAnchor[] = []
): Promise<{
  ok: boolean;
  totalContacts?: number;
  requestedChatsCount?: number;
  newlyFetchedCount?: number;
  messages?: IncomingBaileysMessage[];
  message?: string;
  error?: string;
}> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(withCompanyQuery('/api/whatsapp/sync-chats'), {
      method: 'POST',
      headers: getHeaders(true),
      body: JSON.stringify({
        companyId: activeWhatsAppCompanyId,
        chatAnchors,
      }),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      totalContacts?: number;
      requestedChatsCount?: number;
      newlyFetchedCount?: number;
      messages?: IncomingBaileysMessage[];
      message?: string;
      error?: string;
    };
    if (!res.ok) {
      return {
        ok: false,
        error: data.error || 'Não foi possível sincronizar as conversas antigas.',
      };
    }
    return {
      ok: true,
      totalContacts: data.totalContacts,
      requestedChatsCount: data.requestedChatsCount,
      newlyFetchedCount: data.newlyFetchedCount,
      messages: Array.isArray(data.messages) ? data.messages : [],
      message: data.message || 'Conversas sincronizadas com sucesso!',
    };
  } catch (err: any) {
    return {
      ok: false,
      error:
        err?.name === 'AbortError'
          ? 'Tempo limite excedido ao sincronizar com o WhatsApp. Tente novamente em instantes.'
          : 'Não foi possível sincronizar as conversas antigas.',
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export async function restartWhatsAppSession(): Promise<BaileysStatusResponse> {
  const res = await fetch(withCompanyQuery('/api/whatsapp/restart'), {
    method: 'POST',
    headers: getHeaders(true),
    body: JSON.stringify({ companyId: activeWhatsAppCompanyId }),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Falha ao reiniciar sessão.');
  }
  return (await res.json()) as BaileysStatusResponse;
}

export async function updateWhatsAppAntiBanConfig(
  payload: Partial<WaAntiBanSnapshot>
): Promise<{ ok: boolean; antiBan?: WaAntiBanSnapshot; error?: string }> {
  const res = await fetch(withCompanyQuery('/api/whatsapp/antiban-config'), {
    method: 'POST',
    headers: getHeaders(true),
    body: JSON.stringify({ ...payload, companyId: activeWhatsAppCompanyId }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    antiBan?: WaAntiBanSnapshot;
    error?: string;
  };
  if (!res.ok) {
    return {
      ok: false,
      error: data.error || 'Não foi possível salvar a configuração anti-banimento.',
    };
  }
  return { ok: true, antiBan: data.antiBan };
}

export async function switchWhatsAppProvider(
  provider: WaProviderType
): Promise<{ ok: boolean; status?: BaileysStatusResponse; error?: string }> {
  const res = await fetch(withCompanyQuery('/api/whatsapp/provider'), {
    method: 'POST',
    headers: getHeaders(true),
    body: JSON.stringify({ provider, companyId: activeWhatsAppCompanyId }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    status?: BaileysStatusResponse;
    error?: string;
  };
  if (!res.ok) {
    return {
      ok: false,
      error: data.error || 'Não foi possível alternar a plataforma do WhatsApp.',
    };
  }
  return { ok: true, status: data.status };
}

export async function saveMetaCloudConfig(payload: {
  phoneNumberId: string;
  wabaId?: string;
  accessToken?: string;
  appSecret?: string;
  clearAppSecret?: boolean;
  verifyToken?: string;
  apiVersion?: string;
  activateProvider?: boolean;
  verifyNow?: boolean;
}): Promise<{
  ok: boolean;
  verified?: boolean;
  status?: BaileysStatusResponse;
  error?: string;
}> {
  const res = await fetch(withCompanyQuery('/api/whatsapp/meta-cloud/config'), {
    method: 'POST',
    headers: getHeaders(true),
    body: JSON.stringify({ ...payload, companyId: activeWhatsAppCompanyId }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    verified?: boolean;
    status?: BaileysStatusResponse;
    error?: string;
  };
  if (!res.ok) {
    return {
      ok: false,
      verified: false,
      status: data.status,
      error: data.error || 'Não foi possível salvar as credenciais da API Oficial da Meta.',
    };
  }
  return {
    ok: Boolean(data.ok),
    verified: Boolean(data.verified),
    status: data.status,
    error: data.error,
  };
}

export async function testMetaCloudConnection(): Promise<{
  ok: boolean;
  verified?: boolean;
  status?: BaileysStatusResponse;
  error?: string;
}> {
  const res = await fetch(withCompanyQuery('/api/whatsapp/meta-cloud/test'), {
    method: 'POST',
    headers: getHeaders(true),
    body: JSON.stringify({ companyId: activeWhatsAppCompanyId }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    verified?: boolean;
    status?: BaileysStatusResponse;
    error?: string;
  };
  if (!res.ok) {
    return {
      ok: false,
      verified: false,
      error: data.error || 'Não foi possível testar a conexão com a Meta.',
    };
  }
  return {
    ok: Boolean(data.ok),
    verified: Boolean(data.verified),
    status: data.status,
    error: data.error,
  };
}

export async function disconnectMetaCloud(): Promise<{
  ok: boolean;
  status?: BaileysStatusResponse;
  error?: string;
}> {
  const res = await fetch(withCompanyQuery('/api/whatsapp/meta-cloud/disconnect'), {
    method: 'POST',
    headers: getHeaders(true),
    body: JSON.stringify({ companyId: activeWhatsAppCompanyId }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    status?: BaileysStatusResponse;
    error?: string;
  };
  if (!res.ok) {
    return {
      ok: false,
      error: data.error || 'Não foi possível desconectar a API Oficial da Meta.',
    };
  }
  return { ok: true, status: data.status };
}




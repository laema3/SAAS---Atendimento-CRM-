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
  participant?: string;
  quoted?: {
    stanzaId: string;
    text: string;
    senderName?: string;
    fromMe?: boolean;
    participant?: string;
  };
  timestamp: number;
  queuedAt?: number;
  isHistorySync?: boolean;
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

function normalizeConnId(connectionId?: string): string {
  const cleaned = (connectionId || 'default').trim();
  return cleaned && cleaned !== 'default' ? cleaned : 'default';
}

function getHeaders(
  includeJson = true,
  connectionId?: string
): Record<string, string> {
  const connId = normalizeConnId(connectionId);
  const headers: Record<string, string> = {
    'X-Requested-With': 'LaemaCRM',
    'X-Company-Id': activeWhatsAppCompanyId,
  };
  if (connId !== 'default') {
    headers['X-Connection-Id'] = connId;
  }
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

function withCompanyQuery(baseUrl: string, connectionId?: string): string {
  const sep = baseUrl.includes('?') ? '&' : '?';
  const connId = normalizeConnId(connectionId);
  const connParam =
    connId !== 'default' ? `&connectionId=${encodeURIComponent(connId)}` : '';
  return `${baseUrl}${sep}companyId=${encodeURIComponent(activeWhatsAppCompanyId)}${connParam}`;
}

export async function getWhatsAppStatus(
  connectionId?: string
): Promise<BaileysStatusResponse> {
  const res = await fetch(withCompanyQuery('/api/whatsapp/status', connectionId), {
    method: 'GET',
    headers: getHeaders(false, connectionId),
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error('Servidor Baileys indisponível.');
  }
  return (await res.json()) as BaileysStatusResponse;
}

export async function getWhatsAppLinesStatus(
  connectionIds: string[]
): Promise<Record<string, BaileysStatusResponse>> {
  const safeIds = Array.from(
    new Set(connectionIds.map((id) => normalizeConnId(id)))
  );
  if (safeIds.length === 0) safeIds.push('default');
  const url = `${withCompanyQuery('/api/whatsapp/lines-status')}&connectionIds=${encodeURIComponent(
    safeIds.join(',')
  )}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: getHeaders(false),
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error('Servidor Baileys indisponível.');
  }
  const data = (await res.json()) as {
    lines?: Record<string, BaileysStatusResponse>;
  };
  return data.lines || {};
}

export interface WhatsAppUnifiedPollResponse {
  ok: boolean;
  companyId: string;
  lines: Record<string, BaileysStatusResponse>;
  incomingByLine: Record<
    string,
    { messages: IncomingBaileysMessage[]; hasMore: boolean }
  >;
  workspace: {
    updatedAt: number;
    configUpdatedAt: number;
  };
  appVersion?: string;
  appReleaseDate?: string;
}

export async function pollWhatsAppUnified(
  connectionIds: string[],
  cursorsByLine: Record<string, number>
): Promise<WhatsAppUnifiedPollResponse> {
  const safeIds = Array.from(
    new Set(connectionIds.map((id) => normalizeConnId(id)))
  );
  if (safeIds.length === 0) safeIds.push('default');
  const cursorsParam = encodeURIComponent(JSON.stringify(cursorsByLine));
  const url = `${withCompanyQuery('/api/whatsapp/poll')}&connectionIds=${encodeURIComponent(
    safeIds.join(',')
  )}&cursors=${cursorsParam}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: getHeaders(false),
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error('Servidor Baileys indisponível.');
  }
  const data = (await res.json()) as Partial<WhatsAppUnifiedPollResponse>;
  return {
    ok: Boolean(data.ok),
    companyId: data.companyId || activeWhatsAppCompanyId,
    lines: data.lines || {},
    incomingByLine: data.incomingByLine || {},
    workspace: data.workspace || { updatedAt: 0, configUpdatedAt: 0 },
    appVersion: typeof data.appVersion === 'string' ? data.appVersion : undefined,
    appReleaseDate: typeof data.appReleaseDate === 'string' ? data.appReleaseDate : undefined,
  };
}

export async function deleteWhatsAppLine(
  connectionId: string
): Promise<{ ok: boolean; error?: string }> {
  const connId = normalizeConnId(connectionId);
  const res = await fetch(withCompanyQuery('/api/whatsapp/delete-line', connId), {
    method: 'POST',
    headers: getHeaders(true, connId),
    body: JSON.stringify({
      companyId: activeWhatsAppCompanyId,
      connectionId: connId,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
  };
  if (!res.ok) {
    return { ok: false, error: data.error || 'Erro ao remover linha do WhatsApp.' };
  }
  return { ok: true };
}

export async function connectWhatsApp(
  forceFresh = false,
  connectionId?: string
): Promise<BaileysStatusResponse> {
  const connId = normalizeConnId(connectionId);
  const res = await fetch(withCompanyQuery('/api/whatsapp/connect', connId), {
    method: 'POST',
    headers: getHeaders(true, connId),
    body: JSON.stringify({
      forceFresh,
      companyId: activeWhatsAppCompanyId,
      connectionId: connId,
    }),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Falha ao iniciar conexão Baileys.');
  }
  return (await res.json()) as BaileysStatusResponse;
}

export async function disconnectWhatsApp(
  connectionId?: string
): Promise<BaileysStatusResponse> {
  const connId = normalizeConnId(connectionId);
  const res = await fetch(withCompanyQuery('/api/whatsapp/disconnect', connId), {
    method: 'POST',
    headers: getHeaders(true, connId),
    body: JSON.stringify({
      companyId: activeWhatsAppCompanyId,
      connectionId: connId,
    }),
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
  mediaType?: 'image' | 'video' | 'audio' | 'pdf',
  connectionId?: string
): Promise<string | null> {
  try {
    const connId = normalizeConnId(connectionId);
    const res = await fetch(withCompanyQuery('/api/whatsapp/media-store', connId), {
      method: 'POST',
      headers: getHeaders(true, connId),
      body: JSON.stringify({
        msgId,
        mediaUrl,
        fileName,
        mediaType,
        companyId: activeWhatsAppCompanyId,
        connectionId: connId,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; rawUrl?: string };
    return data.ok && data.rawUrl ? data.rawUrl : null;
  } catch {
    return null;
  }
}

export interface WhatsAppPixSendPayload {
  key: string;
  keyType: 'CNPJ' | 'CPF' | 'EMAIL' | 'PHONE' | 'EVP';
  merchantName?: string;
  deliveryMode?: 'pix_button' | 'pix_button_and_text' | 'clean_text';
}

export interface WhatsAppReplyToPayload {
  waMessageId: string;
  text?: string;
  fromMe?: boolean;
  participant?: string;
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
  },
  connectionId?: string,
  pix?: WhatsAppPixSendPayload,
  replyTo?: WhatsAppReplyToPayload
): Promise<{
  ok: boolean;
  jid?: string;
  phone?: string;
  messageId?: string;
  provider?: WaProviderType;
  pixModeUsed?: string;
  error?: string;
}> {
  const connId = normalizeConnId(connectionId);
  const payload = JSON.stringify({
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
    pix,
    replyTo,
    companyId: activeWhatsAppCompanyId,
    connectionId: connId,
  });

  const attemptSend = async (): Promise<{
    ok: boolean;
    status: number;
    jid?: string;
    phone?: string;
    messageId?: string;
    provider?: WaProviderType;
    pixModeUsed?: string;
    error?: string;
  }> => {
    try {
      const res = await fetch(withCompanyQuery('/api/whatsapp/send', connId), {
        method: 'POST',
        headers: getHeaders(true, connId),
        body: payload,
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        jid?: string;
        phone?: string;
        messageId?: string;
        provider?: WaProviderType;
        pixModeUsed?: string;
        error?: string;
      };
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: data.error || 'Erro ao enviar mensagem.',
        };
      }
      return {
        ok: true,
        status: res.status,
        jid: data.jid,
        phone: data.phone,
        messageId: data.messageId,
        provider: data.provider,
        pixModeUsed: data.pixModeUsed,
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        error:
          err instanceof Error
            ? `Falha de rede ao enviar: ${err.message}`
            : 'Falha de conexão com o servidor ao enviar mensagem.',
      };
    }
  };

  let result = await attemptSend();
  // Retry once on transient network or 502/503/504 errors
  if (!result.ok && (result.status === 0 || result.status >= 502)) {
    await new Promise((r) => setTimeout(r, 800));
    result = await attemptSend();
  }

  return {
    ok: result.ok,
    jid: result.jid,
    phone: result.phone,
    messageId: result.messageId,
    provider: result.provider,
    pixModeUsed: result.pixModeUsed,
    error: result.error,
  };
}

export async function editWhatsAppMessage(
  phone: string,
  waMessageId: string,
  text: string,
  jid?: string,
  connectionId?: string
): Promise<{ ok: boolean; error?: string }> {
  const connId = normalizeConnId(connectionId);
  try {
    const res = await fetch(withCompanyQuery('/api/whatsapp/edit-message', connId), {
      method: 'POST',
      headers: getHeaders(true, connId),
      body: JSON.stringify({
        phone,
        jid,
        waMessageId,
        text,
        companyId: activeWhatsAppCompanyId,
        connectionId: connId,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok) {
      return { ok: false, error: data.error || 'Não foi possível editar no WhatsApp.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Falha de conexão ao editar mensagem.' };
  }
}

export async function deleteWhatsAppMessage(
  phone: string,
  waMessageId: string,
  jid?: string,
  connectionId?: string
): Promise<{ ok: boolean; error?: string }> {
  const connId = normalizeConnId(connectionId);
  try {
    const res = await fetch(withCompanyQuery('/api/whatsapp/delete-message', connId), {
      method: 'POST',
      headers: getHeaders(true, connId),
      body: JSON.stringify({
        phone,
        jid,
        waMessageId,
        companyId: activeWhatsAppCompanyId,
        connectionId: connId,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok) {
      return { ok: false, error: data.error || 'Não foi possível apagar no WhatsApp.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Falha de conexão ao apagar mensagem.' };
  }
}

export async function getIncomingWhatsAppMessagesBatch(
  since: number,
  connectionId?: string
): Promise<{ messages: IncomingBaileysMessage[]; hasMore: boolean }> {
  const connId = normalizeConnId(connectionId);
  const res = await fetch(
    withCompanyQuery(`/api/whatsapp/incoming?since=${since}`, connId),
    {
      method: 'GET',
      headers: getHeaders(false, connId),
      cache: 'no-store',
    }
  );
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
  since: number,
  connectionId?: string
): Promise<IncomingBaileysMessage[]> {
  const batch = await getIncomingWhatsAppMessagesBatch(since, connectionId);
  return batch.messages;
}

export async function getWhatsAppContacts(
  query = '',
  limit = 600,
  connectionId?: string
): Promise<{ contacts: SyncedWaContact[]; total: number }> {
  const connId = normalizeConnId(connectionId);
  const params = new URLSearchParams();
  if (query.trim()) params.set('q', query.trim());
  params.set('limit', String(limit));
  params.set('companyId', activeWhatsAppCompanyId);
  if (connId !== 'default') params.set('connectionId', connId);
  const res = await fetch(`/api/whatsapp/contacts?${params.toString()}`, {
    method: 'GET',
    headers: getHeaders(false, connId),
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

export async function syncWhatsAppContacts(
  resetFirst = false,
  connectionId?: string
): Promise<{
  ok: boolean;
  contacts: SyncedWaContact[];
  total: number;
  error?: string;
}> {
  const connId = normalizeConnId(connectionId);
  const res = await fetch(withCompanyQuery('/api/whatsapp/sync-contacts', connId), {
    method: 'POST',
    headers: getHeaders(true, connId),
    body: JSON.stringify({
      resetFirst,
      companyId: activeWhatsAppCompanyId,
      connectionId: connId,
    }),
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

export async function clearAndResyncWhatsAppContacts(
  connectionId?: string
): Promise<{
  ok: boolean;
  contacts: SyncedWaContact[];
  total: number;
  resynced: boolean;
  error?: string;
}> {
  const connId = normalizeConnId(connectionId);
  const res = await fetch(withCompanyQuery('/api/whatsapp/clear-contacts', connId), {
    method: 'POST',
    headers: getHeaders(true, connId),
    body: JSON.stringify({
      companyId: activeWhatsAppCompanyId,
      connectionId: connId,
    }),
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
  chatAnchors: WhatsAppChatHistoryAnchor[] = [],
  connectionId?: string
): Promise<{
  ok: boolean;
  totalContacts?: number;
  requestedChatsCount?: number;
  newlyFetchedCount?: number;
  messages?: IncomingBaileysMessage[];
  message?: string;
  error?: string;
}> {
  const connId = normalizeConnId(connectionId);
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(withCompanyQuery('/api/whatsapp/sync-chats', connId), {
      method: 'POST',
      headers: getHeaders(true, connId),
      body: JSON.stringify({
        companyId: activeWhatsAppCompanyId,
        connectionId: connId,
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

export async function restartWhatsAppSession(
  connectionId?: string
): Promise<BaileysStatusResponse> {
  const connId = normalizeConnId(connectionId);
  const res = await fetch(withCompanyQuery('/api/whatsapp/restart', connId), {
    method: 'POST',
    headers: getHeaders(true, connId),
    body: JSON.stringify({
      companyId: activeWhatsAppCompanyId,
      connectionId: connId,
    }),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Falha ao reiniciar sessão.');
  }
  return (await res.json()) as BaileysStatusResponse;
}

export async function updateWhatsAppAntiBanConfig(
  payload: Partial<WaAntiBanSnapshot>,
  connectionId?: string
): Promise<{ ok: boolean; antiBan?: WaAntiBanSnapshot; error?: string }> {
  const connId = normalizeConnId(connectionId);
  const res = await fetch(withCompanyQuery('/api/whatsapp/antiban-config', connId), {
    method: 'POST',
    headers: getHeaders(true, connId),
    body: JSON.stringify({
      ...payload,
      companyId: activeWhatsAppCompanyId,
      connectionId: connId,
    }),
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
  provider: WaProviderType,
  connectionId?: string
): Promise<{ ok: boolean; status?: BaileysStatusResponse; error?: string }> {
  const connId = normalizeConnId(connectionId);
  const res = await fetch(withCompanyQuery('/api/whatsapp/provider', connId), {
    method: 'POST',
    headers: getHeaders(true, connId),
    body: JSON.stringify({
      provider,
      companyId: activeWhatsAppCompanyId,
      connectionId: connId,
    }),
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

export async function saveMetaCloudConfig(
  payload: {
    phoneNumberId: string;
    wabaId?: string;
    accessToken?: string;
    appSecret?: string;
    clearAppSecret?: boolean;
    verifyToken?: string;
    apiVersion?: string;
    activateProvider?: boolean;
    verifyNow?: boolean;
  },
  connectionId?: string
): Promise<{
  ok: boolean;
  verified?: boolean;
  status?: BaileysStatusResponse;
  error?: string;
}> {
  const connId = normalizeConnId(connectionId);
  const res = await fetch(
    withCompanyQuery('/api/whatsapp/meta-cloud/config', connId),
    {
      method: 'POST',
      headers: getHeaders(true, connId),
      body: JSON.stringify({
        ...payload,
        companyId: activeWhatsAppCompanyId,
        connectionId: connId,
      }),
    }
  );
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

export async function testMetaCloudConnection(
  connectionId?: string
): Promise<{
  ok: boolean;
  verified?: boolean;
  status?: BaileysStatusResponse;
  error?: string;
}> {
  const connId = normalizeConnId(connectionId);
  const res = await fetch(
    withCompanyQuery('/api/whatsapp/meta-cloud/test', connId),
    {
      method: 'POST',
      headers: getHeaders(true, connId),
      body: JSON.stringify({
        companyId: activeWhatsAppCompanyId,
        connectionId: connId,
      }),
    }
  );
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

export async function disconnectMetaCloud(
  connectionId?: string
): Promise<{
  ok: boolean;
  status?: BaileysStatusResponse;
  error?: string;
}> {
  const connId = normalizeConnId(connectionId);
  const res = await fetch(
    withCompanyQuery('/api/whatsapp/meta-cloud/disconnect', connId),
    {
      method: 'POST',
      headers: getHeaders(true, connId),
      body: JSON.stringify({
        companyId: activeWhatsAppCompanyId,
        connectionId: connId,
      }),
    }
  );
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




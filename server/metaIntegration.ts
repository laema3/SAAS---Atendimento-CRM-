import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, NextFunction, Request, Response } from 'express';

export type MetaChannel = 'instagram' | 'facebook';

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

interface StoredMetaSession {
  pageId: string;
  pageName: string;
  pageAccessToken: string;
  igAccountId?: string;
  igUsername?: string;
  igName?: string;
  connectedAt: number;
}

export interface MetaStatusSnapshot {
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

type RequestWithRawBody = Request & { rawBody?: Buffer };

const GRAPH_VERSION = 'v21.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
const MAX_INCOMING_META = 200;

function formatNowBr(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `Hoje, ${hh}:${mm}`;
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getBaseAppUrl(): string {
  const raw = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  return raw || `http://localhost:${Number(process.env.PORT) || 3000}`;
}

function escapePopupPayload(payload: Record<string, unknown>): string {
  return JSON.stringify(payload)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

function renderOAuthPopupHtml(payload: Record<string, unknown>, message: string): string {
  const safeJson = escapePopupPayload(payload);
  const safeText = message
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <title>Conexão Meta — Laema CRM</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; background: #F4F6F8; color: #0F172A; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }
      .card { background: #fff; border: 1px solid #E2E8F0; border-radius: 12px; padding: 24px; max-width: 400px; text-align: center; box-shadow: 0 4px 12px rgba(15,23,42,.06); }
      p { font-size: 14px; color: #475569; margin: 8px 0 0; }
    </style>
  </head>
  <body>
    <div class="card">
      <strong>Laema CRM</strong>
      <p>${safeText}</p>
    </div>
    <script>
      try {
        if (window.opener) {
          window.opener.postMessage(${safeJson}, '*');
          setTimeout(function () { window.close(); }, 600);
        }
      } catch (e) {}
    </script>
  </body>
</html>`;
}

export function registerMetaRoutes(
  app: Express,
  requireSameOriginClient: (req: Request, res: Response, next: NextFunction) => void,
  dataDir: string
): void {
  const sessionFile = path.join(dataDir, 'meta_session.json');
  const oauthStates = new Map<string, number>();
  const incomingMetaQueue: IncomingMetaMessage[] = [];
  const profileCache = new Map<string, { name: string; handle?: string }>();

  let storedSession: StoredMetaSession | null = null;
  let fbMessagesToday = 0;
  let igMessagesToday = 0;
  let lastSync: string | null = null;
  let lastError: string | null = null;

  function loadStoredSession(): void {
    try {
      if (!fs.existsSync(sessionFile)) return;
      const raw = fs.readFileSync(sessionFile, 'utf8');
      const parsed = JSON.parse(raw) as StoredMetaSession;
      if (parsed && parsed.pageId && parsed.pageAccessToken) {
        storedSession = parsed;
      }
    } catch (err) {
      console.error('[Meta] Failed to load stored Meta session:', err);
    }
  }

  function saveStoredSession(session: StoredMetaSession | null): void {
    storedSession = session;
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      if (session) {
        fs.writeFileSync(sessionFile, JSON.stringify(session), 'utf8');
      } else if (fs.existsSync(sessionFile)) {
        fs.rmSync(sessionFile, { force: true });
      }
    } catch (err) {
      console.error('[Meta] Failed to save Meta session:', err);
    }
  }

  function getActiveCredentials(): {
    pageAccessToken: string | null;
    pageId: string | null;
    pageName: string | null;
    igAccountId: string | null;
    igUsername: string | null;
    igName: string | null;
  } {
    if (storedSession?.pageAccessToken) {
      return {
        pageAccessToken: storedSession.pageAccessToken,
        pageId: storedSession.pageId,
        pageName: storedSession.pageName,
        igAccountId: storedSession.igAccountId || null,
        igUsername: storedSession.igUsername || null,
        igName: storedSession.igName || null,
      };
    }

    const envToken = (process.env.META_PAGE_ACCESS_TOKEN || '').trim();
    const envPageId = (process.env.META_PAGE_ID || '').trim();
    const envIgId = (process.env.META_IG_ACCOUNT_ID || '').trim();

    if (envToken && (envPageId || envIgId)) {
      return {
        pageAccessToken: envToken,
        pageId: envPageId || null,
        pageName: envPageId ? `Página Facebook (${envPageId})` : null,
        igAccountId: envIgId || null,
        igUsername: envIgId ? `instagram_${envIgId.slice(-4)}` : null,
        igName: envIgId ? 'Instagram Profissional' : null,
      };
    }

    return {
      pageAccessToken: null,
      pageId: null,
      pageName: null,
      igAccountId: null,
      igUsername: null,
      igName: null,
    };
  }

  function buildStatusSnapshot(): MetaStatusSnapshot {
    const appId = (process.env.META_APP_ID || '').trim();
    const appSecret = (process.env.META_APP_SECRET || '').trim();
    const verifyToken = (process.env.META_WEBHOOK_VERIFY_TOKEN || '').trim();
    const creds = getActiveCredentials();
    const baseUrl = getBaseAppUrl();

    const oauthConfigured = Boolean(appId && appSecret);
    const fbConnected = Boolean(creds.pageAccessToken && creds.pageId);
    const igConnected = Boolean(creds.pageAccessToken && creds.igAccountId);

    return {
      configured: oauthConfigured || fbConnected || igConnected,
      oauthConfigured,
      verifyTokenConfigured: Boolean(verifyToken),
      webhookUrl: `${baseUrl}/api/meta/webhook`,
      oauthCallbackUrl: `${baseUrl}/api/meta/oauth/callback`,
      facebook: {
        connected: fbConnected,
        pageId: creds.pageId,
        pageName: creds.pageName,
        messagesToday: fbMessagesToday,
      },
      instagram: {
        connected: igConnected,
        accountId: creds.igAccountId,
        username: creds.igUsername,
        name: creds.igName,
        messagesToday: igMessagesToday,
      },
      lastSync,
      lastError,
    };
  }

  async function fetchSenderProfile(
    channel: MetaChannel,
    senderId: string
  ): Promise<{ name: string; handle?: string }> {
    const cacheKey = `${channel}:${senderId}`;
    const cached = profileCache.get(cacheKey);
    if (cached) return cached;

    const creds = getActiveCredentials();
    if (!creds.pageAccessToken || !/^\d{5,30}$/.test(senderId)) {
      return {
        name:
          channel === 'instagram'
            ? `Instagram #${senderId.slice(-4)}`
            : `Facebook #${senderId.slice(-4)}`,
      };
    }

    try {
      const fields =
        channel === 'instagram' ? 'name,username' : 'first_name,last_name,name';
      const resp = await fetch(`${GRAPH_BASE}/${senderId}?fields=${fields}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${creds.pageAccessToken}`,
        },
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          name?: string;
          username?: string;
          first_name?: string;
          last_name?: string;
        };
        const fullName =
          data.name ||
          [data.first_name, data.last_name].filter(Boolean).join(' ').trim() ||
          (data.username ? `@${data.username}` : '');
        if (fullName) {
          const result = {
            name: fullName,
            handle: data.username ? `@${data.username}` : undefined,
          };
          profileCache.set(cacheKey, result);
          return result;
        }
      }
    } catch {
      // Fall back to generic label if Graph lookup is rate-limited or unavailable
    }

    return {
      name:
        channel === 'instagram'
          ? `Instagram #${senderId.slice(-4)}`
          : `Facebook #${senderId.slice(-4)}`,
    };
  }

  function extractMetaMessageDetails(messageObj: Record<string, unknown>): {
    text: string;
    type: 'text' | 'image' | 'video' | 'audio' | 'pdf';
    mediaUrl?: string;
  } {
    if (typeof messageObj.text === 'string' && messageObj.text.trim()) {
      return { text: messageObj.text.trim(), type: 'text' };
    }
    const attachments = messageObj.attachments;
    if (Array.isArray(attachments) && attachments.length > 0) {
      const first = attachments[0] as { type?: string; payload?: { url?: string } };
      const mediaUrl = typeof first?.payload?.url === 'string' ? first.payload.url : undefined;
      switch (first?.type) {
        case 'image':
          return { text: '[Imagem recebida]', type: 'image', mediaUrl };
        case 'video':
          return { text: '[Vídeo recebido]', type: 'video', mediaUrl };
        case 'audio':
          return { text: '[Áudio recebido]', type: 'audio', mediaUrl };
        case 'file':
          return { text: '[Arquivo recebido]', type: 'pdf', mediaUrl };
        case 'story_mention':
          return { text: '[Menção em Story]', type: 'image', mediaUrl };
        case 'share':
          return { text: '[Publicação compartilhada]', type: 'text', mediaUrl };
        default:
          return { text: '[Anexo recebido]', type: 'text', mediaUrl };
      }
    }
    return { text: '', type: 'text' };
  }

  function pruneExpiredOAuthStates(): void {
    const now = Date.now();
    for (const [key, exp] of oauthStates.entries()) {
      if (exp <= now) oauthStates.delete(key);
    }
  }

  loadStoredSession();

  // --- Status ---
  app.get('/api/meta/status', (_req: Request, res: Response) => {
    res.json(buildStatusSnapshot());
  });

  // --- OAuth URL (Popup opens Meta provider directly) ---
  app.get('/api/meta/oauth/url', (_req: Request, res: Response) => {
    const appId = (process.env.META_APP_ID || '').trim();
    const appSecret = (process.env.META_APP_SECRET || '').trim();
    if (!appId || !appSecret) {
      res.status(412).json({
        error:
          'Configure META_APP_ID e META_APP_SECRET nos Segredos do projeto antes de conectar via Meta OAuth.',
      });
      return;
    }

    pruneExpiredOAuthStates();
    const stateToken = crypto.randomBytes(24).toString('hex');
    oauthStates.set(stateToken, Date.now() + 10 * 60 * 1000);

    const redirectUri = `${getBaseAppUrl()}/api/meta/oauth/callback`;
    const params = new URLSearchParams({
      client_id: appId,
      redirect_uri: redirectUri,
      state: stateToken,
      response_type: 'code',
      scope: [
        'pages_show_list',
        'pages_messaging',
        'pages_manage_metadata',
        'instagram_basic',
        'instagram_manage_messages',
      ].join(','),
    });

    res.json({
      url: `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${params.toString()}`,
    });
  });

  // --- OAuth Callback (handles both with and without trailing slash) ---
  const handleMetaOAuthCallback = async (req: Request, res: Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const stateToken =
      typeof req.query.state === 'string' ? req.query.state.trim() : '';
    const oauthError =
      typeof req.query.error_description === 'string'
        ? req.query.error_description
        : typeof req.query.error === 'string'
        ? req.query.error
        : '';

    if (oauthError) {
      lastError = `Autorização cancelada ou negada pela Meta: ${oauthError}`;
      res.status(400).send(
        renderOAuthPopupHtml(
          { type: 'META_OAUTH_ERROR', error: lastError },
          'Autorização cancelada. Você pode fechar esta janela.'
        )
      );
      return;
    }

    pruneExpiredOAuthStates();
    const stateExpiry = oauthStates.get(stateToken);
    if (!stateToken || !stateExpiry || stateExpiry <= Date.now()) {
      res.status(400).send(
        renderOAuthPopupHtml(
          {
            type: 'META_OAUTH_ERROR',
            error: 'Sessão de autenticação expirada. Tente conectar novamente.',
          },
          'Sessão expirada. Feche esta janela e clique em Conectar novamente.'
        )
      );
      return;
    }
    oauthStates.delete(stateToken);

    const appId = (process.env.META_APP_ID || '').trim();
    const appSecret = (process.env.META_APP_SECRET || '').trim();
    if (!appId || !appSecret || !code) {
      res.status(400).send(
        renderOAuthPopupHtml(
          {
            type: 'META_OAUTH_ERROR',
            error: 'Parâmetros OAuth da Meta ausentes ou inválidos.',
          },
          'Configuração incompleta da Meta.'
        )
      );
      return;
    }

    const redirectUri = `${getBaseAppUrl()}/api/meta/oauth/callback`;

    try {
      // 1. Exchange authorization code for short-lived User Access Token
      const tokenParams = new URLSearchParams({
        client_id: appId,
        client_secret: appSecret,
        redirect_uri: redirectUri,
        code,
      });
      const tokenResp = await fetch(
        `${GRAPH_BASE}/oauth/access_token?${tokenParams.toString()}`
      );
      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        error?: { message?: string };
      };
      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(
          tokenData.error?.message || 'Não foi possível obter token da Meta.'
        );
      }

      // 2. Upgrade to long-lived User Access Token
      let userToken = tokenData.access_token;
      const longParams = new URLSearchParams({
        grant_type: 'fb_exchange_token',
        client_id: appId,
        client_secret: appSecret,
        fb_exchange_token: userToken,
      });
      const longResp = await fetch(
        `${GRAPH_BASE}/oauth/access_token?${longParams.toString()}`
      );
      if (longResp.ok) {
        const longData = (await longResp.json()) as { access_token?: string };
        if (longData.access_token) {
          userToken = longData.access_token;
        }
      }

      // 3. Fetch managed Facebook Pages and linked Instagram Business Account
      const accountsResp = await fetch(
        `${GRAPH_BASE}/me/accounts?fields=id,name,access_token,instagram_business_account{id,username,name}`,
        {
          headers: { Authorization: `Bearer ${userToken}` },
        }
      );
      const accountsData = (await accountsResp.json()) as {
        data?: Array<{
          id: string;
          name: string;
          access_token: string;
          instagram_business_account?: {
            id: string;
            username?: string;
            name?: string;
          };
        }>;
        error?: { message?: string };
      };

      const pages = accountsData.data || [];
      if (!accountsResp.ok || pages.length === 0) {
        throw new Error(
          accountsData.error?.message ||
            'Nenhuma Página do Facebook com permissão de mensagens foi encontrada nesta conta.'
        );
      }

      // Prefer a page that already has a linked Instagram Business Account
      const selectedPage =
        pages.find((p) => Boolean(p.instagram_business_account?.id)) || pages[0];

      const session: StoredMetaSession = {
        pageId: selectedPage.id,
        pageName: selectedPage.name,
        pageAccessToken: selectedPage.access_token,
        igAccountId: selectedPage.instagram_business_account?.id,
        igUsername: selectedPage.instagram_business_account?.username,
        igName: selectedPage.instagram_business_account?.name,
        connectedAt: Date.now(),
      };

      saveStoredSession(session);
      lastSync = formatNowBr();
      lastError = null;

      // 4. Subscribe the Facebook Page to messaging webhooks (best effort)
      try {
        await fetch(
          `${GRAPH_BASE}/${selectedPage.id}/subscribed_apps?subscribed_fields=messages,messaging_postbacks`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${selectedPage.access_token}` },
          }
        );
      } catch {
        // Non-fatal: webhook subscription can also be enabled in Meta App Dashboard
      }

      res.send(
        renderOAuthPopupHtml(
          { type: 'META_OAUTH_SUCCESS' },
          'Instagram e Facebook conectados com sucesso! Fechando janela...'
        )
      );
    } catch (err) {
      lastError =
        err instanceof Error
          ? err.message
          : 'Erro ao finalizar autenticação com a Meta.';
      console.error('[Meta] OAuth callback error:', err);
      res.status(502).send(
        renderOAuthPopupHtml(
          { type: 'META_OAUTH_ERROR', error: lastError },
          'Não foi possível concluir a conexão com a Meta. Feche esta janela para ver o detalhe.'
        )
      );
    }
  };

  app.get(
    ['/api/meta/oauth/callback', '/api/meta/oauth/callback/'],
    handleMetaOAuthCallback
  );

  // --- Disconnect Meta Session ---
  app.post(
    '/api/meta/disconnect',
    requireSameOriginClient,
    (_req: Request, res: Response) => {
      saveStoredSession(null);
      incomingMetaQueue.length = 0;
      fbMessagesToday = 0;
      igMessagesToday = 0;
      lastError = null;
      res.json(buildStatusSnapshot());
    }
  );

  // --- Meta Webhook Verification (GET) ---
  app.get('/api/meta/webhook', (req: Request, res: Response) => {
    const mode = typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : '';
    const token =
      typeof req.query['hub.verify_token'] === 'string'
        ? req.query['hub.verify_token']
        : '';
    const challenge =
      typeof req.query['hub.challenge'] === 'string'
        ? req.query['hub.challenge']
        : '';

    const expectedToken = (process.env.META_WEBHOOK_VERIFY_TOKEN || '').trim();
    if (
      mode === 'subscribe' &&
      expectedToken &&
      safeEqualString(token, expectedToken) &&
      /^[a-zA-Z0-9_-]{1,128}$/.test(challenge)
    ) {
      res.status(200).type('text/plain').send(challenge);
      return;
    }

    res.status(403).send('Forbidden');
  });

  // --- Meta Webhook Event Receiver (POST) ---
  app.post('/api/meta/webhook', async (req: RequestWithRawBody, res: Response) => {
    const appSecret = (process.env.META_APP_SECRET || '').trim();
    const signatureHeader = req.get('x-hub-signature-256') || '';

    if (!appSecret || !req.rawBody || !signatureHeader.startsWith('sha256=')) {
      res.status(403).json({ error: 'Assinatura do webhook inválida ou ausente.' });
      return;
    }

    const expectedSignature = `sha256=${crypto
      .createHmac('sha256', appSecret)
      .update(req.rawBody)
      .digest('hex')}`;

    if (!safeEqualString(signatureHeader, expectedSignature)) {
      res.status(403).json({ error: 'Assinatura HMAC do webhook inválida.' });
      return;
    }

    const payload = req.body as {
      object?: string;
      entry?: Array<{
        id?: string;
        messaging?: Array<{
          sender?: { id?: string };
          recipient?: { id?: string };
          timestamp?: number;
          message?: Record<string, unknown>;
        }>;
      }>;
    };

    const channel: MetaChannel | null =
      payload?.object === 'instagram'
        ? 'instagram'
        : payload?.object === 'page'
        ? 'facebook'
        : null;

    if (!channel || !Array.isArray(payload.entry)) {
      res.status(200).send('EVENT_RECEIVED');
      return;
    }

    // Acknowledge Meta quickly while processing events
    res.status(200).send('EVENT_RECEIVED');

    for (const entry of payload.entry) {
      const events = Array.isArray(entry.messaging) ? entry.messaging : [];
      for (const ev of events) {
        const msg = ev.message;
        const senderId = ev.sender?.id || '';
        if (!msg || !senderId || msg.is_echo) continue;

        const details = extractMetaMessageDetails(msg);
        if (!details.text) continue;

        const profile = await fetchSenderProfile(channel, senderId);
        const item: IncomingMetaMessage = {
          id:
            typeof msg.mid === 'string' && msg.mid
              ? msg.mid
              : `meta-${channel}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          channel,
          senderId,
          senderName: profile.name,
          senderHandle: profile.handle,
          text: details.text,
          type: details.type,
          mediaUrl: details.mediaUrl,
          timestamp: Date.now(),
        };

        incomingMetaQueue.push(item);
        if (incomingMetaQueue.length > MAX_INCOMING_META) {
          incomingMetaQueue.shift();
        }
        if (channel === 'instagram') {
          igMessagesToday += 1;
        } else {
          fbMessagesToday += 1;
        }
        lastSync = formatNowBr();
      }
    }
  });

  // --- Incoming Instagram/Facebook Messages Polling ---
  app.get('/api/meta/incoming', (req: Request, res: Response) => {
    const sinceRaw = req.query.since;
    const since =
      typeof sinceRaw === 'string' && /^\d+$/.test(sinceRaw)
        ? Number(sinceRaw)
        : 0;
    const messages = incomingMetaQueue.filter((m) => m.timestamp > since);
    res.json({ messages });
  });

  // --- Send Instagram Direct or Facebook Messenger Reply ---
  app.post(
    '/api/meta/send',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const body = req.body as
        | { channel?: unknown; recipientId?: unknown; text?: unknown }
        | undefined;
      const channel =
        body?.channel === 'instagram' || body?.channel === 'facebook'
          ? body.channel
          : null;
      const recipientId =
        typeof body?.recipientId === 'string' ? body.recipientId.trim() : '';
      const text = typeof body?.text === 'string' ? body.text.trim() : '';

      if (!channel) {
        res.status(400).json({ error: 'Canal inválido. Use instagram ou facebook.' });
        return;
      }
      if (!/^\d{5,30}$/.test(recipientId)) {
        res.status(400).json({ error: 'ID do destinatário inválido.' });
        return;
      }
      if (!text || text.length > 2000) {
        res.status(400).json({
          error: 'A mensagem deve ter entre 1 e 2000 caracteres.',
        });
        return;
      }

      const creds = getActiveCredentials();
      const targetNodeId =
        channel === 'instagram'
          ? creds.igAccountId || creds.pageId
          : creds.pageId;

      if (!creds.pageAccessToken || !targetNodeId) {
        res.status(409).json({
          error:
            channel === 'instagram'
              ? 'Instagram não está conectado no momento.'
              : 'Facebook Messenger não está conectado no momento.',
        });
        return;
      }

      try {
        const payload =
          channel === 'facebook'
            ? {
                recipient: { id: recipientId },
                messaging_type: 'RESPONSE',
                message: { text },
              }
            : {
                recipient: { id: recipientId },
                message: { text },
              };

        const graphResp = await fetch(`${GRAPH_BASE}/${targetNodeId}/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${creds.pageAccessToken}`,
          },
          body: JSON.stringify(payload),
        });

        const graphData = (await graphResp.json().catch(() => ({}))) as {
          message_id?: string;
          error?: { message?: string };
        };

        if (!graphResp.ok) {
          res.status(502).json({
            error:
              graphData.error?.message ||
              `Erro ao enviar mensagem via ${
                channel === 'instagram' ? 'Instagram' : 'Facebook Messenger'
              }.`,
          });
          return;
        }

        if (channel === 'instagram') {
          igMessagesToday += 1;
        } else {
          fbMessagesToday += 1;
        }
        lastSync = formatNowBr();

        res.json({
          ok: true,
          messageId: graphData.message_id || null,
          sentAt: Date.now(),
        });
      } catch (err) {
        console.error('[Meta] Send message error:', err);
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Falha de comunicação com a API da Meta.',
        });
      }
    }
  );
}

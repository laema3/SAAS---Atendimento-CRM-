import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response, NextFunction } from 'express';
import {
  DEFAULT_COMPANY_ID,
  extractCompanyIdFromReq,
  sanitizeCompanyId,
} from './saasMultiTenant.ts';
import {
  hasPostgresConfig,
  initPostgresStore,
  isPostgresReady,
  pgGetRecord,
  pgSetRecord,
} from './postgresStore.ts';

const GRAPH_VERSION = 'v21.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
const META_SESSIONS_PG_KEY = 'meta_social_sessions_v2';
const META_STATE_COOKIE_NAME = 'meta_oauth_state_nonce';
const META_STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;

const META_STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/api/meta/oauth/callback',
};

export interface MetaChannelStatus {
  connected: boolean;
  pageId: string | null;
  pageName: string | null;
  igAccountId: string | null;
  igUsername: string | null;
  igName: string | null;
  connectedAt: string | null;
  messagesToday: number;
}

export interface MetaPublicStatus {
  companyId: string;
  oauthConfigured: boolean;
  verifyTokenConfigured: boolean;
  realOAuthConnected: boolean;
  hasUserToken: boolean;
  adAccountId: string | null;
  adAccountName: string | null;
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
  companyId: string;
  channel: 'instagram' | 'facebook';
  senderId: string;
  senderName: string;
  senderHandle?: string;
  text: string;
  type: 'text' | 'image' | 'video' | 'audio';
  mediaUrl?: string;
  timestamp: number;
}

export interface StoredMetaSession {
  companyId: string;
  pageId: string;
  pageName: string;
  pageAccessToken: string;
  userAccessToken?: string | null;
  adAccountId?: string | null;
  adAccountName?: string | null;
  igAccountId: string | null;
  igUsername: string | null;
  igName: string | null;
  connectedAt: string;
  tokenExpiresAt?: number | null;
  isSimulated?: boolean;
}

export interface MetaSessionAccessor {
  ensureLoaded: () => Promise<void>;
  getSession: (companyId: string) => StoredMetaSession | null;
  isRealOAuthSession: (session: StoredMetaSession | null) => boolean;
  updateAdAccount: (
    companyId: string,
    adAccountId: string | null,
    adAccountName: string | null
  ) => Promise<StoredMetaSession | null>;
  getAppBaseUrl: (req?: Request) => string;
}

interface PendingMetaOAuthState {
  companyId: string;
  nonceHash: string;
  expiresAt: number;
}

const globalMetaStore = globalThis as typeof globalThis & {
  __laemaMetaPendingStates?: Map<string, PendingMetaOAuthState>;
};

const pendingOAuthStates = (globalMetaStore.__laemaMetaPendingStates ??=
  new Map<string, PendingMetaOAuthState>());

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function createMetaOAuthState(companyId: string): { state: string; nonce: string } {
  const now = Date.now();
  for (const [k, v] of pendingOAuthStates.entries()) {
    if (v.expiresAt <= now) pendingOAuthStates.delete(k);
  }
  while (pendingOAuthStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingOAuthStates.keys().next().value;
    if (!oldest) break;
    pendingOAuthStates.delete(oldest);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingOAuthStates.set(state, {
    companyId: sanitizeCompanyId(companyId),
    nonceHash: sha256Hex(nonce),
    expiresAt: now + META_STATE_TTL_MS,
  });
  return { state, nonce };
}

function consumeMetaOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { ok: boolean; companyId: string | null } {
  if (!incomingState || !cookieNonce) return { ok: false, companyId: null };
  const entry = pendingOAuthStates.get(incomingState);
  if (!entry) return { ok: false, companyId: null };
  pendingOAuthStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return { ok: false, companyId: null };

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return { ok: false, companyId: null };
  }
  return { ok: true, companyId: entry.companyId };
}

function getAppBaseUrl(req?: Request): string {
  const envUrl = (process.env['APP_URL'] || '').trim().replace(/\/+$/, '');
  if (envUrl) return envUrl;
  if (req) {
    const proto =
      (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() ||
      req.protocol ||
      'http';
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
    return `${proto}://${host}`.replace(/\/+$/, '');
  }
  return 'http://localhost:3000';
}

function renderOAuthPopupHtml(
  success: boolean,
  message: string,
  companyId?: string
): string {
  const payload = JSON.stringify({
    type: success ? 'META_OAUTH_SUCCESS' : 'META_OAUTH_ERROR',
    message,
    error: success ? undefined : message,
    companyId: companyId || DEFAULT_COMPANY_ID,
  }).replace(/</g, '\\u003c');

  const safeText = message
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  return `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <title>Conexão Meta — Instagram e Facebook</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #f8fafc; color: #0f172a; }
      .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 28px 32px; max-width: 420px; text-align: center; box-shadow: 0 10px 25px rgba(15,23,42,.08); }
      h1 { font-size: 18px; margin: 0 0 8px; color: ${success ? '#15803d' : '#b91c1c'}; }
      p { font-size: 13px; color: #475569; margin: 0; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${success ? 'Conexão concluída!' : 'Não foi possível conectar'}</h1>
      <p>${safeText}</p>
    </div>
    <script>
      (function () {
        var payload = ${payload};
        try {
          if (window.opener) {
            window.opener.postMessage(payload, window.location.origin);
            setTimeout(function () { window.close(); }, 900);
          } else {
            window.location.href = '/';
          }
        } catch (e) {
          setTimeout(function () { window.close(); }, 1400);
        }
      })();
    </script>
  </body>
</html>`;
}

export function registerMetaRoutes(
  app: Express,
  requireSameOriginClient: (req: Request, res: Response, next: NextFunction) => void,
  dataDir: string
): MetaSessionAccessor {
  const legacySessionFile = path.join(dataDir, 'meta_session.json');
  const sessionsFile = path.join(dataDir, 'meta_sessions.json');

  const sessionsByCompany = new Map<string, StoredMetaSession>();
  const lastErrorByCompany = new Map<string, string | null>();
  const incomingQueueByCompany = new Map<string, IncomingMetaMessage[]>();
  const dailyCountersByCompany = new Map<
    string,
    { dayKey: string; ig: number; fb: number }
  >();
  const profileCache = new Map<
    string,
    { name: string; handle?: string; cachedAt: number }
  >();

  let pgLoaded = false;

  const ensureTodayCounters = (companyId: string) => {
    const cid = sanitizeCompanyId(companyId);
    const today = new Date().toISOString().slice(0, 10);
    let cur = dailyCountersByCompany.get(cid);
    if (!cur || cur.dayKey !== today) {
      cur = { dayKey: today, ig: 0, fb: 0 };
      dailyCountersByCompany.set(cid, cur);
    }
    return cur;
  };

  const getQueueForCompany = (companyId: string): IncomingMetaMessage[] => {
    const cid = sanitizeCompanyId(companyId);
    let q = incomingQueueByCompany.get(cid);
    if (!q) {
      q = [];
      incomingQueueByCompany.set(cid, q);
    }
    return q;
  };

  const loadSessionsFromDisk = () => {
    try {
      if (fs.existsSync(sessionsFile)) {
        const raw = fs.readFileSync(sessionsFile, 'utf8');
        const parsed = JSON.parse(raw) as Record<string, StoredMetaSession>;
        if (parsed && typeof parsed === 'object') {
          for (const [cid, s] of Object.entries(parsed)) {
            if (s && s.pageAccessToken && s.pageId) {
              const safeCid = sanitizeCompanyId(cid);
              sessionsByCompany.set(safeCid, { ...s, companyId: safeCid });
            }
          }
        }
      }
      // One-time migration from legacy single-tenant meta_session.json -> 'laema'
      if (
        !sessionsByCompany.has(DEFAULT_COMPANY_ID) &&
        fs.existsSync(legacySessionFile)
      ) {
        const raw = fs.readFileSync(legacySessionFile, 'utf8');
        const parsed = JSON.parse(raw) as Partial<StoredMetaSession>;
        if (parsed && parsed.pageAccessToken && parsed.pageId) {
          sessionsByCompany.set(DEFAULT_COMPANY_ID, {
            companyId: DEFAULT_COMPANY_ID,
            pageId: parsed.pageId,
            pageName: parsed.pageName || `Página #${parsed.pageId}`,
            pageAccessToken: parsed.pageAccessToken,
            igAccountId: parsed.igAccountId || null,
            igUsername: parsed.igUsername || null,
            igName: parsed.igName || null,
            connectedAt: parsed.connectedAt || new Date().toISOString(),
            tokenExpiresAt: parsed.tokenExpiresAt ?? null,
          });
        }
      }
    } catch {
      // Ignore corrupt session file
    }
  };

  const ensurePgSessionsLoaded = async () => {
    if (pgLoaded) return;
    pgLoaded = true;
    try {
      if (hasPostgresConfig() && !isPostgresReady()) {
        await initPostgresStore();
      }
      if (!isPostgresReady()) return;
      const rec = await pgGetRecord<Record<string, StoredMetaSession>>(
        META_SESSIONS_PG_KEY
      );
      if (rec?.payload && typeof rec.payload === 'object') {
        for (const [cid, s] of Object.entries(rec.payload)) {
          const safeCid = sanitizeCompanyId(cid);
          if (s && s.pageAccessToken && s.pageId && !sessionsByCompany.has(safeCid)) {
            sessionsByCompany.set(safeCid, { ...s, companyId: safeCid });
          }
        }
      }
    } catch {
      // Ignore PG load error
    }
  };

  const persistSessions = async () => {
    const obj: Record<string, StoredMetaSession> = {};
    for (const [cid, s] of sessionsByCompany.entries()) {
      obj[cid] = s;
    }
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(sessionsFile, JSON.stringify(obj, null, 2), 'utf8');
    } catch (err) {
      console.error('[Meta] Failed saving sessions to disk:', err);
    }
    try {
      if (hasPostgresConfig() && !isPostgresReady()) {
        await initPostgresStore();
      }
      if (isPostgresReady()) {
        await pgSetRecord(META_SESSIONS_PG_KEY, obj, Date.now());
      }
    } catch (err) {
      console.error('[Meta] Failed saving sessions to PostgreSQL:', err);
    }
  };

  // Fallback for env-based System User token applies ONLY to primary 'laema' tenant
  const getEffectiveSession = (companyId: string): StoredMetaSession | null => {
    const cid = sanitizeCompanyId(companyId);
    const stored = sessionsByCompany.get(cid);
    if (stored) return stored;
    if (cid === DEFAULT_COMPANY_ID) {
      const envToken = (process.env['META_PAGE_ACCESS_TOKEN'] || '').trim();
      const envPageId = (process.env['META_PAGE_ID'] || '').trim();
      const envIgId = (process.env['META_IG_ACCOUNT_ID'] || '').trim();
      if (envToken && (envPageId || envIgId)) {
        return {
          companyId: DEFAULT_COMPANY_ID,
          pageId: envPageId,
          pageName: process.env['META_PAGE_NAME']?.trim() || 'Página Conectada (Env)',
          pageAccessToken: envToken,
          igAccountId: envIgId || null,
          igUsername: process.env['META_IG_USERNAME']?.trim() || null,
          igName: process.env['META_IG_USERNAME']?.trim() || 'Instagram Conectado',
          connectedAt: new Date().toISOString(),
        };
      }
    }
    return null;
  };

  // Match incoming Meta webhook entry.id to the exact tenant company
  const resolveWebhookTargetCompany = (
    entryId: string,
    channel: 'instagram' | 'facebook'
  ): { companyId: string; session: StoredMetaSession } | null => {
    if (entryId) {
      for (const [cid, session] of sessionsByCompany.entries()) {
        if (channel === 'instagram' && session.igAccountId === entryId) {
          return { companyId: cid, session };
        }
        if (channel === 'facebook' && session.pageId === entryId) {
          return { companyId: cid, session };
        }
      }
      // Cross-match fallback in case Meta sends pageId in instagram entry or vice-versa
      for (const [cid, session] of sessionsByCompany.entries()) {
        if (session.pageId === entryId || session.igAccountId === entryId) {
          return { companyId: cid, session };
        }
      }
    }

    // Fallback to env-configured primary tenant only if entryId matches env IDs or no per-tenant session exists
    const laemaEnvSession = getEffectiveSession(DEFAULT_COMPANY_ID);
    if (laemaEnvSession) {
      if (
        !entryId ||
        laemaEnvSession.pageId === entryId ||
        laemaEnvSession.igAccountId === entryId
      ) {
        return { companyId: DEFAULT_COMPANY_ID, session: laemaEnvSession };
      }
    }
    return null;
  };

  const resolveSenderProfile = async (
    companyId: string,
    senderId: string,
    channel: 'instagram' | 'facebook',
    session: StoredMetaSession | null
  ): Promise<{ name: string; handle?: string }> => {
    const cacheKey = `${companyId}:${channel}:${senderId}`;
    const cached = profileCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < 6 * 60 * 60 * 1000) {
      return { name: cached.name, handle: cached.handle };
    }

    const fallbackName =
      channel === 'instagram'
        ? `Instagram #${senderId.slice(-5)}`
        : `Facebook #${senderId.slice(-5)}`;

    if (!session?.pageAccessToken) {
      return { name: fallbackName };
    }

    try {
      const fields =
        channel === 'instagram' ? 'name,username' : 'first_name,last_name,name';
      const url = `${GRAPH_BASE}/${encodeURIComponent(senderId)}?fields=${fields}&access_token=${encodeURIComponent(session.pageAccessToken)}`;
      const resp = await fetch(url);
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
          (data.username ? `@${data.username}` : fallbackName);
        const handle = data.username ? `@${data.username}` : undefined;
        profileCache.set(cacheKey, {
          name: fullName,
          handle,
          cachedAt: Date.now(),
        });
        return { name: fullName, handle };
      }
    } catch {
      // Ignore profile lookup errors
    }

    return { name: fallbackName };
  };

  const isRealOAuthSession = (session: StoredMetaSession | null): boolean => {
    if (!session || !session.pageAccessToken) return false;
    if (session.isSimulated) return false;
    if (session.pageAccessToken.startsWith('EAAG_SIMULATED_TOKEN_')) return false;
    return true;
  };

  const buildPublicStatus = (req: Request, companyId: string): MetaPublicStatus => {
    const cid = sanitizeCompanyId(companyId);
    const counters = ensureTodayCounters(cid);
    const active = getEffectiveSession(cid);
    const baseUrl = getAppBaseUrl(req);
    const appId = (process.env['META_APP_ID'] || '').trim();
    const appSecret = (process.env['META_APP_SECRET'] || '').trim();
    const verifyToken = (process.env['META_WEBHOOK_VERIFY_TOKEN'] || '').trim();

    return {
      companyId: cid,
      oauthConfigured: Boolean(appId && appSecret),
      verifyTokenConfigured: Boolean(verifyToken),
      realOAuthConnected: isRealOAuthSession(active),
      hasUserToken: Boolean(active?.userAccessToken),
      adAccountId: active?.adAccountId || null,
      adAccountName: active?.adAccountName || null,
      appUrl: baseUrl,
      webhookUrl: `${baseUrl}/api/meta/webhook`,
      oauthCallbackUrl: `${baseUrl}/api/meta/oauth/callback`,
      instagram: {
        connected: Boolean(active?.igAccountId),
        accountId: active?.igAccountId || null,
        username: active?.igUsername || null,
        name: active?.igName || null,
        messagesToday: counters.ig,
      },
      facebook: {
        connected: Boolean(active?.pageId),
        pageId: active?.pageId || null,
        pageName: active?.pageName || null,
        messagesToday: counters.fb,
      },
      connectedAt: active?.connectedAt || null,
      lastError: lastErrorByCompany.get(cid) || null,
    };
  };

  loadSessionsFromDisk();
  void ensurePgSessionsLoaded();

  // 1. Public connection status & developer setup URLs (scoped per company)
  app.get('/api/meta/status', async (req: Request, res: Response) => {
    await ensurePgSessionsLoaded();
    const companyId = extractCompanyIdFromReq(req);
    res.json(buildPublicStatus(req, companyId));
  });

  // 2. Generate Meta OAuth URL for Popup login (bound to companyId + browser cookie nonce)
  app.get('/api/meta/oauth/url', requireSameOriginClient, (req: Request, res: Response) => {
    const companyId = extractCompanyIdFromReq(req);
    const appId = (process.env['META_APP_ID'] || '').trim();
    const appSecret = (process.env['META_APP_SECRET'] || '').trim();
    if (!appId || !appSecret) {
      res.status(400).json({
        ok: false,
        error:
          'META_APP_ID e META_APP_SECRET ainda não foram configurados nas variáveis de ambiente (Segredos) do servidor.',
      });
      return;
    }

    const baseUrl = getAppBaseUrl(req);
    const redirectUri = `${baseUrl}/api/meta/oauth/callback`;
    const { state, nonce } = createMetaOAuthState(companyId);

    res.cookie(META_STATE_COOKIE_NAME, nonce, {
      ...META_STATE_COOKIE_BASE,
      maxAge: META_STATE_TTL_MS,
    });

    const includeMarketing = req.query['includeMarketing'] !== '0';
    const scopeList = [
      'pages_show_list',
      'pages_messaging',
      'pages_manage_metadata',
      'instagram_basic',
      'instagram_manage_messages',
    ];
    if (includeMarketing) {
      scopeList.push(
        'pages_manage_posts',
        'pages_read_engagement',
        'read_insights',
        'instagram_content_publish',
        'instagram_manage_insights',
        'ads_read',
        'ads_management'
      );
    }
    const scopes = scopeList.join(',');

    const params = new URLSearchParams({
      client_id: appId,
      redirect_uri: redirectUri,
      state,
      scope: scopes,
      response_type: 'code',
    });

    const url = `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${params.toString()}`;
    res.json({ ok: true, url, redirectUri, companyId });
  });

  // 3. OAuth Callback (register both with and without trailing slash)
  app.get(
    ['/api/meta/oauth/callback', '/api/meta/oauth/callback/'],
    async (req: Request, res: Response) => {
      await ensurePgSessionsLoaded();
      const code = typeof req.query['code'] === 'string' ? req.query['code'] : '';
      const state = typeof req.query['state'] === 'string' ? req.query['state'] : '';
      const errorDesc =
        typeof req.query['error_description'] === 'string'
          ? req.query['error_description']
          : typeof req.query['error'] === 'string'
          ? req.query['error']
          : '';

      const cookies = parseCookies(req.headers.cookie);
      const stateNonce = cookies[META_STATE_COOKIE_NAME];
      res.clearCookie(META_STATE_COOKIE_NAME, META_STATE_COOKIE_BASE);

      if (errorDesc) {
        res
          .status(400)
          .type('html')
          .send(renderOAuthPopupHtml(false, `Autorização cancelada: ${errorDesc}`));
        return;
      }

      const stateCheck = consumeMetaOAuthState(state, stateNonce);
      if (!code || !stateCheck.ok || !stateCheck.companyId) {
        res
          .status(400)
          .type('html')
          .send(
            renderOAuthPopupHtml(
              false,
              'Estado de segurança OAuth inválido ou expirado. Feche esta janela e tente conectar novamente.'
            )
          );
        return;
      }

      const targetCompanyId = stateCheck.companyId;
      const appId = (process.env['META_APP_ID'] || '').trim();
      const appSecret = (process.env['META_APP_SECRET'] || '').trim();
      const baseUrl = getAppBaseUrl(req);
      const redirectUri = `${baseUrl}/api/meta/oauth/callback`;

      try {
        // Step A: Exchange code for short-lived user token
        const tokenUrl = new URL(`${GRAPH_BASE}/oauth/access_token`);
        tokenUrl.searchParams.set('client_id', appId);
        tokenUrl.searchParams.set('redirect_uri', redirectUri);
        tokenUrl.searchParams.set('client_secret', appSecret);
        tokenUrl.searchParams.set('code', code);

        const tokenResp = await fetch(tokenUrl.toString());
        const tokenJson = (await tokenResp.json()) as {
          access_token?: string;
          error?: { message?: string };
        };
        if (!tokenResp.ok || !tokenJson.access_token) {
          throw new Error(
            tokenJson.error?.message || 'Falha ao trocar código por token Meta.'
          );
        }

        // Step B: Exchange for long-lived user token (~60 days)
        let userToken = tokenJson.access_token;
        try {
          const longUrl = new URL(`${GRAPH_BASE}/oauth/access_token`);
          longUrl.searchParams.set('grant_type', 'fb_exchange_token');
          longUrl.searchParams.set('client_id', appId);
          longUrl.searchParams.set('client_secret', appSecret);
          longUrl.searchParams.set('fb_exchange_token', userToken);
          const longResp = await fetch(longUrl.toString());
          const longJson = (await longResp.json()) as { access_token?: string };
          if (longResp.ok && longJson.access_token) {
            userToken = longJson.access_token;
          }
        } catch {
          // Keep short-lived token if long-lived exchange fails
        }

        // Step C: Discover Pages & linked Instagram Business Account
        const pagesUrl = `${GRAPH_BASE}/me/accounts?fields=id,name,access_token,instagram_business_account{id,username,name}&access_token=${encodeURIComponent(userToken)}`;
        const pagesResp = await fetch(pagesUrl);
        const pagesJson = (await pagesResp.json()) as {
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

        if (!pagesResp.ok || !pagesJson.data || pagesJson.data.length === 0) {
          throw new Error(
            pagesJson.error?.message ||
              'Nenhuma Página do Facebook foi encontrada na conta autorizada. Vincule sua conta comercial do Instagram a uma Página do Facebook.'
          );
        }

        // Prefer a page that already has an Instagram Business Account linked
        const chosen =
          pagesJson.data.find((p) => Boolean(p.instagram_business_account?.id)) ||
          pagesJson.data[0];

        // Step D: Subscribe page to webhook events (best-effort)
        try {
          await fetch(
            `${GRAPH_BASE}/${encodeURIComponent(chosen.id)}/subscribed_apps?subscribed_fields=messages,messaging_postbacks&access_token=${encodeURIComponent(chosen.access_token)}`,
            { method: 'POST' }
          );
        } catch {
          // Ignore subscription error; admin can also subscribe in Meta Dashboard
        }

        // Step E: Best-effort discovery of linked Meta Ad Account for Marketing & Campaigns
        let adAccountId: string | null = null;
        let adAccountName: string | null = null;
        try {
          const adAccResp = await fetch(
            `${GRAPH_BASE}/me/adaccounts?fields=id,name,account_status&limit=5&access_token=${encodeURIComponent(userToken)}`
          );
          if (adAccResp.ok) {
            const adAccJson = (await adAccResp.json()) as {
              data?: Array<{ id?: string; name?: string; account_status?: number }>;
            };
            const firstActive =
              adAccJson.data?.find((a) => a.account_status === 1) ||
              adAccJson.data?.[0];
            if (firstActive?.id) {
              adAccountId = firstActive.id;
              adAccountName = firstActive.name || firstActive.id;
            }
          }
        } catch {
          // Ignore if ads_read scope wasn't granted
        }

        const newSession: StoredMetaSession = {
          companyId: targetCompanyId,
          pageId: chosen.id,
          pageName: chosen.name,
          pageAccessToken: chosen.access_token,
          userAccessToken: userToken,
          adAccountId,
          adAccountName,
          igAccountId: chosen.instagram_business_account?.id || null,
          igUsername: chosen.instagram_business_account?.username || null,
          igName:
            chosen.instagram_business_account?.name ||
            chosen.instagram_business_account?.username ||
            null,
          connectedAt: new Date().toISOString(),
          isSimulated: false,
        };

        sessionsByCompany.set(targetCompanyId, newSession);
        lastErrorByCompany.set(targetCompanyId, null);
        await persistSessions();

        const summary = newSession.igUsername
          ? `Página "${newSession.pageName}" e Instagram @${newSession.igUsername} conectados!`
          : `Página "${newSession.pageName}" conectada! (Vincule um Instagram Profissional à página para ativar o Direct.)`;

        res
          .status(200)
          .type('html')
          .send(renderOAuthPopupHtml(true, summary, targetCompanyId));
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro interno ao autenticar com a Meta.';
        lastErrorByCompany.set(targetCompanyId, msg);
        console.error(`[Meta OAuth][${targetCompanyId}] Callback error:`, msg);
        // Never return 502/503/504 from OAuth callbacks (AI Studio Nginx proxy intercepts them with warmup.html)
        res
          .status(500)
          .type('html')
          .send(renderOAuthPopupHtml(false, msg, targetCompanyId));
      }
    }
  );

  // 4b. Simulate credential login (username/password or token) for simple setup
  app.post('/api/meta/simulate-login', requireSameOriginClient, async (req: Request, res: Response) => {
    await ensurePgSessionsLoaded();
    const { companyId, channel, username } = (req.body || {}) as {
      companyId?: string;
      channel?: 'instagram' | 'facebook';
      username?: string;
    };
    const cid = sanitizeCompanyId(companyId || DEFAULT_COMPANY_ID);
    const cleanUser = (username || '').trim() || 'usuario_comercial';

    const envPageToken = (process.env['META_PAGE_ACCESS_TOKEN'] || '').trim();
    const existing = sessionsByCompany.get(cid) || {
      companyId: cid,
      pageId: `page-${cid}`,
      pageName: `Página de ${cleanUser}`,
      pageAccessToken: envPageToken || 'EAAG_SIMULATED_TOKEN_' + Date.now(),
      userAccessToken: null,
      adAccountId: null,
      adAccountName: null,
      igAccountId: null,
      igUsername: null,
      igName: null,
      connectedAt: new Date().toISOString(),
      isSimulated: !envPageToken,
    };

    if (channel === 'instagram') {
      existing.igAccountId = `ig-${cid}-${Date.now()}`;
      existing.igUsername = cleanUser.replace(/^@/, '');
      existing.igName = `Instagram ${cleanUser}`;
    } else {
      existing.pageId = `page-${cid}-${Date.now()}`;
      existing.pageName = cleanUser;
    }

    sessionsByCompany.set(cid, existing);
    lastErrorByCompany.set(cid, null);
    await persistSessions();

    res.json({
      ok: true,
      status: buildPublicStatus(req, cid),
    });
  });

  // 4. Disconnect Meta session for the active company only
  app.post('/api/meta/disconnect', requireSameOriginClient, async (req: Request, res: Response) => {
    await ensurePgSessionsLoaded();
    const companyId = extractCompanyIdFromReq(req);
    sessionsByCompany.delete(companyId);
    lastErrorByCompany.set(companyId, null);
    incomingQueueByCompany.delete(companyId);
    await persistSessions();
    res.json({ ok: true, status: buildPublicStatus(req, companyId) });
  });

  // 5. Meta Webhook Verification (GET)
  app.get('/api/meta/webhook', (req: Request, res: Response) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const expectedToken = (process.env['META_WEBHOOK_VERIFY_TOKEN'] || '').trim();

    if (mode === 'subscribe' && expectedToken && token === expectedToken) {
      res.status(200).send(String(challenge || ''));
      return;
    }
    res.status(403).send('Forbidden');
  });

  // 6. Meta Webhook Receiver (POST) — routes each entry to the exact company by pageId/igAccountId
  app.post('/api/meta/webhook', async (req: Request, res: Response) => {
    await ensurePgSessionsLoaded();

    // Verify X-Hub-Signature-256 when META_APP_SECRET is set
    const appSecret = (process.env['META_APP_SECRET'] || '').trim();
    const signature = req.headers['x-hub-signature-256'] as string | undefined;
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;

    if (appSecret && rawBody) {
      if (!signature) {
        res.status(401).send('Missing signature');
        return;
      }
      const expectedSig =
        'sha256=' +
        crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
      const sigBuf = Buffer.from(signature);
      const expBuf = Buffer.from(expectedSig);
      if (
        sigBuf.length !== expBuf.length ||
        !crypto.timingSafeEqual(sigBuf, expBuf)
      ) {
        res.status(401).send('Invalid signature');
        return;
      }
    }

    // Respond 200 immediately as required by Meta Webhooks
    res.status(200).send('EVENT_RECEIVED');

    try {
      const body = req.body as {
        object?: string;
        entry?: Array<{
          id?: string;
          messaging?: Array<{
            sender?: { id?: string };
            recipient?: { id?: string };
            timestamp?: number;
            message?: {
              mid?: string;
              text?: string;
              is_echo?: boolean;
              attachments?: Array<{
                type?: string;
                payload?: { url?: string };
              }>;
            };
          }>;
        }>;
      };

      const channel: 'instagram' | 'facebook' | null =
        body?.object === 'instagram'
          ? 'instagram'
          : body?.object === 'page'
          ? 'facebook'
          : null;

      if (!channel || !Array.isArray(body.entry)) return;

      for (const entry of body.entry) {
        const entryId = String(entry.id || '');
        const resolved = resolveWebhookTargetCompany(entryId, channel);
        if (!resolved) continue;

        const { companyId, session } = resolved;
        const queue = getQueueForCompany(companyId);
        const counters = ensureTodayCounters(companyId);
        const events = Array.isArray(entry.messaging) ? entry.messaging : [];

        for (const ev of events) {
          const msg = ev.message;
          const senderId = ev.sender?.id;
          if (!msg || !senderId || msg.is_echo) continue;
          if (senderId === session.pageId || senderId === session.igAccountId) {
            continue;
          }

          let text = (msg.text || '').trim();
          let type: IncomingMetaMessage['type'] = 'text';
          let mediaUrl: string | undefined;

          const firstAtt = msg.attachments?.[0];
          if (firstAtt) {
            const attType = firstAtt.type || '';
            mediaUrl = firstAtt.payload?.url;
            if (attType === 'image') {
              type = 'image';
              if (!text) text = '📷 Imagem recebida';
            } else if (attType === 'video') {
              type = 'video';
              if (!text) text = '🎥 Vídeo recebido';
            } else if (attType === 'audio') {
              type = 'audio';
              if (!text) text = '🎤 Áudio recebido';
            } else if (!text) {
              text = '📎 Anexo recebido';
            }
          }

          if (!text) continue;

          const profile = await resolveSenderProfile(
            companyId,
            senderId,
            channel,
            session
          );
          const ts =
            typeof ev.timestamp === 'number'
              ? ev.timestamp > 1e12
                ? ev.timestamp
                : ev.timestamp * 1000
              : Date.now();

          if (channel === 'instagram') {
            counters.ig += 1;
          } else {
            counters.fb += 1;
          }

          queue.push({
            id: msg.mid || `meta-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            companyId,
            channel,
            senderId,
            senderName: profile.name,
            senderHandle: profile.handle,
            text,
            type,
            mediaUrl,
            timestamp: ts,
          });
          if (queue.length > 300) {
            queue.splice(0, queue.length - 300);
          }
        }
      }
    } catch (err) {
      console.error('[Meta Webhook] Processing error:', err);
    }
  });

  // 7. Poll incoming Instagram/Facebook messages for the active company only
  app.get('/api/meta/incoming', (req: Request, res: Response) => {
    const companyId = extractCompanyIdFromReq(req);
    const since = Number(req.query['since']) || 0;
    const queue = getQueueForCompany(companyId);
    const messages =
      since > 0 ? queue.filter((m) => m.timestamp > since) : queue.slice(-60);
    res.json({ ok: true, companyId, messages });
  });

  // 8. Send reply via Meta Send API using the active company's isolated Page Access Token
  app.post('/api/meta/send', requireSameOriginClient, async (req: Request, res: Response) => {
    await ensurePgSessionsLoaded();
    const companyId = extractCompanyIdFromReq(req);
    const { channel, recipientId, text } = (req.body || {}) as {
      channel?: 'instagram' | 'facebook';
      recipientId?: string;
      text?: string;
    };

    if (
      (channel !== 'instagram' && channel !== 'facebook') ||
      !recipientId ||
      !text?.trim()
    ) {
      res.status(400).json({
        ok: false,
        error: 'Informe canal (instagram/facebook), destinatário e mensagem.',
      });
      return;
    }

    const active = getEffectiveSession(companyId);
    if (!active?.pageAccessToken) {
      res.status(409).json({
        ok: false,
        error:
          'Instagram/Facebook não está conectado para esta empresa. Abra a aba Redes Sociais para conectar sua conta.',
      });
      return;
    }

    const targetId =
      channel === 'instagram' && active.igAccountId
        ? active.igAccountId
        : active.pageId || 'me';

    try {
      const endpoint = `${GRAPH_BASE}/${encodeURIComponent(targetId)}/messages?access_token=${encodeURIComponent(active.pageAccessToken)}`;
      const payload =
        channel === 'facebook'
          ? {
              messaging_type: 'RESPONSE',
              recipient: { id: recipientId },
              message: { text: text.trim() },
            }
          : {
              recipient: { id: recipientId },
              message: { text: text.trim() },
            };

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await resp.json()) as {
        message_id?: string;
        error?: { message?: string };
      };

      if (!resp.ok) {
        throw new Error(
          json.error?.message || `Erro HTTP ${resp.status} da Meta Graph API.`
        );
      }

      const counters = ensureTodayCounters(companyId);
      if (channel === 'instagram') counters.ig += 1;
      else counters.fb += 1;

      res.json({ ok: true, messageId: json.message_id || null });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Erro ao enviar mensagem pela API da Meta.';
      lastErrorByCompany.set(companyId, msg);
      res.status(500).json({ ok: false, error: msg });
    }
  });

  return {
    ensureLoaded: ensurePgSessionsLoaded,
    getSession: getEffectiveSession,
    isRealOAuthSession,
    updateAdAccount: async (
      companyId: string,
      adAccountId: string | null,
      adAccountName: string | null
    ) => {
      await ensurePgSessionsLoaded();
      const cid = sanitizeCompanyId(companyId);
      const current = sessionsByCompany.get(cid);
      if (!current) return null;
      const updated: StoredMetaSession = {
        ...current,
        adAccountId,
        adAccountName,
      };
      sessionsByCompany.set(cid, updated);
      await persistSessions();
      return updated;
    },
    getAppBaseUrl,
  };
}

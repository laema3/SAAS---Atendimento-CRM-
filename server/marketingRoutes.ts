import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, NextFunction, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import {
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
import type { MetaSessionAccessor, StoredMetaSession } from './metaIntegration.ts';

const GRAPH_VERSION = 'v21.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
const MARKETING_POSTS_PG_KEY = 'marketing_posts_v1';
const MAX_MEDIA_BYTES = 20 * 1024 * 1024; // 20 MB
const SCHEDULER_INTERVAL_MS = 30_000;

const ALLOWED_MEDIA_MIMES: Record<string, { ext: string; kind: 'image' | 'video' }> = {
  'image/jpeg': { ext: 'jpg', kind: 'image' },
  'image/jpg': { ext: 'jpg', kind: 'image' },
  'image/png': { ext: 'png', kind: 'image' },
  'image/webp': { ext: 'webp', kind: 'image' },
  'video/mp4': { ext: 'mp4', kind: 'video' },
};

const EXT_TO_CONTENT_TYPE: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  mp4: 'video/mp4',
};

export type MarketingPlatform = 'instagram' | 'facebook';
export type MarketingPostFormat = 'feed' | 'reel' | 'story';
export type MarketingPostStatus =
  | 'rascunho'
  | 'agendado'
  | 'publicando'
  | 'publicado'
  | 'erro';

export interface MarketingPost {
  id: string;
  companyId: string;
  title: string;
  caption: string;
  platforms: MarketingPlatform[];
  postType: MarketingPostFormat;
  mediaUrl: string | null;
  mediaType: 'image' | 'video' | null;
  status: MarketingPostStatus;
  scheduledAt: string | null;
  publishedAt: string | null;
  publishedIds?: {
    facebookPostId?: string | null;
    instagramMediaId?: string | null;
  };
  campaignTag?: string;
  lastError: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

interface InsightsTimelinePoint {
  date: string;
  label: string;
  reach: number;
  impressions: number;
  interactions: number;
}

interface TopPostMetric {
  id: string;
  platform: 'instagram' | 'facebook';
  caption: string;
  permalink: string | null;
  thumbnailUrl: string | null;
  timestamp: string;
  likes: number;
  comments: number;
}

interface MetaAdAccountItem {
  id: string;
  name: string;
  accountStatus: number;
  currency: string;
  amountSpent: number;
}

interface MetaCampaignItem {
  id: string;
  name: string;
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED' | 'DELETED' | string;
  effectiveStatus: string;
  objective: string;
  dailyBudgetBrl: number | null;
  lifetimeBudgetBrl: number | null;
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  ctr: number;
  cpc: number;
  leads: number;
  cpl: number;
  createdTime: string | null;
}

// Lightweight per-IP rate limiter for AI caption route
const AI_CAPTION_WINDOW_MS = 60_000;
const AI_CAPTION_MAX = 20;
const aiCaptionBuckets = new Map<string, { count: number; resetAt: number }>();

function allowAiCaption(key: string): boolean {
  const now = Date.now();
  const entry = aiCaptionBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    if (aiCaptionBuckets.size > 1000) {
      for (const [k, v] of aiCaptionBuckets.entries()) {
        if (now > v.resetAt) aiCaptionBuckets.delete(k);
      }
    }
    aiCaptionBuckets.set(key, { count: 1, resetAt: now + AI_CAPTION_WINDOW_MS });
    return true;
  }
  if (entry.count >= AI_CAPTION_MAX) return false;
  entry.count += 1;
  return true;
}

function isSafeExternalOrLocalMediaUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/api/marketing/media/')) return true;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    // Block obvious internal metadata / loopback SSRF targets
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function parseMediaDataUrl(
  dataUrl: string
): { mimeType: string; ext: string; kind: 'image' | 'video'; buffer: Buffer } | null {
  const trimmed = dataUrl.trim();
  if (!trimmed.startsWith('data:')) return null;
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx <= 5) return null;
  const header = trimmed.slice(0, commaIdx);
  const base64 = trimmed.slice(commaIdx + 1).replace(/\s+/g, '');
  if (!base64 || !/^[A-Za-z0-9+/=]+$/.test(base64)) return null;

  const mimeMatch = header.match(/^data:([^;]+);base64$/i);
  if (!mimeMatch) return null;
  const rawMime = mimeMatch[1].trim().toLowerCase();
  const allowed = ALLOWED_MEDIA_MIMES[rawMime];
  if (!allowed) return null;

  const estimatedBytes = Math.floor((base64.length * 3) / 4);
  if (estimatedBytes <= 0 || estimatedBytes > MAX_MEDIA_BYTES) return null;

  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_MEDIA_BYTES) return null;

  return {
    mimeType: rawMime === 'image/jpg' ? 'image/jpeg' : rawMime,
    ext: allowed.ext,
    kind: allowed.kind,
    buffer,
  };
}

function resolveDatePreset(period: string): {
  preset: 'last_7d' | 'last_30d' | 'last_90d';
  days: number;
} {
  if (period === '90d') return { preset: 'last_90d', days: 90 };
  if (period === '30d') return { preset: 'last_30d', days: 30 };
  return { preset: 'last_7d', days: 7 };
}

function formatDayLabel(isoDate: string): string {
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}`;
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function buildFallbackCaption(params: {
  companyName: string;
  niche: string;
  topic: string;
  tone: string;
  postType: MarketingPostFormat;
  whatsappCta?: string;
}): string {
  const { companyName, niche, topic, tone, postType, whatsappCta } = params;
  const formatHint =
    postType === 'reel'
      ? '🎬 Assista até o final!'
      : postType === 'story'
      ? '⚡ Oferta rápida nos Stories!'
      : '✨ Novidade para você!';

  const toneIntro =
    tone === 'promocional'
      ? `🔥 Condição especial na ${companyName}!`
      : tone === 'tecnico'
      ? `📐 Qualidade técnica e procedência garantida na ${companyName}.`
      : tone === 'institucional'
      ? `🤝 Compromisso e confiança em cada entrega da ${companyName}.`
      : `👋 Olha o que preparamos na ${companyName}!`;

  const ctaLine = whatsappCta?.trim()
    ? `📲 ${whatsappCta.trim()}`
    : '📲 Chame no Direct ou no WhatsApp agora mesmo e solicite seu orçamento sem compromisso!';

  const nicheTags =
    niche === 'madeireira'
      ? '#madeireira #madeira #construcao #marcenaria #telhado #obra #acabamento'
      : niche === 'clinica_estetica'
      ? '#estetica #bemestar #cuidados #beleza #autoestima'
      : niche === 'supermercado'
      ? '#ofertas #supermercado #economia #qualidade'
      : `#${companyName.toLowerCase().replace(/[^a-z0-9]+/g, '')} #qualidade #atendimento #novidades`;

  return `${formatHint}\n\n${toneIntro}\n\n${topic.trim()}\n\n${ctaLine}\n\n${nicheTags}`;
}

export function registerMarketingRoutes(
  app: Express,
  requireSameOriginClient: (req: Request, res: Response, next: NextFunction) => void,
  dataDir: string,
  metaAccessor: MetaSessionAccessor
): void {
  const postsFile = path.join(dataDir, 'marketing_posts_v1.json');
  const mediaRootDir = path.resolve(dataDir, 'marketing_media');

  const postsByCompany = new Map<string, MarketingPost[]>();
  const inFlightPostIds = new Set<string>();
  let pgLoaded = false;

  const loadPostsFromDisk = () => {
    try {
      if (!fs.existsSync(postsFile)) return;
      const raw = fs.readFileSync(postsFile, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, MarketingPost[]>;
      if (parsed && typeof parsed === 'object') {
        for (const [cid, list] of Object.entries(parsed)) {
          if (Array.isArray(list)) {
            postsByCompany.set(sanitizeCompanyId(cid), list);
          }
        }
      }
    } catch {
      // Ignore corrupt file
    }
  };

  const ensurePgLoaded = async () => {
    if (pgLoaded) return;
    pgLoaded = true;
    try {
      if (hasPostgresConfig() && !isPostgresReady()) {
        await initPostgresStore();
      }
      if (!isPostgresReady()) return;
      const rec = await pgGetRecord<Record<string, MarketingPost[]>>(
        MARKETING_POSTS_PG_KEY
      );
      if (rec?.payload && typeof rec.payload === 'object') {
        for (const [cid, list] of Object.entries(rec.payload)) {
          const safeCid = sanitizeCompanyId(cid);
          if (Array.isArray(list) && !postsByCompany.has(safeCid)) {
            postsByCompany.set(safeCid, list);
          }
        }
      }
    } catch {
      // Ignore PG load error
    }
  };

  const persistPosts = async () => {
    const obj: Record<string, MarketingPost[]> = {};
    for (const [cid, list] of postsByCompany.entries()) {
      obj[cid] = list;
    }
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(postsFile, JSON.stringify(obj, null, 2), 'utf8');
    } catch (err) {
      console.error('[Marketing] Failed saving posts to disk:', err);
    }
    try {
      if (hasPostgresConfig() && !isPostgresReady()) {
        await initPostgresStore();
      }
      if (isPostgresReady()) {
        await pgSetRecord(MARKETING_POSTS_PG_KEY, obj, Date.now());
      }
    } catch (err) {
      console.error('[Marketing] Failed saving posts to PostgreSQL:', err);
    }
  };

  const getCompanyPosts = (companyId: string): MarketingPost[] => {
    const cid = sanitizeCompanyId(companyId);
    let list = postsByCompany.get(cid);
    if (!list) {
      list = [];
      postsByCompany.set(cid, list);
    }
    return list;
  };

  const resolvePublicMediaUrl = (
    mediaUrl: string | null,
    req?: Request
  ): string | null => {
    if (!mediaUrl) return null;
    if (mediaUrl.startsWith('http://') || mediaUrl.startsWith('https://')) {
      return mediaUrl;
    }
    if (mediaUrl.startsWith('/')) {
      const base = metaAccessor.getAppBaseUrl(req);
      return `${base}${mediaUrl}`;
    }
    return null;
  };

  const publishPostToMeta = async (
    companyId: string,
    post: MarketingPost,
    req?: Request
  ): Promise<{ ok: boolean; post: MarketingPost; error?: string }> => {
    await metaAccessor.ensureLoaded();
    const session = metaAccessor.getSession(companyId);

    if (!metaAccessor.isRealOAuthSession(session) || !session) {
      const msg =
        'Conecte sua conta oficial da Meta (OAuth) com permissões de publicação antes de publicar automaticamente no Instagram e Facebook.';
      post.status = 'erro';
      post.lastError = msg;
      post.updatedAt = new Date().toISOString();
      await persistPosts();
      return { ok: false, post, error: msg };
    }

    const publicMediaUrl = resolvePublicMediaUrl(post.mediaUrl, req);
    const errors: string[] = [];
    const publishedIds: { facebookPostId?: string | null; instagramMediaId?: string | null } = {
      ...(post.publishedIds || {}),
    };

    post.status = 'publicando';
    post.lastError = null;
    post.updatedAt = new Date().toISOString();

    // 1. Facebook Page publishing
    if (post.platforms.includes('facebook')) {
      if (!session.pageId || !session.pageAccessToken) {
        errors.push('Facebook: nenhuma Página vinculada na sessão Meta.');
      } else {
        try {
          let fbEndpoint = `${GRAPH_BASE}/${encodeURIComponent(session.pageId)}/feed`;
          const params = new URLSearchParams();
          params.set('access_token', session.pageAccessToken);

          if (publicMediaUrl && post.mediaType === 'video') {
            fbEndpoint = `${GRAPH_BASE}/${encodeURIComponent(session.pageId)}/videos`;
            params.set('file_url', publicMediaUrl);
            params.set('description', post.caption);
          } else if (publicMediaUrl) {
            fbEndpoint = `${GRAPH_BASE}/${encodeURIComponent(session.pageId)}/photos`;
            params.set('url', publicMediaUrl);
            params.set('caption', post.caption);
            params.set('published', 'true');
          } else {
            params.set('message', post.caption);
          }

          const fbResp = await fetch(fbEndpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params.toString(),
          });
          const fbJson = (await fbResp.json()) as {
            id?: string;
            post_id?: string;
            error?: { message?: string };
          };
          if (!fbResp.ok || fbJson.error) {
            throw new Error(
              fbJson.error?.message || `Erro HTTP ${fbResp.status} ao publicar no Facebook.`
            );
          }
          publishedIds.facebookPostId = fbJson.post_id || fbJson.id || 'published';
        } catch (err) {
          errors.push(
            `Facebook: ${err instanceof Error ? err.message : 'erro desconhecido'}`
          );
        }
      }
    }

    // 2. Instagram Business publishing (2-step Media Container -> Publish)
    if (post.platforms.includes('instagram')) {
      if (!session.igAccountId) {
        errors.push(
          'Instagram: nenhuma conta Instagram Profissional vinculada à Página do Facebook.'
        );
      } else if (!publicMediaUrl) {
        errors.push(
          'Instagram: é obrigatório anexar uma imagem (JPG/PNG) ou vídeo (MP4) para publicar.'
        );
      } else {
        try {
          const createParams = new URLSearchParams();
          createParams.set('access_token', session.pageAccessToken);

          const isVideo = post.mediaType === 'video' || post.postType === 'reel';
          if (post.postType === 'story') {
            createParams.set('media_type', 'STORIES');
            if (isVideo) {
              createParams.set('video_url', publicMediaUrl);
            } else {
              createParams.set('image_url', publicMediaUrl);
            }
          } else if (isVideo) {
            createParams.set('media_type', 'REELS');
            createParams.set('video_url', publicMediaUrl);
            createParams.set('caption', post.caption);
          } else {
            createParams.set('image_url', publicMediaUrl);
            createParams.set('caption', post.caption);
          }

          const containerResp = await fetch(
            `${GRAPH_BASE}/${encodeURIComponent(session.igAccountId)}/media`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: createParams.toString(),
            }
          );
          const containerJson = (await containerResp.json()) as {
            id?: string;
            error?: { message?: string };
          };
          if (!containerResp.ok || !containerJson.id) {
            throw new Error(
              containerJson.error?.message ||
                `Erro HTTP ${containerResp.status} ao criar mídia no Instagram.`
            );
          }

          const creationId = containerJson.id;

          // Poll container processing for videos/reels before publishing
          if (isVideo) {
            for (let attempt = 0; attempt < 8; attempt++) {
              await sleepMs(2000);
              const statusResp = await fetch(
                `${GRAPH_BASE}/${encodeURIComponent(creationId)}?fields=status_code&access_token=${encodeURIComponent(session.pageAccessToken)}`
              );
              if (statusResp.ok) {
                const statusJson = (await statusResp.json()) as { status_code?: string };
                if (statusJson.status_code === 'FINISHED') break;
                if (statusJson.status_code === 'ERROR') {
                  throw new Error('A Meta recusou o processamento do vídeo (formato inválido).');
                }
              }
            }
          }

          const pubParams = new URLSearchParams();
          pubParams.set('creation_id', creationId);
          pubParams.set('access_token', session.pageAccessToken);

          const pubResp = await fetch(
            `${GRAPH_BASE}/${encodeURIComponent(session.igAccountId)}/media_publish`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: pubParams.toString(),
            }
          );
          const pubJson = (await pubResp.json()) as {
            id?: string;
            error?: { message?: string };
          };
          if (!pubResp.ok || !pubJson.id) {
            throw new Error(
              pubJson.error?.message ||
                `Erro HTTP ${pubResp.status} ao finalizar publicação no Instagram.`
            );
          }

          publishedIds.instagramMediaId = pubJson.id;
        } catch (err) {
          errors.push(
            `Instagram: ${err instanceof Error ? err.message : 'erro desconhecido'}`
          );
        }
      }
    }

    const succeededCount =
      (publishedIds.facebookPostId && post.platforms.includes('facebook') ? 1 : 0) +
      (publishedIds.instagramMediaId && post.platforms.includes('instagram') ? 1 : 0);

    post.publishedIds = publishedIds;
    post.updatedAt = new Date().toISOString();

    if (succeededCount > 0 && errors.length === 0) {
      post.status = 'publicado';
      post.publishedAt = new Date().toISOString();
      post.lastError = null;
      await persistPosts();
      return { ok: true, post };
    }

    if (succeededCount > 0 && errors.length > 0) {
      post.status = 'publicado';
      post.publishedAt = new Date().toISOString();
      post.lastError = `Publicado parcialmente. Pendências: ${errors.join(' | ')}`;
      await persistPosts();
      return { ok: true, post, error: post.lastError };
    }

    post.status = 'erro';
    post.lastError = errors.join(' | ') || 'Falha ao publicar postagem na Meta.';
    await persistPosts();
    return { ok: false, post, error: post.lastError };
  };

  loadPostsFromDisk();
  void ensurePgLoaded();

  // Background scheduler (cron) — automatically publishes due posts even when browser is closed
  const runDueScheduledPosts = async () => {
    await ensurePgLoaded();
    const now = Date.now();
    for (const [cid, list] of postsByCompany.entries()) {
      for (const post of list) {
        if (post.status !== 'agendado' || !post.scheduledAt) continue;
        const dueMs = Date.parse(post.scheduledAt);
        if (!Number.isFinite(dueMs) || dueMs > now) continue;
        if (inFlightPostIds.has(post.id)) continue;

        inFlightPostIds.add(post.id);
        void publishPostToMeta(cid, post)
          .catch((err) => {
            console.error(`[Marketing Cron][${cid}] Publish error:`, err);
          })
          .finally(() => {
            inFlightPostIds.delete(post.id);
          });
      }
    }
  };

  const cronTimer = setInterval(() => {
    void runDueScheduledPosts();
  }, SCHEDULER_INTERVAL_MS);
  if (typeof cronTimer.unref === 'function') {
    cronTimer.unref();
  }

  // 1. Upload media for scheduled posts (returns public HTTPS URL required by Meta Graph API)
  app.post(
    '/api/marketing/media',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const companyId = extractCompanyIdFromReq(req);
      const { dataUrl } = (req.body || {}) as { dataUrl?: string };
      if (!dataUrl || typeof dataUrl !== 'string') {
        res.status(400).json({ ok: false, error: 'Envie uma imagem (JPG, PNG, WEBP) ou vídeo (MP4).' });
        return;
      }

      const parsed = parseMediaDataUrl(dataUrl);
      if (!parsed) {
        res.status(400).json({
          ok: false,
          error: 'Formato não suportado ou arquivo maior que 20 MB. Use JPG, PNG, WEBP ou MP4.',
        });
        return;
      }

      try {
        const companyDir = path.resolve(mediaRootDir, companyId);
        if (!companyDir.startsWith(mediaRootDir + path.sep)) {
          res.status(400).json({ ok: false, error: 'Empresa inválida.' });
          return;
        }
        fs.mkdirSync(companyDir, { recursive: true });

        const fileName = `${crypto.randomUUID()}.${parsed.ext}`;
        const targetPath = path.resolve(companyDir, fileName);
        if (!targetPath.startsWith(companyDir + path.sep)) {
          res.status(400).json({ ok: false, error: 'Caminho de arquivo inválido.' });
          return;
        }

        fs.writeFileSync(targetPath, parsed.buffer);
        const relativeUrl = `/api/marketing/media/${companyId}/${fileName}`;
        const publicUrl = `${metaAccessor.getAppBaseUrl(req)}${relativeUrl}`;

        res.json({
          ok: true,
          mediaUrl: publicUrl,
          relativeUrl,
          mediaType: parsed.kind,
          mimeType: parsed.mimeType,
          sizeBytes: parsed.buffer.length,
        });
      } catch (err) {
        console.error('[Marketing Media] Upload error:', err);
        res.status(500).json({ ok: false, error: 'Erro ao salvar mídia no servidor.' });
      }
    }
  );

  // 2. Public media serving endpoint (Meta Graph API downloads the image/video from here)
  app.get('/api/marketing/media/:companyId/:fileName', (req: Request, res: Response) => {
    const safeCid = sanitizeCompanyId(String(req.params['companyId'] || ''));
    const rawFileName = String(req.params['fileName'] || '');
    if (!/^[a-zA-Z0-9_-]+\.(jpg|png|webp|mp4)$/.test(rawFileName)) {
      res.status(400).send('Invalid file name');
      return;
    }

    const companyDir = path.resolve(mediaRootDir, safeCid);
    const targetPath = path.resolve(companyDir, rawFileName);
    if (
      !companyDir.startsWith(mediaRootDir + path.sep) ||
      !targetPath.startsWith(companyDir + path.sep) ||
      !fs.existsSync(targetPath)
    ) {
      res.status(404).send('Not found');
      return;
    }

    const ext = rawFileName.split('.').pop()?.toLowerCase() || '';
    const contentType = EXT_TO_CONTENT_TYPE[ext] || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    res.sendFile(targetPath);
  });

  // 3. List scheduled/draft/published posts for the active company
  app.get('/api/marketing/posts', async (req: Request, res: Response) => {
    await ensurePgLoaded();
    const companyId = extractCompanyIdFromReq(req);
    const list = [...getCompanyPosts(companyId)].sort((a, b) => {
      const timeA = Date.parse(a.scheduledAt || a.publishedAt || a.createdAt) || 0;
      const timeB = Date.parse(b.scheduledAt || b.publishedAt || b.createdAt) || 0;
      return timeB - timeA;
    });
    res.json({ ok: true, companyId, posts: list });
  });

  // 4. Create or update a post (optionally publish immediately)
  app.post(
    '/api/marketing/posts',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      await ensurePgLoaded();
      const companyId = extractCompanyIdFromReq(req);
      const body = (req.body || {}) as {
        id?: string;
        title?: string;
        caption?: string;
        platforms?: unknown;
        postType?: unknown;
        mediaUrl?: string | null;
        mediaType?: 'image' | 'video' | null;
        status?: 'rascunho' | 'agendado';
        scheduledAt?: string | null;
        campaignTag?: string;
        createdBy?: string;
        publishNow?: boolean;
      };

      const caption = typeof body.caption === 'string' ? body.caption.trim().slice(0, 2200) : '';
      const title =
        typeof body.title === 'string' && body.title.trim()
          ? body.title.trim().slice(0, 140)
          : caption.slice(0, 60) || 'Nova postagem';

      const rawPlatforms = Array.isArray(body.platforms) ? body.platforms : [];
      const platforms = rawPlatforms.filter(
        (p): p is MarketingPlatform => p === 'instagram' || p === 'facebook'
      );
      if (platforms.length === 0) {
        res.status(400).json({
          ok: false,
          error: 'Selecione ao menos uma rede social (Instagram ou Facebook).',
        });
        return;
      }

      const postType: MarketingPostFormat =
        body.postType === 'reel' || body.postType === 'story' ? body.postType : 'feed';

      const mediaUrl =
        typeof body.mediaUrl === 'string' && body.mediaUrl.trim()
          ? body.mediaUrl.trim()
          : null;
      if (mediaUrl && !isSafeExternalOrLocalMediaUrl(mediaUrl)) {
        res.status(400).json({
          ok: false,
          error: 'URL de mídia inválida. Use o upload do CRM ou um link HTTPS público.',
        });
        return;
      }

      const mediaType: 'image' | 'video' | null = mediaUrl
        ? body.mediaType === 'video' || mediaUrl.toLowerCase().endsWith('.mp4')
          ? 'video'
          : 'image'
        : null;

      if (!caption && !mediaUrl) {
        res.status(400).json({
          ok: false,
          error: 'Escreva a legenda ou adicione uma imagem/vídeo para salvar a postagem.',
        });
        return;
      }

      let scheduledAt: string | null = null;
      if (typeof body.scheduledAt === 'string' && body.scheduledAt.trim()) {
        const parsedMs = Date.parse(body.scheduledAt);
        if (!Number.isFinite(parsedMs)) {
          res.status(400).json({ ok: false, error: 'Data/hora de agendamento inválida.' });
          return;
        }
        scheduledAt = new Date(parsedMs).toISOString();
      }

      const list = getCompanyPosts(companyId);
      const nowIso = new Date().toISOString();
      let post: MarketingPost;

      const existingIndex =
        typeof body.id === 'string' && body.id.trim()
          ? list.findIndex((p) => p.id === body.id!.trim())
          : -1;

      if (existingIndex >= 0) {
        const existing = list[existingIndex];
        post = {
          ...existing,
          title,
          caption,
          platforms,
          postType,
          mediaUrl,
          mediaType,
          scheduledAt,
          campaignTag:
            typeof body.campaignTag === 'string'
              ? body.campaignTag.trim().slice(0, 80)
              : existing.campaignTag,
          status: body.publishNow
            ? 'publicando'
            : body.status === 'agendado' && scheduledAt
            ? 'agendado'
            : 'rascunho',
          lastError: null,
          updatedAt: nowIso,
        };
        list[existingIndex] = post;
      } else {
        post = {
          id: `mkt-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          companyId,
          title,
          caption,
          platforms,
          postType,
          mediaUrl,
          mediaType,
          status: body.publishNow
            ? 'publicando'
            : body.status === 'agendado' && scheduledAt
            ? 'agendado'
            : 'rascunho',
          scheduledAt,
          publishedAt: null,
          campaignTag:
            typeof body.campaignTag === 'string'
              ? body.campaignTag.trim().slice(0, 80)
              : undefined,
          lastError: null,
          createdBy:
            typeof body.createdBy === 'string' && body.createdBy.trim()
              ? body.createdBy.trim().slice(0, 80)
              : 'Equipe Marketing',
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        list.unshift(post);
      }

      await persistPosts();

      if (body.publishNow) {
        const pubResult = await publishPostToMeta(companyId, post, req);
        res.status(pubResult.ok ? 200 : 409).json({
          ok: pubResult.ok,
          post: pubResult.post,
          error: pubResult.error,
        });
        return;
      }

      res.json({ ok: true, post });
    }
  );

  // 5. Publish an existing post immediately
  app.post(
    '/api/marketing/posts/:id/publish',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      await ensurePgLoaded();
      const companyId = extractCompanyIdFromReq(req);
      const postId = String(req.params['id'] || '');
      const list = getCompanyPosts(companyId);
      const post = list.find((p) => p.id === postId);
      if (!post) {
        res.status(404).json({ ok: false, error: 'Postagem não encontrada.' });
        return;
      }

      if (inFlightPostIds.has(post.id)) {
        res.status(409).json({ ok: false, error: 'Esta postagem já está sendo publicada.' });
        return;
      }

      inFlightPostIds.add(post.id);
      try {
        const result = await publishPostToMeta(companyId, post, req);
        res.status(result.ok ? 200 : 409).json({
          ok: result.ok,
          post: result.post,
          error: result.error,
        });
      } finally {
        inFlightPostIds.delete(post.id);
      }
    }
  );

  // 6. Delete a post
  app.delete(
    '/api/marketing/posts/:id',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      await ensurePgLoaded();
      const companyId = extractCompanyIdFromReq(req);
      const postId = String(req.params['id'] || '');
      const list = getCompanyPosts(companyId);
      const idx = list.findIndex((p) => p.id === postId);
      if (idx < 0) {
        res.status(404).json({ ok: false, error: 'Postagem não encontrada.' });
        return;
      }
      list.splice(idx, 1);
      await persistPosts();
      res.json({ ok: true });
    }
  );

  // 7. Social Insights & Access Metrics from Meta Graph API
  app.get('/api/marketing/insights', async (req: Request, res: Response) => {
    await metaAccessor.ensureLoaded();
    const companyId = extractCompanyIdFromReq(req);
    const periodParam = String(req.query['period'] || '30d');
    const { days } = resolveDatePreset(periodParam);
    const session = metaAccessor.getSession(companyId);
    const realOAuth = metaAccessor.isRealOAuthSession(session);

    const emptyPayload = (warning: string) => ({
      ok: true,
      companyId,
      period: periodParam,
      connected: Boolean(session),
      realOAuthConnected: false,
      dataSource: 'not_connected' as const,
      account: {
        pageName: session?.pageName || null,
        igUsername: session?.igUsername || null,
        igName: session?.igName || null,
        followersCount: 0,
        mediaCount: 0,
      },
      summary: {
        reach: 0,
        impressions: 0,
        profileViews: 0,
        accountsEngaged: 0,
        websiteClicks: 0,
        pageViews: 0,
        pageEngagedUsers: 0,
        engagementRate: 0,
      },
      timeline: [] as InsightsTimelinePoint[],
      topPosts: [] as TopPostMetric[],
      warning,
    });

    if (!session || !realOAuth) {
      res.json(
        emptyPayload(
          session
            ? 'Sua conta está vinculada apenas em modo simplificado. Conecte via Meta Oficial (OAuth) para sincronizar alcance, visitas ao perfil e métricas reais.'
            : 'Conecte sua conta do Instagram Profissional e Página do Facebook via Meta Oficial (OAuth) para acompanhar métricas reais de acessos e engajamento.'
        )
      );
      return;
    }

    const untilSec = Math.floor(Date.now() / 1000);
    const sinceSec = untilSec - days * 86400;

    let followersCount = 0;
    let mediaCount = 0;
    let reach = 0;
    let impressions = 0;
    let profileViews = 0;
    let accountsEngaged = 0;
    let websiteClicks = 0;
    let pageViews = 0;
    let pageEngagedUsers = 0;

    const timelineMap = new Map<string, InsightsTimelinePoint>();
    const topPosts: TopPostMetric[] = [];
    const warnings: string[] = [];

    const ensureDayPoint = (isoDate: string): InsightsTimelinePoint => {
      const key = isoDate.slice(0, 10);
      let pt = timelineMap.get(key);
      if (!pt) {
        pt = {
          date: key,
          label: formatDayLabel(key),
          reach: 0,
          impressions: 0,
          interactions: 0,
        };
        timelineMap.set(key, pt);
      }
      return pt;
    };

    // Fetch IG Profile summary & recent media
    if (session.igAccountId) {
      try {
        const igProfileResp = await fetch(
          `${GRAPH_BASE}/${encodeURIComponent(session.igAccountId)}?fields=followers_count,media_count,username,name&access_token=${encodeURIComponent(session.pageAccessToken)}`
        );
        if (igProfileResp.ok) {
          const igProf = (await igProfileResp.json()) as {
            followers_count?: number;
            media_count?: number;
          };
          followersCount = Number(igProf.followers_count) || 0;
          mediaCount = Number(igProf.media_count) || 0;
        }
      } catch {
        // Ignore profile error
      }

      // IG daily reach
      try {
        const igReachResp = await fetch(
          `${GRAPH_BASE}/${encodeURIComponent(session.igAccountId)}/insights?metric=reach&period=day&since=${sinceSec}&until=${untilSec}&access_token=${encodeURIComponent(session.pageAccessToken)}`
        );
        const igReachJson = (await igReachResp.json()) as {
          data?: Array<{
            name: string;
            values?: Array<{ value: number; end_time: string }>;
          }>;
          error?: { message?: string };
        };
        if (igReachResp.ok && Array.isArray(igReachJson.data)) {
          for (const metric of igReachJson.data) {
            for (const v of metric.values || []) {
              const val = Number(v.value) || 0;
              reach += val;
              const pt = ensureDayPoint(v.end_time || new Date().toISOString());
              pt.reach += val;
            }
          }
        } else if (igReachJson.error?.message) {
          warnings.push(`Instagram Insights: ${igReachJson.error.message}`);
        }
      } catch {
        // Ignore
      }

      // IG total_value metrics (accounts_engaged, profile_views, website_clicks)
      try {
        const igTotalResp = await fetch(
          `${GRAPH_BASE}/${encodeURIComponent(session.igAccountId)}/insights?metric=accounts_engaged,profile_views,website_clicks,total_interactions&period=day&metric_type=total_value&since=${sinceSec}&until=${untilSec}&access_token=${encodeURIComponent(session.pageAccessToken)}`
        );
        if (igTotalResp.ok) {
          const igTotalJson = (await igTotalResp.json()) as {
            data?: Array<{ name: string; total_value?: { value?: number } }>;
          };
          for (const m of igTotalJson.data || []) {
            const val = Number(m.total_value?.value) || 0;
            if (m.name === 'accounts_engaged') accountsEngaged = val;
            if (m.name === 'profile_views') profileViews = val;
            if (m.name === 'website_clicks') websiteClicks = val;
          }
        }
      } catch {
        // Ignore
      }

      // Recent IG posts
      try {
        const mediaResp = await fetch(
          `${GRAPH_BASE}/${encodeURIComponent(session.igAccountId)}/media?fields=id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count&limit=10&access_token=${encodeURIComponent(session.pageAccessToken)}`
        );
        if (mediaResp.ok) {
          const mediaJson = (await mediaResp.json()) as {
            data?: Array<{
              id: string;
              caption?: string;
              media_url?: string;
              thumbnail_url?: string;
              permalink?: string;
              timestamp?: string;
              like_count?: number;
              comments_count?: number;
            }>;
          };
          for (const item of mediaJson.data || []) {
            topPosts.push({
              id: item.id,
              platform: 'instagram',
              caption: item.caption || 'Publicação no Instagram',
              permalink: item.permalink || null,
              thumbnailUrl: item.thumbnail_url || item.media_url || null,
              timestamp: item.timestamp || new Date().toISOString(),
              likes: Number(item.like_count) || 0,
              comments: Number(item.comments_count) || 0,
            });
          }
        }
      } catch {
        // Ignore
      }
    }

    // Facebook Page daily insights
    if (session.pageId) {
      try {
        const fbInsResp = await fetch(
          `${GRAPH_BASE}/${encodeURIComponent(session.pageId)}/insights?metric=page_impressions,page_post_engagements,page_views_total&period=day&since=${sinceSec}&until=${untilSec}&access_token=${encodeURIComponent(session.pageAccessToken)}`
        );
        const fbInsJson = (await fbInsResp.json()) as {
          data?: Array<{
            name: string;
            values?: Array<{ value: number; end_time: string }>;
          }>;
          error?: { message?: string };
        };
        if (fbInsResp.ok && Array.isArray(fbInsJson.data)) {
          for (const metric of fbInsJson.data) {
            for (const v of metric.values || []) {
              const val = Number(v.value) || 0;
              const pt = ensureDayPoint(v.end_time || new Date().toISOString());
              if (metric.name === 'page_impressions') {
                impressions += val;
                pt.impressions += val;
              } else if (metric.name === 'page_post_engagements') {
                pageEngagedUsers += val;
                pt.interactions += val;
              } else if (metric.name === 'page_views_total') {
                pageViews += val;
              }
            }
          }
        } else if (fbInsJson.error?.message) {
          warnings.push(`Facebook Insights: ${fbInsJson.error.message}`);
        }
      } catch {
        // Ignore
      }
    }

    const totalEngaged = accountsEngaged + pageEngagedUsers;
    const baseReach = Math.max(reach, impressions, 1);
    const engagementRate =
      reach > 0 || impressions > 0
        ? Number(((totalEngaged / baseReach) * 100).toFixed(2))
        : 0;

    const timeline = Array.from(timelineMap.values()).sort((a, b) =>
      a.date.localeCompare(b.date)
    );

    topPosts.sort((a, b) => b.likes + b.comments - (a.likes + a.comments));

    res.json({
      ok: true,
      companyId,
      period: periodParam,
      connected: true,
      realOAuthConnected: true,
      dataSource: 'meta_api' as const,
      account: {
        pageName: session.pageName,
        igUsername: session.igUsername,
        igName: session.igName,
        followersCount,
        mediaCount,
      },
      summary: {
        reach,
        impressions,
        profileViews,
        accountsEngaged,
        websiteClicks,
        pageViews,
        pageEngagedUsers,
        engagementRate,
      },
      timeline,
      topPosts: topPosts.slice(0, 6),
      warning: warnings.length > 0 ? warnings.join(' · ') : null,
    });
  });

  // 8. List Meta Ad Accounts accessible by the company's authorized user token
  app.get('/api/marketing/ad-accounts', async (req: Request, res: Response) => {
    await metaAccessor.ensureLoaded();
    const companyId = extractCompanyIdFromReq(req);
    const session = metaAccessor.getSession(companyId);

    if (!metaAccessor.isRealOAuthSession(session) || !session?.userAccessToken) {
      res.json({
        ok: true,
        connected: false,
        selectedAdAccountId: session?.adAccountId || null,
        accounts: [] as MetaAdAccountItem[],
        warning:
          'Conecte via Meta Oficial (OAuth) com permissões de Anúncios (ads_read e ads_management) para listar suas contas do Gerenciador de Anúncios.',
      });
      return;
    }

    try {
      const resp = await fetch(
        `${GRAPH_BASE}/me/adaccounts?fields=id,name,account_status,currency,amount_spent&limit=25&access_token=${encodeURIComponent(session.userAccessToken)}`
      );
      const json = (await resp.json()) as {
        data?: Array<{
          id: string;
          name?: string;
          account_status?: number;
          currency?: string;
          amount_spent?: string;
        }>;
        error?: { message?: string };
      };
      if (!resp.ok || json.error) {
        res.json({
          ok: true,
          connected: true,
          selectedAdAccountId: session.adAccountId || null,
          accounts: [] as MetaAdAccountItem[],
          warning:
            json.error?.message ||
            'Não foi possível listar contas de anúncio. Verifique se a permissão ads_read foi autorizada.',
        });
        return;
      }

      const accounts: MetaAdAccountItem[] = (json.data || []).map((a) => ({
        id: a.id,
        name: a.name || a.id,
        accountStatus: Number(a.account_status) || 0,
        currency: a.currency || 'BRL',
        amountSpent: (Number(a.amount_spent) || 0) / 100,
      }));

      res.json({
        ok: true,
        connected: true,
        selectedAdAccountId: session.adAccountId || accounts[0]?.id || null,
        accounts,
        warning: null,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Erro ao consultar contas de anúncio na Meta.',
      });
    }
  });

  // 9. Select active Meta Ad Account for the company
  app.post(
    '/api/marketing/ad-accounts/select',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      await metaAccessor.ensureLoaded();
      const companyId = extractCompanyIdFromReq(req);
      const { adAccountId, adAccountName } = (req.body || {}) as {
        adAccountId?: string;
        adAccountName?: string;
      };

      if (!adAccountId || !/^act_[0-9]+$/.test(adAccountId.trim())) {
        res.status(400).json({
          ok: false,
          error: 'ID da conta de anúncios inválido (esperado formato act_123456).',
        });
        return;
      }

      const updated = await metaAccessor.updateAdAccount(
        companyId,
        adAccountId.trim(),
        (adAccountName || adAccountId).trim().slice(0, 120)
      );
      if (!updated) {
        res.status(409).json({
          ok: false,
          error: 'Nenhuma sessão Meta conectada para esta empresa.',
        });
        return;
      }

      res.json({
        ok: true,
        adAccountId: updated.adAccountId,
        adAccountName: updated.adAccountName,
      });
    }
  );

  // 10. Fetch Meta Ads Campaigns & Performance
  app.get('/api/marketing/campaigns', async (req: Request, res: Response) => {
    await metaAccessor.ensureLoaded();
    const companyId = extractCompanyIdFromReq(req);
    const periodParam = String(req.query['period'] || '30d');
    const { preset } = resolveDatePreset(periodParam);
    const session = metaAccessor.getSession(companyId);

    if (!metaAccessor.isRealOAuthSession(session) || !session?.userAccessToken) {
      res.json({
        ok: true,
        connected: false,
        adAccountId: null,
        adAccountName: null,
        campaigns: [] as MetaCampaignItem[],
        totals: { spend: 0, impressions: 0, reach: 0, clicks: 0, leads: 0, ctr: 0, cpl: 0 },
        warning:
          'Conecte via Meta Oficial (OAuth) para gerenciar campanhas do Meta Ads, pausar/ativar anúncios e ajustar orçamentos.',
      });
      return;
    }

    const requestedAcc =
      typeof req.query['adAccountId'] === 'string' &&
      /^act_[0-9]+$/.test(req.query['adAccountId'].trim())
        ? req.query['adAccountId'].trim()
        : session.adAccountId;

    if (!requestedAcc) {
      res.json({
        ok: true,
        connected: true,
        adAccountId: null,
        adAccountName: null,
        campaigns: [] as MetaCampaignItem[],
        totals: { spend: 0, impressions: 0, reach: 0, clicks: 0, leads: 0, ctr: 0, cpl: 0 },
        warning: 'Selecione uma Conta de Anúncios (Meta Ads) para carregar suas campanhas.',
      });
      return;
    }

    try {
      const fields = [
        'id',
        'name',
        'status',
        'effective_status',
        'objective',
        'daily_budget',
        'lifetime_budget',
        'created_time',
        `insights.date_preset(${preset}){spend,impressions,reach,clicks,ctr,cpc,actions}`,
      ].join(',');

      const url = `${GRAPH_BASE}/${encodeURIComponent(requestedAcc)}/campaigns?fields=${encodeURIComponent(fields)}&limit=50&access_token=${encodeURIComponent(session.userAccessToken)}`;
      const resp = await fetch(url);
      const json = (await resp.json()) as {
        data?: Array<{
          id: string;
          name: string;
          status: string;
          effective_status?: string;
          objective?: string;
          daily_budget?: string;
          lifetime_budget?: string;
          created_time?: string;
          insights?: {
            data?: Array<{
              spend?: string;
              impressions?: string;
              reach?: string;
              clicks?: string;
              ctr?: string;
              cpc?: string;
              actions?: Array<{ action_type?: string; value?: string }>;
            }>;
          };
        }>;
        error?: { message?: string };
      };

      if (!resp.ok || json.error) {
        res.json({
          ok: true,
          connected: true,
          adAccountId: requestedAcc,
          adAccountName: session.adAccountName || requestedAcc,
          campaigns: [] as MetaCampaignItem[],
          totals: { spend: 0, impressions: 0, reach: 0, clicks: 0, leads: 0, ctr: 0, cpl: 0 },
          warning:
            json.error?.message ||
            'Erro ao consultar campanhas no Meta Marketing API.',
        });
        return;
      }

      const LEAD_ACTION_TYPES = new Set([
        'lead',
        'onsite_conversion.lead_grouped',
        'onsite_conversion.messaging_conversation_started_7d',
        'onsite_conversion.total_messaging_connection',
      ]);

      const campaigns: MetaCampaignItem[] = (json.data || []).map((c) => {
        const ins = c.insights?.data?.[0];
        const spend = Number(ins?.spend) || 0;
        const impressions = Number(ins?.impressions) || 0;
        const reach = Number(ins?.reach) || 0;
        const clicks = Number(ins?.clicks) || 0;
        const ctr = Number(ins?.ctr) || (impressions > 0 ? (clicks / impressions) * 100 : 0);
        const cpc = Number(ins?.cpc) || (clicks > 0 ? spend / clicks : 0);
        const leads = (ins?.actions || []).reduce((acc, a) => {
          if (a.action_type && LEAD_ACTION_TYPES.has(a.action_type)) {
            return acc + (Number(a.value) || 0);
          }
          return acc;
        }, 0);
        const cpl = leads > 0 ? spend / leads : 0;

        return {
          id: c.id,
          name: c.name,
          status: c.status,
          effectiveStatus: c.effective_status || c.status,
          objective: c.objective || 'OUTCOME_LEADS',
          dailyBudgetBrl: c.daily_budget ? Number(c.daily_budget) / 100 : null,
          lifetimeBudgetBrl: c.lifetime_budget ? Number(c.lifetime_budget) / 100 : null,
          spend,
          impressions,
          reach,
          clicks,
          ctr: Number(ctr.toFixed(2)),
          cpc: Number(cpc.toFixed(2)),
          leads,
          cpl: Number(cpl.toFixed(2)),
          createdTime: c.created_time || null,
        };
      });

      const totals = campaigns.reduce(
        (acc, c) => {
          acc.spend += c.spend;
          acc.impressions += c.impressions;
          acc.reach += c.reach;
          acc.clicks += c.clicks;
          acc.leads += c.leads;
          return acc;
        },
        { spend: 0, impressions: 0, reach: 0, clicks: 0, leads: 0, ctr: 0, cpl: 0 }
      );
      totals.ctr =
        totals.impressions > 0
          ? Number(((totals.clicks / totals.impressions) * 100).toFixed(2))
          : 0;
      totals.cpl =
        totals.leads > 0 ? Number((totals.spend / totals.leads).toFixed(2)) : 0;

      res.json({
        ok: true,
        connected: true,
        adAccountId: requestedAcc,
        adAccountName: session.adAccountName || requestedAcc,
        campaigns,
        totals,
        warning: null,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Erro ao carregar campanhas Meta Ads.',
      });
    }
  });

  // 11. Toggle Meta Ads Campaign Status (ACTIVE <-> PAUSED)
  app.post(
    '/api/marketing/campaigns/:campaignId/status',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      await metaAccessor.ensureLoaded();
      const companyId = extractCompanyIdFromReq(req);
      const campaignId = String(req.params['campaignId'] || '').trim();
      const { status } = (req.body || {}) as { status?: string };

      if (!/^[0-9]{4,32}$/.test(campaignId)) {
        res.status(400).json({ ok: false, error: 'ID de campanha inválido.' });
        return;
      }
      if (status !== 'ACTIVE' && status !== 'PAUSED') {
        res.status(400).json({ ok: false, error: 'Status deve ser ACTIVE ou PAUSED.' });
        return;
      }

      const session: StoredMetaSession | null = metaAccessor.getSession(companyId);
      if (!metaAccessor.isRealOAuthSession(session) || !session?.userAccessToken) {
        res.status(409).json({
          ok: false,
          error: 'Conecte via Meta Oficial (OAuth) com permissão ads_management para alterar campanhas.',
        });
        return;
      }

      try {
        const params = new URLSearchParams();
        params.set('status', status);
        params.set('access_token', session.userAccessToken);

        const resp = await fetch(`${GRAPH_BASE}/${encodeURIComponent(campaignId)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
        });
        const json = (await resp.json()) as {
          success?: boolean;
          error?: { message?: string };
        };

        if (!resp.ok || json.error) {
          res.status(400).json({
            ok: false,
            error:
              json.error?.message ||
              'A Meta recusou a alteração de status da campanha.',
          });
          return;
        }

        res.json({ ok: true, campaignId, status });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error:
            err instanceof Error ? err.message : 'Erro ao atualizar status da campanha.',
        });
      }
    }
  );

  // 12. Update Meta Ads Campaign Daily Budget
  app.post(
    '/api/marketing/campaigns/:campaignId/budget',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      await metaAccessor.ensureLoaded();
      const companyId = extractCompanyIdFromReq(req);
      const campaignId = String(req.params['campaignId'] || '').trim();
      const { dailyBudgetBrl } = (req.body || {}) as { dailyBudgetBrl?: number };

      if (!/^[0-9]{4,32}$/.test(campaignId)) {
        res.status(400).json({ ok: false, error: 'ID de campanha inválido.' });
        return;
      }
      const parsedBudget = Number(dailyBudgetBrl);
      if (!Number.isFinite(parsedBudget) || parsedBudget < 5 || parsedBudget > 100000) {
        res.status(400).json({
          ok: false,
          error: 'Informe um orçamento diário válido entre R$ 5,00 e R$ 100.000,00.',
        });
        return;
      }

      const session = metaAccessor.getSession(companyId);
      if (!metaAccessor.isRealOAuthSession(session) || !session?.userAccessToken) {
        res.status(409).json({
          ok: false,
          error: 'Conecte via Meta Oficial (OAuth) com permissão ads_management para editar orçamentos.',
        });
        return;
      }

      try {
        const cents = Math.round(parsedBudget * 100);
        const params = new URLSearchParams();
        params.set('daily_budget', String(cents));
        params.set('access_token', session.userAccessToken);

        const resp = await fetch(`${GRAPH_BASE}/${encodeURIComponent(campaignId)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
        });
        const json = (await resp.json()) as {
          success?: boolean;
          error?: { message?: string };
        };

        if (!resp.ok || json.error) {
          res.status(400).json({
            ok: false,
            error:
              json.error?.message ||
              'Não foi possível atualizar o orçamento (verifique se o orçamento está definido no nível da campanha, e não no conjunto de anúncios).',
          });
          return;
        }

        res.json({ ok: true, campaignId, dailyBudgetBrl: parsedBudget });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error:
            err instanceof Error ? err.message : 'Erro ao atualizar orçamento diário.',
        });
      }
    }
  );

  // 13. AI Caption & Copy Generator (tailored to company segment, e.g., Madeireira)
  app.post(
    '/api/marketing/generate-caption',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const ipKey = req.ip || 'unknown';
      if (!allowAiCaption(ipKey)) {
        res.status(429).json({
          ok: false,
          error: 'Muitas gerações em sequência. Aguarde um minuto e tente novamente.',
        });
        return;
      }

      const { companyName, niche, topic, tone, postType, whatsappCta } = (req.body || {}) as {
        companyName?: string;
        niche?: string;
        topic?: string;
        tone?: string;
        postType?: MarketingPostFormat;
        whatsappCta?: string;
      };

      const cleanTopic = (topic || '').trim().slice(0, 500);
      if (!cleanTopic) {
        res.status(400).json({
          ok: false,
          error: 'Descreva brevemente o tema ou oferta da postagem para gerar a legenda.',
        });
        return;
      }

      const cleanCompany = (companyName || 'Sua Empresa').trim().slice(0, 100);
      const cleanNiche = (niche || 'outro').trim().slice(0, 60);
      const cleanTone = (tone || 'comercial').trim().slice(0, 40);
      const cleanPostType: MarketingPostFormat =
        postType === 'reel' || postType === 'story' ? postType : 'feed';

      const apiKey = (process.env['GEMINI_API_KEY'] || '').trim();
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        res.json({
          ok: true,
          source: 'template',
          caption: buildFallbackCaption({
            companyName: cleanCompany,
            niche: cleanNiche,
            topic: cleanTopic,
            tone: cleanTone,
            postType: cleanPostType,
            whatsappCta,
          }),
        });
        return;
      }

      try {
        const ai = new GoogleGenAI({ apiKey });
        const prompt = [
          `Você é um especialista em social media e vendas locais no Brasil.`,
          `Crie uma legenda pronta para publicar no Instagram e Facebook para a empresa "${cleanCompany}" (segmento: ${cleanNiche}).`,
          `Formato: ${cleanPostType === 'reel' ? 'Reels (dinâmico, gancho forte na 1ª linha)' : cleanPostType === 'story' ? 'Stories (curto e direto)' : 'Post de Feed (envolvente e persuasivo)'}.`,
          `Tom de voz: ${cleanTone}.`,
          `Tema / Oferta: ${cleanTopic}.`,
          whatsappCta ? `Chamada para ação desejada: ${whatsappCta}.` : `Inclua uma chamada para ação clara convidando a chamar no WhatsApp ou Direct.`,
          `Regras: Escreva em Português do Brasil natural, use quebras de linha curtas para facilitar a leitura no celular, inclua 5 a 7 hashtags relevantes no final, e retorne APENAS o texto final da legenda (sem aspas e sem comentários extras).`,
        ].join('\n');

        const response = await ai.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: prompt,
        });

        const caption = (response.text || '').trim();
        if (!caption) {
          throw new Error('Resposta vazia da IA');
        }

        res.json({ ok: true, source: 'ai', caption: caption.slice(0, 2200) });
      } catch {
        res.json({
          ok: true,
          source: 'template',
          caption: buildFallbackCaption({
            companyName: cleanCompany,
            niche: cleanNiche,
            topic: cleanTopic,
            tone: cleanTone,
            postType: cleanPostType,
            whatsappCta,
          }),
        });
      }
    }
  );
}

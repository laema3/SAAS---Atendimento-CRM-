import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  isPostgresReady,
  pgGetRecord,
  pgSetRecord,
} from './postgresStore.ts';
import { sanitizeCompanyId } from './saasMultiTenant.ts';

export type WaProviderType = 'baileys' | 'meta_cloud';

export interface MetaCloudStoredConfig {
  provider: WaProviderType;
  phoneNumberId: string;
  wabaId: string;
  accessTokenEnc: string;
  appSecretEnc: string;
  verifyToken: string;
  apiVersion: string;
  displayPhoneNumber: string;
  verifiedName: string;
  qualityRating?: string;
  verified: boolean;
  lastVerifiedAt: number | null;
  lastWebhookAt: number | null;
  lastError: string | null;
  messagesToday: number;
  dayKey: string;
  updatedAt: number;
}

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

export interface ParsedMetaWebhookMessage {
  id: string;
  phoneNumberId: string;
  fromPhone: string;
  pushName: string;
  text: string;
  type: 'text' | 'image' | 'video' | 'audio' | 'pdf';
  mediaId?: string;
  mimeType?: string;
  fileName?: string;
  timestampMs: number;
}

const DEFAULT_GRAPH_VERSION = 'v21.0';
const MAX_META_MEDIA_BYTES = 18 * 1024 * 1024; // 18MB guard

const ALLOWED_MEDIA_HOST_SUFFIXES = [
  '.fbsbx.com',
  '.whatsapp.net',
  '.fbcdn.net',
  '.facebook.com',
];

function getTodayBrDayKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isValidMetaNumericId(raw: string): boolean {
  return /^\d{6,30}$/.test(raw.trim());
}

export function sanitizeGraphVersion(raw?: unknown): string {
  if (typeof raw === 'string' && /^v(?:1[89]|2[0-9])\.\d$/.test(raw.trim())) {
    return raw.trim();
  }
  return DEFAULT_GRAPH_VERSION;
}

export function isAllowedMetaMediaUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_MEDIA_HOST_SUFFIXES.some(
      (suffix) => host === suffix.slice(1) || host.endsWith(suffix)
    );
  } catch {
    return false;
  }
}

export function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

let cachedEncryptionKey: Buffer | null = null;

function getEncryptionKey(dataDir: string): Buffer {
  if (cachedEncryptionKey) return cachedEncryptionKey;
  const envSeed =
    (process.env.META_CREDENTIALS_ENCRYPTION_KEY || '').trim() ||
    (process.env.DATABASE_URL || '').trim() ||
    (process.env.META_APP_SECRET || '').trim();

  if (envSeed) {
    cachedEncryptionKey = crypto.createHash('sha256').update(envSeed).digest();
    return cachedEncryptionKey;
  }

  // Fallback for local/ephemeral environments without env vars: persist a generated random 32-byte key on disk
  const keyFile = path.join(dataDir, '.meta_cloud_key');
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    if (fs.existsSync(keyFile)) {
      const hex = fs.readFileSync(keyFile, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        cachedEncryptionKey = Buffer.from(hex, 'hex');
        return cachedEncryptionKey;
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(keyFile, generated.toString('hex'), {
      encoding: 'utf8',
      mode: 0o600,
    });
    cachedEncryptionKey = generated;
    return cachedEncryptionKey;
  } catch {
    cachedEncryptionKey = crypto.randomBytes(32);
    return cachedEncryptionKey;
  }
}

export function encryptMetaSecret(plainText: string, dataDir: string): string {
  const trimmed = plainText.trim();
  if (!trimmed) return '';
  const key = getEncryptionKey(dataDir);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptMetaSecret(cipherText: string, dataDir: string): string {
  if (!cipherText || !cipherText.startsWith('v1:')) return '';
  const parts = cipherText.split(':');
  if (parts.length !== 4) return '';
  try {
    const key = getEncryptionKey(dataDir);
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const data = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

export function maskSecretToken(token: string): string {
  const trimmed = token.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••••••${trimmed.slice(-4)}`;
}

export function createDefaultMetaCloudConfig(companyId: string): MetaCloudStoredConfig {
  const safeId = sanitizeCompanyId(companyId);
  const randomSuffix = crypto.randomBytes(10).toString('hex');
  return {
    provider: 'baileys',
    phoneNumberId: '',
    wabaId: '',
    accessTokenEnc: '',
    appSecretEnc: '',
    verifyToken: `laema_${safeId}_${randomSuffix}`,
    apiVersion: DEFAULT_GRAPH_VERSION,
    displayPhoneNumber: '',
    verifiedName: '',
    verified: false,
    lastVerifiedAt: null,
    lastWebhookAt: null,
    lastError: null,
    messagesToday: 0,
    dayKey: getTodayBrDayKey(),
    updatedAt: Date.now(),
  };
}

function getMetaCloudStorageKeys(companyId: string, dataDir: string): {
  pgKey: string;
  diskFile: string;
} {
  const safeId = sanitizeCompanyId(companyId);
  return {
    pgKey: `wa_meta_cloud:${safeId}`,
    diskFile: path.join(dataDir, `meta_cloud_${safeId}.json`),
  };
}

export async function loadMetaCloudConfig(
  companyId: string,
  dataDir: string
): Promise<MetaCloudStoredConfig> {
  const safeId = sanitizeCompanyId(companyId);
  const { pgKey, diskFile } = getMetaCloudStorageKeys(safeId, dataDir);
  const defaults = createDefaultMetaCloudConfig(safeId);

  let raw: Partial<MetaCloudStoredConfig> | null = null;
  if (isPostgresReady()) {
    try {
      const pgRec = await pgGetRecord<Partial<MetaCloudStoredConfig>>(pgKey);
      if (pgRec?.payload && typeof pgRec.payload === 'object') {
        raw = pgRec.payload;
      }
    } catch (err) {
      console.error(`[MetaCloud:${safeId}] Failed reading PostgreSQL config:`, err);
    }
  }

  if (!raw) {
    try {
      if (fs.existsSync(diskFile)) {
        const parsed = JSON.parse(fs.readFileSync(diskFile, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          raw = parsed as Partial<MetaCloudStoredConfig>;
        }
      }
    } catch (err) {
      console.error(`[MetaCloud:${safeId}] Failed reading disk config:`, err);
    }
  }

  if (!raw) {
    return defaults;
  }

  const today = getTodayBrDayKey();
  const sameDay = raw.dayKey === today;

  return {
    provider: raw.provider === 'meta_cloud' ? 'meta_cloud' : 'baileys',
    phoneNumberId: typeof raw.phoneNumberId === 'string' ? raw.phoneNumberId.trim() : '',
    wabaId: typeof raw.wabaId === 'string' ? raw.wabaId.trim() : '',
    accessTokenEnc: typeof raw.accessTokenEnc === 'string' ? raw.accessTokenEnc : '',
    appSecretEnc: typeof raw.appSecretEnc === 'string' ? raw.appSecretEnc : '',
    verifyToken:
      typeof raw.verifyToken === 'string' && raw.verifyToken.trim().length >= 8
        ? raw.verifyToken.trim()
        : defaults.verifyToken,
    apiVersion: sanitizeGraphVersion(raw.apiVersion),
    displayPhoneNumber:
      typeof raw.displayPhoneNumber === 'string' ? raw.displayPhoneNumber.trim() : '',
    verifiedName: typeof raw.verifiedName === 'string' ? raw.verifiedName.trim() : '',
    qualityRating:
      typeof raw.qualityRating === 'string' ? raw.qualityRating.trim() : undefined,
    verified: Boolean(raw.verified),
    lastVerifiedAt:
      typeof raw.lastVerifiedAt === 'number' && Number.isFinite(raw.lastVerifiedAt)
        ? raw.lastVerifiedAt
        : null,
    lastWebhookAt:
      typeof raw.lastWebhookAt === 'number' && Number.isFinite(raw.lastWebhookAt)
        ? raw.lastWebhookAt
        : null,
    lastError: typeof raw.lastError === 'string' ? raw.lastError : null,
    messagesToday: sameDay && typeof raw.messagesToday === 'number' ? raw.messagesToday : 0,
    dayKey: today,
    updatedAt:
      typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
        ? raw.updatedAt
        : Date.now(),
  };
}

export async function saveMetaCloudConfig(
  companyId: string,
  config: MetaCloudStoredConfig,
  dataDir: string
): Promise<void> {
  const safeId = sanitizeCompanyId(companyId);
  const { pgKey, diskFile } = getMetaCloudStorageKeys(safeId, dataDir);
  config.updatedAt = Date.now();

  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(diskFile, JSON.stringify(config), {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch (err) {
    console.error(`[MetaCloud:${safeId}] Failed saving disk config:`, err);
  }

  if (isPostgresReady()) {
    try {
      await pgSetRecord(pgKey, config);
    } catch (err) {
      console.error(`[MetaCloud:${safeId}] Failed saving PostgreSQL config:`, err);
    }
  }
}

export function resolveEffectiveMetaSecrets(
  config: MetaCloudStoredConfig,
  dataDir: string
): {
  phoneNumberId: string;
  wabaId: string;
  accessToken: string;
  appSecret: string;
  verifyToken: string;
  apiVersion: string;
} {
  const decryptedToken = decryptMetaSecret(config.accessTokenEnc, dataDir);
  const decryptedAppSecret = decryptMetaSecret(config.appSecretEnc, dataDir);

  const envToken = (process.env.META_WA_ACCESS_TOKEN || '').trim();
  const envPhoneId = (process.env.META_WA_PHONE_NUMBER_ID || '').trim();
  const envWabaId = (process.env.META_WA_WABA_ID || '').trim();
  const envAppSecret =
    (process.env.META_WA_APP_SECRET || '').trim() ||
    (process.env.META_APP_SECRET || '').trim();
  const envVerifyToken =
    (process.env.META_WA_VERIFY_TOKEN || '').trim() ||
    (process.env.META_WEBHOOK_VERIFY_TOKEN || '').trim();

  // Only fall back to global env credentials if tenant did not configure its own phoneNumberId/token
  const useTenantOwn = Boolean(config.phoneNumberId || decryptedToken);
  return {
    phoneNumberId: useTenantOwn ? config.phoneNumberId : envPhoneId,
    wabaId: useTenantOwn ? config.wabaId : envWabaId,
    accessToken: useTenantOwn ? decryptedToken : envToken,
    appSecret: useTenantOwn ? decryptedAppSecret : decryptedAppSecret || envAppSecret,
    verifyToken: config.verifyToken || envVerifyToken,
    apiVersion: sanitizeGraphVersion(config.apiVersion),
  };
}

export function getPublicAppBaseUrl(reqHost?: string, reqProto?: string): string {
  const fromEnv = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (fromEnv && /^https?:\/\//i.test(fromEnv)) return fromEnv;
  if (reqHost) {
    const safeProto = reqProto === 'http' ? 'http' : 'https';
    return `${safeProto}://${reqHost}`.replace(/\/+$/, '');
  }
  return `http://localhost:${Number(process.env.PORT) || 3000}`;
}

export function buildMetaCloudPublicStatus(
  companyId: string,
  config: MetaCloudStoredConfig,
  dataDir: string,
  reqHost?: string,
  reqProto?: string
): MetaCloudPublicStatus {
  const safeId = sanitizeCompanyId(companyId);
  const today = getTodayBrDayKey();
  if (config.dayKey !== today) {
    config.dayKey = today;
    config.messagesToday = 0;
  }

  const effective = resolveEffectiveMetaSecrets(config, dataDir);
  const baseUrl = getPublicAppBaseUrl(reqHost, reqProto);
  const hasAccessToken = Boolean(effective.accessToken);
  const configured = Boolean(
    effective.phoneNumberId &&
      isValidMetaNumericId(effective.phoneNumberId) &&
      hasAccessToken
  );

  return {
    configured,
    verified: Boolean(configured && config.verified),
    phoneNumberId: effective.phoneNumberId,
    wabaId: effective.wabaId,
    displayPhoneNumber: config.displayPhoneNumber || '',
    verifiedName: config.verifiedName || '',
    qualityRating: config.qualityRating || null,
    apiVersion: effective.apiVersion,
    verifyToken: effective.verifyToken,
    hasAccessToken,
    accessTokenMasked: hasAccessToken ? maskSecretToken(effective.accessToken) : '',
    hasAppSecret: Boolean(effective.appSecret),
    webhookUrl: `${baseUrl}/api/whatsapp/meta-cloud/webhook/${encodeURIComponent(safeId)}`,
    globalWebhookUrl: `${baseUrl}/api/whatsapp/meta-cloud/webhook`,
    lastVerifiedAt: config.lastVerifiedAt,
    lastWebhookAt: config.lastWebhookAt,
    lastError: config.lastError,
    messagesToday: config.messagesToday,
  };
}

export function normalizePhoneForMeta(rawPhone: string, rawJid?: string): string {
  let digits = (rawPhone || '').replace(/\D/g, '');
  if (!digits && rawJid) {
    const userPart = rawJid.split('@')[0]?.split(':')[0] || '';
    digits = userPart.replace(/\D/g, '');
  }
  if (!digits) return '';
  if ((digits.length === 10 || digits.length === 11) && !digits.startsWith('55')) {
    digits = `55${digits}`;
  }
  return digits;
}

export function formatDisplayBrPhoneFromDigits(digitsRaw: string): string {
  const digits = digitsRaw.replace(/\D/g, '');
  if (digits.startsWith('55') && digits.length === 13) {
    return `+55 ${digits.slice(2, 4)} ${digits.slice(4, 9)}-${digits.slice(9)}`;
  }
  if (digits.startsWith('55') && digits.length === 12) {
    return `+55 ${digits.slice(2, 4)} ${digits.slice(4, 8)}-${digits.slice(8)}`;
  }
  return digits ? `+${digits}` : '';
}

export async function verifyMetaCloudCredentials(
  config: MetaCloudStoredConfig,
  dataDir: string
): Promise<{
  ok: boolean;
  displayPhoneNumber?: string;
  verifiedName?: string;
  qualityRating?: string;
  error?: string;
}> {
  const effective = resolveEffectiveMetaSecrets(config, dataDir);
  if (!isValidMetaNumericId(effective.phoneNumberId)) {
    return {
      ok: false,
      error: 'Phone Number ID inválido. Informe apenas os números do ID na Meta.',
    };
  }
  if (!effective.accessToken || effective.accessToken.length < 20) {
    return {
      ok: false,
      error: 'Token de Acesso Permanente da Meta não configurado.',
    };
  }

  const url = `https://graph.facebook.com/${effective.apiVersion}/${effective.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${effective.accessToken}`,
      },
    });
    const data = (await res.json().catch(() => ({}))) as {
      display_phone_number?: string;
      verified_name?: string;
      quality_rating?: string;
      error?: { message?: string; code?: number };
    };
    if (!res.ok) {
      const metaMsg = data?.error?.message || `HTTP ${res.status}`;
      return {
        ok: false,
        error: `Meta API rejeitou as credenciais: ${metaMsg}`,
      };
    }

    return {
      ok: true,
      displayPhoneNumber: data.display_phone_number || config.displayPhoneNumber || '',
      verifiedName: data.verified_name || config.verifiedName || 'WhatsApp Business',
      qualityRating: data.quality_rating || undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Falha de rede ao consultar Graph API: ${err.message}`
          : 'Falha ao validar credenciais na Meta.',
    };
  }
}

export async function sendMetaCloudMessage(
  config: MetaCloudStoredConfig,
  dataDir: string,
  params: {
    phone: string;
    jid?: string;
    text?: string;
    mediaUrl?: string;
    mediaType?: string;
    fileName?: string;
    templateName?: string;
    templateLang?: string;
    replyToMessageId?: string;
  }
): Promise<{
  ok: boolean;
  messageId?: string;
  phone?: string;
  jid?: string;
  error?: string;
}> {
  const effective = resolveEffectiveMetaSecrets(config, dataDir);
  if (!isValidMetaNumericId(effective.phoneNumberId) || !effective.accessToken) {
    return {
      ok: false,
      error:
        'API Oficial da Meta não está configurada. Informe o Phone Number ID e o Token Permanente em Conexão WhatsApp.',
    };
  }

  const targetDigits = normalizePhoneForMeta(params.phone, params.jid);
  if (targetDigits.length < 10 || targetDigits.length > 15) {
    return {
      ok: false,
      error: 'Número de telefone inválido. Informe DDD + número.',
    };
  }

  const baseGraphUrl = `https://graph.facebook.com/${effective.apiVersion}/${effective.phoneNumberId}`;
  const formattedPhone = formatDisplayBrPhoneFromDigits(targetDigits);
  const targetJid = `${targetDigits}@s.whatsapp.net`;

  let payload: Record<string, unknown>;

  if (params.templateName && params.templateName.trim()) {
    const cleanTemplate = params.templateName.trim().replace(/[^a-zA-Z0-9_-]/g, '');
    const cleanLang = (params.templateLang || 'pt_BR').trim().replace(/[^a-zA-Z_-]/g, '') || 'pt_BR';
    payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: targetDigits,
      type: 'template',
      template: {
        name: cleanTemplate,
        language: { code: cleanLang },
      },
    };
  } else if (params.mediaUrl && params.mediaUrl.startsWith('data:')) {
    const commaIdx = params.mediaUrl.indexOf(',');
    const headerPart = commaIdx >= 0 ? params.mediaUrl.slice(0, commaIdx) : '';
    const base64Part = commaIdx >= 0 ? params.mediaUrl.slice(commaIdx + 1) : '';
    const mimeMatch = headerPart.match(/^data:([^;,]+)/i);
    const mime = (mimeMatch ? mimeMatch[1].trim() : 'application/octet-stream').toLowerCase();
    const buffer = Buffer.from(base64Part, 'base64');

    if (buffer.byteLength > MAX_META_MEDIA_BYTES) {
      return {
        ok: false,
        error: 'Arquivo excede o limite máximo suportado (18 MB).',
      };
    }

    // Upload media binary to Meta first to obtain a media_id
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mime);
    const uploadName =
      params.fileName ||
      (mime.startsWith('image/')
        ? 'imagem.jpg'
        : mime.startsWith('video/')
        ? 'video.mp4'
        : mime.startsWith('audio/')
        ? 'audio.ogg'
        : 'documento.pdf');
    form.append('file', new Blob([buffer], { type: mime }), uploadName);

    const uploadRes = await fetch(`${baseGraphUrl}/media`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${effective.accessToken}`,
      },
      body: form,
    });
    const uploadJson = (await uploadRes.json().catch(() => ({}))) as {
      id?: string;
      error?: { message?: string };
    };
    if (!uploadRes.ok || !uploadJson.id) {
      return {
        ok: false,
        error:
          uploadJson?.error?.message ||
          `Falha ao enviar mídia para a Meta (HTTP ${uploadRes.status}).`,
      };
    }

    const mediaId = uploadJson.id;
    if (params.mediaType === 'image' || mime.startsWith('image/')) {
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: targetDigits,
        type: 'image',
        image: {
          id: mediaId,
          ...(params.text ? { caption: params.text.slice(0, 1024) } : {}),
        },
      };
    } else if (params.mediaType === 'video' || mime.startsWith('video/')) {
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: targetDigits,
        type: 'video',
        video: {
          id: mediaId,
          ...(params.text ? { caption: params.text.slice(0, 1024) } : {}),
        },
      };
    } else if (params.mediaType === 'audio' || mime.startsWith('audio/')) {
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: targetDigits,
        type: 'audio',
        audio: { id: mediaId },
      };
    } else {
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: targetDigits,
        type: 'document',
        document: {
          id: mediaId,
          filename: uploadName,
          ...(params.text ? { caption: params.text.slice(0, 1024) } : {}),
        },
      };
    }
  } else {
    const cleanText = (params.text || '').trim();
    if (!cleanText || cleanText.length > 4096) {
      return {
        ok: false,
        error: 'A mensagem deve ter entre 1 e 4096 caracteres.',
      };
    }
    payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: targetDigits,
      type: 'text',
      text: {
        preview_url: false,
        body: cleanText,
      },
    };
  }

  if (params.replyToMessageId && params.replyToMessageId.trim()) {
    payload.context = { message_id: params.replyToMessageId.trim() };
  }

  try {
    const res = await fetch(`${baseGraphUrl}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${effective.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string; error_user_msg?: string; code?: number };
    };
    if (!res.ok) {
      const errMsg =
        data?.error?.error_user_msg ||
        data?.error?.message ||
        `Meta Cloud API retornou erro HTTP ${res.status}.`;
      return { ok: false, error: errMsg };
    }

    return {
      ok: true,
      messageId: data.messages?.[0]?.id || `wamid-${Date.now()}`,
      phone: formattedPhone,
      jid: targetJid,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Erro de conexão com a API Oficial da Meta.',
    };
  }
}

export async function downloadMetaCloudMedia(
  config: MetaCloudStoredConfig,
  dataDir: string,
  mediaId: string
): Promise<{ dataUrl: string; mimeType: string } | null> {
  if (!/^[a-zA-Z0-9._-]{4,128}$/.test(mediaId)) return null;
  const effective = resolveEffectiveMetaSecrets(config, dataDir);
  if (!effective.accessToken) return null;

  try {
    const infoRes = await fetch(
      `https://graph.facebook.com/${effective.apiVersion}/${encodeURIComponent(mediaId)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${effective.accessToken}`,
        },
      }
    );
    if (!infoRes.ok) return null;
    const info = (await infoRes.json().catch(() => ({}))) as {
      url?: string;
      mime_type?: string;
    };
    if (!info.url || !isAllowedMetaMediaUrl(info.url)) {
      return null;
    }

    const binRes = await fetch(info.url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${effective.accessToken}`,
      },
    });
    if (!binRes.ok) return null;

    const contentLength = Number(binRes.headers.get('content-length') || 0);
    if (contentLength > MAX_META_MEDIA_BYTES) return null;

    const arrBuf = await binRes.arrayBuffer();
    if (arrBuf.byteLength === 0 || arrBuf.byteLength > MAX_META_MEDIA_BYTES) {
      return null;
    }

    const mimeType =
      (info.mime_type || binRes.headers.get('content-type') || 'application/octet-stream')
        .split(';')[0]
        .trim();
    const base64 = Buffer.from(arrBuf).toString('base64');
    return {
      dataUrl: `data:${mimeType};base64,${base64}`,
      mimeType,
    };
  } catch (err) {
    console.error('[MetaCloud] Error downloading incoming media:', err);
    return null;
  }
}

export function verifyMetaWebhookSignature(
  rawBody: Buffer | undefined,
  signatureHeader: string | undefined,
  appSecret: string
): boolean {
  if (!appSecret) return true; // Only enforced when App Secret is configured
  if (!rawBody || !signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  const providedHex = signatureHeader.slice('sha256='.length).trim();
  const expectedHex = crypto
    .createHmac('sha256', appSecret)
    .update(rawBody)
    .digest('hex');
  return safeEqualString(providedHex.toLowerCase(), expectedHex.toLowerCase());
}

export function parseIncomingMetaWebhookPayload(
  body: unknown
): ParsedMetaWebhookMessage[] {
  const results: ParsedMetaWebhookMessage[] = [];
  if (!body || typeof body !== 'object') return results;
  const payload = body as { entry?: unknown[] };
  if (!Array.isArray(payload.entry)) return results;

  for (const entry of payload.entry) {
    const changes = (entry as { changes?: unknown[] })?.changes;
    if (!Array.isArray(changes)) continue;

    for (const change of changes) {
      const value = (change as { value?: any })?.value;
      if (!value || !Array.isArray(value.messages)) continue;

      const phoneNumberId =
        typeof value.metadata?.phone_number_id === 'string'
          ? value.metadata.phone_number_id.trim()
          : '';

      const profileByWaId = new Map<string, string>();
      if (Array.isArray(value.contacts)) {
        for (const ct of value.contacts) {
          const waId = typeof ct?.wa_id === 'string' ? ct.wa_id.replace(/\D/g, '') : '';
          const name = typeof ct?.profile?.name === 'string' ? ct.profile.name.trim() : '';
          if (waId && name) {
            profileByWaId.set(waId, name);
          }
        }
      }

      for (const msg of value.messages) {
        if (!msg || typeof msg !== 'object') continue;
        const msgId = typeof msg.id === 'string' && msg.id.trim() ? msg.id.trim() : `meta-${Date.now()}`;
        const fromDigits = typeof msg.from === 'string' ? msg.from.replace(/\D/g, '') : '';
        if (!fromDigits) continue;

        const pushName = profileByWaId.get(fromDigits) || formatDisplayBrPhoneFromDigits(fromDigits);
        const tsSeconds = Number(msg.timestamp);
        const timestampMs =
          Number.isFinite(tsSeconds) && tsSeconds > 1_000_000_000
            ? tsSeconds * 1000
            : Date.now();

        const rawType = typeof msg.type === 'string' ? msg.type : 'text';
        let type: ParsedMetaWebhookMessage['type'] = 'text';
        let text = '';
        let mediaId: string | undefined;
        let mimeType: string | undefined;
        let fileName: string | undefined;

        if (rawType === 'text') {
          text = typeof msg.text?.body === 'string' ? msg.text.body.trim() : '';
        } else if (rawType === 'image') {
          type = 'image';
          mediaId = typeof msg.image?.id === 'string' ? msg.image.id : undefined;
          mimeType = typeof msg.image?.mime_type === 'string' ? msg.image.mime_type : undefined;
          const caption = typeof msg.image?.caption === 'string' ? msg.image.caption.trim() : '';
          text = caption ? `[Imagem] ${caption}` : '[Imagem recebida]';
        } else if (rawType === 'sticker') {
          type = 'image';
          mediaId = typeof msg.sticker?.id === 'string' ? msg.sticker.id : undefined;
          mimeType = typeof msg.sticker?.mime_type === 'string' ? msg.sticker.mime_type : 'image/webp';
          text = '[Figurinha recebida]';
        } else if (rawType === 'video') {
          type = 'video';
          mediaId = typeof msg.video?.id === 'string' ? msg.video.id : undefined;
          mimeType = typeof msg.video?.mime_type === 'string' ? msg.video.mime_type : undefined;
          const caption = typeof msg.video?.caption === 'string' ? msg.video.caption.trim() : '';
          text = caption ? `[Vídeo] ${caption}` : '[Vídeo recebido]';
        } else if (rawType === 'audio') {
          type = 'audio';
          mediaId = typeof msg.audio?.id === 'string' ? msg.audio.id : undefined;
          mimeType = typeof msg.audio?.mime_type === 'string' ? msg.audio.mime_type : undefined;
          text = '[Áudio recebido]';
        } else if (rawType === 'document') {
          type = 'pdf';
          mediaId = typeof msg.document?.id === 'string' ? msg.document.id : undefined;
          mimeType = typeof msg.document?.mime_type === 'string' ? msg.document.mime_type : undefined;
          fileName =
            typeof msg.document?.filename === 'string' && msg.document.filename.trim()
              ? msg.document.filename.trim()
              : 'documento.pdf';
          const caption =
            typeof msg.document?.caption === 'string' ? msg.document.caption.trim() : '';
          text = caption ? `[Arquivo] ${fileName} — ${caption}` : `[Arquivo] ${fileName}`;
        } else if (rawType === 'button') {
          text = typeof msg.button?.text === 'string' ? msg.button.text.trim() : '[Botão]';
        } else if (rawType === 'interactive') {
          text =
            msg.interactive?.button_reply?.title ||
            msg.interactive?.list_reply?.title ||
            '[Resposta interativa]';
        } else if (rawType === 'location') {
          const lat = msg.location?.latitude;
          const lng = msg.location?.longitude;
          const locName = msg.location?.name ? ` (${msg.location.name})` : '';
          text = `[Localização${locName}] ${lat ?? ''}, ${lng ?? ''}`.trim();
        } else {
          text = `[Mensagem ${rawType}]`;
        }

        if (!text && !mediaId) continue;

        results.push({
          id: msgId,
          phoneNumberId,
          fromPhone: fromDigits,
          pushName,
          text,
          type,
          mediaId,
          mimeType,
          fileName,
          timestampMs,
        });
      }
    }
  }

  return results;
}

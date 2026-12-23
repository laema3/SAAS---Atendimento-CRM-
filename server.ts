import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  generateMessageIDV2,
  generateWAMessageFromContent,
  makeCacheableSignalKeyStore,
  proto,
  useMultiFileAuthState,
  downloadMediaMessage,
  downloadContentFromMessage,
} from '@whiskeysockets/baileys';
import type { Contact as BaileysContact, MediaType, WASocket } from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import { registerAiRoutes } from './server/aiAssistant.ts';
import { registerMetaRoutes } from './server/metaIntegration.ts';
import { registerMarketingRoutes } from './server/marketingRoutes.ts';
import { registerPublicBookingRoutes } from './server/publicBooking.ts';
import {
  type MetaCloudPublicStatus,
  type MetaCloudStoredConfig,
  type ParsedMetaWebhookMessage,
  type WaProviderType,
  buildMetaCloudPublicStatus,
  createDefaultMetaCloudConfig,
  downloadMetaCloudMedia,
  encryptMetaSecret,
  isValidMetaNumericId,
  loadMetaCloudConfig,
  parseIncomingMetaWebhookPayload,
  resolveEffectiveMetaSecrets,
  safeEqualString,
  sanitizeGraphVersion,
  saveMetaCloudConfig,
  sendMetaCloudMessage,
  verifyMetaCloudCredentials,
  verifyMetaWebhookSignature,
} from './server/whatsappMetaCloud.ts';
import {
  getPostgresDiagnostics,
  hasPostgresConfig,
  initPostgresStore,
  isPostgresReady,
  pgDeleteRecord,
  pgGetAvatar,
  pgGetRecord,
  pgPurgeVideosAndPruneOldMedia,
  pgSetAvatar,
  pgSetRecord,
} from './server/postgresStore.ts';
import {
  DEFAULT_COMPANY_ID,
  LS_GUARATO_COMPANY_ID,
  buildWhatsAppSessionKey,
  extractCompanyIdFromReq,
  extractConnectionIdFromReq,
  extractWhatsAppSessionKeyFromReq,
  finalizeConversationAuthoritativelyOnServer,
  finalizeConversationsBulkAuthoritativelyOnServer,
  getCachedWorkspaceTimestamps,
  getCompanyStoragePaths,
  getSeedWorkspaceForCompanySummary,
  loadCompanyWorkspaceRecord,
  loadSaasRegistry,
  registerSaasRoutes,
  sanitizeCompanyId,
  sanitizeConnectionId,
  sanitizeWorkspacePayloadCompanyLinks,
  saveCompanyWorkspaceRecord,
  saveSaasRegistry,
} from './server/saasMultiTenant.ts';
import {
  LAEMA_PRIMARY_COMPANY,
  LS_GUARATO_COMPANY,
} from './src/data/seedData.ts';
import { APP_RELEASE_DATE, APP_VERSION } from './src/version.ts';

const SERVER_BOOT_AT = Date.now();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

function resolveRuntimeBuildInfo(): { version: string; releaseDate: string } {
  if (IS_PROD) {
    try {
      const metaPath = path.resolve(__dirname, 'dist', 'build-meta.json');
      if (fs.existsSync(metaPath)) {
        const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as {
          version?: string;
          releaseDate?: string;
        };
        if (parsed?.version && parsed.version.trim()) {
          return {
            version: parsed.version.trim(),
            releaseDate: parsed.releaseDate?.trim() || APP_RELEASE_DATE,
          };
        }
      }
    } catch {
      // fall back to static APP_VERSION
    }
  }
  return { version: APP_VERSION, releaseDate: APP_RELEASE_DATE };
}

const RUNTIME_BUILD_INFO = resolveRuntimeBuildInfo();
const RUNTIME_APP_VERSION = RUNTIME_BUILD_INFO.version;
const RUNTIME_APP_RELEASE_DATE = RUNTIME_BUILD_INFO.releaseDate;

// Fixed server-side base directories (supports persistent volume via env vars)
const BASE_AUTH_DIR = process.env.WA_AUTH_DIR
  ? path.resolve(process.env.WA_AUTH_DIR)
  : path.resolve(__dirname, '.baileys_auth');
const DATA_DIR = process.env.WA_DATA_DIR
  ? path.resolve(process.env.WA_DATA_DIR)
  : path.resolve(__dirname, '.baileys_data');
const logger = pino({ level: 'silent' });

type WaConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'qr'
  | 'connected'
  | 'error';

interface IncomingWaMessage {
  id: string;
  remoteJid: string;
  rawRemoteJid?: string;
  replyJid: string;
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

interface SyncedWaContact {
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

interface ScheduledFollowUpJob {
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

type WaAntiBanProfile = 'novo' | 'aquecido' | 'veterano' | 'personalizado';

interface WaAntiBanSnapshot {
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

interface WaSessionSnapshot {
  status: WaConnectionState;
  qrDataUrl: string | null;
  qrUpdatedAt: number | null;
  phoneNumber: string | null;
  pushName: string | null;
  deviceLabel: string;
  lastSync: string | null;
  messagesToday: number;
  contactsCount: number;
  lastError: string | null;
  antiBan: WaAntiBanSnapshot;
}

function getTodayBrDayKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getPresetAntiBanValues(profile: WaAntiBanProfile): {
  minDelaySec: number;
  maxDelaySec: number;
  batchSize: number;
  batchPauseMinutes: number;
  dailyLimit: number;
} {
  if (profile === 'novo') {
    return {
      minDelaySec: 25,
      maxDelaySec: 50,
      batchSize: 15,
      batchPauseMinutes: 8,
      dailyLimit: 45,
    };
  }
  if (profile === 'veterano') {
    return {
      minDelaySec: 15,
      maxDelaySec: 30,
      batchSize: 25,
      batchPauseMinutes: 5,
      dailyLimit: 260,
    };
  }
  // Default 'aquecido' (15s-35s random interval, 20 msgs/batch, 6 min batch pause, 160 daily proactive limit)
  return {
    minDelaySec: 15,
    maxDelaySec: 35,
    batchSize: 20,
    batchPauseMinutes: 6,
    dailyLimit: 160,
  };
}

function createWaTenantInstance(rawCompanyId: string) {
  const paths = getCompanyStoragePaths(rawCompanyId, BASE_AUTH_DIR, DATA_DIR);
  const AUTH_DIR = paths.authDir;
  const CONTACTS_FILE = paths.contactsFile;
  const FOLLOWUPS_FILE = paths.followupsFile;
  const PG_AUTH_KEY = paths.pgAuthKey;
  const PG_CONTACTS_KEY = paths.pgContactsKey;
  const PG_FOLLOWUPS_KEY = paths.pgFollowupsKey;

  let sock: WASocket | null = null;
  let isStarting = false;
  let manualDisconnect = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let persistContactsTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectAttempts = 0;
  let initialAppStateSynced = false;
  let isProcessingFollowUps = false;
  const MAX_RECONNECT_ATTEMPTS = 5;

  const incomingQueue: IncomingWaMessage[] = [];
  const MAX_INCOMING_QUEUE = 6000;
  let historyMessagesReceivedCount = 0;
  const chatAnchorsStore = new Map<
    string,
    {
      remoteJid: string;
      rawRemoteJid: string;
      oldestMsgId: string;
      fromMe: boolean;
      oldestTimestampMs: number;
    }
  >();
  const rawMessagesStore = new Map<string, any>();
  const crmSentMessageIds = new Set<string>();
  const markCrmSentMessageId = (id?: string | null) => {
    const clean = typeof id === 'string' ? id.replace(/^wa-in-/, '').trim() : '';
    if (!clean) return;
    crmSentMessageIds.add(clean);
    if (crmSentMessageIds.size > 5000) {
      const oldest = crmSentMessageIds.values().next().value;
      if (oldest) crmSentMessageIds.delete(oldest);
    }
    for (let i = incomingQueue.length - 1; i >= 0; i -= 1) {
      if (incomingQueue[i]?.id === clean) {
        incomingQueue.splice(i, 1);
      }
    }
  };
  const mediaDataUrlStore = new Map<
    string,
    { mediaUrl: string; fileName?: string; type?: string }
  >();
  interface PersistedRawMediaDescriptor {
    msgId: string;
    key: any;
    mediaType: MediaType;
    crmType: 'image' | 'video' | 'audio' | 'pdf';
    mimetype: string;
    fileName?: string;
    caption?: string;
    seconds?: number;
    directPath?: string;
    url?: string;
    mediaKeyBase64?: string;
    messageTimestamp?: number;
    updatedAt: number;
  }
  const rawMediaMetaStore = new Map<string, PersistedRawMediaDescriptor>();
  let lastMediaError: { msgId: string; error: string; at: number } | null = null;
  const recentHistoryRecoveries = new Map<string, number>();
  // Track recent outbound recipients in the last 30 minutes to detect bulk / multi-recipient campaigns vs 1-on-1 chat replies
  const recentOutboundRecipients = new Map<string, number>();

const lidToPnMap = new Map<string, string>();
const contactsStore = new Map<string, SyncedWaContact>();
const scheduledFollowUps = new Map<string, ScheduledFollowUpJob>();
let metaCloudConfig: MetaCloudStoredConfig = createDefaultMetaCloudConfig(paths.companyId);

const defaultPreset = getPresetAntiBanValues('aquecido');
const state: WaSessionSnapshot = {
  status: 'disconnected',
  qrDataUrl: null,
  qrUpdatedAt: null,
  phoneNumber: null,
  pushName: null,
  deviceLabel: 'WhatsApp Web (Baileys)',
  lastSync: null,
  messagesToday: 0,
  contactsCount: 0,
  lastError: null,
  antiBan: {
    enabled: true,
    profile: 'aquecido',
    minDelaySec: defaultPreset.minDelaySec,
    maxDelaySec: defaultPreset.maxDelaySec,
    batchSize: defaultPreset.batchSize,
    batchPauseMinutes: defaultPreset.batchPauseMinutes,
    dailyLimit: defaultPreset.dailyLimit,
    simulateTyping: true,
    sentTodayProactive: 0,
    currentBatchCount: 0,
    cooldownUntil: null,
    nextAllowedSendAt: null,
    dayKey: getTodayBrDayKey(),
  },
};

function formatNowBr(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `Hoje, ${hh}:${mm}`;
}

function formatBrFromMs(ms: number): string {
  const dt = new Date(ms);
  const d = dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `${d}, ${hh}:${mm}`;
}

let lastMonotonicQueuedAt = 0;
function getNextQueuedAt(): number {
  const now = Date.now();
  lastMonotonicQueuedAt = now > lastMonotonicQueuedAt ? now : lastMonotonicQueuedAt + 1;
  return lastMonotonicQueuedAt;
}

async function loadMetaCloud(): Promise<void> {
  metaCloudConfig = await loadMetaCloudConfig(paths.companyId, DATA_DIR);
}

async function persistMetaCloud(): Promise<void> {
  await saveMetaCloudConfig(paths.companyId, metaCloudConfig, DATA_DIR);
}

function getProvider(): WaProviderType {
  return metaCloudConfig.provider === 'meta_cloud' ? 'meta_cloud' : 'baileys';
}

function buildUnifiedStatusSnapshot(reqHost?: string, reqProto?: string) {
  refreshAntiBanDayCounters();
  state.contactsCount = getSortedContactsList('', 5000).length;
  const metaPublic: MetaCloudPublicStatus = buildMetaCloudPublicStatus(
    paths.companyId,
    metaCloudConfig,
    DATA_DIR,
    reqHost,
    reqProto
  );
  const baileysSummary = {
    status: state.status,
    qrDataUrl: state.qrDataUrl,
    qrUpdatedAt: state.qrUpdatedAt,
    phoneNumber: state.phoneNumber,
    pushName: state.pushName,
    deviceLabel: state.deviceLabel,
    lastSync: state.lastSync,
    messagesToday: state.messagesToday,
    lastError: state.lastError,
  };

  if (getProvider() === 'meta_cloud') {
    const metaConnStatus: WaConnectionState = metaPublic.verified
      ? 'connected'
      : metaPublic.configured && metaPublic.lastError
      ? 'error'
      : 'disconnected';

    const metaLastSync = metaPublic.lastWebhookAt
      ? formatBrFromMs(metaPublic.lastWebhookAt)
      : metaPublic.lastVerifiedAt
      ? formatBrFromMs(metaPublic.lastVerifiedAt)
      : state.lastSync;

    return {
      status: metaConnStatus,
      qrDataUrl: null,
      qrUpdatedAt: null,
      phoneNumber: metaPublic.displayPhoneNumber || metaPublic.phoneNumberId || null,
      pushName: metaPublic.verifiedName || null,
      deviceLabel: 'API Oficial Meta (Cloud API)',
      lastSync: metaLastSync,
      messagesToday: metaPublic.messagesToday,
      contactsCount: state.contactsCount,
      lastError: metaPublic.lastError,
      antiBan: state.antiBan,
      provider: 'meta_cloud' as WaProviderType,
      baileys: baileysSummary,
      metaCloud: metaPublic,
    };
  }

  return {
    ...state,
    provider: 'baileys' as WaProviderType,
    baileys: baileysSummary,
    metaCloud: metaPublic,
  };
}

async function enqueueIncomingMetaMessage(
  parsed: ParsedMetaWebhookMessage
): Promise<boolean> {
  if (incomingQueue.some((item) => item.id === parsed.id)) {
    return false;
  }

  const normalizedJid = `${parsed.fromPhone}@s.whatsapp.net`;
  const formattedPhone = formatBrPhone(parsed.fromPhone);
  let resolvedMediaUrl: string | undefined;

  if (parsed.mediaId) {
    const downloaded = await downloadMetaCloudMedia(
      metaCloudConfig,
      DATA_DIR,
      parsed.mediaId
    );
    if (downloaded?.dataUrl) {
      await saveMessageMedia(
        parsed.id,
        downloaded.dataUrl,
        parsed.fileName,
        parsed.type
      );
      resolvedMediaUrl = `/api/whatsapp/media-raw/${encodeURIComponent(
        paths.companyId
      )}/${encodeURIComponent(parsed.id)}`;
    }
  }

  incomingQueue.push({
    id: parsed.id,
    remoteJid: normalizedJid,
    rawRemoteJid: normalizedJid,
    replyJid: normalizedJid,
    phone: formattedPhone,
    pushName: parsed.pushName || formattedPhone,
    text: parsed.text,
    type: parsed.type,
    mediaUrl: resolvedMediaUrl,
    fileName: parsed.fileName,
    fromMe: false,
    timestamp: parsed.timestampMs,
    queuedAt: getNextQueuedAt(),
  });
  if (incomingQueue.length > MAX_INCOMING_QUEUE) {
    incomingQueue.splice(0, incomingQueue.length - MAX_INCOMING_QUEUE);
  }

  await upsertContactRecord({
    id: normalizedJid,
    notify: parsed.pushName,
    source: 'mensagem',
  });

  const today = getTodayBrDayKey();
  if (metaCloudConfig.dayKey !== today) {
    metaCloudConfig.dayKey = today;
    metaCloudConfig.messagesToday = 0;
  }
  metaCloudConfig.messagesToday += 1;
  metaCloudConfig.lastWebhookAt = Date.now();
  metaCloudConfig.lastError = null;
  await persistMetaCloud();
  schedulePersistContacts();
  return true;
}

function extractDigits(raw: string): string {
  return raw.split('@')[0].split(':')[0].replace(/\D/g, '');
}

function formatBrPhone(rawJidOrDigits: string): string {
  let digits = extractDigits(rawJidOrDigits);
  // WhatsApp JIDs for Brazilian DDDs >= 30 omit the 9th digit on mobile numbers (12 digits: 55 + DD + [6-9]XXXXXXX).
  // Restore the mandatory 9th digit so telephone/VoIP calls can complete on Brazilian carriers.
  if (
    digits.startsWith('55') &&
    digits.length === 12 &&
    /^[6-9]$/.test(digits[4])
  ) {
    digits = `${digits.slice(0, 4)}9${digits.slice(4)}`;
  } else if (digits.length === 10 && /^[6-9]$/.test(digits[2])) {
    digits = `55${digits.slice(0, 2)}9${digits.slice(2)}`;
  } else if (digits.length === 11 && digits[2] === '9') {
    digits = `55${digits}`;
  }
  if (digits.startsWith('55') && digits.length === 13) {
    return `+55 ${digits.slice(2, 4)} ${digits.slice(4, 9)}-${digits.slice(9)}`;
  }
  if (digits.startsWith('55') && digits.length === 12) {
    return `+55 ${digits.slice(2, 4)} ${digits.slice(4, 8)}-${digits.slice(8)}`;
  }
  return digits ? `+${digits}` : rawJidOrDigits;
}

function isIndividualJid(jid: string | null | undefined): boolean {
  if (!jid) return false;
  if (
    jid.endsWith('@g.us') ||
    jid.endsWith('@newsletter') ||
    jid === 'status@broadcast' ||
    jid.endsWith('@broadcast')
  ) {
    return false;
  }
  return jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid');
}

function isValidTargetJid(jid: string): boolean {
  return /^\d{8,20}@(s\.whatsapp\.net|lid)$/.test(jid);
}

let lastOwnerPhone: string | null = null;

function applyParsedContactsPayload(parsed: {
  ownerPhone?: string | null;
  contacts?: SyncedWaContact[];
  lidToPn?: [string, string][];
  recentMessages?: IncomingWaMessage[];
  chatAnchors?: Array<{
    remoteJid: string;
    rawRemoteJid: string;
    oldestMsgId: string;
    fromMe: boolean;
    oldestTimestampMs: number;
  }>;
  antiBan?: Partial<WaAntiBanSnapshot>;
}): void {
  if (typeof parsed.ownerPhone === 'string' && parsed.ownerPhone.trim()) {
    lastOwnerPhone = parsed.ownerPhone.trim();
  }
  if (parsed.antiBan && typeof parsed.antiBan === 'object') {
    const ab = parsed.antiBan;
    const todayKey = getTodayBrDayKey();
    const isSameDay = ab.dayKey === todayKey;
    state.antiBan = {
      ...state.antiBan,
      enabled: typeof ab.enabled === 'boolean' ? ab.enabled : true,
      profile:
        ab.profile === 'novo' ||
        ab.profile === 'aquecido' ||
        ab.profile === 'veterano' ||
        ab.profile === 'personalizado'
          ? ab.profile
          : 'aquecido',
      minDelaySec:
        typeof ab.minDelaySec === 'number' && ab.minDelaySec >= 5
          ? ab.minDelaySec
          : state.antiBan.minDelaySec,
      maxDelaySec:
        typeof ab.maxDelaySec === 'number' && ab.maxDelaySec >= 10
          ? ab.maxDelaySec
          : state.antiBan.maxDelaySec,
      batchSize:
        typeof ab.batchSize === 'number' && ab.batchSize >= 5
          ? ab.batchSize
          : state.antiBan.batchSize,
      batchPauseMinutes:
        typeof ab.batchPauseMinutes === 'number' && ab.batchPauseMinutes >= 1
          ? ab.batchPauseMinutes
          : state.antiBan.batchPauseMinutes,
      dailyLimit:
        typeof ab.dailyLimit === 'number' && ab.dailyLimit >= 10
          ? ab.dailyLimit
          : state.antiBan.dailyLimit,
      simulateTyping:
        typeof ab.simulateTyping === 'boolean' ? ab.simulateTyping : true,
      sentTodayProactive:
        isSameDay && typeof ab.sentTodayProactive === 'number'
          ? ab.sentTodayProactive
          : 0,
      currentBatchCount:
        isSameDay && typeof ab.currentBatchCount === 'number'
          ? ab.currentBatchCount
          : 0,
      cooldownUntil:
        isSameDay &&
        typeof ab.cooldownUntil === 'number' &&
        ab.cooldownUntil > Date.now()
          ? ab.cooldownUntil
          : null,
      nextAllowedSendAt:
        isSameDay &&
        typeof ab.nextAllowedSendAt === 'number' &&
        ab.nextAllowedSendAt > Date.now()
          ? ab.nextAllowedSendAt
          : null,
      dayKey: todayKey,
    };
  }
  if (Array.isArray(parsed.lidToPn)) {
    for (const [lid, pn] of parsed.lidToPn) {
      if (/^\d+$/.test(lid) && /^\d+$/.test(pn)) {
        lidToPnMap.set(lid, pn);
      }
    }
  }
  if (Array.isArray(parsed.contacts)) {
    for (const ct of parsed.contacts) {
      if (ct && typeof ct.id === 'string' && typeof ct.jid === 'string') {
        const normalizedPhone = ct.phone ? formatBrPhone(ct.phone) : ct.phone;
        const normalizedName =
          ct.name && ct.name === ct.phone ? normalizedPhone : ct.name;
        contactsStore.set(ct.id, {
          ...ct,
          phone: normalizedPhone,
          name: normalizedName,
        });
      }
    }
  }
  if (Array.isArray(parsed.recentMessages)) {
    for (const msg of parsed.recentMessages) {
      if (msg && typeof msg.id === 'string') {
        if (msg.mediaUrl) {
          mediaDataUrlStore.set(msg.id, {
            mediaUrl: msg.mediaUrl,
            fileName: msg.fileName,
            type: msg.type,
          });
        }
        const existing = incomingQueue.find((i) => i.id === msg.id);
        if (!existing) {
          incomingQueue.push({
            ...msg,
            queuedAt: getNextQueuedAt(),
          });
        } else if (!existing.mediaUrl && msg.mediaUrl) {
          existing.mediaUrl = msg.mediaUrl;
          existing.fileName = msg.fileName || existing.fileName;
        }
      }
    }
    if (incomingQueue.length > MAX_INCOMING_QUEUE) {
      incomingQueue.splice(0, incomingQueue.length - MAX_INCOMING_QUEUE);
    }
  }
  if (Array.isArray(parsed.chatAnchors)) {
    for (const anchor of parsed.chatAnchors) {
      if (
        anchor &&
        typeof anchor.oldestMsgId === 'string' &&
        typeof anchor.rawRemoteJid === 'string' &&
        typeof anchor.oldestTimestampMs === 'number'
      ) {
        const key = extractDigits(anchor.remoteJid || anchor.rawRemoteJid) || anchor.rawRemoteJid;
        const prev = chatAnchorsStore.get(key);
        if (!prev || anchor.oldestTimestampMs < prev.oldestTimestampMs) {
          chatAnchorsStore.set(key, anchor);
        }
      }
    }
  }
  state.contactsCount = contactsStore.size;
}

async function loadPersistedContacts(): Promise<void> {
  try {
    if (isPostgresReady()) {
      const pgRec = await pgGetRecord<{
        ownerPhone?: string | null;
        contacts?: SyncedWaContact[];
        lidToPn?: [string, string][];
        recentMessages?: IncomingWaMessage[];
        antiBan?: Partial<WaAntiBanSnapshot>;
      }>(PG_CONTACTS_KEY);
      if (pgRec && pgRec.payload) {
        applyParsedContactsPayload(pgRec.payload);
        return;
      }
    }
    if (!fs.existsSync(CONTACTS_FILE)) return;
    const raw = fs.readFileSync(CONTACTS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as {
      ownerPhone?: string | null;
      contacts?: SyncedWaContact[];
      lidToPn?: [string, string][];
      recentMessages?: IncomingWaMessage[];
      antiBan?: Partial<WaAntiBanSnapshot>;
    };
    applyParsedContactsPayload(parsed);
  } catch (err) {
    console.error('[Baileys] Failed to load persisted contacts:', err);
  }
}

async function loadPersistedFollowUps(): Promise<void> {
  try {
    if (isPostgresReady()) {
      const pgRec = await pgGetRecord<{ jobs?: ScheduledFollowUpJob[] }>(PG_FOLLOWUPS_KEY);
      if (pgRec && pgRec.payload && Array.isArray(pgRec.payload.jobs)) {
        for (const job of pgRec.payload.jobs) {
          if (
            job &&
            typeof job.id === 'string' &&
            typeof job.message === 'string' &&
            typeof job.scheduledAt === 'number'
          ) {
            scheduledFollowUps.set(job.id, job);
          }
        }
        return;
      }
    }
    if (!fs.existsSync(FOLLOWUPS_FILE)) return;
    const raw = fs.readFileSync(FOLLOWUPS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as { jobs?: ScheduledFollowUpJob[] };
    if (Array.isArray(parsed.jobs)) {
      for (const job of parsed.jobs) {
        if (
          job &&
          typeof job.id === 'string' &&
          typeof job.message === 'string' &&
          typeof job.scheduledAt === 'number'
        ) {
          scheduledFollowUps.set(job.id, job);
        }
      }
    }
  } catch (err) {
    console.error('[Baileys] Failed to load persisted follow-ups:', err);
  }
}

function persistFollowUps(): void {
  try {
    // Retain up to 500 most recent jobs
    const jobs = Array.from(scheduledFollowUps.values())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 500);
    const payload = { jobs };
    const serialized = JSON.stringify(payload);
    void fs.promises
      .mkdir(DATA_DIR, { recursive: true })
      .then(() => fs.promises.writeFile(FOLLOWUPS_FILE, serialized, 'utf8'))
      .catch((err) => {
        console.error('[Baileys] Failed to persist follow-ups to disk:', err);
      });
    if (isPostgresReady()) {
      void pgSetRecord(PG_FOLLOWUPS_KEY, payload, Date.now());
    }
  } catch (err) {
    console.error('[Baileys] Failed to persist follow-ups:', err);
  }
}

function refreshAntiBanDayCounters(): void {
  const todayKey = getTodayBrDayKey();
  if (state.antiBan.dayKey !== todayKey) {
    state.antiBan.dayKey = todayKey;
    state.antiBan.sentTodayProactive = 0;
    state.antiBan.currentBatchCount = 0;
    state.antiBan.cooldownUntil = null;
    state.antiBan.nextAllowedSendAt = null;
  }
  const now = Date.now();
  if (state.antiBan.cooldownUntil && state.antiBan.cooldownUntil <= now) {
    state.antiBan.cooldownUntil = null;
    state.antiBan.currentBatchCount = 0;
  }
  if (state.antiBan.nextAllowedSendAt && state.antiBan.nextAllowedSendAt <= now) {
    state.antiBan.nextAllowedSendAt = null;
  }
}

function getRandomAntiBanDelayMs(): number {
  const minMs = Math.max(5, state.antiBan.minDelaySec) * 1000;
  const maxMs = Math.max(minMs + 2000, state.antiBan.maxDelaySec * 1000);
  return Math.floor(minMs + Math.random() * (maxMs - minMs));
}

function isRecentInteractiveClient(targetJid: string): boolean {
  const cleanDigits = extractDigits(targetJid);
  if (!cleanDigits) return false;
  const sixHoursAgo = Date.now() - 6 * 60 * 60 * 1000;
  return incomingQueue.some((m) => {
    if (m.timestamp < sixHoursAgo) return false;
    return (
      m.remoteJid === targetJid ||
      m.replyJid === targetJid ||
      extractDigits(m.phone) === cleanDigits
    );
  });
}

function checkAntiBanGate(
  targetJid: string,
  isBulkOrAutomated: boolean
): { allowed: boolean; waitSec?: number; reason?: string; isProactive: boolean } {
  refreshAntiBanDayCounters();
  if (!state.antiBan.enabled) {
    return { allowed: true, isProactive: false };
  }

  const now = Date.now();
  // Clean up recipients older than 30 minutes
  for (const [k, ts] of recentOutboundRecipients.entries()) {
    if (now - ts > 30 * 60 * 1000) recentOutboundRecipients.delete(k);
  }

  // Manual 1-on-1 human replies & forwards in the Inbox must NEVER be blocked by the Anti-Ban bulk limiter.
  // Only automated/bulk dispatches (isBulkOrAutomated === true) are throttled by the Anti-Ban gate.
  if (!isBulkOrAutomated) {
    return { allowed: true, isProactive: false };
  }

  const clientMessagedRecently = isRecentInteractiveClient(targetJid);
  const isProactive =
    isBulkOrAutomated &&
    (!clientMessagedRecently ||
      (recentOutboundRecipients.size >= 5 && !recentOutboundRecipients.has(targetJid)));

  if (!isProactive) {
    return { allowed: true, isProactive: false };
  }

  if (state.antiBan.sentTodayProactive >= state.antiBan.dailyLimit) {
    return {
      allowed: false,
      isProactive: true,
      reason: `Limite diário de segurança Anti-Ban atingido (${state.antiBan.sentTodayProactive}/${state.antiBan.dailyLimit} disparos proativos hoje). Respostas a clientes ativos continuam liberadas.`,
    };
  }

  if (state.antiBan.cooldownUntil && state.antiBan.cooldownUntil > now) {
    const waitSec = Math.ceil((state.antiBan.cooldownUntil - now) / 1000);
    const waitMin = Math.ceil(waitSec / 60);
    return {
      allowed: false,
      waitSec,
      isProactive: true,
      reason: `Pausa anti-banimento entre lotes ativa (${state.antiBan.batchSize} envios concluídos). Aguarde ${waitMin} min (${waitSec}s) para o próximo lote.`,
    };
  }

  if (state.antiBan.nextAllowedSendAt && state.antiBan.nextAllowedSendAt > now) {
    const waitSec = Math.ceil((state.antiBan.nextAllowedSendAt - now) / 1000);
    return {
      allowed: false,
      waitSec,
      isProactive: true,
      reason: `Intervalo anti-banimento ativo: aguarde ${waitSec}s antes do próximo disparo proativo.`,
    };
  }

  return { allowed: true, isProactive: true };
}

function recordAntiBanSend(targetJid: string, isProactive: boolean): void {
  const now = Date.now();
  recentOutboundRecipients.set(targetJid, now);
  if (!state.antiBan.enabled || !isProactive) return;

  state.antiBan.sentTodayProactive += 1;
  state.antiBan.currentBatchCount += 1;

  if (state.antiBan.currentBatchCount >= state.antiBan.batchSize) {
    const pauseMs = Math.max(1, state.antiBan.batchPauseMinutes) * 60 * 1000;
    // Add slight random jitter (+/- 15%) to the batch pause too
    const jitteredPauseMs = Math.floor(pauseMs * (0.9 + Math.random() * 0.25));
    state.antiBan.cooldownUntil = now + jitteredPauseMs;
    state.antiBan.nextAllowedSendAt = state.antiBan.cooldownUntil;
    state.antiBan.currentBatchCount = 0;
  } else {
    state.antiBan.nextAllowedSendAt = now + getRandomAntiBanDelayMs();
  }
  schedulePersistContacts();
}

async function simulateHumanTypingIfEnabled(
  activeSock: WASocket,
  targetJid: string,
  isMedia: boolean
): Promise<void> {
  if (!state.antiBan.enabled || !state.antiBan.simulateTyping || isMedia) return;
  try {
    if (typeof activeSock.sendPresenceUpdate === 'function') {
      await activeSock.sendPresenceUpdate('composing', targetJid);
      const typingMs = Math.floor(1100 + Math.random() * 1400);
      await new Promise((r) => setTimeout(r, typingMs));
      await activeSock.sendPresenceUpdate('paused', targetJid);
    }
  } catch {
    // Ignore presence update error
  }
}

function updateAntiBanConfig(input: Partial<WaAntiBanSnapshot>): WaAntiBanSnapshot {
  refreshAntiBanDayCounters();
  if (typeof input.enabled === 'boolean') {
    state.antiBan.enabled = input.enabled;
  }
  if (typeof input.simulateTyping === 'boolean') {
    state.antiBan.simulateTyping = input.simulateTyping;
  }
  if (
    input.profile === 'novo' ||
    input.profile === 'aquecido' ||
    input.profile === 'veterano'
  ) {
    state.antiBan.profile = input.profile;
    const preset = getPresetAntiBanValues(input.profile);
    state.antiBan.minDelaySec = preset.minDelaySec;
    state.antiBan.maxDelaySec = preset.maxDelaySec;
    state.antiBan.batchSize = preset.batchSize;
    state.antiBan.batchPauseMinutes = preset.batchPauseMinutes;
    state.antiBan.dailyLimit = preset.dailyLimit;
  } else if (input.profile === 'personalizado') {
    state.antiBan.profile = 'personalizado';
  }

  if (typeof input.minDelaySec === 'number' && Number.isFinite(input.minDelaySec)) {
    state.antiBan.minDelaySec = Math.min(Math.max(Math.round(input.minDelaySec), 5), 180);
  }
  if (typeof input.maxDelaySec === 'number' && Number.isFinite(input.maxDelaySec)) {
    state.antiBan.maxDelaySec = Math.min(
      Math.max(Math.round(input.maxDelaySec), state.antiBan.minDelaySec + 5),
      300
    );
  }
  if (typeof input.batchSize === 'number' && Number.isFinite(input.batchSize)) {
    state.antiBan.batchSize = Math.min(Math.max(Math.round(input.batchSize), 5), 100);
  }
  if (
    typeof input.batchPauseMinutes === 'number' &&
    Number.isFinite(input.batchPauseMinutes)
  ) {
    state.antiBan.batchPauseMinutes = Math.min(
      Math.max(Math.round(input.batchPauseMinutes), 1),
      60
    );
  }
  if (typeof input.dailyLimit === 'number' && Number.isFinite(input.dailyLimit)) {
    state.antiBan.dailyLimit = Math.min(Math.max(Math.round(input.dailyLimit), 10), 1000);
  }

  schedulePersistContacts();
  return state.antiBan;
}

async function processDueFollowUps(): Promise<void> {
  const activeProvider = getProvider();
  if (isProcessingFollowUps) return;
  if (activeProvider === 'baileys' && (!sock || state.status !== 'connected')) {
    return;
  }
  if (activeProvider === 'meta_cloud') {
    const metaSecrets = resolveEffectiveMetaSecrets(metaCloudConfig, DATA_DIR);
    if (!metaCloudConfig.verified || !metaSecrets.phoneNumberId || !metaSecrets.accessToken) {
      return;
    }
  }

  isProcessingFollowUps = true;
  try {
    const now = Date.now();
    const dueJobs = Array.from(scheduledFollowUps.values())
      .filter((job) => job.status === 'pending' && job.scheduledAt <= now)
      .sort((a, b) => a.scheduledAt - b.scheduledAt);

    if (dueJobs.length === 0) return;

    if (activeProvider === 'meta_cloud') {
      for (const job of dueJobs) {
        try {
          const sent = await sendMetaCloudMessage(metaCloudConfig, DATA_DIR, {
            phone: job.phone,
            jid: job.jid,
            text: job.message,
          });
          if (!sent.ok) {
            job.status = 'failed';
            job.lastError = sent.error || 'Falha ao enviar follow-up via API Oficial Meta.';
            job.updatedAt = Date.now();
            persistFollowUps();
            continue;
          }

          if (sent.jid) {
            await upsertContactRecord({ id: sent.jid, source: 'mensagem' });
          }

          job.status = 'sent';
          job.sentAt = Date.now();
          job.resolvedJid = sent.jid;
          job.resolvedPhone = sent.phone;
          job.lastError = undefined;
          job.updatedAt = Date.now();

          const today = getTodayBrDayKey();
          if (metaCloudConfig.dayKey !== today) {
            metaCloudConfig.dayKey = today;
            metaCloudConfig.messagesToday = 0;
          }
          metaCloudConfig.messagesToday += 1;
          await persistMetaCloud();
          persistFollowUps();
        } catch (err) {
          job.status = 'failed';
          job.lastError =
            err instanceof Error
              ? err.message
              : 'Falha ao enviar follow-up automático via Meta Cloud API.';
          job.updatedAt = Date.now();
          persistFollowUps();
        }
      }
      return;
    }

    // Baileys: Process one due follow-up at a time respecting the Anti-Ban random delay (15s-35s) and batch pauses (every 20 sends)
    for (const job of dueJobs) {
      if (!sock || state.status !== 'connected') break;
      try {
        const resolvedTarget = await resolveSendTargetJid(
          sock,
          job.phone,
          job.jid
        );
        if (!resolvedTarget) {
          job.status = 'failed';
          job.lastError =
            'Número não encontrado no WhatsApp. Verifique o DDD e o número.';
          job.updatedAt = Date.now();
          persistFollowUps();
          continue;
        }

        const gate = checkAntiBanGate(resolvedTarget.jid, true);
        if (!gate.allowed) {
          // Leave job as 'pending'; the 15s scheduler loop will automatically dispatch it as soon as the random delay or batch pause expires!
          break;
        }

        await simulateHumanTypingIfEnabled(sock, resolvedTarget.jid, false);
        const followUpMsgId = generateMessageIDV2(sock.user?.id);
        markCrmSentMessageId(followUpMsgId);
        await sock.sendMessage(
          resolvedTarget.jid,
          { text: job.message },
          { messageId: followUpMsgId }
        );
        recordAntiBanSend(resolvedTarget.jid, true);

        await upsertContactRecord({
          id: resolvedTarget.jid,
          source: 'mensagem',
        });

        job.status = 'sent';
        job.sentAt = Date.now();
        job.resolvedJid = resolvedTarget.jid;
        job.resolvedPhone = resolvedTarget.phone;
        job.lastError = undefined;
        job.updatedAt = Date.now();

        state.messagesToday += 1;
        state.lastSync = formatNowBr();
        persistFollowUps();

        // If Anti-Ban is enabled, recordAntiBanSend has set nextAllowedSendAt (15s-35s in the future), so break and let the next tick send the next message naturally
        if (state.antiBan.enabled) {
          break;
        }
      } catch (err) {
        job.status = 'failed';
        job.lastError =
          err instanceof Error
            ? err.message
            : 'Falha ao enviar follow-up automático.';
        job.updatedAt = Date.now();
        persistFollowUps();
      }
    }
  } finally {
    isProcessingFollowUps = false;
  }
}

function schedulePersistContacts(): void {
  state.contactsCount = contactsStore.size;
  if (persistContactsTimer) return;
  persistContactsTimer = setTimeout(() => {
    persistContactsTimer = null;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const recentMessages = incomingQueue.slice(-1500).map((m) => ({
        ...m,
        mediaUrl:
          m.mediaUrl &&
          ((m.mediaUrl.startsWith('data:video/') || m.type === 'video') ||
            (m.mediaUrl.startsWith('data:') && m.mediaUrl.length > 350_000))
            ? undefined
            : m.mediaUrl,
      }));
      const payload = {
        ownerPhone: lastOwnerPhone,
        contacts: Array.from(contactsStore.values()),
        lidToPn: Array.from(lidToPnMap.entries()).slice(-5000),
        recentMessages,
        chatAnchors: Array.from(chatAnchorsStore.values()).slice(-400),
        antiBan: state.antiBan,
      };
      const serialized = JSON.stringify(payload);
      void fs.promises
        .mkdir(DATA_DIR, { recursive: true })
        .then(() => fs.promises.writeFile(CONTACTS_FILE, serialized, 'utf8'))
        .catch((err) => {
          console.error('[Baileys] Failed to persist contacts to disk:', err);
        });
      if (isPostgresReady()) {
        void pgSetRecord(PG_CONTACTS_KEY, payload, Date.now());
      }
    } catch (err) {
      console.error('[Baileys] Failed to persist contacts:', err);
    }
  }, 2000);
}

function lookupLidReverseFile(lidDigits: string): string | null {
  if (!/^\d{6,25}$/.test(lidDigits)) return null;
  const reverseFile = path.join(AUTH_DIR, `lid-mapping-${lidDigits}_reverse.json`);
  try {
    if (!fs.existsSync(reverseFile)) return null;
    const raw = fs.readFileSync(reverseFile, 'utf8').trim();
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === 'string') {
      const pnDigits = extractDigits(parsed);
      if (pnDigits.length >= 10 && pnDigits.length <= 15) {
        return pnDigits;
      }
    }
  } catch {
    // Ignore malformed or missing mapping file
  }
  return null;
}

function registerLidPnPair(lidRaw?: string | null, pnRaw?: string | null): void {
  if (!lidRaw || !pnRaw) return;
  const lidDigits = extractDigits(lidRaw);
  const pnDigits = extractDigits(pnRaw);
  if (!/^\d{6,25}$/.test(lidDigits) || pnDigits.length < 10 || pnDigits.length > 15) {
    return;
  }
  lidToPnMap.set(lidDigits, pnDigits);

  // Upgrade any existing lid-only contact into its real phone number key
  const lidKey = `lid:${lidDigits}`;
  const existingLidContact = contactsStore.get(lidKey);
  if (existingLidContact) {
    contactsStore.delete(lidKey);
    const existingPn = contactsStore.get(pnDigits);
    const formattedPhone = formatBrPhone(pnDigits);
    const preferredName =
      existingPn?.name && existingPn.name !== existingPn.phone
        ? existingPn.name
        : existingLidContact.name && !existingLidContact.name.startsWith('+')
        ? existingLidContact.name
        : formattedPhone;
    contactsStore.set(pnDigits, {
      id: pnDigits,
      jid: `${pnDigits}@s.whatsapp.net`,
      lid: `${lidDigits}@lid`,
      phone: formattedPhone,
      name: preferredName,
      notify: existingPn?.notify || existingLidContact.notify,
      source:
        existingPn?.source === 'agenda' || existingLidContact.source === 'agenda'
          ? 'agenda'
          : existingLidContact.source,
      updatedAt: Date.now(),
    });
    schedulePersistContacts();
  }
}

async function resolvePhoneFromJid(
  rawJid: string,
  altJid?: string | null,
  activeSock: WASocket | null = sock
): Promise<{
  pnDigits: string | null;
  phone: string;
  pnJid: string | null;
  replyJid: string;
  lidJid?: string;
}> {
  const cleanJid = rawJid.trim();

  if (cleanJid.endsWith('@s.whatsapp.net')) {
    const pnDigits = extractDigits(cleanJid);
    return {
      pnDigits: pnDigits || null,
      phone: formatBrPhone(pnDigits),
      pnJid: pnDigits ? `${pnDigits}@s.whatsapp.net` : cleanJid,
      replyJid: pnDigits ? `${pnDigits}@s.whatsapp.net` : cleanJid,
    };
  }

  if (altJid && altJid.endsWith('@s.whatsapp.net')) {
    const pnDigits = extractDigits(altJid);
    if (pnDigits.length >= 10 && pnDigits.length <= 15) {
      if (cleanJid.endsWith('@lid')) {
        registerLidPnPair(cleanJid, pnDigits);
      }
      return {
        pnDigits,
        phone: formatBrPhone(pnDigits),
        pnJid: `${pnDigits}@s.whatsapp.net`,
        replyJid: `${pnDigits}@s.whatsapp.net`,
        lidJid: cleanJid.endsWith('@lid') ? cleanJid : undefined,
      };
    }
  }

  if (cleanJid.endsWith('@lid')) {
    const lidDigits = extractDigits(cleanJid);
    let pnDigits: string | null = lidToPnMap.get(lidDigits) || null;

    if (!pnDigits && activeSock?.signalRepository?.lidMapping) {
      try {
        const mapped =
          (await activeSock.signalRepository.lidMapping.getPNForLID(cleanJid)) ||
          (await activeSock.signalRepository.lidMapping.getPNForLID(lidDigits));
        if (mapped) {
          const digits = extractDigits(mapped);
          if (digits.length >= 10 && digits.length <= 15) {
            pnDigits = digits;
            registerLidPnPair(lidDigits, pnDigits);
          }
        }
      } catch {
        // Fall through to local reverse mapping lookup
      }
    }

    if (!pnDigits) {
      const fromFile = lookupLidReverseFile(lidDigits);
      if (fromFile) {
        pnDigits = fromFile;
        registerLidPnPair(lidDigits, pnDigits);
      }
    }

    if (pnDigits) {
      return {
        pnDigits,
        phone: formatBrPhone(pnDigits),
        pnJid: `${pnDigits}@s.whatsapp.net`,
        replyJid: `${pnDigits}@s.whatsapp.net`,
        lidJid: cleanJid,
      };
    }

    return {
      pnDigits: null,
      phone: formatBrPhone(cleanJid),
      pnJid: null,
      replyJid: cleanJid,
      lidJid: cleanJid,
    };
  }

  const digits = extractDigits(cleanJid);
  return {
    pnDigits: digits.length >= 10 && digits.length <= 15 ? digits : null,
    phone: formatBrPhone(cleanJid),
    pnJid: digits ? `${digits}@s.whatsapp.net` : null,
    replyJid: cleanJid,
  };
}

function isPlaceholderName(name: string | undefined, phone: string): boolean {
  if (!name) return true;
  const trimmed = name.trim();
  if (!trimmed) return true;
  if (trimmed === phone) return true;
  const onlyDigits = trimmed.replace(/\D/g, '');
  return onlyDigits.length >= 8 && onlyDigits === trimmed.replace(/[\s+\-()]/g, '');
}

async function upsertContactRecord(input: {
  id?: string | null;
  lid?: string | null;
  phoneNumber?: string | null;
  name?: string | null;
  verifiedName?: string | null;
  notify?: string | null;
  source: 'agenda' | 'mensagem' | 'chat';
}): Promise<SyncedWaContact | null> {
  const rawId = input.id || '';
  const rawLid = input.lid || (rawId.endsWith('@lid') ? rawId : undefined);
  const rawPn =
    input.phoneNumber ||
    (rawId.endsWith('@s.whatsapp.net') ? rawId : undefined);

  if (rawId && !isIndividualJid(rawId) && !rawPn) {
    return null;
  }

  if (rawLid && rawPn) {
    registerLidPnPair(rawLid, rawPn);
  }

  let resolvedPnDigits: string | null = null;
  let lidJid: string | undefined = rawLid;

  if (rawPn) {
    const digits = extractDigits(rawPn);
    if (digits.length >= 10 && digits.length <= 15) {
      resolvedPnDigits = digits;
    }
  }

  if (!resolvedPnDigits && rawLid) {
    const resolved = await resolvePhoneFromJid(rawLid, rawPn);
    resolvedPnDigits = resolved.pnDigits;
    lidJid = resolved.lidJid || rawLid;
  } else if (!resolvedPnDigits && rawId) {
    const resolved = await resolvePhoneFromJid(rawId);
    resolvedPnDigits = resolved.pnDigits;
    lidJid = resolved.lidJid;
  }

  if (!resolvedPnDigits && !lidJid) {
    return null;
  }

  const key = resolvedPnDigits || `lid:${extractDigits(lidJid!)}`;
  const jid = resolvedPnDigits
    ? `${resolvedPnDigits}@s.whatsapp.net`
    : lidJid!;
  const phone = resolvedPnDigits
    ? formatBrPhone(resolvedPnDigits)
    : formatBrPhone(lidJid!);

  const existing = contactsStore.get(key);
  const candidateAgendaName = (input.name || input.verifiedName || '').trim();
  const candidateNotify = (input.notify || '').trim();

  let bestName = existing?.name || '';
  if (candidateAgendaName && !isPlaceholderName(candidateAgendaName, phone)) {
    bestName = candidateAgendaName;
  } else if (
    (!bestName || isPlaceholderName(bestName, phone)) &&
    candidateNotify &&
    !isPlaceholderName(candidateNotify, phone)
  ) {
    bestName = candidateNotify;
  }
  if (!bestName) {
    bestName = phone;
  }

  // Do NOT flood sock.profilePictureUrl() during bulk contact ingestion (triggers WhatsApp rate limits).
  // Contact avatars are fetched on-demand with throttling + PostgreSQL/disk caching via /api/whatsapp/avatar.
  const avatarUrl = existing?.avatarUrl;

  const record: SyncedWaContact = {
    id: key,
    jid,
    lid: lidJid || existing?.lid,
    phone,
    name: bestName,
    notify: candidateNotify || existing?.notify,
    avatarUrl: avatarUrl || existing?.avatarUrl,
    source:
      existing?.source === 'agenda' || input.source === 'agenda'
        ? 'agenda'
        : input.source,
    updatedAt: Date.now(),
  };

  contactsStore.set(key, record);
  schedulePersistContacts();
  return record;
}

async function ingestBaileysContacts(
  contacts: Partial<BaileysContact>[],
  source: 'agenda' | 'chat' = 'agenda'
): Promise<void> {
  for (const ct of contacts) {
    if (!ct) continue;
    await upsertContactRecord({
      id: ct.id,
      lid: ct.lid,
      phoneNumber: ct.phoneNumber,
      name: ct.name,
      verifiedName: ct.verifiedName,
      notify: ct.notify,
      source,
    });
  }
}

function getSortedContactsList(searchQuery = '', limit = 300): SyncedWaContact[] {
  const q = searchQuery.trim().toLowerCase();
  const all = Array.from(contactsStore.values()).filter((ct) => {
    // Only return contacts with resolved phone numbers (avoid exposing raw 15-digit LIDs as contacts)
    if (ct.id.startsWith('lid:')) return false;
    if (!q) return true;
    return (
      ct.name.toLowerCase().includes(q) ||
      ct.phone.toLowerCase().includes(q) ||
      ct.id.includes(q.replace(/\D/g, '') || q)
    );
  });

  all.sort((a, b) => {
    const aHasRealName = !isPlaceholderName(a.name, a.phone);
    const bHasRealName = !isPlaceholderName(b.name, b.phone);
    if (aHasRealName !== bHasRealName) return aHasRealName ? -1 : 1;
    return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
  });

  return all.slice(0, limit);
}

function buildBrazilianPhoneCandidates(rawPhone: string): string[] {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return [];

  const normalized =
    digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;

  const candidates = new Set<string>([normalized]);

  // Brazil (+55): mobile numbers can be registered in WhatsApp with 12 digits (without 9) or 13 digits (with 9)
  if (
    normalized.startsWith('55') &&
    normalized.length === 13 &&
    normalized[4] === '9'
  ) {
    const withoutNine = normalized.slice(0, 4) + normalized.slice(5);
    candidates.add(withoutNine);
  } else if (
    normalized.startsWith('55') &&
    normalized.length === 12 &&
    /^[6-9]$/.test(normalized[4])
  ) {
    const withNine = `${normalized.slice(0, 4)}9${normalized.slice(4)}`;
    candidates.add(withNine);
  }

  return Array.from(candidates);
}

async function resolveSendTargetJid(
  activeSock: WASocket,
  rawPhone: string,
  rawJid?: string
): Promise<{ jid: string; phone: string } | null> {
  // 1. If a valid JID was explicitly passed (e.g. replying to an existing contact)
  if (rawJid && isValidTargetJid(rawJid)) {
    if (rawJid.endsWith('@lid')) {
      const resolved = await resolvePhoneFromJid(rawJid, null, activeSock);
      if (resolved.pnJid) {
        return { jid: resolved.pnJid, phone: resolved.phone };
      }
      return { jid: rawJid, phone: resolved.phone };
    }

    const candidates = buildBrazilianPhoneCandidates(extractDigits(rawJid));
    if (candidates.length > 0) {
      try {
        const results = await activeSock.onWhatsApp(...candidates);
        const matched = results?.find((r) => Boolean(r?.exists) && typeof r.jid === 'string');
        if (matched?.jid) {
          return { jid: matched.jid, phone: formatBrPhone(matched.jid) };
        }
      } catch {
        // Fall back to direct JID if onWhatsApp query fails transiently
      }
    }
    return { jid: rawJid, phone: formatBrPhone(rawJid) };
  }

  // 2. Phone number entered manually: verify exact registered JID (12 vs 13 digits in Brazil)
  const candidates = buildBrazilianPhoneCandidates(rawPhone);
  if (candidates.length === 0) return null;

  const results = await activeSock.onWhatsApp(...candidates);
  const matched = results?.find((r) => Boolean(r?.exists) && typeof r.jid === 'string');
  if (matched?.jid) {
    return { jid: matched.jid, phone: formatBrPhone(matched.jid) };
  }

  return null;
}

async function triggerAppStateContactSync(
  activeSock: WASocket,
  forceFullSnapshot = false
): Promise<void> {
  try {
    if (forceFullSnapshot) {
      await Promise.race([
        activeSock.authState.keys.set({
          'app-state-sync-version': {
            critical_unblock_low: null,
          },
        }),
        new Promise<void>((r) => setTimeout(r, 3000)),
      ]);
    }
    if (typeof activeSock.resyncAppState === 'function') {
      await Promise.race([
        activeSock.resyncAppState(
          ['critical_unblock_low', 'regular_high', 'regular'],
          true
        ),
        new Promise<void>((r) => setTimeout(r, 7000)),
      ]);
    }
  } catch (err) {
    console.error('[Baileys] App state contact sync warning:', err);
  }

  // Upgrade any lid-only entries using local reverse mappings (bounded to 4s so sync never hangs)
  const lidDeadline = Date.now() + 4000;
  for (const [key, ct] of Array.from(contactsStore.entries())) {
    if (Date.now() > lidDeadline) break;
    if (key.startsWith('lid:') && ct.lid) {
      await Promise.race([
        resolvePhoneFromJid(ct.lid, null, activeSock),
        new Promise<void>((r) => setTimeout(r, 1000)),
      ]).catch(() => {});
    }
  }
}

function clearReconnectTimer(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

let persistAuthPgTimer: ReturnType<typeof setTimeout> | null = null;

async function restoreAuthDirFromPostgres(): Promise<boolean> {
  if (!isPostgresReady()) return false;
  try {
    const rec = await pgGetRecord<{ files?: Record<string, string> }>(PG_AUTH_KEY);
    const files = rec?.payload?.files;
    if (!files || typeof files !== 'object') return false;
    const entries = Object.entries(files);
    if (entries.length === 0) return false;
    fs.mkdirSync(AUTH_DIR, { recursive: true });
    for (const [fileName, content] of entries) {
      if (
        !fileName ||
        fileName.includes('..') ||
        fileName.includes('/') ||
        fileName.includes('\\')
      ) {
        continue;
      }
      if (typeof content === 'string') {
        fs.writeFileSync(path.join(AUTH_DIR, fileName), content, 'utf8');
      }
    }
    return fs.existsSync(path.join(AUTH_DIR, 'creds.json'));
  } catch (err) {
    console.error('[Baileys] Failed to restore auth state from PostgreSQL:', err);
    return false;
  }
}

function schedulePersistAuthDirToPostgres(): void {
  if (!isPostgresReady()) return;
  if (persistAuthPgTimer) clearTimeout(persistAuthPgTimer);
  persistAuthPgTimer = setTimeout(async () => {
    persistAuthPgTimer = null;
    try {
      if (!fs.existsSync(AUTH_DIR)) return;
      const fileNames = fs.readdirSync(AUTH_DIR);
      const files: Record<string, string> = {};
      for (const name of fileNames) {
        if (!name.endsWith('.json')) continue;
        const fullPath = path.join(AUTH_DIR, name);
        const stat = fs.statSync(fullPath);
        if (stat.isFile() && stat.size < 512_000) {
          files[name] = fs.readFileSync(fullPath, 'utf8');
        }
      }
      if (Object.keys(files).length > 0) {
        await pgSetRecord(PG_AUTH_KEY, { files }, Date.now());
      }
    } catch (err) {
      console.error('[Baileys] Failed to persist auth state to PostgreSQL:', err);
    }
  }, 1200);
}

function removeAuthDir(): void {
  try {
    if (persistAuthPgTimer) {
      clearTimeout(persistAuthPgTimer);
      persistAuthPgTimer = null;
    }
    if (fs.existsSync(AUTH_DIR)) {
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    }
    if (isPostgresReady()) {
      void pgSetRecord(PG_AUTH_KEY, { files: {} }, Date.now());
    }
  } catch (err) {
    console.error('[Baileys] Failed to clean auth directory:', err);
  }
}

function removeDataDir(): void {
  try {
    if (fs.existsSync(CONTACTS_FILE)) {
      fs.rmSync(CONTACTS_FILE, { force: true });
    }
    if (fs.existsSync(FOLLOWUPS_FILE)) {
      fs.rmSync(FOLLOWUPS_FILE, { force: true });
    }
  } catch (err) {
    console.error('[Baileys] Failed to clean session data files:', err);
  }
}

function closeActiveSocket(): void {
  if (!sock) return;
  const oldSock = sock;
  sock = null;
  try {
    oldSock.ev.removeAllListeners('connection.update');
    oldSock.ev.removeAllListeners('creds.update');
    oldSock.ev.removeAllListeners('messages.upsert');
    oldSock.ev.removeAllListeners('messaging-history.set');
    oldSock.ev.removeAllListeners('contacts.upsert');
    oldSock.ev.removeAllListeners('contacts.update');
    oldSock.ev.removeAllListeners('chats.upsert');
    oldSock.ev.removeAllListeners('lid-mapping.update');
    oldSock.end(undefined);
  } catch {
    // Ignore close errors
  }
}

function safeMediaDiskId(rawId: string): string {
  return rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || 'unknown';
}

function getMediaDiskFilePath(cleanId: string, companyIdOverride?: string): string {
  const dir = path.join(DATA_DIR, 'media', companyIdOverride || paths.companyId);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${safeMediaDiskId(cleanId)}.json`);
}

function getRawMediaMetaDiskPath(cleanId: string, companyIdOverride?: string): string {
  const dir = path.join(DATA_DIR, 'media_meta', companyIdOverride || paths.companyId);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${safeMediaDiskId(cleanId)}.json`);
}

async function ensurePostgresReadyIfConfigured(): Promise<void> {
  if (hasPostgresConfig() && !isPostgresReady()) {
    try {
      await initPostgresStore();
    } catch {
      // Ignore init error; fallback to disk
    }
  }
}

function normalizeMediaKeyToBuffer(rawKey: unknown): Buffer | undefined {
  if (!rawKey) return undefined;
  if (Buffer.isBuffer(rawKey)) return rawKey;
  if (rawKey instanceof Uint8Array) return Buffer.from(rawKey);
  if (typeof rawKey === 'string' && rawKey.trim()) {
    return Buffer.from(rawKey, 'base64');
  }
  if (
    typeof rawKey === 'object' &&
    rawKey !== null &&
    Array.isArray((rawKey as { data?: unknown }).data)
  ) {
    return Buffer.from((rawKey as { data: number[] }).data);
  }
  if (typeof rawKey === 'object' && rawKey !== null) {
    const numericKeys = Object.keys(rawKey).filter((k) => /^\d+$/.test(k));
    if (numericKeys.length >= 16) {
      numericKeys.sort((a, b) => Number(a) - Number(b));
      const arr = numericKeys.map((k) => Number((rawKey as Record<string, unknown>)[k]) || 0);
      return Buffer.from(arr);
    }
  }
  return undefined;
}

function unwrapBaileysMessageContent(rawMessage: any): any {
  let message = rawMessage;
  let depth = 0;
  while (depth < 10 && message) {
    if (message.ephemeralMessage?.message) {
      message = message.ephemeralMessage.message;
    } else if (message.viewOnceMessage?.message) {
      message = message.viewOnceMessage.message;
    } else if (message.viewOnceMessageV2?.message) {
      message = message.viewOnceMessageV2.message;
    } else if (message.viewOnceMessageV2Extension?.message) {
      message = message.viewOnceMessageV2Extension.message;
    } else if (message.documentWithCaptionMessage?.message) {
      message = message.documentWithCaptionMessage.message;
    } else if (message.deviceSentMessage?.message) {
      message = message.deviceSentMessage.message;
    } else if (message.groupMentionedMessage?.message) {
      message = message.groupMentionedMessage.message;
    } else if (message.lottieStickerMessage?.message) {
      message = message.lottieStickerMessage.message;
    } else if (message.botInvokeMessage?.message) {
      message = message.botInvokeMessage.message;
    } else if (message.editedMessage?.message?.protocolMessage?.editedMessage) {
      message = message.editedMessage.message.protocolMessage.editedMessage;
    } else if (message.editedMessage?.message) {
      message = message.editedMessage.message;
    } else if (message.protocolMessage?.editedMessage) {
      message = message.protocolMessage.editedMessage;
    } else if (message.associatedChildMessage?.message) {
      message = message.associatedChildMessage.message;
    } else {
      break;
    }
    depth++;
  }
  return message;
}

function extractMediaDescriptorFromMessage(msg: any): {
  unwrappedMessage: any;
  mediaObj: any;
  mediaType: MediaType;
  crmType: 'image' | 'video' | 'audio' | 'pdf';
  mimetype: string;
  fileName?: string;
  caption?: string;
  seconds?: number;
  isSticker?: boolean;
} | null {
  const message = unwrapBaileysMessageContent(msg?.message);
  if (!message) return null;

  const imageObj =
    message.imageMessage ||
    message.interactiveMessage?.header?.imageMessage ||
    message.templateMessage?.hydratedTemplate?.imageMessage;
  if (imageObj) {
    return {
      unwrappedMessage: message.imageMessage ? message : { imageMessage: imageObj },
      mediaObj: imageObj,
      mediaType: 'image',
      crmType: 'image',
      mimetype: (imageObj.mimetype || 'image/jpeg').split(';')[0].trim() || 'image/jpeg',
      caption: imageObj.caption || undefined,
    };
  }
  const videoObj =
    message.videoMessage ||
    message.ptvMessage ||
    message.interactiveMessage?.header?.videoMessage ||
    message.templateMessage?.hydratedTemplate?.videoMessage;
  if (videoObj) {
    return {
      unwrappedMessage:
        message.videoMessage || message.ptvMessage ? message : { videoMessage: videoObj },
      mediaObj: videoObj,
      mediaType: message.ptvMessage ? 'ptv' : 'video',
      crmType: 'video',
      mimetype: (videoObj.mimetype || 'video/mp4').split(';')[0].trim() || 'video/mp4',
      caption: videoObj.caption || undefined,
      seconds: typeof videoObj.seconds === 'number' ? videoObj.seconds : undefined,
    };
  }
  if (message.audioMessage) {
    const aud = message.audioMessage;
    return {
      unwrappedMessage: message,
      mediaObj: aud,
      mediaType: 'audio',
      crmType: 'audio',
      mimetype: (aud.mimetype || 'audio/ogg').split(';')[0].trim() || 'audio/ogg',
      seconds: typeof aud.seconds === 'number' ? aud.seconds : undefined,
    };
  }
  const docObj =
    message.documentMessage ||
    message.interactiveMessage?.header?.documentMessage ||
    message.templateMessage?.hydratedTemplate?.documentMessage;
  if (docObj) {
    const fileName = docObj.fileName || docObj.title || 'documento.pdf';
    const mimetype =
      (docObj.mimetype || 'application/pdf').split(';')[0].trim() || 'application/pdf';
    const crmType: 'image' | 'video' | 'audio' | 'pdf' = mimetype.startsWith('image/')
      ? 'image'
      : mimetype.startsWith('video/')
      ? 'video'
      : mimetype.startsWith('audio/')
      ? 'audio'
      : 'pdf';
    return {
      unwrappedMessage: message.documentMessage ? message : { documentMessage: docObj },
      mediaObj: docObj,
      mediaType: 'document',
      crmType,
      mimetype,
      fileName,
      caption: docObj.caption || undefined,
    };
  }
  if (message.stickerMessage) {
    const sticker = message.stickerMessage;
    return {
      unwrappedMessage: message,
      mediaObj: sticker,
      mediaType: 'sticker',
      crmType: 'image',
      mimetype: (sticker.mimetype || 'image/webp').split(';')[0].trim() || 'image/webp',
      isSticker: true,
    };
  }
  return null;
}

function buildMediaSummaryFromDescriptor(
  info: NonNullable<ReturnType<typeof extractMediaDescriptorFromMessage>>
): {
  type: 'image' | 'video' | 'audio' | 'pdf';
  text: string;
  duration?: string;
  fileName?: string;
} {
  if (info.isSticker) {
    return {
      type: 'image',
      text: '[Figurinha recebida]',
      fileName: 'figurinha.webp',
    };
  }
  if (info.mediaType === 'image') {
    return {
      type: 'image',
      text: info.caption ? `[Imagem] ${info.caption}` : '[Imagem recebida]',
    };
  }
  if (info.mediaType === 'video' || info.mediaType === 'ptv') {
    const secs = info.seconds;
    const duration = secs
      ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
      : undefined;
    return {
      type: 'video',
      text: info.caption ? `[Vídeo] ${info.caption}` : '[Vídeo recebido]',
      duration,
    };
  }
  if (info.mediaType === 'audio') {
    const secs = info.seconds;
    const duration = secs
      ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
      : '0:05';
    return {
      type: 'audio',
      text: '[Áudio recebido]',
      duration,
    };
  }
  const fileName = info.fileName || 'documento.pdf';
  if (info.crmType === 'image') {
    return {
      type: 'image',
      text: info.caption ? `[Imagem] ${info.caption}` : `[Imagem] ${fileName}`,
      fileName,
    };
  }
  if (info.crmType === 'video') {
    return {
      type: 'video',
      text: info.caption ? `[Vídeo] ${info.caption}` : `[Vídeo] ${fileName}`,
      fileName,
    };
  }
  if (info.crmType === 'audio') {
    return {
      type: 'audio',
      text: `[Áudio] ${fileName}`,
      fileName,
    };
  }
  return {
    type: 'pdf',
    text: info.caption ? `[Arquivo] ${fileName} — ${info.caption}` : `[Arquivo] ${fileName}`,
    fileName,
  };
}

async function saveRawMediaDescriptor(
  rawMsgId: string,
  msg: any,
  memoryOnly = false
): Promise<PersistedRawMediaDescriptor | null> {
  const cleanId = rawMsgId.replace(/^wa-in-/, '').trim();
  if (!cleanId) return null;
  const info = extractMediaDescriptorFromMessage(msg);
  if (!info) return null;
  const keyBuf = normalizeMediaKeyToBuffer(info.mediaObj?.mediaKey);
  if (!keyBuf && !info.mediaObj?.directPath && !info.mediaObj?.url) return null;

  const rawTs = msg?.messageTimestamp;
  const tsSec =
    typeof rawTs === 'number'
      ? rawTs
      : typeof rawTs === 'string'
      ? Number(rawTs)
      : rawTs && typeof rawTs === 'object' && typeof rawTs.low === 'number'
      ? rawTs.low
      : 0;

  const descriptor: PersistedRawMediaDescriptor = {
    msgId: cleanId,
    key: msg?.key ? { ...msg.key } : { id: cleanId },
    mediaType: info.mediaType,
    crmType: info.crmType,
    mimetype: info.mimetype,
    fileName: info.fileName,
    caption: info.caption,
    seconds: info.seconds,
    directPath: typeof info.mediaObj?.directPath === 'string' ? info.mediaObj.directPath : undefined,
    url: typeof info.mediaObj?.url === 'string' ? info.mediaObj.url : undefined,
    mediaKeyBase64: keyBuf ? keyBuf.toString('base64') : undefined,
    messageTimestamp: tsSec > 0 ? tsSec * 1000 : Date.now(),
    updatedAt: Date.now(),
  };

  rawMediaMetaStore.set(cleanId, descriptor);
  while (rawMediaMetaStore.size > 1000) {
    const oldest = rawMediaMetaStore.keys().next().value;
    if (oldest) rawMediaMetaStore.delete(oldest);
    else break;
  }

  if (memoryOnly || info.crmType === 'video' || info.mediaType === 'video' || info.mediaType === 'ptv') {
    return descriptor;
  }

  try {
    fs.writeFileSync(
      getRawMediaMetaDiskPath(cleanId),
      JSON.stringify(descriptor),
      'utf8'
    );
  } catch {
    // Ignore disk write error
  }

  await ensurePostgresReadyIfConfigured();
  if (isPostgresReady()) {
    await pgSetRecord(
      `wa_rawmsg:${paths.companyId}:${cleanId}`,
      descriptor,
      descriptor.updatedAt
    ).catch(() => {});
  }
  return descriptor;
}

async function loadRawMediaDescriptor(
  candidateIds: string[],
  candidateCompanyIds: string[]
): Promise<PersistedRawMediaDescriptor | null> {
  for (const cid of candidateIds) {
    const mem = rawMediaMetaStore.get(cid);
    if (mem) return mem;
  }
  for (const compId of candidateCompanyIds) {
    for (const cid of candidateIds) {
      try {
        const diskPath = getRawMediaMetaDiskPath(cid, compId);
        if (fs.existsSync(diskPath)) {
          const parsed = JSON.parse(
            fs.readFileSync(diskPath, 'utf8')
          ) as PersistedRawMediaDescriptor;
          if (parsed && (parsed.mediaKeyBase64 || parsed.directPath || parsed.url)) {
            rawMediaMetaStore.set(cid, parsed);
            return parsed;
          }
        }
      } catch {
        // Ignore disk read error
      }
    }
  }
  await ensurePostgresReadyIfConfigured();
  if (isPostgresReady()) {
    for (const compId of candidateCompanyIds) {
      for (const cid of candidateIds) {
        const pgRec = await pgGetRecord<PersistedRawMediaDescriptor>(
          `wa_rawmsg:${compId}:${cid}`
        );
        if (
          pgRec?.payload &&
          (pgRec.payload.mediaKeyBase64 || pgRec.payload.directPath || pgRec.payload.url)
        ) {
          rawMediaMetaStore.set(cid, pgRec.payload);
          return pgRec.payload;
        }
      }
    }
  }
  return null;
}

function buildReconstructedMessageFromDescriptor(desc: PersistedRawMediaDescriptor): any {
  const mediaKeyBuf = normalizeMediaKeyToBuffer(desc.mediaKeyBase64);
  const mediaObj: Record<string, unknown> = {
    mimetype: desc.mimetype,
    ...(desc.directPath ? { directPath: desc.directPath } : {}),
    ...(desc.url ? { url: desc.url } : {}),
    ...(mediaKeyBuf ? { mediaKey: mediaKeyBuf } : {}),
    ...(desc.fileName ? { fileName: desc.fileName } : {}),
    ...(desc.caption ? { caption: desc.caption } : {}),
    ...(typeof desc.seconds === 'number' ? { seconds: desc.seconds } : {}),
  };
  let message: Record<string, unknown>;
  if (desc.mediaType === 'image') {
    message = { imageMessage: mediaObj };
  } else if (desc.mediaType === 'ptv') {
    message = { ptvMessage: mediaObj };
  } else if (desc.mediaType === 'video') {
    message = { videoMessage: mediaObj };
  } else if (desc.mediaType === 'audio') {
    message = { audioMessage: mediaObj };
  } else if (desc.mediaType === 'sticker') {
    message = { stickerMessage: mediaObj };
  } else {
    message = { documentMessage: mediaObj };
  }
  return {
    key: desc.key || { id: desc.msgId },
    message,
    messageTimestamp: desc.messageTimestamp ? Math.floor(desc.messageTimestamp / 1000) : undefined,
  };
}

async function saveMessageMedia(
  rawMsgId: string,
  mediaUrl: string,
  fileName?: string,
  type?: string
): Promise<void> {
  if (!rawMsgId || !mediaUrl || !mediaUrl.startsWith('data:')) return;
  const cleanId = rawMsgId.replace(/^wa-in-/, '').trim();
  if (!cleanId) return;

  const isVideoMedia = type === 'video' || mediaUrl.startsWith('data:video/');
  // Never persist videos to disk or PostgreSQL (prevents database storage bloat)
  if (isVideoMedia) {
    if (mediaUrl.length <= 5_000_000) {
      const memEntry = { mediaUrl, fileName, type };
      mediaDataUrlStore.set(cleanId, memEntry);
      if (rawMsgId !== cleanId) mediaDataUrlStore.set(rawMsgId, memEntry);
      while (mediaDataUrlStore.size > 400) {
        const oldestKey = mediaDataUrlStore.keys().next().value;
        if (oldestKey) mediaDataUrlStore.delete(oldestKey);
        else break;
      }
    }
    return;
  }

  const entry = {
    mediaUrl,
    fileName,
    type,
  };

  mediaDataUrlStore.set(cleanId, entry);
  if (rawMsgId !== cleanId) {
    mediaDataUrlStore.set(rawMsgId, entry);
  }
  while (mediaDataUrlStore.size > 400) {
    const oldestKey = mediaDataUrlStore.keys().next().value;
    if (oldestKey) mediaDataUrlStore.delete(oldestKey);
    else break;
  }

  try {
    const filePath = getMediaDiskFilePath(cleanId);
    fs.writeFileSync(
      filePath,
      JSON.stringify({ ...entry, updatedAt: Date.now() }),
      'utf8'
    );
  } catch (err) {
    console.error('[Baileys] Failed to persist media to disk:', err);
  }

  // Persist non-video media (up to 6 MB encoded) to PostgreSQL in the background
  void (async () => {
    try {
      await ensurePostgresReadyIfConfigured();
      if (isPostgresReady() && mediaUrl.length <= 6_000_000) {
        await pgSetRecord(
          `wa_media:${paths.companyId}:${cleanId}`,
          {
            mediaUrl,
            fileName,
            type,
            updatedAt: Date.now(),
          },
          Date.now()
        );
      }
    } catch (err) {
      console.error('[Baileys] Failed to persist media to PostgreSQL:', err);
    }
  })();
}

const inFlightMediaDownloads = new Map<
  string,
  Promise<{ mediaUrl: string; fileName?: string; type?: string } | null>
>();

function startBackgroundMediaDownload(
  msgId: string,
  msg: any,
  info: NonNullable<ReturnType<typeof extractMediaDescriptorFromMessage>>,
  socket: WASocket | null
): Promise<{ mediaUrl: string; fileName?: string; type?: string } | null> {
  const cleanId = msgId.replace(/^wa-in-/, '').trim();
  const existing = inFlightMediaDownloads.get(cleanId);
  if (existing) return existing;

  const summary = buildMediaSummaryFromDescriptor(info);
  const promise = (async () => {
    try {
      const buffer = await downloadMediaBufferResilient(
        msg,
        info.unwrappedMessage,
        info.mediaObj,
        info.mediaType,
        socket
      );
      const dataUrl = `data:${info.mimetype};base64,${buffer.toString('base64')}`;
      await saveMessageMedia(cleanId, dataUrl, summary.fileName, summary.type);
      const queuedEntry = incomingQueue.find((i) => i.id === msgId || i.id === cleanId);
      if (queuedEntry) {
        const rawUrl = `/api/whatsapp/media-raw/${encodeURIComponent(
          paths.companyId
        )}/${encodeURIComponent(cleanId)}`;
        if (!queuedEntry.mediaUrl) {
          queuedEntry.mediaUrl = rawUrl;
          queuedEntry.queuedAt = getNextQueuedAt();
          schedulePersistContacts();
        }
      }
      return { mediaUrl: dataUrl, fileName: summary.fileName, type: summary.type };
    } catch {
      return null;
    } finally {
      inFlightMediaDownloads.delete(cleanId);
    }
  })();

  inFlightMediaDownloads.set(cleanId, promise);
  return promise;
}

function extractQuotedInfoFromMessage(
  msg: any,
  ownPhoneDigits: string
): IncomingWaMessage['quoted'] | undefined {
  let inner = msg?.message;
  if (!inner || typeof inner !== 'object') return undefined;
  for (let i = 0; i < 4; i++) {
    if (inner?.ephemeralMessage?.message) {
      inner = inner.ephemeralMessage.message;
    } else if (inner?.viewOnceMessage?.message) {
      inner = inner.viewOnceMessage.message;
    } else if (inner?.viewOnceMessageV2?.message) {
      inner = inner.viewOnceMessageV2.message;
    } else if (inner?.documentWithCaptionMessage?.message) {
      inner = inner.documentWithCaptionMessage.message;
    } else {
      break;
    }
  }
  const ctx =
    inner?.extendedTextMessage?.contextInfo ||
    inner?.imageMessage?.contextInfo ||
    inner?.videoMessage?.contextInfo ||
    inner?.audioMessage?.contextInfo ||
    inner?.documentMessage?.contextInfo ||
    inner?.stickerMessage?.contextInfo ||
    inner?.buttonsResponseMessage?.contextInfo ||
    inner?.listResponseMessage?.contextInfo;

  const stanzaId = typeof ctx?.stanzaId === 'string' ? ctx.stanzaId.trim() : '';
  if (!stanzaId) return undefined;

  const qm = ctx?.quotedMessage || {};
  let previewText =
    (typeof qm.conversation === 'string' && qm.conversation) ||
    (typeof qm.extendedTextMessage?.text === 'string' && qm.extendedTextMessage.text) ||
    (qm.imageMessage
      ? qm.imageMessage.caption
        ? `[Imagem] ${qm.imageMessage.caption}`
        : '[Imagem]'
      : '') ||
    (qm.videoMessage
      ? qm.videoMessage.caption
        ? `[Vídeo] ${qm.videoMessage.caption}`
        : '[Vídeo]'
      : '') ||
    (qm.audioMessage ? '[Áudio]' : '') ||
    (qm.documentMessage
      ? `[Arquivo] ${qm.documentMessage.fileName || 'documento'}`
      : '') ||
    (qm.stickerMessage ? '[Figurinha]' : '') ||
    'Mensagem citada';

  previewText = previewText.trim().slice(0, 240);
  const participant = typeof ctx?.participant === 'string' ? ctx.participant : undefined;
  const participantDigits = participant ? participant.split('@')[0]?.split(':')[0]?.replace(/\D/g, '') : '';
  const quotedFromMe = Boolean(ownPhoneDigits && participantDigits && participantDigits === ownPhoneDigits);

  return {
    stanzaId,
    text: previewText,
    fromMe: quotedFromMe || undefined,
    participant,
  };
}

async function processAndQueueMessage(
  msg: any,
  socket: WASocket,
  isHistorySync = false
): Promise<void> {
  const rawRemoteJid = msg.key?.remoteJid || '';
  if (!isIndividualJid(rawRemoteJid)) return;

  const resolved = await resolvePhoneFromJid(
    rawRemoteJid,
    msg.key?.remoteJidAlt,
    socket
  );

  const syncedContact = await upsertContactRecord({
    id: resolved.pnJid || rawRemoteJid,
    lid: resolved.lidJid,
    phoneNumber: resolved.pnDigits || undefined,
    notify: !msg.key?.fromMe ? msg.pushName || undefined : undefined,
    source: 'mensagem',
  });

  if (!msg.message) return;

  const msgId =
    msg.key?.id || `wa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  rawMessagesStore.set(msgId, msg);
  if (rawMessagesStore.size > 800) {
    const oldestKey = rawMessagesStore.keys().next().value;
    if (oldestKey) rawMessagesStore.delete(oldestKey);
  }

  // Always store raw media descriptor (in-memory during bulk history sync to avoid disk/PG storms, persisted for live messages)
  const mediaInfo = extractMediaDescriptorFromMessage(msg);
  if (mediaInfo) {
    void saveRawMediaDescriptor(msgId, msg, isHistorySync).catch(() => {});
  }

  const isFromMe = Boolean(msg.key?.fromMe);
  if (isFromMe && (!isHistorySync || crmSentMessageIds.has(msgId))) {
    // Outbound messages sent by the CRM (even when echoed by Baileys as 'append' or history sync)
    // are already added locally by the CRM send flow; cache media silently without re-queuing.
    if (mediaInfo && !mediaDataUrlStore.has(msgId)) {
      void startBackgroundMediaDownload(msgId, msg, mediaInfo, socket);
    }
    return;
  }

  let details: {
    type: 'text' | 'image' | 'video' | 'audio' | 'pdf';
    text: string;
    mediaUrl?: string;
    duration?: string;
    fileName?: string;
  };
  let queuedMediaUrl: string | undefined;

  if (mediaInfo) {
    const summary = buildMediaSummaryFromDescriptor(mediaInfo);
    if (!isHistorySync) {
      const dlPromise = startBackgroundMediaDownload(msgId, msg, mediaInfo, socket);
      // Give live direct download up to 4.5s so normal photos/PDFs arrive already cached;
      // if CDN is slow or needs reupload, NEVER block the message — queue immediately and let media-raw await dlPromise!
      await Promise.race([
        dlPromise,
        new Promise<void>((resolve) => setTimeout(resolve, 4500)),
      ]);
    }
    // For historical sync messages, raw media descriptor is already persisted above and will be
    // downloaded lazily on demand when the user views/downloads that attachment — never stall history batches!
    queuedMediaUrl = `/api/whatsapp/media-raw/${encodeURIComponent(
      paths.companyId
    )}/${encodeURIComponent(msgId)}`;
    details = {
      type: summary.type,
      text: summary.text,
      duration: summary.duration,
      fileName: summary.fileName,
      mediaUrl: queuedMediaUrl,
    };
  } else {
    details = await extractMessageDetails(msg, socket);
    if (!details.text) return;
  }

  const displayName =
    syncedContact?.name && !isPlaceholderName(syncedContact.name, resolved.phone)
      ? syncedContact.name
      : msg.pushName || resolved.phone;

  const rawTs = msg.messageTimestamp;
  const tsSec =
    typeof rawTs === 'number'
      ? rawTs
      : typeof rawTs === 'string'
      ? Number(rawTs)
      : rawTs && typeof rawTs === 'object' && typeof rawTs.low === 'number'
      ? rawTs.low
      : 0;
  const msgTimestamp = tsSec > 0 ? tsSec * 1000 : Date.now();

  // Persist exact oldest WhatsApp anchor per chat (exact millisecond timestamp + exact rawRemoteJid)
  if (
    msg.key?.id &&
    msg.key.id.length >= 8 &&
    !/^(msg-|m-|wa-\d{13}-)/i.test(msg.key.id) &&
    tsSec > 0
  ) {
    const anchorChatKey =
      extractDigits(resolved.pnJid || rawRemoteJid) || rawRemoteJid;
    const prevAnchor = chatAnchorsStore.get(anchorChatKey);
    if (!prevAnchor || msgTimestamp < prevAnchor.oldestTimestampMs) {
      chatAnchorsStore.set(anchorChatKey, {
        remoteJid: resolved.pnJid || rawRemoteJid,
        rawRemoteJid,
        oldestMsgId: msg.key.id,
        fromMe: isFromMe,
        oldestTimestampMs: msgTimestamp,
      });
    }
  }

  const ownDigits = (
    socket.user?.id?.split('@')[0]?.split(':')[0] ||
    state.phoneNumber ||
    ''
  ).replace(/\D/g, '');
  const quotedInfo = extractQuotedInfoFromMessage(msg, ownDigits);

  const item: IncomingWaMessage = {
    id: msgId,
    remoteJid: resolved.pnJid || rawRemoteJid,
    rawRemoteJid,
    replyJid: resolved.replyJid,
    lidJid: resolved.lidJid,
    phone: resolved.phone,
    pushName: displayName,
    text: details.text,
    type: details.type,
    mediaUrl: queuedMediaUrl,
    duration: details.duration,
    fileName: details.fileName,
    fromMe: isFromMe || undefined,
    participant: typeof msg.key?.participant === 'string' ? msg.key.participant : undefined,
    quoted: quotedInfo,
    timestamp: msgTimestamp,
    // Always assign a monotonic arrival timestamp so newly arrived PDO history sync
    // messages are never skipped by the browser's `since` polling cursor.
    queuedAt: getNextQueuedAt(),
    isHistorySync: isHistorySync || undefined,
  };

  const existingInQueue = incomingQueue.find((i) => i.id === item.id);
  if (!existingInQueue) {
    incomingQueue.push(item);
    if (incomingQueue.length > MAX_INCOMING_QUEUE) {
      incomingQueue.shift();
    }
    schedulePersistContacts();
  } else if (!existingInQueue.mediaUrl && item.mediaUrl) {
    existingInQueue.mediaUrl = item.mediaUrl;
    existingInQueue.fileName = item.fileName || existingInQueue.fileName;
    existingInQueue.queuedAt = getNextQueuedAt();
    schedulePersistContacts();
  }
  if (isHistorySync) {
    historyMessagesReceivedCount += 1;
  } else {
    state.messagesToday += 1;
  }
  state.lastSync = formatNowBr();
}

async function readStreamToBuffer(
  stream: AsyncIterable<Buffer | Uint8Array>,
  timeoutMs = 18000
): Promise<Buffer> {
  const collect = async (): Promise<Buffer> => {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  };
  return Promise.race([
    collect(),
    new Promise<Buffer>((_, reject) =>
      setTimeout(() => reject(new Error('Media stream read timeout')), timeoutMs)
    ),
  ]);
}

async function downloadMediaBufferResilient(
  msg: any,
  unwrappedMessage: any,
  mediaObj: any,
  mediaType: MediaType,
  sockInstance: WASocket | null
): Promise<Buffer> {
  const msgId = String(msg?.key?.id || 'unknown');
  const keyBuf = normalizeMediaKeyToBuffer(mediaObj?.mediaKey);
  const directPath =
    typeof mediaObj?.directPath === 'string' && mediaObj.directPath.trim()
      ? mediaObj.directPath.trim()
      : undefined;
  const url =
    typeof mediaObj?.url === 'string' && mediaObj.url.trim()
      ? mediaObj.url.trim()
      : undefined;

  const tryDirectContent = async (
    target: { mediaKey?: Buffer; directPath?: string; url?: string },
    mType: MediaType,
    host?: string
  ): Promise<Buffer> => {
    if (!target.mediaKey) {
      throw new Error('mediaKey ausente na mensagem');
    }
    if (!target.directPath && !target.url) {
      throw new Error('directPath e url ausentes na mensagem');
    }
    const stream = await Promise.race([
      downloadContentFromMessage(
        {
          mediaKey: target.mediaKey,
          directPath: target.directPath,
          url: target.url,
        },
        mType,
        host ? { host } : {}
      ),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Media download connect timeout')), 15000)
      ),
    ]);
    const buf = await readStreamToBuffer(stream, 20000);
    if (!buf || buf.length === 0) {
      throw new Error('Arquivo baixado vazio (0 bytes)');
    }
    return buf;
  };

  const errors: string[] = [];
  const formatErr = (e: any): string => {
    const code = e?.output?.statusCode ?? e?.status ?? '';
    const message = e?.message || String(e);
    return code ? `${code}:${message}` : message;
  };

  // Attempt 1: Direct download via downloadContentFromMessage (works even without `url`, bypasses Baileys v7.1.1 bug!)
  try {
    return await tryDirectContent({ mediaKey: keyBuf, directPath, url }, mediaType);
  } catch (err) {
    errors.push(`direct:${formatErr(err)}`);
  }

  // Attempt 2: If `url` is present alongside `directPath`, try `url` directly (preserves signed query params if directPath lacked them)
  if (url && directPath) {
    try {
      return await tryDirectContent({ mediaKey: keyBuf, url }, mediaType);
    } catch (err) {
      errors.push(`urlOnly:${formatErr(err)}`);
    }
  }

  // Attempt 3: Use socket's assigned media shard (`media_conn` host) after refreshing media conn if needed
  let sockHost: string | undefined;
  if (sockInstance) {
    try {
      const anySock = sockInstance as any;
      if (typeof anySock.refreshMediaConn === 'function') {
        await anySock.refreshMediaConn(false).catch(() => {});
      }
      if (typeof anySock.getMediaHost === 'function') {
        sockHost = anySock.getMediaHost() || undefined;
      }
      if (sockHost) {
        return await tryDirectContent(
          { mediaKey: keyBuf, directPath, url },
          mediaType,
          sockHost
        );
      }
    } catch (err) {
      errors.push(`sockHost(${sockHost || 'none'}):${formatErr(err)}`);
    }
  }

  // Attempt 4: Explicitly trigger WhatsApp reupload (fixes Baileys v7.1.1 bug where Boom output.statusCode 404/410 wasn't caught!)
  if (sockInstance && typeof sockInstance.updateMediaMessage === 'function' && msg?.key?.remoteJid) {
    try {
      const refreshedMsg = await Promise.race([
        sockInstance.updateMediaMessage({ key: msg.key, message: unwrappedMessage }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('updateMediaMessage timeout')), 12000)
        ),
      ]);
      const refreshedInfo = extractMediaDescriptorFromMessage(refreshedMsg);
      if (refreshedInfo) {
        const refreshedKey = normalizeMediaKeyToBuffer(refreshedInfo.mediaObj?.mediaKey) || keyBuf;
        const refreshedDirectPath =
          typeof refreshedInfo.mediaObj?.directPath === 'string'
            ? refreshedInfo.mediaObj.directPath
            : directPath;
        const refreshedUrl =
          typeof refreshedInfo.mediaObj?.url === 'string'
            ? refreshedInfo.mediaObj.url
            : url;
        // Persist updated descriptor so future fetches also have fresh paths
        void saveRawMediaDescriptor(msgId, refreshedMsg);
        try {
          return await tryDirectContent(
            {
              mediaKey: refreshedKey,
              directPath: refreshedDirectPath,
              url: refreshedUrl,
            },
            refreshedInfo.mediaType
          );
        } catch (errA) {
          errors.push(`reuploadDirect:${formatErr(errA)}`);
          if (sockHost) {
            return await tryDirectContent(
              {
                mediaKey: refreshedKey,
                directPath: refreshedDirectPath,
                url: refreshedUrl,
              },
              refreshedInfo.mediaType,
              sockHost
            );
          }
          throw errA;
        }
      }
    } catch (err) {
      errors.push(`reupload:${formatErr(err)}`);
    }
  }

  // Attempt 5: Baileys socket/standalone downloadMediaMessage fallback
  try {
    const safeReupload = (update: any) => {
      if (sockInstance && typeof sockInstance.updateMediaMessage === 'function') {
        return sockInstance.updateMediaMessage(update);
      }
      return Promise.reject(new Error('Socket unavailable for reupload'));
    };
    const anySock = sockInstance as any;
    const dlFn =
      anySock && typeof anySock.downloadMediaMessage === 'function'
        ? () =>
            anySock.downloadMediaMessage(
              { key: msg.key, message: unwrappedMessage },
              'buffer',
              {},
              { logger, reuploadRequest: safeReupload }
            )
        : () =>
            downloadMediaMessage(
              { key: msg.key, message: unwrappedMessage },
              'buffer',
              {},
              { logger, reuploadRequest: safeReupload }
            );
    const buf = (await Promise.race([
      dlFn(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('downloadMediaMessage fallback timeout')), 15000)
      ),
    ])) as Buffer;
    if (buf && buf.length > 0) return buf;
  } catch (err) {
    errors.push(`fallback:${formatErr(err)}`);
  }

  const combinedErr = errors.join(' | ');
  lastMediaError = { msgId, error: combinedErr, at: Date.now() };
  console.error(`[Baileys][${paths.companyId}] Failed all media download attempts for ${msgId}:`, combinedErr);
  throw new Error(combinedErr || 'Falha ao baixar mídia do WhatsApp');
}

async function extractMessageDetails(
  msg: any,
  sockInstance: WASocket | null
): Promise<{
  type: 'text' | 'image' | 'video' | 'audio' | 'pdf';
  text: string;
  mediaUrl?: string;
  duration?: string;
  fileName?: string;
}> {
  const message = unwrapBaileysMessageContent(msg?.message);
  if (!message) return { type: 'text', text: '' };

  // ALWAYS check media BEFORE conversation/extendedText so an empty protobuf `conversation: ""` never drops photos/PDFs!
  const info = extractMediaDescriptorFromMessage(msg);
  if (info) {
    const summary = buildMediaSummaryFromDescriptor(info);
    let mediaUrl: string | undefined;
    try {
      const buffer = await downloadMediaBufferResilient(
        msg,
        info.unwrappedMessage,
        info.mediaObj,
        info.mediaType,
        sockInstance
      );
      mediaUrl = `data:${info.mimetype};base64,${buffer.toString('base64')}`;
    } catch {
      // Error already logged inside downloadMediaBufferResilient
    }
    return {
      ...summary,
      mediaUrl,
    };
  }

  if (typeof message.conversation === 'string' && message.conversation.trim()) {
    return { type: 'text', text: message.conversation };
  }
  const ext = message.extendedTextMessage as { text?: string } | undefined;
  if (ext?.text && ext.text.trim()) {
    return { type: 'text', text: ext.text };
  }
  if (message.contactMessage?.displayName) {
    return { type: 'text', text: `[Contato] ${message.contactMessage.displayName}` };
  }
  if (message.locationMessage) {
    const loc = message.locationMessage;
    const locLabel = loc.name || loc.address || `${loc.degreesLatitude}, ${loc.degreesLongitude}`;
    return { type: 'text', text: `[Localização] ${locLabel}` };
  }
  return { type: 'text', text: '' };
}

async function getOrDownloadMessageMedia(
  rawMsgId: string,
  options?: { remoteJid?: string; phone?: string; timestamp?: number }
): Promise<{
  mediaUrl: string;
  fileName?: string;
  type?: string;
} | null> {
  const exactId = rawMsgId.replace(/^wa-in-/, '').trim();
  const cleanId = exactId.replace(/^wa-/, '').trim();
  if (!cleanId && !exactId) return null;

  const candidateIds = Array.from(new Set([exactId, cleanId, rawMsgId].filter(Boolean)));
  // Strict multi-tenant isolation:
  // - LAEMA and all normal client companies ONLY look up media belonging to their own companyId.
  // - LS Guarato LTDA ('ls_guarato') may also read its own historical pre-migration keys ('dedetimax' / legacy 'laema') by exact WhatsApp msgId.
  const candidateCompanyIds =
    paths.companyId === LS_GUARATO_COMPANY_ID
      ? [LS_GUARATO_COMPANY_ID, 'dedetimax', DEFAULT_COMPANY_ID]
      : [paths.companyId];

  // 0. If a background download is already in progress for this message, await it first
  for (const cid of candidateIds) {
    const pending = inFlightMediaDownloads.get(cid);
    if (pending) {
      const done = await pending.catch(() => null);
      if (done?.mediaUrl && done.mediaUrl.startsWith('data:')) {
        return done;
      }
    }
  }

  // 1. Check in-memory mediaDataUrlStore
  for (const cid of candidateIds) {
    const cachedMem = mediaDataUrlStore.get(cid);
    if (cachedMem?.mediaUrl && cachedMem.mediaUrl.startsWith('data:')) {
      return cachedMem;
    }
  }

  // 2. Check incomingQueue
  const fromQueue = incomingQueue.find((m) => candidateIds.includes(m.id));
  if (fromQueue?.mediaUrl && fromQueue.mediaUrl.startsWith('data:')) {
    const entry = {
      mediaUrl: fromQueue.mediaUrl,
      fileName: fromQueue.fileName,
      type: fromQueue.type,
    };
    mediaDataUrlStore.set(exactId, entry);
    return entry;
  }

  // 3. Check local disk media store (primary tenant + legacy fallback tenants)
  try {
    for (const compId of candidateCompanyIds) {
      for (const candidate of candidateIds) {
        const diskPath = getMediaDiskFilePath(candidate, compId);
        if (fs.existsSync(diskPath)) {
          const parsed = JSON.parse(fs.readFileSync(diskPath, 'utf8')) as {
            mediaUrl?: string;
            fileName?: string;
            type?: string;
          };
          if (parsed?.mediaUrl && parsed.mediaUrl.startsWith('data:')) {
            const entry = {
              mediaUrl: parsed.mediaUrl,
              fileName: parsed.fileName,
              type: parsed.type,
            };
            mediaDataUrlStore.set(exactId, entry);
            return entry;
          }
        }
      }
    }
  } catch {
    // Ignore disk read error
  }

  // 4. Check PostgreSQL dedicated media table (ensure PG initialized first!)
  await ensurePostgresReadyIfConfigured();
  if (isPostgresReady()) {
    for (const compId of candidateCompanyIds) {
      for (const candidate of candidateIds) {
        const pgRec = await pgGetRecord<{
          mediaUrl?: string;
          fileName?: string;
          type?: string;
        }>(`wa_media:${compId}:${candidate}`);
        if (pgRec?.payload?.mediaUrl && pgRec.payload.mediaUrl.startsWith('data:')) {
          const entry = {
            mediaUrl: pgRec.payload.mediaUrl,
            fileName: pgRec.payload.fileName,
            type: pgRec.payload.type,
          };
          mediaDataUrlStore.set(exactId, entry);
          return entry;
        }
      }
    }
  }

  // 5. On-demand live re-download from raw Baileys WAMessage if still in memory
  let rawMsg: any;
  for (const cid of candidateIds) {
    rawMsg = rawMessagesStore.get(cid);
    if (rawMsg) break;
  }
  if (rawMsg) {
    const details = await extractMessageDetails(rawMsg, sock);
    if (details.mediaUrl) {
      const entry = {
        mediaUrl: details.mediaUrl,
        fileName: details.fileName,
        type: details.type,
      };
      await saveMessageMedia(exactId, details.mediaUrl, details.fileName, details.type);
      return entry;
    }
  }

  // 6. On-demand re-download from persisted raw media descriptor (disk + PostgreSQL `wa_rawmsg`)
  const savedDesc = await loadRawMediaDescriptor(candidateIds, candidateCompanyIds);
  if (savedDesc) {
    const reconstructed = buildReconstructedMessageFromDescriptor(savedDesc);
    const details = await extractMessageDetails(reconstructed, sock);
    if (details.mediaUrl) {
      const entry = {
        mediaUrl: details.mediaUrl,
        fileName: details.fileName || savedDesc.fileName,
        type: details.type || savedDesc.crmType,
      };
      await saveMessageMedia(exactId, details.mediaUrl, entry.fileName, entry.type);
      return entry;
    }
  }

  // 7. Live on-demand recovery from WhatsApp phone via requestPlaceholderResend / fetchMessageHistory
  if (sock && state.status === 'connected' && exactId && !exactId.startsWith('m-')) {
    let targetJid =
      options?.remoteJid && options.remoteJid.includes('@')
        ? options.remoteJid.trim()
        : '';
    if (!targetJid && options?.phone) {
      const digits = extractDigits(options.phone);
      if (digits.length >= 10) {
        const matchedContact = Array.from(contactsStore.values()).find(
          (c) => extractDigits(c.phone || c.jid).endsWith(digits.slice(-8))
        );
        targetJid = matchedContact?.jid || `${digits.startsWith('55') ? digits : `55${digits}`}@s.whatsapp.net`;
      }
    }
    if (!targetJid && fromQueue?.remoteJid) {
      targetJid = fromQueue.remoteJid;
    }

    if (targetJid) {
      const dedupeKey = `${targetJid}:${exactId}`;
      const lastAttempt = recentHistoryRecoveries.get(dedupeKey) || 0;
      if (Date.now() - lastAttempt > 15_000) {
        recentHistoryRecoveries.set(dedupeKey, Date.now());
        try {
          const anySock = sock as any;
          const anchorTs =
            typeof options?.timestamp === 'number' && options.timestamp > 0
              ? options.timestamp + 60_000
              : Date.now();
          if (typeof anySock.requestPlaceholderResend === 'function') {
            await anySock
              .requestPlaceholderResend({
                remoteJid: targetJid,
                id: exactId,
                fromMe: false,
              })
              .catch(() => {});
          }
          if (typeof anySock.fetchMessageHistory === 'function') {
            await anySock
              .fetchMessageHistory(
                25,
                { remoteJid: targetJid, id: exactId, fromMe: false },
                anchorTs
              )
              .catch(() => {});
          }
        } catch {
          // Ignore peer history request errors
        }

        // Wait up to 4.5s for phone to push message via messaging-history.set / messages.upsert
        const deadline = Date.now() + 4500;
        while (Date.now() < deadline) {
          for (const cid of candidateIds) {
            const foundMem = mediaDataUrlStore.get(cid);
            if (foundMem?.mediaUrl && foundMem.mediaUrl.startsWith('data:')) {
              return foundMem;
            }
            const arrivedRaw = rawMessagesStore.get(cid);
            if (arrivedRaw) {
              const details = await extractMessageDetails(arrivedRaw, sock);
              if (details.mediaUrl) {
                const entry = {
                  mediaUrl: details.mediaUrl,
                  fileName: details.fileName,
                  type: details.type,
                };
                await saveMessageMedia(exactId, details.mediaUrl, details.fileName, details.type);
                return entry;
              }
            }
          }
          await new Promise((r) => setTimeout(r, 300));
        }
      }
    }
  }

  return null;
}

function getMediaDiagnostics() {
  return {
    companyId: paths.companyId,
    waStatus: state.status,
    postgresReady: isPostgresReady(),
    mediaInMemory: mediaDataUrlStore.size,
    rawMsgsInMemory: rawMessagesStore.size,
    rawDescriptorsInMemory: rawMediaMetaStore.size,
    lastMediaError,
  };
}

async function startBaileysSession(forceFresh = false): Promise<void> {
  if (isStarting) return;
  isStarting = true;
  manualDisconnect = false;
  clearReconnectTimer();

  try {
    closeActiveSocket();

    if (forceFresh) {
      removeAuthDir();
      removeDataDir();
      contactsStore.clear();
      lidToPnMap.clear();
      state.contactsCount = 0;
      initialAppStateSynced = false;
    }

    fs.mkdirSync(AUTH_DIR, { recursive: true });
    fs.mkdirSync(DATA_DIR, { recursive: true });

    state.status = 'connecting';
    state.lastError = null;
    if (forceFresh) {
      state.qrDataUrl = null;
      state.qrUpdatedAt = null;
      state.phoneNumber = null;
      state.pushName = null;
    }

    const { state: authState, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const origKeysSet = authState.keys.set.bind(authState.keys);
    authState.keys.set = async (data) => {
      await origKeysSet(data);
      schedulePersistAuthDirToPostgres();
    };

    let version: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      version = undefined;
    }

    const socket = makeWASocket({
      version,
      logger,
      auth: {
        creds: authState.creds,
        keys: makeCacheableSignalKeyStore(authState.keys, logger),
      },
      // Keep Browsers.ubuntu('Laema CRM') — WhatsApp servers reject WebSubPlatform.DARWIN ('Mac OS'/'Desktop') with 428.
      // syncFullHistory: true sets requireFullSync: true and shouldSyncHistoryMessage: () => true accepts FULL history batches.
      browser: Browsers.ubuntu('Laema CRM'),
      syncFullHistory: true,
      shouldSyncHistoryMessage: () => true,
      markOnlineOnConnect: true,
      generateHighQualityLinkPreview: false,
      connectTimeoutMs: 45_000,
    });

    sock = socket;

    socket.ev.on('creds.update', async () => {
      try {
        await saveCreds();
        schedulePersistAuthDirToPostgres();
      } catch (err) {
        console.error('[Baileys] Error saving creds:', err);
      }
    });

    socket.ev.on('lid-mapping.update', ({ lid, pn }) => {
      registerLidPnPair(lid, pn);
    });

    socket.ev.on('messaging-history.set', async ({ contacts, chats, messages, lidPnMappings }) => {
      if (Array.isArray(lidPnMappings)) {
        for (const pair of lidPnMappings) {
          registerLidPnPair(pair.lid, pair.pn);
        }
      }
      if (Array.isArray(contacts) && contacts.length > 0) {
        await ingestBaileysContacts(contacts, 'agenda');
      }
      if (Array.isArray(chats) && chats.length > 0) {
        for (const ch of chats) {
          if (!ch?.id || !isIndividualJid(ch.id)) continue;
          await upsertContactRecord({
            id: ch.id,
            name: ch.name || undefined,
            source: 'chat',
          });
        }
      }
      if (Array.isArray(messages) && messages.length > 0) {
        // Keep the newest 1500 messages per history chunk and yield to the event loop
        // every 20 messages so HTTP requests (login, workspace, status) stay 100% responsive.
        const chunkToProcess =
          messages.length > 1500 ? messages.slice(-1500) : messages;
        for (let i = 0; i < chunkToProcess.length; i += 1) {
          try {
            await processAndQueueMessage(chunkToProcess[i], socket, true);
          } catch (err) {
            console.error(`[Baileys][${paths.companyId}] Error processing history message:`, err);
          }
          if (i > 0 && i % 20 === 0) {
            await new Promise<void>((resolve) => setImmediate(resolve));
          }
        }
      }
      state.lastSync = formatNowBr();
      schedulePersistAuthDirToPostgres();
    });

    socket.ev.on('contacts.upsert', async (contacts) => {
      await ingestBaileysContacts(contacts, 'agenda');
      state.lastSync = formatNowBr();
    });

    socket.ev.on('contacts.update', async (updates) => {
      await ingestBaileysContacts(updates, 'agenda');
    });

    socket.ev.on('chats.upsert', async (chats) => {
      for (const ch of chats) {
        if (!ch?.id || !isIndividualJid(ch.id)) continue;
        await upsertContactRecord({
          id: ch.id,
          name: ch.name || undefined,
          source: 'chat',
        });
      }
    });

    socket.ev.on('connection.update', async (update) => {
      if (sock !== socket) return;

      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          const dataUrl = await QRCode.toDataURL(qr, {
            width: 320,
            margin: 2,
            errorCorrectionLevel: 'M',
            color: {
              dark: '#0F172A',
              light: '#FFFFFF',
            },
          });
          state.status = 'qr';
          state.qrDataUrl = dataUrl;
          state.qrUpdatedAt = Date.now();
          state.lastError = null;
          reconnectAttempts = 0;
        } catch (err) {
          console.error('[Baileys] Failed to render QR Data URL:', err);
          state.status = 'error';
          state.lastError = 'Não foi possível renderizar a imagem do QR Code.';
        }
      }

      if (connection === 'open') {
        reconnectAttempts = 0;
        state.status = 'connected';
        state.qrDataUrl = null;
        state.qrUpdatedAt = null;
        state.lastError = null;
        state.lastSync = formatNowBr();
        // Clear any negative avatar cache entries on reconnect so photos fetch fresh immediately
        for (const [k, entry] of avatarCache.entries()) {
          if (entry.notFound) avatarCache.delete(k);
        }
        schedulePersistAuthDirToPostgres();
        if (socket.user?.id) {
          const connectedPhone = formatBrPhone(socket.user.id);
          if (lastOwnerPhone && lastOwnerPhone !== connectedPhone) {
            // Connected a different WhatsApp number — clear old number's contacts!
            contactsStore.clear();
            lidToPnMap.clear();
            state.contactsCount = 0;
            initialAppStateSynced = false;
            try {
              if (fs.existsSync(CONTACTS_FILE)) {
                fs.rmSync(CONTACTS_FILE, { force: true });
              }
            } catch {}
          }
          lastOwnerPhone = connectedPhone;
          state.phoneNumber = connectedPhone;
        }
        if (socket.user?.name) {
          state.pushName = socket.user.name;
        }
        state.deviceLabel = socket.user?.name
          ? `${socket.user.name} · Baileys`
          : 'WhatsApp Web (Baileys)';

        // Automatically sync address book contacts once after connecting if store is empty
        if (!initialAppStateSynced && contactsStore.size === 0) {
          initialAppStateSynced = true;
          setTimeout(() => {
            if (sock === socket && state.status === 'connected') {
              void triggerAppStateContactSync(socket, true);
            }
          }, 1500);
        }

        // Dispatch any scheduled follow-ups that became due while disconnected
        setTimeout(() => {
          if (sock === socket && state.status === 'connected') {
            void processDueFollowUps();
          }
        }, 2000);
      }

      if (connection === 'close') {
        const statusCode = (
          lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
        )?.output?.statusCode;

        if (manualDisconnect) {
          state.status = 'disconnected';
          state.qrDataUrl = null;
          state.qrUpdatedAt = null;
          return;
        }

        // Only wipe credentials if the user explicitly unlinked the device on their phone (401 loggedOut).
        // Do NOT wipe auth on badSession (500) or connectionReplaced (440), which can occur briefly during Railway rolling deploys!
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;

        const isConnectionReplaced = statusCode === DisconnectReason.connectionReplaced;

        const isRestartRequired =
          statusCode === DisconnectReason.restartRequired ||
          statusCode === DisconnectReason.badSession;

        if (isLoggedOut) {
          closeActiveSocket();
          removeAuthDir();
          removeDataDir();
          contactsStore.clear();
          lidToPnMap.clear();
          state.status = 'disconnected';
          state.qrDataUrl = null;
          state.qrUpdatedAt = null;
          state.phoneNumber = null;
          state.pushName = null;
          state.contactsCount = 0;
          state.lastError =
            'Sessão desconectada pelo aparelho. Gere um novo QR Code para reconectar.';
          return;
        }

        if (isConnectionReplaced) {
          // Another container instance took over the session (e.g. new deploy starting up).
          // Wait quietly before checking if we still need to reconnect, and never wipe PG_AUTH_KEY.
          closeActiveSocket();
          clearReconnectTimer();
          reconnectTimer = setTimeout(() => {
            if (!manualDisconnect) {
              void startBaileysSession(false);
            }
          }, 6000);
          return;
        }

        if (isRestartRequired) {
          state.status = 'connecting';
          state.qrDataUrl = null;
          reconnectAttempts = 0;
          clearReconnectTimer();
          reconnectTimer = setTimeout(() => {
            void startBaileysSession(false);
          }, 1200);
          return;
        }

        if (reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
          reconnectAttempts += 1;
          state.status = 'connecting';
          clearReconnectTimer();
          const delayMs = Math.min(2000 * reconnectAttempts, 8000);
          reconnectTimer = setTimeout(() => {
            void startBaileysSession(false);
          }, delayMs);
        } else {
          state.status = 'error';
          state.qrDataUrl = null;
          state.lastError =
            'Não foi possível manter a conexão com os servidores do WhatsApp. Clique em "Gerar QR Code" para tentar novamente.';
        }
      }
    });

    socket.ev.on('messages.upsert', async ({ messages, type }) => {
      // 'notify' is always a genuine real-time arrival.
      // 'append' is usually reconnect/history sync, EXCEPT when WhatsApp flushes brand-new
      // client messages sent within the last 15 minutes right after a reconnect/restart.
      const nowMs = Date.now();
      for (const msg of messages) {
        try {
          let isHistoryUpsert = type !== 'notify';
          if (isHistoryUpsert && !msg.key?.fromMe) {
            const rawTs = msg.messageTimestamp as any;
            const tsSec =
              typeof rawTs === 'number'
                ? rawTs
                : typeof rawTs === 'string'
                ? Number(rawTs)
                : rawTs && typeof rawTs === 'object' && typeof rawTs.low === 'number'
                ? rawTs.low
                : 0;
            const msgMs = tsSec > 0 ? tsSec * 1000 : 0;
            if (msgMs > 946_684_800_000 && Math.abs(nowMs - msgMs) <= 15 * 60 * 1000) {
              isHistoryUpsert = false;
            }
          }
          await processAndQueueMessage(msg, socket, isHistoryUpsert);
        } catch (err) {
          console.error(`[Baileys][${paths.companyId}] Error processing incoming message:`, err);
        }
      }
    });
  } catch (err) {
    console.error('[Baileys] Startup error:', err);
    state.status = 'error';
    state.qrDataUrl = null;
    state.lastError =
      err instanceof Error
        ? `Falha ao iniciar Baileys: ${err.message}`
        : 'Falha ao iniciar conexão Baileys.';
  } finally {
    isStarting = false;
  }
}

async function disconnectBaileysSession(): Promise<void> {
  manualDisconnect = true;
  clearReconnectTimer();

  const currentSock = sock;
  if (currentSock) {
    try {
      await currentSock.logout();
    } catch {
      // Socket might already be closed
    }
  }
  closeActiveSocket();
  removeAuthDir();
  removeDataDir();
  contactsStore.clear();
  lidToPnMap.clear();
  scheduledFollowUps.clear();
  incomingQueue.length = 0;
  chatAnchorsStore.clear();
  initialAppStateSynced = false;

  state.status = 'disconnected';
  state.qrDataUrl = null;
  state.qrUpdatedAt = null;
  state.phoneNumber = null;
  state.pushName = null;
  state.contactsCount = 0;
  state.lastError = null;
  reconnectAttempts = 0;
}

function gracefulCloseForDeploy(): void {
  manualDisconnect = true;
  clearReconnectTimer();
  closeActiveSocket();
}

const avatarCache = new Map<
  string,
  { buffer?: Buffer; contentType?: string; notFound?: boolean; fetchedAt: number }
>();
const avatarInFlight = new Map<
  string,
  Promise<{ buffer: Buffer; contentType: string } | null>
>();
const AVATAR_FOUND_TTL_MS = 6 * 60 * 60 * 1000;
const AVATAR_PERSISTED_FRESH_TTL_MS = 24 * 60 * 60 * 1000;
const AVATAR_MISS_TTL_MS = 5 * 60 * 1000;
const MAX_AVATAR_CACHE_ENTRIES = 600;
const MAX_CONCURRENT_AVATAR_FETCHES = 6;
let activeAvatarFetches = 0;
const avatarFetchWaitQueue: Array<() => void> = [];

function acquireAvatarFetchSlot(): Promise<void> {
  if (activeAvatarFetches < MAX_CONCURRENT_AVATAR_FETCHES) {
    activeAvatarFetches += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    avatarFetchWaitQueue.push(() => {
      activeAvatarFetches += 1;
      resolve();
    });
  });
}

function releaseAvatarFetchSlot(): void {
  activeAvatarFetches = Math.max(0, activeAvatarFetches - 1);
  const next = avatarFetchWaitQueue.shift();
  if (next) next();
}

function detectImageContentType(buf: Buffer): string {
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  return 'image/jpeg';
}

// Share persisted avatar cache across all WhatsApp lines of the same company
const AVATAR_COMPANY_BASE_ID = sanitizeCompanyId(rawCompanyId).split('__')[0] || sanitizeCompanyId(rawCompanyId);
const AVATAR_DISK_DIR = path.join(DATA_DIR, 'avatars', AVATAR_COMPANY_BASE_ID);

function getAvatarDiskFilePath(cacheKey: string): string {
  const safeFile = cacheKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
  return path.join(AVATAR_DISK_DIR, `${safeFile}.img`);
}

function getAvatarPgKey(cacheKey: string): string {
  return `${AVATAR_COMPANY_BASE_ID}:${cacheKey}`;
}

function readAvatarFromDisk(
  cacheKey: string,
  allowStale: boolean
): { buffer: Buffer; contentType: string; isFresh: boolean } | null {
  try {
    const filePath = getAvatarDiskFilePath(cacheKey);
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.size) return null;
    const isFresh = Date.now() - stat.mtimeMs < AVATAR_PERSISTED_FRESH_TTL_MS;
    if (!isFresh && !allowStale) return null;
    const buffer = fs.readFileSync(filePath);
    if (!buffer.length) return null;
    return {
      buffer,
      contentType: detectImageContentType(buffer),
      isFresh,
    };
  } catch {
    return null;
  }
}

function writeAvatarToDisk(cacheKey: string, buffer: Buffer): void {
  try {
    if (!fs.existsSync(AVATAR_DISK_DIR)) {
      fs.mkdirSync(AVATAR_DISK_DIR, { recursive: true });
    }
    fs.writeFileSync(getAvatarDiskFilePath(cacheKey), buffer);
  } catch {
    // Non-fatal disk cache write failure
  }
}

function setMemoryAvatarCache(
  cacheKey: string,
  entry: { buffer?: Buffer; contentType?: string; notFound?: boolean; fetchedAt: number }
): void {
  if (avatarCache.size >= MAX_AVATAR_CACHE_ENTRIES) {
    const oldestKey = avatarCache.keys().next().value;
    if (oldestKey) avatarCache.delete(oldestKey);
  }
  avatarCache.set(cacheKey, entry);
}

function normalizeAvatarJidCandidate(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  // Strip device suffix like 5511999999999:12@s.whatsapp.net -> 5511999999999@s.whatsapp.net
  const stripped = trimmed.replace(/:(\d+)@/, '@');
  if (/^\d{8,20}@(s\.whatsapp\.net|lid)$/.test(stripped)) return stripped;
  if (/^[\d-]+@g\.us$/.test(stripped)) return stripped;
  return '';
}

function isDefinitiveAvatarNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {
    data?: unknown;
    statusCode?: unknown;
    output?: { statusCode?: unknown };
    message?: unknown;
  };
  const code = Number(e.data ?? e.statusCode ?? e.output?.statusCode ?? 0);
  if (code === 401 || code === 404) return true;
  const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  return (
    msg.includes('item-not-found') ||
    msg.includes('not-authorized') ||
    msg.includes('404') ||
    msg.includes('401')
  );
}

function buildAvatarLookupKeys(rawPhone: string, cleanJid: string): {
  primaryKey: string;
  lookupKeys: string[];
  normalizedDigits: string;
} {
  const keys = new Set<string>();
  const rawDigits = extractDigits(rawPhone || cleanJid);

  // Resolve LID -> phone digits if known
  let resolvedDigits = rawDigits;
  if (cleanJid.endsWith('@lid')) {
    const mappedPn = lidToPnMap.get(extractDigits(cleanJid));
    if (mappedPn) {
      resolvedDigits = mappedPn;
    }
  }

  // Canonical Brazilian normalization (10/11 digits -> 55 + digits)
  const brCandidates = resolvedDigits ? buildBrazilianPhoneCandidates(resolvedDigits) : [];
  for (const cand of brCandidates) {
    keys.add(cand);
  }
  if (resolvedDigits) keys.add(resolvedDigits);
  if (rawDigits) keys.add(rawDigits);

  const normalizedJid = normalizeAvatarJidCandidate(cleanJid);
  if (normalizedJid && normalizedJid.endsWith('@g.us')) {
    keys.add(normalizedJid);
  } else if (normalizedJid && keys.size === 0) {
    keys.add(normalizedJid);
  }

  const lookupKeys = Array.from(keys);
  const primaryKey = brCandidates[0] || resolvedDigits || rawDigits || normalizedJid;
  return {
    primaryKey,
    lookupKeys,
    normalizedDigits: brCandidates[0] || resolvedDigits || rawDigits,
  };
}

async function readPersistedAvatar(
  lookupKeys: string[],
  allowStale: boolean
): Promise<{ buffer: Buffer; contentType: string; isFresh: boolean; matchedKey: string } | null> {
  // 1. Check fast local disk first
  for (const key of lookupKeys) {
    const disk = readAvatarFromDisk(key, allowStale);
    if (disk) {
      return { ...disk, matchedKey: key };
    }
  }
  // 2. Check PostgreSQL persistent avatar table (survives Railway/Cloud Run container deploys!)
  if (isPostgresReady()) {
    for (const key of lookupKeys) {
      const pgHit = await pgGetAvatar(getAvatarPgKey(key));
      if (pgHit) {
        const isFresh = Date.now() - pgHit.updatedAt < AVATAR_PERSISTED_FRESH_TTL_MS;
        if (!isFresh && !allowStale) continue;
        // Warm local disk for instant subsequent reads
        writeAvatarToDisk(key, pgHit.buffer);
        return {
          buffer: pgHit.buffer,
          contentType: pgHit.contentType || detectImageContentType(pgHit.buffer),
          isFresh,
          matchedKey: key,
        };
      }
    }
  }
  return null;
}

function persistAvatarEverywhere(
  primaryKey: string,
  buffer: Buffer,
  contentType: string
): void {
  setMemoryAvatarCache(primaryKey, { buffer, contentType, fetchedAt: Date.now() });
  writeAvatarToDisk(primaryKey, buffer);
  if (isPostgresReady()) {
    void pgSetAvatar(getAvatarPgKey(primaryKey), buffer, contentType, Date.now());
  }
}

async function getContactAvatarBuffer(
  rawPhone: string,
  rawJid?: string
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const cleanJid = typeof rawJid === 'string' ? rawJid.trim() : '';
  const { primaryKey, lookupKeys, normalizedDigits } = buildAvatarLookupKeys(rawPhone, cleanJid);
  if (!primaryKey) return null;

  const now = Date.now();
  const isConnectedNow = Boolean(sock && state.status === 'connected');

  // 1. Fast RAM cache lookup across canonical keys
  for (const key of lookupKeys) {
    const cached = avatarCache.get(key);
    if (!cached) continue;
    const ttl = cached.notFound ? AVATAR_MISS_TTL_MS : AVATAR_FOUND_TTL_MS;
    if (now - cached.fetchedAt < ttl) {
      if (cached.notFound || !cached.buffer) {
        const persistedFallback = await readPersistedAvatar(lookupKeys, true);
        if (persistedFallback) {
          setMemoryAvatarCache(primaryKey, {
            buffer: persistedFallback.buffer,
            contentType: persistedFallback.contentType,
            fetchedAt: now,
          });
          return {
            buffer: persistedFallback.buffer,
            contentType: persistedFallback.contentType,
          };
        }
        return null;
      }
      return {
        buffer: cached.buffer,
        contentType: cached.contentType || 'image/jpeg',
      };
    }
  }

  // 2. Serve immediately from persistent disk or PostgreSQL (survives every deploy/restart!)
  const persisted = await readPersistedAvatar(lookupKeys, true);
  if (persisted) {
    setMemoryAvatarCache(primaryKey, {
      buffer: persisted.buffer,
      contentType: persisted.contentType,
      fetchedAt: now,
    });
    // If stale (>24h) and WhatsApp is connected, trigger non-blocking background refresh
    if (!persisted.isFresh && isConnectedNow && !avatarInFlight.has(primaryKey)) {
      void fetchLiveContactAvatarFromWhatsApp(primaryKey, cleanJid, normalizedDigits, lookupKeys);
    }
    return {
      buffer: persisted.buffer,
      contentType: persisted.contentType,
    };
  }

  if (!isConnectedNow || !sock) return null;

  return fetchLiveContactAvatarFromWhatsApp(primaryKey, cleanJid, normalizedDigits, lookupKeys);
}

function fetchLiveContactAvatarFromWhatsApp(
  primaryKey: string,
  cleanJid: string,
  normalizedDigits: string,
  lookupKeys: string[]
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const existingPromise = avatarInFlight.get(primaryKey);
  if (existingPromise) {
    return existingPromise;
  }

  const fetchPromise = (async (): Promise<{ buffer: Buffer; contentType: string } | null> => {
    await acquireAvatarFetchSlot();
    try {
      const activeSock = sock;
      if (!activeSock || state.status !== 'connected') {
        const stale = await readPersistedAvatar(lookupKeys, true);
        return stale ? { buffer: stale.buffer, contentType: stale.contentType } : null;
      }

      // Build ordered candidate JIDs (explicit JID, resolved LID -> PN, contactsStore JID, Brazilian 12/13-digit variants)
      const candidateJids = new Set<string>();
      const normalizedCleanJid = normalizeAvatarJidCandidate(cleanJid);
      if (normalizedCleanJid) {
        if (normalizedCleanJid.endsWith('@lid')) {
          const lidDigits = extractDigits(normalizedCleanJid);
          const mappedPn = lidToPnMap.get(lidDigits);
          if (mappedPn) {
            for (const phoneCand of buildBrazilianPhoneCandidates(mappedPn)) {
              candidateJids.add(`${phoneCand}@s.whatsapp.net`);
            }
          }
          candidateJids.add(normalizedCleanJid);
        } else {
          candidateJids.add(normalizedCleanJid);
        }
      }

      for (const k of lookupKeys) {
        const stored = contactsStore.get(k);
        if (stored?.jid) {
          const nj = normalizeAvatarJidCandidate(stored.jid);
          if (nj) candidateJids.add(nj);
        }
      }

      if (normalizedDigits) {
        for (const phoneCand of buildBrazilianPhoneCandidates(normalizedDigits)) {
          candidateJids.add(`${phoneCand}@s.whatsapp.net`);
        }
      }

      let ppUrl: string | undefined;
      let anyTransientFailure = false;
      let definitiveNotFoundCount = 0;

      for (const jidCandidate of candidateJids) {
        try {
          let outcome: { url?: string; transient?: boolean; notFound?: boolean } = {};
          outcome = await Promise.race<typeof outcome>([
            activeSock
              .profilePictureUrl(jidCandidate, 'preview')
              .then((url) => ({ url }))
              .catch((err: unknown) => {
                if (isDefinitiveAvatarNotFoundError(err)) {
                  return { notFound: true };
                }
                return { transient: true };
              }),
            new Promise<typeof outcome>((resolve) =>
              setTimeout(() => resolve({ transient: true }), 8000)
            ),
          ]);
          if (outcome.transient) {
            anyTransientFailure = true;
          } else if (outcome.notFound) {
            definitiveNotFoundCount += 1;
          }
          if (outcome.url && /^https:\/\//i.test(outcome.url)) {
            ppUrl = outcome.url;
            break;
          }
        } catch {
          anyTransientFailure = true;
        }
      }

      if (!ppUrl) {
        // ONLY cache negative result if WhatsApp definitively reported 401/404 with ZERO transient/timeout errors!
        if (!anyTransientFailure && definitiveNotFoundCount > 0) {
          setMemoryAvatarCache(primaryKey, { notFound: true, fetchedAt: Date.now() });
        }
        const stale = await readPersistedAvatar(lookupKeys, true);
        return stale ? { buffer: stale.buffer, contentType: stale.contentType } : null;
      }

      try {
        const resp = await fetch(ppUrl, {
          signal: AbortSignal.timeout(8000),
          headers: { 'User-Agent': 'WhatsApp/2.24' },
        });
        if (!resp.ok) {
          const stale = await readPersistedAvatar(lookupKeys, true);
          return stale ? { buffer: stale.buffer, contentType: stale.contentType } : null;
        }
        const contentType = resp.headers.get('content-type') || 'image/jpeg';
        const arrBuf = await resp.arrayBuffer();
        const buffer = Buffer.from(arrBuf);
        if (buffer.length === 0) {
          return null;
        }
        persistAvatarEverywhere(primaryKey, buffer, contentType);
        return { buffer, contentType };
      } catch {
        const stale = await readPersistedAvatar(lookupKeys, true);
        return stale ? { buffer: stale.buffer, contentType: stale.contentType } : null;
      }
    } finally {
      releaseAvatarFetchSlot();
      avatarInFlight.delete(primaryKey);
    }
  })();

  avatarInFlight.set(primaryKey, fetchPromise);
  return fetchPromise;
}

async function syncOldChatHistory(
  rawClientAnchors?: Array<{
    remoteJid?: string;
    phone?: string;
    oldestMsgId?: string;
    fromMe?: boolean;
    oldestTimestampMs?: number;
  }>
): Promise<{
  totalContacts: number;
  requestedChatsCount: number;
  newlyFetchedCount: number;
  historyEventsCount: number;
  messages: IncomingWaMessage[];
}> {
  const activeSock = sock;
  if (!activeSock || state.status !== 'connected') {
    throw new Error('WhatsApp não está conectado no momento.');
  }

  const isRealWaMessageId = (id: string): boolean => {
    const clean = id.trim();
    if (clean.length < 8) return false;
    if (/^(msg-|m-|wa-\d{13}-|auto-|sys-|notif-)/i.test(clean)) return false;
    return true;
  };

  interface AnchorEntry {
    remoteJid: string;
    oldestMsgId: string;
    fromMe: boolean;
    oldestTimestampMs: number;
  }

  const anchorsByChat = new Map<string, AnchorEntry>();
  const registerAnchor = (
    rawJid: string | undefined,
    rawPhone: string | undefined,
    rawMsgId: string | undefined,
    fromMe: boolean,
    tsMs: number
  ) => {
    const cleanMsgId = String(rawMsgId || '')
      .replace(/^wa-in-/, '')
      .trim();
    if (!isRealWaMessageId(cleanMsgId)) return;

    let targetJid = typeof rawJid === 'string' ? rawJid.trim() : '';
    if (!targetJid || !isIndividualJid(targetJid)) {
      const digits = extractDigits(rawPhone || targetJid);
      if (digits.length >= 10) {
        const stored = contactsStore.get(digits);
        if (stored?.jid && isIndividualJid(stored.jid)) {
          targetJid = stored.jid;
        } else {
          const brNormalized =
            digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
          targetJid = `${brNormalized}@s.whatsapp.net`;
        }
      }
    }
    if (!targetJid || !isIndividualJid(targetJid)) return;

    const normalizedTs =
      Number.isFinite(tsMs) && tsMs > 946_684_800_000 ? Math.floor(tsMs) : Date.now();
    const chatKey = extractDigits(targetJid) || targetJid;
    const prev = anchorsByChat.get(chatKey);
    if (!prev || normalizedTs < prev.oldestTimestampMs) {
      anchorsByChat.set(chatKey, {
        remoteJid: targetJid,
        oldestMsgId: cleanMsgId,
        fromMe,
        oldestTimestampMs: normalizedTs,
      });
    }
  };

  // 0. Collect persisted exact oldest anchors per chat (exact rawRemoteJid + exact millisecond timestamp)
  for (const persisted of chatAnchorsStore.values()) {
    registerAnchor(
      persisted.rawRemoteJid || persisted.remoteJid,
      undefined,
      persisted.oldestMsgId,
      Boolean(persisted.fromMe),
      persisted.oldestTimestampMs
    );
  }

  // 1. Collect oldest known message per chat from rawMessagesStore
  for (const rawMsg of rawMessagesStore.values()) {
    const jid = rawMsg?.key?.remoteJid;
    const id = rawMsg?.key?.id;
    const rawTs = rawMsg?.messageTimestamp;
    const tsSec =
      typeof rawTs === 'number'
        ? rawTs
        : typeof rawTs === 'string'
        ? Number(rawTs)
        : rawTs && typeof rawTs === 'object' && typeof rawTs.low === 'number'
        ? rawTs.low
        : 0;
    const tsMs = tsSec > 0 ? tsSec * 1000 : Date.now();
    registerAnchor(jid, undefined, id, Boolean(rawMsg?.key?.fromMe), tsMs);
  }

  // 2. Collect oldest known message per chat from incomingQueue
  for (const qm of incomingQueue) {
    registerAnchor(
      qm.rawRemoteJid || qm.replyJid || qm.remoteJid,
      qm.phone,
      qm.id,
      Boolean(qm.fromMe),
      qm.timestamp
    );
  }

  // 3. Merge client-supplied oldest message anchors from CRM conversations
  if (Array.isArray(rawClientAnchors)) {
    for (const ca of rawClientAnchors) {
      if (!ca || typeof ca !== 'object') continue;
      registerAnchor(
        ca.remoteJid,
        ca.phone,
        ca.oldestMsgId,
        Boolean(ca.fromMe),
        Number(ca.oldestTimestampMs) || Date.now()
      );
    }
  }

  // Sort most recently active chats first and cap to 24 chats per sync click
  const anchors = Array.from(anchorsByChat.values())
    .sort((a, b) => b.oldestTimestampMs - a.oldestTimestampMs)
    .slice(0, 24);

  const beforeQueueLen = incomingQueue.length;
  const beforeHistoryCount = historyMessagesReceivedCount;

  // Kick off app-state contact/chat metadata sync in parallel (bounded to 7s)
  const appStatePromise = Promise.race([
    triggerAppStateContactSync(activeSock, true).catch(() => {}),
    new Promise<void>((resolve) => setTimeout(resolve, 7000)),
  ]);

  let requestedChatsCount = 0;
  if (anchors.length > 0 && typeof activeSock.fetchMessageHistory === 'function') {
    const BATCH_SIZE = 6;
    for (let i = 0; i < anchors.length; i += BATCH_SIZE) {
      const batch = anchors.slice(i, i + BATCH_SIZE);
      await Promise.all(
        batch.map(async (anchor) => {
          try {
            requestedChatsCount += 1;
            await Promise.race([
              activeSock.fetchMessageHistory(
                50,
                {
                  remoteJid: anchor.remoteJid,
                  fromMe: anchor.fromMe,
                  id: anchor.oldestMsgId,
                },
                anchor.oldestTimestampMs
              ),
              new Promise<void>((resolve) => setTimeout(resolve, 3000)),
            ]);
          } catch {
            // Individual chat PDO failure should not abort remaining chats
          }
        })
      );
    }

    // Wait for phone's on-demand `messaging-history.set` PDO batches to arrive and settle
    const waitStartedAt = Date.now();
    let lastCount = historyMessagesReceivedCount;
    let lastActivityAt = waitStartedAt;
    while (Date.now() - waitStartedAt < 6500) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      if (historyMessagesReceivedCount !== lastCount) {
        lastCount = historyMessagesReceivedCount;
        lastActivityAt = Date.now();
      } else if (
        Date.now() - waitStartedAt >= 2000 &&
        Date.now() - lastActivityAt >= 1500
      ) {
        break;
      }
    }
  } else {
    // No chat anchors yet — allow app-state sync and any pending initial history dump to settle
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }

  await appStatePromise;

  const totalContacts = getSortedContactsList('', 5000).length;
  state.contactsCount = totalContacts;
  state.lastSync = formatNowBr();
  schedulePersistContacts();

  return {
    totalContacts,
    requestedChatsCount,
    newlyFetchedCount: Math.max(0, incomingQueue.length - beforeQueueLen),
    historyEventsCount: Math.max(0, historyMessagesReceivedCount - beforeHistoryCount),
    messages: incomingQueue.slice(-800),
  };
}

  return {
    companyId: paths.companyId,
    paths,
    get sock() {
      return sock;
    },
    set sock(val: WASocket | null) {
      sock = val;
    },
    state,
    contactsStore,
    lidToPnMap,
    scheduledFollowUps,
    incomingQueue,
    set initialAppStateSynced(val: boolean) {
      initialAppStateSynced = val;
    },
    formatNowBr,
    extractDigits,
    isValidTargetJid,
    restoreAuthDirFromPostgres,
    loadPersistedContacts,
    loadPersistedFollowUps,
    persistFollowUps,
    processDueFollowUps,
    schedulePersistContacts,
    getSortedContactsList,
    resolveSendTargetJid,
    upsertContactRecord,
    triggerAppStateContactSync,
    syncOldChatHistory,
    startBaileysSession,
    disconnectBaileysSession,
    gracefulCloseForDeploy,
    saveMessageMedia,
    getOrDownloadMessageMedia,
    getMediaDiagnostics,
    getContactAvatarBuffer,
    refreshAntiBanDayCounters,
    checkAntiBanGate,
    recordAntiBanSend,
    simulateHumanTypingIfEnabled,
    updateAntiBanConfig,
    get metaCloudConfig() {
      return metaCloudConfig;
    },
    set metaCloudConfig(next: MetaCloudStoredConfig) {
      metaCloudConfig = next;
    },
    loadMetaCloud,
    persistMetaCloud,
    getProvider,
    buildUnifiedStatusSnapshot,
    enqueueIncomingMetaMessage,
    getRawMessageById(id: string) {
      return rawMessagesStore.get(id);
    },
    markCrmSentMessageId,
    rememberRawMessage(id: string, rawMsg: any) {
      if (!id || !rawMsg) return;
      markCrmSentMessageId(id);
      rawMessagesStore.set(id, rawMsg);
      if (rawMessagesStore.size > 800) {
        const oldestKey = rawMessagesStore.keys().next().value;
        if (oldestKey) rawMessagesStore.delete(oldestKey);
      }
    },
  };
}

type WaTenantInstance = ReturnType<typeof createWaTenantInstance>;
const waTenants = new Map<string, WaTenantInstance>();
const waTenantInitPromises = new Map<string, Promise<WaTenantInstance>>();

async function getOrInitWaTenant(rawCompanyId: string): Promise<WaTenantInstance> {
  const companyId = sanitizeCompanyId(rawCompanyId);
  const existing = waTenants.get(companyId);
  if (existing) return existing;

  const inflight = waTenantInitPromises.get(companyId);
  if (inflight) return inflight;

  const initPromise = (async () => {
    const instance = createWaTenantInstance(companyId);
    waTenants.set(companyId, instance);
    await instance.loadMetaCloud();
    if (!fs.existsSync(path.join(instance.paths.authDir, 'creds.json'))) {
      await instance.restoreAuthDirFromPostgres();
    }
    await instance.loadPersistedContacts();
    await instance.loadPersistedFollowUps();
    return instance;
  })();

  waTenantInitPromises.set(companyId, initPromise);
  try {
    return await initPromise;
  } finally {
    waTenantInitPromises.delete(companyId);
  }
}

// Same-origin + custom header guard for state-mutating POST routes
function requireSameOriginClient(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const customHeader = req.get('x-requested-with');
  if (customHeader !== 'LaemaCRM') {
    res.status(403).json({ error: 'Requisição não autorizada.' });
    return;
  }

  const origin = req.get('origin');
  const expectedHost = req.get('x-forwarded-host') || req.get('host');
  if (origin && expectedHost) {
    try {
      const parsedOrigin = new URL(origin);
      if (parsedOrigin.host !== expectedHost) {
        res.status(403).json({ error: 'Origem inválida.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
  }
  next();
}

async function runLaemaTenantIsolationMigration(): Promise<void> {
  const MIGRATION_KEY = 'laema_tenant_isolation_v3';
  const markerFile = path.join(DATA_DIR, `${MIGRATION_KEY}.json`);
  try {
    if (isPostgresReady()) {
      const pgMarker = await pgGetRecord<{ done?: boolean }>(MIGRATION_KEY);
      if (pgMarker?.payload?.done) return;
    } else if (fs.existsSync(markerFile)) {
      return;
    }

    const laemaPaths = getCompanyStoragePaths(DEFAULT_COMPANY_ID, BASE_AUTH_DIR, DATA_DIR);

    // 1. Clear ONLY LAEMA's leaked WhatsApp auth/contacts/followups (LS Guarato's unprefixed session & data stay 100% untouched!)
    if (isPostgresReady()) {
      await Promise.all([
        pgDeleteRecord(laemaPaths.pgAuthKey),
        pgDeleteRecord(laemaPaths.pgContactsKey),
        pgDeleteRecord(laemaPaths.pgFollowupsKey),
      ]);
    }
    try {
      if (laemaPaths.authDir !== BASE_AUTH_DIR && fs.existsSync(laemaPaths.authDir)) {
        fs.rmSync(laemaPaths.authDir, { recursive: true, force: true });
      }
      if (fs.existsSync(laemaPaths.contactsFile)) {
        fs.rmSync(laemaPaths.contactsFile, { force: true });
      }
      if (fs.existsSync(laemaPaths.followupsFile)) {
        fs.rmSync(laemaPaths.followupsFile, { force: true });
      }
    } catch {}

    // 2. Preserve LAEMA's brand config (logoUrl, users, sectors, settings, chatbot) while clearing leaked LS Guarato conversations/contacts
    const existingLaema = await loadCompanyWorkspaceRecord(
      DEFAULT_COMPANY_ID,
      BASE_AUTH_DIR,
      DATA_DIR
    );
    const nowTs = Date.now();
    if (existingLaema.workspace || existingLaema.config) {
      const baseWs = (existingLaema.workspace || existingLaema.config || {}) as Record<string, unknown>;
      const prevEpoch = Number(baseWs.contactsResetEpoch) || 3;
      const cleanedWorkspace: Record<string, unknown> = {
        ...baseWs,
        id: DEFAULT_COMPANY_ID,
        name: 'LAEMA - Soluções Digitais',
        contacts: [],
        conversations: [],
        followups: [],
        deals: [],
        invoices: [],
        dailyAttendances: [],
        contactsResetEpoch: Math.max(prevEpoch + 1, 10),
        whatsapp: {
          status: 'desconectado',
          number: '',
          lastSync: '',
          messagesToday: 0,
          device: '',
        },
      };
      await saveCompanyWorkspaceRecord(DEFAULT_COMPANY_ID, BASE_AUTH_DIR, DATA_DIR, {
        workspace: cleanedWorkspace,
        config: existingLaema.config
          ? {
              ...existingLaema.config,
              name: 'LAEMA - Soluções Digitais',
            }
          : undefined,
        updatedAt: nowTs,
      });
    }

    // 3. Reset LAEMA's WhatsApp status in saas_companies_registry (keep LS Guarato intact!)
    const registry = await loadSaasRegistry(DATA_DIR);
    let registryChanged = false;
    const updatedRegistry = registry.map((c) => {
      if (c.id === DEFAULT_COMPANY_ID) {
        if (c.whatsappStatus !== 'desconectado' || c.whatsappNumber) {
          registryChanged = true;
        }
        return {
          ...c,
          name: 'LAEMA - Soluções Digitais',
          whatsappStatus: 'desconectado' as const,
          whatsappNumber: '',
        };
      }
      return c;
    });
    if (registryChanged) {
      await saveSaasRegistry(DATA_DIR, updatedRegistry);
    }

    // 4. Mark migration done so future LAEMA WhatsApp sessions & chats are never wiped
    if (isPostgresReady()) {
      await pgSetRecord(MIGRATION_KEY, { done: true, migratedAt: nowTs }, nowTs);
    }
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(markerFile, JSON.stringify({ done: true, migratedAt: nowTs }), 'utf8');
    } catch {}
    console.log('[SaaS Isolation] LAEMA tenant cleanly isolated from LS Guarato.');
  } catch (err) {
    console.error('[SaaS Isolation] Migration warning:', err);
  }
}

async function runLaemaUsersAndConfigIsolationMigration(): Promise<void> {
  const MIGRATION_KEY = 'laema_users_isolation_v4';
  const markerFile = path.join(DATA_DIR, `${MIGRATION_KEY}.json`);
  try {
    if (isPostgresReady()) {
      const pgMarker = await pgGetRecord<{ done?: boolean }>(MIGRATION_KEY);
      if (pgMarker?.payload?.done) return;
    } else if (fs.existsSync(markerFile)) {
      return;
    }

    const [existingLaema, existingLsGuarato] = await Promise.all([
      loadCompanyWorkspaceRecord(DEFAULT_COMPANY_ID, BASE_AUTH_DIR, DATA_DIR),
      loadCompanyWorkspaceRecord(LS_GUARATO_COMPANY_ID, BASE_AUTH_DIR, DATA_DIR),
    ]);

    const nowTs = Date.now();
    if (existingLaema.workspace || existingLaema.config) {
      const baseWs = (existingLaema.workspace || existingLaema.config || {}) as Record<string, unknown>;
      const baseCfg = (existingLaema.config || {}) as Record<string, unknown>;
      const lsWs = (existingLsGuarato.workspace || existingLsGuarato.config || {}) as Record<string, unknown>;

      // Build set of LS Guarato user emails & IDs so none of them remain inside LAEMA
      const lsGuaratoEmails = new Set<string>(
        LS_GUARATO_COMPANY.users.map((u) => (u.email || '').trim().toLowerCase())
      );
      const lsGuaratoIds = new Set<string>(LS_GUARATO_COMPANY.users.map((u) => u.id));
      const lsSavedUsers = Array.isArray(lsWs.users) ? (lsWs.users as Array<Record<string, unknown>>) : [];
      for (const u of lsSavedUsers) {
        const email = typeof u?.email === 'string' ? u.email.trim().toLowerCase() : '';
        const id = typeof u?.id === 'string' ? u.id : '';
        if (email && email !== 'lazaro@laemasolucoes.com.br') {
          lsGuaratoEmails.add(email);
        }
        if (id && id !== 'usr-laema-master') {
          lsGuaratoIds.add(id);
        }
      }

      const rawLaemaUsers = Array.isArray(baseWs.users)
        ? (baseWs.users as Array<Record<string, unknown>>)
        : Array.isArray(baseCfg.users)
        ? (baseCfg.users as Array<Record<string, unknown>>)
        : [];

      const dedupedLaemaUsers: Array<Record<string, unknown>> = [];
      const seenEmails = new Set<string>();
      for (const u of rawLaemaUsers) {
        if (!u || typeof u !== 'object') continue;
        const email = typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
        const id = typeof u.id === 'string' ? u.id : '';
        if (
          email.endsWith('@lsguarato.com.br') ||
          (email && lsGuaratoEmails.has(email)) ||
          (id && lsGuaratoIds.has(id))
        ) {
          continue;
        }
        const key = email || id;
        if (!key || seenEmails.has(key)) continue;
        seenEmails.add(key);
        dedupedLaemaUsers.push(u);
      }

      const hasLaemaMaster = dedupedLaemaUsers.some(
        (u) => typeof u.email === 'string' && u.email.trim().toLowerCase() === 'lazaro@laemasolucoes.com.br'
      );
      const cleanedUsers: Array<Record<string, unknown>> = hasLaemaMaster
        ? dedupedLaemaUsers
        : [
            LAEMA_PRIMARY_COMPANY.users[0] as unknown as Record<string, unknown>,
            ...dedupedLaemaUsers,
          ];

      // Clean leaked LS Guarato sectors from LAEMA (e.g. FISCAL / RITA / Técnico de laudos)
      const rawLaemaSectors = Array.isArray(baseWs.sectors)
        ? (baseWs.sectors as Array<Record<string, unknown>>)
        : [];
      const hasLsGuaratoSectors = rawLaemaSectors.some((s) => {
        const sid = typeof s?.id === 'string' ? s.id : '';
        const sname = typeof s?.name === 'string' ? s.name.trim().toUpperCase() : '';
        const sdesc = typeof s?.description === 'string' ? s.description.toLowerCase() : '';
        return (
          sid === 'sec-fiscal' ||
          sname === 'FISCAL' ||
          sdesc.includes('laudos sanitários') ||
          sdesc.includes('orçamentos residenciais')
        );
      });
      const cleanedSectors =
        hasLsGuaratoSectors || rawLaemaSectors.length === 0
          ? (LAEMA_PRIMARY_COMPANY.sectors as unknown as Array<Record<string, unknown>>)
          : rawLaemaSectors;

      const cleanedSectorIds = cleanedSectors
        .map((s) => (typeof s.id === 'string' ? s.id : ''))
        .filter(Boolean);
      const finalUsers: Array<Record<string, unknown>> = cleanedUsers.map((u) => ({
        ...u,
        sectorIds:
          u.role === 'master'
            ? cleanedSectorIds
            : Array.isArray(u.sectorIds) &&
              (u.sectorIds as string[]).some((sid) => cleanedSectorIds.includes(sid))
            ? (u.sectorIds as string[]).filter((sid) => cleanedSectorIds.includes(sid))
            : cleanedSectorIds.slice(0, 1),
      }));

      const rawCnpj = typeof baseWs.cnpj === 'string' ? baseWs.cnpj.trim() : '';
      const cleanedCnpj = rawCnpj === LS_GUARATO_COMPANY.cnpj ? '' : rawCnpj;
      const prevEpoch = Number(baseWs.contactsResetEpoch) || 10;
      const nextEpoch = Math.max(prevEpoch + 1, 20);

      const cleanedWorkspace: Record<string, unknown> = {
        ...baseWs,
        id: DEFAULT_COMPANY_ID,
        name: 'LAEMA - Soluções Digitais',
        cnpj: cleanedCnpj,
        sectors: cleanedSectors,
        users: finalUsers,
        contactsResetEpoch: nextEpoch,
      };
      const cleanedConfig: Record<string, unknown> = {
        ...baseCfg,
        name: 'LAEMA - Soluções Digitais',
        cnpj: cleanedCnpj,
        sectors: cleanedSectors,
        users: finalUsers,
        contactsResetEpoch: nextEpoch,
      };

      await saveCompanyWorkspaceRecord(DEFAULT_COMPANY_ID, BASE_AUTH_DIR, DATA_DIR, {
        workspace: cleanedWorkspace,
        config: cleanedConfig,
        updatedAt: nowTs,
      });

      // Keep saas_companies_registry usersCount & masterEmail synced for LAEMA
      const registry = await loadSaasRegistry(DATA_DIR);
      const laemaMaster =
        finalUsers.find((u) => u.role === 'master') || finalUsers[0];
      const updatedRegistry = registry.map((c) => {
        if (c.id === DEFAULT_COMPANY_ID) {
          return {
            ...c,
            name: 'LAEMA - Soluções Digitais',
            cnpj: cleanedCnpj,
            usersCount: finalUsers.length,
            masterName:
              (typeof laemaMaster?.name === 'string' && laemaMaster.name) || c.masterName,
            masterEmail:
              (typeof laemaMaster?.email === 'string' && laemaMaster.email) ||
              'lazaro@laemasolucoes.com.br',
          };
        }
        return c;
      });
      await saveSaasRegistry(DATA_DIR, updatedRegistry);
    }

    if (isPostgresReady()) {
      await pgSetRecord(MIGRATION_KEY, { done: true, migratedAt: nowTs }, nowTs);
    }
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(markerFile, JSON.stringify({ done: true, migratedAt: nowTs }), 'utf8');
    } catch {}
    console.log('[SaaS Isolation] LAEMA users & sectors cleanly isolated from LS Guarato.');
  } catch (err) {
    console.error('[SaaS Isolation] Users migration warning:', err);
  }
}

async function runLaemaMasterPasswordSyncMigration(): Promise<void> {
  const MIGRATION_KEY = 'laema_master_pass_sync_v1';
  const markerFile = path.join(DATA_DIR, `${MIGRATION_KEY}.json`);
  try {
    // Always verify on boot that LAEMA workspace record exists and lazaro@laemasolucoes.com.br
    // is at LAEMA_MASTER_PASS_REV (never skip solely due to a marker file if disk reverted).
    const rec = await loadCompanyWorkspaceRecord(DEFAULT_COMPANY_ID, BASE_AUTH_DIR, DATA_DIR);
    if (!rec.workspace && !rec.config) {
      await saveCompanyWorkspaceRecord(DEFAULT_COMPANY_ID, BASE_AUTH_DIR, DATA_DIR, {
        workspace: LAEMA_PRIMARY_COMPANY as unknown as Record<string, unknown>,
        config: LAEMA_PRIMARY_COMPANY as unknown as Record<string, unknown>,
        updatedAt: Date.now(),
      });
    }

    const nowTs = Date.now();
    if (isPostgresReady()) {
      await pgSetRecord(MIGRATION_KEY, { done: true, migratedAt: nowTs }, nowTs);
    }
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(markerFile, JSON.stringify({ done: true, migratedAt: nowTs }), 'utf8');
    } catch {}
  } catch (err) {
    console.error('[SaaS Auth] LAEMA master password sync warning:', err);
  }
}

async function bootstrap(): Promise<void> {
  await initPostgresStore();
  await runLaemaTenantIsolationMigration();
  await runLaemaUsersAndConfigIsolationMigration();
  await runLaemaMasterPasswordSyncMigration();
  // Initialize default primary company tenant
  await getOrInitWaTenant(DEFAULT_COMPANY_ID);

  const app = express();
  app.set('trust proxy', 1);

  // Zero-dependency Gzip compression for JSON API payloads >= 1.5 KB (cuts network spikes by ~75%)
  app.use((req: Request, res: Response, next: NextFunction) => {
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (!req.path.startsWith('/api/') || !/\bgzip\b/i.test(acceptEncoding)) {
      next();
      return;
    }
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      try {
        const jsonStr = JSON.stringify(body);
        if (jsonStr && jsonStr.length >= 1536) {
          const buf = Buffer.from(jsonStr, 'utf8');
          zlib.gzip(buf, { level: 5 }, (err, compressed) => {
            if (err || res.headersSent) {
              if (!res.headersSent) {
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.send(buf);
              }
              return;
            }
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Content-Encoding', 'gzip');
            res.setHeader('Vary', 'Accept-Encoding');
            res.setHeader('Content-Length', String(compressed.length));
            res.end(compressed);
          });
          return res;
        }
      } catch {
        // Fallback to standard res.json
      }
      return origJson(body);
    }) as typeof res.json;
    next();
  });

  app.use(
    express.json({
      limit: '25mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  // --- Shared Multi-Tenant Workspace Sync (Isolated per companyId in PostgreSQL & Disk) ---
  app.get('/api/workspace', async (req: Request, res: Response) => {
    const companyId = extractCompanyIdFromReq(req);
    const sinceParam = Number(req.query?.since) || 0;
    if (hasPostgresConfig() && !isPostgresReady()) {
      await initPostgresStore();
    }
    const storageEngine = isPostgresReady() ? 'postgres' : 'disk';

    // Fast path: if client already has the latest version in memory, skip DB SELECT & JSON serialization
    if (sinceParam > 0) {
      const cachedTs = getCachedWorkspaceTimestamps(companyId);
      if (
        cachedTs &&
        cachedTs.updatedAt > 0 &&
        Math.max(cachedTs.updatedAt, cachedTs.configUpdatedAt) <= sinceParam
      ) {
        res.json({
          companyId,
          notModified: true,
          updatedAt: cachedTs.updatedAt,
          configUpdatedAt: cachedTs.configUpdatedAt,
          storageEngine,
          appVersion: RUNTIME_APP_VERSION,
          appReleaseDate: RUNTIME_APP_RELEASE_DATE,
        });
        return;
      }
    }

    const pgDiag = getPostgresDiagnostics();

    try {
      const rec = await loadCompanyWorkspaceRecord(companyId, BASE_AUTH_DIR, DATA_DIR);
      let ws = rec.workspace;
      let cfg = rec.config;
      const effectiveUpdatedAt = rec.updatedAt;
      if (!ws && !cfg) {
        const registry = await loadSaasRegistry(DATA_DIR);
        const foundSummary = registry.find((c) => c.id === companyId);
        if (foundSummary) {
          const seedWs = getSeedWorkspaceForCompanySummary(foundSummary) as unknown as Record<
            string,
            unknown
          >;
          ws = seedWs;
          cfg = seedWs;
        }
      }
      res.json({
        companyId,
        workspace: ws,
        config: cfg,
        updatedAt: effectiveUpdatedAt,
        configUpdatedAt: rec.configUpdatedAt,
        storageEngine,
        diagnostics: pgDiag,
        appVersion: RUNTIME_APP_VERSION,
        appReleaseDate: RUNTIME_APP_RELEASE_DATE,
      });
    } catch {
      res.json({
        companyId,
        workspace: null,
        config: null,
        updatedAt: 0,
        configUpdatedAt: 0,
        storageEngine,
        diagnostics: pgDiag,
        appVersion: RUNTIME_APP_VERSION,
        appReleaseDate: RUNTIME_APP_RELEASE_DATE,
      });
    }
  });

  app.post('/api/workspace', async (req: Request, res: Response) => {
    const companyId = extractCompanyIdFromReq(req);
    if (hasPostgresConfig() && !isPostgresReady()) {
      await initPostgresStore();
    }
    const storageEngine = isPostgresReady() ? 'postgres' : 'disk';
    try {
      const body = req.body as
        | {
            companyId?: string;
            workspace?: Record<string, unknown>;
            config?: Record<string, unknown>;
            updatedAt?: number;
          }
        | undefined;
      if (
        !body ||
        ((!body.workspace || typeof body.workspace !== 'object') &&
          (!body.config || typeof body.config !== 'object'))
      ) {
        res.status(400).json({ error: 'Payload inválido.' });
        return;
      }

      await sanitizeWorkspacePayloadCompanyLinks(
        companyId,
        BASE_AUTH_DIR,
        DATA_DIR,
        body
      );

      const saved = await saveCompanyWorkspaceRecord(
        companyId,
        BASE_AUTH_DIR,
        DATA_DIR,
        body
      );

      res.json({
        ok: true,
        companyId,
        updatedAt: saved.updatedAt,
        storageEngine: isPostgresReady() && saved.pgSaved ? 'postgres' : storageEngine,
        diagnostics: getPostgresDiagnostics(),
      });
    } catch {
      res.status(500).json({ error: 'Falha ao salvar workspace no servidor.' });
    }
  });

  app.post('/api/workspace/close-previous-days', async (req: Request, res: Response) => {
    const companyId = extractCompanyIdFromReq(req);
    // Automatic end-of-day closing is permanently disabled; conversations only close manually.
    res.json({
      ok: true,
      companyId,
      closedCount: 0,
      updatedAt: 0,
    });
  });

  app.post('/api/workspace/finalize-conversation', async (req: Request, res: Response) => {
    const companyId = extractCompanyIdFromReq(req);
    if (hasPostgresConfig() && !isPostgresReady()) {
      await initPostgresStore();
    }
    try {
      const body = (req.body || {}) as {
        conversationId?: string;
        contactId?: string;
        phone?: string;
        closingReason?: string;
        closingNote?: string;
        closedBy?: string;
        closedAt?: string;
        closedAtMs?: number;
        sysMessage?: Record<string, unknown>;
        clientClosingMessage?: Record<string, unknown> | null;
      };
      const result = await finalizeConversationAuthoritativelyOnServer(
        companyId,
        BASE_AUTH_DIR,
        DATA_DIR,
        body
      );
      res.json({
        ok: true,
        companyId,
        finalizedCount: result.finalizedCount,
        updatedAt: result.updatedAt,
      });
    } catch (err) {
      console.error('[Workspace] Erro ao finalizar conversa no servidor:', err);
      res.status(500).json({
        ok: false,
        error: 'Falha ao finalizar conversa no servidor.',
      });
    }
  });

  app.post('/api/workspace/finalize-conversations-bulk', async (req: Request, res: Response) => {
    const companyId = extractCompanyIdFromReq(req);
    if (hasPostgresConfig() && !isPostgresReady()) {
      await initPostgresStore();
    }
    try {
      const body = (req.body || {}) as {
        items?: Array<{
          conversationId?: string;
          contactId?: string;
          phone?: string;
        }>;
        closedBy?: string;
        closedAt?: string;
        closedAtMs?: number;
      };
      const result = await finalizeConversationsBulkAuthoritativelyOnServer(
        companyId,
        BASE_AUTH_DIR,
        DATA_DIR,
        body
      );
      res.json({
        ok: true,
        companyId,
        finalizedCount: result.finalizedCount,
        updatedAt: result.updatedAt,
      });
    } catch (err) {
      console.error('[Workspace] Erro ao finalizar conversas em lote no servidor:', err);
      res.status(500).json({
        ok: false,
        error: 'Falha ao finalizar conversas em lote no servidor.',
      });
    }
  });

  app.get('/api/workspace/diagnostics', async (req: Request, res: Response) => {
    const companyId = extractCompanyIdFromReq(req);
    const paths = getCompanyStoragePaths(companyId, BASE_AUTH_DIR, DATA_DIR);
    if (hasPostgresConfig() && !isPostgresReady()) {
      await initPostgresStore();
    }
    const pgDiag = getPostgresDiagnostics();
    let pgConfigUpdatedAt: number | null = null;
    let pgWorkspaceUpdatedAt: number | null = null;
    if (isPostgresReady()) {
      const [cfgRec, wsRec] = await Promise.all([
        pgGetRecord(paths.pgConfigKey),
        pgGetRecord(paths.pgWorkspaceKey),
      ]);
      pgConfigUpdatedAt = cfgRec?.updatedAt || null;
      pgWorkspaceUpdatedAt = wsRec?.updatedAt || null;
    }
    let diskExists = false;
    let diskUpdatedAt: number | null = null;
    try {
      if (fs.existsSync(paths.workspaceFile)) {
        diskExists = true;
        const parsed = JSON.parse(fs.readFileSync(paths.workspaceFile, 'utf8'));
        diskUpdatedAt = Number(parsed?.updatedAt) || null;
      }
    } catch {}

    res.json({
      companyId,
      storageEngine: isPostgresReady() ? 'postgres' : 'disk',
      postgres: {
        ...pgDiag,
        configUpdatedAt: pgConfigUpdatedAt,
        workspaceUpdatedAt: pgWorkspaceUpdatedAt,
      },
      disk: {
        exists: diskExists,
        updatedAt: diskUpdatedAt,
      },
      serverTime: Date.now(),
    });
  });

  app.post('/api/workspace/test-persistence', async (_req: Request, res: Response) => {
    if (hasPostgresConfig() && !isPostgresReady()) {
      await initPostgresStore();
    }
    const testTs = Date.now();
    if (isPostgresReady()) {
      const writeOk = await pgSetRecord(
        'persistence_healthcheck',
        { checkedAt: testTs, ok: true },
        testTs
      );
      const readBack = await pgGetRecord<{ checkedAt?: number }>('persistence_healthcheck');
      const verified = Boolean(writeOk && readBack?.payload?.checkedAt === testTs);
      res.json({
        ok: verified,
        storageEngine: 'postgres',
        message: verified
          ? 'Gravação e leitura no PostgreSQL (Railway) confirmadas com sucesso! Seus dados estão 100% seguros contra novos deploys.'
          : 'A conexão com o PostgreSQL existe, mas o teste de escrita/leitura falhou.',
        diagnostics: getPostgresDiagnostics(),
      });
      return;
    }

    const pgDiag = getPostgresDiagnostics();
    res.json({
      ok: false,
      storageEngine: 'disk',
      message: pgDiag.hasEnvVar
        ? `O banco PostgreSQL não pôde ser conectado (${pgDiag.lastError || 'erro de conexão'}). No momento o servidor está gravando apenas no disco temporário do container.`
        : 'A variável DATABASE_URL não está vinculada a este serviço Node.js na Railway. Por isso o container usa disco temporário que zera a cada deploy. Vincule DATABASE_URL na Railway ou use o botão de Backup JSON abaixo.',
      diagnostics: pgDiag,
    });
  });

  // --- SaaS Multi-Tenant Super Admin & Smart Login routes ---
  registerSaasRoutes(
    app,
    requireSameOriginClient,
    DATA_DIR,
    BASE_AUTH_DIR,
    (companyId: string) => {
      const t = waTenants.get(sanitizeCompanyId(companyId));
      return {
        connected: t?.state.status === 'connected',
        phoneNumber: t?.state.phoneNumber || null,
      };
    },
    async (companyId: string) => {
      const t = waTenants.get(sanitizeCompanyId(companyId));
      if (t) {
        await t.disconnectBaileysSession();
        waTenants.delete(sanitizeCompanyId(companyId));
      }
    }
  );

  // --- Meta (Instagram Direct & Facebook Messenger) routes ---
  const metaAccessor = registerMetaRoutes(app, requireSameOriginClient, DATA_DIR);

  // --- Marketing & Campanhas (Scheduled Posts, Meta Insights, Meta Ads) routes ---
  registerMarketingRoutes(app, requireSameOriginClient, DATA_DIR, metaAccessor);

  // --- Public Self-Booking Link routes (per companyId, gated by features.publicBookingLink) ---
  registerPublicBookingRoutes(
    app,
    DATA_DIR,
    BASE_AUTH_DIR,
    async (companyId: string, phone: string, text: string) => {
      const tenant = await getOrInitWaTenant(companyId);
      if (tenant.getProvider() === 'meta_cloud') {
        const metaRes = await sendMetaCloudMessage(tenant.metaCloudConfig, DATA_DIR, {
          phone,
          text,
        });
        return Boolean(metaRes.ok);
      }
      if (!tenant.sock || tenant.state.status !== 'connected') {
        return false;
      }
      const target = await tenant.resolveSendTargetJid(tenant.sock, phone);
      if (!target) return false;
      const autoMsgId = generateMessageIDV2(tenant.sock.user?.id);
      tenant.markCrmSentMessageId(autoMsgId);
      await tenant.sock.sendMessage(target.jid, { text }, { messageId: autoMsgId });
      tenant.state.messagesToday += 1;
      return true;
    },
    (companyId: string) => {
      const t = waTenants.get(sanitizeCompanyId(companyId));
      if (!t) return false;
      if (t.getProvider() === 'meta_cloud') {
        return Boolean(t.metaCloudConfig.verified);
      }
      return t.state.status === 'connected';
    }
  );

  // --- AI Assistant routes (Audio Transcription + Conversation Summary via Gemini) ---
  registerAiRoutes(
    app,
    requireSameOriginClient,
    extractCompanyIdFromReq,
    async ({ companyId, msgId, remoteJid, phone, timestamp }) => {
      const tenant = await getOrInitWaTenant(companyId);
      return tenant.getOrDownloadMessageMedia(msgId, {
        remoteJid,
        phone,
        timestamp,
      });
    }
  );

  // --- Isolated Multi-Tenant WhatsApp (Baileys + Meta Cloud API) routes (per companyId + connectionId) ---
  app.get('/api/whatsapp/status', async (req: Request, res: Response) => {
    const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
    const reqHost = req.get('x-forwarded-host') || req.get('host');
    const reqProto = (req.get('x-forwarded-proto') || req.protocol || 'https')
      .split(',')[0]
      .trim();
    res.json(tenant.buildUnifiedStatusSnapshot(reqHost, reqProto));
  });

  app.get('/api/whatsapp/lines-status', async (req: Request, res: Response) => {
    const companyId = extractCompanyIdFromReq(req);
    const rawList =
      typeof req.query?.connectionIds === 'string'
        ? req.query.connectionIds
        : 'default';
    const ids = Array.from(
      new Set(
        rawList
          .split(',')
          .map((s) => sanitizeConnectionId(s))
          .filter(Boolean)
      )
    ).slice(0, 30);
    if (ids.length === 0) ids.push('default');

    const reqHost = req.get('x-forwarded-host') || req.get('host');
    const reqProto = (req.get('x-forwarded-proto') || req.protocol || 'https')
      .split(',')[0]
      .trim();

    const lines: Record<string, ReturnType<WaTenantInstance['buildUnifiedStatusSnapshot']>> = {};
    await Promise.all(
      ids.map(async (connId) => {
        const sessionKey = buildWhatsAppSessionKey(companyId, connId);
        const tenant = await getOrInitWaTenant(sessionKey);
        lines[connId] = tenant.buildUnifiedStatusSnapshot(reqHost, reqProto);
      })
    );
    res.json({ ok: true, companyId, lines });
  });

  // Unified high-efficiency polling endpoint: returns ALL lines' status + ALL incoming messages + workspace timestamps in ONE HTTP request
  app.get('/api/whatsapp/poll', async (req: Request, res: Response) => {
    const companyId = extractCompanyIdFromReq(req);
    const rawList =
      typeof req.query?.connectionIds === 'string'
        ? req.query.connectionIds
        : 'default';
    const ids = Array.from(
      new Set(
        rawList
          .split(',')
          .map((s) => sanitizeConnectionId(s))
          .filter(Boolean)
      )
    ).slice(0, 30);
    if (ids.length === 0) ids.push('default');

    let cursors: Record<string, number> = {};
    if (typeof req.query?.cursors === 'string' && req.query.cursors.trim().length <= 4000) {
      try {
        const parsed = JSON.parse(req.query.cursors) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object') {
          for (const [k, v] of Object.entries(parsed)) {
            const num = Number(v);
            if (Number.isFinite(num) && num >= 0) {
              cursors[sanitizeConnectionId(k)] = num;
            }
          }
        }
      } catch {
        // Ignore malformed cursors param
      }
    }

    const reqHost = req.get('x-forwarded-host') || req.get('host');
    const reqProto = (req.get('x-forwarded-proto') || req.protocol || 'https')
      .split(',')[0]
      .trim();

    const lines: Record<string, ReturnType<WaTenantInstance['buildUnifiedStatusSnapshot']>> = {};
    const incomingByLine: Record<
      string,
      { messages: WaTenantInstance['incomingQueue']; hasMore: boolean }
    > = {};
    const batchSize = 500;

    await Promise.all(
      ids.map(async (connId) => {
        const sessionKey = buildWhatsAppSessionKey(companyId, connId);
        const tenant = await getOrInitWaTenant(sessionKey);
        const snap = tenant.buildUnifiedStatusSnapshot(reqHost, reqProto);
        lines[connId] = snap;

        if (snap.status === 'connected') {
          const since = cursors[connId] || 0;
          const matching = tenant.incomingQueue
            .filter((m) => (m.queuedAt || m.timestamp) > since)
            .sort((a, b) => (a.queuedAt || a.timestamp) - (b.queuedAt || b.timestamp));
          if (matching.length > 0) {
            incomingByLine[connId] = {
              messages: matching.slice(0, batchSize),
              hasMore: matching.length > batchSize,
            };
          }
        }
      })
    );

    const wsTs = getCachedWorkspaceTimestamps(companyId);
    res.json({
      ok: true,
      companyId,
      lines,
      incomingByLine,
      workspace: wsTs || { updatedAt: 0, configUpdatedAt: 0 },
      appVersion: RUNTIME_APP_VERSION,
      appReleaseDate: RUNTIME_APP_RELEASE_DATE,
    });
  });

  app.post(
    '/api/whatsapp/delete-line',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const companyId = extractCompanyIdFromReq(req);
      const connectionId = extractConnectionIdFromReq(req);
      if (connectionId === 'default') {
        res.status(400).json({
          ok: false,
          error: 'A linha principal não pode ser removida. Use desconectar se desejar trocar o número.',
        });
        return;
      }
      const sessionKey = buildWhatsAppSessionKey(companyId, connectionId);
      try {
        const tenant = await getOrInitWaTenant(sessionKey);
        await tenant.disconnectBaileysSession();
        waTenants.delete(sessionKey);
        try {
          if (fs.existsSync(tenant.paths.authDir)) {
            fs.rmSync(tenant.paths.authDir, { recursive: true, force: true });
          }
          if (fs.existsSync(tenant.paths.contactsFile)) {
            fs.rmSync(tenant.paths.contactsFile, { force: true });
          }
          if (fs.existsSync(tenant.paths.followupsFile)) {
            fs.rmSync(tenant.paths.followupsFile, { force: true });
          }
        } catch {
          // Ignore disk cleanup errors
        }
        if (isPostgresReady()) {
          await pgDeleteRecord(tenant.paths.pgAuthKey).catch(() => {});
          await pgDeleteRecord(tenant.paths.pgContactsKey).catch(() => {});
          await pgDeleteRecord(tenant.paths.pgFollowupsKey).catch(() => {});
        }
        res.json({ ok: true, connectionId });
      } catch (err: any) {
        res.status(500).json({
          ok: false,
          error: err?.message || 'Erro ao remover linha do WhatsApp.',
        });
      }
    }
  );

  app.post(
    '/api/whatsapp/provider',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
      const rawProvider = (req.body as { provider?: unknown } | undefined)?.provider;
      if (rawProvider !== 'baileys' && rawProvider !== 'meta_cloud') {
        res.status(400).json({ error: 'Provedor inválido. Use "baileys" ou "meta_cloud".' });
        return;
      }

      tenant.metaCloudConfig.provider = rawProvider;
      await tenant.persistMetaCloud();

      if (rawProvider === 'meta_cloud' && tenant.sock) {
        // Pause Baileys socket cleanly without deleting creds so switching back later is seamless
        tenant.gracefulCloseForDeploy();
      } else if (
        rawProvider === 'baileys' &&
        !tenant.sock &&
        fs.existsSync(path.join(tenant.paths.authDir, 'creds.json'))
      ) {
        void tenant.startBaileysSession(false);
      }

      const reqHost = req.get('x-forwarded-host') || req.get('host');
      const reqProto = (req.get('x-forwarded-proto') || req.protocol || 'https')
        .split(',')[0]
        .trim();
      res.json({
        ok: true,
        status: tenant.buildUnifiedStatusSnapshot(reqHost, reqProto),
      });
    }
  );

  app.post(
    '/api/whatsapp/meta-cloud/config',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
      const body = (req.body || {}) as {
        phoneNumberId?: unknown;
        wabaId?: unknown;
        accessToken?: unknown;
        appSecret?: unknown;
        clearAppSecret?: unknown;
        verifyToken?: unknown;
        apiVersion?: unknown;
        activateProvider?: unknown;
        verifyNow?: unknown;
      };

      const phoneNumberId =
        typeof body.phoneNumberId === 'string' ? body.phoneNumberId.trim() : '';
      const wabaId = typeof body.wabaId === 'string' ? body.wabaId.trim() : '';
      const accessToken =
        typeof body.accessToken === 'string' ? body.accessToken.trim() : '';
      const appSecret =
        typeof body.appSecret === 'string' ? body.appSecret.trim() : '';
      const verifyToken =
        typeof body.verifyToken === 'string' ? body.verifyToken.trim() : '';

      if (!isValidMetaNumericId(phoneNumberId)) {
        res.status(400).json({
          ok: false,
          error:
            'Phone Number ID inválido. Informe apenas os dígitos numéricos do ID do número no Meta for Developers.',
        });
        return;
      }
      if (wabaId && !isValidMetaNumericId(wabaId)) {
        res.status(400).json({
          ok: false,
          error: 'WABA ID inválido. Informe apenas dígitos numéricos.',
        });
        return;
      }
      if (verifyToken && (verifyToken.length < 8 || verifyToken.length > 120)) {
        res.status(400).json({
          ok: false,
          error: 'O Token de Verificação do Webhook deve ter entre 8 e 120 caracteres.',
        });
        return;
      }

      const cfg = tenant.metaCloudConfig;
      cfg.phoneNumberId = phoneNumberId;
      cfg.wabaId = wabaId;
      cfg.apiVersion = sanitizeGraphVersion(body.apiVersion);
      if (verifyToken) {
        cfg.verifyToken = verifyToken;
      }
      if (accessToken) {
        if (accessToken.length < 20 || accessToken.length > 1024) {
          res.status(400).json({
            ok: false,
            error: 'Token de Acesso Permanente da Meta parece inválido.',
          });
          return;
        }
        cfg.accessTokenEnc = encryptMetaSecret(accessToken, DATA_DIR);
      }
      if (body.clearAppSecret === true) {
        cfg.appSecretEnc = '';
      } else if (appSecret) {
        if (appSecret.length < 16 || appSecret.length > 256) {
          res.status(400).json({
            ok: false,
            error: 'App Secret da Meta parece inválido.',
          });
          return;
        }
        cfg.appSecretEnc = encryptMetaSecret(appSecret, DATA_DIR);
      }

      if (body.activateProvider !== false) {
        cfg.provider = 'meta_cloud';
        if (tenant.sock) {
          tenant.gracefulCloseForDeploy();
        }
      }

      let verifyResult: Awaited<ReturnType<typeof verifyMetaCloudCredentials>> = {
        ok: false,
      };
      if (body.verifyNow !== false) {
        verifyResult = await verifyMetaCloudCredentials(cfg, DATA_DIR);
        if (verifyResult.ok) {
          cfg.verified = true;
          cfg.displayPhoneNumber = verifyResult.displayPhoneNumber || cfg.displayPhoneNumber;
          cfg.verifiedName = verifyResult.verifiedName || cfg.verifiedName;
          cfg.qualityRating = verifyResult.qualityRating || cfg.qualityRating;
          cfg.lastVerifiedAt = Date.now();
          cfg.lastError = null;
        } else {
          cfg.verified = false;
          cfg.lastError = verifyResult.error || 'Não foi possível validar as credenciais na Meta.';
        }
      }

      await tenant.persistMetaCloud();

      const reqHost = req.get('x-forwarded-host') || req.get('host');
      const reqProto = (req.get('x-forwarded-proto') || req.protocol || 'https')
        .split(',')[0]
        .trim();

      res.json({
        ok: body.verifyNow === false ? true : verifyResult.ok,
        verified: cfg.verified,
        error: cfg.verified ? undefined : verifyResult.error,
        status: tenant.buildUnifiedStatusSnapshot(reqHost, reqProto),
      });
    }
  );

  app.post(
    '/api/whatsapp/meta-cloud/test',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
      const cfg = tenant.metaCloudConfig;
      const result = await verifyMetaCloudCredentials(cfg, DATA_DIR);
      if (result.ok) {
        cfg.verified = true;
        cfg.displayPhoneNumber = result.displayPhoneNumber || cfg.displayPhoneNumber;
        cfg.verifiedName = result.verifiedName || cfg.verifiedName;
        cfg.qualityRating = result.qualityRating || cfg.qualityRating;
        cfg.lastVerifiedAt = Date.now();
        cfg.lastError = null;
      } else {
        cfg.verified = false;
        cfg.lastError = result.error || 'Falha ao validar conexão com a API Oficial da Meta.';
      }
      await tenant.persistMetaCloud();

      const reqHost = req.get('x-forwarded-host') || req.get('host');
      const reqProto = (req.get('x-forwarded-proto') || req.protocol || 'https')
        .split(',')[0]
        .trim();
      res.json({
        ok: result.ok,
        verified: cfg.verified,
        error: result.ok ? undefined : result.error,
        status: tenant.buildUnifiedStatusSnapshot(reqHost, reqProto),
      });
    }
  );

  app.post(
    '/api/whatsapp/meta-cloud/disconnect',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
      const cfg = tenant.metaCloudConfig;
      cfg.accessTokenEnc = '';
      cfg.appSecretEnc = '';
      cfg.verified = false;
      cfg.displayPhoneNumber = '';
      cfg.verifiedName = '';
      cfg.qualityRating = undefined;
      cfg.lastVerifiedAt = null;
      cfg.lastError = null;
      await tenant.persistMetaCloud();

      const reqHost = req.get('x-forwarded-host') || req.get('host');
      const reqProto = (req.get('x-forwarded-proto') || req.protocol || 'https')
        .split(',')[0]
        .trim();
      res.json({
        ok: true,
        status: tenant.buildUnifiedStatusSnapshot(reqHost, reqProto),
      });
    }
  );

  // --- Official Meta WhatsApp Cloud API Webhooks (Per-company & Global auto-routing) ---
  const handleMetaCloudWebhookVerify = async (req: Request, res: Response) => {
    const mode = typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : '';
    const token =
      typeof req.query['hub.verify_token'] === 'string' ? req.query['hub.verify_token'] : '';
    const challenge =
      typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : '';

    if (mode !== 'subscribe' || !token || !challenge || !/^[a-zA-Z0-9._-]{1,128}$/.test(challenge)) {
      res.status(403).send('Forbidden');
      return;
    }

    const companyIdParam =
      typeof req.params.companyId === 'string' && req.params.companyId.trim()
        ? sanitizeCompanyId(req.params.companyId)
        : '';

    if (companyIdParam) {
      const tenant = await getOrInitWaTenant(companyIdParam);
      const effective = resolveEffectiveMetaSecrets(tenant.metaCloudConfig, DATA_DIR);
      if (effective.verifyToken && safeEqualString(token, effective.verifyToken)) {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.status(200).send(challenge);
        return;
      }
      res.status(403).send('Forbidden');
      return;
    }

    // Global webhook URL: match against global env verify token or any registered company's verifyToken
    const globalEnvVerify =
      (process.env.META_WA_VERIFY_TOKEN || '').trim() ||
      (process.env.META_WEBHOOK_VERIFY_TOKEN || '').trim();
    if (globalEnvVerify && safeEqualString(token, globalEnvVerify)) {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.status(200).send(challenge);
      return;
    }

    try {
      const registry = await loadSaasRegistry(DATA_DIR);
      for (const comp of registry) {
        const tenant = await getOrInitWaTenant(comp.id);
        const effective = resolveEffectiveMetaSecrets(tenant.metaCloudConfig, DATA_DIR);
        if (effective.verifyToken && safeEqualString(token, effective.verifyToken)) {
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.status(200).send(challenge);
          return;
        }
      }
    } catch (err) {
      console.error('[MetaCloud Webhook] Verify error:', err);
    }

    res.status(403).send('Forbidden');
  };

  const handleMetaCloudWebhookReceive = async (req: Request, res: Response) => {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    const signatureHeader = req.get('x-hub-signature-256');
    const companyIdParam =
      typeof req.params.companyId === 'string' && req.params.companyId.trim()
        ? sanitizeCompanyId(req.params.companyId)
        : '';

    const parsedMessages = parseIncomingMetaWebhookPayload(req.body);

    if (companyIdParam) {
      const tenant = await getOrInitWaTenant(companyIdParam);
      const effective = resolveEffectiveMetaSecrets(tenant.metaCloudConfig, DATA_DIR);
      if (!verifyMetaWebhookSignature(rawBody, signatureHeader, effective.appSecret)) {
        res.status(401).json({ error: 'Invalid webhook signature.' });
        return;
      }
      tenant.metaCloudConfig.lastWebhookAt = Date.now();
      for (const msg of parsedMessages) {
        if (
          effective.phoneNumberId &&
          msg.phoneNumberId &&
          msg.phoneNumberId !== effective.phoneNumberId
        ) {
          continue;
        }
        await tenant.enqueueIncomingMetaMessage(msg);
      }
      res.status(200).json({ ok: true });
      return;
    }

    // Global webhook URL: route each incoming message to the company whose phoneNumberId matches
    const registry = await loadSaasRegistry(DATA_DIR);
    const tenantByPhoneId = new Map<string, WaTenantInstance>();
    for (const comp of registry) {
      const t = await getOrInitWaTenant(comp.id);
      const eff = resolveEffectiveMetaSecrets(t.metaCloudConfig, DATA_DIR);
      if (eff.phoneNumberId) {
        tenantByPhoneId.set(eff.phoneNumberId, t);
      }
    }

    const globalAppSecret =
      (process.env.META_WA_APP_SECRET || '').trim() ||
      (process.env.META_APP_SECRET || '').trim();
    if (
      globalAppSecret &&
      !verifyMetaWebhookSignature(rawBody, signatureHeader, globalAppSecret)
    ) {
      // If a matched tenant has its own appSecret, verify against that below; otherwise reject
      const matchedTenants = new Set<WaTenantInstance>();
      for (const m of parsedMessages) {
        const t = tenantByPhoneId.get(m.phoneNumberId);
        if (t) matchedTenants.add(t);
      }
      const anyValidTenantSig = Array.from(matchedTenants).some((t) => {
        const eff = resolveEffectiveMetaSecrets(t.metaCloudConfig, DATA_DIR);
        return (
          Boolean(eff.appSecret) &&
          verifyMetaWebhookSignature(rawBody, signatureHeader, eff.appSecret)
        );
      });
      if (!anyValidTenantSig) {
        res.status(401).json({ error: 'Invalid webhook signature.' });
        return;
      }
    }

    for (const msg of parsedMessages) {
      const tenant = tenantByPhoneId.get(msg.phoneNumberId);
      if (!tenant) continue;
      const eff = resolveEffectiveMetaSecrets(tenant.metaCloudConfig, DATA_DIR);
      if (
        eff.appSecret &&
        !verifyMetaWebhookSignature(rawBody, signatureHeader, eff.appSecret)
      ) {
        continue;
      }
      await tenant.enqueueIncomingMetaMessage(msg);
    }

    res.status(200).json({ ok: true });
  };

  app.get('/api/whatsapp/meta-cloud/webhook', handleMetaCloudWebhookVerify);
  app.post('/api/whatsapp/meta-cloud/webhook', handleMetaCloudWebhookReceive);
  app.get('/api/whatsapp/meta-cloud/webhook/:companyId', handleMetaCloudWebhookVerify);
  app.post('/api/whatsapp/meta-cloud/webhook/:companyId', handleMetaCloudWebhookReceive);

  app.post(
    '/api/whatsapp/antiban-config',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
      const body = (req.body || {}) as Partial<WaAntiBanSnapshot>;
      const updated = tenant.updateAntiBanConfig(body);
      res.json({ ok: true, antiBan: updated });
    }
  );

  app.post(
    '/api/whatsapp/connect',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
      const forceFresh = Boolean(
        (req.body as { forceFresh?: unknown } | undefined)?.forceFresh
      );
      if (tenant.state.status === 'connected' && !forceFresh) {
        res.json(tenant.state);
        return;
      }
      void tenant.startBaileysSession(forceFresh);
      res.json({
        ...tenant.state,
        status: tenant.state.status === 'qr' && !forceFresh ? 'qr' : 'connecting',
      });
    }
  );

  app.post(
    '/api/whatsapp/disconnect',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
      await tenant.disconnectBaileysSession();
      res.json(tenant.state);
    }
  );

  app.get('/api/whatsapp/contacts', async (req: Request, res: Response) => {
    const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
    const qRaw = typeof req.query.q === 'string' ? req.query.q.slice(0, 80) : '';
    const limitRaw =
      typeof req.query.limit === 'string' && /^\d+$/.test(req.query.limit)
        ? Math.min(Math.max(Number(req.query.limit), 1), 1000)
        : 600;
    const contacts = tenant.getSortedContactsList(qRaw, limitRaw);
    const total = tenant.getSortedContactsList('', 5000).length;
    res.json({ contacts, total });
  });

  app.get('/api/whatsapp/avatar', async (req: Request, res: Response) => {
    const sessionKey = extractWhatsAppSessionKeyFromReq(req);
    const companyId = extractCompanyIdFromReq(req);
    const tenant = await getOrInitWaTenant(sessionKey);
    const phone = typeof req.query.phone === 'string' ? req.query.phone.slice(0, 40) : '';
    const jid = typeof req.query.jid === 'string' ? req.query.jid.slice(0, 80) : '';
    if (!phone && !jid) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.status(204).end();
      return;
    }
    let avatar = await tenant.getContactAvatarBuffer(phone, jid);
    // Fallback: if default/requested line is not connected or missed, check any connected WhatsApp line of the same company
    if (!avatar) {
      const prefix = `${sanitizeCompanyId(companyId)}__`;
      for (const [key, candidateTenant] of waTenants.entries()) {
        if (key === sessionKey) continue;
        if (key !== sanitizeCompanyId(companyId) && !key.startsWith(prefix)) continue;
        if (candidateTenant.state.status !== 'connected') continue;
        avatar = await candidateTenant.getContactAvatarBuffer(phone, jid);
        if (avatar) break;
      }
    }
    if (!avatar) {
      // NEVER cache missing/reconnecting 204 responses in the browser!
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.status(204).end();
      return;
    }
    res.setHeader('Content-Type', avatar.contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(avatar.buffer);
  });

  app.post(
    '/api/whatsapp/sync-contacts',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
      if (!tenant.sock || tenant.state.status !== 'connected') {
        res
          .status(409)
          .json({ error: 'WhatsApp não está conectado no momento.' });
        return;
      }

      const resetFirst = Boolean(
        (req.body as { resetFirst?: unknown } | undefined)?.resetFirst
      );
      if (resetFirst) {
        tenant.contactsStore.clear();
        tenant.lidToPnMap.clear();
        tenant.state.contactsCount = 0;
        tenant.initialAppStateSynced = false;
        try {
          if (fs.existsSync(tenant.paths.contactsFile)) {
            fs.rmSync(tenant.paths.contactsFile, { force: true });
          }
        } catch {}
      }

      await tenant.triggerAppStateContactSync(tenant.sock, true);
      await new Promise((resolve) => setTimeout(resolve, 2000));

      const contacts = tenant.getSortedContactsList('', 600);
      const total = tenant.getSortedContactsList('', 5000).length;
      tenant.state.contactsCount = total;
      tenant.state.lastSync = tenant.formatNowBr();
      tenant.schedulePersistContacts();
      res.json({ ok: true, contacts, total });
    }
  );

  app.post(
    '/api/whatsapp/clear-contacts',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
      tenant.contactsStore.clear();
      tenant.lidToPnMap.clear();
      tenant.state.contactsCount = 0;
      tenant.initialAppStateSynced = false;
      try {
        if (fs.existsSync(tenant.paths.contactsFile)) {
          fs.rmSync(tenant.paths.contactsFile, { force: true });
        }
        if (
          extractConnectionIdFromReq(req) === 'default' &&
          fs.existsSync(tenant.paths.workspaceFile)
        ) {
          const rawWs = fs.readFileSync(tenant.paths.workspaceFile, 'utf8');
          const parsedWs = JSON.parse(rawWs);
          if (parsedWs && parsedWs.workspace) {
            parsedWs.workspace.contacts = [];
            parsedWs.workspace.contactsResetEpoch =
              Math.max(Number(parsedWs.workspace.contactsResetEpoch) || 2, 2) + 1;
            parsedWs.updatedAt = Date.now();
            fs.writeFileSync(
              tenant.paths.workspaceFile,
              JSON.stringify(parsedWs),
              'utf8'
            );
          }
        }
      } catch {}

      if (tenant.sock && tenant.state.status === 'connected') {
        await tenant.triggerAppStateContactSync(tenant.sock, true);
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const contacts = tenant.getSortedContactsList('', 600);
        const total = tenant.getSortedContactsList('', 5000).length;
        tenant.state.contactsCount = total;
        tenant.state.lastSync = tenant.formatNowBr();
        tenant.schedulePersistContacts();
        res.json({ ok: true, contacts, total, resynced: true });
        return;
      }

      res.json({ ok: true, contacts: [], total: 0, resynced: false });
    }
  );

  app.post(
    '/api/whatsapp/sync-chats',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
      if (!tenant.sock || tenant.state.status !== 'connected') {
        return res
          .status(409)
          .json({ error: 'WhatsApp não está conectado no momento.' });
      }
      try {
        const chatAnchors = Array.isArray(req.body?.chatAnchors)
          ? req.body.chatAnchors
          : [];
        const result = await tenant.syncOldChatHistory(chatAnchors);
        res.json({
          ok: true,
          totalContacts: result.totalContacts,
          requestedChatsCount: result.requestedChatsCount,
          newlyFetchedCount: result.newlyFetchedCount,
          historyEventsCount: result.historyEventsCount,
          queuedMessages: result.messages.length,
          messages: result.messages,
          message: 'Conversas e histórico antigos sincronizados com sucesso!',
        });
      } catch (err: any) {
        res.status(500).json({
          ok: false,
          error: err?.message || 'Falha ao sincronizar conversas antigas.',
        });
      }
    }
  );

  app.post(
    '/api/whatsapp/restart',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
      try {
        if (tenant.sock) {
          try {
            tenant.sock.end(undefined);
          } catch {}
          tenant.sock = null;
        }
        tenant.state.status = 'connecting';
        tenant.state.lastError = null;
        tenant.startBaileysSession(false).catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 1500));
        res.json({
          ok: true,
          status: tenant.state.status,
          message: 'Reiniciando sessão do WhatsApp...',
        });
      } catch (err: any) {
        res.status(500).json({
          ok: false,
          error: err?.message || 'Erro ao reiniciar sessão.',
        });
      }
    }
  );

  app.post(
    '/api/whatsapp/send',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      let tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
      const body = req.body as
        | {
            phone?: unknown;
            jid?: unknown;
            text?: unknown;
            dedupeKey?: unknown;
            clientMsgId?: unknown;
            mediaUrl?: unknown;
            mediaType?: unknown;
            fileName?: unknown;
            templateName?: unknown;
            templateLang?: unknown;
            pix?: {
              key?: unknown;
              keyType?: unknown;
              merchantName?: unknown;
              deliveryMode?: unknown;
            };
            replyTo?: {
              waMessageId?: unknown;
              text?: unknown;
              fromMe?: unknown;
              participant?: unknown;
            };
          }
        | undefined;
      const rawPhone = typeof body?.phone === 'string' ? body.phone.trim() : '';
      const rawJid = typeof body?.jid === 'string' ? body.jid.trim() : '';
      const rawText = typeof body?.text === 'string' ? body.text.trim() : '';
      const dedupeKey = typeof body?.dedupeKey === 'string' ? body.dedupeKey.trim() : '';
      const clientMsgId =
        typeof body?.clientMsgId === 'string' ? body.clientMsgId.trim() : '';
      const rawMediaUrl =
        typeof body?.mediaUrl === 'string' && body.mediaUrl.startsWith('data:')
          ? body.mediaUrl.trim()
          : '';
      const rawMediaType =
        typeof body?.mediaType === 'string' ? body.mediaType.trim() : '';
      const rawFileName =
        typeof body?.fileName === 'string' ? body.fileName.trim() : '';
      const templateName =
        typeof body?.templateName === 'string' ? body.templateName.trim() : '';
      const templateLang =
        typeof body?.templateLang === 'string' ? body.templateLang.trim() : 'pt_BR';

      const rawReplyToWaId =
        typeof body?.replyTo?.waMessageId === 'string'
          ? body.replyTo.waMessageId.trim().replace(/^wa-in-/, '')
          : '';
      const rawReplyToText =
        typeof body?.replyTo?.text === 'string'
          ? body.replyTo.text.trim().slice(0, 500)
          : '';
      const rawReplyToFromMe = Boolean(body?.replyTo?.fromMe);
      const rawReplyToParticipant =
        typeof body?.replyTo?.participant === 'string' && body.replyTo.participant.trim()
          ? body.replyTo.participant.trim()
          : undefined;

      const rawPixKey =
        typeof body?.pix?.key === 'string'
          ? body.pix.key.trim().replace(/^`{1,3}\s*/, '').replace(/\s*`{1,3}$/, '').trim()
          : '';
      const validPixTypes = new Set(['CNPJ', 'CPF', 'EMAIL', 'PHONE', 'EVP']);
      const rawPixKeyType =
        typeof body?.pix?.keyType === 'string' && validPixTypes.has(body.pix.keyType.toUpperCase())
          ? (body.pix.keyType.toUpperCase() as 'CNPJ' | 'CPF' | 'EMAIL' | 'PHONE' | 'EVP')
          : 'EVP';
      const rawPixMerchant =
        typeof body?.pix?.merchantName === 'string' && body.pix.merchantName.trim()
          ? body.pix.merchantName.trim().slice(0, 60)
          : 'Pagamento Pix';
      const rawPixDeliveryMode =
        body?.pix?.deliveryMode === 'clean_text' ||
        body?.pix?.deliveryMode === 'pix_button' ||
        body?.pix?.deliveryMode === 'pix_button_and_text'
          ? body.pix.deliveryMode
          : 'pix_button';

      if (rawMediaUrl && clientMsgId) {
        await tenant.saveMessageMedia(
          clientMsgId,
          rawMediaUrl,
          rawFileName || undefined,
          rawMediaType || undefined
        );
      }

      if (dedupeKey) {
        const scopedDedupeKey = `${tenant.companyId}:send:${dedupeKey}`;
        const now = Date.now();
        const recentMap: Map<string, number> =
          (globalThis as unknown as { __laemaSendDedupe?: Map<string, number> })
            .__laemaSendDedupe || new Map<string, number>();
        (globalThis as unknown as { __laemaSendDedupe?: Map<string, number> }).__laemaSendDedupe =
          recentMap;
        for (const [k, ts] of recentMap.entries()) {
          const ttlMs = k.includes(':claim-') ? 15 * 60_000 : 120_000;
          if (now - ts > ttlMs) recentMap.delete(k);
        }
        if (recentMap.has(scopedDedupeKey)) {
          res.json({
            ok: true,
            deduplicated: true,
            sentAt: now,
            provider: tenant.getProvider(),
          });
          return;
        }
        recentMap.set(scopedDedupeKey, now);
      }

      // Route to Official Meta WhatsApp Cloud API when active for this company
      if (tenant.getProvider() === 'meta_cloud') {

        const metaResult = await sendMetaCloudMessage(tenant.metaCloudConfig, DATA_DIR, {
          phone: rawPhone,
          jid: rawJid,
          text: rawPixKey || rawText,
          mediaUrl: rawMediaUrl || undefined,
          mediaType: rawMediaType || undefined,
          fileName: rawFileName || undefined,
          templateName: templateName || undefined,
          templateLang: templateLang || undefined,
          replyToMessageId: rawReplyToWaId || undefined,
        });

        if (!metaResult.ok) {
          res.status(502).json({
            ok: false,
            error: metaResult.error || 'Erro ao enviar via API Oficial da Meta.',
          });
          return;
        }

        if (rawMediaUrl && metaResult.messageId) {
          await tenant.saveMessageMedia(
            metaResult.messageId,
            rawMediaUrl,
            rawFileName || undefined,
            rawMediaType || undefined
          );
        }

        if (metaResult.jid) {
          await tenant.upsertContactRecord({
            id: metaResult.jid,
            source: 'mensagem',
          });
        }

        const today = getTodayBrDayKey();
        if (tenant.metaCloudConfig.dayKey !== today) {
          tenant.metaCloudConfig.dayKey = today;
          tenant.metaCloudConfig.messagesToday = 0;
        }
        tenant.metaCloudConfig.messagesToday += 1;
        await tenant.persistMetaCloud();

        res.json({
          ok: true,
          jid: metaResult.jid,
          phone: metaResult.phone,
          messageId: metaResult.messageId,
          sentAt: Date.now(),
          provider: 'meta_cloud',
        });
        return;
      }

      if (
        (!tenant.sock || tenant.state.status !== 'connected') &&
        tenant.state.status === 'connecting'
      ) {
        // Wait briefly for an in-progress Baileys reconnect to finish instead of failing immediately
        for (let attempt = 0; attempt < 14; attempt += 1) {
          await new Promise((r) => setTimeout(r, 250));
          if (tenant.sock && (tenant.state.status as string) === 'connected') break;
        }
      }
      if (!tenant.sock || tenant.state.status !== 'connected') {
        // If conversation referenced an old/disconnected extra line, fall back to company's default connected line
        const reqCompanyId = extractCompanyIdFromReq(req);
        const reqConnId = extractConnectionIdFromReq(req);
        if (reqConnId !== 'default') {
          const defaultTenant = await getOrInitWaTenant(buildWhatsAppSessionKey(reqCompanyId, 'default'));
          if (defaultTenant.sock && defaultTenant.state.status === 'connected') {
            tenant = defaultTenant;
          }
        }
      }
      if (!tenant.sock || tenant.state.status !== 'connected') {
        res
          .status(409)
          .json({ error: 'WhatsApp não está conectado no momento. Verifique a conexão na aba WhatsApp.' });
        return;
      }

      if (rawJid && !tenant.isValidTargetJid(rawJid)) {
        res.status(400).json({ error: 'Identificador JID inválido.' });
        return;
      }

      const digits = rawPhone.replace(/\D/g, '');
      if (!rawJid && (digits.length < 10 || digits.length > 15)) {
        res.status(400).json({ error: 'Número de telefone inválido. Informe DDD + número.' });
        return;
      }

      if (!rawMediaUrl && !rawPixKey && (!rawText || rawText.length > 4096)) {
        res
          .status(400)
          .json({ error: 'A mensagem deve ter entre 1 e 4096 caracteres.' });
        return;
      }

      try {
        const resolvedTarget = await tenant.resolveSendTargetJid(
          tenant.sock,
          rawPhone,
          rawJid
        );
        if (!resolvedTarget) {
          res.status(404).json({
            error:
              'Número não encontrado no WhatsApp. Verifique o DDD e o número informado.',
          });
          return;
        }

        const isBulkFlag = Boolean(
          (body as { isBulk?: unknown } | undefined)?.isBulk
        );
        const gate = tenant.checkAntiBanGate(resolvedTarget.jid, isBulkFlag);
        if (!gate.allowed) {
          res.status(429).json({
            error:
              gate.reason ||
              'Limitador Anti-Banimento ativo: aguarde alguns segundos antes do próximo disparo.',
            waitSec: gate.waitSec,
            antiBan: tenant.state.antiBan,
          });
          return;
        }

        await tenant.simulateHumanTypingIfEnabled(
          tenant.sock,
          resolvedTarget.jid,
          Boolean(rawMediaUrl)
        );

        const quotedWaMessage = rawReplyToWaId
          ? tenant.getRawMessageById(rawReplyToWaId) || {
              key: {
                remoteJid: resolvedTarget.jid,
                id: rawReplyToWaId,
                fromMe: rawReplyToFromMe,
                ...(rawReplyToParticipant ? { participant: rawReplyToParticipant } : {}),
              },
              message: {
                conversation: rawReplyToText || '',
              },
            }
          : undefined;
        const buildOutboundOptions = () => {
          const outboundId = generateMessageIDV2(tenant.sock?.user?.id);
          tenant.markCrmSentMessageId(outboundId);
          return {
            ...(quotedWaMessage ? { quoted: quotedWaMessage } : {}),
            messageId: outboundId,
          };
        };

        let sentResult: any;
        let pixModeUsed: string | undefined;
        if (rawMediaUrl) {
          const commaIdx = rawMediaUrl.indexOf(',');
          const headerPart = commaIdx >= 0 ? rawMediaUrl.slice(0, commaIdx) : '';
          const base64Part = commaIdx >= 0 ? rawMediaUrl.slice(commaIdx + 1) : '';
          const mimeMatch = headerPart.match(/^data:([^;,]+)/i);
          const mime = mimeMatch ? mimeMatch[1].trim() : 'application/octet-stream';
          const buffer = Buffer.from(base64Part, 'base64');

          if (rawMediaType === 'image' || mime.startsWith('image/')) {
            sentResult = await tenant.sock.sendMessage(
              resolvedTarget.jid,
              {
                image: buffer,
                caption: rawText || undefined,
              },
              buildOutboundOptions()
            );
          } else if (rawMediaType === 'video' || mime.startsWith('video/')) {
            sentResult = await tenant.sock.sendMessage(
              resolvedTarget.jid,
              {
                video: buffer,
                caption: rawText || undefined,
              },
              buildOutboundOptions()
            );
          } else if (rawMediaType === 'audio' || mime.startsWith('audio/')) {
            sentResult = await tenant.sock.sendMessage(
              resolvedTarget.jid,
              {
                audio: buffer,
                mimetype: mime || 'audio/mp4',
              },
              buildOutboundOptions()
            );
          } else {
            sentResult = await tenant.sock.sendMessage(
              resolvedTarget.jid,
              {
                document: buffer,
                mimetype: mime || 'application/pdf',
                fileName: rawFileName || 'arquivo.pdf',
                caption: rawText || undefined,
              },
              buildOutboundOptions()
            );
          }
          if (sentResult?.key?.id) {
            tenant.rememberRawMessage(sentResult.key.id, sentResult);
            await tenant.saveMessageMedia(
              sentResult.key.id,
              rawMediaUrl,
              rawFileName || undefined,
              rawMediaType || undefined
            );
          }
        } else if (rawPixKey) {
          const normalizedPixKey =
            rawPixKeyType === 'CNPJ' || rawPixKeyType === 'CPF'
              ? rawPixKey.replace(/\D/g, '') || rawPixKey
              : rawPixKeyType === 'PHONE'
              ? (() => {
                  const d = rawPixKey.replace(/\D/g, '');
                  if (!d) return rawPixKey;
                  if (rawPixKey.startsWith('+')) return `+${d}`;
                  return (d.length === 10 || d.length === 11) && !d.startsWith('55')
                    ? `+55${d}`
                    : `+${d}`;
                })()
              : rawPixKey;

          if (rawPixDeliveryMode === 'clean_text') {
            sentResult = await tenant.sock.sendMessage(
              resolvedTarget.jid,
              { text: rawPixKey },
              buildOutboundOptions()
            );
            pixModeUsed = 'clean_text';
          } else {
            let nativePixSent = false;
            try {
              const pixInteractiveContent = generateWAMessageFromContent(
                resolvedTarget.jid,
                {
                  interactiveMessage: proto.Message.InteractiveMessage.create({
                    body: { text: '' },
                    nativeFlowMessage: {
                      buttons: [
                        {
                          name: 'payment_info',
                          buttonParamsJson: JSON.stringify({
                            payment_settings: [
                              {
                                type: 'pix_static_code',
                                pix_static_code: {
                                  merchant_name: rawPixMerchant,
                                  key: normalizedPixKey,
                                  key_type: rawPixKeyType,
                                },
                              },
                            ],
                          }),
                        },
                      ],
                    },
                  }),
                },
                {
                  userJid: tenant.sock.user?.id || resolvedTarget.jid,
                  ...(quotedWaMessage ? { quoted: quotedWaMessage } : {}),
                }
              );
              if (pixInteractiveContent.message && pixInteractiveContent.key.id) {
                tenant.markCrmSentMessageId(pixInteractiveContent.key.id);
                await tenant.sock.relayMessage(
                  resolvedTarget.jid,
                  pixInteractiveContent.message,
                  {
                    messageId: pixInteractiveContent.key.id,
                    additionalNodes: [
                      {
                        tag: 'biz',
                        attrs: {},
                        content: [
                          {
                            tag: 'interactive',
                            attrs: { type: 'native_flow', v: '1' },
                            content: [
                              {
                                tag: 'native_flow',
                                attrs: { name: 'payment_info', v: '2' },
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  }
                );
                sentResult = pixInteractiveContent;
                nativePixSent = true;
                pixModeUsed = rawPixDeliveryMode;
              }
            } catch (pixErr) {
              console.warn(
                '[Baileys] Native Pix interactive button failed, falling back to clean key text:',
                pixErr instanceof Error ? pixErr.message : pixErr
              );
            }

            if (!nativePixSent) {
              sentResult = await tenant.sock.sendMessage(
                resolvedTarget.jid,
                { text: rawPixKey },
                buildOutboundOptions()
              );
              pixModeUsed = 'clean_text_fallback';
            } else if (rawPixDeliveryMode === 'pix_button_and_text') {
              sentResult = await tenant.sock.sendMessage(
                resolvedTarget.jid,
                { text: rawPixKey },
                buildOutboundOptions()
              );
            }
          }
          if (sentResult?.key?.id) {
            tenant.rememberRawMessage(sentResult.key.id, sentResult);
          }
        } else {
          sentResult = await tenant.sock.sendMessage(
            resolvedTarget.jid,
            { text: rawText },
            buildOutboundOptions()
          );
          if (sentResult?.key?.id) {
            tenant.rememberRawMessage(sentResult.key.id, sentResult);
          }
        }
        tenant.recordAntiBanSend(resolvedTarget.jid, gate.isProactive);

        await tenant.upsertContactRecord({
          id: resolvedTarget.jid,
          source: 'mensagem',
        });

        tenant.state.messagesToday += 1;
        tenant.state.lastSync = tenant.formatNowBr();
        res.json({
          ok: true,
          jid: resolvedTarget.jid,
          phone: resolvedTarget.phone,
          messageId: sentResult?.key?.id,
          sentAt: Date.now(),
          pixModeUsed,
          antiBan: tenant.state.antiBan,
        });
      } catch (err) {
        console.error('[Baileys] Error sending message:', err);
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Erro ao enviar mensagem via WhatsApp.',
        });
      }
    }
  );

  app.post(
    '/api/whatsapp/edit-message',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      try {
        let activeTenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
        if (!activeTenant.sock || activeTenant.state.status !== 'connected') {
          const reqCompanyId = extractCompanyIdFromReq(req);
          const reqConnId = extractConnectionIdFromReq(req);
          if (reqConnId !== 'default') {
            const defaultTenant = await getOrInitWaTenant(buildWhatsAppSessionKey(reqCompanyId, 'default'));
            if (defaultTenant.sock && defaultTenant.state.status === 'connected') {
              activeTenant = defaultTenant;
            }
          }
        }
        const body = (req.body || {}) as {
          phone?: unknown;
          jid?: unknown;
          waMessageId?: unknown;
          text?: unknown;
        };
        const rawPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
        const rawJid = typeof body.jid === 'string' ? body.jid.trim() : '';
        const waMessageId =
          typeof body.waMessageId === 'string'
            ? body.waMessageId.trim().replace(/^wa-in-/, '')
            : '';
        const newText = typeof body.text === 'string' ? body.text.trim() : '';

        if (!waMessageId || !newText) {
          res.status(400).json({ ok: false, error: 'ID da mensagem e novo texto são obrigatórios.' });
          return;
        }
        if (!activeTenant.sock || activeTenant.state.status !== 'connected') {
          res.status(409).json({ ok: false, error: 'WhatsApp não está conectado no momento.' });
          return;
        }
        const resolvedTarget = await activeTenant.resolveSendTargetJid(
          activeTenant.sock,
          rawPhone,
          rawJid
        );
        if (!resolvedTarget) {
          res.status(404).json({ ok: false, error: 'Destinatário não encontrado no WhatsApp.' });
          return;
        }
        const rawOriginal = activeTenant.getRawMessageById(waMessageId);
        const msgKey = rawOriginal?.key || {
          remoteJid: resolvedTarget.jid,
          id: waMessageId,
          fromMe: true,
        };
        await activeTenant.sock.sendMessage(resolvedTarget.jid, {
          text: newText,
          edit: msgKey,
        });
        res.json({ ok: true, waMessageId });
      } catch (err) {
        console.warn('[Baileys] Edit message warning:', err instanceof Error ? err.message : err);
        res.status(502).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Não foi possível editar a mensagem no WhatsApp.',
        });
      }
    }
  );

  app.post(
    '/api/whatsapp/delete-message',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      try {
        let activeTenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
        if (!activeTenant.sock || activeTenant.state.status !== 'connected') {
          const reqCompanyId = extractCompanyIdFromReq(req);
          const reqConnId = extractConnectionIdFromReq(req);
          if (reqConnId !== 'default') {
            const defaultTenant = await getOrInitWaTenant(buildWhatsAppSessionKey(reqCompanyId, 'default'));
            if (defaultTenant.sock && defaultTenant.state.status === 'connected') {
              activeTenant = defaultTenant;
            }
          }
        }
        const body = (req.body || {}) as {
          phone?: unknown;
          jid?: unknown;
          waMessageId?: unknown;
        };
        const rawPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
        const rawJid = typeof body.jid === 'string' ? body.jid.trim() : '';
        const waMessageId =
          typeof body.waMessageId === 'string'
            ? body.waMessageId.trim().replace(/^wa-in-/, '')
            : '';

        if (!waMessageId) {
          res.status(400).json({ ok: false, error: 'ID da mensagem é obrigatório.' });
          return;
        }
        if (!activeTenant.sock || activeTenant.state.status !== 'connected') {
          res.status(409).json({ ok: false, error: 'WhatsApp não está conectado no momento.' });
          return;
        }
        const resolvedTarget = await activeTenant.resolveSendTargetJid(
          activeTenant.sock,
          rawPhone,
          rawJid
        );
        if (!resolvedTarget) {
          res.status(404).json({ ok: false, error: 'Destinatário não encontrado no WhatsApp.' });
          return;
        }
        const rawOriginal = activeTenant.getRawMessageById(waMessageId);
        const msgKey = rawOriginal?.key || {
          remoteJid: resolvedTarget.jid,
          id: waMessageId,
          fromMe: true,
        };
        await activeTenant.sock.sendMessage(resolvedTarget.jid, {
          delete: msgKey,
        });
        res.json({ ok: true, waMessageId });
      } catch (err) {
        console.warn('[Baileys] Delete message warning:', err instanceof Error ? err.message : err);
        res.status(502).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Não foi possível apagar a mensagem no WhatsApp.',
        });
      }
    }
  );

  app.get('/api/whatsapp/incoming', async (req: Request, res: Response) => {
    const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
    const sinceRaw = req.query.since;
    const since =
      typeof sinceRaw === 'string' && /^\d+$/.test(sinceRaw)
        ? Number(sinceRaw)
        : 0;
    const matching = tenant.incomingQueue
      .filter((m) => (m.queuedAt || m.timestamp) > since)
      .sort((a, b) => (a.queuedAt || a.timestamp) - (b.queuedAt || b.timestamp));
    const batchSize = 500;
    const messages = matching.slice(0, batchSize);
    res.json({ messages, hasMore: matching.length > batchSize });
  });

  app.post(
    '/api/whatsapp/media-store',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
      const body = req.body as
        | {
            msgId?: unknown;
            mediaUrl?: unknown;
            fileName?: unknown;
            mediaType?: unknown;
          }
        | undefined;
      const msgId = typeof body?.msgId === 'string' ? body.msgId.trim() : '';
      const mediaUrl =
        typeof body?.mediaUrl === 'string' && body.mediaUrl.startsWith('data:')
          ? body.mediaUrl.trim()
          : '';
      const fileName =
        typeof body?.fileName === 'string' ? body.fileName.trim() : undefined;
      const mediaType =
        typeof body?.mediaType === 'string' ? body.mediaType.trim() : undefined;

      if (!msgId || !mediaUrl) {
        res.status(400).json({ ok: false, error: 'msgId e mediaUrl obrigatórios.' });
        return;
      }
      await tenant.saveMessageMedia(msgId, mediaUrl, fileName, mediaType);
      res.json({
        ok: true,
        rawUrl: `/api/whatsapp/media-raw/${encodeURIComponent(
          tenant.companyId
        )}/${encodeURIComponent(msgId)}`,
      });
    }
  );

  app.get('/api/whatsapp/media-diagnostics', async (req: Request, res: Response) => {
    const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
    res.json({ ok: true, diagnostics: tenant.getMediaDiagnostics() });
  });

  app.get('/api/whatsapp/media/:msgId', async (req: Request, res: Response) => {
    const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
    const msgId = typeof req.params.msgId === 'string' ? req.params.msgId.trim() : '';
    const remoteJid =
      typeof req.query.remoteJid === 'string' ? req.query.remoteJid.trim() : undefined;
    const phone =
      typeof req.query.phone === 'string' ? req.query.phone.trim() : undefined;
    const tsRaw = typeof req.query.timestamp === 'string' ? Number(req.query.timestamp) : undefined;
    const timestamp = tsRaw && Number.isFinite(tsRaw) ? tsRaw : undefined;

    if (!msgId) {
      res.status(400).json({ ok: false, error: 'ID da mensagem ausente.' });
      return;
    }
    try {
      const recovered = await tenant.getOrDownloadMessageMedia(msgId, {
        remoteJid,
        phone,
        timestamp,
      });
      if (recovered && recovered.mediaUrl) {
        const cleanId = msgId.replace(/^wa-in-/, '').trim();
        res.json({
          ok: true,
          mediaUrl: recovered.mediaUrl,
          rawUrl: `/api/whatsapp/media-raw/${encodeURIComponent(
            tenant.companyId
          )}/${encodeURIComponent(cleanId || msgId)}`,
          fileName: recovered.fileName,
          type: recovered.type,
        });
        return;
      }
      res.status(200).json({
        ok: false,
        notFound: true,
        error: 'Arquivo não encontrado no servidor nem no aparelho conectado.',
      });
    } catch (err: any) {
      res.status(500).json({
        ok: false,
        error: err?.message || 'Erro ao recuperar mídia da mensagem.',
      });
    }
  });

  app.get(
    '/api/whatsapp/media-raw/:companyId/:msgId',
    async (req: Request, res: Response) => {
      const companyIdParam =
        typeof req.params.companyId === 'string' && req.params.companyId.trim()
          ? req.params.companyId.trim()
          : extractCompanyIdFromReq(req);
      const msgId = typeof req.params.msgId === 'string' ? req.params.msgId.trim() : '';
      const remoteJid =
        typeof req.query.remoteJid === 'string' ? req.query.remoteJid.trim() : undefined;
      const phone =
        typeof req.query.phone === 'string' ? req.query.phone.trim() : undefined;
      const tsRaw = typeof req.query.timestamp === 'string' ? Number(req.query.timestamp) : undefined;
      const timestamp = tsRaw && Number.isFinite(tsRaw) ? tsRaw : undefined;
      const forceDownload = req.query.download === '1' || req.query.download === 'true';

      if (!msgId) {
        res.status(400).send('ID da mensagem ausente.');
        return;
      }
      try {
        const tenant = await getOrInitWaTenant(companyIdParam);
        const recovered = await tenant.getOrDownloadMessageMedia(msgId, {
          remoteJid,
          phone,
          timestamp,
        });
        if (!recovered || !recovered.mediaUrl || !recovered.mediaUrl.startsWith('data:')) {
          res.status(404).send('Mídia não encontrada no servidor.');
          return;
        }

        const commaIdx = recovered.mediaUrl.indexOf(',');
        if (commaIdx <= 0) {
          res.status(404).send('Formato de mídia inválido.');
          return;
        }
        const headerPart = recovered.mediaUrl.slice(0, commaIdx);
        const base64Part = recovered.mediaUrl.slice(commaIdx + 1);
        const mimeMatch = headerPart.match(/^data:([^;]+)/i);
        let mime = mimeMatch ? mimeMatch[1].trim() : 'application/octet-stream';
        if (recovered.type === 'pdf' && (!mime || mime === 'application/octet-stream')) {
          mime = 'application/pdf';
        } else if (recovered.type === 'audio' && (!mime || mime === 'application/octet-stream')) {
          mime = 'audio/ogg';
        } else if (recovered.type === 'video' && (!mime || mime === 'application/octet-stream')) {
          mime = 'video/mp4';
        } else if (recovered.type === 'image' && (!mime || mime === 'application/octet-stream')) {
          mime = 'image/jpeg';
        }

        const buffer = Buffer.from(base64Part, 'base64');
        const safeName = (recovered.fileName || `arquivo_${msgId}`)
          .replace(/["\r\n\\]/g, '_')
          .slice(0, 120);

        res.setHeader('Content-Type', mime);
        res.setHeader(
          'Content-Disposition',
          `${forceDownload ? 'attachment' : 'inline'}; filename="${safeName}"`
        );
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'public, max-age=86400');

        const range = req.headers.range;
        if (range) {
          const parts = range.replace(/bytes=/, '').split('-');
          const start = parseInt(parts[0], 10);
          const end = parts[1] ? parseInt(parts[1], 10) : buffer.length - 1;
          if (!isNaN(start) && !isNaN(end) && start >= 0 && end < buffer.length && start <= end) {
            const chunkSize = end - start + 1;
            res.status(206);
            res.setHeader('Content-Range', `bytes ${start}-${end}/${buffer.length}`);
            res.setHeader('Content-Length', String(chunkSize));
            res.end(buffer.subarray(start, end + 1));
            return;
          }
        }

        res.setHeader('Content-Length', String(buffer.length));
        res.end(buffer);
      } catch (err) {
        console.error('[Baileys] Error streaming media-raw:', err);
        res.status(500).send('Erro ao carregar arquivo.');
      }
    }
  );

  // --- Automated Follow-Ups Scheduler API (Isolated per companyId + connectionId) ---
  app.get('/api/whatsapp/followups', async (req: Request, res: Response) => {
    const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
    const jobs = Array.from(tenant.scheduledFollowUps.values()).sort(
      (a, b) => b.updatedAt - a.updatedAt
    );
    res.json({ jobs });
  });

  app.post(
    '/api/whatsapp/followups/schedule',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
      const body = req.body as
        | {
            id?: unknown;
            contactId?: unknown;
            contactName?: unknown;
            phone?: unknown;
            jid?: unknown;
            message?: unknown;
            scheduledAt?: unknown;
          }
        | undefined;

      const id = typeof body?.id === 'string' ? body.id.trim() : '';
      const contactId =
        typeof body?.contactId === 'string' ? body.contactId.trim().slice(0, 100) : '';
      const contactName =
        typeof body?.contactName === 'string'
          ? body.contactName.trim().slice(0, 140)
          : '';
      const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
      const jid = typeof body?.jid === 'string' ? body.jid.trim() : '';
      const message = typeof body?.message === 'string' ? body.message.trim() : '';
      const scheduledAt =
        typeof body?.scheduledAt === 'number' && Number.isFinite(body.scheduledAt)
          ? body.scheduledAt
          : NaN;

      if (!/^[a-zA-Z0-9_-]{3,80}$/.test(id)) {
        res.status(400).json({ error: 'ID de follow-up inválido.' });
        return;
      }
      if (jid && !tenant.isValidTargetJid(jid)) {
        res.status(400).json({ error: 'Identificador JID inválido.' });
        return;
      }
      const digits = phone.replace(/\D/g, '');
      if (!jid && (digits.length < 10 || digits.length > 15)) {
        res.status(400).json({
          error: 'Contato sem número de WhatsApp válido para envio automático.',
        });
        return;
      }
      if (!message || message.length > 4096) {
        res.status(400).json({
          error: 'A mensagem do follow-up deve ter entre 1 e 4096 caracteres.',
        });
        return;
      }
      if (!Number.isFinite(scheduledAt) || scheduledAt <= 0) {
        res.status(400).json({ error: 'Data/horário de agendamento inválido.' });
        return;
      }

      const existing = tenant.scheduledFollowUps.get(id);
      if (
        existing &&
        existing.status === 'sent' &&
        existing.scheduledAt === scheduledAt &&
        existing.message === message
      ) {
        res.json({ ok: true, job: existing });
        return;
      }

      const job: ScheduledFollowUpJob = {
        id,
        contactId,
        contactName: contactName || phone,
        phone,
        jid: jid || undefined,
        message,
        scheduledAt,
        status: 'pending',
        updatedAt: Date.now(),
      };

      tenant.scheduledFollowUps.set(id, job);
      tenant.persistFollowUps();

      if (job.scheduledAt <= Date.now()) {
        void tenant.processDueFollowUps();
      }

      res.json({ ok: true, job });
    }
  );

  app.delete(
    '/api/whatsapp/followups/:id',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const tenant = await getOrInitWaTenant(extractWhatsAppSessionKeyFromReq(req));
      const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!/^[a-zA-Z0-9_-]{3,80}$/.test(id)) {
        res.status(400).json({ error: 'ID de follow-up inválido.' });
        return;
      }
      tenant.scheduledFollowUps.delete(id);
      tenant.persistFollowUps();
      res.json({ ok: true });
    }
  );

  // Run automated follow-up dispatcher every 10 seconds across all active company tenants
  setInterval(() => {
    for (const tenant of waTenants.values()) {
      void tenant.processDueFollowUps();
    }
  }, 10_000);

  // Serve Laema brand favicon (uses uploaded Laema logo from PostgreSQL/disk when configured, or falls back to /public/favicon.svg)
  const serveLaemaFavicon = async (_req: Request, res: Response) => {
    try {
      const rec = await loadCompanyWorkspaceRecord(
        DEFAULT_COMPANY_ID,
        BASE_AUTH_DIR,
        DATA_DIR
      );
      const rawLogo =
        (typeof rec.config?.logoUrl === 'string' && rec.config.logoUrl.trim()) ||
        (typeof rec.workspace?.logoUrl === 'string' && rec.workspace.logoUrl.trim()) ||
        '';

      if (rawLogo.startsWith('data:image/')) {
        const match = rawLogo.match(
          /^data:(image\/(?:png|jpeg|jpg|webp|gif|x-icon|vnd\.microsoft\.icon|svg\+xml));base64,([A-Za-z0-9+/=\s]+)$/i
        );
        if (match) {
          const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
          const buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
          res.setHeader('Content-Type', mime);
          res.setHeader('Cache-Control', 'no-cache');
          if (mime === 'image/svg+xml') {
            res.setHeader('Content-Security-Policy', 'sandbox');
          }
          res.send(buf);
          return;
        }
      } else if (/^https:\/\//i.test(rawLogo)) {
        try {
          const parsedUrl = new URL(rawLogo);
          if (parsedUrl.protocol === 'https:') {
            res.setHeader('Cache-Control', 'no-cache');
            res.redirect(302, parsedUrl.toString());
            return;
          }
        } catch {
          // Invalid URL -> fall back to static SVG favicon
        }
      }
    } catch {
      // Fall back to static SVG favicon
    }

    const candidates = [
      path.resolve(__dirname, 'public', 'favicon.svg'),
      path.resolve(__dirname, 'dist', 'favicon.svg'),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(candidate);
        return;
      }
    }
    res.status(404).end();
  };

  app.get('/api/system/version', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json({
      ok: true,
      version: RUNTIME_APP_VERSION,
      releaseDate: RUNTIME_APP_RELEASE_DATE,
      bootAt: SERVER_BOOT_AT,
    });
  });

  app.get('/api/brand/favicon', (req, res) => {
    void serveLaemaFavicon(req, res);
  });
  app.get('/favicon.ico', (req, res) => {
    void serveLaemaFavicon(req, res);
  });

  // Mount Vite dev server in development or static dist in production
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('index.html') ||
            filePath.endsWith('sw.js') ||
            filePath.endsWith('sw-notifications.js') ||
            filePath.endsWith('registerSW.js') ||
            filePath.endsWith('manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const handleGracefulShutdown = () => {
    for (const tenant of waTenants.values()) {
      tenant.gracefulCloseForDeploy();
    }
  };
  process.once('SIGTERM', handleGracefulShutdown);
  process.once('SIGINT', handleGracefulShutdown);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Laema CRM SaaS Multi-Tenant] Server running on http://0.0.0.0:${PORT}`);
    // Auto-resume existing Baileys sessions for all registered companies AND their extra WhatsApp lines
    void (async () => {
      try {
        const registry = await loadSaasRegistry(DATA_DIR);
        const sessionKeysToResume = new Set<string>();
        for (const comp of registry) {
          sessionKeysToResume.add(sanitizeCompanyId(comp.id));
          try {
            const wsRec = await loadCompanyWorkspaceRecord(comp.id, BASE_AUTH_DIR, DATA_DIR);
            const rawLines =
              (wsRec?.config as { whatsappConnections?: Array<{ id?: string }> } | null)
                ?.whatsappConnections ||
              (wsRec?.workspace as { whatsappConnections?: Array<{ id?: string }> } | null)
                ?.whatsappConnections ||
              [];
            if (Array.isArray(rawLines)) {
              for (const ln of rawLines) {
                if (ln?.id && ln.id !== 'default') {
                  sessionKeysToResume.add(buildWhatsAppSessionKey(comp.id, ln.id));
                }
              }
            }
          } catch {
            // Ignore workspace read errors during boot
          }
        }
        // Also scan .baileys_auth/tenants for any persisted multi-line session folders
        try {
          const tenantsDir = path.join(BASE_AUTH_DIR, 'tenants');
          if (fs.existsSync(tenantsDir)) {
            for (const entry of fs.readdirSync(tenantsDir)) {
              if (entry.includes('__')) {
                sessionKeysToResume.add(sanitizeCompanyId(entry));
              }
            }
          }
        } catch {
          // Ignore fs scan errors
        }

        for (const sessionKey of sessionKeysToResume) {
          const tenant = await getOrInitWaTenant(sessionKey);
          if (
            tenant.getProvider() === 'baileys' &&
            fs.existsSync(path.join(tenant.paths.authDir, 'creds.json'))
          ) {
            void tenant.startBaileysSession(false);
          }
        }
      } catch (err) {
        console.error('[Baileys Multi-Tenant] Startup auto-resume warning:', err);
      }
    })();

    // Automatic storage maintenance: purge all cached video files & old >30d media and reclaim DB space safely
    const runMediaStorageMaintenance = async () => {
      try {
        const cutoffMs = Date.now() - 30 * 24 * 60 * 60 * 1000;
        for (const folder of ['media', 'media_meta']) {
          const baseDir = path.join(DATA_DIR, folder);
          if (!fs.existsSync(baseDir)) continue;
          for (const compDir of fs.readdirSync(baseDir)) {
            const fullCompDir = path.join(baseDir, compDir);
            let st: fs.Stats;
            try {
              st = fs.statSync(fullCompDir);
            } catch {
              continue;
            }
            if (!st.isDirectory()) continue;
            for (const fileName of fs.readdirSync(fullCompDir)) {
              const filePath = path.join(fullCompDir, fileName);
              try {
                const fStat = fs.statSync(filePath);
                if (fStat.mtimeMs < cutoffMs || fStat.size > 6_500_000) {
                  fs.rmSync(filePath, { force: true });
                  continue;
                }
                if (folder === 'media_meta' && fStat.size < 32_768) {
                  const raw = fs.readFileSync(filePath, 'utf8');
                  if (raw.includes('"crmType":"video"') || raw.includes('"mediaType":"video"') || raw.includes('"mediaType":"ptv"')) {
                    fs.rmSync(filePath, { force: true });
                  }
                } else if (folder === 'media' && fileName.endsWith('.json')) {
                  // Inspect tail/head without loading huge buffers for video tag
                  const fd = fs.openSync(filePath, 'r');
                  try {
                    const headBuf = Buffer.alloc(Math.min(512, fStat.size));
                    fs.readSync(fd, headBuf, 0, headBuf.length, 0);
                    const headStr = headBuf.toString('utf8');
                    const tailStart = Math.max(0, fStat.size - 512);
                    const tailBuf = Buffer.alloc(fStat.size - tailStart);
                    fs.readSync(fd, tailBuf, 0, tailBuf.length, tailStart);
                    const tailStr = tailBuf.toString('utf8');
                    if (
                      headStr.includes('data:video/') ||
                      tailStr.includes('"type":"video"')
                    ) {
                      fs.rmSync(filePath, { force: true });
                    }
                  } finally {
                    fs.closeSync(fd);
                  }
                }
              } catch {
                // Ignore individual file errors
              }
            }
          }
        }
      } catch {
        // Ignore disk cleanup warnings
      }

      if (isPostgresReady()) {
        await pgPurgeVideosAndPruneOldMedia({
          maxMediaAgeDays: 30,
          maxLiveMediaBudgetBytes: 150 * 1024 * 1024,
          runVacuumFull: true,
        });
      }
    };

    setTimeout(() => {
      void runMediaStorageMaintenance();
    }, 3000);

    setInterval(() => {
      void runMediaStorageMaintenance();
    }, 12 * 60 * 60 * 1000);
  });
}

void bootstrap();


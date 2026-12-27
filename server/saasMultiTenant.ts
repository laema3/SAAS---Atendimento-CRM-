import crypto from 'node:crypto';
import type { Express, Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  INITIAL_COMPANY,
  LAEMA_PRIMARY_COMPANY,
  LS_GUARATO_COMPANY,
} from '../src/data/seedData.ts';
import type {
  CompanyFeatureFlags,
  CompanyNiche,
  CompanyWorkspace,
  SaasCompanyStatus,
  SaasCompanySummary,
  SaasPlanId,
  SaasSegmentItem,
  SectionId,
  TeamUser,
} from '../src/types/crm.ts';
import {
  DEFAULT_CLOSING_REASONS,
  DEFAULT_MASTER_SECTIONS,
  DEFAULT_SAAS_SEGMENTS,
  DEFAULT_SCHEDULING_CONFIG,
  LAEMA_MASTER_PASS_REV,
  SCHEDULING_DEFAULT_NICHES,
  WHATSAPP_ORDERS_DEFAULT_NICHES,
  resolveCompanyFeatures,
} from '../src/types/crm.ts';
import {
  buildDefaultOrderConfigForNiche,
  getNicheBlueprint,
} from '../src/data/nicheBlueprints.ts';
import {
  hasPostgresConfig,
  initPostgresStore,
  isPostgresReady,
  pgDeleteRecord,
  pgGetRecord,
  pgSetRecord,
} from './postgresStore.ts';

export const DEFAULT_COMPANY_ID = 'laema';
export const LS_GUARATO_COMPANY_ID = 'ls_guarato';
const SAAS_REGISTRY_PG_KEY = 'saas_companies_registry';

export function sanitizeCompanyId(raw?: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_COMPANY_ID;
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleaned.length < 2 || cleaned.length > 96) return DEFAULT_COMPANY_ID;
  if (/^dedet/i.test(cleaned)) return LS_GUARATO_COMPANY_ID;
  return cleaned;
}

export function sanitizeConnectionId(raw?: unknown): string {
  if (typeof raw !== 'string') return 'default';
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36);
  if (!cleaned || cleaned === 'default') return 'default';
  return cleaned;
}

export function buildWhatsAppSessionKey(
  rawCompanyId: string,
  rawConnectionId?: unknown
): string {
  const companyId = sanitizeCompanyId(rawCompanyId);
  const connectionId = sanitizeConnectionId(rawConnectionId);
  if (connectionId === 'default') {
    return companyId;
  }
  return `${companyId}__${connectionId}`;
}

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyStoredPassword(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  if (expected.startsWith('scrypt$')) {
    const parts = expected.split('$');
    if (parts.length === 3) {
      const salt = parts[1];
      const storedHex = parts[2];
      try {
        const derived = crypto.scryptSync(provided, salt, 32).toString('hex');
        return safeTimingEqual(derived, storedHex);
      } catch {
        return false;
      }
    }
    return false;
  }
  return safeTimingEqual(provided, expected);
}

const modulePassAttempts = new Map<string, { count: number; resetAt: number }>();
const MODULE_PASS_WINDOW_MS = 5 * 60 * 1000;
const MODULE_PASS_MAX_ATTEMPTS = 12;

interface SuperAdminSessionEntry {
  userId: string;
  email: string;
  expiresAt: number;
}

const SUPER_ADMIN_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SUPER_ADMIN_SESSIONS = 500;
const SAAS_TOKEN_PREFIX = 'laema_sa1.';

const globalSaasAuthStore = globalThis as typeof globalThis & {
  __laemaSuperAdminSessions?: Map<string, SuperAdminSessionEntry>;
  __laemaRevokedSuperAdminTokens?: Set<string>;
  __laemaSuperAdminSecret?: string;
};

const superAdminSessions = (globalSaasAuthStore.__laemaSuperAdminSessions ??=
  new Map<string, SuperAdminSessionEntry>());
const revokedSuperAdminTokens = (globalSaasAuthStore.__laemaRevokedSuperAdminTokens ??=
  new Set<string>());

function getSuperAdminSigningSecret(): string {
  if (globalSaasAuthStore.__laemaSuperAdminSecret) {
    return globalSaasAuthStore.__laemaSuperAdminSecret;
  }
  const envSecret = (
    process.env.LAEMA_SAAS_ADMIN_SECRET ||
    process.env.SESSION_SECRET ||
    ''
  ).trim();
  if (envSecret.length >= 24) {
    globalSaasAuthStore.__laemaSuperAdminSecret = envSecret;
    return envSecret;
  }
  const keyDir = path.join(process.cwd(), '.baileys_data');
  const keyFile = path.join(keyDir, 'saas_admin_signing.key');
  try {
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, 'utf8').trim();
      if (existing.length >= 32) {
        globalSaasAuthStore.__laemaSuperAdminSecret = existing;
        return existing;
      }
    }
    fs.mkdirSync(keyDir, { recursive: true });
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyFile, generated, { mode: 0o600 });
    globalSaasAuthStore.__laemaSuperAdminSecret = generated;
    return generated;
  } catch {
    const fallback = crypto
      .createHash('sha256')
      .update(`laema-saas-fallback:${process.cwd()}`)
      .digest('hex');
    globalSaasAuthStore.__laemaSuperAdminSecret = fallback;
    return fallback;
  }
}

function signSuperAdminPayload(encodedPayload: string): string {
  return crypto
    .createHmac('sha256', getSuperAdminSigningSecret())
    .update(encodedPayload)
    .digest('hex');
}

function issueSuperAdminToken(userId: string, email: string): string {
  const now = Date.now();
  for (const [key, entry] of superAdminSessions.entries()) {
    if (entry.expiresAt <= now) superAdminSessions.delete(key);
  }
  while (superAdminSessions.size >= MAX_SUPER_ADMIN_SESSIONS) {
    const oldest = superAdminSessions.keys().next().value;
    if (!oldest) break;
    superAdminSessions.delete(oldest);
  }
  const expiresAt = now + SUPER_ADMIN_SESSION_TTL_MS;
  const payloadObj = {
    uid: userId,
    em: email,
    exp: expiresAt,
    n: crypto.randomBytes(8).toString('hex'),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const signature = signSuperAdminPayload(encodedPayload);
  const token = `${SAAS_TOKEN_PREFIX}${encodedPayload}.${signature}`;
  superAdminSessions.set(token, {
    userId,
    email,
    expiresAt,
  });
  return token;
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.get('authorization') || '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token.length >= 32 ? token : null;
}

function verifySuperAdminSession(req: Request): SuperAdminSessionEntry | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  if (revokedSuperAdminTokens.has(token)) return null;

  const now = Date.now();
  const cached = superAdminSessions.get(token);
  if (cached) {
    if (cached.expiresAt <= now) {
      superAdminSessions.delete(token);
      return null;
    }
    return cached;
  }

  // Stateless HMAC verification so LAEMA Master sessions survive server restarts/updates
  if (!token.startsWith(SAAS_TOKEN_PREFIX)) return null;
  const body = token.slice(SAAS_TOKEN_PREFIX.length);
  const dotIdx = body.indexOf('.');
  if (dotIdx <= 0) return null;
  const encodedPayload = body.slice(0, dotIdx);
  const providedSig = body.slice(dotIdx + 1);
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = signSuperAdminPayload(encodedPayload);
  if (!safeTimingEqual(providedSig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as { uid?: string; em?: string; exp?: number };
    if (
      typeof parsed?.uid !== 'string' ||
      typeof parsed?.em !== 'string' ||
      typeof parsed?.exp !== 'number' ||
      parsed.exp <= now
    ) {
      return null;
    }
    const entry: SuperAdminSessionEntry = {
      userId: parsed.uid,
      email: parsed.em,
      expiresAt: parsed.exp,
    };
    superAdminSessions.set(token, entry);
    return entry;
  } catch {
    return null;
  }
}

function revokeSuperAdminSession(req: Request): void {
  const token = extractBearerToken(req);
  if (token) {
    superAdminSessions.delete(token);
    revokedSuperAdminTokens.add(token);
    if (revokedSuperAdminTokens.size > 1000) {
      const oldest = revokedSuperAdminTokens.values().next().value;
      if (oldest) revokedSuperAdminTokens.delete(oldest);
    }
  }
}

function requireSuperAdmin(req: Request, res: Response, next: NextFunction): void {
  const session = verifySuperAdminSession(req);
  if (!session) {
    res.status(403).json({
      ok: false,
      error: 'Acesso restrito exclusivamente ao usuário Master do SaaS.',
    });
    return;
  }
  next();
}

function checkModulePassRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = modulePassAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    if (modulePassAttempts.size > 1000) {
      for (const [k, v] of modulePassAttempts.entries()) {
        if (now > v.resetAt) modulePassAttempts.delete(k);
      }
    }
    modulePassAttempts.set(key, { count: 1, resetAt: now + MODULE_PASS_WINDOW_MS });
    return true;
  }
  if (entry.count >= MODULE_PASS_MAX_ATTEMPTS) {
    return false;
  }
  entry.count += 1;
  return true;
}

function sanitizeLinkedCompanyIds(
  rawIds: unknown,
  selfCompanyId: string,
  validIds: Set<string>,
  allowLaema = false
): string[] {
  if (!Array.isArray(rawIds)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawIds) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const cid = sanitizeCompanyId(raw);
    if (cid === selfCompanyId) continue;
    if (!allowLaema && cid === DEFAULT_COMPANY_ID) continue;
    if (!validIds.has(cid)) continue;
    if (seen.has(cid)) continue;
    seen.add(cid);
    out.push(cid);
  }
  return out;
}

export function extractCompanyIdFromReq(req: Request): string {
  const fromHeader = req.get('x-company-id');
  if (fromHeader && fromHeader.trim()) {
    return sanitizeCompanyId(fromHeader);
  }
  const fromQuery = req.query?.companyId;
  if (typeof fromQuery === 'string' && fromQuery.trim()) {
    return sanitizeCompanyId(fromQuery);
  }
  const body = req.body as { companyId?: unknown; workspace?: { id?: unknown } } | undefined;
  if (typeof body?.companyId === 'string' && body.companyId.trim()) {
    return sanitizeCompanyId(body.companyId);
  }
  if (typeof body?.workspace?.id === 'string' && body.workspace.id.trim()) {
    return sanitizeCompanyId(body.workspace.id);
  }
  return DEFAULT_COMPANY_ID;
}

export function extractConnectionIdFromReq(req: Request): string {
  const fromHeader = req.get('x-connection-id');
  if (fromHeader && fromHeader.trim()) {
    return sanitizeConnectionId(fromHeader);
  }
  const fromQuery = req.query?.connectionId;
  if (typeof fromQuery === 'string' && fromQuery.trim()) {
    return sanitizeConnectionId(fromQuery);
  }
  const body = req.body as { connectionId?: unknown } | undefined;
  if (typeof body?.connectionId === 'string' && body.connectionId.trim()) {
    return sanitizeConnectionId(body.connectionId);
  }
  return 'default';
}

export function extractWhatsAppSessionKeyFromReq(req: Request): string {
  return buildWhatsAppSessionKey(
    extractCompanyIdFromReq(req),
    extractConnectionIdFromReq(req)
  );
}

export interface CompanyStoragePaths {
  companyId: string;
  authDir: string;
  contactsFile: string;
  followupsFile: string;
  workspaceFile: string;
  pgAuthKey: string;
  pgContactsKey: string;
  pgFollowupsKey: string;
  pgWorkspaceKey: string;
  pgConfigKey: string;
}

export function getCompanyStoragePaths(
  rawCompanyId: string,
  authBaseDir: string,
  dataBaseDir: string
): CompanyStoragePaths {
  const companyId = sanitizeCompanyId(rawCompanyId);
  // ONLY 'ls_guarato' (LS Guarato LTDA) uses the legacy unprefixed authDir/files/keys so its existing WhatsApp session & DB data stay 100% intact.
  // 'laema' (primary SaaS admin) and ALL other companies ALWAYS use strictly isolated tenant directories and keys!
  const isLegacyUnprefixed = companyId === LS_GUARATO_COMPANY_ID;
  return {
    companyId,
    authDir: isLegacyUnprefixed
      ? authBaseDir
      : path.join(authBaseDir, 'tenants', companyId),
    contactsFile: isLegacyUnprefixed
      ? path.join(dataBaseDir, 'contacts.json')
      : path.join(dataBaseDir, `contacts_${companyId}.json`),
    followupsFile: isLegacyUnprefixed
      ? path.join(dataBaseDir, 'scheduled_followups.json')
      : path.join(dataBaseDir, `scheduled_followups_${companyId}.json`),
    workspaceFile: isLegacyUnprefixed
      ? path.join(dataBaseDir, 'workspace.json')
      : path.join(dataBaseDir, `workspace_${companyId}.json`),
    pgAuthKey: isLegacyUnprefixed ? 'wa_baileys_auth' : `wa_baileys_auth:${companyId}`,
    pgContactsKey: isLegacyUnprefixed ? 'wa_contacts' : `wa_contacts:${companyId}`,
    pgFollowupsKey: isLegacyUnprefixed ? 'wa_followups' : `wa_followups:${companyId}`,
    pgWorkspaceKey: isLegacyUnprefixed
      ? 'company_workspace'
      : `company_workspace:${companyId}`,
    pgConfigKey: isLegacyUnprefixed ? 'company_config' : `company_config:${companyId}`,
  };
}

interface CachedWorkspaceRecord {
  workspace: Record<string, unknown> | null;
  config: Record<string, unknown> | null;
  updatedAt: number;
  configUpdatedAt: number;
  cachedAt: number;
}

const WORKSPACE_CACHE_MAX_ENTRIES = 60;
const workspaceTimestampCache = new Map<
  string,
  { updatedAt: number; configUpdatedAt: number }
>();
const workspaceRecordCache = new Map<string, CachedWorkspaceRecord>();
const diskWriteQueueByCompany = new Map<string, Promise<void>>();
let saasRegistryCache: { companies: SaasCompanySummary[]; loadedAt: number } | null = null;
const SAAS_REGISTRY_CACHE_TTL_MS = 60_000;

function setWorkspaceRecordCache(
  companyId: string,
  rec: {
    workspace: Record<string, unknown> | null;
    config: Record<string, unknown> | null;
    updatedAt: number;
    configUpdatedAt: number;
  }
): void {
  if (
    !workspaceRecordCache.has(companyId) &&
    workspaceRecordCache.size >= WORKSPACE_CACHE_MAX_ENTRIES
  ) {
    const oldestKey = workspaceRecordCache.keys().next().value;
    if (oldestKey) workspaceRecordCache.delete(oldestKey);
  }
  workspaceRecordCache.set(companyId, {
    ...rec,
    cachedAt: Date.now(),
  });
  workspaceTimestampCache.set(companyId, {
    updatedAt: rec.updatedAt,
    configUpdatedAt: rec.configUpdatedAt,
  });
}

function enqueueAsyncDiskWrite(companyId: string, filePath: string, dataBaseDir: string, serialized: string): void {
  const prev = diskWriteQueueByCompany.get(companyId) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      try {
        await fs.promises.mkdir(dataBaseDir, { recursive: true });
        await fs.promises.writeFile(filePath, serialized, 'utf8');
      } catch (diskErr) {
        console.error(`[Workspace:${companyId}] Disk cache write warning:`, diskErr);
      }
    });
  diskWriteQueueByCompany.set(companyId, next);
}

export function getCachedWorkspaceTimestamps(
  rawCompanyId: string
): { updatedAt: number; configUpdatedAt: number } | null {
  const companyId = sanitizeCompanyId(rawCompanyId);
  return workspaceTimestampCache.get(companyId) || null;
}

function serverExtractMsgEpochMs(m: Record<string, unknown>): number {
  if (typeof m.timestampMs === 'number' && m.timestampMs > 946_684_800_000) {
    return m.timestampMs;
  }
  const id = typeof m.id === 'string' ? m.id : '';
  const match = id.match(/(?:msg|sys|m|wa|claim|close|reopen)[^\d]*(\d{13})/);
  if (match) {
    const parsed = Number(match[1]);
    if (parsed > 946_684_800_000) return parsed;
  }
  const tsStr = typeof m.timestamp === 'string' ? m.timestamp.trim() : '';
  const brMatch = tsStr.match(
    /(\d{2})\/(\d{2})\/(\d{4})(?:\D+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/
  );
  if (brMatch) {
    const parsedUtc = Date.UTC(
      Number(brMatch[3]),
      Number(brMatch[2]) - 1,
      Number(brMatch[1]),
      (brMatch[4] ? Number(brMatch[4]) : 0) + 3,
      brMatch[5] ? Number(brMatch[5]) : 0,
      brMatch[6] ? Number(brMatch[6]) : 0,
      0
    );
    if (Number.isFinite(parsedUtc) && parsedUtc > 946_684_800_000) {
      return parsedUtc;
    }
  }
  return 0;
}

function serverCanonicalPhoneKey(raw: unknown): string {
  const str = typeof raw === 'string' ? raw : '';
  if (!str || str.includes('@g.us') || str.includes('g.us')) return '';
  const digits = str.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('55') && digits.length === 13 && digits[4] === '9') {
    return `${digits.slice(0, 4)}${digits.slice(5)}`;
  }
  if (digits.startsWith('55') && digits.length === 12) {
    return digits;
  }
  if (digits.length === 11 && digits[2] === '9') {
    return `55${digits.slice(0, 2)}${digits.slice(3)}`;
  }
  if (digits.length === 10) {
    return `55${digits}`;
  }
  return digits.length >= 10 ? digits : '';
}

function serverGetWaStanzaId(m: Record<string, unknown>): string {
  if (typeof m.waMessageId === 'string' && m.waMessageId.trim()) {
    return m.waMessageId.trim().replace(/^wa-in-/, '');
  }
  if (typeof m.id === 'string' && m.id.startsWith('wa-in-')) {
    return m.id.slice('wa-in-'.length).trim();
  }
  return '';
}

function serverParseAgentEchoHeader(txt: string): { headerName: string; cleanBody: string } {
  const match = txt.match(/^\*([^*\n:]{1,60}):\*\s*\r?\n([\s\S]*)$/);
  if (match) {
    return { headerName: match[1].trim(), cleanBody: match[2] };
  }
  return { headerName: '', cleanBody: txt };
}

function serverNormCompareText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function serverMergeMessagePair(
  prev: Record<string, unknown>,
  next: Record<string, unknown>
): Record<string, unknown> {
  const prevId = typeof prev.id === 'string' ? prev.id : '';
  const nextId = typeof next.id === 'string' ? next.id : '';
  const prevIsEcho = prevId.startsWith('wa-in-');
  const nextIsEcho = nextId.startsWith('wa-in-');
  const isDeleted = Boolean(prev.deleted || next.deleted);

  if (prev.sender === 'agent' && next.sender === 'agent' && prevIsEcho !== nextIsEcho) {
    const crm = prevIsEcho ? next : prev;
    const echo = prevIsEcho ? prev : next;
    const echoParsed = serverParseAgentEchoHeader(
      typeof echo.text === 'string' ? echo.text : ''
    );
    const stanzaId = serverGetWaStanzaId(crm) || serverGetWaStanzaId(echo);
    if (isDeleted) {
      return {
        ...echo,
        ...crm,
        id: crm.id,
        waMessageId: stanzaId || undefined,
        deleted: true,
        deletedAt:
          Math.max(
            typeof prev.deletedAt === 'number' ? prev.deletedAt : 0,
            typeof next.deletedAt === 'number' ? next.deletedAt : 0
          ) || Date.now(),
        text: 'Mensagem apagada',
        mediaUrl: undefined,
        fileName: undefined,
      };
    }
    return {
      ...echo,
      ...crm,
      id: crm.id,
      sender: 'agent',
      senderName:
        crm.senderName || echo.senderName || echoParsed.headerName || undefined,
      text: crm.text ?? echoParsed.cleanBody,
      waMessageId: stanzaId || undefined,
      mediaUrl: crm.mediaUrl || echo.mediaUrl,
      fileName: crm.fileName || echo.fileName,
      replyTo: crm.replyTo || echo.replyTo,
      timestamp: crm.timestamp || echo.timestamp,
      timestampMs: crm.timestampMs || echo.timestampMs,
    };
  }

  if (isDeleted) {
    return {
      ...prev,
      ...next,
      deleted: true,
      deletedAt:
        Math.max(
          typeof prev.deletedAt === 'number' ? prev.deletedAt : 0,
          typeof next.deletedAt === 'number' ? next.deletedAt : 0
        ) || Date.now(),
      text: 'Mensagem apagada',
      mediaUrl: undefined,
      fileName: undefined,
    };
  }

  const prevEditedAt = typeof prev.editedAt === 'number' ? prev.editedAt : 0;
  const nextEditedAt = typeof next.editedAt === 'number' ? next.editedAt : 0;
  const usePrevEdit =
    Boolean(prev.edited) && (!next.edited || prevEditedAt >= nextEditedAt);
  const stanzaId = serverGetWaStanzaId(next) || serverGetWaStanzaId(prev);
  return {
    ...prev,
    ...next,
    senderName: prev.senderName || next.senderName,
    text: usePrevEdit ? prev.text : next.text ?? prev.text,
    edited: Boolean(prev.edited || next.edited) || undefined,
    editedAt: Math.max(prevEditedAt, nextEditedAt) || undefined,
    waMessageId: stanzaId || undefined,
    mediaUrl: prev.mediaUrl || next.mediaUrl,
    fileName: prev.fileName || next.fileName,
    replyTo: prev.replyTo || next.replyTo,
    audioTranscription: next.audioTranscription || prev.audioTranscription,
    audioTranscribedAt: next.audioTranscribedAt || prev.audioTranscribedAt,
  };
}

function deduplicateServerMessagesList(
  rawMsgs: unknown[]
): { messages: Record<string, unknown>[]; changed: boolean } {
  const out: Record<string, unknown>[] = [];
  const idxById = new Map<string, number>();
  const idxByWaId = new Map<string, number>();
  let changed = false;

  for (const raw of rawMsgs) {
    if (!raw || typeof raw !== 'object') {
      changed = true;
      continue;
    }
    const m = raw as Record<string, unknown>;
    const mid = typeof m.id === 'string' ? m.id : '';
    if (!mid) {
      changed = true;
      continue;
    }

    const existingById = idxById.get(mid);
    if (existingById !== undefined) {
      changed = true;
      const merged = serverMergeMessagePair(out[existingById], m);
      out[existingById] = merged;
      const wId = serverGetWaStanzaId(merged);
      if (wId) idxByWaId.set(wId, existingById);
      continue;
    }

    const waId = serverGetWaStanzaId(m);
    if (waId && idxByWaId.has(waId)) {
      const existingByWa = idxByWaId.get(waId)!;
      changed = true;
      const merged = serverMergeMessagePair(out[existingByWa], m);
      out[existingByWa] = merged;
      idxById.set(mid, existingByWa);
      if (typeof merged.id === 'string') idxById.set(merged.id, existingByWa);
      continue;
    }

    if (m.sender === 'agent') {
      const mIsEcho = mid.startsWith('wa-in-');
      let matchedIdx = -1;
      for (let i = out.length - 1; i >= 0; i -= 1) {
        const cand = out[i];
        if (cand.sender !== 'agent') continue;
        const candId = typeof cand.id === 'string' ? cand.id : '';
        const candIsEcho = candId.startsWith('wa-in-');
        if (mIsEcho === candIsEcho) continue;

        const crm = mIsEcho ? cand : m;
        const echo = mIsEcho ? m : cand;
        if (serverGetWaStanzaId(crm)) continue;

        const crmBody = serverNormCompareText(crm.text);
        const echoRaw = serverNormCompareText(echo.text);
        const echoParsed = serverParseAgentEchoHeader(
          typeof echo.text === 'string' ? echo.text : ''
        );
        const echoClean = serverNormCompareText(echoParsed.cleanBody);
        const crmSender = serverNormCompareText(crm.senderName);
        const echoHeader = serverNormCompareText(echoParsed.headerName);

        const textMatch =
          crmBody.length > 0 &&
          (crmBody === echoRaw ||
            (crmBody === echoClean &&
              (!crmSender || !echoHeader || crmSender === echoHeader)));
        const mediaMatch =
          Boolean(crm.type && crm.type !== 'text') &&
          crm.type === echo.type &&
          serverNormCompareText(crm.fileName || crm.text) ===
            serverNormCompareText(echo.fileName || echo.text);

        if (!textMatch && !mediaMatch) continue;

        const crmTsStr = typeof crm.timestamp === 'string' ? crm.timestamp.trim() : '';
        const echoTsStr = typeof echo.timestamp === 'string' ? echo.timestamp.trim() : '';
        const sameTsStr = Boolean(crmTsStr && crmTsStr === echoTsStr);
        const crmEpoch = serverExtractMsgEpochMs(crm);
        const echoEpoch = serverExtractMsgEpochMs(echo);
        const closeEpoch =
          crmEpoch > 0 && echoEpoch > 0 && Math.abs(crmEpoch - echoEpoch) <= 10 * 60_000;

        if (sameTsStr || closeEpoch) {
          matchedIdx = i;
          break;
        }
      }

      if (matchedIdx >= 0) {
        changed = true;
        const merged = serverMergeMessagePair(out[matchedIdx], m);
        out[matchedIdx] = merged;
        idxById.set(mid, matchedIdx);
        if (typeof merged.id === 'string') idxById.set(merged.id, matchedIdx);
        const mergedWa = serverGetWaStanzaId(merged);
        if (mergedWa) idxByWaId.set(mergedWa, matchedIdx);
        continue;
      }
    }

    if (m.sender === 'system') {
      const mtxt = typeof m.text === 'string' ? m.text : '';
      const isClientReopen =
        mid.startsWith('sys-reopen-client-') ||
        mtxt.startsWith('Nova mensagem do cliente — conversa aberta');
      if (isClientReopen) {
        const waAnchor = mid.match(/(wa-in-.+)$/)?.[1] || '';
        const mEpoch = serverExtractMsgEpochMs(m);
        const mTsStr = typeof m.timestamp === 'string' ? m.timestamp.trim() : '';
        const dupReopen = out.some((cand) => {
          if (cand.sender !== 'system') return false;
          const cid = typeof cand.id === 'string' ? cand.id : '';
          const ctxt = typeof cand.text === 'string' ? cand.text : '';
          if (
            !cid.startsWith('sys-reopen-client-') &&
            !ctxt.startsWith('Nova mensagem do cliente — conversa aberta')
          ) {
            return false;
          }
          if (waAnchor && cid.endsWith(waAnchor)) return true;
          const cTsStr = typeof cand.timestamp === 'string' ? cand.timestamp.trim() : '';
          if (mTsStr && mTsStr === cTsStr) return true;
          const cEpoch = serverExtractMsgEpochMs(cand);
          return mEpoch > 0 && cEpoch > 0 && Math.abs(mEpoch - cEpoch) <= 120_000;
        });
        if (dupReopen) {
          changed = true;
          continue;
        }
      }

      const isClaimBanner =
        mid.startsWith('sys-claim-') || mtxt.startsWith('Atendimento assumido por ');
      if (isClaimBanner) {
        const normClaim = serverNormCompareText(mtxt);
        const mEpoch = serverExtractMsgEpochMs(m);
        const mTsStr = typeof m.timestamp === 'string' ? m.timestamp.trim() : '';
        const prevLast = out[out.length - 1];
        if (prevLast && prevLast.sender === 'system') {
          const pNorm = serverNormCompareText(prevLast.text);
          const pTsStr =
            typeof prevLast.timestamp === 'string' ? prevLast.timestamp.trim() : '';
          const pEpoch = serverExtractMsgEpochMs(prevLast);
          if (
            normClaim &&
            normClaim === pNorm &&
            ((mTsStr && mTsStr === pTsStr) ||
              (mEpoch > 0 && pEpoch > 0 && Math.abs(mEpoch - pEpoch) <= 60_000))
          ) {
            changed = true;
            continue;
          }
        }
      }
    }

    const newIdx = out.length;
    out.push(m);
    idxById.set(mid, newIdx);
    if (waId) idxByWaId.set(waId, newIdx);
  }

  return { messages: out, changed };
}

function deduplicateServerWorkspaceRecords(
  ws: Record<string, unknown> | null
): { data: Record<string, unknown> | null; changed: boolean } {
  if (!ws || typeof ws !== 'object' || !Array.isArray(ws.conversations)) {
    return { data: ws, changed: false };
  }

  const rawContacts = Array.isArray(ws.contacts)
    ? (ws.contacts as Record<string, unknown>[])
    : [];
  const contactById = new Map<string, Record<string, unknown>>();
  for (const ct of rawContacts) {
    if (ct && typeof ct === 'object' && typeof ct.id === 'string' && ct.id) {
      contactById.set(ct.id, ct);
    }
  }

  const rawConvs = ws.conversations as Record<string, unknown>[];
  const dedupedConvs: Record<string, unknown>[] = [];
  const idxById = new Map<string, number>();
  const idxByLinePhone = new Map<string, number>();
  const idxByLineContact = new Map<string, number>();
  let changed = false;

  const isPreferredConvId = (idA: string, idB: string): boolean => {
    const aHas55 = /^conv-wa-(?:[^-]+-)?55\d{10,11}$/.test(idA);
    const bHas55 = /^conv-wa-(?:[^-]+-)?55\d{10,11}$/.test(idB);
    if (aHas55 !== bHas55) return aHas55;
    return false;
  };

  for (const rawConv of rawConvs) {
    if (!rawConv || typeof rawConv !== 'object' || typeof rawConv.id !== 'string' || !rawConv.id) {
      changed = true;
      continue;
    }

    const cid = rawConv.id;
    const connId =
      typeof rawConv.connectionId === 'string' && rawConv.connectionId.trim()
        ? rawConv.connectionId.trim()
        : 'default';
    const contactId = typeof rawConv.contactId === 'string' ? rawConv.contactId : '';
    const ct = contactId ? contactById.get(contactId) : undefined;
    const isGroup = Boolean(
      (typeof ct?.whatsappJid === 'string' && ct.whatsappJid.includes('@g.us')) ||
        (typeof ct?.phone === 'string' && ct.phone.includes('g.us')) ||
        contactId.includes('g.us')
    );

    const pKey = isGroup
      ? ''
      : serverCanonicalPhoneKey(ct?.phone) ||
        serverCanonicalPhoneKey(ct?.whatsappJid) ||
        serverCanonicalPhoneKey(contactId) ||
        serverCanonicalPhoneKey(cid);

    const linePhoneKey = pKey ? `${connId}:ph:${pKey}` : '';
    const lineContactKey = contactId ? `${connId}:ct:${contactId}` : '';

    const rawMsgs = Array.isArray(rawConv.messages) ? rawConv.messages : [];
    const msgDedupe = deduplicateServerMessagesList(rawMsgs);
    if (msgDedupe.changed) changed = true;

    const existingIdx =
      idxById.get(cid) ??
      (linePhoneKey ? idxByLinePhone.get(linePhoneKey) : undefined) ??
      (lineContactKey ? idxByLineContact.get(lineContactKey) : undefined);

    if (existingIdx === undefined) {
      const lastMsg = msgDedupe.messages[msgDedupe.messages.length - 1];
      const cleanedConv: Record<string, unknown> = msgDedupe.changed
        ? {
            ...rawConv,
            messages: msgDedupe.messages,
            lastMessage:
              (typeof lastMsg?.text === 'string' && lastMsg.text) || rawConv.lastMessage,
            lastMessageTime:
              (typeof lastMsg?.timestamp === 'string' && lastMsg.timestamp) ||
              rawConv.lastMessageTime,
          }
        : rawConv;
      const newIdx = dedupedConvs.length;
      dedupedConvs.push(cleanedConv);
      idxById.set(cid, newIdx);
      if (linePhoneKey) idxByLinePhone.set(linePhoneKey, newIdx);
      if (lineContactKey) idxByLineContact.set(lineContactKey, newIdx);
    } else {
      changed = true;
      const prevConv = dedupedConvs[existingIdx];
      const prevMsgs = Array.isArray(prevConv.messages)
        ? (prevConv.messages as unknown[])
        : [];
      const combinedDedupe = deduplicateServerMessagesList([
        ...prevMsgs,
        ...msgDedupe.messages,
      ]);
      const sortedMsgs = combinedDedupe.messages
        .sort((a, b) => serverExtractMsgEpochMs(a) - serverExtractMsgEpochMs(b))
        .slice(-120);
      const lastMsg = sortedMsgs[sortedMsgs.length - 1];

      const prevClaimed = Boolean(prevConv.claimedByAssignee && prevConv.assigneeId);
      const nextClaimed = Boolean(rawConv.claimedByAssignee && rawConv.assigneeId);
      const preferNext =
        (Number(rawConv.transfersCount) || 0) > (Number(prevConv.transfersCount) || 0) ||
        (nextClaimed && !prevClaimed) ||
        (rawConv.status === 'aberta' && prevConv.status === 'finalizada');
      const primary = preferNext ? rawConv : prevConv;
      const secondary = preferNext ? prevConv : rawConv;
      const prevId = String(prevConv.id);
      const canonicalId = isPreferredConvId(cid, prevId)
        ? cid
        : isPreferredConvId(prevId, cid)
        ? prevId
        : String(primary.id);

      const mergedConv: Record<string, unknown> = {
        ...secondary,
        ...primary,
        id: canonicalId,
        contactId: primary.contactId || secondary.contactId,
        transfersCount: Math.max(
          Number(prevConv.transfersCount) || 0,
          Number(rawConv.transfersCount) || 0
        ),
        messages: sortedMsgs,
        lastMessage:
          (typeof lastMsg?.text === 'string' && lastMsg.text) ||
          primary.lastMessage ||
          secondary.lastMessage,
        lastMessageTime:
          (typeof lastMsg?.timestamp === 'string' && lastMsg.timestamp) ||
          primary.lastMessageTime ||
          secondary.lastMessageTime,
      };

      dedupedConvs[existingIdx] = mergedConv;
      idxById.set(cid, existingIdx);
      idxById.set(canonicalId, existingIdx);
      if (linePhoneKey) idxByLinePhone.set(linePhoneKey, existingIdx);
      if (lineContactKey) idxByLineContact.set(lineContactKey, existingIdx);
    }
  }

  return {
    data: changed ? { ...ws, conversations: dedupedConvs } : ws,
    changed,
  };
}

export async function loadCompanyWorkspaceRecord(
  rawCompanyId: string,
  authBaseDir: string,
  dataBaseDir: string
): Promise<{
  workspace: Record<string, unknown> | null;
  config: Record<string, unknown> | null;
  updatedAt: number;
  configUpdatedAt: number;
}> {
  const paths = getCompanyStoragePaths(rawCompanyId, authBaseDir, dataBaseDir);
  const cached = workspaceRecordCache.get(paths.companyId);
  if (cached && (cached.workspace || cached.config)) {
    return {
      workspace: cached.workspace,
      config: cached.config,
      updatedAt: cached.updatedAt,
      configUpdatedAt: cached.configUpdatedAt,
    };
  }
  if (hasPostgresConfig() && !isPostgresReady()) {
    await initPostgresStore();
  }

  const migrateLaemaMasterPassword = (
    obj: Record<string, unknown> | null
  ): { data: Record<string, unknown> | null; changed: boolean } => {
    if (!obj || paths.companyId !== DEFAULT_COMPANY_ID) {
      return { data: obj, changed: false };
    }
    const rawUsers = Array.isArray(obj.users) ? obj.users : [];
    let changed = false;
    let foundMaster = false;
    const nextUsers = rawUsers.map((entry) => {
      if (!entry || typeof entry !== 'object') return entry;
      const u = entry as Record<string, unknown>;
      const emailLower =
        typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
      const currentRev =
        typeof u.passwordSyncRev === 'number' ? u.passwordSyncRev : 0;
      if (emailLower === 'lazaro@laemasolucoes.com.br') {
        foundMaster = true;
        if (currentRev < LAEMA_MASTER_PASS_REV) {
          changed = true;
          return {
            ...u,
            password: 'admlsg*30*',
            passwordSyncRev: LAEMA_MASTER_PASS_REV,
          };
        }
      }
      return u;
    });
    if (!foundMaster) {
      changed = true;
      nextUsers.unshift({
        ...(LAEMA_PRIMARY_COMPANY.users[0] as unknown as Record<string, unknown>),
      });
    }
    return {
      data: changed ? { ...obj, users: nextUsers } : obj,
      changed,
    };
  };

  if (isPostgresReady()) {
    const [wsRec, cfgRec] = await Promise.all([
      pgGetRecord<Record<string, unknown>>(paths.pgWorkspaceKey),
      pgGetRecord<Record<string, unknown>>(paths.pgConfigKey),
    ]);

    if (wsRec?.payload || cfgRec?.payload) {
      const cfgOverlay =
        cfgRec?.payload &&
        Array.isArray(cfgRec.payload.users) &&
        cfgRec.payload.users.length === 0 &&
        Array.isArray(wsRec?.payload?.users) &&
        wsRec!.payload!.users.length > 0
          ? { ...cfgRec.payload, users: wsRec!.payload!.users }
          : cfgRec?.payload || {};

      const wsPassMig = wsRec?.payload
        ? migrateLaemaMasterPassword({
            ...wsRec.payload,
            ...cfgOverlay,
            id: paths.companyId,
          })
        : cfgRec?.payload
        ? migrateLaemaMasterPassword({ ...cfgOverlay, id: paths.companyId })
        : { data: null, changed: false };
      const wsDedupe = deduplicateServerWorkspaceRecords(wsPassMig.data);
      const wsMig = {
        data: wsDedupe.data,
        changed: wsPassMig.changed || wsDedupe.changed,
      };
      const cfgMig = migrateLaemaMasterPassword(cfgRec?.payload || null);
      const updatedAt = Math.max(wsRec?.updatedAt || 0, cfgRec?.updatedAt || 0);
      const configUpdatedAt = cfgRec?.updatedAt || updatedAt;

      if (wsMig.changed || cfgMig.changed) {
        const nextTs = Math.max(updatedAt + 1, Date.now());
        await Promise.all([
          wsMig.data ? pgSetRecord(paths.pgWorkspaceKey, wsMig.data, nextTs) : Promise.resolve(true),
          cfgMig.data ? pgSetRecord(paths.pgConfigKey, cfgMig.data, nextTs) : Promise.resolve(true),
        ]);
        const result = {
          workspace: wsMig.data,
          config: cfgMig.data,
          updatedAt: nextTs,
          configUpdatedAt: nextTs,
        };
        setWorkspaceRecordCache(paths.companyId, result);
        return result;
      }

      const result = {
        workspace: wsMig.data,
        config: cfgMig.data,
        updatedAt,
        configUpdatedAt,
      };
      setWorkspaceRecordCache(paths.companyId, result);
      return result;
    }
  }

  if (fs.existsSync(paths.workspaceFile)) {
    try {
      const raw = fs.readFileSync(paths.workspaceFile, 'utf8');
      const parsed = JSON.parse(raw) as {
        workspace?: Record<string, unknown> | null;
        config?: Record<string, unknown> | null;
        updatedAt?: number;
        configUpdatedAt?: number;
      };
      const cfgOverlay =
        parsed.config &&
        Array.isArray(parsed.config.users) &&
        parsed.config.users.length === 0 &&
        Array.isArray(parsed.workspace?.users) &&
        parsed.workspace!.users.length > 0
          ? { ...parsed.config, users: parsed.workspace!.users }
          : parsed.config || {};

      const wsPassMig = parsed.workspace
        ? migrateLaemaMasterPassword({
            ...parsed.workspace,
            ...cfgOverlay,
            id: paths.companyId,
          })
        : parsed.config
        ? migrateLaemaMasterPassword({ ...cfgOverlay, id: paths.companyId })
        : { data: null, changed: false };
      const wsDedupe = deduplicateServerWorkspaceRecords(wsPassMig.data);
      const wsMig = {
        data: wsDedupe.data,
        changed: wsPassMig.changed || wsDedupe.changed,
      };
      const cfgMig = migrateLaemaMasterPassword(parsed.config || null);
      let updatedAt = Number(parsed.updatedAt) || 0;
      let configUpdatedAt = Number(parsed.configUpdatedAt) || updatedAt;

      if (wsMig.changed || cfgMig.changed) {
        const nextTs = Math.max(updatedAt + 1, Date.now());
        updatedAt = nextTs;
        configUpdatedAt = nextTs;
        try {
          fs.writeFileSync(
            paths.workspaceFile,
            JSON.stringify({
              workspace: wsMig.data,
              config: cfgMig.data,
              updatedAt: nextTs,
              configUpdatedAt: nextTs,
            }),
            'utf8'
          );
        } catch {}
      }

      const result = {
        workspace: wsMig.data,
        config: cfgMig.data,
        updatedAt,
        configUpdatedAt,
      };
      setWorkspaceRecordCache(paths.companyId, result);
      return result;
    } catch {
      // Ignore parse error
    }
  }

  workspaceTimestampCache.set(paths.companyId, { updatedAt: 0, configUpdatedAt: 0 });
  return {
    workspace: null,
    config: null,
    updatedAt: 0,
    configUpdatedAt: 0,
  };
}

export async function sanitizeWorkspacePayloadCompanyLinks(
  rawCompanyId: string,
  authBaseDir: string,
  dataBaseDir: string,
  body: {
    workspace?: Record<string, unknown>;
    config?: Record<string, unknown>;
  }
): Promise<void> {
  const companyId = sanitizeCompanyId(rawCompanyId);
  const wsHasUsers = Array.isArray(body.workspace?.users);
  const cfgHasUsers = Array.isArray(body.config?.users);
  if (!wsHasUsers && !cfgHasUsers) return;

  const registry = await loadSaasRegistry(dataBaseDir);
  const validIds = new Set(registry.map((c) => c.id));

  if (companyId === DEFAULT_COMPANY_ID) {
    const sanitizeForLaema = (users: unknown[]): unknown[] =>
      users.map((entry) => {
        if (!entry || typeof entry !== 'object') return entry;
        const userObj = entry as Record<string, unknown>;
        const role = typeof userObj.role === 'string' ? userObj.role : 'usuario';
        const linked =
          role === 'master' || role === 'administrativo'
            ? sanitizeLinkedCompanyIds(
                userObj.linkedCompanyIds,
                companyId,
                validIds,
                true
              )
            : [];
        return { ...userObj, linkedCompanyIds: linked };
      });

    if (wsHasUsers && body.workspace) {
      body.workspace.users = sanitizeForLaema(body.workspace.users as unknown[]);
    }
    if (cfgHasUsers && body.config) {
      body.config.users = sanitizeForLaema(body.config.users as unknown[]);
    }
    return;
  }

  // Non-LAEMA companies cannot create or alter linkedCompanyIds via workspace sync;
  // only existing links previously provisioned by LAEMA Admin are preserved on matching admin/master users.
  const existingRec = await loadCompanyWorkspaceRecord(
    companyId,
    authBaseDir,
    dataBaseDir
  );
  const existingLinksByUserId = new Map<string, string[]>();
  const existingSources = [
    existingRec.config?.users,
    existingRec.workspace?.users,
  ];
  for (const src of existingSources) {
    if (!Array.isArray(src)) continue;
    for (const u of src) {
      if (!u || typeof u !== 'object') continue;
      const uRec = u as Record<string, unknown>;
      const uid = typeof uRec.id === 'string' ? uRec.id : '';
      if (!uid || existingLinksByUserId.has(uid)) continue;
      const role = typeof uRec.role === 'string' ? uRec.role : 'usuario';
      existingLinksByUserId.set(
        uid,
        role === 'master' || role === 'administrativo'
          ? sanitizeLinkedCompanyIds(
              uRec.linkedCompanyIds,
              companyId,
              validIds,
              false
            )
          : []
      );
    }
  }

  const stripClientLinks = (users: unknown[]): unknown[] =>
    users.map((entry) => {
      if (!entry || typeof entry !== 'object') return entry;
      const userObj = entry as Record<string, unknown>;
      const uid = typeof userObj.id === 'string' ? userObj.id : '';
      const role = typeof userObj.role === 'string' ? userObj.role : 'usuario';
      const preserved =
        (role === 'master' || role === 'administrativo') && uid
          ? existingLinksByUserId.get(uid) || []
          : [];
      return { ...userObj, linkedCompanyIds: preserved };
    });

  if (wsHasUsers && body.workspace) {
    body.workspace.users = stripClientLinks(body.workspace.users as unknown[]);
  }
  if (cfgHasUsers && body.config) {
    body.config.users = stripClientLinks(body.config.users as unknown[]);
  }
}

export async function saveCompanyWorkspaceRecord(
  rawCompanyId: string,
  authBaseDir: string,
  dataBaseDir: string,
  body: {
    workspace?: Record<string, unknown>;
    config?: Record<string, unknown>;
    updatedAt?: number;
  }
): Promise<{ ok: boolean; pgSaved: boolean; updatedAt: number }> {
  const paths = getCompanyStoragePaths(rawCompanyId, authBaseDir, dataBaseDir);
  if (hasPostgresConfig() && !isPostgresReady()) {
    await initPostgresStore();
  }

  // Reuse in-memory cached record instead of blocking with sync disk reads + redundant PG SELECTs on every save
  let existingRec = workspaceRecordCache.get(paths.companyId) || null;
  if (!existingRec) {
    const loaded = await loadCompanyWorkspaceRecord(paths.companyId, authBaseDir, dataBaseDir);
    existingRec = { ...loaded, cachedAt: Date.now() };
  }

  const prevCached = workspaceTimestampCache.get(paths.companyId);
  const updatedAt = Math.max(
    Date.now(),
    (prevCached?.updatedAt || 0) + 1,
    (existingRec.updatedAt || 0) + 1
  );

  // Collect existing server-side users with passwordSyncRev AND existing internalMessages
  // so stale browser tabs/caches can never overwrite passwords or drop concurrent internal chat messages.
  const existingUsersByKey = new Map<string, { password?: string; passwordSyncRev: number }>();
  const existingInternalMsgs: Record<string, unknown>[] = [];
  let maxExistingResetEpoch = Number(existingRec.workspace?.contactsResetEpoch) || 0;
  const registerExistingUsers = (src: unknown) => {
    if (!Array.isArray(src)) return;
    for (const entry of src) {
      if (!entry || typeof entry !== 'object') continue;
      const u = entry as Record<string, unknown>;
      const rev = typeof u.passwordSyncRev === 'number' ? u.passwordSyncRev : 0;
      const pass = typeof u.password === 'string' ? u.password : undefined;
      if (!pass || rev <= 0) continue;
      const emailLower =
        typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
      const uid = typeof u.id === 'string' ? u.id : '';
      for (const k of [emailLower ? `email:${emailLower}` : '', uid ? `id:${uid}` : '']) {
        if (!k) continue;
        const prev = existingUsersByKey.get(k);
        if (!prev || rev > prev.passwordSyncRev) {
          existingUsersByKey.set(k, { password: pass, passwordSyncRev: rev });
        }
      }
    }
  };
  const collectInternalMsgs = (src: unknown) => {
    if (!Array.isArray(src)) return;
    for (const item of src) {
      if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).id === 'string') {
        existingInternalMsgs.push(item as Record<string, unknown>);
      }
    }
  };
  registerExistingUsers(existingRec.config?.users);
  registerExistingUsers(existingRec.workspace?.users);
  collectInternalMsgs(existingRec.workspace?.internalMessages);

  const mergeServerInternalMessages = (
    incomingWorkspace: Record<string, unknown>
  ): Record<string, unknown> => {
    const incomingEpoch = Number(incomingWorkspace.contactsResetEpoch) || 0;
    if (incomingEpoch > maxExistingResetEpoch) {
      return incomingWorkspace;
    }
    const incomingMsgs = Array.isArray(incomingWorkspace.internalMessages)
      ? (incomingWorkspace.internalMessages as Record<string, unknown>[])
      : [];
    const byId = new Map<string, Record<string, unknown>>();
    const upsertMsg = (m: Record<string, unknown>) => {
      if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !m.id) return;
      const prev = byId.get(m.id);
      if (!prev) {
        byId.set(m.id, m);
        return;
      }
      const prevReads = Array.isArray(prev.readByUsers)
        ? (prev.readByUsers as string[])
        : [];
      const currReads = Array.isArray(m.readByUsers)
        ? (m.readByUsers as string[])
        : [];
      const mergedReads = Array.from(new Set([...prevReads, ...currReads]));
      const prevCleared = Array.isArray(prev.clearedByUsers)
        ? (prev.clearedByUsers as string[])
        : [];
      const currCleared = Array.isArray(m.clearedByUsers)
        ? (m.clearedByUsers as string[])
        : [];
      const mergedCleared = Array.from(new Set([...prevCleared, ...currCleared]));
      byId.set(m.id, {
        ...prev,
        ...m,
        read: Boolean(prev.read || m.read),
        ...(mergedReads.length > 0 ? { readByUsers: mergedReads } : {}),
        ...(mergedCleared.length > 0 ? { clearedByUsers: mergedCleared } : {}),
      });
    };
    for (const m of existingInternalMsgs) upsertMsg(m);
    for (const m of incomingMsgs) upsertMsg(m);
    const mergedList = Array.from(byId.values())
      .filter((m) => {
        const recId = typeof m.recipientId === 'string' ? m.recipientId : 'all';
        if (!recId || recId === 'all') return true;
        const senderId = typeof m.senderId === 'string' ? m.senderId : '';
        const cleared = Array.isArray(m.clearedByUsers)
          ? (m.clearedByUsers as string[])
          : [];
        return !(senderId && cleared.includes(senderId) && cleared.includes(recId));
      })
      .sort((a, b) => (Number(a.timestampMs) || 0) - (Number(b.timestampMs) || 0))
      .slice(-300);
    return {
      ...incomingWorkspace,
      internalMessages: mergedList,
    };
  };

  const protectUserPasswords = (
    obj: Record<string, unknown> | undefined
  ): Record<string, unknown> | undefined => {
    if (!obj || !Array.isArray(obj.users)) return obj;
    const nextUsers = obj.users.map((entry) => {
      if (!entry || typeof entry !== 'object') return entry;
      const u = entry as Record<string, unknown>;
      const emailLower =
        typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
      const uid = typeof u.id === 'string' ? u.id : '';
      const incomingRev =
        typeof u.passwordSyncRev === 'number' ? u.passwordSyncRev : 0;

      const serverRec =
        (emailLower ? existingUsersByKey.get(`email:${emailLower}`) : undefined) ||
        (uid ? existingUsersByKey.get(`id:${uid}`) : undefined);

      if (serverRec && serverRec.password && incomingRev < serverRec.passwordSyncRev) {
        return {
          ...u,
          password: serverRec.password,
          passwordSyncRev: serverRec.passwordSyncRev,
        };
      }

      if (
        paths.companyId === DEFAULT_COMPANY_ID &&
        emailLower === 'lazaro@laemasolucoes.com.br' &&
        incomingRev < LAEMA_MASTER_PASS_REV
      ) {
        return {
          ...u,
          password: 'admlsg*30*',
          passwordSyncRev: LAEMA_MASTER_PASS_REV,
        };
      }

      return u;
    });
    return { ...obj, users: nextUsers };
  };

  const mergeServerContactsAndConversations = (
    incomingWorkspace: Record<string, unknown>
  ): Record<string, unknown> => {
    const incomingEpoch = Number(incomingWorkspace.contactsResetEpoch) || 0;
    if (incomingEpoch > maxExistingResetEpoch) {
      return incomingWorkspace;
    }
    const existingWs = existingRec.workspace;
    if (!existingWs || typeof existingWs !== 'object') {
      return incomingWorkspace;
    }

    // 1. Merge contacts (union by id; incoming wins for fields of existing contacts, never drop server contacts)
    const existingContacts = Array.isArray(existingWs.contacts)
      ? (existingWs.contacts as Record<string, unknown>[])
      : [];
    const incomingContacts = Array.isArray(incomingWorkspace.contacts)
      ? (incomingWorkspace.contacts as Record<string, unknown>[])
      : [];
    const contactById = new Map<string, Record<string, unknown>>();
    for (const c of existingContacts) {
      if (c && typeof c === 'object' && typeof c.id === 'string' && c.id) {
        contactById.set(c.id, c);
      }
    }
    for (const c of incomingContacts) {
      if (c && typeof c === 'object' && typeof c.id === 'string' && c.id) {
        const prev = contactById.get(c.id);
        contactById.set(c.id, prev ? { ...prev, ...c } : c);
      }
    }

    // 2. Merge conversations & messages (union by id, never lose active human claims or concurrent messages)
    const existingConvs = Array.isArray(existingWs.conversations)
      ? (existingWs.conversations as Record<string, unknown>[])
      : [];
    const incomingConvs = Array.isArray(incomingWorkspace.conversations)
      ? (incomingWorkspace.conversations as Record<string, unknown>[])
      : [];

    const extractMsgTs = (m: Record<string, unknown>): number => {
      if (typeof m.timestampMs === 'number' && m.timestampMs > 946_684_800_000) {
        return m.timestampMs;
      }
      const id = typeof m.id === 'string' ? m.id : '';
      const match = id.match(/(?:msg|sys|m|wa|claim|close|reopen)[^\d]*(\d{13})/);
      if (match) {
        const parsed = Number(match[1]);
        if (parsed > 946_684_800_000) return parsed;
      }
      const tsStr = typeof m.timestamp === 'string' ? m.timestamp.trim() : '';
      const brMatch = tsStr.match(
        /(\d{2})\/(\d{2})\/(\d{4})(?:\D+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/
      );
      if (brMatch) {
        // Brazil (America/Sao_Paulo) is UTC-3: add 3 hours to convert local wall-clock to UTC epoch
        const parsedUtc = Date.UTC(
          Number(brMatch[3]),
          Number(brMatch[2]) - 1,
          Number(brMatch[1]),
          (brMatch[4] ? Number(brMatch[4]) : 0) + 3,
          brMatch[5] ? Number(brMatch[5]) : 0,
          brMatch[6] ? Number(brMatch[6]) : 0,
          0
        );
        if (Number.isFinite(parsedUtc) && parsedUtc > 946_684_800_000) {
          return parsedUtc;
        }
      }
      return 0;
    };

    const normalizeServerMsgText = (raw: unknown): string =>
      typeof raw === 'string'
        ? raw
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/\*/g, '')
            .trim()
            .toLowerCase()
        : '';

    const isLegacyAutoCloseReasonServer = (raw: unknown): boolean => {
      const norm = normalizeServerMsgText(raw);
      if (!norm) return false;
      return (
        norm.includes('encerrado automaticamente') ||
        norm.includes('fim do dia') ||
        norm.includes('autoclose')
      );
    };

    const isServerAutoCloseMsg = (m: Record<string, unknown>): boolean => {
      const mid = typeof m.id === 'string' ? m.id : '';
      const mtxt = normalizeServerMsgText(m.text);
      return (
        mid.startsWith('sys-autoclose-') ||
        mid.startsWith('msg-autoclose-') ||
        mtxt.includes('encerrado automaticamente') ||
        mtxt.includes('fim do dia')
      );
    };

    const isServerClosingMsg = (m: Record<string, unknown>): boolean => {
      const mid = typeof m.id === 'string' ? m.id : '';
      const mtxt = typeof m.text === 'string' ? m.text : '';
      if (
        mid.startsWith('sys-autoclose-') ||
        mid.startsWith('msg-autoclose-') ||
        mid.startsWith('msg-close-') ||
        mid.startsWith('sys-close-')
      ) {
        return true;
      }
      if (
        m.sender === 'system' &&
        (mtxt.startsWith('Atendimento finalizado') || mtxt.startsWith('Atendimento fechado'))
      ) {
        return true;
      }
      if (m.sender === 'agent') {
        const normTxt = normalizeServerMsgText(mtxt);
        if (
          normTxt.startsWith('seu atendimento foi finalizado') ||
          normTxt.startsWith('atendimento foi finalizado') ||
          normTxt.includes('seu atendimento foi finalizado. caso precise')
        ) {
          return true;
        }
      }
      return false;
    };

    const isServerReopenOrClaimMsg = (m: Record<string, unknown>): boolean => {
      const mid = typeof m.id === 'string' ? m.id : '';
      const mtxt = typeof m.text === 'string' ? m.text : '';
      const normTxt = normalizeServerMsgText(mtxt);
      // Never treat automatic reopen markers (e.g. returning client or auto follow-up)
      // as valid manual reopens.
      if (
        normTxt.includes('automaticamente') ||
        normTxt.includes('retorno do cliente') ||
        normTxt.includes('follow-up automatico')
      ) {
        return false;
      }
      if (
        mid.startsWith('sys-reopen-manual-') ||
        mid.startsWith('sys-reopen-client-') ||
        mid.startsWith('sys-reopen-') ||
        mid.startsWith('sys-claim-') ||
        mid.startsWith('msg-claim-')
      ) {
        return true;
      }
      return (
        m.sender === 'system' &&
        (mtxt.startsWith('Conversa reaberta') ||
          mtxt.startsWith('Nova mensagem do cliente — conversa aberta') ||
          mtxt.startsWith('Atendimento assumido por '))
      );
    };

    const getClaimTs = (conv: Record<string, unknown>): number => {
      let latest =
        typeof conv.claimedAt === 'number' && conv.claimedAt > 0 ? conv.claimedAt : 0;
      const msgs = Array.isArray(conv.messages)
        ? (conv.messages as Record<string, unknown>[])
        : [];
      for (let i = msgs.length - 1; i >= 0; i -= 1) {
        const m = msgs[i];
        if (!m || typeof m !== 'object') continue;
        const mid = typeof m.id === 'string' ? m.id : '';
        const txt = typeof m.text === 'string' ? m.text : '';
        if (
          mid.startsWith('sys-claim-') ||
          (m.sender === 'system' && txt.startsWith('Atendimento assumido por '))
        ) {
          const ts = extractMsgTs(m);
          if (ts > latest) latest = ts;
          break;
        }
      }
      return latest;
    };

    const getReleaseTs = (conv: Record<string, unknown>): number => {
      let latest =
        typeof conv.claimReleasedAt === 'number' && conv.claimReleasedAt > 0
          ? conv.claimReleasedAt
          : 0;
      const msgs = Array.isArray(conv.messages)
        ? (conv.messages as Record<string, unknown>[])
        : [];
      for (let i = msgs.length - 1; i >= 0; i -= 1) {
        const m = msgs[i];
        if (!m || typeof m !== 'object') continue;
        const txt = typeof m.text === 'string' ? m.text : '';
        if (
          isServerClosingMsg(m) ||
          isServerReopenOrClaimMsg(m) ||
          (m.sender === 'system' &&
            (txt.includes('reativou a triagem') ||
              txt.startsWith('Transferido') ||
              txt.includes('transferida')))
        ) {
          const ts = extractMsgTs(m);
          if (ts > latest) latest = ts;
          break;
        }
      }
      return latest;
    };

    const isLatestClosed = (msgs: Record<string, unknown>[]): boolean => {
      for (let i = msgs.length - 1; i >= 0; i -= 1) {
        const m = msgs[i];
        if (!m || typeof m !== 'object') continue;
        if (isServerClosingMsg(m)) return true;
        if (isServerReopenOrClaimMsg(m)) return false;
      }
      return false;
    };

    const convById = new Map<string, Record<string, unknown>>();
    for (const ec of existingConvs) {
      if (ec && typeof ec === 'object' && typeof ec.id === 'string' && ec.id) {
        convById.set(ec.id, ec);
      }
    }

    for (const ic of incomingConvs) {
      if (!ic || typeof ic !== 'object' || typeof ic.id !== 'string' || !ic.id) continue;
      const ec = convById.get(ic.id);
      if (!ec) {
        convById.set(ic.id, ic);
        continue;
      }

      // Union messages by id, preserving deletions (tombstones) and latest edits.
      // Reject defunct automatic end-of-day closures sent by outdated/unreloaded browser tabs.
      const existingMsgs = Array.isArray(ec.messages)
        ? (ec.messages as Record<string, unknown>[])
        : [];
      const rawIncomingMsgs = Array.isArray(ic.messages)
        ? (ic.messages as Record<string, unknown>[])
        : [];
      const icIsDefunctAutoClose =
        ic.status === 'finalizada' &&
        ec.status !== 'finalizada' &&
        (isLegacyAutoCloseReasonServer(ic.closingReason) ||
          rawIncomingMsgs.some((m) => m && isServerAutoCloseMsg(m)));
      const incomingMsgs = icIsDefunctAutoClose
        ? rawIncomingMsgs.filter((m) => !m || !isServerAutoCloseMsg(m))
        : rawIncomingMsgs;
      const msgIdxById = new Map<string, number>();
      const mergedMsgs: Record<string, unknown>[] = [];
      for (const m of [...existingMsgs, ...incomingMsgs]) {
        if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !m.id) continue;
        const idx = msgIdxById.get(m.id);
        if (idx !== undefined) {
          const prev = mergedMsgs[idx];
          const isDeleted = Boolean(prev.deleted || m.deleted);
          const prevEditedAt = typeof prev.editedAt === 'number' ? prev.editedAt : 0;
          const nextEditedAt = typeof m.editedAt === 'number' ? m.editedAt : 0;
          const usePrevEdit =
            Boolean(prev.edited) &&
            (!m.edited || prevEditedAt > nextEditedAt);
          mergedMsgs[idx] = isDeleted
            ? {
                ...prev,
                ...m,
                deleted: true,
                deletedAt: Math.max(
                  typeof prev.deletedAt === 'number' ? prev.deletedAt : 0,
                  typeof m.deletedAt === 'number' ? m.deletedAt : 0
                ) || Date.now(),
                text: 'Mensagem apagada',
                mediaUrl: undefined,
                fileName: undefined,
              }
            : {
                ...prev,
                ...m,
                text: usePrevEdit ? prev.text : m.text ?? prev.text,
                edited: Boolean(prev.edited || m.edited) || undefined,
                editedAt: Math.max(prevEditedAt, nextEditedAt) || undefined,
                waMessageId: m.waMessageId || prev.waMessageId,
                mediaUrl: prev.mediaUrl || m.mediaUrl,
                fileName: prev.fileName || m.fileName,
                audioTranscription: m.audioTranscription || prev.audioTranscription,
                audioTranscribedAt: m.audioTranscribedAt || prev.audioTranscribedAt,
              };
          continue;
        }
        msgIdxById.set(m.id, mergedMsgs.length);
        mergedMsgs.push(m);
      }
      mergedMsgs.sort((a, b) => extractMsgTs(a) - extractMsgTs(b));
      const trimmedMsgs = mergedMsgs.slice(-120);
      const lastMsg = trimmedMsgs[trimmedMsgs.length - 1];

      const ecTransfers = Number(ec.transfersCount) || 0;
      const icTransfers = Number(ic.transfersCount) || 0;
      let baseConv: Record<string, unknown>;
      if (icTransfers > ecTransfers) {
        baseConv = ic;
      } else if (ecTransfers > icTransfers) {
        baseConv = ec;
      } else {
        const ecClaimed = Boolean(ec.claimedByAssignee && ec.assigneeId);
        const icClaimed = Boolean(ic.claimedByAssignee && ic.assigneeId);
        const ecClaimTs = getClaimTs(ec);
        const icClaimTs = getClaimTs(ic);
        const ecReleaseTs = getReleaseTs(ec);
        const icReleaseTs = getReleaseTs(ic);

        if (ecClaimed && !icClaimed) {
          if (icReleaseTs > ecClaimTs && icReleaseTs > 0) {
            baseConv = ic;
          } else {
            baseConv = ec;
          }
        } else if (icClaimed && !ecClaimed) {
          if (ecReleaseTs > icClaimTs && ecReleaseTs > 0) {
            baseConv = ec;
          } else {
            baseConv = ic;
          }
        } else if (ecClaimed && icClaimed) {
          baseConv = icClaimTs >= ecClaimTs ? ic : ec;
        } else {
          baseConv = ic;
        }
      }

      const latestClosingMsgTs = trimmedMsgs.reduce(
        (acc, m) => (isServerClosingMsg(m) ? Math.max(acc, extractMsgTs(m)) : acc),
        0
      );
      const maxClosedAtMs = Math.max(
        !icIsDefunctAutoClose && typeof ic.closedAtMs === 'number' ? ic.closedAtMs : 0,
        typeof ec.closedAtMs === 'number' ? ec.closedAtMs : 0,
        latestClosingMsgTs
      );
      const latestMsgEpochForLegacyClose = trimmedMsgs.reduce(
        (acc, m) => Math.max(acc, extractMsgTs(m)),
        0
      );
      // Explicit manual attendant reopen/claim OR validated live-client reopen marker AFTER closure
      // transitions a finalized conversation back to open.
      const hasManualReopenAfterClose =
        trimmedMsgs.some((m) => {
          if (!isServerReopenOrClaimMsg(m)) return false;
          const ts = extractMsgTs(m);
          if (ts <= 0) return false;
          return maxClosedAtMs > 0 ? ts > maxClosedAtMs + 1000 : true;
        });
      const eitherFinalized =
        (!icIsDefunctAutoClose && ic.status === 'finalizada') || ec.status === 'finalizada';
      const closedNow =
        !icIsDefunctAutoClose &&
        (isLatestClosed(trimmedMsgs) ||
          (eitherFinalized && !hasManualReopenAfterClose));
      const closedSrc =
        !icIsDefunctAutoClose &&
        ic.status === 'finalizada' &&
        (Number(ic.closedAtMs) || 0) >= (Number(ec.closedAtMs) || 0)
          ? ic
          : ec.status === 'finalizada'
          ? ec
          : !icIsDefunctAutoClose && ic.status === 'finalizada'
          ? ic
          : baseConv;
      const mergedClosedAt = closedSrc.closedAt || lastMsg?.timestamp || baseConv.closedAt;
      const mergedClosedBy = closedSrc.closedBy || closedSrc.lastClosedBy || 'Atendente';
      const resolvedClosedAtMs =
        maxClosedAtMs ||
        (typeof closedSrc.closedAtMs === 'number' && closedSrc.closedAtMs > 946_684_800_000
          ? closedSrc.closedAtMs
          : 0) ||
        latestMsgEpochForLegacyClose ||
        undefined;

      convById.set(
        ic.id,
        closedNow
          ? {
              ...ec,
              ...ic,
              ...baseConv,
              status: 'finalizada',
              unanswered: false,
              unreadCount: 0,
              claimedByAssignee: false,
              claimedAt: undefined,
              aiTriageStatus: undefined,
              aiTriageTurns: 0,
              closedAt: mergedClosedAt,
              closedAtMs: resolvedClosedAtMs,
              closedBy: mergedClosedBy,
              lastClosedAt:
                mergedClosedAt ||
                baseConv.lastClosedAt ||
                ic.lastClosedAt ||
                ec.lastClosedAt,
              lastClosedBy:
                mergedClosedBy ||
                baseConv.lastClosedBy ||
                ic.lastClosedBy ||
                ec.lastClosedBy,
              reopenedAt: undefined,
              reopenedAtMs: undefined,
              reopenedBy: undefined,
              closingReason: closedSrc.closingReason || 'Atendimento concluído',
              closingNote: closedSrc.closingNote,
              messages: trimmedMsgs,
              lastMessage:
                (typeof lastMsg?.text === 'string' && lastMsg.text) ||
                baseConv.lastMessage ||
                ic.lastMessage,
              lastMessageTime:
                (typeof lastMsg?.timestamp === 'string' && lastMsg.timestamp) ||
                baseConv.lastMessageTime ||
                ic.lastMessageTime,
            }
          : {
              ...ec,
              ...ic,
              ...baseConv,
              status:
                baseConv.status === 'finalizada' && !closedNow
                  ? 'aberta'
                  : baseConv.status || 'aberta',
              closedAt: undefined,
              closedAtMs: undefined,
              closedBy: undefined,
              closingReason: undefined,
              closingNote: undefined,
              lastClosedAt:
                baseConv.lastClosedAt ||
                ic.lastClosedAt ||
                ec.lastClosedAt ||
                (baseConv.status === 'finalizada' ? baseConv.closedAt : undefined),
              lastClosedBy:
                baseConv.lastClosedBy ||
                ic.lastClosedBy ||
                ec.lastClosedBy ||
                (baseConv.status === 'finalizada' ? baseConv.closedBy : undefined),
              reopenedAt: baseConv.reopenedAt || ic.reopenedAt || ec.reopenedAt,
              reopenedAtMs:
                Math.max(
                  typeof baseConv.reopenedAtMs === 'number' ? baseConv.reopenedAtMs : 0,
                  typeof ic.reopenedAtMs === 'number' ? ic.reopenedAtMs : 0,
                  typeof ec.reopenedAtMs === 'number' ? ec.reopenedAtMs : 0
                ) || undefined,
              reopenedBy: baseConv.reopenedBy || ic.reopenedBy || ec.reopenedBy,
              messages: trimmedMsgs,
              lastMessage:
                (typeof lastMsg?.text === 'string' && lastMsg.text) ||
                baseConv.lastMessage ||
                ic.lastMessage,
              lastMessageTime:
                (typeof lastMsg?.timestamp === 'string' && lastMsg.timestamp) ||
                baseConv.lastMessageTime ||
                ic.lastMessageTime,
            }
      );
    }

    // Propagate finalization across any duplicate conversations sharing the same contactId or Brazilian phone key
    // so a hidden duplicate server record can NEVER reopen a conversation that was just finalized.
    const normServerPhoneKey = (raw: unknown): string => {
      const digits = typeof raw === 'string' ? raw.replace(/\D/g, '') : '';
      if (!digits) return '';
      const noBr = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits;
      if (noBr.length === 11 && noBr[2] === '9') return noBr.slice(0, 2) + noBr.slice(3);
      return noBr.length >= 8 ? noBr.slice(-10) : noBr;
    };
    const closedByPhoneOrContact = new Map<
      string,
      { closedAtMs: number; closedAt: unknown; closedBy: unknown; closingReason: unknown; closingNote: unknown }
    >();
    for (const cv of convById.values()) {
      if (cv.status !== 'finalizada') continue;
      // Never propagate defunct automatic end-of-day closures across duplicate conversations
      if (isLegacyAutoCloseReasonServer(cv.closingReason)) continue;
      const cvMsgs = Array.isArray(cv.messages) ? (cv.messages as Record<string, unknown>[]) : [];
      const cvClosedMs =
        Math.max(
          typeof cv.closedAtMs === 'number' ? cv.closedAtMs : 0,
          cvMsgs.reduce((acc, m) => (isServerClosingMsg(m) ? Math.max(acc, extractMsgTs(m)) : acc), 0)
        ) || 1;
      const ct = typeof cv.contactId === 'string' ? contactById.get(cv.contactId) : undefined;
      const keys: string[] = [];
      if (typeof cv.contactId === 'string' && cv.contactId) keys.push(`ct:${cv.contactId}`);
      const pk = normServerPhoneKey(ct?.phone || ct?.whatsappJid || cv.contactId);
      if (pk.length >= 8) keys.push(`ph:${pk}`);
      for (const k of keys) {
        const prev = closedByPhoneOrContact.get(k);
        if (!prev || cvClosedMs > prev.closedAtMs) {
          closedByPhoneOrContact.set(k, {
            closedAtMs: cvClosedMs,
            closedAt: cv.closedAt,
            closedBy: cv.closedBy,
            closingReason: cv.closingReason,
            closingNote: cv.closingNote,
          });
        }
      }
    }
    if (closedByPhoneOrContact.size > 0) {
      for (const [cidKey, cv] of convById.entries()) {
        if (cv.status === 'finalizada') continue;
        const ct = typeof cv.contactId === 'string' ? contactById.get(cv.contactId) : undefined;
        const pk = normServerPhoneKey(ct?.phone || ct?.whatsappJid || cv.contactId);
        const match =
          (typeof cv.contactId === 'string' && closedByPhoneOrContact.get(`ct:${cv.contactId}`)) ||
          (pk.length >= 8 ? closedByPhoneOrContact.get(`ph:${pk}`) : undefined);
        if (!match) continue;
        const cvMsgs = Array.isArray(cv.messages) ? (cv.messages as Record<string, unknown>[]) : [];
        // Keep open if reopened/claimed after closure OR if reopenedAtMs is newer than closure
        const hasNewerReopenField =
          typeof cv.reopenedAtMs === 'number' && cv.reopenedAtMs > match.closedAtMs;
        const hasNewerManualReopen = cvMsgs.some((m) => {
          if (!isServerReopenOrClaimMsg(m)) return false;
          const ts = extractMsgTs(m);
          return ts > match.closedAtMs + 1000;
        });
        if (hasNewerReopenField || hasNewerManualReopen) continue;
        const maxMsgTs = cvMsgs.reduce((acc, m) => Math.max(acc, extractMsgTs(m)), 0);
        const safeCloseTs = Math.max(match.closedAtMs, maxMsgTs + 1000);
        const closeSysId = `sys-close-${safeCloseTs}`;
        const nextMsgs = cvMsgs.some((m) => m && m.id === closeSysId)
          ? cvMsgs
          : [
              ...cvMsgs,
              {
                id: closeSysId,
                sender: 'system',
                type: 'system',
                text: `Atendimento finalizado por ${String(match.closedBy || 'Atendente')}.`,
                timestamp: match.closedAt || '',
                timestampMs: safeCloseTs,
              },
            ];
        convById.set(cidKey, {
          ...cv,
          status: 'finalizada',
          unanswered: false,
          unreadCount: 0,
          claimedByAssignee: false,
          claimedAt: undefined,
          claimReleasedAt: safeCloseTs,
          aiTriageStatus: undefined,
          aiTriageTurns: 0,
          closedAt: match.closedAt,
          closedAtMs: safeCloseTs,
          closedBy: match.closedBy,
          lastClosedAt: match.closedAt,
          lastClosedBy: match.closedBy,
          closingReason: match.closingReason || 'Atendimento concluído',
          closingNote: match.closingNote,
          reopenedAt: undefined,
          reopenedAtMs: undefined,
          reopenedBy: undefined,
          messages: nextMsgs.slice(-120),
        });
      }
    }

    const orderById = new Map<string, Record<string, unknown>>();
    const existingOrders = Array.isArray(existingWs.orders)
      ? (existingWs.orders as Array<Record<string, unknown>>)
      : [];
    const incomingOrders = Array.isArray(incomingWorkspace.orders)
      ? (incomingWorkspace.orders as Array<Record<string, unknown>>)
      : [];
    for (const o of existingOrders) {
      if (o && typeof o.id === 'string' && o.id) orderById.set(o.id, o);
    }
    for (const o of incomingOrders) {
      if (!o || typeof o.id !== 'string' || !o.id) continue;
      const prev = orderById.get(o.id);
      if (!prev) {
        orderById.set(o.id, o);
      } else {
        const prevTs = Number(prev.updatedAtMs || prev.createdAtMs || 0);
        const nextTs = Number(o.updatedAtMs || o.createdAtMs || 0);
        orderById.set(o.id, nextTs >= prevTs ? { ...prev, ...o } : prev);
      }
    }

    const mergedRawWorkspace: Record<string, unknown> = {
      ...incomingWorkspace,
      contacts: Array.from(contactById.values()),
      conversations: Array.from(convById.values()),
      orders: Array.from(orderById.values()).sort(
        (a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0)
      ),
    };
    return deduplicateServerWorkspaceRecords(mergedRawWorkspace).data || mergedRawWorkspace;
  };

  const stripInlineVideosFromWorkspace = (
    ws: Record<string, unknown>
  ): Record<string, unknown> => {
    if (!Array.isArray(ws.conversations)) return ws;
    let changed = false;
    const cleanedConvs = (ws.conversations as Array<Record<string, unknown>>).map((conv) => {
      if (!conv || !Array.isArray(conv.messages)) return conv;
      let convChanged = false;
      const cleanedMsgs = (conv.messages as Array<Record<string, unknown>>).map((m) => {
        if (m && typeof m.mediaUrl === 'string' && m.mediaUrl.startsWith('data:video/')) {
          convChanged = true;
          changed = true;
          const rest = { ...m };
          delete rest.mediaUrl;
          return rest;
        }
        return m;
      });
      return convChanged ? { ...conv, messages: cleanedMsgs } : conv;
    });
    return changed ? { ...ws, conversations: cleanedConvs } : ws;
  };

  const normalizedConfig =
    body.config && typeof body.config === 'object'
      ? protectUserPasswords({ ...body.config })
      : undefined;
  const normalizedWorkspaceRaw =
    body.workspace && typeof body.workspace === 'object'
      ? protectUserPasswords({ ...body.workspace, id: paths.companyId })
      : undefined;
  const normalizedWorkspace = normalizedWorkspaceRaw
    ? stripInlineVideosFromWorkspace(
        mergeServerContactsAndConversations(
          mergeServerInternalMessages(normalizedWorkspaceRaw)
        )
      )
    : undefined;

  const nextConfigUpdatedAt = normalizedConfig
    ? updatedAt
    : prevCached?.configUpdatedAt || existingRec.configUpdatedAt || updatedAt;

  const nextConfig = normalizedConfig || existingRec.config || null;
  const nextWorkspace = normalizedWorkspace
    ? { ...normalizedWorkspace, ...(nextConfig || {}), id: paths.companyId }
    : existingRec.workspace && nextConfig
    ? { ...existingRec.workspace, ...nextConfig, id: paths.companyId }
    : existingRec.workspace || null;

  // Update in-memory cache immediately so concurrent reads see the newest state in <1ms
  setWorkspaceRecordCache(paths.companyId, {
    workspace: nextWorkspace,
    config: nextConfig,
    updatedAt,
    configUpdatedAt: nextConfigUpdatedAt,
  });

  // Execute PostgreSQL writes in parallel (only for keys that were actually sent)
  let pgSaved = false;
  if (isPostgresReady()) {
    const writeTasks: Array<Promise<boolean>> = [];
    if (normalizedConfig) {
      writeTasks.push(pgSetRecord(paths.pgConfigKey, normalizedConfig, updatedAt));
    }
    if (normalizedWorkspace) {
      writeTasks.push(pgSetRecord(paths.pgWorkspaceKey, normalizedWorkspace, updatedAt));
    }
    if (writeTasks.length > 0) {
      const results = await Promise.all(writeTasks);
      pgSaved = results.every(Boolean);
    }
  }

  // Persist disk cache asynchronously without blocking the Node.js event loop
  try {
    const serialized = JSON.stringify({
      workspace: nextWorkspace,
      config: nextConfig,
      updatedAt,
      configUpdatedAt: nextConfigUpdatedAt,
    });
    enqueueAsyncDiskWrite(paths.companyId, paths.workspaceFile, dataBaseDir, serialized);
  } catch (diskErr) {
    console.error(`[Workspace:${paths.companyId}] Disk cache serialize warning:`, diskErr);
  }

  return { ok: true, pgSaved, updatedAt };
}

function getServerDateKeyInTimezone(
  ms: number,
  timezone = 'America/Sao_Paulo'
): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(ms));
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback below
  }
  const dt = new Date(ms);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate()
  ).padStart(2, '0')}`;
}

function formatServerTimeInTimezone(
  ms: number,
  timezone = 'America/Sao_Paulo'
): string {
  const dt = new Date(ms);
  try {
    const d = dt.toLocaleDateString('pt-BR', {
      timeZone: timezone || 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    const t = dt.toLocaleTimeString('pt-BR', {
      timeZone: timezone || 'America/Sao_Paulo',
      hour: '2-digit',
      minute: '2-digit',
    });
    return `${d} · ${t}`;
  } catch {
    const d = dt.toLocaleDateString('pt-BR');
    const t = dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return `${d} · ${t}`;
  }
}

function extractServerExplicitDayKey(
  rawTimestamp?: unknown,
  msgId?: unknown,
  timestampMs?: unknown,
  timezone = 'America/Sao_Paulo',
  nowMs: number = Date.now()
): string | null {
  if (typeof timestampMs === 'number' && Number.isFinite(timestampMs) && timestampMs > 946_684_800_000) {
    return getServerDateKeyInTimezone(timestampMs, timezone);
  }
  if (typeof rawTimestamp === 'string' && rawTimestamp.trim()) {
    const trimmed = rawTimestamp.trim();
    const dmy = trimmed.match(/(\d{2})\/(\d{2})\/(\d{2,4})/);
    if (dmy) {
      const yyyy = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
      return `${yyyy}-${dmy[2]}-${dmy[1]}`;
    }
    if (trimmed.toLowerCase().startsWith('ontem')) {
      return getServerDateKeyInTimezone(nowMs - 24 * 60 * 60 * 1000, timezone);
    }
  }
  if (typeof msgId === 'string' && msgId) {
    const epochMatch = msgId.match(/(?:^|[^\d])(\d{13})(?:[^\d]|$)/);
    if (epochMatch) {
      const parsed = Number(epochMatch[1]);
      if (parsed > 1_600_000_000_000 && parsed < 4_000_000_000_000) {
        return getServerDateKeyInTimezone(parsed, timezone);
      }
    }
  }
  return null;
}

export function sweepEndOfDayAutoCloseForWorkspace(
  workspace: Record<string, unknown> | null,
  _nowMs: number = Date.now(),
  _options?: { forceEvenIfStandard?: boolean }
): {
  changed: boolean;
  closedCount: number;
  workspace: Record<string, unknown> | null;
} {
  return { changed: false, closedCount: 0, workspace };
}

const lastEndOfDaySweepDayByCompany = new Map<string, string>();

export function needsEndOfDaySweepToday(
  rawCompanyId: string,
  nowMs: number = Date.now(),
  timezone = 'America/Sao_Paulo'
): boolean {
  const cid = sanitizeCompanyId(rawCompanyId);
  const todayKey = getServerDateKeyInTimezone(nowMs, timezone);
  return lastEndOfDaySweepDayByCompany.get(cid) !== todayKey;
}

export function markEndOfDaySweptToday(
  rawCompanyId: string,
  nowMs: number = Date.now(),
  timezone = 'America/Sao_Paulo'
): void {
  const cid = sanitizeCompanyId(rawCompanyId);
  const todayKey = getServerDateKeyInTimezone(nowMs, timezone);
  lastEndOfDaySweepDayByCompany.set(cid, todayKey);
}

export async function sweepEndOfDayAutoCloseForCompany(
  rawCompanyId: string,
  authBaseDir: string,
  dataBaseDir: string,
  options?: { forceEvenIfStandard?: boolean }
): Promise<{ closedCount: number; updatedAt: number }> {
  const companyId = sanitizeCompanyId(rawCompanyId);
  const rec = await loadCompanyWorkspaceRecord(companyId, authBaseDir, dataBaseDir);
  if (!rec.workspace) {
    return { closedCount: 0, updatedAt: rec.updatedAt };
  }
  const result = sweepEndOfDayAutoCloseForWorkspace(rec.workspace, Date.now(), options);
  if (!result.changed || !result.workspace) {
    return { closedCount: 0, updatedAt: rec.updatedAt };
  }
  const saved = await saveCompanyWorkspaceRecord(companyId, authBaseDir, dataBaseDir, {
    workspace: result.workspace,
  });
  console.log(
    `[AutoClose Fim do Dia] Empresa "${String(result.workspace.name || companyId)}": ${result.closedCount} conversa(s) de dias anteriores fechada(s) automaticamente.`
  );
  return { closedCount: result.closedCount, updatedAt: saved.updatedAt };
}

export async function sweepEndOfDayAutoCloseForAllCompanies(
  authBaseDir: string,
  dataBaseDir: string
): Promise<number> {
  let totalClosed = 0;
  try {
    const registry = await loadSaasRegistry(dataBaseDir);
    for (const comp of registry) {
      try {
        const res = await sweepEndOfDayAutoCloseForCompany(
          comp.id,
          authBaseDir,
          dataBaseDir
        );
        totalClosed += res.closedCount;
      } catch (err) {
        console.warn(`[AutoClose Fim do Dia] Falha ao verificar empresa ${comp.id}:`, err);
      }
    }
  } catch (err) {
    console.warn('[AutoClose Fim do Dia] Falha ao listar empresas:', err);
  }
  return totalClosed;
}

export async function finalizeConversationAuthoritativelyOnServer(
  rawCompanyId: string,
  authBaseDir: string,
  dataBaseDir: string,
  params: {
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
  }
): Promise<{ finalizedCount: number; updatedAt: number }> {
  const companyId = sanitizeCompanyId(rawCompanyId);
  const rec = await loadCompanyWorkspaceRecord(companyId, authBaseDir, dataBaseDir);
  if (!rec.workspace || !Array.isArray(rec.workspace.conversations)) {
    return { finalizedCount: 0, updatedAt: rec.updatedAt };
  }

  const normPhone = (raw: unknown): string => {
    const digits = typeof raw === 'string' ? raw.replace(/\D/g, '') : '';
    if (!digits) return '';
    const noBr = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits;
    if (noBr.length === 11 && noBr[2] === '9') return noBr.slice(0, 2) + noBr.slice(3);
    return noBr.length >= 8 ? noBr.slice(-10) : noBr;
  };

  const targetConvId = (params.conversationId || '').trim();
  const targetContactId = (params.contactId || '').trim();
  const targetPhoneKey = normPhone(params.phone || targetContactId);
  const nowMs = Math.max(Date.now(), Number(params.closedAtMs) || 0);
  const closedAtStr =
    (params.closedAt || '').trim() || formatServerTimeInTimezone(nowMs, 'America/Sao_Paulo');
  const closedByStr = (params.closedBy || '').trim() || 'Atendente';
  const closingReasonStr = (params.closingReason || '').trim() || 'Atendimento concluído';

  const contacts = Array.isArray(rec.workspace.contacts)
    ? (rec.workspace.contacts as Record<string, unknown>[])
    : [];
  const contactById = new Map<string, Record<string, unknown>>();
  for (const c of contacts) {
    if (c && typeof c.id === 'string') contactById.set(c.id, c);
  }

  let finalizedCount = 0;
  const nextConvs = (rec.workspace.conversations as Record<string, unknown>[]).map((conv) => {
    if (!conv || typeof conv !== 'object') return conv;
    const cid = typeof conv.id === 'string' ? conv.id : '';
    const cContactId = typeof conv.contactId === 'string' ? conv.contactId : '';
    const ct = contactById.get(cContactId);
    const cPhoneKey = normPhone(ct?.phone || ct?.whatsappJid || cContactId);

    const matches =
      (targetConvId && cid === targetConvId) ||
      (targetContactId && cContactId === targetContactId) ||
      (targetPhoneKey.length >= 8 && cPhoneKey === targetPhoneKey);

    if (!matches) return conv;

    finalizedCount += 1;
    const msgs = Array.isArray(conv.messages)
      ? (conv.messages as Record<string, unknown>[])
      : [];
    let maxExistingTs = 0;
    for (const m of msgs) {
      if (!m || typeof m !== 'object') continue;
      if (typeof m.timestampMs === 'number' && m.timestampMs > maxExistingTs) {
        maxExistingTs = m.timestampMs;
      }
      const mid = typeof m.id === 'string' ? m.id : '';
      const ep = mid.match(/(?:^|[^\d])(\d{13})(?:[^\d]|$)/);
      if (ep) {
        const parsed = Number(ep[1]);
        if (parsed > maxExistingTs && parsed < 4_000_000_000_000) {
          maxExistingTs = parsed;
        }
      }
    }
    const safeCloseTs = Math.max(nowMs, maxExistingTs + 1000);
    const sysId =
      params.sysMessage && typeof params.sysMessage.id === 'string' && safeCloseTs <= nowMs
        ? params.sysMessage.id
        : `sys-close-${safeCloseTs}`;
    const sysMsgObj: Record<string, unknown> = {
      ...(params.sysMessage || {}),
      id: sysId,
      sender: 'system',
      type: 'system',
      text:
        (params.sysMessage && typeof params.sysMessage.text === 'string'
          ? params.sysMessage.text
          : `Atendimento finalizado por ${closedByStr} · Motivo: ${closingReasonStr}${
              params.closingNote ? ` (${params.closingNote})` : ''
            }.`),
      timestamp: closedAtStr,
      timestampMs: safeCloseTs,
    };

    const nextMsgs = msgs.some((m) => m && m.id === sysId)
      ? msgs.map((m) => (m && m.id === sysId ? { ...m, timestampMs: safeCloseTs } : m))
      : [...msgs, sysMsgObj];

    if (params.clientClosingMessage && typeof params.clientClosingMessage === 'object') {
      const clientMsgId =
        typeof params.clientClosingMessage.id === 'string' && safeCloseTs <= nowMs
          ? params.clientClosingMessage.id
          : `msg-close-${safeCloseTs + 1}`;
      if (!nextMsgs.some((m) => m && m.id === clientMsgId)) {
        nextMsgs.push({
          ...params.clientClosingMessage,
          id: clientMsgId,
          timestamp: closedAtStr,
          timestampMs: safeCloseTs + 1,
        });
      }
    }

    return {
      ...conv,
      status: 'finalizada',
      unanswered: false,
      unreadCount: 0,
      claimedByAssignee: false,
      claimedAt: undefined,
      claimReleasedAt: safeCloseTs,
      aiTriageStatus: undefined,
      aiTriageTurns: 0,
      closingReason: closingReasonStr,
      closingNote: params.closingNote || undefined,
      closedAt: closedAtStr,
      closedAtMs: safeCloseTs,
      closedBy: closedByStr,
      lastClosedAt: closedAtStr,
      lastClosedBy: closedByStr,
      reopenedAt: undefined,
      reopenedAtMs: undefined,
      reopenedBy: undefined,
      messages: nextMsgs.slice(-120),
    };
  });

  if (finalizedCount === 0) {
    return { finalizedCount: 0, updatedAt: rec.updatedAt };
  }

  const saved = await saveCompanyWorkspaceRecord(companyId, authBaseDir, dataBaseDir, {
    workspace: {
      ...rec.workspace,
      conversations: nextConvs,
    },
  });
  return { finalizedCount, updatedAt: saved.updatedAt };
}

export async function finalizeConversationsBulkAuthoritativelyOnServer(
  rawCompanyId: string,
  authBaseDir: string,
  dataBaseDir: string,
  params: {
    items?: Array<{
      conversationId?: string;
      contactId?: string;
      phone?: string;
    }>;
    closedBy?: string;
    closedAt?: string;
    closedAtMs?: number;
  }
): Promise<{ finalizedCount: number; updatedAt: number }> {
  const companyId = sanitizeCompanyId(rawCompanyId);
  const rawItems = Array.isArray(params.items) ? params.items : [];
  if (rawItems.length === 0) {
    return { finalizedCount: 0, updatedAt: Date.now() };
  }

  const rec = await loadCompanyWorkspaceRecord(companyId, authBaseDir, dataBaseDir);
  if (!rec.workspace || !Array.isArray(rec.workspace.conversations)) {
    return { finalizedCount: 0, updatedAt: rec.updatedAt };
  }

  const normPhone = (raw: unknown): string => {
    const digits = typeof raw === 'string' ? raw.replace(/\D/g, '') : '';
    if (!digits) return '';
    const noBr = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits;
    if (noBr.length === 11 && noBr[2] === '9') return noBr.slice(0, 2) + noBr.slice(3);
    return noBr.length >= 8 ? noBr.slice(-10) : noBr;
  };

  const targetConvIds = new Set<string>();
  const targetContactIds = new Set<string>();
  const targetPhoneKeys = new Set<string>();
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.conversationId === 'string' && item.conversationId.trim()) {
      targetConvIds.add(item.conversationId.trim());
    }
    if (typeof item.contactId === 'string' && item.contactId.trim()) {
      targetContactIds.add(item.contactId.trim());
    }
    const pk = normPhone(item.phone || item.contactId);
    if (pk.length >= 8) targetPhoneKeys.add(pk);
  }

  const nowMs = Math.max(Date.now(), Number(params.closedAtMs) || 0);
  const closedAtStr =
    (params.closedAt || '').trim() || formatServerTimeInTimezone(nowMs, 'America/Sao_Paulo');
  const closedByStr = (params.closedBy || '').trim() || 'Atendente';

  const contacts = Array.isArray(rec.workspace.contacts)
    ? (rec.workspace.contacts as Record<string, unknown>[])
    : [];
  const contactById = new Map<string, Record<string, unknown>>();
  for (const c of contacts) {
    if (c && typeof c.id === 'string') contactById.set(c.id, c);
  }

  let finalizedCount = 0;
  const nextConvs = (rec.workspace.conversations as Record<string, unknown>[]).map((conv) => {
    if (!conv || typeof conv !== 'object') return conv;
    if (conv.status === 'finalizada') return conv;

    const cid = typeof conv.id === 'string' ? conv.id : '';
    const cContactId = typeof conv.contactId === 'string' ? conv.contactId : '';
    const ct = contactById.get(cContactId);
    const cPhoneKey = normPhone(ct?.phone || ct?.whatsappJid || cContactId);

    const matches =
      (cid && targetConvIds.has(cid)) ||
      (cContactId && targetContactIds.has(cContactId)) ||
      (cPhoneKey.length >= 8 && targetPhoneKeys.has(cPhoneKey));

    if (!matches) return conv;

    finalizedCount += 1;
    const msgs = Array.isArray(conv.messages)
      ? (conv.messages as Record<string, unknown>[])
      : [];
    let maxExistingTs = 0;
    for (const m of msgs) {
      if (!m || typeof m !== 'object') continue;
      if (typeof m.timestampMs === 'number' && m.timestampMs > maxExistingTs) {
        maxExistingTs = m.timestampMs;
      }
      const mid = typeof m.id === 'string' ? m.id : '';
      const ep = mid.match(/(?:^|[^\d])(\d{13})(?:[^\d]|$)/);
      if (ep) {
        const parsed = Number(ep[1]);
        if (parsed > maxExistingTs && parsed < 4_000_000_000_000) {
          maxExistingTs = parsed;
        }
      }
    }
    const safeCloseTs = Math.max(nowMs, maxExistingTs + 1000);
    const sysId = `sys-close-bulk-${safeCloseTs}-${cid}`;
    const sysMsgObj: Record<string, unknown> = {
      id: sysId,
      sender: 'system',
      type: 'system',
      text: `Atendimento finalizado em lote por ${closedByStr} (sem motivo).`,
      timestamp: closedAtStr,
      timestampMs: safeCloseTs,
    };

    const nextMsgs = msgs.some((m) => m && m.id === sysId)
      ? msgs.map((m) => (m && m.id === sysId ? { ...m, timestampMs: safeCloseTs } : m))
      : [...msgs, sysMsgObj];

    return {
      ...conv,
      status: 'finalizada',
      unanswered: false,
      unreadCount: 0,
      claimedByAssignee: false,
      claimedAt: undefined,
      claimReleasedAt: safeCloseTs,
      aiTriageStatus: undefined,
      aiTriageTurns: 0,
      closingReason: undefined,
      closingNote: undefined,
      closedAt: closedAtStr,
      closedAtMs: safeCloseTs,
      closedBy: closedByStr,
      lastClosedAt: closedAtStr,
      lastClosedBy: closedByStr,
      reopenedAt: undefined,
      reopenedAtMs: undefined,
      reopenedBy: undefined,
      messages: nextMsgs.slice(-120),
    };
  });

  if (finalizedCount === 0) {
    return { finalizedCount: 0, updatedAt: rec.updatedAt };
  }

  const saved = await saveCompanyWorkspaceRecord(companyId, authBaseDir, dataBaseDir, {
    workspace: {
      ...rec.workspace,
      conversations: nextConvs,
    },
  });
  return { finalizedCount, updatedAt: saved.updatedAt };
}

function getDefaultPrimarySummary(): SaasCompanySummary {
  return {
    id: DEFAULT_COMPANY_ID,
    name: LAEMA_PRIMARY_COMPANY.name,
    cnpj: LAEMA_PRIMARY_COMPANY.cnpj,
    niche: LAEMA_PRIMARY_COMPANY.niche,
    status: 'ativo',
    plan: 'enterprise',
    monthlyPrice: 0,
    maxUsers: 50,
    usersCount: LAEMA_PRIMARY_COMPANY.users.length,
    masterName: 'Lázaro',
    masterEmail: 'lazaro@laemasolucoes.com.br',
    whatsappStatus: 'desconectado',
    whatsappNumber: '',
    expiresAt: '2030-12-31',
    createdAt: '01/01/2026',
  };
}

function getDefaultClientSummaries(): SaasCompanySummary[] {
  return [
    {
      id: LS_GUARATO_COMPANY_ID,
      name: 'LS Guarato LTDA',
      cnpj: '28.419.650/0001-32',
      niche: 'outro',
      status: 'ativo',
      plan: 'enterprise',
      monthlyPrice: 497,
      maxUsers: 25,
      usersCount: LS_GUARATO_COMPANY.users.length,
      masterName: 'Lázaro',
      masterEmail: 'lazaro@lsguarato.com.br',
      whatsappStatus: 'desconectado',
      whatsappNumber: '',
      expiresAt: '2027-12-31',
      createdAt: '01/01/2026',
    },
    {
      id: 'madeireira_pindorama',
      name: 'Madeireira Pindorama',
      cnpj: '',
      niche: 'madeireira',
      status: 'ativo',
      plan: 'profissional',
      monthlyPrice: 297,
      maxUsers: 15,
      usersCount: 1,
      masterName: 'Admin Madeireira Pindorama',
      masterEmail: 'contato@madeireirapindorama.com.br',
      whatsappStatus: 'desconectado',
      whatsappNumber: '',
      expiresAt: '2027-12-31',
      createdAt: '10/12/2026',
    },
    {
      id: 'ambiental_controle_de_pragas',
      name: 'Ambiental Controle de Pragas',
      cnpj: '',
      niche: 'controle_de_pragas',
      status: 'ativo',
      plan: 'profissional',
      monthlyPrice: 297,
      maxUsers: 15,
      usersCount: 1,
      masterName: 'Admin Ambiental',
      masterEmail: 'contato@ambientalpragas.com.br',
      whatsappStatus: 'desconectado',
      whatsappNumber: '',
      expiresAt: '2027-12-31',
      createdAt: '10/12/2026',
    },
  ];
}

export function getSeedWorkspaceForCompanySummary(
  summary: SaasCompanySummary
): CompanyWorkspace {
  if (summary.id === DEFAULT_COMPANY_ID) {
    return LAEMA_PRIMARY_COMPANY;
  }
  if (summary.id === LS_GUARATO_COMPANY_ID) {
    return LS_GUARATO_COMPANY;
  }
  return buildNewTenantWorkspace({
    id: summary.id,
    name: summary.name,
    cnpj: summary.cnpj || '',
    niche: summary.niche || 'outro',
    hasScheduling: summary.hasScheduling,
    enabledFeatures: summary.enabledFeatures,
    status: summary.status || 'ativo',
    plan: summary.plan || 'profissional',
    monthlyPrice: summary.monthlyPrice ?? 297,
    maxUsers: summary.maxUsers ?? 15,
    expiresAt: summary.expiresAt || '2027-12-31',
    masterName: summary.masterName || `Admin ${summary.name}`,
    masterEmail: summary.masterEmail || `admin@${summary.id}.com.br`,
    masterPassword: '123456',
  });
}

export async function loadSaasRegistry(
  dataBaseDir: string
): Promise<SaasCompanySummary[]> {
  if (
    saasRegistryCache &&
    Date.now() - saasRegistryCache.loadedAt < SAAS_REGISTRY_CACHE_TTL_MS
  ) {
    return saasRegistryCache.companies;
  }
  if (hasPostgresConfig() && !isPostgresReady()) {
    await initPostgresStore();
  }
  const registryFile = path.join(dataBaseDir, 'saas_registry.json');

  let items: SaasCompanySummary[] = [];
  if (isPostgresReady()) {
    const rec = await pgGetRecord<{ companies?: SaasCompanySummary[] }>(
      SAAS_REGISTRY_PG_KEY
    );
    if (rec?.payload?.companies && Array.isArray(rec.payload.companies)) {
      items = rec.payload.companies;
    }
  }

  if (items.length === 0 && fs.existsSync(registryFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(registryFile, 'utf8')) as {
        companies?: SaasCompanySummary[];
      };
      if (Array.isArray(parsed.companies)) {
        items = parsed.companies;
      }
    } catch {}
  }

  let needsSave = false;

  // Ensure Laema (DEFAULT_COMPANY_ID = 'laema') is always the primary SaaS owner at the top
  const hadLaema = items.some((c) => c.id === DEFAULT_COMPANY_ID);
  if (!hadLaema) {
    items = [getDefaultPrimarySummary(), ...items];
    needsSave = true;

    // On first migration to 'laema' as primary owner, ensure LS Guarato, Madeireira Pindorama, and Ambiental Controle de Pragas are registered as clients
    for (const defaultClient of getDefaultClientSummaries()) {
      if (!items.some((c) => c.id === defaultClient.id)) {
        items.push(defaultClient);
      }
    }
  } else {
    // Make sure primary 'laema' uses 'LAEMA - Soluções Digitais' and lazaro@laemasolucoes.com.br if still showing legacy LS Guarato data
    const laemaIdx = items.findIndex((c) => c.id === DEFAULT_COMPANY_ID);
    if (laemaIdx >= 0) {
      const currentName = (items[laemaIdx].name || '').trim().toLowerCase();
      const needsNameFix =
        !currentName ||
        currentName.startsWith('ls guarato') ||
        currentName === 'laema – produtos e serviços digitais';
      const needsEmailFix = items[laemaIdx].masterEmail === 'lazaro@lsguarato.com.br';
      if (needsNameFix || needsEmailFix) {
        items[laemaIdx] = {
          ...items[laemaIdx],
          name: needsNameFix ? LAEMA_PRIMARY_COMPANY.name : items[laemaIdx].name,
          masterEmail: needsEmailFix
            ? 'lazaro@laemasolucoes.com.br'
            : items[laemaIdx].masterEmail,
        };
        needsSave = true;
      }
    }
  }

  // Migrate any legacy test-brand company ID to 'ls_guarato' and deduplicate
  if (items.some((c) => /ls_?guarato/i.test(c.id || '') || /ls guarato/i.test(c.name || ''))) {
    const migrated: SaasCompanySummary[] = [];
    const seenIds = new Set<string>();
    
    // Find the main LS Guarato record
    const mainLsGuarato = items.find((c) => c.id === LS_GUARATO_COMPANY_ID);
    
    for (const c of items) {
      // If it looks like LS Guarato but isn't the main one, we skip it (merging it)
      if (/ls_?guarato/i.test(c.id || '') && c.id !== LS_GUARATO_COMPANY_ID) {
        needsSave = true;
        continue;
      }
      
      const nextId = /^dedet/i.test(c.id || '') ? LS_GUARATO_COMPANY_ID : c.id;
      if (seenIds.has(nextId)) {
        needsSave = true;
        continue;
      }
      seenIds.add(nextId);
      const nextName = /dedet/i.test(c.name || '') ? 'LS Guarato LTDA' : c.name;
      if (nextId !== c.id || nextName !== c.name) {
        needsSave = true;
      }
      migrated.push({
        ...c,
        id: nextId,
        name: nextName,
      });
    }
    items = migrated;
  }

  if (needsSave) {
    await saveSaasRegistry(dataBaseDir, items);
  } else {
    saasRegistryCache = { companies: items, loadedAt: Date.now() };
  }

  return items;
}

export async function saveSaasRegistry(
  dataBaseDir: string,
  companies: SaasCompanySummary[]
): Promise<void> {
  const registryFile = path.join(dataBaseDir, 'saas_registry.json');
  const now = Date.now();
  saasRegistryCache = { companies, loadedAt: now };

  const diskTask = fs.promises
    .mkdir(dataBaseDir, { recursive: true })
    .then(() =>
      fs.promises.writeFile(
        registryFile,
        JSON.stringify({ companies, updatedAt: now }),
        'utf8'
      )
    )
    .catch((err) => {
      console.error('[SaaS Registry] Disk write warning:', err);
    });

  const pgTask = isPostgresReady()
    ? pgSetRecord(SAAS_REGISTRY_PG_KEY, { companies }, now)
    : Promise.resolve(false);

  await Promise.all([diskTask, pgTask]);
}

export function buildNewTenantWorkspace(params: {
  id: string;
  name: string;
  cnpj: string;
  niche: CompanyNiche;
  hasScheduling?: boolean;
  hasWhatsappOrders?: boolean;
  enabledFeatures?: Partial<CompanyFeatureFlags>;
  status: SaasCompanyStatus;
  plan: SaasPlanId;
  monthlyPrice: number;
  maxUsers: number;
  expiresAt?: string;
  masterName: string;
  masterEmail: string;
  masterPassword: string;
  masterLinkedCompanyIds?: string[];
}): CompanyWorkspace {
  const blueprint = getNicheBlueprint(params.niche);

  const effectiveHasScheduling =
    typeof params.enabledFeatures?.scheduling === 'boolean'
      ? params.enabledFeatures.scheduling
      : typeof params.hasScheduling === 'boolean'
      ? params.hasScheduling
      : blueprint
      ? blueprint.defaultFeatures.scheduling
      : SCHEDULING_DEFAULT_NICHES.has(params.niche);

  const effectiveHasWhatsappOrders =
    typeof params.enabledFeatures?.whatsappOrders === 'boolean'
      ? params.enabledFeatures.whatsappOrders
      : typeof params.hasWhatsappOrders === 'boolean'
      ? params.hasWhatsappOrders
      : blueprint
      ? blueprint.defaultFeatures.whatsappOrders
      : WHATSAPP_ORDERS_DEFAULT_NICHES.has(params.niche);

  const resolvedFeatures = resolveCompanyFeatures({
    id: params.id,
    niche: params.niche,
    hasScheduling: effectiveHasScheduling,
    enabledFeatures: {
      ...(blueprint?.defaultFeatures || {}),
      ...params.enabledFeatures,
      scheduling: effectiveHasScheduling,
      whatsappOrders: effectiveHasWhatsappOrders,
    },
  });

  const companyNameTrimmed = params.name.trim();
  const initials =
    params.masterName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'MA';

  const defaultSectors = blueprint
    ? blueprint.sectors.map((s) => ({ ...s }))
    : [
        {
          id: 'sec-comercial',
          name: 'Comercial',
          color: '#6D28D9',
          description: 'Vendas, orçamentos e novos clientes.',
          hours: 'Seg a Sex, 08:00 – 18:00',
        },
        {
          id: 'sec-financeiro',
          name: 'Financeiro',
          color: '#059669',
          description: 'Boletos, 2ª via, notas fiscais e cobranças.',
          hours: 'Seg a Sex, 08:00 – 18:00',
        },
        {
          id: 'sec-suporte',
          name: 'Suporte / Atendimento',
          color: '#0284C7',
          description: 'Dúvidas gerais e acompanhamento de clientes.',
          hours: 'Seg a Sex, 08:00 – 18:00',
        },
      ];

  // Filter out 'redes_sociais' from normal client company master sections so only the SaaS Super Admin sees the global SaaS admin panel by default
  const clientMasterSections = DEFAULT_MASTER_SECTIONS.filter(
    (s) =>
      s !== 'redes_sociais' &&
      (resolvedFeatures.scheduling || s !== 'agendamentos') &&
      (resolvedFeatures.whatsappOrders || s !== 'pedidos') &&
      (resolvedFeatures.socialChannels || s !== 'canais_sociais') &&
      (resolvedFeatures.marketingHub || s !== 'marketing')
  );

  const masterUser: TeamUser = {
    id: `usr-master-${Date.now()}`,
    name: params.masterName.trim(),
    email: params.masterEmail.trim().toLowerCase(),
    password: params.masterPassword,
    role: 'master',
    sectorIds: defaultSectors.map((s) => s.id),
    status: 'online',
    initials,
    avatarBg: '#6D28D9',
    allowedSections: clientMasterSections,
    linkedCompanyIds:
      Array.isArray(params.masterLinkedCompanyIds) &&
      params.masterLinkedCompanyIds.length > 0
        ? params.masterLinkedCompanyIds
        : [],
  };

  const disabledSections: SectionId[] = ['redes_sociais'];
  if (!resolvedFeatures.scheduling) {
    disabledSections.push('agendamentos');
  }
  if (!resolvedFeatures.whatsappOrders) {
    disabledSections.push('pedidos');
  }
  if (!resolvedFeatures.socialChannels) {
    disabledSections.push('canais_sociais');
  }
  if (!resolvedFeatures.marketingHub) {
    disabledSections.push('marketing');
  }

  const initialSchedulingConfig = blueprint?.schedulingConfig
    ? {
        ...blueprint.schedulingConfig,
        enabled: resolvedFeatures.scheduling,
        services: [...(blueprint.schedulingConfig.services || [])],
        professionals: [...(blueprint.schedulingConfig.professionals || [])],
      }
    : {
        ...DEFAULT_SCHEDULING_CONFIG,
        enabled: resolvedFeatures.scheduling,
      };

  const initialOrderConfig = blueprint?.orderConfig
    ? {
        ...blueprint.orderConfig,
        enabled: resolvedFeatures.whatsappOrders,
        catalog: blueprint.orderConfig.catalog.map((item) => ({ ...item })),
        paymentMethods: [...blueprint.orderConfig.paymentMethods],
      }
    : resolvedFeatures.whatsappOrders
    ? buildDefaultOrderConfigForNiche(params.niche, true)
    : undefined;

  const chatbotWelcome = blueprint
    ? blueprint.chatbotWelcomeTemplate.replace(/\{empresa\}/g, companyNameTrimmed)
    : `Olá! 👋 Bem-vindo à *${companyNameTrimmed}*. Para agilizar seu atendimento, responda com o número da opção desejada:`;

  const chatbotOptions = blueprint
    ? blueprint.chatbotOptions.map((opt) => ({ ...opt }))
    : [
        {
          id: 'opt-1',
          number: 1,
          label: 'Comercial e Orçamentos',
          replyText:
            'Perfeito! Encaminhei seu atendimento para o setor Comercial. Em instantes um consultor falará com você.',
          action: 'enviar_setor' as const,
          targetSectorId: 'sec-comercial',
        },
        {
          id: 'opt-2',
          number: 2,
          label: 'Financeiro / 2ª via de boleto',
          replyText:
            'Certo! Encaminhei sua solicitação para o nosso setor Financeiro.',
          action: 'enviar_setor' as const,
          targetSectorId: 'sec-financeiro',
        },
        {
          id: 'opt-3',
          number: 3,
          label: 'Suporte e Atendimento',
          replyText:
            'Nosso setor de Suporte já recebeu sua mensagem e vai responder em breve.',
          action: 'enviar_setor' as const,
          targetSectorId: 'sec-suporte',
        },
      ];

  return {
    ...INITIAL_COMPANY,
    id: params.id,
    name: companyNameTrimmed,
    cnpj: params.cnpj.trim(),
    logoUrl: undefined,
    niche: params.niche,
    hasScheduling: resolvedFeatures.scheduling,
    enabledFeatures: resolvedFeatures,
    schedulingConfig: initialSchedulingConfig,
    appointments: [],
    orderConfig: initialOrderConfig,
    orders: [],
    businessHours: blueprint ? blueprint.businessHours : INITIAL_COMPANY.businessHours,
    tags: blueprint ? blueprint.tags.map((t) => ({ ...t })) : INITIAL_COMPANY.tags,
    funnelColumns: blueprint
      ? blueprint.funnelColumns.map((c) => ({ ...c }))
      : INITIAL_COMPANY.funnelColumns,
    quickReplies: blueprint
      ? blueprint.quickReplies.map((q) => ({ ...q }))
      : INITIAL_COMPANY.quickReplies,
    whatsapp: {
      status: 'desconectado',
      number: '',
      lastSync: '',
      messagesToday: 0,
      device: '',
    },
    sectors: defaultSectors,
    users: [masterUser],
    contacts: [],
    conversations: [],
    followups: [],
    deals: [],
    invoices: [],
    invites: [],
    auditLogs: [
      {
        id: `aud-init-${Date.now()}`,
        actorName: 'Painel Super Admin SaaS',
        action: blueprint
          ? `Criou ambiente isolado com modelo do nicho ${blueprint.label}`
          : 'Criou ambiente isolado da empresa',
        target: companyNameTrimmed,
        timestamp: new Date().toLocaleDateString('pt-BR'),
      },
    ],
    dailyAttendances: [],
    chatbot: {
      ...INITIAL_COMPANY.chatbot,
      welcomeMessage: chatbotWelcome,
      options: chatbotOptions,
    },
    templates: [
      {
        id: 'tpl-1',
        key: 'boas_vindas',
        name: 'Boas-vindas',
        content: `Olá {nome}! Sou {atendente} da ${companyNameTrimmed}. Como posso ajudar você hoje?`,
      },
      {
        id: 'tpl-2',
        key: 'orcamento_enviado',
        name: 'Orçamento enviado',
        content:
          'Oi {nome}, acabei de enviar a proposta detalhada para você. Ficou alguma dúvida que eu possa esclarecer? – {atendente}',
      },
      {
        id: 'tpl-3',
        key: 'confirmacao_visita',
        name: 'Confirmação de agendamento',
        content:
          'Olá {nome}! Confirmamos nosso atendimento agendado. Qualquer dúvida ou ajuste, responda por aqui.',
      },
      {
        id: 'tpl-4',
        key: 'lembrete_boleto',
        name: 'Lembrete de boleto',
        content:
          'Olá {nome}, lembramos que seu boleto no valor de {valor} vence em {vencimento}. Acesse por aqui: {link_boleto}',
      },
      {
        id: 'tpl-5',
        key: 'retomar_contato',
        name: 'Retomar contato',
        content: `Olá {nome}! Aqui é {atendente} da ${companyNameTrimmed}. Passando para saber se ainda precisa de ajuda com o atendimento que conversamos.`,
      },
    ],
    closingReasons: DEFAULT_CLOSING_REASONS,
    contactsResetEpoch: 3,
    disabledSections,
    saasStatus: params.status,
    saasPlan: params.plan,
    saasMonthlyPrice: params.monthlyPrice,
    saasMaxUsers: params.maxUsers,
    saasExpiresAt: params.expiresAt,
    saasCreatedAt: new Date().toLocaleDateString('pt-BR'),
    saasMasterEmail: params.masterEmail.trim().toLowerCase(),
  };
}

export function registerSaasRoutes(
  app: Express,
  requireSameOriginClient: (req: Request, res: Response, next: NextFunction) => void,
  dataBaseDir: string,
  authBaseDir: string,
  getWaSummaryForCompany: (companyId: string) => {
    connected: boolean;
    phoneNumber: string | null;
  },
  cleanupWaForCompany: (companyId: string) => Promise<void>
): void {
  // --- Custom SaaS Segments / Niches Registry ---
  const SAAS_SEGMENTS_PG_KEY = 'saas_segments_registry';
  const DEFAULT_SEGMENTS: SaasSegmentItem[] = DEFAULT_SAAS_SEGMENTS;

  const mergeWithDefaultSegments = (loaded: SaasSegmentItem[]): SaasSegmentItem[] => {
    const map = new Map<string, SaasSegmentItem>();
    for (const def of DEFAULT_SEGMENTS) {
      map.set(def.id, { ...def });
    }
    for (const item of loaded) {
      if (!item || !item.id) continue;
      const existing = map.get(item.id);
      map.set(item.id, {
        id: item.id,
        label: item.label || existing?.label || item.id,
        hasScheduling:
          typeof item.hasScheduling === 'boolean'
            ? item.hasScheduling
            : existing?.hasScheduling ?? SCHEDULING_DEFAULT_NICHES.has(item.id),
        hasWhatsappOrders:
          typeof item.hasWhatsappOrders === 'boolean'
            ? item.hasWhatsappOrders
            : existing?.hasWhatsappOrders ?? WHATSAPP_ORDERS_DEFAULT_NICHES.has(item.id),
      });
    }
    return Array.from(map.values());
  };

  const loadSaasSegments = async (): Promise<SaasSegmentItem[]> => {
    const filePath = path.join(dataBaseDir, 'saas_segments.json');
    if (hasPostgresConfig()) {
      await initPostgresStore();
      if (isPostgresReady()) {
        const rec = await pgGetRecord<SaasSegmentItem[]>(SAAS_SEGMENTS_PG_KEY);
        if (rec && Array.isArray(rec.payload) && rec.payload.length > 0) {
          return mergeWithDefaultSegments(rec.payload);
        }
      }
    }
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
        if (Array.isArray(parsed) && parsed.length > 0) {
          return mergeWithDefaultSegments(parsed);
        }
      }
    } catch {
      // ignore
    }
    return DEFAULT_SEGMENTS;
  };

  const saveSaasSegments = async (segments: SaasSegmentItem[]): Promise<void> => {
    const filePath = path.join(dataBaseDir, 'saas_segments.json');
    try {
      fs.mkdirSync(dataBaseDir, { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(segments, null, 2), 'utf-8');
    } catch {
      // ignore
    }
    if (hasPostgresConfig()) {
      await initPostgresStore();
      if (isPostgresReady()) {
        await pgSetRecord(SAAS_SEGMENTS_PG_KEY, segments);
      }
    }
  };

  // List all SaaS tenant companies enriched with live workspace & WhatsApp info (SaaS Master ONLY)
  app.get('/api/saas/companies', requireSuperAdmin, async (_req: Request, res: Response) => {
    try {
      const [registry, segments] = await Promise.all([
        loadSaasRegistry(dataBaseDir),
        loadSaasSegments(),
      ]);
      const segmentSchedMap = new Map<string, boolean>(
        segments.map((s) => [s.id, Boolean(s.hasScheduling)])
      );
      const enriched: SaasCompanySummary[] = [];

      for (const item of registry) {
        const wsRecord = await loadCompanyWorkspaceRecord(
          item.id,
          authBaseDir,
          dataBaseDir
        );
        const ws = (wsRecord.workspace || wsRecord.config) as Partial<CompanyWorkspace> | null;
        const users = Array.isArray(ws?.users) ? ws!.users : [];
        const master =
          users.find((u) => u.role === 'master') || users[0] || null;
        const waInfo = getWaSummaryForCompany(item.id);
        const effectiveNiche = (ws?.niche as CompanyNiche) || item.niche || 'outro';
        const effectiveHasScheduling =
          typeof ws?.hasScheduling === 'boolean'
            ? ws.hasScheduling
            : typeof item.hasScheduling === 'boolean'
            ? item.hasScheduling
            : segmentSchedMap.get(effectiveNiche) ?? false;

        let resolvedName = (ws?.name && String(ws.name).trim()) || item.name;
        if (
          item.id === DEFAULT_COMPANY_ID &&
          (!resolvedName ||
            resolvedName.toLowerCase().startsWith('ls guarato') ||
            resolvedName.toLowerCase() === 'laema – produtos e serviços digitais')
        ) {
          resolvedName = LAEMA_PRIMARY_COMPANY.name;
          if (ws) {
            const fixedWs = { ...ws, name: resolvedName };
            const fixedCfg = wsRecord.config
              ? { ...wsRecord.config, name: resolvedName }
              : undefined;
            void saveCompanyWorkspaceRecord(item.id, authBaseDir, dataBaseDir, {
              workspace: fixedWs as Record<string, unknown>,
              config: fixedCfg as Record<string, unknown> | undefined,
              updatedAt: Date.now(),
            });
          }
        }

        const effectiveEnabledFeatures = resolveCompanyFeatures({
          id: item.id,
          niche: effectiveNiche,
          hasScheduling: effectiveHasScheduling,
          enabledFeatures:
            ws?.enabledFeatures || item.enabledFeatures
              ? {
                  ...(item.enabledFeatures || {}),
                  ...(ws?.enabledFeatures || {}),
                  scheduling: effectiveHasScheduling,
                }
              : undefined,
          disabledSections: ws?.disabledSections,
        });

        enriched.push({
          ...item,
          name: resolvedName,
          cnpj: (ws?.cnpj && String(ws.cnpj).trim()) || item.cnpj,
          niche: effectiveNiche,
          hasScheduling: effectiveEnabledFeatures.scheduling,
          enabledFeatures: effectiveEnabledFeatures,
          usersCount: users.length > 0 ? users.length : item.usersCount || 1,
          masterName: master?.name || item.masterName,
          masterEmail: master?.email || item.masterEmail,
          masterLinkedCompanyIds: Array.isArray(master?.linkedCompanyIds)
            ? master.linkedCompanyIds
            : [],
          whatsappStatus: waInfo.connected ? 'conectado' : 'desconectado',
          whatsappNumber: waInfo.phoneNumber || item.whatsappNumber || '',
        });
      }

      res.json({ ok: true, companies: enriched });
    } catch (err) {
      console.error('[SaaS] Error listing companies:', err);
      res.status(500).json({ ok: false, error: 'Erro ao listar empresas do SaaS.' });
    }
  });

  // Create or update a SaaS tenant company (SaaS Master ONLY)
  app.post(
    '/api/saas/companies',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      try {
        const session = verifySuperAdminSession(req);
        const body = req.body as {
          id?: string;
          name?: string;
          cnpj?: string;
          niche?: CompanyNiche;
          hasScheduling?: boolean;
          enabledFeatures?: Partial<CompanyFeatureFlags>;
          status?: SaasCompanyStatus;
          plan?: SaasPlanId;
          monthlyPrice?: number;
          maxUsers?: number;
          expiresAt?: string;
          masterName?: string;
          masterEmail?: string;
          masterPassword?: string;
          masterLinkedCompanyIds?: string[];
        };

        const existingId = (body?.id || '').trim();
        const currentRegistry = await loadSaasRegistry(dataBaseDir);
        const existingSummary = existingId ? currentRegistry.find((c) => c.id === existingId) : null;
        const isPublicTrialSignup = !existingSummary && body?.status === 'bloqueado';

        if (!session && !isPublicTrialSignup) {
          res.status(403).json({
            ok: false,
            error: 'Acesso restrito exclusivamente ao usuário Master do SaaS.',
          });
          return;
        }

        const name = (body?.name || '').trim();
        const cnpj = (body?.cnpj || '').trim();
        const masterName = (body?.masterName || 'Administrador').trim();
        const masterEmail = (body?.masterEmail || '').trim().toLowerCase();
        const masterPassword = (body?.masterPassword || '').trim();
        const niche: CompanyNiche = body?.niche || 'outro';

        // Load segments and check/update scheduling & whatsappOrders linkage for this category
        const currentSegments = await loadSaasSegments();
        const segIdx = currentSegments.findIndex((s) => s.id === niche);
        const hasScheduling: boolean =
          typeof body?.enabledFeatures?.scheduling === 'boolean'
            ? body.enabledFeatures.scheduling
            : typeof body?.hasScheduling === 'boolean'
            ? body.hasScheduling
            : segIdx >= 0
            ? Boolean(currentSegments[segIdx].hasScheduling)
            : SCHEDULING_DEFAULT_NICHES.has(niche);

        const hasWhatsappOrders: boolean =
          typeof body?.enabledFeatures?.whatsappOrders === 'boolean'
            ? body.enabledFeatures.whatsappOrders
            : segIdx >= 0 && typeof currentSegments[segIdx].hasWhatsappOrders === 'boolean'
            ? Boolean(currentSegments[segIdx].hasWhatsappOrders)
            : WHATSAPP_ORDERS_DEFAULT_NICHES.has(niche);

        // If Master SaaS explicitly toggled hasScheduling when registering/editing the company, link this category automatically to scheduling!
        if (session && typeof body?.hasScheduling === 'boolean' && segIdx >= 0) {
          if (currentSegments[segIdx].hasScheduling !== body.hasScheduling) {
            currentSegments[segIdx] = {
              ...currentSegments[segIdx],
              hasScheduling: body.hasScheduling,
            };
            await saveSaasSegments(currentSegments);
          }
        }

        const status: SaasCompanyStatus =
          body?.status === 'bloqueado' ? 'bloqueado' : 'ativo';
        const plan: SaasPlanId =
          body?.plan === 'starter' || body?.plan === 'enterprise'
            ? body.plan
            : 'profissional';
        const monthlyPrice =
          typeof body?.monthlyPrice === 'number' && Number.isFinite(body.monthlyPrice)
            ? body.monthlyPrice
            : plan === 'starter'
            ? 197
            : plan === 'enterprise'
            ? 497
            : 297;
        const maxUsers =
          typeof body?.maxUsers === 'number' && body.maxUsers > 0
            ? body.maxUsers
            : plan === 'starter'
            ? 5
            : plan === 'enterprise'
            ? 30
            : 12;

        if (!name || !masterEmail) {
          res.status(400).json({
            ok: false,
            error: 'Informe o nome da empresa e o e-mail do usuário Master.',
          });
          return;
        }

        if (masterPassword.length > 0 && masterPassword.length < 4) {
          res.status(400).json({
            ok: false,
            error: 'A nova senha deve ter pelo menos 4 caracteres.',
          });
          return;
        }

        const registry = await loadSaasRegistry(dataBaseDir);
        const existingSummaryForUpdate = body?.id
          ? registry.find((c) => c.id === body.id)
          : undefined;
        const isUpdate = Boolean(existingSummaryForUpdate);
        const companyId = isUpdate
          ? sanitizeCompanyId(body.id)
          : sanitizeCompanyId(
              `emp-${name
                .toLowerCase()
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .replace(/[^a-z0-9]/g, '')
                .slice(0, 14) || 'cliente'}-${Date.now().toString(36)}`
            );

        // Check if masterEmail conflicts with another company's user
        // Skip blocking the primary SaaS owner ('laema') or unchanged emails on existing companies
        // so editing the primary account's name or password is never blocked by legacy duplicate emails.
        const emailUnchangedOnUpdate =
          isUpdate &&
          (existingSummaryForUpdate?.masterEmail || '').trim().toLowerCase() === masterEmail;
        if (companyId !== DEFAULT_COMPANY_ID && !emailUnchangedOnUpdate) {
          for (const existingComp of registry) {
            if (existingComp.id === companyId) continue;
            const wsRec = await loadCompanyWorkspaceRecord(
              existingComp.id,
              authBaseDir,
              dataBaseDir
            );
            const ws = (wsRec.workspace || wsRec.config) as Partial<CompanyWorkspace> | null;
            const seedFallback = getSeedWorkspaceForCompanySummary(existingComp);
            const existingUsers =
              Array.isArray(ws?.users) && ws!.users.length > 0
                ? ws!.users
                : seedFallback.users;
            if (
              existingUsers.some(
                (u) => (u.email || '').trim().toLowerCase() === masterEmail
              )
            ) {
              res.status(409).json({
                ok: false,
                error: `O e-mail "${masterEmail}" já está cadastrado na empresa "${existingComp.name}". No Login Inteligente cada e-mail identifica exclusivamente a empresa do usuário.`,
              });
              return;
            }
          }
        }

        if (isUpdate) {
          const existingIdx = registry.findIndex((c) => c.id === companyId);
          const currentSummary = registry[existingIdx];

          const wsRec = await loadCompanyWorkspaceRecord(
            companyId,
            authBaseDir,
            dataBaseDir
          );
          const baseWs = ((wsRec.workspace as unknown as CompanyWorkspace) ||
            getSeedWorkspaceForCompanySummary(currentSummary));

          let updatedWs: CompanyWorkspace | null = null;
          if (baseWs) {
            const nextUsers = Array.isArray(baseWs.users) ? [...baseWs.users] : [];
            const prevEmailLower = (currentSummary.masterEmail || '').trim().toLowerCase();
            let masterIdx = nextUsers.findIndex(
              (u) =>
                (u.email || '').trim().toLowerCase() === masterEmail ||
                (prevEmailLower && (u.email || '').trim().toLowerCase() === prevEmailLower)
            );
            if (masterIdx < 0) {
              masterIdx = nextUsers.findIndex((u) => u.role === 'master');
            }
            const validRegistryIds = new Set(registry.map((c) => c.id));
            const sanitizedMasterLinks =
              body.masterLinkedCompanyIds !== undefined
                ? sanitizeLinkedCompanyIds(
                    body.masterLinkedCompanyIds,
                    companyId,
                    validRegistryIds,
                    companyId === DEFAULT_COMPANY_ID
                  )
                : undefined;

            if (masterIdx >= 0) {
              const prevRev = Number(nextUsers[masterIdx].passwordSyncRev) || 0;
              nextUsers[masterIdx] = {
                ...nextUsers[masterIdx],
                name: masterName || nextUsers[masterIdx].name,
                email: masterEmail || nextUsers[masterIdx].email,
                role: 'master',
                password:
                  masterPassword.length >= 4
                    ? masterPassword
                    : nextUsers[masterIdx].password,
                passwordSyncRev:
                  masterPassword.length >= 4
                    ? Math.max(prevRev + 1, LAEMA_MASTER_PASS_REV + 1)
                    : prevRev || undefined,
                ...(sanitizedMasterLinks !== undefined
                  ? { linkedCompanyIds: sanitizedMasterLinks }
                  : {}),
              };
            } else {
              nextUsers.unshift({
                id: `usr-master-${Date.now()}`,
                name: masterName || 'Administrador',
                email: masterEmail,
                password: masterPassword.length >= 4 ? masterPassword : '123456',
                passwordSyncRev: LAEMA_MASTER_PASS_REV + 1,
                role: 'master',
                sectorIds: (baseWs.sectors || []).map((s) => s.id),
                status: 'online',
                initials: (masterName || 'MA').slice(0, 2).toUpperCase(),
                avatarBg: '#6D28D9',
                allowedSections: DEFAULT_MASTER_SECTIONS,
                linkedCompanyIds: sanitizedMasterLinks || [],
              });
            }

            const mergedFeatures = resolveCompanyFeatures({
              id: companyId,
              niche,
              hasScheduling,
              enabledFeatures: {
                ...(currentSummary.enabledFeatures || {}),
                ...(baseWs.enabledFeatures || {}),
                ...(body.enabledFeatures || {}),
                scheduling: hasScheduling,
                whatsappOrders: hasWhatsappOrders,
              },
              disabledSections: baseWs.disabledSections,
            });

            const prevDisabled = Array.isArray(baseWs.disabledSections)
              ? baseWs.disabledSections.filter(
                  (s) =>
                    s !== 'agendamentos' &&
                    s !== 'pedidos' &&
                    s !== 'canais_sociais' &&
                    s !== 'marketing'
                )
              : companyId === DEFAULT_COMPANY_ID
              ? []
              : (['redes_sociais'] as SectionId[]);
            const nextDisabledSet = new Set<SectionId>(prevDisabled);
            if (!mergedFeatures.scheduling) {
              nextDisabledSet.add('agendamentos');
            }
            if (!mergedFeatures.whatsappOrders) {
              nextDisabledSet.add('pedidos');
            }
            if (!mergedFeatures.socialChannels) {
              nextDisabledSet.add('canais_sociais');
            }
            if (!mergedFeatures.marketingHub) {
              nextDisabledSet.add('marketing');
            }
            const nextDisabled = Array.from(nextDisabledSet);

            // Keep master user allowedSections synced when enabling/disabling Pedidos or Agendamentos
            if (masterIdx >= 0 && Array.isArray(nextUsers[masterIdx].allowedSections)) {
              const allowedSet = new Set<SectionId>(nextUsers[masterIdx].allowedSections!);
              if (mergedFeatures.scheduling) allowedSet.add('agendamentos');
              if (mergedFeatures.whatsappOrders) allowedSet.add('pedidos');
              nextUsers[masterIdx] = {
                ...nextUsers[masterIdx],
                allowedSections: Array.from(allowedSet),
              };
            }

            updatedWs = {
              ...baseWs,
              name,
              cnpj,
              niche,
              hasScheduling: mergedFeatures.scheduling,
              enabledFeatures: mergedFeatures,
              schedulingConfig: baseWs.schedulingConfig
                ? { ...baseWs.schedulingConfig, enabled: mergedFeatures.scheduling }
                : { ...DEFAULT_SCHEDULING_CONFIG, enabled: mergedFeatures.scheduling },
              appointments: Array.isArray(baseWs.appointments) ? baseWs.appointments : [],
              orderConfig: baseWs.orderConfig
                ? { ...baseWs.orderConfig, enabled: mergedFeatures.whatsappOrders }
                : mergedFeatures.whatsappOrders
                ? buildDefaultOrderConfigForNiche(niche, true)
                : baseWs.orderConfig,
              orders: Array.isArray(baseWs.orders) ? baseWs.orders : [],
              disabledSections: nextDisabled,
              users: nextUsers,
              saasStatus: status,
              saasPlan: plan,
              saasMonthlyPrice: monthlyPrice,
              saasMaxUsers: maxUsers,
              saasExpiresAt: body.expiresAt ?? currentSummary.expiresAt,
              saasMasterEmail: masterEmail,
            };

            await saveCompanyWorkspaceRecord(companyId, authBaseDir, dataBaseDir, {
              workspace: updatedWs as unknown as Record<string, unknown>,
              config: updatedWs as unknown as Record<string, unknown>,
              updatedAt: Date.now(),
            });
          }

          const finalUpdatedFeatures = resolveCompanyFeatures({
            id: companyId,
            niche,
            hasScheduling,
            enabledFeatures: {
              ...(currentSummary.enabledFeatures || {}),
              ...(updatedWs?.enabledFeatures || {}),
              ...(body.enabledFeatures || {}),
              scheduling: hasScheduling,
              whatsappOrders: hasWhatsappOrders,
            },
          });

          const updatedSummary: SaasCompanySummary = {
            ...currentSummary,
            name,
            cnpj,
            niche,
            hasScheduling: finalUpdatedFeatures.scheduling,
            enabledFeatures: finalUpdatedFeatures,
            status,
            plan,
            monthlyPrice,
            maxUsers,
            expiresAt: body.expiresAt ?? currentSummary.expiresAt,
            masterName,
            masterEmail,
            usersCount: updatedWs?.users?.length || currentSummary.usersCount || 1,
          };
          registry[existingIdx] = updatedSummary;
          await saveSaasRegistry(dataBaseDir, registry);

          res.json({
            ok: true,
            company: updatedSummary,
            workspace: updatedWs,
            segments: currentSegments,
          });
          return;
        }

        // Create brand-new tenant company workspace
        const passwordToUse = masterPassword.length >= 4 ? masterPassword : '123456';
        const validRegistryIdsForCreate = new Set(registry.map((c) => c.id));
        const sanitizedNewMasterLinks = sanitizeLinkedCompanyIds(
          body?.masterLinkedCompanyIds,
          companyId,
          validRegistryIdsForCreate,
          false
        );
        const newFeatures = resolveCompanyFeatures({
          id: companyId,
          niche,
          hasScheduling,
          enabledFeatures: {
            ...(body?.enabledFeatures || {}),
            scheduling: hasScheduling,
            whatsappOrders: hasWhatsappOrders,
          },
        });
        const newWorkspace = buildNewTenantWorkspace({
          id: companyId,
          name,
          cnpj,
          niche,
          hasScheduling: newFeatures.scheduling,
          hasWhatsappOrders: newFeatures.whatsappOrders,
          enabledFeatures: newFeatures,
          status,
          plan,
          monthlyPrice,
          maxUsers,
          expiresAt: body?.expiresAt || '2027-12-31',
          masterName,
          masterEmail,
          masterPassword: passwordToUse,
          masterLinkedCompanyIds: sanitizedNewMasterLinks,
        });

        await saveCompanyWorkspaceRecord(companyId, authBaseDir, dataBaseDir, {
          workspace: newWorkspace as unknown as Record<string, unknown>,
          config: newWorkspace as unknown as Record<string, unknown>,
          updatedAt: Date.now(),
        });

        const newSummary: SaasCompanySummary = {
          id: companyId,
          name,
          cnpj,
          niche,
          hasScheduling: newFeatures.scheduling,
          enabledFeatures: newFeatures,
          status,
          plan,
          monthlyPrice,
          maxUsers,
          usersCount: 1,
          masterName,
          masterEmail,
          masterLinkedCompanyIds: sanitizedNewMasterLinks,
          whatsappStatus: 'desconectado',
          whatsappNumber: '',
          expiresAt: body?.expiresAt || '2027-12-31',
          createdAt: new Date().toLocaleDateString('pt-BR'),
        };

        const nextRegistry = [...registry, newSummary];
        await saveSaasRegistry(dataBaseDir, nextRegistry);

        res.json({
          ok: true,
          company: newSummary,
          workspace: newWorkspace,
          segments: currentSegments,
        });
      } catch (err) {
        console.error('[SaaS] Error creating/updating company:', err);
        res.status(500).json({
          ok: false,
          error: 'Erro ao salvar empresa no servidor SaaS.',
        });
      }
    }
  );

  // Toggle or update tenant company status ('ativo' | 'bloqueado') (SaaS Master ONLY)
  app.post(
    '/api/saas/companies/:id/status',
    requireSameOriginClient,
    requireSuperAdmin,
    async (req: Request, res: Response) => {
      try {
        const companyId = sanitizeCompanyId(req.params.id);
        const status: SaasCompanyStatus =
          (req.body as { status?: string })?.status === 'bloqueado'
            ? 'bloqueado'
            : 'ativo';

        if (companyId === DEFAULT_COMPANY_ID && status === 'bloqueado') {
          res.status(400).json({
            ok: false,
            error: 'A empresa matriz do Super Admin não pode ser bloqueada.',
          });
          return;
        }

        const registry = await loadSaasRegistry(dataBaseDir);
        const idx = registry.findIndex((c) => c.id === companyId);
        if (idx < 0) {
          res.status(404).json({ ok: false, error: 'Empresa não encontrada.' });
          return;
        }

        registry[idx] = { ...registry[idx], status };
        await saveSaasRegistry(dataBaseDir, registry);

        // Also update inside workspace record if present
        const wsRec = await loadCompanyWorkspaceRecord(
          companyId,
          authBaseDir,
          dataBaseDir
        );
        if (wsRec.workspace) {
          const nextWs = { ...wsRec.workspace, saasStatus: status };
          const nextCfg = wsRec.config ? { ...wsRec.config, saasStatus: status } : undefined;
          await saveCompanyWorkspaceRecord(companyId, authBaseDir, dataBaseDir, {
            workspace: nextWs,
            config: nextCfg,
            updatedAt: Date.now(),
          });
        }

        res.json({ ok: true, company: registry[idx] });
      } catch (err) {
        console.error('[SaaS] Error updating status:', err);
        res.status(500).json({ ok: false, error: 'Erro ao alterar status da empresa.' });
      }
    }
  );

  // Delete a client company and clean up its isolated Baileys & DB keys (SaaS Master ONLY)
  app.delete(
    '/api/saas/companies/:id',
    requireSameOriginClient,
    requireSuperAdmin,
    async (req: Request, res: Response) => {
      try {
        const companyId = sanitizeCompanyId(req.params.id);
        if (companyId === DEFAULT_COMPANY_ID) {
          res.status(400).json({
            ok: false,
            error: 'A empresa principal (matriz) não pode ser excluída.',
          });
          return;
        }

        const registry = await loadSaasRegistry(dataBaseDir);
        const nextRegistry = registry.filter((c) => c.id !== companyId);
        await saveSaasRegistry(dataBaseDir, nextRegistry);

        await cleanupWaForCompany(companyId);

        const paths = getCompanyStoragePaths(companyId, authBaseDir, dataBaseDir);
        try {
          if (fs.existsSync(paths.workspaceFile)) {
            const backupFile = paths.workspaceFile.replace(
              /\.json$/,
              `.deleted_${Date.now()}.bak`
            );
            try {
              fs.copyFileSync(paths.workspaceFile, backupFile);
            } catch {}
            fs.rmSync(paths.workspaceFile, { force: true });
          }
        } catch {}

        if (isPostgresReady()) {
          await Promise.all([
            pgDeleteRecord(paths.pgWorkspaceKey),
            pgDeleteRecord(paths.pgConfigKey),
            pgDeleteRecord(paths.pgAuthKey),
            pgDeleteRecord(paths.pgContactsKey),
            pgDeleteRecord(paths.pgFollowupsKey),
          ]);
        }

        res.json({ ok: true });
      } catch (err) {
        console.error('[SaaS] Error deleting company:', err);
        res.status(500).json({ ok: false, error: 'Erro ao excluir empresa.' });
      }
    }
  );

  // Smart Multi-Tenant Login: automatically identifies which company the user belongs to
  app.post('/api/saas/login', async (req: Request, res: Response) => {
    try {
      const body = req.body as { emailOrName?: string; password?: string } | undefined;
      const identifier = (body?.emailOrName || '').trim().toLowerCase();
      const password = body?.password || '';

      if (!identifier || !password) {
        res.status(400).json({
          ok: false,
          error: 'Informe e-mail e senha para entrar.',
        });
        return;
      }

      const registry = await loadSaasRegistry(dataBaseDir);
      // Always check primary 'laema' tenant first so its users can never be shadowed by legacy duplicates
      const orderedRegistry = [
        ...registry.filter((c) => c.id === DEFAULT_COMPANY_ID),
        ...registry.filter((c) => c.id !== DEFAULT_COMPANY_ID),
      ];

      let blockedResponse: { companyName: string; error: string } | null = null;

      for (const compSummary of orderedRegistry) {
        const wsRec = await loadCompanyWorkspaceRecord(
          compSummary.id,
          authBaseDir,
          dataBaseDir
        );
        const seedWs = getSeedWorkspaceForCompanySummary(compSummary);
        const wsData = (wsRec.workspace || wsRec.config) as Partial<CompanyWorkspace> | null;
        let users: TeamUser[] =
          Array.isArray(wsData?.users) && wsData!.users.length > 0
            ? wsData!.users
            : seedWs.users;

        if (
          compSummary.id === DEFAULT_COMPANY_ID &&
          !users.some(
            (u) => (u.email || '').trim().toLowerCase() === 'lazaro@laemasolucoes.com.br'
          )
        ) {
          users = [seedWs.users[0], ...users];
        }

        const matchedUser = users.find(
          (u) =>
            (u.email || '').trim().toLowerCase() === identifier ||
            (u.name || '').trim().toLowerCase() === identifier
        );

        if (matchedUser) {
          const expectedPass = matchedUser.password || '123456';
          const passMatches =
            verifyStoredPassword(password, expectedPass) ||
            (password.trim() !== password &&
              verifyStoredPassword(password.trim(), expectedPass));
          if (!passMatches) {
            // Continue scanning remaining tenants in case another company holds this user with matching password
            continue;
          }

          const isSuperAdmin =
            compSummary.id === DEFAULT_COMPANY_ID && matchedUser.role === 'master';

          if (compSummary.status === 'bloqueado' && !isSuperAdmin) {
            blockedResponse = {
              companyName: compSummary.name,
              error: `O acesso da empresa "${compSummary.name}" está temporariamente bloqueado. Entre em contato com a administração Laema.`,
            };
            continue;
          }

          const effectiveWorkspace = (wsRec.workspace || seedWs) as Record<string, unknown>;
          const effectiveUpdatedAt = wsRec.updatedAt;
          const effectiveConfig = (wsRec.config || seedWs) as Record<string, unknown>;
          const saasAdminToken = isSuperAdmin
            ? issueSuperAdminToken(matchedUser.id, matchedUser.email)
            : undefined;

          res.json({
            ok: true,
            companyId: compSummary.id,
            companySummary: compSummary,
            user: matchedUser,
            isSuperAdmin,
            ...(saasAdminToken ? { saasAdminToken } : {}),
            workspace: effectiveWorkspace,
            config: effectiveConfig,
            updatedAt: effectiveUpdatedAt,
            configUpdatedAt: wsRec.configUpdatedAt,
          });
          return;
        }
      }

      if (blockedResponse) {
        res.status(403).json({
          ok: false,
          blocked: true,
          companyName: blockedResponse.companyName,
          error: blockedResponse.error,
        });
        return;
      }

      res.status(401).json({
        ok: false,
        error: 'E-mail ou senha incorretos. Verifique os dados informados.',
      });
    } catch (err) {
      console.error('[SaaS] Smart login error:', err);
      res.status(500).json({
        ok: false,
        error: 'Erro ao validar credenciais no servidor.',
      });
    }
  });

  // Revoke in-memory SaaS Super Admin session token on logout
  app.post(
    '/api/saas/logout',
    requireSameOriginClient,
    (req: Request, res: Response) => {
      revokeSuperAdminSession(req);
      res.json({ ok: true });
    }
  );

  // Verify Admin/Master password before unlocking a password-protected menu module
  app.post(
    '/api/saas/verify-module-password',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      try {
        const body = (req.body || {}) as {
          companyId?: unknown;
          userId?: unknown;
          email?: unknown;
          password?: unknown;
        };
        const companyId = sanitizeCompanyId(body.companyId);
        const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
        const email =
          typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';

        if ((!userId && !email) || !password) {
          res.status(400).json({ ok: false, error: 'Informe sua senha para continuar.' });
          return;
        }

        const rateKey = `${req.ip || 'local'}:${companyId}:${userId || email}`;
        if (!checkModulePassRateLimit(rateKey)) {
          res.status(429).json({
            ok: false,
            error: 'Muitas tentativas de senha. Aguarde alguns minutos e tente novamente.',
          });
          return;
        }

        const registry = await loadSaasRegistry(dataBaseDir);
        const compSummary = registry.find((c) => c.id === companyId);
        if (!compSummary) {
          res.status(404).json({ ok: false, error: 'Empresa de origem não encontrada.' });
          return;
        }

        const wsRec = await loadCompanyWorkspaceRecord(
          companyId,
          authBaseDir,
          dataBaseDir
        );
        const seedWs = getSeedWorkspaceForCompanySummary(compSummary);
        const wsData = (wsRec.workspace || wsRec.config) as Partial<CompanyWorkspace> | null;
        const users: TeamUser[] =
          Array.isArray(wsData?.users) && wsData!.users.length > 0
            ? wsData!.users
            : seedWs.users;

        const matchedUser = users.find(
          (u) =>
            (userId && u.id === userId) ||
            (email && (u.email || '').trim().toLowerCase() === email)
        );
        if (!matchedUser) {
          res.status(401).json({ ok: false, error: 'Usuário não encontrado.' });
          return;
        }

        if (matchedUser.role !== 'master' && matchedUser.role !== 'administrativo') {
          res.status(403).json({
            ok: false,
            error: 'Apenas usuários Administrativo e Master podem desbloquear módulos adicionais.',
          });
          return;
        }

        const expectedPass = matchedUser.password || '123456';
        if (!verifyStoredPassword(password, expectedPass)) {
          res.status(401).json({ ok: false, error: 'Senha incorreta. Tente novamente.' });
          return;
        }

        res.json({ ok: true });
      } catch (err) {
        console.error('[SaaS] verify-module-password error:', err);
        res.status(500).json({ ok: false, error: 'Erro ao validar senha no servidor.' });
      }
    }
  );

  // Verify user password and sector-module assignment before switching active attendance module (e.g. Faturamento <-> Call Center)
  app.post(
    '/api/saas/verify-sector-module',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      try {
        const body = (req.body || {}) as {
          companyId?: unknown;
          homeCompanyId?: unknown;
          userId?: unknown;
          email?: unknown;
          password?: unknown;
          targetSectorId?: unknown;
        };

        const companyId = sanitizeCompanyId(body.companyId);
        const homeCompanyId = body.homeCompanyId
          ? sanitizeCompanyId(body.homeCompanyId)
          : companyId;
        const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
        const email =
          typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        const targetSectorId =
          typeof body.targetSectorId === 'string' ? body.targetSectorId.trim() : '';

        if ((!userId && !email) || !password || !targetSectorId) {
          res.status(400).json({
            ok: false,
            error: 'Informe a senha e o módulo de atendimento de destino.',
          });
          return;
        }

        const rateKey = `sector:${req.ip || 'local'}:${homeCompanyId}:${userId || email}`;
        if (!checkModulePassRateLimit(rateKey)) {
          res.status(429).json({
            ok: false,
            error: 'Muitas tentativas de senha. Aguarde alguns minutos e tente novamente.',
          });
          return;
        }

        const registry = await loadSaasRegistry(dataBaseDir);
        const homeSummary = registry.find((c) => c.id === homeCompanyId);
        const targetCompSummary = registry.find((c) => c.id === companyId);
        if (!homeSummary || !targetCompSummary) {
          res.status(404).json({ ok: false, error: 'Empresa não encontrada.' });
          return;
        }

        const homeWsRec = await loadCompanyWorkspaceRecord(
          homeCompanyId,
          authBaseDir,
          dataBaseDir
        );
        const homeSeed = getSeedWorkspaceForCompanySummary(homeSummary);
        const homeWsData = (homeWsRec.workspace || homeWsRec.config) as Partial<CompanyWorkspace> | null;
        const homeUsers: TeamUser[] =
          Array.isArray(homeWsData?.users) && homeWsData!.users.length > 0
            ? homeWsData!.users
            : homeSeed.users;

        const matchedUser = homeUsers.find(
          (u) =>
            (userId && u.id === userId) ||
            (email && (u.email || '').trim().toLowerCase() === email)
        );
        if (!matchedUser) {
          res.status(401).json({ ok: false, error: 'Usuário não encontrado.' });
          return;
        }

        const expectedPass = matchedUser.password || '123456';
        if (!verifyStoredPassword(password, expectedPass)) {
          res.status(401).json({ ok: false, error: 'Senha incorreta. Tente novamente.' });
          return;
        }

        const isMaster = matchedUser.role === 'master';
        if (targetSectorId === 'todos') {
          if (!isMaster) {
            res.status(403).json({
              ok: false,
              error: 'A visualização de todos os módulos simultaneamente é restrita ao perfil Master.',
            });
            return;
          }
          res.json({ ok: true, targetSectorId: 'todos' });
          return;
        }

        const targetWsRec =
          companyId === homeCompanyId
            ? homeWsRec
            : await loadCompanyWorkspaceRecord(companyId, authBaseDir, dataBaseDir);
        const targetSeed = getSeedWorkspaceForCompanySummary(targetCompSummary);
        const targetWsData = (targetWsRec.workspace || targetWsRec.config) as Partial<CompanyWorkspace> | null;
        const targetSectors =
          Array.isArray(targetWsData?.sectors) && targetWsData!.sectors.length > 0
            ? targetWsData!.sectors
            : targetSeed.sectors;

        const sectorExists = targetSectors.some((s) => s.id === targetSectorId);
        if (!sectorExists) {
          res.status(404).json({ ok: false, error: 'Módulo de atendimento não encontrado.' });
          return;
        }

        const assignedSectors = Array.isArray(matchedUser.sectorIds)
          ? matchedUser.sectorIds
          : [];
        const isAllowedSector =
          isMaster ||
          companyId !== homeCompanyId ||
          assignedSectors.includes(targetSectorId);

        if (!isAllowedSector) {
          res.status(403).json({
            ok: false,
            error: 'Este usuário não está vinculado ao módulo selecionado. Marque o módulo no cadastro do usuário.',
          });
          return;
        }

        res.json({ ok: true, targetSectorId });
      } catch (err) {
        console.error('[SaaS] verify-sector-module error:', err);
        res.status(500).json({ ok: false, error: 'Erro ao validar troca de módulo no servidor.' });
      }
    }
  );

  // Switch Admin/Master user into another linked company/module after server-side link + password check
  app.post(
    '/api/saas/switch-module',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      try {
        const body = (req.body || {}) as {
          homeCompanyId?: unknown;
          userId?: unknown;
          email?: unknown;
          password?: unknown;
          targetCompanyId?: unknown;
        };

        const homeCompanyId = sanitizeCompanyId(body.homeCompanyId);
        const targetCompanyId = sanitizeCompanyId(body.targetCompanyId);
        const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
        const email =
          typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';

        if ((!userId && !email) || !password || !targetCompanyId) {
          res.status(400).json({
            ok: false,
            error: 'Informe a senha e o módulo de destino.',
          });
          return;
        }

        const rateKey = `${req.ip || 'local'}:${homeCompanyId}:${userId || email}`;
        if (!checkModulePassRateLimit(rateKey)) {
          res.status(429).json({
            ok: false,
            error: 'Muitas tentativas de senha. Aguarde alguns minutos e tente novamente.',
          });
          return;
        }

        const registry = await loadSaasRegistry(dataBaseDir);
        const homeSummary = registry.find((c) => c.id === homeCompanyId);
        const targetSummary = registry.find((c) => c.id === targetCompanyId);
        if (!homeSummary || !targetSummary) {
          res.status(404).json({ ok: false, error: 'Módulo / empresa não encontrado.' });
          return;
        }

        const homeWsRec = await loadCompanyWorkspaceRecord(
          homeCompanyId,
          authBaseDir,
          dataBaseDir
        );
        const homeSeed = getSeedWorkspaceForCompanySummary(homeSummary);
        const homeWsData = (homeWsRec.workspace || homeWsRec.config) as Partial<CompanyWorkspace> | null;
        const homeUsers: TeamUser[] =
          Array.isArray(homeWsData?.users) && homeWsData!.users.length > 0
            ? homeWsData!.users
            : homeSeed.users;

        const homeUser = homeUsers.find(
          (u) =>
            (userId && u.id === userId) ||
            (email && (u.email || '').trim().toLowerCase() === email)
        );
        if (!homeUser) {
          res.status(401).json({ ok: false, error: 'Usuário não encontrado na empresa de origem.' });
          return;
        }

        if (homeUser.role !== 'master' && homeUser.role !== 'administrativo') {
          res.status(403).json({
            ok: false,
            error: 'Somente usuários Administrativo e Master podem acessar outros módulos.',
          });
          return;
        }

        const expectedPass = homeUser.password || '123456';
        const isSuperAdmin =
          homeCompanyId === DEFAULT_COMPANY_ID && homeUser.role === 'master';

        if (!verifyStoredPassword(password, expectedPass)) {
          res.status(401).json({ ok: false, error: 'Senha incorreta. Acesso ao módulo negado.' });
          return;
        }

        if (!isSuperAdmin && targetCompanyId !== homeCompanyId) {
          res.status(403).json({
            ok: false,
            error: 'Apenas o usuário Master do SaaS pode acessar outras empresas.',
          });
          return;
        }

        if (targetSummary.status === 'bloqueado' && !isSuperAdmin) {
          res.status(403).json({
            ok: false,
            error: `O módulo "${targetSummary.name}" está temporariamente bloqueado.`,
          });
          return;
        }

        const targetWsRec = await loadCompanyWorkspaceRecord(
          targetCompanyId,
          authBaseDir,
          dataBaseDir
        );
        const targetSeed = getSeedWorkspaceForCompanySummary(targetSummary);
        const effectiveWorkspace = (targetWsRec.workspace || targetSeed) as Record<string, unknown>;
        const effectiveUpdatedAt = targetWsRec.updatedAt;
        const effectiveConfig = (targetWsRec.config || targetSeed) as Record<string, unknown>;

        res.json({
          ok: true,
          companyId: targetCompanyId,
          companySummary: targetSummary,
          workspace: effectiveWorkspace,
          config: effectiveConfig,
          updatedAt: effectiveUpdatedAt,
          configUpdatedAt: targetWsRec.configUpdatedAt,
          authorizedUser: {
            id: homeUser.id,
            name: homeUser.name,
            email: homeUser.email,
            role: homeUser.role,
            initials: homeUser.initials,
            avatarBg: homeUser.avatarBg,
            allowedSections: homeUser.allowedSections,
            linkedCompanyIds:
              isSuperAdmin && Array.isArray(homeUser.linkedCompanyIds)
                ? homeUser.linkedCompanyIds
                : [],
            passwordProtectedSections: homeUser.passwordProtectedSections || [],
          },
        });
      } catch (err) {
        console.error('[SaaS] switch-module error:', err);
        res.status(500).json({
          ok: false,
          error: 'Erro ao validar acesso ao módulo no servidor.',
        });
      }
    }
  );

  app.get('/api/saas/segments', async (_req: Request, res: Response) => {
    try {
      const segments = await loadSaasSegments();
      res.json({ ok: true, segments });
    } catch {
      res.json({ ok: true, segments: DEFAULT_SEGMENTS });
    }
  });

  app.post(
    '/api/saas/segments',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      try {
        const body = req.body as
          | {
              label?: string;
              id?: string;
              hasScheduling?: boolean;
              hasWhatsappOrders?: boolean;
            }
          | undefined;
        const label = (body?.label || '').trim();
        if (!label) {
          res.status(400).json({ ok: false, error: 'Informe o nome do segmento.' });
          return;
        }
        const rawId =
          (body?.id || label)
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '') || `seg_${Date.now()}`;

        const current = await loadSaasSegments();
        const existingIdx = current.findIndex(
          (s) => s.id === rawId || s.label.toLowerCase() === label.toLowerCase()
        );
        const hasScheduling =
          typeof body?.hasScheduling === 'boolean'
            ? body.hasScheduling
            : existingIdx >= 0
            ? Boolean(current[existingIdx].hasScheduling)
            : false;
        const hasWhatsappOrders =
          typeof body?.hasWhatsappOrders === 'boolean'
            ? body.hasWhatsappOrders
            : existingIdx >= 0
            ? Boolean(current[existingIdx].hasWhatsappOrders)
            : false;

        let savedSeg: SaasSegmentItem;
        if (existingIdx >= 0) {
          savedSeg = {
            id: current[existingIdx].id,
            label,
            hasScheduling,
            hasWhatsappOrders,
          };
          current[existingIdx] = savedSeg;
        } else {
          savedSeg = { id: rawId, label, hasScheduling, hasWhatsappOrders };
          current.push(savedSeg);
        }
        await saveSaasSegments(current);
        res.json({ ok: true, segments: current, created: savedSeg });
      } catch {
        res.status(500).json({ ok: false, error: 'Erro ao salvar segmento.' });
      }
    }
  );

  app.delete(
    '/api/saas/segments/:id',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      try {
        const id = (req.params.id || '').trim();
        const current = await loadSaasSegments();
        const next = current.filter((s) => s.id !== id);
        await saveSaasSegments(next.length > 0 ? next : DEFAULT_SEGMENTS);
        res.json({ ok: true, segments: next.length > 0 ? next : DEFAULT_SEGMENTS });
      } catch {
        res.status(500).json({ ok: false, error: 'Erro ao remover segmento.' });
      }
    }
  );
}

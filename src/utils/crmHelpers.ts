import { BusinessHoursConfig, UserRole } from '../types/crm';

export function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

export function maskPhoneForRole(
  phone: string,
  role: UserRole,
  lgpdMaskPhone: boolean
): string {
  if (!lgpdMaskPhone || role === 'master') return phone;
  // Masks middle digits: (11) 99412-8834 -> (11) 9••••-8834
  const cleaned = phone.trim();
  const dashIdx = cleaned.lastIndexOf('-');
  if (dashIdx > 4) {
    const prefix = cleaned.slice(0, Math.max(0, dashIdx - 4));
    const suffix = cleaned.slice(dashIdx);
    return `${prefix}••••${suffix}`;
  }
  return cleaned.slice(0, 4) + '••••' + cleaned.slice(-4);
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function getGreetingPtBr(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'Bom dia';
  if (hour >= 12 && hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

export function formatTodayPtBr(): string {
  const formatted = new Date().toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

export function formatCurrentTime(epochMs?: number): string {
  const dt =
    typeof epochMs === 'number' && Number.isFinite(epochMs) && epochMs > 0
      ? new Date(epochMs)
      : new Date();
  const d = dt.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const t = dt.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${d} · ${t}`;
}

export function ensureMessageTimestampWithDate(
  rawTimestamp?: string,
  msgId?: string,
  convFallbackDate?: string,
  timestampMs?: number
): string {
  const trimmed = (rawTimestamp || '').trim();
  // Already has DD/MM/YYYY or DD/MM
  if (/\d{2}\/\d{2}(\/\d{2,4})?/.test(trimmed)) {
    return trimmed;
  }

  let resolvedEpochMs = 0;
  if (
    typeof timestampMs === 'number' &&
    Number.isFinite(timestampMs) &&
    timestampMs > 946_684_800_000 &&
    timestampMs < 4_000_000_000_000
  ) {
    resolvedEpochMs = timestampMs;
  }

  // Try to extract epoch ms from message ID (e.g., msg-1765456789123, sys-1765456789123, m-1765456789123)
  let datePart = '';
  if (resolvedEpochMs > 0) {
    datePart = new Date(resolvedEpochMs).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } else if (msgId) {
    const epochMatch = msgId.match(/(?:^|-)(\d{13})(?:-|$)/);
    if (epochMatch) {
      const ms = Number(epochMatch[1]);
      if (ms > 1_600_000_000_000 && ms < 4_000_000_000_000) {
        resolvedEpochMs = ms;
        datePart = new Date(ms).toLocaleDateString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        });
      }
    }
  }

  if (!datePart && convFallbackDate && /\d{2}\/\d{2}\/\d{4}/.test(convFallbackDate)) {
    datePart = convFallbackDate.match(/\d{2}\/\d{2}\/\d{4}/)?.[0] || '';
  }

  if (!datePart) {
    datePart = new Date().toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  }

  if (!trimmed || trimmed.toLowerCase() === 'agora' || trimmed.toLowerCase() === 'hoje') {
    const timeRef = resolvedEpochMs > 0 ? new Date(resolvedEpochMs) : new Date();
    const formattedTime = timeRef.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    });
    return `${datePart} · ${formattedTime}`;
  }

  // Extract HH:mm if present (e.g. "14:32" or "Hoje, 14:32")
  const timeMatch = trimmed.match(/\b(\d{1,2}:\d{2})\b/);
  if (timeMatch) {
    return `${datePart} · ${timeMatch[1]}`;
  }

  return `${datePart} · ${trimmed}`;
}

export function parseMessageTimestampMs(
  rawTimestamp?: string,
  msgId?: string,
  convFallbackDate?: string
): number {
  let idEpochMs = 0;
  if (msgId) {
    const epochMatch = msgId.match(/(?:^|-)(\d{13})(?:-|$)/);
    if (epochMatch) {
      const ms = Number(epochMatch[1]);
      if (ms > 1_600_000_000_000 && ms < 4_000_000_000_000) {
        idEpochMs = ms;
      }
    }
  }

  const trimmed = (rawTimestamp || '').trim();
  const lower = trimmed.toLowerCase();

  if (lower === 'agora') {
    return idEpochMs || Date.now();
  }

  // Handle "Ontem" explicitly before ensureMessageTimestampWithDate defaults to today
  if (lower.startsWith('ontem')) {
    const dt = new Date();
    dt.setDate(dt.getDate() - 1);
    const timeMatch = trimmed.match(/\b(\d{1,2}):(\d{2})\b/);
    if (timeMatch) {
      dt.setHours(Number(timeMatch[1]), Number(timeMatch[2]), 0, 0);
    } else {
      dt.setHours(12, 0, 0, 0);
    }
    return dt.getTime();
  }

  const normalized = ensureMessageTimestampWithDate(trimmed, msgId, convFallbackDate);
  const fullMatch = normalized.match(
    /(\d{2})\/(\d{2})(?:\/(\d{2,4}))?(?:\D+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/
  );
  if (fullMatch) {
    const day = Number(fullMatch[1]);
    const month = Number(fullMatch[2]) - 1;
    const rawYear = fullMatch[3];
    const year = rawYear
      ? rawYear.length === 2
        ? 2000 + Number(rawYear)
        : Number(rawYear)
      : new Date().getFullYear();
    const hour = fullMatch[4] ? Number(fullMatch[4]) : 0;
    const minute = fullMatch[5] ? Number(fullMatch[5]) : 0;
    const second = fullMatch[6] ? Number(fullMatch[6]) : 0;
    const parsedMs = new Date(year, month, day, hour, minute, second, 0).getTime();
    if (Number.isFinite(parsedMs)) {
      // If msgId carries exact ms within the same minute, prefer its sub-minute precision
      if (idEpochMs > 0 && Math.abs(idEpochMs - parsedMs) < 90_000) {
        return idEpochMs;
      }
      return parsedMs;
    }
  }

  return idEpochMs;
}

/**
 * Computes a deterministic, timezone-invariant numeric sort key that matches
 * the exact DD/MM/YYYY · HH:mm date/time displayed on screen.
 * Sub-minute precision (0..59_999 ms) is added ONLY within the displayed minute
 * so an older displayed date/time can NEVER sort above a newer displayed date/time.
 */
export function parseDisplayTimestampSortKey(
  displayTimestamp?: string,
  timestampMs?: number,
  msgId?: string
): number {
  const trimmed = (displayTimestamp || '').trim();
  const fullMatch = trimmed.match(
    /(\d{2})\/(\d{2})(?:\/(\d{2,4}))?(?:\D+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/
  );

  let exactEpochMs = 0;
  if (
    typeof timestampMs === 'number' &&
    Number.isFinite(timestampMs) &&
    timestampMs > 946_684_800_000 &&
    timestampMs < 4_000_000_000_000
  ) {
    exactEpochMs = timestampMs;
  } else if (msgId) {
    const epochMatch = msgId.match(/(?:^|-)(\d{13})(?:-|$)/);
    if (epochMatch) {
      const ms = Number(epochMatch[1]);
      if (ms > 1_600_000_000_000 && ms < 4_000_000_000_000) {
        exactEpochMs = ms;
      }
    }
  }

  if (fullMatch) {
    const day = Number(fullMatch[1]);
    const month = Number(fullMatch[2]) - 1;
    const rawYear = fullMatch[3];
    const year = rawYear
      ? rawYear.length === 2
        ? 2000 + Number(rawYear)
        : Number(rawYear)
      : new Date().getFullYear();
    const hour = fullMatch[4] ? Number(fullMatch[4]) : 0;
    const minute = fullMatch[5] ? Number(fullMatch[5]) : 0;
    const second = fullMatch[6] ? Number(fullMatch[6]) : 0;
    const baseUtc = Date.UTC(year, month, day, hour, minute, second, 0);
    if (Number.isFinite(baseUtc)) {
      if (!fullMatch[6] && exactEpochMs > 0) {
        const subMinuteMs = ((exactEpochMs % 60_000) + 60_000) % 60_000;
        return baseUtc + subMinuteMs;
      }
      return baseUtc;
    }
  }

  if (exactEpochMs > 0) {
    const formatted = formatCurrentTime(exactEpochMs);
    const fmtMatch = formatted.match(
      /(\d{2})\/(\d{2})\/(\d{4})\D+(\d{1,2}):(\d{2})/
    );
    if (fmtMatch) {
      const baseUtc = Date.UTC(
        Number(fmtMatch[3]),
        Number(fmtMatch[2]) - 1,
        Number(fmtMatch[1]),
        Number(fmtMatch[4]),
        Number(fmtMatch[5]),
        0,
        0
      );
      const subMinuteMs = ((exactEpochMs % 60_000) + 60_000) % 60_000;
      return baseUtc + subMinuteMs;
    }
    return exactEpochMs;
  }

  return parseMessageTimestampMs(trimmed, msgId);
}

function isClosingSystemMessageForSort(msg?: {
  id?: string;
  sender?: string;
  text?: string;
}): boolean {
  if (!msg) return false;
  const id = (msg.id || '').toLowerCase();
  const txt = (msg.text || '').toLowerCase();
  if (
    id.startsWith('sys-autoclose-') ||
    id.startsWith('sys-close-') ||
    id.startsWith('sys-inactivity-close-')
  ) {
    return true;
  }
  if (msg.sender === 'system') {
    if (
      txt.includes('atendimento fechado') ||
      txt.includes('conversa fechada') ||
      txt.includes('atendimento finalizado') ||
      txt.includes('conversa finalizada') ||
      txt.includes('encerrada automaticamente') ||
      txt.includes('encerrado automaticamente')
    ) {
      return true;
    }
  }
  return false;
}

export interface ConversationCardMessageLike {
  id?: string;
  sender?: string;
  text?: string;
  fileName?: string;
  timestamp?: string;
  timestampMs?: number;
}

export interface ConversationCardSummary<
  TMsg extends ConversationCardMessageLike = ConversationCardMessageLike
> {
  newestMessage?: TMsg;
  displayTime: string;
  displayText: string;
  sortKey: number;
}

/**
 * Single source of truth for BOTH the timestamp/preview displayed on a conversation card
 * AND the descending newest-to-oldest sort order across every inbox tab.
 */
export function getConversationCardSummary<
  TMsg extends ConversationCardMessageLike = ConversationCardMessageLike
>(
  conv: {
    lastMessage?: string;
    lastMessageTime?: string;
    startedAt?: string;
    messages?: TMsg[];
  },
  contactCreatedAt?: string
): ConversationCardSummary<TMsg> {
  const allMessages = Array.isArray(conv.messages) ? conv.messages : [];
  const nonClosingMessages = allMessages.filter(
    (m) => m && !isClosingSystemMessageForSort(m)
  );
  const candidates =
    nonClosingMessages.length > 0 ? nonClosingMessages : allMessages;

  let bestMsg: TMsg | undefined;
  let bestDisplayTime = '';
  let bestSortKey = -1;
  let bestIdx = -1;

  for (let i = 0; i < candidates.length; i++) {
    const m = candidates[i];
    if (!m) continue;
    const displayTime = ensureMessageTimestampWithDate(
      m.timestamp,
      m.id,
      contactCreatedAt,
      m.timestampMs
    );
    const sortKey = parseDisplayTimestampSortKey(
      displayTime,
      m.timestampMs,
      m.id
    );
    if (sortKey > bestSortKey || (sortKey === bestSortKey && i > bestIdx)) {
      bestMsg = m;
      bestDisplayTime = displayTime;
      bestSortKey = sortKey;
      bestIdx = i;
    }
  }

  if (bestMsg) {
    return {
      newestMessage: bestMsg,
      displayTime: bestDisplayTime,
      displayText: bestMsg.text || bestMsg.fileName || conv.lastMessage || '',
      sortKey: Math.max(0, bestSortKey),
    };
  }

  const fallbackRaw = conv.lastMessageTime || conv.startedAt || '';
  const displayTime = fallbackRaw
    ? ensureMessageTimestampWithDate(fallbackRaw, undefined, contactCreatedAt)
    : contactCreatedAt
    ? ensureMessageTimestampWithDate(contactCreatedAt)
    : '';
  const sortKey = displayTime ? parseDisplayTimestampSortKey(displayTime) : 0;

  return {
    newestMessage: undefined,
    displayTime,
    displayText: conv.lastMessage || '',
    sortKey: Math.max(0, sortKey),
  };
}

export function getConversationSortTimestampMs(
  conv: {
    lastMessage?: string;
    lastMessageTime?: string;
    startedAt?: string;
    messages?: ConversationCardMessageLike[];
  },
  contactCreatedAt?: string
): number {
  return getConversationCardSummary(conv, contactCreatedAt).sortKey;
}

export function getConversationLatestTimestampMs(
  conv: {
    lastMessageTime?: string;
    messages?: Array<{
      id?: string;
      sender?: string;
      text?: string;
      timestamp?: string;
      timestampMs?: number;
    }>;
  },
  contactCreatedAt?: string
): number {
  let latest = 0;
  const allMessages = Array.isArray(conv.messages) ? conv.messages : [];
  const nonClosing = allMessages.filter(
    (m) => m && !isClosingSystemMessageForSort(m)
  );
  const candidates = nonClosing.length > 0 ? nonClosing : allMessages;

  for (const m of candidates) {
    if (!m) continue;
    const ts =
      typeof m.timestampMs === 'number' && m.timestampMs > 946_684_800_000
        ? m.timestampMs
        : parseMessageTimestampMs(m.timestamp, m.id, contactCreatedAt);
    if (ts > latest) latest = ts;
  }

  // Only consult conv.lastMessageTime when there are no messages OR it has an explicit date,
  // preventing undated strings like "08:56" from defaulting to today and poisoning sort/SLA.
  if (
    conv.lastMessageTime &&
    (candidates.length === 0 || /\d{2}\/\d{2}(\/\d{2,4})?/.test(conv.lastMessageTime))
  ) {
    const ts = parseMessageTimestampMs(
      conv.lastMessageTime,
      undefined,
      contactCreatedAt
    );
    if (ts > latest) latest = ts;
  }

  return latest;
}

export function formatDateTimeNow(): string {
  const now = new Date();
  const d = now.toLocaleDateString('pt-BR');
  const t = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return `${d} ${t}`;
}

export function getLocalIsoDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTimeWithOffset(offsetMinutes = 5): string {
  const dt = new Date(Date.now() + offsetMinutes * 60_000);
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function parseDueDateTimeMs(dueDate: string, dueTime: string): number {
  const [y, m, d] = dueDate.split('-').map(Number);
  const [hh, mm] = (dueTime || '09:00').split(':').map(Number);
  if (!y || !m || !d) return Date.now();
  return new Date(y, m - 1, d, hh || 0, mm || 0, 0, 0).getTime();
}

export function computeFollowUpGroup(
  dueDate: string,
  dueTime: string,
  now: Date = new Date()
): 'atrasados' | 'hoje' | 'proximos' {
  const todayIso = getLocalIsoDate(now);
  if (dueDate < todayIso) return 'atrasados';
  if (dueDate > todayIso) return 'proximos';
  const dueMs = parseDueDateTimeMs(dueDate, dueTime);
  if (dueMs < now.getTime() - 60_000) return 'atrasados';
  return 'hoje';
}

let sharedAudioCtx: AudioContext | null = null;
let audioUnlockRegistered = false;
let originalFaviconHref: string | null = null;

function getOrCreateAudioContext(): AudioContext | null {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

let chimeWavDataUri: string | null = null;
let htmlAudioPlayer: HTMLAudioElement | null = null;

function buildChimeWavDataUri(): string {
  if (chimeWavDataUri) return chimeWavDataUri;
  try {
    const sampleRate = 16000;
    const durationSec = 0.42;
    const numSamples = Math.floor(sampleRate * durationSec);
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);
    const writeStr = (offset: number, s: string) => {
      for (let i = 0; i < s.length; i += 1) {
        view.setUint8(offset + i, s.charCodeAt(i));
      }
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples * 2, true);

    for (let i = 0; i < numSamples; i += 1) {
      const t = i / sampleRate;
      let sample = 0;
      // Two pleasant bell notes: G5 (784Hz) then C6 (1046.5Hz)
      if (t < 0.18) {
        const env = Math.min(1, t / 0.015) * Math.exp(-t * 14);
        sample += Math.sin(2 * Math.PI * 784 * t) * env * 0.45;
      }
      if (t >= 0.14 && t < 0.42) {
        const dt = t - 0.14;
        const env = Math.min(1, dt / 0.015) * Math.exp(-dt * 12);
        sample += Math.sin(2 * Math.PI * 1046.5 * dt) * env * 0.55;
      }
      const clamped = Math.max(-1, Math.min(1, sample));
      view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
    }

    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    chimeWavDataUri = `data:audio/wav;base64,${btoa(binary)}`;
    return chimeWavDataUri;
  } catch {
    return '';
  }
}

function getOrCreateHtmlAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!htmlAudioPlayer) {
    const uri = buildChimeWavDataUri();
    if (!uri) return null;
    htmlAudioPlayer = new Audio(uri);
    htmlAudioPlayer.preload = 'auto';
  }
  return htmlAudioPlayer;
}

export function unlockNotificationAudio(): void {
  const ctx = getOrCreateAudioContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
  const el = getOrCreateHtmlAudio();
  if (el) {
    try {
      el.load();
    } catch {
      // Ignore
    }
  }
}

export function registerAudioUnlockListeners(): () => void {
  if (audioUnlockRegistered || typeof window === 'undefined') {
    return () => {};
  }
  audioUnlockRegistered = true;
  const onInteract = () => {
    unlockNotificationAudio();
  };
  window.addEventListener('pointerdown', onInteract, { passive: true });
  window.addEventListener('keydown', onInteract, { passive: true });
  return () => {
    window.removeEventListener('pointerdown', onInteract);
    window.removeEventListener('keydown', onInteract);
    audioUnlockRegistered = false;
  };
}

export function playNotificationChime(
  emphasis: 'normal' | 'urgent' = 'normal'
): void {
  let playedViaWebAudio = false;
  try {
    const ctx = getOrCreateAudioContext();
    if (ctx) {
      const playBurst = (startOffsetSec: number, gainPeak: number) => {
        const t0 = ctx.currentTime + startOffsetSec;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(784, t0); // G5
        osc.frequency.exponentialRampToValueAtTime(1046.5, t0 + 0.12); // C6
        gain.gain.setValueAtTime(0.001, t0);
        gain.gain.linearRampToValueAtTime(gainPeak, t0 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.3);
      };

      const triggerSound = () => {
        if (emphasis === 'urgent') {
          playBurst(0, 0.16);
          playBurst(0.22, 0.18);
        } else {
          playBurst(0, 0.1);
        }
      };

      if (ctx.state === 'running') {
        triggerSound();
        playedViaWebAudio = true;
      } else if (ctx.state === 'suspended') {
        void ctx
          .resume()
          .then(() => {
            if (ctx.state === 'running') {
              triggerSound();
            } else {
              const el = getOrCreateHtmlAudio();
              if (el) {
                el.currentTime = 0;
                el.volume = emphasis === 'urgent' ? 0.9 : 0.65;
                void el.play().catch(() => {});
              }
            }
          })
          .catch(() => {
            const el = getOrCreateHtmlAudio();
            if (el) {
              el.currentTime = 0;
              el.volume = emphasis === 'urgent' ? 0.9 : 0.65;
              void el.play().catch(() => {});
            }
          });
        playedViaWebAudio = true;
      }
    }
  } catch {
    // Fallback to HTML audio below
  }

  if (!playedViaWebAudio) {
    try {
      const el = getOrCreateHtmlAudio();
      if (el) {
        el.currentTime = 0;
        el.volume = emphasis === 'urgent' ? 0.9 : 0.65;
        void el.play().catch(() => {});
      }
    } catch {
      // Ignore autoplay restriction silently
    }
  }

  if (emphasis === 'urgent' && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([180, 80, 180]);
    } catch {
      // Ignore vibrate failures
    }
  }
}

export interface LocalNotificationPrefs {
  notifySound: boolean;
  notifyBrowser: boolean;
  notifyTransfer: boolean;
  notifyDailyEmail: boolean;
  savedAt: number;
}

const LOCAL_NOTIF_PREFS_PREFIX = 'laema_notif_prefs_v1_';

export function readLocalNotificationPrefs(
  companyId: string
): LocalNotificationPrefs | null {
  if (typeof window === 'undefined' || !companyId) return null;
  try {
    const raw = window.localStorage.getItem(`${LOCAL_NOTIF_PREFS_PREFIX}${companyId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalNotificationPrefs>;
    if (typeof parsed.notifyBrowser !== 'boolean') return null;
    return {
      notifySound: parsed.notifySound !== false,
      notifyBrowser: parsed.notifyBrowser !== false,
      notifyTransfer: parsed.notifyTransfer !== false,
      notifyDailyEmail: Boolean(parsed.notifyDailyEmail),
      savedAt: Number(parsed.savedAt) || Date.now(),
    };
  } catch {
    return null;
  }
}

export function writeLocalNotificationPrefs(
  companyId: string,
  prefs: Omit<LocalNotificationPrefs, 'savedAt'>
): void {
  if (typeof window === 'undefined' || !companyId) return;
  try {
    const payload: LocalNotificationPrefs = {
      ...prefs,
      savedAt: Date.now(),
    };
    window.localStorage.setItem(
      `${LOCAL_NOTIF_PREFS_PREFIX}${companyId}`,
      JSON.stringify(payload)
    );
  } catch {
    // Ignore storage quota errors
  }
}

export async function isServiceWorkerNotificationReady(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return false;
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    return Boolean(reg && reg.active);
  } catch {
    return false;
  }
}

export function isAppMinimizedOrBackground(): boolean {
  if (typeof document === 'undefined') return false;
  return document.visibilityState !== 'visible' || !document.hasFocus();
}

export function getBrowserNotificationPermission():
  | NotificationPermission
  | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return window.Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  unlockNotificationAudio();
  if (window.Notification.permission === 'granted') {
    return 'granted';
  }
  try {
    const result = await window.Notification.requestPermission();
    return result;
  } catch {
    return window.Notification.permission;
  }
}

export interface BrowserAlertOptions {
  tag?: string;
  icon?: string;
  forceWhenVisible?: boolean;
  targetSection?: string;
  targetId?: string;
  onClick?: () => void;
}

/**
 * Unthrottled interval backed by an inline Web Worker so Chrome/Edge do NOT
 * freeze 5-second message polling when the browser window is minimized.
 */
export function createBackgroundSafeInterval(
  callback: () => void,
  intervalMs: number
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  try {
    if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined') {
      const workerCode = `
        let timer = null;
        self.onmessage = function(e) {
          if (e.data && e.data.type === 'start') {
            if (timer) clearInterval(timer);
            timer = setInterval(function() { self.postMessage('tick'); }, e.data.ms);
          } else if (e.data && e.data.type === 'stop') {
            if (timer) { clearInterval(timer); timer = null; }
          }
        };
      `;
      const blob = new Blob([workerCode], { type: 'application/javascript' });
      const blobUrl = URL.createObjectURL(blob);
      const worker = new Worker(blobUrl);
      worker.onmessage = () => {
        callback();
      };
      worker.postMessage({ type: 'start', ms: intervalMs });
      return () => {
        try {
          worker.postMessage({ type: 'stop' });
          worker.terminate();
          URL.revokeObjectURL(blobUrl);
        } catch {
          // Ignore cleanup errors
        }
      };
    }
  } catch {
    // Fallback to standard interval when CSP blocks blob workers
  }
  const id = window.setInterval(callback, intervalMs);
  return () => window.clearInterval(id);
}

function resolveNotificationPngIcon(icon?: string): string {
  // Always prefer a fast, same-origin local PNG so Windows/Chrome ServiceWorker
  // showNotification() never stalls or silently fails on SVG, large base64 data URIs,
  // or slow/blocked remote company logos.
  if (!icon) return '/pwa-192x192.png';
  const trimmed = icon.trim();
  const lower = trimmed.toLowerCase();
  if (
    !trimmed ||
    lower.startsWith('data:') ||
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.endsWith('.svg') ||
    lower.includes('image/svg+xml') ||
    lower.includes('/api/brand/favicon')
  ) {
    return '/pwa-192x192.png';
  }
  return trimmed;
}

export function triggerBrowserAlert(
  title: string,
  body: string,
  options?: BrowserAlertOptions
): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  if (window.Notification.permission !== 'granted') {
    return false;
  }
  const inBackground = isAppMinimizedOrBackground();
  if (!inBackground && !options?.forceWhenVisible) {
    return false;
  }

  const safeIcon = resolveNotificationPngIcon(options?.icon);
  // Always append a unique timestamp suffix so Windows Action Center never
  // silently collapses/suppresses a new message banner behind an older tag.
  const uniqueTag = `${options?.tag || 'laema-crm'}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
  const isTouchDevice =
    typeof navigator !== 'undefined' && (navigator.maxTouchPoints || 0) > 0;

  const notifOptions: NotificationOptions & {
    renotify?: boolean;
    vibrate?: number[];
  } = {
    body: body.slice(0, 180),
    icon: safeIcon,
    badge: '/pwa-192x192.png',
    tag: uniqueTag,
    silent: false,
    renotify: true,
    requireInteraction: inBackground || Boolean(options?.forceWhenVisible),
    ...(isTouchDevice ? { vibrate: [200, 100, 200] } : {}),
    data: {
      targetSection: options?.targetSection || 'caixa',
      targetId: options?.targetId || null,
    },
  };

  const showViaWindow = () => {
    try {
      const notif = new window.Notification(title, notifOptions);
      notif.onclick = () => {
        try {
          window.focus();
        } catch {
          // Ignore focus errors in restricted frames
        }
        options?.onClick?.();
        notif.close();
      };
      if (!inBackground) {
        window.setTimeout(() => {
          try {
            notif.close();
          } catch {
            // Ignore
          }
        }, 9_000);
      }
      return true;
    } catch {
      return false;
    }
  };

  // Prefer active Service Worker registration.showNotification() because Windows/Chrome/Android
  // deliver SW notifications reliably even when the browser window is completely minimized.
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    void navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (reg && reg.active) {
          return reg.showNotification(title, notifOptions);
        }
        showViaWindow();
        return undefined;
      })
      .catch(() => {
        showViaWindow();
      });
    return true;
  }

  return showViaWindow();
}

export function setOsAppBadge(count: number): void {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as Navigator & {
    setAppBadge?: (contents?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  try {
    if (count > 0 && typeof nav.setAppBadge === 'function') {
      void nav.setAppBadge(count).catch(() => {});
    } else if (count <= 0 && typeof nav.clearAppBadge === 'function') {
      void nav.clearAppBadge().catch(() => {});
    }
  } catch {
    // Ignore unsupported platforms
  }
}

export function setTabFaviconBadge(count: number, highlight = true): void {
  if (typeof document === 'undefined') return;
  const link = document.querySelector<HTMLLinkElement>("link[rel='icon']");
  if (!link) return;
  if (originalFaviconHref === null) {
    originalFaviconHref = link.getAttribute('href') || '/api/brand/favicon';
  }
  if (count <= 0) {
    if (link.href !== originalFaviconHref && link.getAttribute('href') !== originalFaviconHref) {
      link.setAttribute('href', originalFaviconHref);
    }
    return;
  }

  try {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Base rounded purple tile
    ctx.fillStyle = highlight ? '#DC2626' : '#6D28D9';
    ctx.beginPath();
    ctx.roundRect(4, 4, 56, 56, 16);
    ctx.fill();

    // Inner bell/badge count
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 34px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = count > 9 ? '9+' : String(count);
    ctx.fillText(label, 32, 34);

    link.setAttribute('href', canvas.toDataURL('image/png'));
  } catch {
    // Ignore canvas errors
  }
}

export function interpolateTemplate(
  template: string,
  vars: Record<string, string>
): string {
  let out = template;
  Object.entries(vars).forEach(([key, val]) => {
    out = out.replaceAll(`{${key}}`, val);
  });
  return out;
}

export function downloadFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function evaluateBusinessHours(
  config: BusinessHoursConfig,
  refDate: Date = new Date()
): {
  isOpen: boolean;
  reason: string;
  nextOpeningLabel: string;
} {
  const isoDate = `${refDate.getFullYear()}-${String(refDate.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(refDate.getDate()).padStart(2, '0')}`;
  const currentDayIdx = refDate.getDay();
  const currentMins = refDate.getHours() * 60 + refDate.getMinutes();

  const findNextOpening = (startOffsetDays: number): string => {
    for (let offset = startOffsetDays; offset <= 7; offset++) {
      const candidateDayIdx = (currentDayIdx + offset) % 7;
      const schedule = config.days.find((d) => d.dayIndex === candidateDayIdx);
      if (schedule && schedule.enabled) {
        if (offset === 0) return `hoje às ${schedule.openTime}`;
        if (offset === 1) return `amanhã (${schedule.label}) às ${schedule.openTime}`;
        return `${schedule.label} às ${schedule.openTime}`;
      }
    }
    return 'próximo dia útil às 08:00';
  };

  const holiday = config.holidays.find((h) => h.date === isoDate);
  if (holiday) {
    return {
      isOpen: false,
      reason: `Feriado cadastrado (${holiday.name})`,
      nextOpeningLabel: findNextOpening(1),
    };
  }

  const todaySchedule = config.days.find((d) => d.dayIndex === currentDayIdx);
  if (!todaySchedule || !todaySchedule.enabled) {
    return {
      isOpen: false,
      reason: `${todaySchedule?.label || 'Hoje'} está marcado como fechado`,
      nextOpeningLabel: findNextOpening(1),
    };
  }

  const openMins = toMinutes(todaySchedule.openTime);
  const closeMins = toMinutes(todaySchedule.closeTime);

  if (currentMins < openMins) {
    return {
      isOpen: false,
      reason: `Expediente inicia às ${todaySchedule.openTime}`,
      nextOpeningLabel: `hoje às ${todaySchedule.openTime}`,
    };
  }

  if (currentMins >= closeMins) {
    return {
      isOpen: false,
      reason: `Expediente encerrado às ${todaySchedule.closeTime}`,
      nextOpeningLabel: findNextOpening(1),
    };
  }

  if (todaySchedule.hasBreak) {
    const breakStartMins = toMinutes(todaySchedule.breakStart);
    const breakEndMins = toMinutes(todaySchedule.breakEnd);
    if (currentMins >= breakStartMins && currentMins < breakEndMins) {
      return {
        isOpen: false,
        reason: `Intervalo de almoço (${todaySchedule.breakStart} – ${todaySchedule.breakEnd})`,
        nextOpeningLabel: `hoje às ${todaySchedule.breakEnd}`,
      };
    }
  }

  return {
    isOpen: true,
    reason: `Aberto hoje até ${todaySchedule.closeTime}`,
    nextOpeningLabel: `hoje até ${todaySchedule.closeTime}`,
  };
}

export function sortUsersAlphabetically<T extends { name?: string; email?: string }>(
  users: T[]
): T[] {
  return [...users].sort((a, b) => {
    const nameA = (a?.name || a?.email || '').trim();
    const nameB = (b?.name || b?.email || '').trim();
    const cmp = nameA.localeCompare(nameB, 'pt-BR', { sensitivity: 'base' });
    if (cmp !== 0) return cmp;
    return (a?.email || '').localeCompare(b?.email || '', 'pt-BR', {
      sensitivity: 'base',
    });
  });
}

export function buildClosingClientMessage(
  template: string | undefined,
  params: {
    contactName?: string;
    companyName?: string;
    reasonLabel?: string;
  }
): string {
  const defaultTpl =
    'Seu atendimento foi finalizado. Caso precise de alguma coisa, pode nos chamar novamente aqui a qualquer momento! Obrigado pelo contato.';
  const rawTpl = (template || '').trim() || defaultTpl;

  const rawFirstName = (params.contactName || '').trim().split(/\s+/)[0] || '';
  const hasReadableName =
    Boolean(rawFirstName) &&
    !rawFirstName.startsWith('+') &&
    !/^\d+$/.test(rawFirstName.replace(/\D/g, ''));

  const nomeValue = hasReadableName ? rawFirstName : 'cliente';
  const empresaValue = (params.companyName || '').trim() || 'nossa equipe';
  const motivoValue = (params.reasonLabel || '').trim() || 'Atendimento concluído';

  return rawTpl
    .replace(/\{\{\s*nome\s*\}\}/gi, nomeValue)
    .replace(/\{\{\s*empresa\s*\}\}/gi, empresaValue)
    .replace(/\{\{\s*motivo\s*\}\}/gi, motivoValue);
}

export function isConversationVisibleToUser(
  conv: {
    sectorId?: string;
    status?: string;
    claimedByAssignee?: boolean;
    assigneeId?: string;
    transfersCount?: number;
    aiTriageStatus?: string;
    connectionId?: string;
  },
  user: { id: string; role: string },
  activeSectorId: string,
  sectors: Array<{ id: string }>,
  whatsappConnections?: Array<{
    id: string;
    assignedUserId?: string;
    restrictVisibilityToAssignee?: boolean;
  }>
): boolean {
  // Multi-line vendor portfolio isolation:
  // Master and Administrativo always see all lines/conversations across the company.
  // For regular attendants (vendedores), if a conversation belongs to a WhatsApp number
  // assigned exclusively to a specific vendor, only that vendor (or whoever it was
  // explicitly transferred to) sees it.
  if (
    user.role !== 'master' &&
    user.role !== 'administrativo' &&
    Array.isArray(whatsappConnections) &&
    whatsappConnections.length > 0
  ) {
    const convLineId = conv.connectionId || 'default';
    const matchingLine = whatsappConnections.find((l) => l.id === convLineId);
    if (
      matchingLine &&
      matchingLine.assignedUserId &&
      matchingLine.restrictVisibilityToAssignee !== false
    ) {
      const isLineOwner = matchingLine.assignedUserId === user.id;
      const isExplicitAssignee = Boolean(conv.assigneeId && conv.assigneeId === user.id);
      if (!isLineOwner && !isExplicitAssignee) {
        return false;
      }
    }
  }

  // Master user can still filter by a specific sector module when not in 'todos' mode.
  if (user.role === 'master' && activeSectorId && activeSectorId !== 'todos') {
    const defaultSectorId = sectors[0]?.id;
    return (
      conv.sectorId === activeSectorId ||
      (!conv.sectorId && activeSectorId === defaultSectorId)
    );
  }

  return true;
}

export function isClosingLifecycleMessage(m: {
  id?: string;
  sender?: string;
  text?: string;
}): boolean {
  const mid = m.id || '';
  const mtxt = m.text || '';
  if (
    mid.startsWith('sys-autoclose-') ||
    mid.startsWith('msg-autoclose-') ||
    mid.startsWith('msg-close-') ||
    mid.startsWith('sys-close-')
  ) {
    return true;
  }
  const normTxt = mtxt
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  if (
    m.sender === 'system' &&
    (mtxt.startsWith('Atendimento finalizado') ||
      mtxt.startsWith('Atendimento fechado'))
  ) {
    return true;
  }
  if (
    m.sender === 'agent' &&
    (normTxt.startsWith('seu atendimento foi finalizado') ||
      normTxt.startsWith('atendimento foi finalizado') ||
      normTxt.startsWith('atendimento finalizado') ||
      normTxt.includes('seu atendimento foi finalizado. caso precise'))
  ) {
    return true;
  }
  return false;
}

export function isReopenLifecycleMessage(m: {
  id?: string;
  sender?: string;
  text?: string;
}): boolean {
  const mid = m.id || '';
  const mtxt = m.text || '';
  if (mid.startsWith('sys-reopen-')) {
    return true;
  }
  if (m.sender === 'system' && mtxt.startsWith('Conversa reaberta')) {
    return true;
  }
  return false;
}

export function isClaimLifecycleMessage(m: {
  id?: string;
  sender?: string;
  text?: string;
}): boolean {
  const mid = m.id || '';
  const mtxt = m.text || '';
  if (mid.startsWith('sys-claim-') || mid.startsWith('msg-claim-')) {
    return true;
  }
  if (m.sender === 'system' && mtxt.startsWith('Atendimento assumido por ')) {
    return true;
  }
  return false;
}

export function isConversationLatestLifecycleClosed(
  messages: Array<{ id?: string; sender?: string; senderName?: string; text?: string }>
): boolean {
  for (let idx = messages.length - 1; idx >= 0; idx -= 1) {
    const m = messages[idx];
    if (!m) continue;
    if (isClosingLifecycleMessage(m)) {
      return true;
    }
    if (isReopenLifecycleMessage(m) || isClaimLifecycleMessage(m)) {
      return false;
    }
    if (m.sender === 'client') {
      return false;
    }
    if (m.sender === 'agent' && isHumanAttendantMessage(m)) {
      return false;
    }
  }
  return false;
}

export function sliceMessagesSinceLastClosure<
  T extends { id?: string; sender?: string; text?: string }
>(messages: T[]): T[] {
  let boundaryIdx = -1;
  for (let idx = messages.length - 1; idx >= 0; idx -= 1) {
    const m = messages[idx];
    if (isClosingLifecycleMessage(m) || isReopenLifecycleMessage(m)) {
      boundaryIdx = idx;
      break;
    }
  }
  return boundaryIdx >= 0 ? messages.slice(boundaryIdx + 1) : messages;
}

export interface ConversationReopenDetails {
  isReopened: boolean;
  lastClosedAt: string;
  lastClosedDate: string;
  lastClosedBy?: string;
  reopenedAt: string;
  reopenedDate: string;
  reopenedBy?: string;
}

function getChronologicalMessagesForLifecycle<
  T extends {
    id?: string;
    sender?: string;
    senderName?: string;
    text?: string;
    timestamp?: string;
    timestampMs?: number;
  }
>(messages: T[] | undefined, contactCreatedAt?: string): T[] {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  return messages
    .map((m, idx) => ({
      m,
      idx,
      ts:
        typeof m.timestampMs === 'number' && m.timestampMs > 946_684_800_000
          ? m.timestampMs
          : parseMessageTimestampMs(m.timestamp, m.id, contactCreatedAt),
    }))
    .sort((a, b) => (a.ts !== b.ts ? a.ts - b.ts : a.idx - b.idx))
    .map((entry) => entry.m);
}

export function getLastClosingLifecycleTimestamp(
  messages:
    | Array<{
        id?: string;
        sender?: string;
        text?: string;
        timestamp?: string;
        timestampMs?: number;
      }>
    | undefined,
  contactCreatedAt?: string
): string | undefined {
  const ordered = getChronologicalMessagesForLifecycle(messages, contactCreatedAt);
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    const m = ordered[i];
    if (isClosingLifecycleMessage(m)) {
      return ensureMessageTimestampWithDate(m.timestamp, m.id, contactCreatedAt);
    }
  }
  return undefined;
}

export function buildReopenFieldsForConversation(
  conv: {
    closedAt?: string;
    closedBy?: string;
    lastClosedAt?: string;
    lastClosedBy?: string;
    messages?: Array<{
      id?: string;
      sender?: string;
      text?: string;
      timestamp?: string;
      timestampMs?: number;
    }>;
  },
  reopenedAt: string,
  reopenedBy?: string,
  contactCreatedAt?: string
) {
  const prevClosedAt = conv.closedAt
    ? ensureMessageTimestampWithDate(conv.closedAt, undefined, contactCreatedAt)
    : getLastClosingLifecycleTimestamp(conv.messages, contactCreatedAt) ||
      (conv.lastClosedAt
        ? ensureMessageTimestampWithDate(conv.lastClosedAt, undefined, contactCreatedAt)
        : undefined);
  const prevClosedBy = conv.closedBy || conv.lastClosedBy;
  return {
    lastClosedAt: prevClosedAt,
    lastClosedBy: prevClosedBy,
    reopenedAt,
    reopenedBy,
    closingReason: undefined,
    closingNote: undefined,
    closedAt: undefined,
    closedBy: undefined,
  };
}

export function getConversationReopenDetails(
  conv: {
    status?: string;
    closedAt?: string;
    closedBy?: string;
    lastClosedAt?: string;
    lastClosedBy?: string;
    reopenedAt?: string;
    reopenedBy?: string;
    messages?: Array<{
      id?: string;
      sender?: string;
      senderName?: string;
      text?: string;
      timestamp?: string;
      timestampMs?: number;
    }>;
  },
  contactCreatedAt?: string
): ConversationReopenDetails | null {
  if (!conv || conv.status === 'finalizada') return null;

  const ordered = getChronologicalMessagesForLifecycle(conv.messages, contactCreatedAt);
  let lastCloseIdx = -1;
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    if (isClosingLifecycleMessage(ordered[i])) {
      lastCloseIdx = i;
      break;
    }
  }

  let postCloseReopenMsg: (typeof ordered)[number] | undefined;
  let postCloseActivityMsg: (typeof ordered)[number] | undefined;
  if (lastCloseIdx >= 0) {
    for (let i = lastCloseIdx + 1; i < ordered.length; i += 1) {
      const m = ordered[i];
      if (!postCloseReopenMsg && isReopenLifecycleMessage(m)) {
        postCloseReopenMsg = m;
      }
      if (
        !postCloseActivityMsg &&
        (isReopenLifecycleMessage(m) ||
          isClaimLifecycleMessage(m) ||
          m.sender === 'client' ||
          (m.sender === 'agent' && isHumanAttendantMessage(m)))
      ) {
        postCloseActivityMsg = m;
      }
      if (postCloseReopenMsg && postCloseActivityMsg) break;
    }
  }

  const rawLastClosed =
    conv.lastClosedAt ||
    conv.closedAt ||
    (lastCloseIdx >= 0 && (postCloseReopenMsg || postCloseActivityMsg)
      ? ensureMessageTimestampWithDate(
          ordered[lastCloseIdx].timestamp,
          ordered[lastCloseIdx].id,
          contactCreatedAt
        )
      : '');

  const lastClosedAt = rawLastClosed
    ? ensureMessageTimestampWithDate(rawLastClosed, undefined, contactCreatedAt)
    : '';

  if (!lastClosedAt) return null;

  const derivedReopenMsg = postCloseReopenMsg || postCloseActivityMsg;
  const rawReopened =
    conv.reopenedAt ||
    (derivedReopenMsg
      ? ensureMessageTimestampWithDate(
          derivedReopenMsg.timestamp,
          derivedReopenMsg.id,
          contactCreatedAt
        )
      : '');

  const reopenedAt = rawReopened
    ? ensureMessageTimestampWithDate(rawReopened, undefined, contactCreatedAt)
    : '';

  if (!reopenedAt) return null;

  const lastClosedDate =
    lastClosedAt.match(/\d{2}\/\d{2}\/\d{4}/)?.[0] || lastClosedAt;
  const reopenedDate =
    reopenedAt.match(/\d{2}\/\d{2}\/\d{4}/)?.[0] || reopenedAt;

  return {
    isReopened: true,
    lastClosedAt,
    lastClosedDate,
    lastClosedBy: conv.lastClosedBy || conv.closedBy,
    reopenedAt,
    reopenedDate,
    reopenedBy: conv.reopenedBy,
  };
}

const AUTOMATED_MESSAGE_ID_PREFIXES = [
  'wa-ai-',
  'wa-auto-',
  'meta-ai-',
  'meta-auto-',
  'meta-bot-',
  'fu-auto-',
  'msg-autoclose-',
  'msg-close-',
];

export function isHumanAttendantMessage(
  msg: {
    id?: string;
    sender?: string;
    senderName?: string;
    text?: string;
  },
  aiAgentName?: string
): boolean {
  if (msg.sender !== 'agent') return false;
  const id = (msg.id || '').toLowerCase();
  if (AUTOMATED_MESSAGE_ID_PREFIXES.some((prefix) => id.startsWith(prefix))) {
    return false;
  }
  const normalizedSender = (msg.senderName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  if (normalizedSender) {
    if (
      normalizedSender.startsWith('atendimento automatico') ||
      normalizedSender.startsWith('follow-up automatico') ||
      normalizedSender.startsWith('autoagendamento') ||
      normalizedSender === 'agendamento online' ||
      normalizedSender === 'assistente virtual ia' ||
      normalizedSender === 'assistente virtual' ||
      normalizedSender === 'bot' ||
      normalizedSender === 'sistema'
    ) {
      return false;
    }
    const normalizedAiName = (aiAgentName || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();
    if (normalizedAiName && normalizedSender === normalizedAiName) {
      return false;
    }
  }
  // Also recognize WhatsApp-echoed automated bot/closing messages (which arrive as wa-in-... without senderName)
  const normText = (msg.text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\*/g, '')
    .trim()
    .toLowerCase();
  if (normText) {
    if (
      normText.startsWith('seu atendimento foi finalizado') ||
      normText.includes('seu atendimento foi finalizado. caso precise') ||
      normText.includes('para agilizar seu atendimento, responda com o numero') ||
      normText.includes('no momento estamos fora do nosso horario') ||
      normText.includes('no momento estamos fora do hosso horario') ||
      normText.includes('obrigado por entrar em contato') && normText.includes('fora do')
    ) {
      return false;
    }
  }
  return true;
}

export function getDateKeyInTimezone(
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
    // Fallback to browser local timezone if provided timezone string is invalid
  }
  const dt = new Date(ms);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function extractExplicitDayKeyFromTimestamp(
  rawTimestamp?: string,
  msgId?: string,
  timestampMs?: number,
  timezone = 'America/Sao_Paulo',
  nowMs: number = Date.now()
): string | null {
  if (typeof timestampMs === 'number' && Number.isFinite(timestampMs) && timestampMs > 946_684_800_000) {
    return getDateKeyInTimezone(timestampMs, timezone);
  }

  const trimmed = (rawTimestamp || '').trim();
  if (trimmed) {
    // Explicit DD/MM/YYYY or DD/MM/YY already represents local calendar date in pt-BR
    const dmyMatch = trimmed.match(/(\d{2})\/(\d{2})\/(\d{2,4})/);
    if (dmyMatch) {
      const dd = dmyMatch[1];
      const mm = dmyMatch[2];
      const rawYear = dmyMatch[3];
      const yyyy = rawYear.length === 2 ? `20${rawYear}` : rawYear;
      return `${yyyy}-${mm}-${dd}`;
    }
    const lower = trimmed.toLowerCase();
    if (lower.startsWith('ontem')) {
      return getDateKeyInTimezone(nowMs - 24 * 60 * 60 * 1000, timezone);
    }
  }

  if (msgId) {
    const epochMatch = msgId.match(/(?:^|[^\d])(\d{13})(?:[^\d]|$)/);
    if (epochMatch) {
      const ms = Number(epochMatch[1]);
      if (ms > 1_600_000_000_000 && ms < 4_000_000_000_000) {
        return getDateKeyInTimezone(ms, timezone);
      }
    }
  }

  return null;
}

export function getConversationActivityDayKeyInTimezone(
  conv: {
    lastMessageTime?: string;
    startedAt?: string;
    reopenedAt?: string;
    messages?: Array<{
      id?: string;
      sender?: string;
      text?: string;
      timestamp?: string;
      timestampMs?: number;
    }>;
  },
  contactCreatedAt?: string,
  timezone = 'America/Sao_Paulo',
  nowMs: number = Date.now()
): string | null {
  let latestDayKey = '';

  const consider = (key: string | null) => {
    if (key && /^\d{4}-\d{2}-\d{2}$/.test(key) && key > latestDayKey) {
      latestDayKey = key;
    }
  };

  if (Array.isArray(conv.messages)) {
    for (const m of conv.messages) {
      if (!m) continue;
      if (isClosingLifecycleMessage(m)) continue;
      consider(
        extractExplicitDayKeyFromTimestamp(
          m.timestamp,
          m.id,
          m.timestampMs,
          timezone,
          nowMs
        )
      );
    }
  }

  consider(
    extractExplicitDayKeyFromTimestamp(
      conv.lastMessageTime,
      undefined,
      undefined,
      timezone,
      nowMs
    )
  );
  consider(
    extractExplicitDayKeyFromTimestamp(
      conv.reopenedAt,
      undefined,
      undefined,
      timezone,
      nowMs
    )
  );
  consider(
    extractExplicitDayKeyFromTimestamp(
      conv.startedAt,
      undefined,
      undefined,
      timezone,
      nowMs
    )
  );

  if (!latestDayKey && contactCreatedAt) {
    consider(
      extractExplicitDayKeyFromTimestamp(
        contactCreatedAt,
        undefined,
        undefined,
        timezone,
        nowMs
      )
    );
  }

  return latestDayKey || null;
}

export function evaluateConversationAutoClose(
  conv: {
    id: string;
    status: string;
    claimedByAssignee?: boolean;
    unanswered?: boolean;
    unreadCount?: number;
    lastMessageTime?: string;
    startedAt?: string;
    reopenedAt?: string;
    messages: Array<{
      id: string;
      sender: string;
      senderName?: string;
      text?: string;
      timestamp: string;
      timestampMs?: number;
    }>;
  },
  contact: {
    phone?: string;
    whatsappJid?: string;
    createdAt?: string;
  },
  chatbot: {
    noResponseAction?: string;
    noResponseMinutes?: number;
    aiAgent?: {
      agentName?: string;
    };
  },
  nowMs: number,
  options?: {
    policy?: 'padrao' | 'fim_do_dia';
    timezone?: string;
  }
): {
  shouldClose: boolean;
  waitMinsUsed: number;
  lastMsgId?: string;
  closeMode?: 'inactivity_short' | 'stale_3d' | 'end_of_day';
  staleDays?: number;
} {
  if (conv.status === 'finalizada') {
    return { shouldClose: false, waitMinsUsed: 0 };
  }

  // End-of-day policy (e.g. LS GUARATO FISCAL):
  // Keep every incoming/open conversation in TODAS for the entire current calendar day
  // (never short-close for inactivity). Once the current day finishes (next calendar day
  // in the company's timezone), move automatically and silently to FECHADAS.
  if (options?.policy === 'fim_do_dia') {
    const tz = options.timezone || 'America/Sao_Paulo';
    const todayKey = getDateKeyInTimezone(nowMs, tz);
    const activityDayKey = getConversationActivityDayKeyInTimezone(
      conv,
      contact?.createdAt,
      tz,
      nowMs
    );

    if (activityDayKey && activityDayKey < todayKey) {
      const latestFromMessages = getConversationLatestTimestampMs(
        { lastMessageTime: conv.lastMessageTime, messages: conv.messages },
        contact?.createdAt
      );
      const elapsedMs =
        latestFromMessages > 946_684_800_000
          ? Math.max(0, nowMs - latestFromMessages)
          : 24 * 60 * 60 * 1000;
      const newestMsg = conv.messages[conv.messages.length - 1];
      return {
        shouldClose: true,
        waitMinsUsed: Math.floor(elapsedMs / 60_000),
        lastMsgId: newestMsg?.id || conv.id,
        closeMode: 'end_of_day',
      };
    }

    return { shouldClose: false, waitMinsUsed: 0 };
  }

  // Evaluate only messages from the current attendance cycle (since last closure/reopen)
  const currentCycleMsgs = sliceMessagesSinceLastClosure(conv.messages);
  const nonSystemMsgs = currentCycleMsgs.filter((m) => m.sender !== 'system');
  const aiAgentName = chatbot.aiAgent?.agentName;

  const hasHumanAttendantReply = nonSystemMsgs.some((m) =>
    isHumanAttendantMessage(m, aiAgentName)
  );
  const lastNonSystem = nonSystemMsgs[nonSystemMsgs.length - 1];
  const lastMessageAnsweredByHuman = Boolean(
    lastNonSystem && isHumanAttendantMessage(lastNonSystem, aiAgentName)
  );

  // Rule A: Close conversations older than 3 days that were not opened or not answered
  const isUnopenedOrUnanswered =
    (conv.unreadCount || 0) > 0 ||
    !conv.claimedByAssignee ||
    Boolean(conv.unanswered) ||
    !hasHumanAttendantReply ||
    !lastMessageAnsweredByHuman;

  if (isUnopenedOrUnanswered) {
    const latestFromMessages = getConversationLatestTimestampMs(
      { lastMessageTime: conv.lastMessageTime, messages: conv.messages },
      contact.createdAt
    );
    const fallbackStartedMs = conv.startedAt
      ? parseMessageTimestampMs(conv.startedAt, undefined, contact.createdAt)
      : 0;
    const latestActivityMs = latestFromMessages || fallbackStartedMs;
    const threeDaysMs = 3 * 24 * 60 * 60 * 1000;

    if (
      latestActivityMs > 946_684_800_000 &&
      nowMs - latestActivityMs > threeDaysMs
    ) {
      const elapsedMs = nowMs - latestActivityMs;
      const newestMsg = conv.messages[conv.messages.length - 1];
      return {
        shouldClose: true,
        waitMinsUsed: Math.floor(elapsedMs / 60_000),
        lastMsgId: newestMsg?.id || conv.id,
        closeMode: 'stale_3d',
        staleDays: Math.max(3, Math.floor(elapsedMs / (24 * 60 * 60 * 1000))),
      };
    }
  }

  // Rule B: Short inactivity auto-close ONLY when a human attendant assumed and sent the last message
  const isClaimed = Boolean(conv.claimedByAssignee);
  if (!isClaimed) {
    return { shouldClose: false, waitMinsUsed: 0 };
  }

  // If waiting for attendant reply (client spoke last or transferred to queue), never short-close
  if (conv.unanswered) {
    return { shouldClose: false, waitMinsUsed: 0 };
  }

  const isGroup = Boolean(
    contact.phone?.includes('g.us') || contact.whatsappJid?.includes('@g.us')
  );
  if (isGroup) {
    return { shouldClose: false, waitMinsUsed: 0 };
  }

  if (!hasHumanAttendantReply) {
    return { shouldClose: false, waitMinsUsed: 0 };
  }

  if (!lastNonSystem || !lastMessageAnsweredByHuman) {
    return { shouldClose: false, waitMinsUsed: 0 };
  }

  const isBotAutoCloseEnabled = chatbot.noResponseAction === 'encerrar';
  const configuredWaitMins = Math.max(1, Number(chatbot.noResponseMinutes) || 10);
  const waitMinsUsed = isBotAutoCloseEnabled ? configuredWaitMins : 10;
  const thresholdMs = waitMinsUsed * 60_000;
  const maxAgeGuardMs = 24 * 60 * 60 * 1000;

  const lastMsgMs =
    typeof lastNonSystem.timestampMs === 'number' &&
    lastNonSystem.timestampMs > 946_684_800_000
      ? lastNonSystem.timestampMs
      : parseMessageTimestampMs(
          lastNonSystem.timestamp,
          lastNonSystem.id,
          contact.createdAt
        );
  const elapsedMs = nowMs - lastMsgMs;
  if (elapsedMs < thresholdMs || elapsedMs > maxAgeGuardMs) {
    return { shouldClose: false, waitMinsUsed };
  }

  return {
    shouldClose: true,
    waitMinsUsed,
    lastMsgId: lastNonSystem.id,
    closeMode: 'inactivity_short',
  };
}




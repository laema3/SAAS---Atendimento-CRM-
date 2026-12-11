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
  convFallbackDate?: string
): string {
  const trimmed = (rawTimestamp || '').trim();
  // Already has DD/MM/YYYY or DD/MM
  if (/\d{2}\/\d{2}(\/\d{2,4})?/.test(trimmed)) {
    return trimmed;
  }

  // Try to extract epoch ms from message ID (e.g., msg-1765456789123, sys-1765456789123, m-1765456789123)
  let datePart = '';
  if (msgId) {
    const epochMatch = msgId.match(/(?:^|-)(\d{13})(?:-|$)/);
    if (epochMatch) {
      const ms = Number(epochMatch[1]);
      if (ms > 1_600_000_000_000 && ms < 4_000_000_000_000) {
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
    const nowTime = new Date().toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    });
    return `${datePart} · ${nowTime}`;
  }

  // Extract HH:mm if present (e.g. "14:32" or "Hoje, 14:32")
  const timeMatch = trimmed.match(/\b(\d{1,2}:\d{2})\b/);
  if (timeMatch) {
    return `${datePart} · ${timeMatch[1]}`;
  }

  return `${datePart} · ${trimmed}`;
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

export function playNotificationChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(784, ctx.currentTime); // G5
    osc.frequency.exponentialRampToValueAtTime(1046.5, ctx.currentTime + 0.12); // C6
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.28);
  } catch {
    // Ignore autoplay restriction silently
  }
}

export function triggerBrowserAlert(title: string, body: string): void {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission === 'granted') {
      new Notification(title, { body });
    } else if (Notification.permission === 'default') {
      Notification.requestPermission().then((perm) => {
        if (perm === 'granted') {
          new Notification(title, { body });
        }
      });
    }
  } catch {
    // Browser notifications unavailable in embedded iframe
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

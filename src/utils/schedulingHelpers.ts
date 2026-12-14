import {
  type AppointmentItem,
  type CompanyWorkspace,
  DEFAULT_SCHEDULING_CONFIG,
  type SchedulingConfig,
} from '../types/crm.ts';

export const NICHE_SERVICE_SUGGESTIONS: Record<string, string[]> = {
  clinica_estetica: [
    'Limpeza de Pele Profunda',
    'Drenagem Linfática',
    'Aplicação de Botox / Toxina',
    'Depilação a Laser',
    'Avaliação Facial / Corporal',
  ],
  academia: [
    'Avaliação Física',
    'Aula Experimental',
    'Treino Personalizado (Personal)',
    'Aula de Pilates / Funcional',
    'Renovação de Plano',
  ],
  salao_beleza: [
    'Corte e Escova',
    'Hidratação / Cronograma Capilar',
    'Coloração / Mechas',
    'Manicure e Pedicure',
    'Design de Sobrancelhas',
  ],
  barbearia: [
    'Corte Degradê / Social',
    'Barba Completa com Toalha Quente',
    'Combo Corte + Barba',
    'Sobrancelha e Acabamento',
    'Pigmentação / Platinado',
  ],
  profissionais_agendamento: [
    'Consulta Inicial / Avaliação',
    'Sessão de Atendimento',
    'Retorno / Acompanhamento',
    'Procedimento Especializado',
  ],
};

export const WEEKDAY_NAMES_PT: Array<{ index: number; short: string; full: string }> = [
  { index: 0, short: 'Dom', full: 'Domingo' },
  { index: 1, short: 'Seg', full: 'Segunda-feira' },
  { index: 2, short: 'Ter', full: 'Terça-feira' },
  { index: 3, short: 'Qua', full: 'Quarta-feira' },
  { index: 4, short: 'Qui', full: 'Quinta-feira' },
  { index: 5, short: 'Sex', full: 'Sexta-feira' },
  { index: 6, short: 'Sáb', full: 'Sábado' },
];

export const ANY_PROFESSIONAL_LABEL = 'Qualquer profissional disponível';

export function normalizeSchedulingConfig(raw?: SchedulingConfig | null): SchedulingConfig {
  if (!raw) {
    return { ...DEFAULT_SCHEDULING_CONFIG };
  }
  const activeDays =
    Array.isArray(raw.activeDays) && raw.activeDays.length > 0
      ? Array.from(
          new Set(
            raw.activeDays
              .map((d) => Number(d))
              .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
          )
        ).sort((a, b) => a - b)
      : [...DEFAULT_SCHEDULING_CONFIG.activeDays];

  const timeSlots =
    Array.isArray(raw.timeSlots) && raw.timeSlots.length > 0
      ? Array.from(
          new Set(
            raw.timeSlots
              .map((s) => String(s || '').trim())
              .filter((s) => /^\d{2}:\d{2}$/.test(s))
          )
        ).sort()
      : [...DEFAULT_SCHEDULING_CONFIG.timeSlots];

  const services = Array.isArray(raw.services)
    ? raw.services
        .map((s) => String(s || '').trim())
        .filter((s) => s.length > 0)
        .slice(0, 30)
    : undefined;

  const professionals = Array.isArray(raw.professionals)
    ? raw.professionals
        .map((p) => String(p || '').trim())
        .filter((p) => p.length > 0)
        .slice(0, 30)
    : undefined;

  const bookingTriggerKeywords = Array.isArray(raw.bookingTriggerKeywords)
    ? raw.bookingTriggerKeywords
        .map((k) => String(k || '').trim())
        .filter((k) => k.length > 0)
        .slice(0, 20)
    : undefined;

  return {
    enabled: raw.enabled ?? true,
    startTime: raw.startTime || timeSlots[0] || '08:00',
    endTime: raw.endTime || timeSlots[timeSlots.length - 1] || '18:00',
    slotIntervalMinutes: raw.slotIntervalMinutes === 30 ? 30 : 60,
    activeDays,
    timeSlots,
    services,
    professionals,
    publicWelcomeMessage:
      typeof raw.publicWelcomeMessage === 'string'
        ? raw.publicWelcomeMessage.trim().slice(0, 300)
        : undefined,
    bookingTriggerKeywords,
  };
}

export function getCompanyBookingServices(company: {
  niche?: string;
  schedulingConfig?: SchedulingConfig;
}): string[] {
  const custom = company.schedulingConfig?.services?.filter((s) => s.trim().length > 0);
  if (custom && custom.length > 0) return custom;
  const nicheKey = company.niche || 'profissionais_agendamento';
  return (
    NICHE_SERVICE_SUGGESTIONS[nicheKey] ||
    NICHE_SERVICE_SUGGESTIONS.profissionais_agendamento
  );
}

export function getCompanyBookingProfessionals(company: {
  schedulingConfig?: SchedulingConfig;
  users?: Array<{ name?: string; role?: string }>;
}): string[] {
  const custom = company.schedulingConfig?.professionals?.filter((p) => p.trim().length > 0);
  if (custom && custom.length > 0) return custom;
  const userNames = Array.isArray(company.users)
    ? Array.from(
        new Set(
          company.users
            .map((u) => (u?.name || '').trim())
            .filter((n) => n.length > 0)
        )
      )
    : [];
  if (userNames.length > 0) return userNames.slice(0, 15);
  return ['Equipe de Atendimento'];
}

export function getTodayIsoDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToIsoDate(baseIso: string, delta: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + delta);
  return getTodayIsoDate(dt);
}

export function formatIsoDateBr(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

export function getWeekdayMeta(isoDate: string): { index: number; short: string; full: string } {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const idx = dt.getDay();
  return WEEKDAY_NAMES_PT.find((w) => w.index === idx) || WEEKDAY_NAMES_PT[1];
}

export function isSlotInPastForToday(
  dateIso: string,
  timeSlot: string,
  now: Date = new Date()
): boolean {
  const todayIso = getTodayIsoDate(now);
  if (dateIso < todayIso) return true;
  if (dateIso > todayIso) return false;
  const [hh, mm] = timeSlot.split(':').map(Number);
  const slotMins = (hh || 0) * 60 + (mm || 0);
  const nowMins = now.getHours() * 60 + now.getMinutes() + 10; // 10 min buffer
  return slotMins <= nowMins;
}

export function isSlotOccupied(
  appointments: Array<{
    date: string;
    timeSlot: string;
    professionalName?: string;
    status?: string;
  }>,
  dateIso: string,
  timeSlot: string,
  professionalName?: string,
  allProfessionals?: string[]
): boolean {
  const activeForSlot = appointments.filter(
    (a) =>
      a.date === dateIso &&
      a.timeSlot === timeSlot &&
      a.status !== 'cancelado'
  );
  if (activeForSlot.length === 0) return false;

  const cleanProf = (professionalName || '').trim().toLowerCase();
  const multiProf = Array.isArray(allProfessionals) && allProfessionals.length > 1;

  if (!cleanProf || cleanProf === ANY_PROFESSIONAL_LABEL.toLowerCase()) {
    if (multiProf) {
      // Occupied only if every professional is booked at that slot
      const bookedProfs = new Set(
        activeForSlot.map((a) => (a.professionalName || '').trim().toLowerCase())
      );
      return allProfessionals.every((p) => bookedProfs.has(p.trim().toLowerCase()));
    }
    return activeForSlot.length > 0;
  }

  if (multiProf) {
    return activeForSlot.some(
      (a) =>
        (a.professionalName || '').trim().toLowerCase() === cleanProf ||
        (a.professionalName || '').trim().toLowerCase() === ANY_PROFESSIONAL_LABEL.toLowerCase()
    );
  }

  return activeForSlot.length > 0;
}

export function resolveAvailableProfessionalForSlot(
  appointments: Array<{
    date: string;
    timeSlot: string;
    professionalName?: string;
    status?: string;
  }>,
  dateIso: string,
  timeSlot: string,
  requestedProfessional: string,
  allProfessionals: string[]
): string | null {
  const cleanReq = (requestedProfessional || '').trim();
  if (
    cleanReq &&
    cleanReq.toLowerCase() !== ANY_PROFESSIONAL_LABEL.toLowerCase()
  ) {
    return isSlotOccupied(appointments, dateIso, timeSlot, cleanReq, allProfessionals)
      ? null
      : cleanReq;
  }

  if (allProfessionals.length <= 1) {
    const onlyProf = allProfessionals[0] || 'Equipe de Atendimento';
    return isSlotOccupied(appointments, dateIso, timeSlot, onlyProf, allProfessionals)
      ? null
      : onlyProf;
  }

  for (const prof of allProfessionals) {
    if (!isSlotOccupied(appointments, dateIso, timeSlot, prof, allProfessionals)) {
      return prof;
    }
  }
  return null;
}

export function getAvailableSlotsForDate(
  config: SchedulingConfig,
  appointments: Array<{
    date: string;
    timeSlot: string;
    professionalName?: string;
    status?: string;
  }>,
  dateIso: string,
  professionalName?: string,
  allProfessionals?: string[],
  now: Date = new Date()
): string[] {
  const norm = normalizeSchedulingConfig(config);
  const wk = getWeekdayMeta(dateIso);
  if (!norm.activeDays.includes(wk.index)) return [];
  return norm.timeSlots.filter(
    (slot) =>
      !isSlotInPastForToday(dateIso, slot, now) &&
      !isSlotOccupied(appointments, dateIso, slot, professionalName, allProfessionals)
  );
}

export interface BookableDateOption {
  iso: string;
  label: string;
  shortLabel: string;
  freeSlots: string[];
}

export function getUpcomingBookableDates(
  config: SchedulingConfig,
  appointments: Array<{
    date: string;
    timeSlot: string;
    professionalName?: string;
    status?: string;
  }>,
  professionalName?: string,
  allProfessionals?: string[],
  maxOptions = 6,
  now: Date = new Date()
): BookableDateOption[] {
  const todayIso = getTodayIsoDate(now);
  const tomorrowIso = addDaysToIsoDate(todayIso, 1);
  const results: BookableDateOption[] = [];

  for (let offset = 0; offset <= 30 && results.length < maxOptions; offset += 1) {
    const iso = addDaysToIsoDate(todayIso, offset);
    const freeSlots = getAvailableSlotsForDate(
      config,
      appointments,
      iso,
      professionalName,
      allProfessionals,
      now
    );
    if (freeSlots.length === 0) continue;
    const wk = getWeekdayMeta(iso);
    const ddmm = formatIsoDateBr(iso).slice(0, 5);
    const dayPrefix =
      iso === todayIso
        ? 'Hoje'
        : iso === tomorrowIso
        ? 'Amanhã'
        : wk.full.split('-')[0];
    results.push({
      iso,
      label: `${dayPrefix} (${ddmm})`,
      shortLabel: `${wk.short} ${ddmm}`,
      freeSlots,
    });
  }

  return results;
}

export function buildPublicBookingUrl(companyId: string, origin?: string): string {
  const base =
    origin ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : '');
  const cleanId = encodeURIComponent(companyId.trim());
  return base ? `${base}/?agendar=${cleanId}` : `/?agendar=${cleanId}`;
}

export function buildAppointmentConfirmationMessage(params: {
  companyName: string;
  clientName: string;
  dateIso: string;
  timeSlot: string;
  serviceName: string;
  professionalName: string;
  attendantPrefix?: string;
}): string {
  const prefix = params.attendantPrefix || '';
  return `${prefix}Olá, *${params.clientName}*! 👋\n\nConfirmamos seu agendamento em *${params.companyName}*:\n📅 *Data:* ${formatIsoDateBr(params.dateIso)}\n⏰ *Horário:* ${params.timeSlot}\n✨ *Serviço:* ${params.serviceName}\n👤 *Profissional:* ${params.professionalName}\n\nQualquer dúvida ou se precisar reagendar, estamos à disposição por aqui!`;
}

// ============================================================================
// Conversational WhatsApp Self-Booking State Machine
// ============================================================================

export type WhatsAppBookingStep =
  | 'choose_service'
  | 'choose_professional'
  | 'choose_date'
  | 'choose_time'
  | 'confirm';

export interface WhatsAppBookingSession {
  step: WhatsAppBookingStep;
  companyId: string;
  startedAt: number;
  updatedAt: number;
  services: string[];
  professionals: string[];
  dateOptions: BookableDateOption[];
  timeOptions: string[];
  selectedService?: string;
  selectedProfessional?: string;
  selectedDateIso?: string;
  selectedDateLabel?: string;
  selectedTimeSlot?: string;
}

const DEFAULT_BOOKING_INTENT_REGEX =
  /\b(agendar|agendamento|marcar\s+hor[aá]rio|marcar\s+um\s+hor[aá]rio|marcar\s+corte|marcar\s+barba|marcar\s+consulta|marcar\s+sess[aã]o|marcar\s+atendimento|quero\s+agendar|quero\s+marcar|quero\s+cortar|hor[aá]rios?\s+(livres?|dispon[ií]ve(l|is))|tem\s+hor[aá]rio|vaga\s+para\s+hoje|agenda\s+online)\b/i;

const CANCEL_BOOKING_REGEX =
  /^(0|cancelar|sair|voltar\s+ao\s+menu|encerrar|falar\s+com\s+atendente|atendente|humano)$/i;

export function normalizeTextForMatch(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export function isBookingIntentMessage(
  text: string,
  customKeywords?: string[]
): boolean {
  const clean = (text || '').trim();
  if (!clean || clean.length > 220) return false;
  if (DEFAULT_BOOKING_INTENT_REGEX.test(clean)) return true;
  if (Array.isArray(customKeywords) && customKeywords.length > 0) {
    const norm = normalizeTextForMatch(clean);
    return customKeywords.some((kw) => {
      const nkw = normalizeTextForMatch(kw);
      return nkw.length >= 3 && norm.includes(nkw);
    });
  }
  return false;
}

export interface WhatsAppBookingTurnResult {
  handled: boolean;
  replyText?: string;
  nextSession: WhatsAppBookingSession | null;
  createdAppointment?: AppointmentItem;
  cancelledByUser?: boolean;
}

function parseNumericSelection(text: string, max: number): number | null {
  const m = text.trim().match(/^(\d{1,2})(?:[.)\-\s]|$)/);
  if (!m) return null;
  const idx = Number(m[1]);
  if (idx >= 1 && idx <= max) return idx - 1;
  return null;
}

export function processWhatsAppBookingTurn(params: {
  company: CompanyWorkspace;
  existingSession: WhatsAppBookingSession | null;
  incomingText: string;
  clientName: string;
  clientPhone: string;
  contactId?: string;
  publicBookingUrl?: string | null;
  whatsappSelfBookingEnabled: boolean;
  publicBookingLinkEnabled: boolean;
  now?: Date;
}): WhatsAppBookingTurnResult {
  const {
    company,
    existingSession,
    incomingText,
    clientName,
    clientPhone,
    contactId,
    publicBookingUrl,
    whatsappSelfBookingEnabled,
    publicBookingLinkEnabled,
  } = params;
  const now = params.now || new Date();
  const trimmed = (incomingText || '').trim();
  const norm = normalizeTextForMatch(trimmed);
  const config = normalizeSchedulingConfig(company.schedulingConfig);
  const appointments = Array.isArray(company.appointments) ? company.appointments : [];
  const services = getCompanyBookingServices(company);
  const professionals = getCompanyBookingProfessionals(company);

  const SESSION_TTL_MS = 15 * 60 * 1000;
  const activeSession =
    existingSession &&
    existingSession.companyId === company.id &&
    now.getTime() - existingSession.updatedAt < SESSION_TTL_MS
      ? existingSession
      : null;

  // Mode 1: Only Public Booking Link enabled (no conversational WhatsApp self-booking)
  if (!whatsappSelfBookingEnabled) {
    if (
      publicBookingLinkEnabled &&
      publicBookingUrl &&
      isBookingIntentMessage(trimmed, config.bookingTriggerKeywords)
    ) {
      const greetingName = clientName && !clientName.startsWith('+') ? `, *${clientName.split(' ')[0]}*` : '';
      return {
        handled: true,
        nextSession: null,
        replyText:
          `Olá${greetingName}! 📅 Para escolher seu serviço, profissional, dia e horário disponível em *${company.name}*, acesse nosso agendamento online:\n\n🔗 ${publicBookingUrl}\n\nAssim que confirmar por lá, seu horário fica reservado na hora!`,
      };
    }
    return { handled: false, nextSession: null };
  }

  // Cancel / exit active session
  if (activeSession && CANCEL_BOOKING_REGEX.test(norm)) {
    return {
      handled: true,
      nextSession: null,
      cancelledByUser: true,
      replyText:
        'Sem problemas! Cancelei o fluxo de agendamento por aqui. Se precisar de ajuda ou quiser falar com um atendente, é só me enviar uma mensagem.',
    };
  }

  const linkFooter =
    publicBookingLinkEnabled && publicBookingUrl
      ? `\n\n🔗 _Se preferir escolher pelo calendário online:_ ${publicBookingUrl}`
      : '';

  // Start a new WhatsApp self-booking session
  if (!activeSession) {
    if (!isBookingIntentMessage(trimmed, config.bookingTriggerKeywords)) {
      return { handled: false, nextSession: null };
    }

    // Verify there is at least one bookable slot in the next 30 days
    const upcomingDates = getUpcomingBookableDates(
      config,
      appointments,
      undefined,
      professionals,
      6,
      now
    );
    if (upcomingDates.length === 0) {
      return {
        handled: true,
        nextSession: null,
        replyText:
          `No momento estamos com a agenda completa nos próximos dias em *${company.name}*. Um de nossos atendentes vai verificar um encaixe para você em breve!`,
      };
    }

    const firstName =
      clientName && !clientName.startsWith('+') ? `, *${clientName.split(' ')[0]}*` : '';
    const serviceLines = services.map((s, i) => `*${i + 1}* – ${s}`).join('\n');

    const newSession: WhatsAppBookingSession = {
      step: 'choose_service',
      companyId: company.id,
      startedAt: now.getTime(),
      updatedAt: now.getTime(),
      services,
      professionals,
      dateOptions: upcomingDates,
      timeOptions: [],
    };

    return {
      handled: true,
      nextSession: newSession,
      replyText:
        `Perfeito${firstName}! Vamos fazer seu agendamento em *${company.name}* 📅\n\nQual serviço você deseja agendar? Responda com o *número*:\n\n${serviceLines}\n\n_(Digite *0* a qualquer momento para cancelar)_${linkFooter}`,
    };
  }

  // Helper to prompt dates for chosen service & professional
  const promptDateStep = (
    service: string,
    professional: string
  ): WhatsAppBookingTurnResult => {
    const dates = getUpcomingBookableDates(
      config,
      appointments,
      professional,
      professionals,
      6,
      now
    );
    if (dates.length === 0) {
      return {
        handled: true,
        nextSession: null,
        replyText: `No momento não há horários livres para *${professional}* nos próximos dias. Digite *agendar* para escolher outro profissional ou aguarde um atendente.`,
      };
    }
    const dateLines = dates
      .map((d, i) => `*${i + 1}* – ${d.label} _(${d.freeSlots.length} livre${d.freeSlots.length > 1 ? 's' : ''})_`)
      .join('\n');

    return {
      handled: true,
      nextSession: {
        ...activeSession,
        step: 'choose_date',
        updatedAt: now.getTime(),
        selectedService: service,
        selectedProfessional: professional,
        dateOptions: dates,
        timeOptions: [],
      },
      replyText:
        `Ótima escolha! ✨ *${service}*` +
        (professionals.length > 1 ? `\n👤 Profissional: *${professional}*` : '') +
        `\n\nEscolha o *dia* respondendo com o número:\n\n${dateLines}\n\n_(Digite *0* para cancelar)_`,
    };
  };

  // Step 1: Choose service
  if (activeSession.step === 'choose_service') {
    const numIdx = parseNumericSelection(trimmed, activeSession.services.length);
    let chosenService = numIdx !== null ? activeSession.services[numIdx] : undefined;
    if (!chosenService) {
      chosenService = activeSession.services.find((s) =>
        normalizeTextForMatch(s).includes(norm) || norm.includes(normalizeTextForMatch(s))
      );
    }
    if (!chosenService) {
      const serviceLines = activeSession.services
        .map((s, i) => `*${i + 1}* – ${s}`)
        .join('\n');
      return {
        handled: true,
        nextSession: { ...activeSession, updatedAt: now.getTime() },
        replyText:
          `Não consegui identificar o serviço. Por favor, responda apenas com o *número* da opção desejada:\n\n${serviceLines}\n\n_(Ou digite *0* para cancelar)_`,
      };
    }

    // If only 1 professional, skip professional choice directly to date
    if (professionals.length <= 1) {
      return promptDateStep(chosenService, professionals[0] || 'Equipe de Atendimento');
    }

    const profList = [...professionals, ANY_PROFESSIONAL_LABEL];
    const profLines = profList.map((p, i) => `*${i + 1}* – ${p}`).join('\n');
    return {
      handled: true,
      nextSession: {
        ...activeSession,
        step: 'choose_professional',
        updatedAt: now.getTime(),
        professionals: profList,
        selectedService: chosenService,
      },
      replyText:
        `Serviço selecionado: *${chosenService}* ✅\n\nCom qual *profissional* você prefere ser atendido? Responda com o número:\n\n${profLines}\n\n_(Digite *0* para cancelar)_`,
    };
  }

  // Step 2: Choose professional
  if (activeSession.step === 'choose_professional') {
    const profOptions = activeSession.professionals;
    const numIdx = parseNumericSelection(trimmed, profOptions.length);
    let chosenProf = numIdx !== null ? profOptions[numIdx] : undefined;
    if (!chosenProf) {
      chosenProf = profOptions.find((p) => {
        const np = normalizeTextForMatch(p);
        return np.includes(norm) || (norm.length >= 3 && norm.includes(np.split(' ')[0]));
      });
    }
    if (!chosenProf) {
      const profLines = profOptions.map((p, i) => `*${i + 1}* – ${p}`).join('\n');
      return {
        handled: true,
        nextSession: { ...activeSession, updatedAt: now.getTime() },
        replyText:
          `Por favor, escolha o profissional respondendo com o *número* correspondente:\n\n${profLines}\n\n_(Digite *0* para cancelar)_`,
      };
    }

    return promptDateStep(
      activeSession.selectedService || services[0] || 'Atendimento',
      chosenProf
    );
  }

  // Step 3: Choose date
  if (activeSession.step === 'choose_date') {
    const dateOptions = activeSession.dateOptions;
    const numIdx = parseNumericSelection(trimmed, dateOptions.length);
    let chosenDate = numIdx !== null ? dateOptions[numIdx] : undefined;

    if (!chosenDate) {
      if (norm.includes('hoje')) {
        const todayIso = getTodayIsoDate(now);
        chosenDate = dateOptions.find((d) => d.iso === todayIso);
      } else if (norm.includes('amanha')) {
        const tomorrowIso = addDaysToIsoDate(getTodayIsoDate(now), 1);
        chosenDate = dateOptions.find((d) => d.iso === tomorrowIso);
      } else {
        const dmMatch = trimmed.match(/(\d{1,2})[/\-](\d{1,2})/);
        if (dmMatch) {
          const dd = dmMatch[1].padStart(2, '0');
          const mm = dmMatch[2].padStart(2, '0');
          chosenDate = dateOptions.find((d) => d.iso.endsWith(`-${mm}-${dd}`));
        }
      }
    }

    if (!chosenDate) {
      const dateLines = dateOptions
        .map((d, i) => `*${i + 1}* – ${d.label}`)
        .join('\n');
      return {
        handled: true,
        nextSession: { ...activeSession, updatedAt: now.getTime() },
        replyText:
          `Escolha uma das datas disponíveis respondendo com o *número*:\n\n${dateLines}\n\n_(Digite *0* para cancelar)_`,
      };
    }

    const freshSlots = getAvailableSlotsForDate(
      config,
      appointments,
      chosenDate.iso,
      activeSession.selectedProfessional,
      professionals,
      now
    );

    if (freshSlots.length === 0) {
      return promptDateStep(
        activeSession.selectedService || services[0] || 'Atendimento',
        activeSession.selectedProfessional || professionals[0] || 'Equipe de Atendimento'
      );
    }

    const slotLines = freshSlots.map((slot, i) => `*${i + 1}* – ${slot}`).join('\n');
    return {
      handled: true,
      nextSession: {
        ...activeSession,
        step: 'choose_time',
        updatedAt: now.getTime(),
        selectedDateIso: chosenDate.iso,
        selectedDateLabel: chosenDate.label,
        timeOptions: freshSlots,
      },
      replyText:
        `Horários livres para *${chosenDate.label}* ⏰\n\nResponda com o *número* do horário desejado:\n\n${slotLines}\n\n_(Digite *0* para cancelar)_`,
    };
  }

  // Step 4: Choose time slot
  if (activeSession.step === 'choose_time') {
    const timeOptions = activeSession.timeOptions;
    const numIdx = parseNumericSelection(trimmed, timeOptions.length);
    let chosenSlot = numIdx !== null ? timeOptions[numIdx] : undefined;

    if (!chosenSlot) {
      const timeMatch = trimmed.match(/(\d{1,2})(?::(\d{2})|h(\d{2})?)?/i);
      if (timeMatch) {
        const hh = timeMatch[1].padStart(2, '0');
        const mm = (timeMatch[2] || timeMatch[3] || '00').padStart(2, '0');
        const candidate = `${hh}:${mm}`;
        if (timeOptions.includes(candidate)) {
          chosenSlot = candidate;
        }
      }
    }

    if (!chosenSlot) {
      const slotLines = timeOptions.map((slot, i) => `*${i + 1}* – ${slot}`).join('\n');
      return {
        handled: true,
        nextSession: { ...activeSession, updatedAt: now.getTime() },
        replyText:
          `Por favor, escolha um dos horários livres abaixo respondendo com o *número* (ou o horário exato, ex: *${timeOptions[0]}*):\n\n${slotLines}\n\n_(Digite *0* para cancelar)_`,
      };
    }

    const service = activeSession.selectedService || services[0] || 'Atendimento';
    const prof = activeSession.selectedProfessional || professionals[0] || 'Equipe de Atendimento';
    const dateLabel = activeSession.selectedDateLabel || formatIsoDateBr(activeSession.selectedDateIso || '');

    return {
      handled: true,
      nextSession: {
        ...activeSession,
        step: 'confirm',
        updatedAt: now.getTime(),
        selectedTimeSlot: chosenSlot,
      },
      replyText:
        `Confira os dados do seu agendamento:\n\n` +
        `✨ *Serviço:* ${service}\n` +
        `👤 *Profissional:* ${prof}\n` +
        `📅 *Data:* ${dateLabel}\n` +
        `⏰ *Horário:* ${chosenSlot}\n\n` +
        `Responda:\n*1* – Confirmar agendamento ✅\n*2* – Escolher outro dia/horário\n*0* – Cancelar`,
    };
  }

  // Step 5: Confirm
  if (activeSession.step === 'confirm') {
    if (norm === '2' || norm.includes('outro') || norm.includes('trocar') || norm.includes('alterar')) {
      return promptDateStep(
        activeSession.selectedService || services[0] || 'Atendimento',
        activeSession.selectedProfessional || professionals[0] || 'Equipe de Atendimento'
      );
    }

    const isConfirm =
      norm === '1' ||
      norm === 'sim' ||
      norm === 's' ||
      norm.includes('confirm');

    if (!isConfirm) {
      return {
        handled: true,
        nextSession: { ...activeSession, updatedAt: now.getTime() },
        replyText:
          'Responda *1* para confirmar seu agendamento, *2* para escolher outro horário ou *0* para cancelar.',
      };
    }

    const dateIso = activeSession.selectedDateIso || getTodayIsoDate(now);
    const timeSlot = activeSession.selectedTimeSlot || '09:00';
    const serviceName = activeSession.selectedService || services[0] || 'Atendimento';
    const requestedProf =
      activeSession.selectedProfessional || professionals[0] || 'Equipe de Atendimento';

    // Final real-time availability check to avoid double-booking
    const resolvedProf = resolveAvailableProfessionalForSlot(
      appointments,
      dateIso,
      timeSlot,
      requestedProf,
      professionals
    );

    if (!resolvedProf || isSlotInPastForToday(dateIso, timeSlot, now)) {
      return promptDateStep(serviceName, requestedProf);
    }

    const finalClientName =
      clientName && clientName.trim() ? clientName.trim() : clientPhone;
    const nowIso = now.toISOString();
    const createdAppointment: AppointmentItem = {
      id: `appt-wa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      contactId,
      clientName: finalClientName,
      clientPhone,
      serviceName,
      professionalName: resolvedProf,
      date: dateIso,
      timeSlot,
      status: 'confirmado',
      source: 'whatsapp_bot',
      notes: 'Agendado automaticamente pelo cliente via WhatsApp.',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const confirmationText = buildAppointmentConfirmationMessage({
      companyName: company.name,
      clientName: finalClientName,
      dateIso,
      timeSlot,
      serviceName,
      professionalName: resolvedProf,
    });

    return {
      handled: true,
      nextSession: null,
      createdAppointment,
      replyText: confirmationText,
    };
  }

  return { handled: false, nextSession: null };
}

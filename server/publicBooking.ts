import type { Express, Request, Response } from 'express';
import {
  type AppointmentItem,
  type CompanyWorkspace,
  type Contact,
  resolveCompanyFeatures,
} from '../src/types/crm.ts';
import {
  addDaysToIsoDate,
  buildAppointmentConfirmationMessage,
  getCompanyBookingProfessionals,
  getCompanyBookingServices,
  getTodayIsoDate,
  getWeekdayMeta,
  isSlotInPastForToday,
  normalizeSchedulingConfig,
  resolveAvailableProfessionalForSlot,
} from '../src/utils/schedulingHelpers.ts';
import {
  getSeedWorkspaceForCompanySummary,
  loadCompanyWorkspaceRecord,
  loadSaasRegistry,
  sanitizeCompanyId,
  saveCompanyWorkspaceRecord,
} from './saasMultiTenant.ts';

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const bookingRateLimits = new Map<string, RateLimitEntry>();
const BOOKING_RATE_WINDOW_MS = 10 * 60 * 1000;
const BOOKING_RATE_MAX = 15;

function checkPublicBookingRateLimit(key: string): boolean {
  const now = Date.now();
  const existing = bookingRateLimits.get(key);
  if (!existing || now > existing.resetAt) {
    if (bookingRateLimits.size > 2000) {
      for (const [k, v] of bookingRateLimits.entries()) {
        if (now > v.resetAt) bookingRateLimits.delete(k);
      }
    }
    bookingRateLimits.set(key, { count: 1, resetAt: now + BOOKING_RATE_WINDOW_MS });
    return true;
  }
  if (existing.count >= BOOKING_RATE_MAX) {
    return false;
  }
  existing.count += 1;
  return true;
}

function sanitizeSafeLogoUrl(raw?: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed) &&
    trimmed.length <= 500_000
  ) {
    return trimmed;
  }
  if (/^https:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:') {
        return parsed.toString();
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function stripControlChars(raw: string, maxLen: number): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function formatBrPhoneForBooking(raw: string): { formatted: string; digits: string } | null {
  let digits = raw.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return null;
  if (digits.length === 10 || digits.length === 11) {
    digits = `55${digits}`;
  }
  if (digits.startsWith('55') && digits.length === 13) {
    return {
      digits,
      formatted: `+55 ${digits.slice(2, 4)} ${digits.slice(4, 9)}-${digits.slice(9)}`,
    };
  }
  if (digits.startsWith('55') && digits.length === 12) {
    return {
      digits,
      formatted: `+55 ${digits.slice(2, 4)} ${digits.slice(4, 8)}-${digits.slice(8)}`,
    };
  }
  return { digits, formatted: `+${digits}` };
}

export function registerPublicBookingRoutes(
  app: Express,
  dataBaseDir: string,
  authBaseDir: string,
  sendWhatsAppConfirmation: (
    companyId: string,
    phone: string,
    text: string
  ) => Promise<boolean>,
  getWhatsAppConnectedStatus: (companyId: string) => boolean
): void {
  // Public GET: returns ONLY non-PII booking availability & service/professional options
  app.get('/api/public/booking/:companyId', async (req: Request, res: Response) => {
    try {
      const rawParam = typeof req.params.companyId === 'string' ? req.params.companyId.trim() : '';
      if (!rawParam || !/^[a-zA-Z0-9_-]{2,64}$/.test(rawParam)) {
        res.status(400).json({ ok: false, error: 'Link de agendamento inválido.' });
        return;
      }

      const companyId = sanitizeCompanyId(rawParam);
      const registry = await loadSaasRegistry(dataBaseDir);
      const summary = registry.find((c) => c.id === companyId);
      if (!summary) {
        res.status(404).json({ ok: false, error: 'Empresa não encontrada.' });
        return;
      }

      if (summary.status === 'bloqueado') {
        res.status(403).json({
          ok: false,
          error: 'O agendamento online desta empresa está temporariamente indisponível.',
        });
        return;
      }

      const wsRec = await loadCompanyWorkspaceRecord(companyId, authBaseDir, dataBaseDir);
      const ws = (wsRec.workspace as unknown as CompanyWorkspace) ||
        getSeedWorkspaceForCompanySummary(summary);
      if (!ws) {
        res.status(404).json({ ok: false, error: 'Ambiente de agendamento não localizado.' });
        return;
      }

      const features = resolveCompanyFeatures({
        id: companyId,
        hasScheduling: summary.hasScheduling ?? ws.hasScheduling,
        enabledFeatures: {
          ...(ws.enabledFeatures || {}),
          ...(summary.enabledFeatures || {}),
        },
        disabledSections: ws.disabledSections,
      });

      if (!features.scheduling || !features.publicBookingLink) {
        res.status(403).json({
          ok: false,
          error: 'O link público de agendamento online não está habilitado para esta empresa.',
        });
        return;
      }

      const config = normalizeSchedulingConfig(ws.schedulingConfig);
      const services = getCompanyBookingServices(ws);
      const professionals = getCompanyBookingProfessionals(ws);
      const todayIso = getTodayIsoDate();
      const maxDateIso = addDaysToIsoDate(todayIso, 60);

      // Strip all client PII — expose ONLY occupied slot tuples
      const rawAppointments = Array.isArray(ws.appointments) ? ws.appointments : [];
      const occupiedSlots = rawAppointments
        .filter(
          (a) =>
            a &&
            a.status !== 'cancelado' &&
            typeof a.date === 'string' &&
            a.date >= todayIso &&
            a.date <= maxDateIso &&
            typeof a.timeSlot === 'string'
        )
        .map((a) => ({
          date: a.date,
          timeSlot: a.timeSlot,
          professionalName: a.professionalName || '',
        }));

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        company: {
          id: companyId,
          name: ws.name || summary.name,
          niche: ws.niche || summary.niche,
          logoUrl: sanitizeSafeLogoUrl(ws.logoUrl),
        },
        scheduling: {
          startTime: config.startTime,
          endTime: config.endTime,
          slotIntervalMinutes: config.slotIntervalMinutes,
          activeDays: config.activeDays,
          timeSlots: config.timeSlots,
          services,
          professionals,
          publicWelcomeMessage: config.publicWelcomeMessage || '',
        },
        occupiedSlots,
        hasWhatsAppConnected: getWhatsAppConnectedStatus(companyId),
      });
    } catch (err) {
      console.error('[PublicBooking] GET error:', err);
      res.status(500).json({
        ok: false,
        error: 'Não foi possível carregar os horários disponíveis.',
      });
    }
  });

  // Public POST: validates slot availability, creates AppointmentItem in company workspace, and sends WhatsApp confirmation
  app.post('/api/public/booking/:companyId', async (req: Request, res: Response) => {
    try {
      const rawParam = typeof req.params.companyId === 'string' ? req.params.companyId.trim() : '';
      if (!rawParam || !/^[a-zA-Z0-9_-]{2,64}$/.test(rawParam)) {
        res.status(400).json({ ok: false, error: 'Link de agendamento inválido.' });
        return;
      }

      const companyId = sanitizeCompanyId(rawParam);
      const rateKey = `${req.ip || 'local'}:${companyId}`;
      if (!checkPublicBookingRateLimit(rateKey)) {
        res.status(429).json({
          ok: false,
          error: 'Muitas tentativas de agendamento. Aguarde alguns minutos e tente novamente.',
        });
        return;
      }

      const registry = await loadSaasRegistry(dataBaseDir);
      const summary = registry.find((c) => c.id === companyId);
      if (!summary) {
        res.status(404).json({ ok: false, error: 'Empresa não encontrada.' });
        return;
      }
      if (summary.status === 'bloqueado') {
        res.status(403).json({
          ok: false,
          error: 'O agendamento online desta empresa está temporariamente indisponível.',
        });
        return;
      }

      const wsRec = await loadCompanyWorkspaceRecord(companyId, authBaseDir, dataBaseDir);
      const ws = (wsRec.workspace as unknown as CompanyWorkspace) ||
        getSeedWorkspaceForCompanySummary(summary);
      if (!ws) {
        res.status(404).json({ ok: false, error: 'Ambiente de agendamento não localizado.' });
        return;
      }

      const features = resolveCompanyFeatures({
        id: companyId,
        hasScheduling: summary.hasScheduling ?? ws.hasScheduling,
        enabledFeatures: {
          ...(ws.enabledFeatures || {}),
          ...(summary.enabledFeatures || {}),
        },
        disabledSections: ws.disabledSections,
      });

      if (!features.scheduling || !features.publicBookingLink) {
        res.status(403).json({
          ok: false,
          error: 'O link público de agendamento online não está habilitado para esta empresa.',
        });
        return;
      }

      const body = (req.body || {}) as {
        clientName?: unknown;
        clientPhone?: unknown;
        serviceName?: unknown;
        professionalName?: unknown;
        date?: unknown;
        timeSlot?: unknown;
        notes?: unknown;
      };

      const clientName =
        typeof body.clientName === 'string'
          ? stripControlChars(body.clientName, 100)
          : '';
      const rawPhone = typeof body.clientPhone === 'string' ? body.clientPhone.trim() : '';
      const serviceName =
        typeof body.serviceName === 'string'
          ? stripControlChars(body.serviceName, 120)
          : '';
      const requestedProfessional =
        typeof body.professionalName === 'string'
          ? stripControlChars(body.professionalName, 80)
          : '';
      const dateIso = typeof body.date === 'string' ? body.date.trim() : '';
      const timeSlot = typeof body.timeSlot === 'string' ? body.timeSlot.trim() : '';
      const notes =
        typeof body.notes === 'string' ? stripControlChars(body.notes, 300) : '';

      if (clientName.length < 2) {
        res.status(400).json({ ok: false, error: 'Informe seu nome completo.' });
        return;
      }

      const parsedPhone = formatBrPhoneForBooking(rawPhone);
      if (!parsedPhone) {
        res.status(400).json({
          ok: false,
          error: 'Informe um número de WhatsApp válido com DDD (ex: 11 99999-9999).',
        });
        return;
      }

      if (serviceName.length < 2) {
        res.status(400).json({ ok: false, error: 'Selecione um serviço para agendar.' });
        return;
      }

      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) {
        res.status(400).json({ ok: false, error: 'Selecione uma data válida.' });
        return;
      }

      const todayIso = getTodayIsoDate();
      const maxDateIso = addDaysToIsoDate(todayIso, 60);
      if (dateIso < todayIso || dateIso > maxDateIso) {
        res.status(400).json({
          ok: false,
          error: 'Selecione uma data dentro dos próximos 60 dias.',
        });
        return;
      }

      const config = normalizeSchedulingConfig(ws.schedulingConfig);
      const wk = getWeekdayMeta(dateIso);
      if (!config.activeDays.includes(wk.index)) {
        res.status(400).json({
          ok: false,
          error: `Não há atendimento agendável às ${wk.full.toLowerCase()}s.`,
        });
        return;
      }

      if (!config.timeSlots.includes(timeSlot)) {
        res.status(400).json({
          ok: false,
          error: 'O horário escolhido não faz parte da grade disponível.',
        });
        return;
      }

      if (isSlotInPastForToday(dateIso, timeSlot)) {
        res.status(400).json({
          ok: false,
          error: 'Este horário já passou. Escolha um horário futuro.',
        });
        return;
      }

      const professionals = getCompanyBookingProfessionals(ws);
      const existingAppointments = Array.isArray(ws.appointments) ? ws.appointments : [];
      const resolvedProf = resolveAvailableProfessionalForSlot(
        existingAppointments,
        dateIso,
        timeSlot,
        requestedProfessional,
        professionals
      );

      if (!resolvedProf) {
        res.status(409).json({
          ok: false,
          conflict: true,
          error: 'Este horário acabou de ser reservado. Por favor, escolha outro horário livre.',
        });
        return;
      }

      // Ensure client exists in workspace.contacts
      const existingContacts = Array.isArray(ws.contacts) ? [...ws.contacts] : [];
      const existingContact = existingContacts.find((ct) => {
        const d = (ct.phone || '').replace(/\D/g, '');
        return d && (d === parsedPhone.digits || d.endsWith(parsedPhone.digits.slice(-8)));
      });
      let contactId = existingContact?.id;
      if (!existingContact) {
        contactId = `ct-book-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const newContact: Contact = {
          id: contactId,
          name: clientName,
          phone: parsedPhone.formatted,
          address: '',
          nicheValue: serviceName,
          propertyType: 'Agendamento Online',
          tags: [],
          assigneeId: '',
          notes: notes || 'Cadastrado via Link de Agendamento Online.',
          source: 'whatsapp',
          createdAt: new Date().toISOString().slice(0, 10),
        };
        existingContacts.unshift(newContact);
      }

      const nowIso = new Date().toISOString();
      const newAppointment: AppointmentItem = {
        id: `appt-link-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        contactId,
        clientName,
        clientPhone: parsedPhone.formatted,
        serviceName,
        professionalName: resolvedProf,
        date: dateIso,
        timeSlot,
        status: 'confirmado',
        source: 'public_link',
        notes: notes || 'Agendado pelo cliente via Link de Agendamento Online.',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const nextAppointments = [newAppointment, ...existingAppointments];
      const nextWs: CompanyWorkspace = {
        ...ws,
        contacts: existingContacts,
        appointments: nextAppointments,
      };

      await saveCompanyWorkspaceRecord(companyId, authBaseDir, dataBaseDir, {
        workspace: nextWs as unknown as Record<string, unknown>,
        updatedAt: Date.now(),
      });

      const confirmationText = buildAppointmentConfirmationMessage({
        companyName: ws.name || summary.name,
        clientName,
        dateIso,
        timeSlot,
        serviceName,
        professionalName: resolvedProf,
      });

      let whatsappConfirmationSent = false;
      try {
        whatsappConfirmationSent = await sendWhatsAppConfirmation(
          companyId,
          parsedPhone.digits,
          confirmationText
        );
      } catch {
        whatsappConfirmationSent = false;
      }

      res.status(201).json({
        ok: true,
        appointment: {
          id: newAppointment.id,
          companyName: ws.name || summary.name,
          clientName: newAppointment.clientName,
          clientPhone: newAppointment.clientPhone,
          serviceName: newAppointment.serviceName,
          professionalName: newAppointment.professionalName,
          date: newAppointment.date,
          timeSlot: newAppointment.timeSlot,
          status: newAppointment.status,
        },
        whatsappConfirmationSent,
      });
    } catch (err) {
      console.error('[PublicBooking] POST error:', err);
      res.status(500).json({
        ok: false,
        error: 'Erro interno ao concluir o agendamento. Tente novamente.',
      });
    }
  });
}

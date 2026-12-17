import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  Filter,
  Link2,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  User,
  UserCheck,
  X,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import { sendWhatsAppMessage } from '../services/whatsappApi';
import {
  AppointmentItem,
  AppointmentStatus,
  DEFAULT_SCHEDULING_CONFIG,
  SchedulingConfig,
  resolveCompanyFeatures,
} from '../types/crm';
import {
  buildPublicBookingUrl,
  getCompanyBookingProfessionals,
  getCompanyBookingServices,
} from '../utils/schedulingHelpers';

const WEEKDAY_LABELS: Array<{ index: number; short: string; full: string }> = [
  { index: 0, short: 'Dom', full: 'Domingo' },
  { index: 1, short: 'Seg', full: 'Segunda-feira' },
  { index: 2, short: 'Ter', full: 'Terça-feira' },
  { index: 3, short: 'Qua', full: 'Quarta-feira' },
  { index: 4, short: 'Qui', full: 'Quinta-feira' },
  { index: 5, short: 'Sex', full: 'Sexta-feira' },
  { index: 6, short: 'Sáb', full: 'Sábado' },
];

const STATUS_META: Record<
  AppointmentStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  agendado: {
    label: 'Agendado',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
    dotClass: 'bg-sky-500',
  },
  confirmado: {
    label: 'Confirmado',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  concluido: {
    label: 'Concluído',
    badgeClass: 'bg-purple-50 text-[#6D28D9] border-purple-200',
    dotClass: 'bg-[#6D28D9]',
  },
  cancelado: {
    label: 'Cancelado',
    badgeClass: 'bg-red-50 text-red-700 border-red-200',
    dotClass: 'bg-red-500',
  },
};

const NICHE_SERVICE_SUGGESTIONS: Record<string, string[]> = {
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

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysIso(baseIso: string, delta: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + delta);
  const ny = dt.getFullYear();
  const nm = String(dt.getMonth() + 1).padStart(2, '0');
  const nd = String(dt.getDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

function formatDateBr(isoDate: string): string {
  if (!isoDate || !isoDate.includes('-')) return isoDate;
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

function getWeekdayFromIso(isoDate: string): { index: number; label: string } {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const idx = dt.getDay();
  const found = WEEKDAY_LABELS.find((w) => w.index === idx) || WEEKDAY_LABELS[1];
  return { index: idx, label: found.full };
}

function buildTimeSlotsRange(
  start: string,
  end: string,
  intervalMinutes: 30 | 60
): string[] {
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  const startTotal = (Number.isFinite(sh) ? sh : 8) * 60 + (Number.isFinite(sm) ? sm : 0);
  const endTotal = (Number.isFinite(eh) ? eh : 18) * 60 + (Number.isFinite(em) ? em : 0);

  if (endTotal < startTotal) return DEFAULT_SCHEDULING_CONFIG.timeSlots;
  const slots: string[] = [];
  for (let t = startTotal; t <= endTotal; t += intervalMinutes) {
    const hh = String(Math.floor(t / 60)).padStart(2, '0');
    const mm = String(t % 60).padStart(2, '0');
    slots.push(`${hh}:${mm}`);
  }
  return slots.length > 0 ? slots : DEFAULT_SCHEDULING_CONFIG.timeSlots;
}

export const AgendamentosScreen: React.FC = () => {
  const {
    activeCompany,
    activeUser,
    updateActiveCompany: updateCompany,
    logAudit,
    showToast,
  } = useCrm();

  const companyFeatures = useMemo(
    () => resolveCompanyFeatures(activeCompany),
    [activeCompany]
  );

  const publicBookingUrl = useMemo(
    () => buildPublicBookingUrl(activeCompany.id),
    [activeCompany.id]
  );

  const schedulingConfig: SchedulingConfig = useMemo(() => {
    const raw = activeCompany.schedulingConfig;
    if (!raw) return DEFAULT_SCHEDULING_CONFIG;
    return {
      enabled: raw.enabled ?? true,
      startTime: raw.startTime || '08:00',
      endTime: raw.endTime || '18:00',
      slotIntervalMinutes: raw.slotIntervalMinutes === 30 ? 30 : 60,
      activeDays:
        Array.isArray(raw.activeDays) && raw.activeDays.length > 0
          ? raw.activeDays
          : DEFAULT_SCHEDULING_CONFIG.activeDays,
      timeSlots:
        Array.isArray(raw.timeSlots) && raw.timeSlots.length > 0
          ? [...raw.timeSlots].sort()
          : DEFAULT_SCHEDULING_CONFIG.timeSlots,
      services: raw.services,
      professionals: raw.professionals,
      publicWelcomeMessage: raw.publicWelcomeMessage,
      bookingTriggerKeywords: raw.bookingTriggerKeywords,
    };
  }, [activeCompany.schedulingConfig]);

  const appointments: AppointmentItem[] = useMemo(() => {
    return Array.isArray(activeCompany.appointments) ? activeCompany.appointments : [];
  }, [activeCompany.appointments]);

  // Date & filters state
  const [selectedDate, setSelectedDate] = useState<string>(getTodayIso);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'todos' | AppointmentStatus>('todos');
  const [professionalFilter, setProfessionalFilter] = useState<string>('todos');

  // Create / Edit Appointment Modal state
  const [appointmentModalOpen, setAppointmentModalOpen] = useState(false);
  const [editingAppointment, setEditingAppointment] = useState<AppointmentItem | null>(null);
  const [selectedContactId, setSelectedContactId] = useState<string>('');
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [serviceName, setServiceName] = useState('');
  const [professionalName, setProfessionalName] = useState('');
  const [formDate, setFormDate] = useState<string>(getTodayIso);
  const [formTimeSlot, setFormTimeSlot] = useState<string>('08:00');
  const [formStatus, setFormStatus] = useState<AppointmentStatus>('agendado');
  const [formNotes, setFormNotes] = useState('');
  const [sendWhatsAppOnSave, setSendWhatsAppOnSave] = useState<boolean>(false);
  const [sendingWaId, setSendingWaId] = useState<string | null>(null);

  // Delete Appointment Confirmation Modal state
  const [appointmentToDelete, setAppointmentToDelete] = useState<AppointmentItem | null>(
    null
  );

  // Manage Hours, Days & Time Slots Modal state
  const [scheduleConfigModalOpen, setScheduleConfigModalOpen] = useState(false);
  const [cfgStartTime, setCfgStartTime] = useState(schedulingConfig.startTime);
  const [cfgEndTime, setCfgEndTime] = useState(schedulingConfig.endTime);
  const [cfgInterval, setCfgInterval] = useState<30 | 60>(
    schedulingConfig.slotIntervalMinutes
  );
  const [cfgActiveDays, setCfgActiveDays] = useState<number[]>(schedulingConfig.activeDays);
  const [cfgTimeSlots, setCfgTimeSlots] = useState<string[]>(schedulingConfig.timeSlots);

  // Add / Edit / Delete with confirmation for individual Time Slots
  const [newSlotInput, setNewSlotInput] = useState('');
  const [editingSlotOriginal, setEditingSlotOriginal] = useState<string | null>(null);
  const [editingSlotValue, setEditingSlotValue] = useState<string>('');
  const [slotToDeleteConfirm, setSlotToDeleteConfirm] = useState<string | null>(null);

  // Self-booking catalog customization (services, professionals, welcome note)
  const [cfgServices, setCfgServices] = useState<string[]>([]);
  const [newServiceInput, setNewServiceInput] = useState('');
  const [cfgProfessionals, setCfgProfessionals] = useState<string[]>([]);
  const [newProfessionalInput, setNewProfessionalInput] = useState('');
  const [cfgPublicWelcome, setCfgPublicWelcome] = useState('');
  const [copiedBookingLink, setCopiedBookingLink] = useState(false);

  const selectedDayMeta = useMemo(
    () => getWeekdayFromIso(selectedDate),
    [selectedDate]
  );

  const isSelectedDayActive = useMemo(
    () => schedulingConfig.activeDays.includes(selectedDayMeta.index),
    [schedulingConfig.activeDays, selectedDayMeta.index]
  );

  // Quick 7-day strip starting 1 day before selectedDate
  const weekDaysStrip = useMemo(() => {
    const list: Array<{
      iso: string;
      dayNum: string;
      monthNum: string;
      shortLabel: string;
      isActiveDay: boolean;
      count: number;
    }> = [];
    for (let offset = -1; offset <= 5; offset++) {
      const iso = addDaysIso(selectedDate, offset);
      const [, m, d] = iso.split('-');
      const wk = getWeekdayFromIso(iso);
      const short =
        WEEKDAY_LABELS.find((w) => w.index === wk.index)?.short || 'Dia';
      const count = appointments.filter(
        (a) => a.date === iso && a.status !== 'cancelado'
      ).length;
      list.push({
        iso,
        dayNum: d,
        monthNum: m,
        shortLabel: short,
        isActiveDay: schedulingConfig.activeDays.includes(wk.index),
        count,
      });
    }
    return list;
  }, [selectedDate, schedulingConfig.activeDays, appointments]);

  const serviceSuggestions = useMemo(() => {
    return (
      NICHE_SERVICE_SUGGESTIONS[activeCompany.niche] ||
      NICHE_SERVICE_SUGGESTIONS.profissionais_agendamento
    );
  }, [activeCompany.niche]);

  const professionalsList = useMemo(() => {
    const names = new Set<string>();
    for (const u of activeCompany.users || []) {
      if (u.name?.trim()) names.add(u.name.trim());
    }
    for (const a of appointments) {
      if (a.professionalName?.trim()) names.add(a.professionalName.trim());
    }
    return Array.from(names).sort((a, b) =>
      a.localeCompare(b, 'pt-BR', { sensitivity: 'base' })
    );
  }, [activeCompany.users, appointments]);

  // Appointments for the selected date
  const dayAppointments = useMemo(() => {
    return appointments.filter((item) => {
      if (item.date !== selectedDate) return false;
      if (statusFilter !== 'todos' && item.status !== statusFilter) return false;
      if (
        professionalFilter !== 'todos' &&
        item.professionalName !== professionalFilter
      ) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const matchName = item.clientName.toLowerCase().includes(q);
        const matchPhone = item.clientPhone.toLowerCase().includes(q);
        const matchService = item.serviceName.toLowerCase().includes(q);
        const matchProf = item.professionalName.toLowerCase().includes(q);
        if (!matchName && !matchPhone && !matchService && !matchProf) return false;
      }
      return true;
    });
  }, [appointments, selectedDate, statusFilter, professionalFilter, searchTerm]);

  // Combine configured timeSlots with any custom timeSlot present in dayAppointments
  const effectiveDaySlots = useMemo(() => {
    const set = new Set<string>(schedulingConfig.timeSlots);
    for (const appt of dayAppointments) {
      if (appt.timeSlot) set.add(appt.timeSlot);
    }
    return Array.from(set).sort();
  }, [schedulingConfig.timeSlots, dayAppointments]);

  const dayStats = useMemo(() => {
    const allForDate = appointments.filter((a) => a.date === selectedDate);
    const total = allForDate.length;
    const confirmed = allForDate.filter((a) => a.status === 'confirmado').length;
    const concluded = allForDate.filter((a) => a.status === 'concluido').length;
    const cancelled = allForDate.filter((a) => a.status === 'cancelado').length;
    const occupiedSlots = new Set(
      allForDate.filter((a) => a.status !== 'cancelado').map((a) => a.timeSlot)
    ).size;
    const freeSlots = Math.max(0, schedulingConfig.timeSlots.length - occupiedSlots);
    return { total, confirmed, concluded, cancelled, freeSlots };
  }, [appointments, selectedDate, schedulingConfig.timeSlots.length]);

  // Open Modal to Create Appointment at a specific slot
  const openCreateAppointmentModal = (slot?: string) => {
    setEditingAppointment(null);
    setSelectedContactId('');
    setClientName('');
    setClientPhone('');
    setServiceName(serviceSuggestions[0] || '');
    setProfessionalName(activeUser?.name || activeCompany.users[0]?.name || '');
    setFormDate(selectedDate);
    setFormTimeSlot(slot || schedulingConfig.timeSlots[0] || '08:00');
    setFormStatus('agendado');
    setFormNotes('');
    setSendWhatsAppOnSave(false);
    setAppointmentModalOpen(true);
  };

  // Open Modal to Edit existing Appointment
  const openEditAppointmentModal = (appt: AppointmentItem) => {
    setEditingAppointment(appt);
    setSelectedContactId(appt.contactId || '');
    setClientName(appt.clientName);
    setClientPhone(appt.clientPhone);
    setServiceName(appt.serviceName);
    setProfessionalName(appt.professionalName);
    setFormDate(appt.date);
    setFormTimeSlot(appt.timeSlot);
    setFormStatus(appt.status);
    setFormNotes(appt.notes || '');
    setSendWhatsAppOnSave(false);
    setAppointmentModalOpen(true);
  };

  const handleSelectExistingContact = (contactId: string) => {
    setSelectedContactId(contactId);
    if (!contactId) return;
    const found = activeCompany.contacts.find((c) => c.id === contactId);
    if (found) {
      setClientName(found.name);
      setClientPhone(found.phone);
    }
  };

  const handleSendWhatsAppConfirmation = async (appt: AppointmentItem) => {
    const cleanPhone = (appt.clientPhone || '').replace(/\D/g, '');
    if (cleanPhone.length < 10) {
      showToast('Informe um telefone WhatsApp válido com DDD para enviar a confirmação.', 'warning');
      return;
    }
    setSendingWaId(appt.id);
    const attendantPrefix = activeUser?.name ? `*${activeUser.name}:*\n` : '';
    const msg = `${attendantPrefix}Olá, *${appt.clientName}*! 👋\n\nConfirmamos seu agendamento em *${activeCompany.name}*:\n📅 *Data:* ${formatDateBr(appt.date)}\n⏰ *Horário:* ${appt.timeSlot}\n✨ *Serviço:* ${appt.serviceName}\n👤 *Profissional:* ${appt.professionalName}\n\nQualquer dúvida ou se precisar reagendar, estamos à disposição por aqui!`;
    try {
      const res = await sendWhatsAppMessage(cleanPhone, msg);
      if (res.ok) {
        showToast(`Confirmação enviada via WhatsApp para ${appt.clientName}!`, 'success');
      } else {
        showToast(
          res.error || 'Não foi possível enviar via WhatsApp. Verifique se o WhatsApp está conectado.',
          'warning'
        );
      }
    } catch {
      showToast('Erro ao enviar confirmação no WhatsApp.', 'warning');
    } finally {
      setSendingWaId(null);
    }
  };

  const handleSaveAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientName.trim()) {
      showToast('Informe o nome do cliente para o agendamento.', 'warning');
      return;
    }
    if (!serviceName.trim()) {
      showToast('Informe o serviço ou procedimento.', 'warning');
      return;
    }
    if (!formDate || !formTimeSlot) {
      showToast('Selecione o dia e o horário do agendamento.', 'warning');
      return;
    }

    const savedItem: AppointmentItem = editingAppointment
      ? {
          ...editingAppointment,
          contactId: selectedContactId || undefined,
          clientName: clientName.trim(),
          clientPhone: clientPhone.trim(),
          serviceName: serviceName.trim(),
          professionalName: professionalName.trim() || 'Atendimento Geral',
          date: formDate,
          timeSlot: formTimeSlot,
          status: formStatus,
          notes: formNotes.trim() || undefined,
          updatedAt: new Date().toISOString(),
        }
      : {
          id: `ag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          contactId: selectedContactId || undefined,
          clientName: clientName.trim(),
          clientPhone: clientPhone.trim(),
          serviceName: serviceName.trim(),
          professionalName: professionalName.trim() || 'Atendimento Geral',
          date: formDate,
          timeSlot: formTimeSlot,
          status: formStatus,
          notes: formNotes.trim() || undefined,
          createdAt: new Date().toISOString(),
        };

    updateCompany((prev) => {
      const currentList = Array.isArray(prev.appointments) ? prev.appointments : [];
      const nextList = editingAppointment
        ? currentList.map((a) => (a.id === editingAppointment.id ? savedItem : a))
        : [...currentList, savedItem];

      // If user booked a custom timeSlot not yet in timeSlots, keep it sorted
      const currentSlots =
        prev.schedulingConfig?.timeSlots || DEFAULT_SCHEDULING_CONFIG.timeSlots;
      const nextSlots = currentSlots.includes(formTimeSlot)
        ? currentSlots
        : [...currentSlots, formTimeSlot].sort();

      return {
        ...prev,
        appointments: nextList,
        schedulingConfig: {
          ...(prev.schedulingConfig || DEFAULT_SCHEDULING_CONFIG),
          timeSlots: nextSlots,
        },
      };
    });

    setSelectedDate(formDate);
    setAppointmentModalOpen(false);
    logAudit(
      editingAppointment
        ? `Editou agendamento de ${savedItem.clientName} (${formatDateBr(savedItem.date)} às ${savedItem.timeSlot})`
        : `Cadastrou agendamento para ${savedItem.clientName} (${formatDateBr(savedItem.date)} às ${savedItem.timeSlot})`,
      savedItem.serviceName
    );
    showToast(
      editingAppointment
        ? 'Agendamento atualizado com sucesso!'
        : `Agendamento cadastrado para ${formatDateBr(savedItem.date)} às ${savedItem.timeSlot}!`,
      'success'
    );

    if (sendWhatsAppOnSave && savedItem.clientPhone.replace(/\D/g, '').length >= 10) {
      await handleSendWhatsAppConfirmation(savedItem);
    }
  };

  const handleQuickStatusChange = (appt: AppointmentItem, nextStatus: AppointmentStatus) => {
    updateCompany((prev) => ({
      ...prev,
      appointments: (prev.appointments || []).map((a) =>
        a.id === appt.id ? { ...a, status: nextStatus, updatedAt: new Date().toISOString() } : a
      ),
    }));
    showToast(`Status alterado para "${STATUS_META[nextStatus].label}".`, 'info');
  };

  const handleConfirmDeleteAppointment = () => {
    if (!appointmentToDelete) return;
    const target = appointmentToDelete;
    updateCompany((prev) => ({
      ...prev,
      appointments: (prev.appointments || []).filter((a) => a.id !== target.id),
    }));
    setAppointmentToDelete(null);
    logAudit(
      `Excluiu agendamento de ${target.clientName} (${formatDateBr(target.date)} às ${target.timeSlot})`,
      target.serviceName
    );
    showToast('Agendamento excluído com sucesso.', 'info');
  };

  // --- Manage Operating Hours, Days & Time Slots (Cadastrar, Editar e Excluir com confirmação) ---
  const openScheduleConfigModal = () => {
    setCfgStartTime(schedulingConfig.startTime || '08:00');
    setCfgEndTime(schedulingConfig.endTime || '18:00');
    setCfgInterval(schedulingConfig.slotIntervalMinutes || 60);
    setCfgActiveDays([...schedulingConfig.activeDays]);
    setCfgTimeSlots([...schedulingConfig.timeSlots].sort());
    setCfgServices(getCompanyBookingServices(activeCompany));
    setCfgProfessionals(getCompanyBookingProfessionals(activeCompany));
    setCfgPublicWelcome(schedulingConfig.publicWelcomeMessage || '');
    setNewServiceInput('');
    setNewProfessionalInput('');
    setNewSlotInput('');
    setEditingSlotOriginal(null);
    setEditingSlotValue('');
    setSlotToDeleteConfirm(null);
    setScheduleConfigModalOpen(true);
  };

  const handleCopyBookingLink = async () => {
    try {
      await navigator.clipboard.writeText(publicBookingUrl);
      setCopiedBookingLink(true);
      showToast('Link de agendamento copiado! Envie para seus clientes no WhatsApp ou Instagram.', 'success');
      window.setTimeout(() => setCopiedBookingLink(false), 2500);
    } catch {
      showToast('Não foi possível copiar automaticamente. Selecione o link manualmente.', 'warning');
    }
  };

  const handleToggleActiveDay = (dayIndex: number) => {
    setCfgActiveDays((prev) =>
      prev.includes(dayIndex)
        ? prev.filter((d) => d !== dayIndex)
        : [...prev, dayIndex].sort()
    );
  };

  const handleRegenerateSlotsFromRange = () => {
    const generated = buildTimeSlotsRange(cfgStartTime, cfgEndTime, cfgInterval);
    setCfgTimeSlots(generated);
    showToast(
      `Grade recalculada das ${cfgStartTime} às ${cfgEndTime} (${generated.length} horários).`,
      'info'
    );
  };

  const handleAddTimeSlot = () => {
    const cleaned = newSlotInput.trim();
    if (!/^\d{2}:\d{2}$/.test(cleaned)) {
      showToast('Informe um horário válido no formato HH:mm (ex: 08:30).', 'warning');
      return;
    }
    if (cfgTimeSlots.includes(cleaned)) {
      showToast(`O horário ${cleaned} já está cadastrado na grade.`, 'warning');
      return;
    }
    const next = [...cfgTimeSlots, cleaned].sort();
    setCfgTimeSlots(next);
    setNewSlotInput('');
    showToast(`Horário ${cleaned} adicionado à grade!`, 'success');
  };

  const handleStartEditSlot = (slot: string) => {
    setEditingSlotOriginal(slot);
    setEditingSlotValue(slot);
  };

  const handleSaveEditedSlot = () => {
    if (!editingSlotOriginal) return;
    const cleaned = editingSlotValue.trim();
    if (!/^\d{2}:\d{2}$/.test(cleaned)) {
      showToast('Informe um horário válido no formato HH:mm.', 'warning');
      return;
    }
    if (cleaned !== editingSlotOriginal && cfgTimeSlots.includes(cleaned)) {
      showToast(`O horário ${cleaned} já existe na grade.`, 'warning');
      return;
    }
    const next = cfgTimeSlots
      .map((s) => (s === editingSlotOriginal ? cleaned : s))
      .sort();
    setCfgTimeSlots(next);

    // Also update existing appointments that used the old slot name if changed
    if (cleaned !== editingSlotOriginal) {
      const oldSlot = editingSlotOriginal;
      updateCompany((prev) => ({
        ...prev,
        appointments: (prev.appointments || []).map((a) =>
          a.timeSlot === oldSlot ? { ...a, timeSlot: cleaned } : a
        ),
      }));
    }

    setEditingSlotOriginal(null);
    setEditingSlotValue('');
    showToast(`Horário atualizado para ${cleaned}!`, 'success');
  };

  const handleConfirmDeleteSlot = () => {
    if (!slotToDeleteConfirm) return;
    const target = slotToDeleteConfirm;
    const next = cfgTimeSlots.filter((s) => s !== target);
    setCfgTimeSlots(next);
    setSlotToDeleteConfirm(null);
    showToast(`Horário ${target} excluído da grade.`, 'info');
  };

  const handleSaveScheduleConfig = () => {
    if (cfgActiveDays.length === 0) {
      showToast('Selecione pelo menos um dia da semana de funcionamento.', 'warning');
      return;
    }
    if (cfgTimeSlots.length === 0) {
      showToast('Mantenha pelo menos um horário disponível na grade.', 'warning');
      return;
    }
    const sortedSlots = [...cfgTimeSlots].sort();
    const cleanedServices = cfgServices
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const cleanedProfessionals = cfgProfessionals
      .map((p) => p.trim())
      .filter((p) => p.length > 0);

    const nextConfig: SchedulingConfig = {
      enabled: true,
      startTime: sortedSlots[0] || cfgStartTime || '08:00',
      endTime: sortedSlots[sortedSlots.length - 1] || cfgEndTime || '18:00',
      slotIntervalMinutes: cfgInterval,
      activeDays: [...cfgActiveDays].sort(),
      timeSlots: sortedSlots,
      services: cleanedServices.length > 0 ? cleanedServices : undefined,
      professionals: cleanedProfessionals.length > 0 ? cleanedProfessionals : undefined,
      publicWelcomeMessage: cfgPublicWelcome.trim() || undefined,
      bookingTriggerKeywords: schedulingConfig.bookingTriggerKeywords,
    };

    updateCompany((prev) => ({
      ...prev,
      hasScheduling: true,
      schedulingConfig: nextConfig,
    }));

    setScheduleConfigModalOpen(false);
    logAudit(
      `Atualizou grade de horários de agendamento (${nextConfig.startTime} às ${nextConfig.endTime})`,
      'Agendamentos'
    );
    showToast('Dias e horários de agendamento salvos com sucesso!', 'success');
  };

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white border border-slate-200/80 rounded-2xl p-5 shadow-2xs">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
            <Calendar className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-display font-bold text-lg sm:text-xl text-slate-900">
                Agenda por Dia e Horário
              </h1>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold bg-sky-50 text-sky-700 border border-sky-200">
                <Clock className="w-3.5 h-3.5" />
                {schedulingConfig.startTime} às {schedulingConfig.endTime}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Gerencie agendamentos de clientes, personalize dias de atendimento e cadastre, edite ou exclua horários da grade.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={openScheduleConfigModal}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold transition-colors"
          >
            <Settings2 className="w-4 h-4 text-sky-600" />
            Alterar Dias e Horários ({schedulingConfig.timeSlots.length})
          </button>

          <button
            type="button"
            onClick={() => openCreateAppointmentModal()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs sm:text-sm font-semibold shadow-sm transition-colors"
          >
            <Plus className="w-4 h-4" />
            Novo Agendamento
          </button>
        </div>
      </div>

      {/* Canais de Autoagendamento (exibido apenas quando habilitado no plano da empresa) */}
      {(companyFeatures.whatsappSelfBooking || companyFeatures.publicBookingLink) && (
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">
          {companyFeatures.whatsappSelfBooking && (
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <MessageSquare className="w-5 h-5" />
              </div>
              <div className="min-w-0 space-y-1">
                <div className="text-sm font-bold text-slate-900">
                  Autoagendamento pelo WhatsApp ativo
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Quando um cliente enviar <strong>&ldquo;agendar&rdquo;</strong> ou{' '}
                  <strong>&ldquo;marcar horário&rdquo;</strong> no WhatsApp, o sistema mostra os serviços, profissionais, dias e horários livres automaticamente e registra na agenda.
                </p>
              </div>
            </div>
          )}

          {companyFeatures.publicBookingLink && (
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                <Link2 className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <div>
                  <div className="text-sm font-bold text-slate-900">
                    Link exclusivo de agendamento online
                  </div>
                  <p className="text-xs text-slate-600">
                    Compartilhe na bio do Instagram ou no WhatsApp para o cliente agendar pelo celular.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 truncate font-mono">
                    {publicBookingUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyBookingLink()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                  >
                    {copiedBookingLink ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Copiado
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copiar link
                      </>
                    )}
                  </button>
                  <a
                    href={publicBookingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Abrir página
                  </a>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* KPIs do Dia Selecionado */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4">
          <div className="text-xs text-slate-500 font-medium">Total no Dia</div>
          <div className="font-display text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {dayStats.total}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            {formatDateBr(selectedDate)}
          </div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4">
          <div className="text-xs text-slate-500 font-medium">Horários Livres</div>
          <div className="font-display text-2xl font-bold text-sky-600 mt-1 tabular-nums">
            {dayStats.freeSlots}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            de {schedulingConfig.timeSlots.length} horários na grade
          </div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4">
          <div className="text-xs text-slate-500 font-medium">Confirmados</div>
          <div className="font-display text-2xl font-bold text-emerald-600 mt-1 tabular-nums">
            {dayStats.confirmed}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Presença confirmada</div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4">
          <div className="text-xs text-slate-500 font-medium">Concluídos</div>
          <div className="font-display text-2xl font-bold text-[#6D28D9] mt-1 tabular-nums">
            {dayStats.concluded}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Atendimentos realizados</div>
        </div>

        <div className="col-span-2 sm:col-span-1 bg-white border border-slate-200/80 rounded-2xl p-4">
          <div className="text-xs text-slate-500 font-medium">Cancelados</div>
          <div className="font-display text-2xl font-bold text-red-600 mt-1 tabular-nums">
            {dayStats.cancelled}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Horários liberados</div>
        </div>
      </div>

      {/* Date Navigation & Quick 7-Day Selector */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setSelectedDate((prev) => addDaysIso(prev, -1))}
              className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700"
              title="Dia anterior"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <input
              type="date"
              value={selectedDate}
              onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs sm:text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25"
            />

            <button
              type="button"
              onClick={() => setSelectedDate((prev) => addDaysIso(prev, 1))}
              className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700"
              title="Próximo dia"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setSelectedDate(getTodayIso())}
              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
            >
              Hoje
            </button>

            <div className="text-xs sm:text-sm font-bold text-slate-800 pl-1">
              {selectedDayMeta.label}, {formatDateBr(selectedDate)}
            </div>

            {!isSelectedDayActive && (
              <span className="px-2.5 py-0.5 rounded-md text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                Dia configurado como fechado
              </span>
            )}
          </div>

          {/* Search & Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar cliente, serviço, telefone..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-[#F8F9FB] text-xs focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/20"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'todos' | AppointmentStatus)}
              className="rounded-xl border border-slate-200 bg-[#F8F9FB] px-2.5 py-1.5 text-xs font-semibold text-slate-700"
            >
              <option value="todos">Todos os status</option>
              <option value="agendado">Agendados</option>
              <option value="confirmado">Confirmados</option>
              <option value="concluido">Concluídos</option>
              <option value="cancelado">Cancelados</option>
            </select>

            {professionalsList.length > 0 && (
              <select
                value={professionalFilter}
                onChange={(e) => setProfessionalFilter(e.target.value)}
                className="rounded-xl border border-slate-200 bg-[#F8F9FB] px-2.5 py-1.5 text-xs font-semibold text-slate-700"
              >
                <option value="todos">Todos os profissionais</option>
                {professionalsList.map((prof) => (
                  <option key={prof} value={prof}>
                    {prof}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* 7-Day Strip */}
        <div className="overflow-x-auto pb-1 -mx-1 px-1">
        <div className="grid grid-cols-7 gap-2 pt-1 min-w-[540px] sm:min-w-0">
          {weekDaysStrip.map((d) => {
            const isSelected = d.iso === selectedDate;
            const isToday = d.iso === getTodayIso();
            return (
              <button
                key={d.iso}
                type="button"
                onClick={() => setSelectedDate(d.iso)}
                className={`rounded-xl p-2.5 border text-left transition-all flex flex-col justify-between ${
                  isSelected
                    ? 'bg-[#6D28D9] text-white border-[#6D28D9] shadow-sm'
                    : d.isActiveDay
                    ? 'bg-[#F8F9FB] hover:bg-slate-100 text-slate-800 border-slate-200/80'
                    : 'bg-slate-50 text-slate-400 border-slate-200/50 opacity-75'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-semibold">
                  <span>{d.shortLabel}</span>
                  {isToday && (
                    <span
                      className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${
                        isSelected
                          ? 'bg-white/20 text-white'
                          : 'bg-purple-100 text-[#6D28D9]'
                      }`}
                    >
                      HOJE
                    </span>
                  )}
                </div>
                <div className="font-display font-bold text-base sm:text-lg mt-0.5 tabular-nums">
                  {d.dayNum}/{d.monthNum}
                </div>
                <div
                  className={`text-[10px] font-semibold mt-1 ${
                    isSelected
                      ? 'text-purple-100'
                      : d.count > 0
                      ? 'text-sky-700'
                      : 'text-slate-400'
                  }`}
                >
                  {d.count > 0 ? `${d.count} agendado(s)` : d.isActiveDay ? 'Livre' : 'Fechado'}
                </div>
              </button>
            );
          })}
        </div>
        </div>
      </div>

      {/* Grade de Horários do Dia (08:00 às 18:00 ou personalizada) */}
      <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-2xs">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-[#F8F9FB]">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-sky-600" />
            <h2 className="font-display font-bold text-sm sm:text-base text-slate-900">
              Grade de Horários — {formatDateBr(selectedDate)} ({selectedDayMeta.label})
            </h2>
          </div>
          <button
            type="button"
            onClick={openScheduleConfigModal}
            className="text-xs font-semibold text-[#6D28D9] hover:underline inline-flex items-center gap-1"
          >
            <Edit3 className="w-3.5 h-3.5" />
            Cadastrar, editar ou excluir horários
          </button>
        </div>

        <div className="divide-y divide-slate-100">
          {effectiveDaySlots.map((slot) => {
            const slotAppointments = dayAppointments.filter((a) => a.timeSlot === slot);
            const hasActiveAppt = slotAppointments.some((a) => a.status !== 'cancelado');

            return (
              <div
                key={slot}
                className={`p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 transition-colors ${
                  hasActiveAppt ? 'bg-sky-50/25' : 'hover:bg-slate-50/70'
                }`}
              >
                {/* Left: Time Slot Badge */}
                <div className="flex items-center gap-3 shrink-0 md:w-44">
                  <div
                    className={`px-3 py-2 rounded-xl font-mono font-bold text-sm border tabular-nums flex items-center gap-1.5 ${
                      hasActiveAppt
                        ? 'bg-sky-600 text-white border-sky-600 shadow-2xs'
                        : 'bg-[#F8F9FB] text-slate-800 border-slate-200'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    {slot}
                  </div>
                  <span
                    className={`text-xs font-semibold ${
                      hasActiveAppt ? 'text-sky-700' : 'text-emerald-600'
                    }`}
                  >
                    {hasActiveAppt
                      ? `${slotAppointments.length} agendamento(s)`
                      : 'Horário Livre'}
                  </span>
                </div>

                {/* Middle: Appointments in this slot */}
                <div className="flex-1 space-y-2.5">
                  {slotAppointments.length === 0 ? (
                    <div className="text-xs text-slate-400 italic">
                      Nenhum cliente agendado para {slot}.
                    </div>
                  ) : (
                    slotAppointments.map((appt) => {
                      const stMeta = STATUS_META[appt.status] || STATUS_META.agendado;
                      return (
                        <div
                          key={appt.id}
                          className="bg-white border border-slate-200/90 rounded-xl p-3.5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-display font-bold text-sm text-slate-900">
                                {appt.clientName}
                              </span>
                              {appt.clientPhone && (
                                <span className="font-mono text-xs text-slate-500">
                                  ({appt.clientPhone})
                                </span>
                              )}
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${stMeta.badgeClass}`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${stMeta.dotClass}`} />
                                {stMeta.label}
                              </span>
                              {appt.source === 'whatsapp_bot' && (
                                <span className="text-[11px] text-emerald-700 font-medium">
                                  · Autoagendamento WhatsApp
                                </span>
                              )}
                              {appt.source === 'public_link' && (
                                <span className="text-[11px] text-teal-700 font-medium">
                                  · Link Online
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-3 flex-wrap text-xs text-slate-600">
                              <span className="inline-flex items-center gap-1 font-semibold text-[#6D28D9]">
                                <Sparkles className="w-3.5 h-3.5" />
                                {appt.serviceName}
                              </span>
                              <span className="inline-flex items-center gap-1 text-slate-500">
                                <UserCheck className="w-3.5 h-3.5" />
                                Profissional: <strong>{appt.professionalName}</strong>
                              </span>
                            </div>

                            {appt.notes && (
                              <div className="text-[11px] text-slate-500 bg-slate-50 px-2.5 py-1 rounded-lg border border-slate-100 mt-1">
                                Obs: {appt.notes}
                              </div>
                            )}
                          </div>

                          {/* Appointment Actions: Status, WhatsApp, Edit, Delete with Confirmation */}
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <select
                              value={appt.status}
                              onChange={(e) =>
                                handleQuickStatusChange(
                                  appt,
                                  e.target.value as AppointmentStatus
                                )
                              }
                              className="rounded-lg border border-slate-200 bg-[#F8F9FB] px-2 py-1 text-xs font-semibold text-slate-700"
                              title="Alterar status do agendamento"
                            >
                              <option value="agendado">Agendado</option>
                              <option value="confirmado">Confirmado</option>
                              <option value="concluido">Concluído</option>
                              <option value="cancelado">Cancelado</option>
                            </select>

                            {appt.clientPhone && (
                              <button
                                type="button"
                                disabled={sendingWaId === appt.id}
                                onClick={() => void handleSendWhatsAppConfirmation(appt)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold"
                                title="Enviar lembrete/confirmação no WhatsApp"
                              >
                                <Send className="w-3.5 h-3.5" />
                                WhatsApp
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => openEditAppointmentModal(appt)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                              title="Editar agendamento"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              Editar
                            </button>

                            <button
                              type="button"
                              onClick={() => setAppointmentToDelete(appt)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold"
                              title="Excluir agendamento com confirmação"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Excluir
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Right: Quick Book at this Slot */}
                <div className="shrink-0">
                  <button
                    type="button"
                    onClick={() => openCreateAppointmentModal(slot)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-purple-200 bg-purple-50 hover:bg-purple-100 text-[#6D28D9] text-xs font-semibold transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Agendar às {slot}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Modal 1: Cadastrar / Editar Agendamento */}
      {appointmentModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl p-6 space-y-5 my-8 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-purple-100 text-[#6D28D9] flex items-center justify-center">
                  <Calendar className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-base text-slate-900">
                    {editingAppointment ? 'Editar Agendamento' : 'Novo Agendamento por Dia e Horário'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Preencha os dados do cliente, serviço, profissional, data e horário.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAppointmentModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveAppointment(e)} className="space-y-4">
              {/* Selecionar Contato Existente (opcional) */}
              {activeCompany.contacts.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Vincular a um cliente já cadastrado (opcional)
                  </label>
                  <select
                    value={selectedContactId}
                    onChange={(e) => handleSelectExistingContact(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25"
                  >
                    <option value="">-- Digitar novo cliente manualmente --</option>
                    {activeCompany.contacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.phone})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nome do Cliente *
                  </label>
                  <input
                    type="text"
                    required
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="Ex: Mariana Costa"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    WhatsApp / Telefone (com DDD)
                  </label>
                  <input
                    type="text"
                    value={clientPhone}
                    onChange={(e) => setClientPhone(e.target.value)}
                    placeholder="Ex: (34) 99999-0000"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Serviço / Procedimento *
                  </label>
                  <input
                    type="text"
                    required
                    value={serviceName}
                    onChange={(e) => setServiceName(e.target.value)}
                    placeholder="Ex: Limpeza de Pele, Avaliação Física, Corte + Barba..."
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25"
                  />
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    <span className="text-[11px] text-slate-400">Sugestões rápidas:</span>
                    {serviceSuggestions.map((sug) => (
                      <button
                        key={sug}
                        type="button"
                        onClick={() => setServiceName(sug)}
                        className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-purple-100 hover:text-[#6D28D9] text-slate-600 text-[11px] font-medium transition-colors"
                      >
                        {sug}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Data do Agendamento *
                  </label>
                  <input
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Horário *
                  </label>
                  <select
                    value={formTimeSlot}
                    onChange={(e) => setFormTimeSlot(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25"
                  >
                    {schedulingConfig.timeSlots.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                      </option>
                    ))}
                    {!schedulingConfig.timeSlots.includes(formTimeSlot) && formTimeSlot && (
                      <option value={formTimeSlot}>{formTimeSlot}</option>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Profissional / Responsável
                  </label>
                  <input
                    type="text"
                    value={professionalName}
                    onChange={(e) => setProfessionalName(e.target.value)}
                    placeholder="Nome do profissional"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Status do Agendamento
                  </label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as AppointmentStatus)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25"
                  >
                    <option value="agendado">Agendado</option>
                    <option value="confirmado">Confirmado</option>
                    <option value="concluido">Concluído</option>
                    <option value="cancelado">Cancelado</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Observações (opcional)
                  </label>
                  <textarea
                    rows={2}
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    placeholder="Detalhes do procedimento, preferências do cliente..."
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2.5 p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendWhatsAppOnSave}
                  onChange={(e) => setSendWhatsAppOnSave(e.target.checked)}
                  className="rounded text-emerald-600 focus:ring-emerald-500"
                />
                <span className="text-xs font-semibold text-emerald-900">
                  Enviar mensagem automática de confirmação no WhatsApp do cliente ao salvar
                </span>
              </label>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setAppointmentModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs sm:text-sm font-semibold shadow-sm"
                >
                  <Check className="w-4 h-4" />
                  {editingAppointment ? 'Salvar Alterações' : 'Confirmar Agendamento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Confirmação de Exclusão de Agendamento */}
      {appointmentToDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-red-200 w-full max-w-md p-6 space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-100 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  Confirmar exclusão do agendamento?
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Tem certeza que deseja excluir o agendamento de{' '}
                  <strong>{appointmentToDelete.clientName}</strong> ({appointmentToDelete.serviceName}) no dia{' '}
                  <strong>{formatDateBr(appointmentToDelete.date)}</strong> às{' '}
                  <strong>{appointmentToDelete.timeSlot}</strong>?
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setAppointmentToDelete(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteAppointment}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Sim, Excluir Agendamento
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: Alterar Horários (08:00 às 18:00), Dias de Funcionamento e Cadastrar/Editar/Excluir Horários com Confirmação */}
      {scheduleConfigModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl p-6 space-y-5 my-8 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center">
                  <Clock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-base text-slate-900">
                    Configurar Dias e Horários de Agendamento
                  </h3>
                  <p className="text-xs text-slate-500">
                    Padrão das 08:00 às 18:00. Altere os dias ativos ou cadastre, edite e exclua horários individualmente.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setScheduleConfigModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 1. Dias de Atendimento */}
            <div className="space-y-2">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                1. Dias da Semana com Agendamento Ativo
              </label>
              <div className="flex flex-wrap gap-2">
                {WEEKDAY_LABELS.map((day) => {
                  const active = cfgActiveDays.includes(day.index);
                  return (
                    <button
                      key={day.index}
                      type="button"
                      onClick={() => handleToggleActiveDay(day.index)}
                      className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-all ${
                        active
                          ? 'bg-sky-600 text-white border-sky-600 shadow-2xs'
                          : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {day.full}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Intervalo Padrão (Início 08:00 / Fim 18:00) */}
            <div className="space-y-2.5 pt-3 border-t border-slate-100">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                2. Horário Inicial e Final (Gerador Rápido de Grade)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end bg-[#F8F9FB] p-3.5 rounded-xl border border-slate-200/80">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Início do Expediente
                  </label>
                  <input
                    type="time"
                    value={cfgStartTime}
                    onChange={(e) => setCfgStartTime(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Fim do Expediente
                  </label>
                  <input
                    type="time"
                    value={cfgEndTime}
                    onChange={(e) => setCfgEndTime(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Intervalo
                  </label>
                  <select
                    value={cfgInterval}
                    onChange={(e) => setCfgInterval(Number(e.target.value) === 30 ? 30 : 60)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                  >
                    <option value={60}>De 1 em 1 hora (60 min)</option>
                    <option value={30}>De 30 em 30 min</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={handleRegenerateSlotsFromRange}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Gerar Horários
                </button>
              </div>
            </div>

            {/* 3. Cadastrar, Editar e Excluir Horários Individualmente (com confirmação) */}
            <div className="space-y-3 pt-3 border-t border-slate-100">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                  3. Horários Cadastrados ({cfgTimeSlots.length}) — Cadastrar, Editar ou Excluir
                </label>

                <div className="flex items-center gap-1.5">
                  <input
                    type="time"
                    value={newSlotInput}
                    onChange={(e) => setNewSlotInput(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-mono font-semibold"
                  />
                  <button
                    type="button"
                    onClick={handleAddTimeSlot}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Cadastrar Horário
                  </button>
                </div>
              </div>

              {/* Confirmação de Exclusão de Horário */}
              {slotToDeleteConfirm && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs text-red-900">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                    <span>
                      Confirma a exclusão do horário <strong>{slotToDeleteConfirm}</strong> da grade de atendimento?
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSlotToDeleteConfirm(null)}
                      className="px-3 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmDeleteSlot}
                      className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                    >
                      Confirmar Exclusão
                    </button>
                  </div>
                </div>
              )}

              <div className="max-h-60 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-2 p-2 rounded-xl border border-slate-200 bg-[#F8F9FB]">
                {cfgTimeSlots.map((slot) => {
                  const isEditingThis = editingSlotOriginal === slot;
                  return (
                    <div
                      key={slot}
                      className="bg-white border border-slate-200/90 rounded-xl px-3 py-2 flex items-center justify-between gap-2"
                    >
                      {isEditingThis ? (
                        <div className="flex items-center gap-1 w-full">
                          <input
                            type="time"
                            value={editingSlotValue}
                            onChange={(e) => setEditingSlotValue(e.target.value)}
                            className="w-24 rounded border border-purple-300 px-1.5 py-0.5 text-xs font-mono font-bold"
                          />
                          <button
                            type="button"
                            onClick={handleSaveEditedSlot}
                            className="p-1 rounded bg-emerald-600 text-white"
                            title="Salvar horário"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingSlotOriginal(null)}
                            className="p-1 rounded bg-slate-200 text-slate-700"
                            title="Cancelar edição"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <span className="font-mono font-bold text-xs sm:text-sm text-slate-800">
                            {slot}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleStartEditSlot(slot)}
                              className="p-1 rounded-lg text-slate-400 hover:text-[#6D28D9] hover:bg-purple-50"
                              title={`Editar horário ${slot}`}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setSlotToDeleteConfirm(slot)}
                              className="p-1 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                              title={`Excluir horário ${slot}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Seção 4: Serviços, Profissionais e Texto do Autoagendamento */}
            {(companyFeatures.whatsappSelfBooking || companyFeatures.publicBookingLink) && (
              <div className="space-y-4 pt-3 border-t border-slate-100">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  4. Catálogo do Autoagendamento (WhatsApp e Link Online)
                </div>

                {/* Serviços */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Serviços disponíveis para o cliente escolher ({cfgServices.length})
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newServiceInput}
                      onChange={(e) => setNewServiceInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const clean = newServiceInput.trim();
                          if (clean && !cfgServices.includes(clean)) {
                            setCfgServices((prev) => [...prev, clean]);
                            setNewServiceInput('');
                          }
                        }
                      }}
                      placeholder="Ex: Corte Degradê, Barba, Combo Corte + Barba..."
                      className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const clean = newServiceInput.trim();
                        if (!clean) return;
                        if (!cfgServices.includes(clean)) {
                          setCfgServices((prev) => [...prev, clean]);
                        }
                        setNewServiceInput('');
                      }}
                      className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      Adicionar
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {cfgServices.map((srv) => (
                      <span
                        key={srv}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 text-xs font-medium"
                      >
                        {srv}
                        <button
                          type="button"
                          onClick={() =>
                            setCfgServices((prev) => prev.filter((item) => item !== srv))
                          }
                          className="text-slate-400 hover:text-red-600"
                          aria-label={`Remover ${srv}`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>

                {/* Profissionais */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Profissionais / Barbeiros disponíveis ({cfgProfessionals.length})
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newProfessionalInput}
                      onChange={(e) => setNewProfessionalInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const clean = newProfessionalInput.trim();
                          if (clean && !cfgProfessionals.includes(clean)) {
                            setCfgProfessionals((prev) => [...prev, clean]);
                            setNewProfessionalInput('');
                          }
                        }
                      }}
                      placeholder="Ex: Lucas Barbeiro, Rafael..."
                      className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const clean = newProfessionalInput.trim();
                        if (!clean) return;
                        if (!cfgProfessionals.includes(clean)) {
                          setCfgProfessionals((prev) => [...prev, clean]);
                        }
                        setNewProfessionalInput('');
                      }}
                      className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      Adicionar
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {cfgProfessionals.map((prof) => (
                      <span
                        key={prof}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 text-xs font-medium"
                      >
                        {prof}
                        <button
                          type="button"
                          onClick={() =>
                            setCfgProfessionals((prev) => prev.filter((item) => item !== prof))
                          }
                          className="text-slate-400 hover:text-red-600"
                          aria-label={`Remover ${prof}`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>

                {companyFeatures.publicBookingLink && (
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-700">
                      Mensagem de boas-vindas no link online (opcional)
                    </label>
                    <input
                      type="text"
                      maxLength={300}
                      value={cfgPublicWelcome}
                      onChange={(e) => setCfgPublicWelcome(e.target.value)}
                      placeholder="Ex: Escolha seu corte ou barba e garanta seu horário na barbearia."
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setScheduleConfigModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveScheduleConfig}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs sm:text-sm font-semibold shadow-sm"
              >
                <CheckCircle2 className="w-4 h-4" />
                Salvar Configurações da Agenda
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  Phone,
  RefreshCw,
  Scissors,
  User,
} from 'lucide-react';
import {
  ANY_PROFESSIONAL_LABEL,
  addDaysToIsoDate,
  formatIsoDateBr,
  getAvailableSlotsForDate,
  getTodayIsoDate,
  getWeekdayMeta,
} from '../utils/schedulingHelpers';
import type { SchedulingConfig } from '../types/crm';

interface PublicBookingPayload {
  ok: boolean;
  error?: string;
  company?: {
    id: string;
    name: string;
    niche: string;
    logoUrl?: string;
  };
  scheduling?: {
    startTime: string;
    endTime: string;
    slotIntervalMinutes: 30 | 60;
    activeDays: number[];
    timeSlots: string[];
    services: string[];
    professionals: string[];
    publicWelcomeMessage?: string;
  };
  occupiedSlots?: Array<{
    date: string;
    timeSlot: string;
    professionalName: string;
  }>;
  hasWhatsAppConnected?: boolean;
}

interface ConfirmedBookingSummary {
  id: string;
  companyName: string;
  clientName: string;
  clientPhone: string;
  serviceName: string;
  professionalName: string;
  date: string;
  timeSlot: string;
  whatsappConfirmationSent: boolean;
}

function maskPhoneInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

export const PublicBookingScreen: React.FC<{ companyId: string }> = ({ companyId }) => {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [data, setData] = useState<PublicBookingPayload | null>(null);

  const [selectedService, setSelectedService] = useState<string>('');
  const [selectedProfessional, setSelectedProfessional] = useState<string>(
    ANY_PROFESSIONAL_LABEL
  );
  const [dateOffsetStart, setDateOffsetStart] = useState(0);
  const [selectedDate, setSelectedDate] = useState<string>(getTodayIsoDate);
  const [selectedTimeSlot, setSelectedTimeSlot] = useState<string>('');

  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<ConfirmedBookingSummary | null>(null);

  const fetchBookingData = useCallback(
    async (preserveSelection = false) => {
      if (!preserveSelection) setLoading(true);
      setLoadError(null);
      try {
        const res = await fetch(
          `/api/public/booking/${encodeURIComponent(companyId)}`,
          { cache: 'no-store' }
        );
        const json = (await res.json().catch(() => ({}))) as PublicBookingPayload;
        if (!res.ok || !json.ok || !json.company || !json.scheduling) {
          setLoadError(
            json.error ||
              'Este link de agendamento não está disponível no momento.'
          );
          setData(null);
          return;
        }
        setData(json);

        if (!preserveSelection) {
          if (json.scheduling.services.length > 0) {
            setSelectedService(json.scheduling.services[0]);
          }
          if (json.scheduling.professionals.length === 1) {
            setSelectedProfessional(json.scheduling.professionals[0]);
          } else {
            setSelectedProfessional(ANY_PROFESSIONAL_LABEL);
          }

          // Pick the first active date with available slots
          const todayIso = getTodayIsoDate();
          const cfg: SchedulingConfig = {
            enabled: true,
            startTime: json.scheduling.startTime,
            endTime: json.scheduling.endTime,
            slotIntervalMinutes: json.scheduling.slotIntervalMinutes,
            activeDays: json.scheduling.activeDays,
            timeSlots: json.scheduling.timeSlots,
          };
          const occupied = json.occupiedSlots || [];
          const profList = json.scheduling.professionals;
          let firstAvailableIso = todayIso;
          for (let i = 0; i <= 21; i += 1) {
            const candidate = addDaysToIsoDate(todayIso, i);
            const slots = getAvailableSlotsForDate(
              cfg,
              occupied,
              candidate,
              profList.length === 1 ? profList[0] : ANY_PROFESSIONAL_LABEL,
              profList
            );
            if (slots.length > 0) {
              firstAvailableIso = candidate;
              break;
            }
          }
          setSelectedDate(firstAvailableIso);
        }
      } catch {
        setLoadError('Não foi possível conectar ao servidor. Tente novamente.');
      } finally {
        setLoading(false);
      }
    },
    [companyId]
  );

  useEffect(() => {
    void fetchBookingData(false);
  }, [fetchBookingData]);

  const schedulingConfig: SchedulingConfig | null = useMemo(() => {
    if (!data?.scheduling) return null;
    return {
      enabled: true,
      startTime: data.scheduling.startTime,
      endTime: data.scheduling.endTime,
      slotIntervalMinutes: data.scheduling.slotIntervalMinutes,
      activeDays: data.scheduling.activeDays,
      timeSlots: data.scheduling.timeSlots,
    };
  }, [data]);

  const professionals = data?.scheduling?.professionals || [];
  const services = data?.scheduling?.services || [];
  const occupiedSlots = data?.occupiedSlots || [];

  const dateCards = useMemo(() => {
    if (!schedulingConfig) return [];
    const todayIso = getTodayIsoDate();
    const tomorrowIso = addDaysToIsoDate(todayIso, 1);
    const list: Array<{
      iso: string;
      shortDay: string;
      dayNum: string;
      monthShort: string;
      label: string;
      isActive: boolean;
      freeCount: number;
    }> = [];

    for (let i = 0; i < 7; i += 1) {
      const iso = addDaysToIsoDate(todayIso, dateOffsetStart + i);
      const wk = getWeekdayMeta(iso);
      const isActive = schedulingConfig.activeDays.includes(wk.index);
      const freeSlots = isActive
        ? getAvailableSlotsForDate(
            schedulingConfig,
            occupiedSlots,
            iso,
            selectedProfessional,
            professionals
          )
        : [];
      const [, mm, dd] = iso.split('-');
      const monthNames = [
        'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
        'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez',
      ];
      list.push({
        iso,
        shortDay: iso === todayIso ? 'Hoje' : iso === tomorrowIso ? 'Amanhã' : wk.short,
        dayNum: dd,
        monthShort: monthNames[(Number(mm) || 1) - 1] || mm,
        label: `${wk.full}, ${formatIsoDateBr(iso)}`,
        isActive,
        freeCount: freeSlots.length,
      });
    }
    return list;
  }, [schedulingConfig, dateOffsetStart, occupiedSlots, selectedProfessional, professionals]);

  const availableSlotsForSelectedDate = useMemo(() => {
    if (!schedulingConfig) return [];
    return getAvailableSlotsForDate(
      schedulingConfig,
      occupiedSlots,
      selectedDate,
      selectedProfessional,
      professionals
    );
  }, [schedulingConfig, occupiedSlots, selectedDate, selectedProfessional, professionals]);

  // Clear selected time slot if it's no longer available after changing date/professional
  useEffect(() => {
    if (
      selectedTimeSlot &&
      !availableSlotsForSelectedDate.includes(selectedTimeSlot)
    ) {
      setSelectedTimeSlot('');
    }
  }, [availableSlotsForSelectedDate, selectedTimeSlot]);

  const canSubmit = Boolean(
    selectedService &&
      selectedDate &&
      selectedTimeSlot &&
      clientName.trim().length >= 2 &&
      clientPhone.replace(/\D/g, '').length >= 10 &&
      !submitting
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!selectedService) {
      setSubmitError('Escolha um serviço para continuar.');
      return;
    }
    if (!selectedDate || !selectedTimeSlot) {
      setSubmitError('Selecione o dia e um horário livre.');
      return;
    }
    if (clientName.trim().length < 2) {
      setSubmitError('Informe seu nome para reservar o horário.');
      return;
    }
    if (clientPhone.replace(/\D/g, '').length < 10) {
      setSubmitError('Informe seu número de WhatsApp com DDD.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/public/booking/${encodeURIComponent(companyId)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientName: clientName.trim(),
            clientPhone: clientPhone.trim(),
            serviceName: selectedService,
            professionalName: selectedProfessional,
            date: selectedDate,
            timeSlot: selectedTimeSlot,
            notes: notes.trim(),
          }),
        }
      );
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        conflict?: boolean;
        appointment?: Omit<ConfirmedBookingSummary, 'whatsappConfirmationSent'>;
        whatsappConfirmationSent?: boolean;
      };

      if (!res.ok || !json.ok || !json.appointment) {
        setSubmitError(
          json.error || 'Não foi possível concluir o agendamento. Tente novamente.'
        );
        if (json.conflict) {
          setSelectedTimeSlot('');
          void fetchBookingData(true);
        }
        return;
      }

      setConfirmed({
        ...json.appointment,
        whatsappConfirmationSent: Boolean(json.whatsappConfirmationSent),
      });
    } catch {
      setSubmitError('Falha de conexão ao enviar seu agendamento. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-slate-600">
          <Loader2 className="w-7 h-7 animate-spin text-slate-900" />
          <p className="text-sm font-medium">Carregando horários disponíveis...</p>
        </div>
      </div>
    );
  }

  if (loadError || !data?.company || !data.scheduling) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 space-y-4 text-center">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-700 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h1 className="font-display text-lg font-bold text-slate-900">
              Agendamento indisponível
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              {loadError || 'Este link de agendamento não está ativo no momento.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void fetchBookingData(false)}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  if (confirmed) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
                Horário confirmado
              </h1>
              <p className="text-sm text-slate-600">
                Seu agendamento em <strong>{confirmed.companyName}</strong> foi registrado na agenda.
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-100 border-y border-slate-100 text-sm">
            <div className="py-3 flex items-center justify-between gap-4">
              <span className="text-slate-500">Cliente</span>
              <span className="font-semibold text-slate-900 text-right">
                {confirmed.clientName}
              </span>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <span className="text-slate-500">Serviço</span>
              <span className="font-semibold text-slate-900 text-right">
                {confirmed.serviceName}
              </span>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <span className="text-slate-500">Profissional</span>
              <span className="font-semibold text-slate-900 text-right">
                {confirmed.professionalName}
              </span>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <span className="text-slate-500">Data e horário</span>
              <span className="font-semibold text-slate-900 tabular-nums text-right">
                {formatIsoDateBr(confirmed.date)} · {confirmed.timeSlot}
              </span>
            </div>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            {confirmed.whatsappConfirmationSent
              ? `Enviamos o comprovante com data e horário para o seu WhatsApp (${confirmed.clientPhone}).`
              : `Guarde o horário confirmado (${formatIsoDateBr(confirmed.date)} às ${confirmed.timeSlot}). Caso precise reagendar, fale conosco pelo WhatsApp.`}
          </p>

          <button
            type="button"
            onClick={() => {
              setConfirmed(null);
              setSelectedTimeSlot('');
              setNotes('');
              void fetchBookingData(true);
            }}
            className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors"
          >
            Fazer outro agendamento
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 pb-24 lg:pb-12">
      {/* Compact Header */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {data.company.logoUrl ? (
              <img
                src={data.company.logoUrl}
                alt={data.company.name}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-lg object-cover border border-slate-200 shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                <Scissors className="w-4 h-4" />
              </div>
            )}
            <span className="font-display font-bold text-base text-slate-900 truncate">
              {data.company.name}
            </span>
          </div>

          <div className="text-xs text-slate-500 tabular-nums whitespace-nowrap shrink-0">
            {data.scheduling.startTime} – {data.scheduling.endTime}
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-6 sm:pt-8">
        <div className="mb-6 sm:mb-8 space-y-1.5">
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            Agende seu horário
          </h1>
          <p className="text-sm text-slate-600 max-w-2xl leading-relaxed">
            {data.scheduling.publicWelcomeMessage ||
              'Escolha o serviço, o profissional, o dia e um horário disponível. A confirmação cai direto na agenda.'}
          </p>
        </div>

        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start"
        >
          {/* Left Column: Service, Professional, Date & Time */}
          <div className="lg:col-span-7 space-y-6">
            {/* Step 1: Service */}
            <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-slate-900">
                  1. Serviço
                </h2>
                <span className="text-xs text-slate-500 tabular-nums">
                  {services.length} opções
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {services.map((service) => {
                  const active = selectedService === service;
                  return (
                    <button
                      key={service}
                      type="button"
                      onClick={() => setSelectedService(service)}
                      className={`min-h-[48px] px-3.5 py-2.5 rounded-xl border text-left text-sm font-medium flex items-center justify-between gap-2 transition-colors ${
                        active
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-200 text-slate-800 hover:border-slate-400'
                      }`}
                    >
                      <span className="leading-snug">{service}</span>
                      {active && <Check className="w-4 h-4 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Step 2: Professional (only if more than 1) */}
            {professionals.length > 1 && (
              <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3.5">
                <h2 className="font-display text-base font-semibold text-slate-900">
                  2. Profissional
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {[ANY_PROFESSIONAL_LABEL, ...professionals].map((prof) => {
                    const active = selectedProfessional === prof;
                    return (
                      <button
                        key={prof}
                        type="button"
                        onClick={() => setSelectedProfessional(prof)}
                        className={`min-h-[44px] px-3.5 py-2.5 rounded-xl border text-left text-sm font-medium flex items-center justify-between gap-2 transition-colors ${
                          active
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-white border-slate-200 text-slate-800 hover:border-slate-400'
                        }`}
                      >
                        <span className="truncate">{prof}</span>
                        {active && <Check className="w-4 h-4 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Step 3: Date & Time */}
            <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-display text-base font-semibold text-slate-900">
                  {professionals.length > 1 ? '3. Dia e horário' : '2. Dia e horário'}
                </h2>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={dateOffsetStart <= 0}
                    onClick={() =>
                      setDateOffsetStart((prev) => Math.max(0, prev - 7))
                    }
                    className="min-w-[40px] min-h-[40px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    aria-label="Semana anterior"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={dateOffsetStart >= 49}
                    onClick={() =>
                      setDateOffsetStart((prev) => Math.min(49, prev + 7))
                    }
                    className="min-w-[40px] min-h-[40px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    aria-label="Próxima semana"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Horizontal 7-day strip */}
              <div className="grid grid-cols-7 gap-1.5">
                {dateCards.map((d) => {
                  const isSelected = d.iso === selectedDate;
                  const disabled = !d.isActive || d.freeCount === 0;
                  return (
                    <button
                      key={d.iso}
                      type="button"
                      disabled={disabled}
                      onClick={() => setSelectedDate(d.iso)}
                      className={`min-h-[68px] py-2 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition-colors ${
                        isSelected
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : disabled
                          ? 'bg-slate-50 border-slate-100 text-slate-300 cursor-not-allowed'
                          : 'bg-white border-slate-200 text-slate-800 hover:border-slate-400'
                      }`}
                    >
                      <span className="text-[11px] font-medium leading-none">
                        {d.shortDay}
                      </span>
                      <span className="text-base font-bold tabular-nums leading-tight">
                        {d.dayNum}
                      </span>
                      <span
                        className={`text-[10px] leading-none ${
                          isSelected ? 'text-slate-300' : 'text-slate-400'
                        }`}
                      >
                        {d.monthShort}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Available Time Slots */}
              <div className="pt-2 border-t border-slate-100 space-y-3">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>
                    Horários disponíveis em{' '}
                    <strong className="text-slate-800">
                      {formatIsoDateBr(selectedDate)}
                    </strong>
                  </span>
                  <span className="tabular-nums">
                    {availableSlotsForSelectedDate.length} livre
                    {availableSlotsForSelectedDate.length === 1 ? '' : 's'}
                  </span>
                </div>

                {availableSlotsForSelectedDate.length === 0 ? (
                  <div className="py-6 text-center text-sm text-slate-500 bg-slate-50 rounded-xl border border-slate-100">
                    Sem horários livres neste dia. Escolha outra data acima.
                  </div>
                ) : (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                    {availableSlotsForSelectedDate.map((slot) => {
                      const active = selectedTimeSlot === slot;
                      return (
                        <button
                          key={slot}
                          type="button"
                          onClick={() => setSelectedTimeSlot(slot)}
                          className={`min-h-[44px] rounded-xl border text-sm font-semibold tabular-nums transition-colors ${
                            active
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : 'bg-white border-slate-200 text-slate-800 hover:border-slate-400'
                          }`}
                        >
                          {slot}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Right Column: Client Details & Summary */}
          <div className="lg:col-span-5 lg:sticky lg:top-20 space-y-4">
            <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Seus dados
              </h2>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Nome completo
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                      <User className="w-4 h-4" />
                    </span>
                    <input
                      type="text"
                      required
                      maxLength={100}
                      value={clientName}
                      onChange={(e) => setClientName(e.target.value)}
                      placeholder="Ex: João Silva"
                      className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    WhatsApp (com DDD)
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                      <Phone className="w-4 h-4" />
                    </span>
                    <input
                      type="tel"
                      required
                      inputMode="tel"
                      value={clientPhone}
                      onChange={(e) => setClientPhone(maskPhoneInput(e.target.value))}
                      placeholder="(11) 99999-9999"
                      className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Observação (opcional)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={300}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Alguma preferência ou recado para o profissional?"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                  />
                </div>
              </div>

              {/* Compact Summary */}
              <div className="pt-3 border-t border-slate-100 space-y-2 text-xs text-slate-600">
                <div className="flex items-center justify-between gap-2">
                  <span>Serviço</span>
                  <span className="font-semibold text-slate-900 text-right truncate max-w-[65%]">
                    {selectedService || 'Selecione'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>Profissional</span>
                  <span className="font-semibold text-slate-900 text-right truncate max-w-[65%]">
                    {selectedProfessional}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" /> Data
                  </span>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {formatIsoDateBr(selectedDate)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" /> Horário
                  </span>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {selectedTimeSlot || 'Escolha um horário'}
                  </span>
                </div>
              </div>

              {submitError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{submitError}</span>
                </div>
              )}

              {/* Desktop Submit Button */}
              <button
                type="submit"
                disabled={!canSubmit}
                className="hidden lg:flex w-full min-h-[48px] px-5 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:text-slate-500 text-white text-sm font-semibold items-center justify-center gap-2 transition-colors"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Confirmando horário...
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    Confirmar agendamento
                  </>
                )}
              </button>
            </section>
          </div>

          {/* Mobile Sticky Bottom CTA (within 15% mobile sticky cap) */}
          <div className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 px-4 py-3">
            <button
              type="submit"
              disabled={!canSubmit}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:text-slate-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Confirmando...
                </>
              ) : selectedTimeSlot ? (
                <>
                  <Check className="w-4 h-4" />
                  Confirmar · {formatIsoDateBr(selectedDate).slice(0, 5)} às {selectedTimeSlot}
                </>
              ) : (
                'Escolha um horário livre'
              )}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
};

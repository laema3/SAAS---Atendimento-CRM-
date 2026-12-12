import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CalendarClock,
  Clock,
  CreditCard,
  MessageSquare,
  Plus,
  TrendingUp,
  UserPlus,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useCrm } from '../context/CrmContext';
import {
  formatBRL,
  formatTodayPtBr,
  getGreetingPtBr,
  interpolateTemplate,
} from '../utils/crmHelpers';

export const PainelScreen: React.FC = () => {
  const {
    activeCompany,
    activeUser,
    activeSectorId,
    setActiveSection,
    openConversationForContact,
    updateActiveCompany,
    showToast,
  } = useCrm();

  const [newChatOpen, setNewChatOpen] = useState(false);
  const [selectedContactId, setSelectedContactId] = useState(
    activeCompany.contacts[0]?.id || ''
  );
  const [initialMessage, setInitialMessage] = useState('');

  const visibleConversations = useMemo(() => {
    if (activeSectorId && activeSectorId !== 'todos') {
      const defaultSectorId = activeCompany.sectors[0]?.id;
      return activeCompany.conversations.filter(
        (c) =>
          c.sectorId === activeSectorId ||
          (!c.sectorId && activeSectorId === defaultSectorId)
      );
    }
    if (activeUser.role === 'master') return activeCompany.conversations;
    return activeCompany.conversations.filter((c) =>
      activeUser.sectorIds.includes(c.sectorId)
    );
  }, [activeCompany.conversations, activeCompany.sectors, activeUser, activeSectorId]);

  const openConversations = visibleConversations.filter(
    (c) => c.status !== 'finalizada'
  );
  const unansweredCount = openConversations.filter((c) => c.unanswered).length;

  const pendingFollowups = activeCompany.followups.filter(
    (f) => f.status === 'pendente'
  );
  const todayAndOverdueFollowups = pendingFollowups.filter(
    (f) => f.group === 'hoje' || f.group === 'atrasados'
  );

  const dueSoonInvoices = activeCompany.invoices.filter(
    (i) => i.status === 'a_vencer'
  );
  const dueSoonTotal = dueSoonInvoices.reduce((acc, i) => acc + i.amount, 0);

  const overdueInvoices = activeCompany.invoices.filter(
    (i) => i.status === 'vencido'
  );
  const overdueTotal = overdueInvoices.reduce((acc, i) => acc + i.amount, 0);

  const firstName = activeUser.name.split(' ')[0];

  const handleStartConversation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedContactId) return;
    openConversationForContact(selectedContactId, initialMessage.trim());
    setNewChatOpen(false);
    setInitialMessage('');
  };

  const handleCompleteFollowup = (id: string) => {
    updateActiveCompany((comp) => ({
      ...comp,
      followups: comp.followups.map((f) =>
        f.id === id ? { ...f, status: 'concluido' } : f
      ),
    }));
    showToast('Follow-up marcado como concluído.', 'success');
  };

  const handleSendFollowupMessage = (contactId: string, contactName: string) => {
    const msg = interpolateTemplate(activeCompany.settings.followupTemplate, {
      nome: contactName.split(' ')[0],
      atendente: activeUser.name.split(' ')[0],
    });
    openConversationForContact(contactId, msg);
  };

  return (
    <div className="p-4 lg:p-6 max-w-[1440px] mx-auto space-y-6">
      {/* Greeting Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
            {getGreetingPtBr()}, {firstName}
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">{formatTodayPtBr()}</p>
        </div>

        <button
          type="button"
          onClick={() => {
            setSelectedContactId(activeCompany.contacts[0]?.id || '');
            setNewChatOpen(true);
          }}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[10px] bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium transition-colors shadow-xs whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Nova conversa
        </button>
      </div>

      {/* 5 Colored KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
        {/* Card 1: Conversas abertas */}
        <button
          type="button"
          onClick={() => setActiveSection('caixa')}
          className="text-left bg-white border border-slate-200/80 rounded-[12px] p-4 hover:border-emerald-300 transition-colors"
        >
          <div className="flex items-center justify-between gap-2 mb-3">
            <span className="text-xs font-medium text-slate-500">
              Conversas abertas
            </span>
            <span className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <MessageSquare className="w-4 h-4" />
            </span>
          </div>
          <div className="font-display text-3xl font-bold text-slate-900 tabular-nums leading-none">
            {openConversations.length}
          </div>
          <div className="mt-2.5 text-xs text-slate-600 tabular-nums">
            <span className="font-semibold text-emerald-700">{unansweredCount}</span>{' '}
            sem resposta agora
          </div>
        </button>

        {/* Card 2: Novos contatos no mês */}
        <button
          type="button"
          onClick={() => setActiveSection('contatos')}
          className="text-left bg-white border border-slate-200/80 rounded-[12px] p-4 hover:border-teal-300 transition-colors"
        >
          <div className="flex items-center justify-between gap-2 mb-3">
            <span className="text-xs font-medium text-slate-500">
              Novos contatos no mês
            </span>
            <span className="w-8 h-8 rounded-lg bg-teal-50 text-teal-600 flex items-center justify-center shrink-0">
              <UserPlus className="w-4 h-4" />
            </span>
          </div>
          <div className="font-display text-3xl font-bold text-slate-900 tabular-nums leading-none">
            {activeCompany.contacts.length + 32}
          </div>
          <div className="mt-2.5 text-xs text-emerald-700 font-medium inline-flex items-center gap-1 tabular-nums">
            <TrendingUp className="w-3.5 h-3.5" />
            +18% vs mês anterior
          </div>
        </button>

        {/* Card 3: Follow-ups pendentes */}
        <button
          type="button"
          onClick={() => setActiveSection('followups')}
          className="text-left bg-white border border-slate-200/80 rounded-[12px] p-4 hover:border-amber-300 transition-colors"
        >
          <div className="flex items-center justify-between gap-2 mb-3">
            <span className="text-xs font-medium text-slate-500">
              Follow-ups pendentes
            </span>
            <span className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
              <CalendarClock className="w-4 h-4" />
            </span>
          </div>
          <div className="font-display text-3xl font-bold text-slate-900 tabular-nums leading-none">
            {pendingFollowups.length}
          </div>
          <div className="mt-2.5 text-xs text-slate-600 tabular-nums">
            <span className="font-semibold text-amber-700">
              {todayAndOverdueFollowups.length}
            </span>{' '}
            para hoje ou atrasados
          </div>
        </button>

        {/* Card 4: Boletos a vencer */}
        <button
          type="button"
          onClick={() => setActiveSection('cobrancas')}
          className="text-left bg-white border border-slate-200/80 rounded-[12px] p-4 hover:border-blue-300 transition-colors"
        >
          <div className="flex items-center justify-between gap-2 mb-3">
            <span className="text-xs font-medium text-slate-500">
              Boletos a vencer
            </span>
            <span className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <CreditCard className="w-4 h-4" />
            </span>
          </div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums leading-none">
            {formatBRL(dueSoonTotal)}
          </div>
          <div className="mt-2.5 text-xs text-slate-600 tabular-nums">
            <span className="font-semibold text-blue-700">{dueSoonInvoices.length}</span>{' '}
            {dueSoonInvoices.length === 1 ? 'boleto' : 'boletos'} nos próximos 7 dias
          </div>
        </button>

        {/* Card 5: Boletos vencidos */}
        <button
          type="button"
          onClick={() => setActiveSection('cobrancas')}
          className="text-left bg-white border border-slate-200/80 rounded-[12px] p-4 hover:border-red-300 transition-colors"
        >
          <div className="flex items-center justify-between gap-2 mb-3">
            <span className="text-xs font-medium text-slate-500">
              Boletos vencidos
            </span>
            <span className="w-8 h-8 rounded-lg bg-red-50 text-red-600 flex items-center justify-center shrink-0">
              <AlertCircle className="w-4 h-4" />
            </span>
          </div>
          <div className="font-display text-2xl font-bold text-red-700 tabular-nums leading-none">
            {formatBRL(overdueTotal)}
          </div>
          <div className="mt-2.5 text-xs text-slate-600 tabular-nums">
            <span className="font-semibold text-red-700">{overdueInvoices.length}</span>{' '}
            {overdueInvoices.length === 1 ? 'boleto vencido' : 'boletos vencidos'}
          </div>
        </button>
      </div>

      {/* Main Split: Chart + Today's Follow-ups */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Bar Chart: Atendimentos por dia (últimos 7 dias) */}
        <div className="lg:col-span-7 bg-white border border-slate-200/80 rounded-[12px] p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-5">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900">
                Atendimentos por dia
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Volume de conversas iniciadas nos últimos 7 dias
              </p>
            </div>
            <div className="text-right">
              <div className="font-display text-xl font-bold text-slate-900 tabular-nums">
                {activeCompany.dailyAttendances.reduce((s, d) => s + d.total, 0)}
              </div>
              <div className="text-[11px] text-slate-500">Total na semana</div>
            </div>
          </div>

          <div className="h-[260px] w-full mt-auto">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={activeCompany.dailyAttendances}
                margin={{ top: 8, right: 8, left: -20, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                <XAxis
                  dataKey="day"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#64748B', fontSize: 12 }}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#64748B', fontSize: 12 }}
                />
                <Tooltip
                  cursor={{ fill: '#F1F5F9' }}
                  contentStyle={{
                    borderRadius: '10px',
                    border: '1px solid #E2E8F0',
                    boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
                    fontSize: '12px',
                  }}
                  formatter={(value: unknown) => [`${value} atendimentos`, 'Total']}
                />
                <Bar
                  dataKey="total"
                  fill="#6D28D9"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={44}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Today's Follow-ups */}
        <div className="lg:col-span-5 bg-white border border-slate-200/80 rounded-[12px] p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900">
                Follow-ups de hoje
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Retornos agendados e itens em atraso
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveSection('followups')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#6D28D9] hover:text-[#5B21B6] whitespace-nowrap"
            >
              Ver todos os follow-ups
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-slate-100 flex-1">
            {todayAndOverdueFollowups.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">
                Nenhum follow-up pendente para hoje. Tudo em dia!
              </div>
            ) : (
              todayAndOverdueFollowups.map((item) => {
                const isOverdue = item.group === 'atrasados';
                const assignee = activeCompany.users.find(
                  (u) => u.id === item.assigneeId
                );
                return (
                  <div
                    key={item.id}
                    className="py-3 first:pt-1 last:pb-0 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {item.contactName}
                        </span>
                        {isOverdue && (
                          <span className="text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 px-1.5 py-0.5 rounded-md leading-none">
                            Atrasado
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5 line-clamp-1">
                        {item.reason}
                      </p>
                      <div className="flex items-center gap-2 mt-1.5 text-[11px] text-slate-500 tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {item.dueTime}
                        </span>
                        <span>·</span>
                        <span>{assignee?.name || 'Equipe'}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          handleSendFollowupMessage(item.contactId, item.contactName)
                        }
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        Mensagem
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCompleteFollowup(item.id)}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg text-emerald-700 hover:bg-emerald-50 whitespace-nowrap"
                      >
                        Concluir
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Modal: Nova conversa */}
      {newChatOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-[12px] border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900">
                Iniciar nova conversa no WhatsApp
              </h3>
              <button
                type="button"
                onClick={() => setNewChatOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleStartConversation} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Selecione o contato
                </label>
                <select
                  value={selectedContactId}
                  onChange={(e) => setSelectedContactId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/30 focus:border-[#6D28D9]"
                >
                  {activeCompany.contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} — {c.phone}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Mensagem inicial (opcional)
                </label>
                <textarea
                  rows={3}
                  value={initialMessage}
                  onChange={(e) => setInitialMessage(e.target.value)}
                  placeholder="Ex.: Olá! Passando para confirmar seu orçamento..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/30 focus:border-[#6D28D9]"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNewChatOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium"
                >
                  Abrir na Caixa de entrada
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  MessageSquare,
  Timer,
  X,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import { Conversation } from '../types/crm';
import {
  downloadFile,
  getConversationSortTimestampMs,
} from '../utils/crmHelpers';

export const RelatoriosScreen: React.FC = () => {
  const { activeCompany, showToast } = useCrm();

  const [period, setPeriod] = useState<'7d' | '30d' | 'mes' | 'trimestre'>('30d');
  const [sectorFilter, setSectorFilter] = useState('');
  const [agentFilter, setAgentFilter] = useState('');
  const [inspectConv, setInspectConv] = useState<Conversation | null>(null);

  const filteredConversations = useMemo(() => {
    const contactCreatedById = new Map(
      activeCompany.contacts.map((ct) => [ct.id, ct.createdAt])
    );
    return activeCompany.conversations
      .filter((c) => {
        if (sectorFilter && c.sectorId !== sectorFilter) return false;
        if (agentFilter && c.assigneeId !== agentFilter) return false;
        return true;
      })
      .sort((a, b) => {
        const diff =
          getConversationSortTimestampMs(b, contactCreatedById.get(b.contactId)) -
          getConversationSortTimestampMs(a, contactCreatedById.get(a.contactId));
        if (diff !== 0) return diff;
        return b.id.localeCompare(a.id);
      });
  }, [activeCompany.conversations, activeCompany.contacts, sectorFilter, agentFilter]);

  const multiplier =
    period === '7d' ? 1 : period === '30d' ? 4 : period === 'mes' ? 3 : 11;

  const totalAttended = filteredConversations.length * multiplier;
  const avgFirstResp =
    filteredConversations.length > 0
      ? (
          filteredConversations.reduce((s, c) => s + c.firstResponseMinutes, 0) /
          filteredConversations.length
        ).toFixed(1)
      : '0.0';
  const avgDuration =
    filteredConversations.length > 0
      ? Math.round(
          filteredConversations.reduce((s, c) => s + c.durationMinutes, 0) /
            filteredConversations.length
        )
      : 0;
  const totalTransfers =
    filteredConversations.reduce((s, c) => s + c.transfersCount, 0) * multiplier;
  const unansweredCount = filteredConversations.filter(
    (c) => c.unanswered && c.status !== 'finalizada'
  ).length;

  const agentRows = useMemo(() => {
    return [...activeCompany.users]
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }))
      .filter((u) => !agentFilter || u.id === agentFilter)
      .map((u) => {
        const convs = filteredConversations.filter((c) => c.assigneeId === u.id);
        const primarySector = activeCompany.sectors.find((s) =>
          u.sectorIds.includes(s.id)
        );
        const firstResp =
          convs.length > 0
            ? `${(
                convs.reduce((s, c) => s + c.firstResponseMinutes, 0) / convs.length
              ).toFixed(1)} min`
            : '—';
        const avgDur =
          convs.length > 0
            ? `${Math.round(
                convs.reduce((s, c) => s + c.durationMinutes, 0) / convs.length
              )} min`
            : '—';
        const transfers = convs.reduce((s, c) => s + c.transfersCount, 0) * multiplier;
        return {
          user: u,
          sectorName: primarySector?.name || 'Geral',
          conversations: convs.length * multiplier,
          firstResp,
          avgDur,
          transfers,
        };
      });
  }, [activeCompany.users, activeCompany.sectors, filteredConversations, agentFilter, multiplier]);

  const sectorBars = useMemo(() => {
    const items = activeCompany.sectors.map((s) => {
      const count =
        filteredConversations.filter((c) => c.sectorId === s.id).length * multiplier;
      return { sector: s, count };
    });
    const maxVal = Math.max(1, ...items.map((i) => i.count));
    return items.map((i) => ({ ...i, pct: Math.round((i.count / maxVal) * 100) }));
  }, [activeCompany.sectors, filteredConversations, multiplier]);

  const handleExportExcel = () => {
    const headers = ['Contato', 'Atendente', 'Setor', 'Início', 'Duração (min)', 'Status'];
    const rows = filteredConversations.map((c) => {
      const ct = activeCompany.contacts.find((x) => x.id === c.contactId);
      const ag = activeCompany.users.find((x) => x.id === c.assigneeId);
      const sc = activeCompany.sectors.find((x) => x.id === c.sectorId);
      return [
        ct?.name || 'Contato',
        ag?.name || 'Fila',
        sc?.name || 'Geral',
        c.startedAt,
        String(c.durationMinutes),
        c.status,
      ];
    });
    const csv =
      '\uFEFF' +
      [headers, ...rows]
        .map((r) => r.map((v) => `"${v.replaceAll('"', '""')}"`).join(';'))
        .join('\n');
    downloadFile(
      csv,
      `relatorio_laema_${activeCompany.id}_${period}.csv`,
      'text/csv;charset=utf-8'
    );
    showToast('Relatório Excel (.csv) exportado com sucesso!', 'success');
  };

  const handleExportPdf = () => {
    window.print();
    showToast('Visualização de impressão / PDF aberta.', 'info');
  };

  const inspectContact = inspectConv
    ? activeCompany.contacts.find((c) => c.id === inspectConv.contactId)
    : null;

  return (
    <div className="p-4 lg:p-6 max-w-[1440px] mx-auto space-y-6">
      {/* Header + Export Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            Relatórios de atendimento
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Acompanhe desempenho por período, setor e atendente com histórico completo.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 whitespace-nowrap"
          >
            <FileText className="w-4 h-4 text-red-600" />
            Exportar PDF
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Exportar Excel
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200/80 rounded-[12px] p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">
            Período
          </label>
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value as typeof period)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            <option value="7d">Últimos 7 dias</option>
            <option value="30d">Últimos 30 dias</option>
            <option value="mes">Este mês</option>
            <option value="trimestre">Último trimestre</option>
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">
            Setor
          </label>
          <select
            value={sectorFilter}
            onChange={(e) => setSectorFilter(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            <option value="">Todos os setores</option>
            {activeCompany.sectors.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">
            Atendente
          </label>
          <select
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            <option value="">Todos os atendentes</option>
            {[...activeCompany.users]
              .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }))
              .map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 5 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200/80 rounded-[12px] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
            <span>Conversas atendidas</span>
            <MessageSquare className="w-4 h-4 text-blue-600" />
          </div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {totalAttended}
          </div>
        </div>
        <div className="bg-white border border-slate-200/80 rounded-[12px] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
            <span>Tempo médio 1ª resposta</span>
            <Timer className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {avgFirstResp} min
          </div>
        </div>
        <div className="bg-white border border-slate-200/80 rounded-[12px] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
            <span>Tempo médio / conversa</span>
            <Clock className="w-4 h-4 text-purple-600" />
          </div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {avgDuration} min
          </div>
        </div>
        <div className="bg-white border border-slate-200/80 rounded-[12px] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
            <span>Transferências</span>
            <ArrowRightLeft className="w-4 h-4 text-amber-600" />
          </div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {totalTransfers}
          </div>
        </div>
        <div className="bg-white border border-slate-200/80 rounded-[12px] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
            <span>Sem resposta</span>
            <Download className="w-4 h-4 text-red-600 rotate-180" />
          </div>
          <div className="font-display text-2xl font-bold text-red-700 tabular-nums">
            {unansweredCount}
          </div>
        </div>
      </div>

      {/* Middle Split: Table by Attendant + Horizontal Bars by Sector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200/80 rounded-[12px] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100">
            <h3 className="font-display font-bold text-sm text-slate-900">
              Desempenho por atendente
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Atendente</th>
                  <th className="py-2.5 px-4">Setor</th>
                  <th className="py-2.5 px-4 text-right">Conversas</th>
                  <th className="py-2.5 px-4 text-right">1ª resposta</th>
                  <th className="py-2.5 px-4 text-right">Tempo médio</th>
                  <th className="py-2.5 px-4 text-right">Transf.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {agentRows.map((row) => (
                  <tr key={row.user.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-semibold text-slate-900">
                      {row.user.name}
                    </td>
                    <td className="py-3 px-4 text-slate-600">{row.sectorName}</td>
                    <td className="py-3 px-4 text-right font-semibold tabular-nums text-slate-900">
                      {row.conversations}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-700">
                      {row.firstResp}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-700">
                      {row.avgDur}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-700">
                      {row.transfers}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Conversas por setor */}
        <div className="lg:col-span-5 bg-white border border-slate-200/80 rounded-[12px] p-5 space-y-4">
          <h3 className="font-display font-bold text-sm text-slate-900">
            Conversas por setor
          </h3>
          <div className="space-y-4">
            {sectorBars.map(({ sector, count, pct }) => (
              <div key={sector.id}>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="font-semibold text-slate-800">{sector.name}</span>
                  <span className="font-bold text-slate-900 tabular-nums">
                    {count} conversas
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{ width: `${pct}%`, backgroundColor: sector.color }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Conversation History */}
      <div className="bg-white border border-slate-200/80 rounded-[12px] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100">
          <h3 className="font-display font-bold text-sm text-slate-900">
            Histórico de conversas
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Contato</th>
                <th className="py-3 px-4">Atendente</th>
                <th className="py-3 px-4">Setor</th>
                <th className="py-3 px-4">Início</th>
                <th className="py-3 px-4 text-right">Duração</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredConversations.map((conv) => {
                const ct = activeCompany.contacts.find((c) => c.id === conv.contactId);
                const ag = activeCompany.users.find((u) => u.id === conv.assigneeId);
                const sc = activeCompany.sectors.find((s) => s.id === conv.sectorId);
                return (
                  <tr key={conv.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-semibold text-slate-900">
                      {ct?.name || 'Contato'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      {ag?.name || 'Fila'}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium" style={{ color: sc?.color }}>
                      {sc?.name || 'Geral'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">
                      {conv.startedAt}
                    </td>
                    <td className="py-3 px-4 text-xs text-right text-slate-700 tabular-nums">
                      {conv.durationMinutes} min
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span
                        className={`capitalize ${
                          conv.status === 'finalizada'
                            ? 'text-emerald-700 font-semibold'
                            : conv.status === 'aguardando'
                            ? 'text-amber-700 font-semibold'
                            : 'text-blue-700 font-semibold'
                        }`}
                      >
                        {conv.status}
                      </span>
                      {conv.status === 'finalizada' && conv.closingReason && (
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate max-w-[190px]" title={conv.closingReason}>
                          {conv.closingReason}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => setInspectConv(conv)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Ver conversa
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Transcript Slide-over Drawer */}
      {inspectConv && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex justify-end">
          <div className="bg-white w-full max-w-md h-full shadow-2xl flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  {inspectContact?.name || 'Histórico da conversa'}
                </h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  Iniciada em {inspectConv.startedAt} · {inspectConv.durationMinutes} min
                </p>
                {inspectConv.closingReason && (
                  <p className="text-[11px] font-medium text-emerald-700 mt-1">
                    Motivo de fechamento: {inspectConv.closingReason}
                    {inspectConv.closingNote ? ` — ${inspectConv.closingNote}` : ''}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setInspectConv(null)}
                className="p-1.5 text-slate-400 hover:text-slate-800 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto whatsapp-canvas p-4 space-y-2.5">
              {inspectConv.messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${
                    m.sender === 'agent'
                      ? 'justify-end'
                      : m.sender === 'system'
                      ? 'justify-center'
                      : 'justify-start'
                  }`}
                >
                  <div
                    className={`rounded-lg px-3 py-2 text-xs max-w-[85%] shadow-2xs ${
                      m.sender === 'agent'
                        ? 'bg-[#D9FDD3] text-slate-900'
                        : m.sender === 'system'
                        ? 'bg-amber-50 border border-amber-200 text-amber-900 text-center'
                        : 'bg-white text-slate-900'
                    }`}
                  >
                    {m.senderName && (
                      <div className="text-[10px] font-semibold text-emerald-800 mb-0.5">
                        {m.senderName}
                      </div>
                    )}
                    <div>{m.text || m.fileName}</div>
                    <div className="text-[10px] text-slate-400 text-right mt-1 tabular-nums">
                      {m.timestamp}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

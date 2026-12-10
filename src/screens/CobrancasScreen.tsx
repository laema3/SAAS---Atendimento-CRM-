import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Save,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import { InvoiceItem } from '../types/crm';
import {
  formatBRL,
  formatCurrentTime,
  interpolateTemplate,
} from '../utils/crmHelpers';

export const CobrancasScreen: React.FC = () => {
  const {
    activeCompany,
    activeUser,
    updateActiveCompany,
    openConversationForContact,
    showToast,
  } = useCrm();

  const [templateTab, setTemplateTab] = useState<'antes' | 'vencido'>('antes');
  const [tplBefore, setTplBefore] = useState(
    activeCompany.settings.boletoTemplateBefore
  );
  const [tplOverdue, setTplOverdue] = useState(
    activeCompany.settings.boletoTemplateOverdue
  );
  const [intervalSec, setIntervalSec] = useState(
    activeCompany.settings.throttledIntervalSec
  );
  const [dispatchingBatch, setDispatchingBatch] = useState(false);

  const dueSoon = activeCompany.invoices.filter((i) => i.status === 'a_vencer');
  const overdue = activeCompany.invoices.filter((i) => i.status === 'vencido');
  const paid = activeCompany.invoices.filter((i) => i.status === 'pago');

  const dueSoonTotal = dueSoon.reduce((s, i) => s + i.amount, 0);
  const overdueTotal = overdue.reduce((s, i) => s + i.amount, 0);
  const paidTotal = paid.reduce((s, i) => s + i.amount, 0);

  const handleSendReminder = (inv: InvoiceItem) => {
    const rawTpl = inv.status === 'vencido' ? tplOverdue : tplBefore;
    const message = interpolateTemplate(rawTpl, {
      nome: inv.clientName.split(' ')[0],
      valor: formatBRL(inv.amount),
      vencimento: inv.dueDate,
      link_boleto: inv.boletoLink,
    });

    updateActiveCompany((comp) => ({
      ...comp,
      invoices: comp.invoices.map((item) =>
        item.id === inv.id
          ? { ...item, lastReminderSentAt: `Hoje às ${formatCurrentTime()}` }
          : item
      ),
    }));

    openConversationForContact(inv.contactId, message);
    showToast(`Lembrete preparado para ${inv.clientName}.`, 'success');
  };

  const handleMarkPaid = (invId: string) => {
    updateActiveCompany((comp) => ({
      ...comp,
      invoices: comp.invoices.map((i) =>
        i.id === invId ? { ...i, status: 'pago' } : i
      ),
    }));
    showToast('Boleto marcado como pago.', 'success');
  };

  const handleSaveTemplates = () => {
    updateActiveCompany((comp) => ({
      ...comp,
      settings: {
        ...comp.settings,
        boletoTemplateBefore: tplBefore,
        boletoTemplateOverdue: tplOverdue,
        throttledIntervalSec: intervalSec,
      },
    }));
    showToast('Modelos de cobrança e espaçamento salvos.', 'success');
  };

  const handleRunSafeQueue = () => {
    const targets = activeCompany.invoices.filter((i) => i.status !== 'pago');
    if (targets.length === 0) {
      showToast('Não há boletos pendentes para disparo.', 'info');
      return;
    }
    setDispatchingBatch(true);
    window.setTimeout(() => {
      const now = formatCurrentTime();
      updateActiveCompany((comp) => ({
        ...comp,
        invoices: comp.invoices.map((i) =>
          i.status !== 'pago'
            ? { ...i, lastReminderSentAt: `Fila segura · ${now}` }
            : i
        ),
      }));
      setDispatchingBatch(false);
      showToast(
        `${targets.length} lembretes enfileirados com intervalo seguro de ${intervalSec}s entre envios.`,
        'success'
      );
    }, 900);
  };

  const appendVar = (v: string) => {
    if (templateTab === 'antes') {
      setTplBefore((prev) => `${prev}${prev.endsWith(' ') ? '' : ' '}${v}`);
    } else {
      setTplOverdue((prev) => `${prev}${prev.endsWith(' ') ? '' : ' '}${v}`);
    }
  };

  return (
    <div className="p-4 lg:p-6 max-w-[1440px] mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            Cobranças e lembretes de boletos
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Reduza a inadimplência com lembretes automáticos via WhatsApp e proteção anti-bloqueio.
          </p>
        </div>
        <button
          type="button"
          disabled={dispatchingBatch}
          onClick={handleRunSafeQueue}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[10px] bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-sm font-medium whitespace-nowrap shrink-0"
        >
          <Send className="w-4 h-4" />
          {dispatchingBatch
            ? 'Enfileirando envios...'
            : 'Disparar lembretes pendentes'}
        </button>
      </div>

      {/* 3 Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200/80 rounded-[12px] p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-slate-500">
              A vencer (próximos 7 dias)
            </span>
            <Clock className="w-4 h-4 text-amber-600" />
          </div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {formatBRL(dueSoonTotal)}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {dueSoon.length} {dueSoon.length === 1 ? 'boleto' : 'boletos'}
          </div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-[12px] p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-slate-500">Vencidos</span>
            <AlertCircle className="w-4 h-4 text-red-600" />
          </div>
          <div className="font-display text-2xl font-bold text-red-700 tabular-nums">
            {formatBRL(overdueTotal)}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {overdue.length} {overdue.length === 1 ? 'boleto em atraso' : 'boletos em atraso'}
          </div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-[12px] p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-slate-500">Pagos no mês</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="font-display text-2xl font-bold text-emerald-700 tabular-nums">
            {formatBRL(paidTotal)}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {paid.length} {paid.length === 1 ? 'boleto quitado' : 'boletos quitados'}
          </div>
        </div>
      </div>

      {/* Anti-block Safety Notice */}
      <div className="bg-emerald-50 border border-emerald-200 rounded-[12px] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-emerald-900">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
          <span>
            <strong>Proteção anti-bloqueio ativa:</strong> Os envios em lote são espaçados automaticamente com variação aleatória em torno de{' '}
            <strong className="tabular-nums">{intervalSec} segundos</strong> entre cada cliente para proteger o número do WhatsApp.
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <label className="text-[11px] font-medium">Intervalo (seg):</label>
          <select
            value={intervalSec}
            onChange={(e) => setIntervalSec(Number(e.target.value))}
            className="rounded-md border border-emerald-300 bg-white px-2 py-1 text-xs font-semibold text-emerald-950 tabular-nums"
          >
            <option value={45}>45s</option>
            <option value={60}>60s</option>
            <option value={90}>90s</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Invoices Table */}
        <div className="xl:col-span-8 bg-white border border-slate-200/80 rounded-[12px] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100">
            <h3 className="font-display font-bold text-sm text-slate-900">
              Boletos emitidos
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Cliente</th>
                  <th className="py-3 px-4 text-right">Valor</th>
                  <th className="py-3 px-4">Vencimento</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {activeCompany.invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">
                        {inv.clientName}
                      </div>
                      {inv.lastReminderSentAt && (
                        <div className="text-[11px] text-slate-500">
                          Último lembrete: {inv.lastReminderSentAt}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatBRL(inv.amount)}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 tabular-nums whitespace-nowrap">
                      {inv.dueDate}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {inv.status === 'a_vencer' && (
                        <span className="text-xs font-semibold text-amber-700">
                          A vencer
                        </span>
                      )}
                      {inv.status === 'vencido' && (
                        <span className="text-xs font-semibold text-red-700">
                          Vencido
                        </span>
                      )}
                      {inv.status === 'pago' && (
                        <span className="text-xs font-semibold text-emerald-700">
                          Pago
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {inv.status !== 'pago' ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleSendReminder(inv)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-medium"
                          >
                            <Send className="w-3 h-3" />
                            Enviar lembrete pelo WhatsApp
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMarkPaid(inv.id)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-xs font-medium"
                            title={`Confirmar baixa (${activeUser.name})`}
                          >
                            Baixar
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">Quitado</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Reminder Templates */}
        <div className="xl:col-span-4 bg-white border border-slate-200/80 rounded-[12px] p-5 space-y-4">
          <div>
            <h3 className="font-display font-bold text-sm text-slate-900">
              Modelo de lembrete
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Personalize os textos enviados automaticamente antes e depois do vencimento.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#F4F6F8] rounded-lg">
            <button
              type="button"
              onClick={() => setTemplateTab('antes')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                templateTab === 'antes'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              3 dias antes
            </button>
            <button
              type="button"
              onClick={() => setTemplateTab('vencido')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                templateTab === 'vencido'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              Boleto vencido
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {['{nome}', '{valor}', '{vencimento}', '{link_boleto}'].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => appendVar(v)}
                className="px-2 py-1 rounded-md bg-purple-50 text-[#6D28D9] text-[11px] font-semibold hover:bg-purple-100"
              >
                + {v}
              </button>
            ))}
          </div>

          <textarea
            rows={4}
            value={templateTab === 'antes' ? tplBefore : tplOverdue}
            onChange={(e) =>
              templateTab === 'antes'
                ? setTplBefore(e.target.value)
                : setTplOverdue(e.target.value)
            }
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-[#6D28D9]"
          />

          <div className="p-3 rounded-lg bg-[#EFEAE2] border border-slate-200 text-xs text-slate-800">
            <div className="text-[10px] font-semibold text-slate-500 mb-1">
              Prévia no WhatsApp
            </div>
            {interpolateTemplate(templateTab === 'antes' ? tplBefore : tplOverdue, {
              nome: 'Ricardo',
              valor: 'R$ 490,00',
              vencimento: '10/12/2026',
              link_boleto: 'https://pag.laema.app/b/dm-4092',
            })}
          </div>

          <button
            type="button"
            onClick={handleSaveTemplates}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold"
          >
            <Save className="w-3.5 h-3.5" />
            Salvar modelos
          </button>
        </div>
      </div>
    </div>
  );
};

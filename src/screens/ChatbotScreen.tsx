import React, { useState, useEffect, useRef } from 'react';
import {
  Bot,
  Clock,
  Moon,
  Play,
  Plus,
  RotateCcw,
  Save,
  Send,
  Sun,
  Trash2,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import { ChatbotConfig, ChatbotOption } from '../types/crm';
import {
  evaluateBusinessHours,
  interpolateTemplate,
} from '../utils/crmHelpers';

interface SimMessage {
  id: string;
  sender: 'bot' | 'user';
  text: string;
  time: string;
}

export const ChatbotScreen: React.FC = () => {
  const {
    activeCompany,
    updateActiveCompany,
    openConfigTab,
    showToast,
    logAudit,
  } = useCrm();
  const [draft, setDraft] = useState<ChatbotConfig>(activeCompany.chatbot);
  const lastSyncedChatbotRef = useRef<string>(JSON.stringify(activeCompany.chatbot));
  const [simMode, setSimMode] = useState<'dentro' | 'fora'>('dentro');
  const [simInput, setSimInput] = useState('');
  const [isBotTyping, setIsBotTyping] = useState<boolean>(true);

  useEffect(() => {
    const incomingJson = JSON.stringify(activeCompany.chatbot);
    if (incomingJson !== lastSyncedChatbotRef.current) {
      lastSyncedChatbotRef.current = incomingJson;
      setDraft(activeCompany.chatbot);
    }
  }, [activeCompany.chatbot]);

  const hoursStatus = evaluateBusinessHours(activeCompany.businessHours);

  function buildGreetingForMode(cfg: ChatbotConfig, mode: 'dentro' | 'fora'): string {
    const lines = cfg.options.map((o) => `*${o.number}* – ${o.label}`).join('\n');
    if (mode === 'fora' && activeCompany.businessHours.outOfHoursEnabled) {
      const absenceText = interpolateTemplate(
        activeCompany.businessHours.outOfHoursMessage,
        {
          empresa: activeCompany.name,
          horario_retorno: hoursStatus.nextOpeningLabel,
        }
      );
      return activeCompany.businessHours.includeMenuOutOfHours && lines
        ? `${absenceText}\n\n${lines}`
        : absenceText;
    }
    return `${cfg.welcomeMessage}\n\n${lines}`;
  }

  const [simMessages, setSimMessages] = useState<SimMessage[]>([]);

  useEffect(() => {
    setIsBotTyping(true);
    const timer = setTimeout(() => {
      setSimMessages([
        {
          id: `sim-${Date.now()}`,
          sender: 'bot',
          text: buildGreetingForMode(activeCompany.chatbot, simMode),
          time: 'Agora',
        },
      ]);
      setIsBotTyping(false);
    }, 3000);
    return () => clearTimeout(timer);
  }, []);

  const handleSave = () => {
    lastSyncedChatbotRef.current = JSON.stringify(draft);
    updateActiveCompany((comp) => ({
      ...comp,
      chatbot: draft,
    }));
    logAudit('Atualizou fluxo de atendimento automático (chatbot)', activeCompany.name);
    showToast('Fluxo de atendimento automático salvo na nuvem com sucesso!', 'success');
  };

  const handleResetTest = (modeOverride?: 'dentro' | 'fora') => {
    const targetMode = modeOverride || simMode;
    if (modeOverride) {
      setSimMode(modeOverride);
    }
    setSimMessages([]);
    setIsBotTyping(true);
    setTimeout(() => {
      setSimMessages([
        {
          id: `sim-${Date.now()}`,
          sender: 'bot',
          text: buildGreetingForMode(draft, targetMode),
          time: 'Agora',
        },
      ]);
      setIsBotTyping(false);
    }, 3000);
    if (!modeOverride) {
      showToast('Prévia reiniciada com as configurações atuais.', 'info');
    }
  };

  const handleSimReply = (choiceText: string) => {
    const trimmed = choiceText.trim();
    if (!trimmed || isBotTyping) return;
    const userMsg: SimMessage = {
      id: `u-${Date.now()}`,
      sender: 'user',
      text: trimmed,
      time: 'Agora',
    };

    setSimMessages((prev) => [...prev, userMsg]);
    setSimInput('');
    setIsBotTyping(true);

    setTimeout(() => {
      const matched = draft.options.find(
        (o) =>
          String(o.number) === trimmed ||
          o.label.toLowerCase().includes(trimmed.toLowerCase())
      );

      let botReplyText: string;
      if (matched) {
        const sector = activeCompany.sectors.find(
          (s) => s.id === matched.targetSectorId
        );
        const actionNote =
          matched.action === 'enviar_setor'
            ? `\n\n[Encaminhado automaticamente para o setor ${sector?.name || 'Comercial'}]`
            : matched.action === 'fila'
            ? '\n\n[Cliente inserido na fila de atendimento]'
            : '';
        botReplyText = `${matched.replyText}${actionNote}`;
      } else {
        botReplyText =
          'Opção não reconhecida. Por favor, responda apenas com o número de uma das opções do menu acima.';
      }

      const botMsg: SimMessage = {
        id: `b-${Date.now() + 1}`,
        sender: 'bot',
        text: botReplyText,
        time: 'Agora',
      };

      setSimMessages((prev) => [...prev, botMsg]);
      setIsBotTyping(false);
    }, 3000);
  };

  const handleUpdateOption = (id: string, patch: Partial<ChatbotOption>) => {
    setDraft((prev) => ({
      ...prev,
      options: prev.options.map((o) => (o.id === id ? { ...o, ...patch } : o)),
    }));
  };

  const handleAddOption = () => {
    const nextNum = draft.options.length + 1;
    setDraft((prev) => ({
      ...prev,
      options: [
        ...prev.options,
        {
          id: `opt-${Date.now()}`,
          number: nextNum,
          label: 'Nova opção de atendimento',
          replyText: 'Obrigado! Estamos direcionando sua solicitação.',
          action: 'fila',
        },
      ],
    }));
  };

  const handleRemoveOption = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      options: prev.options
        .filter((o) => o.id !== id)
        .map((o, i) => ({ ...o, number: i + 1 })),
    }));
  };

  return (
    <div className="p-4 lg:p-6 max-w-[1440px] mx-auto space-y-6">
      {/* Header Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            Atendimento automático (chatbot de menu)
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Configure o menu numerado do WhatsApp e teste o fluxo em tempo real ao lado.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => handleResetTest()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 whitespace-nowrap"
          >
            <Play className="w-4 h-4 text-sky-600" />
            Testar fluxo
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium whitespace-nowrap"
          >
            <Save className="w-4 h-4" />
            Salvar fluxo
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Config Column */}
        <div className="xl:col-span-8 space-y-5">
          {/* Activation Trigger */}
          <div className="bg-white border border-slate-200/80 rounded-[12px] p-5">
            <h3 className="font-display font-bold text-sm text-slate-900 mb-3">
              Quando ativar o menu automático
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {(
                [
                  {
                    value: 'fora_horario',
                    title: 'Fora do horário',
                    desc: 'Ativa apenas fora do expediente dos setores.',
                  },
                  {
                    value: 'sem_atendente',
                    title: 'Sem atendente online',
                    desc: 'Quando nenhum atendente do setor estiver disponível.',
                  },
                  {
                    value: 'sempre',
                    title: 'Sempre antes do atendente',
                    desc: 'Faz a triagem inicial em todas as novas conversas.',
                  },
                ] as const
              ).map((item) => {
                const selected = draft.trigger === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, trigger: item.value }))}
                    className={`text-left p-3.5 rounded-[10px] border transition-colors ${
                      selected
                        ? 'border-sky-500 bg-sky-50/60'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">{item.desc}</div>
                  </button>
                );
              })}
            </div>

            {/* Linked Business Hours Summary Bar */}
            <div className="mt-4 pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    hoursStatus.isOpen
                      ? 'bg-emerald-50 text-emerald-600'
                      : 'bg-amber-50 text-amber-600'
                  }`}
                >
                  <Clock className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-900">
                      Expediente atual:{' '}
                      <span
                        className={
                          hoursStatus.isOpen ? 'text-emerald-700' : 'text-amber-700'
                        }
                      >
                        {hoursStatus.isOpen
                          ? 'Dentro do horário'
                          : 'Fora do horário'}
                      </span>
                    </span>
                    <span
                      className={`text-[11px] font-medium px-2 py-0.5 rounded-md ${
                        activeCompany.businessHours.outOfHoursEnabled
                          ? 'bg-violet-50 text-violet-700'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {activeCompany.businessHours.outOfHoursEnabled
                        ? 'Mensagem de ausência ativa'
                        : 'Mensagem de ausência inativa'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {hoursStatus.reason}
                    {!hoursStatus.isOpen && hoursStatus.nextOpeningLabel
                      ? ` · Próximo retorno: ${hoursStatus.nextOpeningLabel}`
                      : ''}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => openConfigTab('horarios')}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-[10px] border border-slate-200 bg-slate-50 hover:bg-violet-50 hover:border-violet-200 hover:text-[#6D28D9] text-slate-700 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                Configurar horários de atendimento →
              </button>
            </div>
          </div>

          {/* Welcome Message */}
          <div className="bg-white border border-slate-200/80 rounded-[12px] p-5">
            <label className="block font-display font-bold text-sm text-slate-900 mb-2">
              Mensagem de boas-vindas
            </label>
            <textarea
              rows={3}
              value={draft.welcomeMessage}
              onChange={(e) =>
                setDraft((p) => ({ ...p, welcomeMessage: e.target.value }))
              }
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-600"
            />
          </div>

          {/* Numbered Options */}
          <div className="bg-white border border-slate-200/80 rounded-[12px] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-sm text-slate-900">
                  Opções numeradas do menu
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Defina o texto, a resposta imediata e a ação automática de cada opção.
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddOption}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Adicionar opção
              </button>
            </div>

            <div className="space-y-3">
              {draft.options.map((opt) => (
                <div
                  key={opt.id}
                  className="p-4 rounded-[10px] bg-[#F4F6F8] border border-slate-200/80 space-y-3"
                >
                  <div className="flex items-center gap-3">
                    <span className="w-7 h-7 rounded-lg bg-sky-600 text-white font-display font-bold text-xs flex items-center justify-center shrink-0 tabular-nums">
                      {opt.number}
                    </span>
                    <input
                      type="text"
                      value={opt.label}
                      onChange={(e) =>
                        handleUpdateOption(opt.id, { label: e.target.value })
                      }
                      placeholder="Texto da opção no menu"
                      className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveOption(opt.id)}
                      className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg"
                      title="Remover opção"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 mb-1">
                        Ação ao escolher
                      </label>
                      <select
                        value={opt.action}
                        onChange={(e) =>
                          handleUpdateOption(opt.id, {
                            action: e.target.value as ChatbotOption['action'],
                            targetSectorId:
                              e.target.value === 'enviar_setor'
                                ? opt.targetSectorId || activeCompany.sectors[0]?.id
                                : undefined,
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                      >
                        <option value="enviar_setor">Enviar para um setor</option>
                        <option value="resposta_automatica">
                          Resposta automática (ex.: link boleto)
                        </option>
                        <option value="fila">Enviar para fila de atendimento</option>
                      </select>
                    </div>

                    {opt.action === 'enviar_setor' && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 mb-1">
                          Setor de destino
                        </label>
                        <select
                          value={opt.targetSectorId || activeCompany.sectors[0]?.id}
                          onChange={(e) =>
                            handleUpdateOption(opt.id, {
                              targetSectorId: e.target.value,
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                        >
                          {activeCompany.sectors.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      Mensagem de resposta automática
                    </label>
                    <textarea
                      rows={2}
                      value={opt.replyText}
                      onChange={(e) =>
                        handleUpdateOption(opt.id, { replyText: e.target.value })
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* No-response Fallback */}
          <div className="bg-white border border-slate-200/80 rounded-[12px] p-5">
            <h3 className="font-display font-bold text-sm text-slate-900 mb-3">
              Se o cliente não responder ao menu
            </h3>
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 text-sm text-slate-700">
              <span>Aguardar</span>
              <input
                type="number"
                min={1}
                max={120}
                value={draft.noResponseMinutes}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    noResponseMinutes: Number(e.target.value) || 15,
                  }))
                }
                className="w-20 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-center tabular-nums"
              />
              <span>minutos e então:</span>
              <select
                value={draft.noResponseAction}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    noResponseAction: e.target
                      .value as ChatbotConfig['noResponseAction'],
                  }))
                }
                className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm bg-white"
              >
                <option value="reenviar_e_followup">
                  Reenviar o menu e criar follow-up automático
                </option>
                <option value="encerrar">Encerrar atendimento automaticamente</option>
                <option value="deixar_fila">Deixar aguardando na fila</option>
              </select>
            </div>
          </div>
        </div>

        {/* Right Column: Mobile WhatsApp Simulator */}
        <div className="xl:col-span-4 xl:sticky xl:top-20 space-y-3">
          {/* Simulator Mode Toggle: Dentro vs Fora do horário */}
          <div className="max-w-[360px] mx-auto bg-white border border-slate-200/80 rounded-[12px] p-1.5 flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setSimMode('dentro');
                handleResetTest('dentro');
              }}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                simMode === 'dentro'
                  ? 'bg-sky-50 text-sky-700'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              Dentro do horário
            </button>
            <button
              type="button"
              onClick={() => {
                setSimMode('fora');
                handleResetTest('fora');
              }}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                simMode === 'fora'
                  ? 'bg-amber-50 text-amber-800'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              Fora do horário
            </button>
          </div>

          <div className="bg-slate-900 rounded-[28px] p-3 shadow-xl max-w-[360px] mx-auto">
            {/* Phone Top Bar */}
            <div className="bg-[#075E54] text-white rounded-t-[20px] px-4 py-3 flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                  <Bot className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold truncate">
                    {activeCompany.name}
                  </div>
                  <div className="text-[10px] text-emerald-100">
                    {simMode === 'fora'
                      ? 'Simulando: Fora do horário'
                      : 'Simulando: Dentro do horário'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleResetTest()}
                className="p-1.5 rounded-full hover:bg-white/10"
                title="Reiniciar conversa de teste"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Simulated Messages */}
            <div className="whatsapp-canvas h-[380px] overflow-y-auto p-3 space-y-2.5">
              {simMessages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${
                    m.sender === 'user' ? 'justify-end' : 'justify-start'
                  }`}
                >
                  <div
                    className={`max-w-[88%] rounded-[10px] px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap shadow-2xs ${
                      m.sender === 'user'
                        ? 'bg-[#D9FDD3] text-slate-900'
                        : 'bg-white text-slate-800'
                    }`}
                  >
                    {m.text}
                    <div className="text-[9px] text-slate-400 text-right mt-1 tabular-nums">
                      {m.time}
                    </div>
                  </div>
                </div>
              ))}
              {isBotTyping && (
                <div className="flex justify-start">
                  <div className="max-w-[88%] rounded-[10px] px-3 py-2.5 text-xs bg-white text-slate-800 shadow-2xs flex items-center gap-1.5">
                    <span className="font-bold text-emerald-600 animate-pulse tracking-wide uppercase">DIGITANDO</span>
                    <span className="flex gap-0.5">
                      <span className="w-1.5 h-1.5 bg-emerald-600 rounded-full animate-bounce [animation-delay:-0.3s]"></span>
                      <span className="w-1.5 h-1.5 bg-emerald-600 rounded-full animate-bounce [animation-delay:-0.15s]"></span>
                      <span className="w-1.5 h-1.5 bg-emerald-600 rounded-full animate-bounce"></span>
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Quick Number Tester */}
            <div className="bg-[#F0F2F5] px-2.5 pt-2 pb-1 flex items-center gap-1.5 overflow-x-auto">
              {draft.options.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => handleSimReply(String(o.number))}
                  className="px-2.5 py-1 rounded-full bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 hover:border-sky-500 hover:text-sky-700 shrink-0 tabular-nums"
                >
                  Enviar {o.number}
                </button>
              ))}
            </div>

            {/* Simulator Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSimReply(simInput);
              }}
              className="bg-[#F0F2F5] rounded-b-[20px] p-2.5 flex items-center gap-2"
            >
              <input
                type="text"
                value={simInput}
                onChange={(e) => setSimInput(e.target.value)}
                placeholder="Digite 1, 2, 3..."
                className="flex-1 rounded-full bg-white px-3.5 py-1.5 text-xs text-slate-800 border border-slate-200 focus:outline-none"
              />
              <button
                type="submit"
                className="w-8 h-8 rounded-full bg-[#075E54] text-white flex items-center justify-center shrink-0 hover:bg-[#064c44]"
                aria-label="Enviar resposta de teste"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};

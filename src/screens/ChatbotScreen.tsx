import React, { useState, useEffect, useRef } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Bot,
  CheckCircle2,
  Clock,
  ListOrdered,
  Moon,
  Pencil,
  Play,
  Plus,
  PowerOff,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  Sun,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import {
  AiAgentConfig,
  AiAgentTone,
  ChatbotConfig,
  ChatbotOption,
  DEFAULT_AI_AGENT_CONFIG,
} from '../types/crm';
import {
  evaluateBusinessHours,
  interpolateTemplate,
} from '../utils/crmHelpers';
import { requestAiTriageReply } from '../services/aiApi';

interface SimMessage {
  id: string;
  sender: 'bot' | 'user' | 'system' | 'error';
  senderName?: string;
  text: string;
  time: string;
}

function getMergedAiAgent(cfg: ChatbotConfig, defaultSectorId: string): AiAgentConfig {
  return {
    ...DEFAULT_AI_AGENT_CONFIG,
    fallbackSectorId: defaultSectorId,
    ...(cfg.aiAgent || {}),
    sectorRules: {
      ...(cfg.aiAgent?.sectorRules || {}),
    },
  };
}

export const ChatbotScreen: React.FC = () => {
  const {
    activeCompany,
    activeUser,
    saasSegments,
    updateActiveCompany,
    openConfigTab,
    showToast,
    logAudit,
  } = useCrm();

  const canManageAi = activeUser.role !== 'usuario';

  const defaultSectorId = activeCompany.sectors[0]?.id || '';
  const [draft, setDraft] = useState<ChatbotConfig>(() => ({
    ...activeCompany.chatbot,
    aiAgent: getMergedAiAgent(activeCompany.chatbot, defaultSectorId),
  }));
  const lastSyncedChatbotRef = useRef<string>(JSON.stringify(activeCompany.chatbot));
  const [simMode, setSimMode] = useState<'dentro' | 'fora'>('dentro');
  const [simInput, setSimInput] = useState('');
  const [isBotTyping, setIsBotTyping] = useState<boolean>(false);
  const [simAiTurns, setSimAiTurns] = useState<number>(0);
  const [simTransferredSector, setSimTransferredSector] = useState<string>('');
  const simScrollRef = useRef<HTMLDivElement | null>(null);

  type AutoMsgEditTarget =
    | { kind: 'welcome'; title: string; subtitle: string; text: string }
    | { kind: 'transfer'; title: string; subtitle: string; text: string }
    | {
        kind: 'option';
        optionId: string;
        optionNumber: number;
        optionLabel: string;
        title: string;
        subtitle: string;
        text: string;
      };

  const [autoMsgEdit, setAutoMsgEdit] = useState<AutoMsgEditTarget | null>(null);
  const [autoMsgDraftText, setAutoMsgDraftText] = useState('');
  const [autoMsgConfirmStep, setAutoMsgConfirmStep] = useState(false);

  const aiAgent: AiAgentConfig = getMergedAiAgent(draft, defaultSectorId);
  const isBotEnabled = draft.enabled !== false;
  const isAiMode = Boolean(isBotEnabled && aiAgent.enabled);
  const isMenuMode = Boolean(isBotEnabled && !aiAgent.enabled);
  const isDisabledMode = !isBotEnabled;

  useEffect(() => {
    const incomingJson = JSON.stringify(activeCompany.chatbot);
    if (incomingJson !== lastSyncedChatbotRef.current) {
      lastSyncedChatbotRef.current = incomingJson;
      setDraft({
        ...activeCompany.chatbot,
        aiAgent: getMergedAiAgent(activeCompany.chatbot, activeCompany.sectors[0]?.id || ''),
      });
    }
  }, [activeCompany.chatbot, activeCompany.sectors]);

  const hoursStatus = evaluateBusinessHours(activeCompany.businessHours);

  function buildGreetingForMode(cfg: ChatbotConfig, mode: 'dentro' | 'fora'): string {
    const lines = cfg.options.map((o) => `*${o.number}* – ${o.label}`).join('\n');
    if (mode === 'fora' && activeCompany.businessHours.outOfHoursEnabled && cfg.trigger !== 'fora_horario') {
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
    if (cfg.aiAgent?.enabled) {
      return interpolateTemplate(
        cfg.aiAgent.greetingMessage || DEFAULT_AI_AGENT_CONFIG.greetingMessage,
        {
          empresa: activeCompany.name,
          horario_retorno: hoursStatus.nextOpeningLabel,
        }
      );
    }
    return lines ? `${cfg.welcomeMessage}\n\n${lines}` : cfg.welcomeMessage;
  }

  const [simMessages, setSimMessages] = useState<SimMessage[]>([]);

  const initSimulator = (cfg: ChatbotConfig, mode: 'dentro' | 'fora', immediate = false) => {
    setSimAiTurns(0);
    setSimTransferredSector('');
    setSimInput('');
    if (cfg.enabled === false) {
      setIsBotTyping(false);
      setSimMessages([
        {
          id: `sim-off-${Date.now()}`,
          sender: 'system',
          text: 'Atendimento automático e Agente de IA estão DESATIVADOS. Todas as mensagens entram direto na Caixa de Entrada para os atendentes humanos.',
          time: 'Agora',
        },
      ]);
      return;
    }
    if (cfg.aiAgent?.enabled && (mode === 'dentro' || cfg.trigger === 'fora_horario')) {
      setIsBotTyping(false);
      setSimMessages([
        {
          id: `sim-sys-${Date.now()}`,
          sender: 'system',
          text: `Modo Agente de IA ativo (${cfg.aiAgent.agentName || 'Assistente Virtual IA'}). Envie uma mensagem como cliente para testar a triagem e transferência automática por setor.`,
          time: 'Agora',
        },
      ]);
      return;
    }
    if (immediate) {
      setIsBotTyping(false);
      setSimMessages([
        {
          id: `sim-${Date.now()}`,
          sender: 'bot',
          text: buildGreetingForMode(cfg, mode),
          time: 'Agora',
        },
      ]);
      return;
    }
    setSimMessages([]);
    setIsBotTyping(true);
    setTimeout(() => {
      setSimMessages([
        {
          id: `sim-${Date.now()}`,
          sender: 'bot',
          text: buildGreetingForMode(cfg, mode),
          time: 'Agora',
        },
      ]);
      setIsBotTyping(false);
    }, 900);
  };

  useEffect(() => {
    initSimulator(draft, simMode, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCompany.id]);

  useEffect(() => {
    if (simScrollRef.current) {
      simScrollRef.current.scrollTop = simScrollRef.current.scrollHeight;
    }
  }, [simMessages, isBotTyping]);

  const updateAiAgent = (patch: Partial<AiAgentConfig>) => {
    setDraft((prev) => {
      const current = getMergedAiAgent(prev, defaultSectorId);
      return {
        ...prev,
        aiAgent: {
          ...current,
          ...patch,
        },
      };
    });
  };

  const persistChatbotChange = (
    nextDraft: ChatbotConfig,
    auditText: string,
    toastText: string,
    tone: 'success' | 'info' | 'warning' = 'success'
  ) => {
    const normalizedDraft: ChatbotConfig = {
      ...nextDraft,
      aiAgent: getMergedAiAgent(nextDraft, defaultSectorId),
    };
    setDraft(normalizedDraft);
    lastSyncedChatbotRef.current = JSON.stringify(normalizedDraft);
    updateActiveCompany((comp) => ({
      ...comp,
      chatbot: normalizedDraft,
    }));
    initSimulator(normalizedDraft, simMode, true);
    logAudit(auditText, activeCompany.name);
    showToast(toastText, tone);
  };

  const openAutoMsgEditor = (target: AutoMsgEditTarget) => {
    setAutoMsgEdit(target);
    setAutoMsgDraftText(target.text);
    setAutoMsgConfirmStep(false);
  };

  const closeAutoMsgEditor = () => {
    setAutoMsgEdit(null);
    setAutoMsgDraftText('');
    setAutoMsgConfirmStep(false);
  };

  const handleRequestAutoMsgConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!autoMsgEdit) return;
    if (!autoMsgDraftText.trim()) {
      showToast('Digite o texto da mensagem automática antes de salvar.', 'warning');
      return;
    }
    setAutoMsgConfirmStep(true);
  };

  const handleConfirmAutoMsgSave = () => {
    if (!autoMsgEdit) return;
    const cleaned = autoMsgDraftText.trim();
    if (!cleaned) return;

    if (autoMsgEdit.kind === 'welcome') {
      persistChatbotChange(
        { ...draft, welcomeMessage: cleaned },
        'Editou a mensagem automática de boas-vindas',
        'Mensagem de boas-vindas atualizada e salva!'
      );
    } else if (autoMsgEdit.kind === 'transfer') {
      persistChatbotChange(
        {
          ...draft,
          aiAgent: {
            ...aiAgent,
            transferMessageTemplate: cleaned,
          },
        },
        'Editou a mensagem automática de transferência da IA',
        'Mensagem de transferência atualizada e salva!'
      );
    } else if (autoMsgEdit.kind === 'option') {
      persistChatbotChange(
        {
          ...draft,
          options: draft.options.map((o) =>
            o.id === autoMsgEdit.optionId ? { ...o, replyText: cleaned } : o
          ),
        },
        `Editou a mensagem automática da opção ${autoMsgEdit.optionNumber}`,
        `Mensagem automática da opção ${autoMsgEdit.optionNumber} atualizada e salva!`
      );
    }
    closeAutoMsgEditor();
  };

  const handleToggleMasterEnabled = () => {
    if (!canManageAi) {
      showToast(
        'Apenas administradores ou master podem ativar ou desativar o atendimento automático e a IA.',
        'warning'
      );
      return;
    }
    const nextEnabled = draft.enabled === false;
    const nextDraft: ChatbotConfig = {
      ...draft,
      enabled: nextEnabled,
      aiAgent: {
        ...aiAgent,
        enabled: nextEnabled ? aiAgent.enabled : false,
      },
    };
    persistChatbotChange(
      nextDraft,
      nextEnabled
        ? 'Ativou atendimento automático / Agente de IA'
        : 'Desativou atendimento automático e Agente de IA',
      nextEnabled
        ? 'Atendimento automático reativado com sucesso!'
        : 'Agente de IA e atendimento automático desativados. Mensagens vão direto para humanos.',
      nextEnabled ? 'success' : 'info'
    );
  };

  const handleSelectAttendanceMode = (mode: 'ai' | 'menu' | 'disabled') => {
    if (!canManageAi) {
      showToast(
        'Apenas administradores ou master podem ativar ou desativar o Agente de IA.',
        'warning'
      );
      return;
    }
    if (mode === 'disabled') {
      const nextDraft: ChatbotConfig = {
        ...draft,
        enabled: false,
        aiAgent: {
          ...aiAgent,
          enabled: false,
        },
      };
      persistChatbotChange(
        nextDraft,
        'Desativou Agente de IA e atendimento automático (somente humanos)',
        'Agente de IA desativado! Todas as mensagens agora entram direto para atendentes humanos.',
        'info'
      );
      return;
    }

    const enableAi = mode === 'ai';
    const nextDraft: ChatbotConfig = {
      ...draft,
      enabled: true,
      aiAgent: {
        ...aiAgent,
        enabled: enableAi,
      },
      trigger: enableAi && draft.trigger === 'fora_horario' ? 'sempre' : draft.trigger,
    };
    persistChatbotChange(
      nextDraft,
      enableAi
        ? 'Ativou Agente de IA de primeiro atendimento'
        : 'Alterou primeiro atendimento para Menu Numerado Tradicional (IA desativada)',
      enableAi
        ? 'Agente de IA ativado com sucesso!'
        : 'Agente de IA desativado — Menu Numerado Tradicional ativo.',
      'success'
    );
  };

  const handleSave = () => {
    const normalizedDraft: ChatbotConfig = {
      ...draft,
      aiAgent: getMergedAiAgent(draft, defaultSectorId),
    };
    lastSyncedChatbotRef.current = JSON.stringify(normalizedDraft);
    updateActiveCompany((comp) => ({
      ...comp,
      chatbot: normalizedDraft,
    }));
    logAudit(
      normalizedDraft.enabled === false
        ? 'Salvou configuração com atendimento automático e IA desativados'
        : normalizedDraft.aiAgent?.enabled
        ? 'Atualizou Agente de IA de primeiro atendimento e triagem por setor'
        : 'Atualizou fluxo de atendimento automático (chatbot de menu)',
      activeCompany.name
    );
    showToast(
      normalizedDraft.enabled === false
        ? 'Configuração salva: atendimento automático e IA permanecem desativados.'
        : normalizedDraft.aiAgent?.enabled
        ? 'Agente de IA de primeiro atendimento salvo e ativado!'
        : 'Fluxo de atendimento automático salvo na nuvem com sucesso!',
      'success'
    );
  };

  const handleResetTest = (modeOverride?: 'dentro' | 'fora') => {
    const targetMode = modeOverride || simMode;
    if (modeOverride) {
      setSimMode(modeOverride);
    }
    initSimulator(draft, targetMode, false);
    if (!modeOverride) {
      showToast('Simulador reiniciado com as configurações atuais.', 'info');
    }
  };

  const handleSimReply = async (choiceText: string) => {
    const trimmed = choiceText.trim();
    if (!trimmed || isBotTyping) return;

    const userMsg: SimMessage = {
      id: `u-${Date.now()}`,
      sender: 'user',
      text: trimmed,
      time: 'Agora',
    };

    const nextHistory = [...simMessages, userMsg];
    setSimMessages(nextHistory);
    setSimInput('');

    // If out-of-hours absence applies and trigger isn't fora_horario, show OOH behavior
    if (
      simMode === 'fora' &&
      activeCompany.businessHours.outOfHoursEnabled &&
      draft.trigger !== 'fora_horario'
    ) {
      setIsBotTyping(true);
      setTimeout(() => {
        setSimMessages((prev) => [
          ...prev,
          {
            id: `ooh-${Date.now()}`,
            sender: 'bot',
            text: buildGreetingForMode(draft, 'fora'),
            time: 'Agora',
          },
        ]);
        setIsBotTyping(false);
      }, 700);
      return;
    }

    // Real AI Agent First-Contact Triage Simulation
    if (isAiMode) {
      if (simTransferredSector) {
        setSimMessages((prev) => [
          ...prev,
          {
            id: `sys-done-${Date.now()}`,
            sender: 'system',
            text: `Esta conversa já foi transferida para o setor "${simTransferredSector}". A IA parou de responder para que um atendente humano assuma. Clique no botão reiniciar acima para simular outro cliente.`,
            time: 'Agora',
          },
        ]);
        return;
      }

      setIsBotTyping(true);
      const nicheSeg = saasSegments.find((s) => s.id === activeCompany.niche);
      const payloadMessages = nextHistory
        .filter((m) => m.sender === 'user' || m.sender === 'bot')
        .map((m) => ({
          sender: m.sender === 'user' ? ('client' as const) : ('agent' as const),
          senderName: m.sender === 'bot' ? aiAgent.agentName : undefined,
          type: 'text' as const,
          text: m.text,
          timestamp: m.time,
        }));

      const res = await requestAiTriageReply({
        companyId: activeCompany.id || 'laema',
        companyName: activeCompany.name,
        nicheLabel: nicheSeg?.label || activeCompany.niche,
        contactName: 'Cliente Simulação',
        agentName: aiAgent.agentName || 'Assistente Virtual IA',
        tone: aiAgent.tone || 'cordial',
        instructions: aiAgent.instructions || '',
        transferMessageTemplate: aiAgent.transferMessageTemplate || '',
        collectNameBeforeTransfer: Boolean(aiAgent.collectNameBeforeTransfer),
        aiTurnsUsed: simAiTurns,
        maxTurnsBeforeTransfer: aiAgent.maxTurnsBeforeTransfer || 4,
        fallbackSectorId: aiAgent.fallbackSectorId || defaultSectorId,
        sectors: activeCompany.sectors.map((sec) => ({
          id: sec.id,
          name: sec.name,
          description: sec.description,
          aiRule: aiAgent.sectorRules?.[sec.id] || '',
        })),
        messages: payloadMessages,
      });

      setIsBotTyping(false);

      if (!res.ok || !res.reply) {
        setSimMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            sender: 'error',
            text:
              res.error ||
              'Não foi possível consultar o Agente de IA no momento.',
            time: 'Agora',
          },
        ]);
        return;
      }

      const nextTurns = simAiTurns + 1;
      setSimAiTurns(nextTurns);

      const additions: SimMessage[] = [
        {
          id: `ai-${Date.now()}`,
          sender: 'bot',
          senderName: aiAgent.agentName || 'Assistente Virtual IA',
          text: res.reply,
          time: 'Agora',
        },
      ];

      if (res.action === 'transfer' && res.targetSectorName) {
        setSimTransferredSector(res.targetSectorName);
        additions.push({
          id: `tr-${Date.now() + 1}`,
          sender: 'system',
          text: `Transferido automaticamente pela IA para o setor: ${res.targetSectorName}${res.reason ? `\nMotivo: ${res.reason}` : ''}`,
          time: 'Agora',
        });
      }

      setSimMessages((prev) => [...prev, ...additions]);
      return;
    }

    // Traditional Numbered Menu Simulation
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
    }, 900);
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

  const quickAiExamples = [
    'Oi, bom dia!',
    'Preciso da 2ª via do meu boleto',
    'Quero fazer um pedido',
    'Quero falar com um atendente',
  ];

  return (
    <div className="p-4 lg:p-6 max-w-[1440px] mx-auto space-y-6">
      {/* Header Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            Atendimento automático & Agente de IA
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Escolha entre o Agente de IA conversacional (que faz o primeiro atendimento e transfere para o setor certo) ou o menu numerado tradicional.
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
          {/* Master Enable/Disable Toggle Card */}
          <div className="bg-white border border-slate-200/80 rounded-[12px] p-5 flex items-center justify-between gap-4 shadow-2xs">
            <div className="flex items-center gap-3">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${draft.enabled !== false ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display font-bold text-sm text-slate-900">
                  Status do Atendimento Automático / Robô / IA
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {draft.enabled !== false
                    ? 'Ativado: O sistema responde automaticamente com IA ou menu antes de um atendente humano assumir.'
                    : 'Desativado: O atendimento automático e a IA estão desligados. Todas as mensagens entram direto para os operadores humanos.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleToggleMasterEnabled}
              disabled={!canManageAi}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed ${draft.enabled !== false ? 'bg-emerald-600' : 'bg-slate-300'}`}
            >
              <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${draft.enabled !== false ? 'translate-x-5' : 'translate-x-0'}`} />
            </button>
          </div>

          {/* Primary Mode Selector: AI Agent vs Numbered Menu vs Disabled */}
          <div className="bg-white border border-slate-200/80 rounded-[12px] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="font-display font-bold text-sm text-slate-900">
                  Modo de primeiro atendimento
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Defina quem recebe o cliente primeiro antes de um usuário humano assumir a conversa.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {isAiMode && (
                  <>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-violet-100 text-violet-800 text-[11px] font-bold">
                      <Sparkles className="w-3.5 h-3.5" />
                      Agente de IA ativo
                    </span>
                    {canManageAi && (
                      <button
                        type="button"
                        onClick={() => handleSelectAttendanceMode('disabled')}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition-colors cursor-pointer"
                        title="Desligar o Agente de IA e enviar mensagens direto para atendentes humanos"
                      >
                        <PowerOff className="w-3.5 h-3.5" />
                        Desativar Agente de IA
                      </button>
                    )}
                  </>
                )}
                {isMenuMode && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-sky-100 text-sky-800 text-[11px] font-bold">
                    <ListOrdered className="w-3.5 h-3.5" />
                    Menu Numerado ativo (IA desativada)
                  </span>
                )}
                {isDisabledMode && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold border border-slate-200">
                    <PowerOff className="w-3.5 h-3.5 text-rose-600" />
                    Agente de IA desativado
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <button
                type="button"
                disabled={!canManageAi}
                onClick={() => handleSelectAttendanceMode('ai')}
                className={`text-left p-4 rounded-[12px] border-2 transition-all disabled:opacity-60 disabled:cursor-not-allowed ${
                  isAiMode
                    ? 'border-[#6D28D9] bg-violet-50/70 shadow-2xs'
                    : 'border-slate-200 hover:border-violet-300 bg-white'
                }`}
              >
                <div className="flex items-center gap-2">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      isAiMode
                        ? 'bg-[#6D28D9] text-white'
                        : 'bg-violet-100 text-violet-700'
                    }`}
                  >
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-slate-900">
                      Agente de IA (Triagem Inteligente)
                    </div>
                    <div className="text-[11px] font-medium text-violet-700">
                      Conversa natural + transferência por setor
                    </div>
                  </div>
                </div>
                <p className="text-xs text-slate-600 mt-2.5 leading-relaxed">
                  A IA conversa primeiro com o cliente, entende o assunto pelas mensagens naturais e transfere automaticamente para o setor correto. Quando um atendente humano clicar em <strong>Assumir conversa</strong>, a IA para imediatamente.
                </p>
              </button>

              <button
                type="button"
                disabled={!canManageAi}
                onClick={() => handleSelectAttendanceMode('menu')}
                className={`text-left p-4 rounded-[12px] border-2 transition-all disabled:opacity-60 disabled:cursor-not-allowed ${
                  isMenuMode
                    ? 'border-sky-600 bg-sky-50/70 shadow-2xs'
                    : 'border-slate-200 hover:border-sky-300 bg-white'
                }`}
              >
                <div className="flex items-center gap-2">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      isMenuMode
                        ? 'bg-sky-600 text-white'
                        : 'bg-sky-100 text-sky-700'
                    }`}
                  >
                    <ListOrdered className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-slate-900">
                      Menu Numerado Tradicional
                    </div>
                    <div className="text-[11px] font-medium text-sky-700">
                      Opções fixas (1, 2, 3...)
                    </div>
                  </div>
                </div>
                <p className="text-xs text-slate-600 mt-2.5 leading-relaxed">
                  Envia uma lista numerada clássica no WhatsApp para o cliente digitar o número do setor ou receber uma resposta automática pré-definida, sem usar IA.
                </p>
              </button>

              <button
                type="button"
                disabled={!canManageAi}
                onClick={() => handleSelectAttendanceMode('disabled')}
                className={`text-left p-4 rounded-[12px] border-2 transition-all disabled:opacity-60 disabled:cursor-not-allowed ${
                  isDisabledMode
                    ? 'border-rose-500 bg-rose-50/60 shadow-2xs'
                    : 'border-slate-200 hover:border-rose-300 bg-white'
                }`}
              >
                <div className="flex items-center gap-2">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      isDisabledMode
                        ? 'bg-rose-600 text-white'
                        : 'bg-rose-100 text-rose-700'
                    }`}
                  >
                    <UserCheck className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-slate-900">
                      Desativado (Somente Humano)
                    </div>
                    <div className="text-[11px] font-medium text-rose-700">
                      Sem IA e sem menu automático
                    </div>
                  </div>
                </div>
                <p className="text-xs text-slate-600 mt-2.5 leading-relaxed">
                  Desliga completamente o Agente de IA e o robô de menu. Todas as mensagens dos clientes chegam diretamente na Caixa de Entrada para os atendentes humanos.
                </p>
              </button>
            </div>
            {!canManageAi && (
              <p className="mt-2.5 text-xs text-slate-500">
                Apenas usuários Master ou Administrativo podem ativar ou desativar o Agente de IA.
              </p>
            )}
          </div>

          {/* AI Agent Configuration Card (visible when AI Mode is enabled) */}
          {isAiMode && (
            <div className="bg-white border border-violet-200 rounded-[12px] p-5 space-y-5 shadow-2xs">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-violet-100 pb-4">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-violet-100 text-[#6D28D9] flex items-center justify-center shrink-0">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-display font-bold text-base text-slate-900">
                      Configuração do Agente de IA — {activeCompany.name}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Personalize o comportamento, o limite de interações e quando a IA deve encaminhar para cada setor.
                    </p>
                  </div>
                </div>
                {canManageAi && (
                  <button
                    type="button"
                    onClick={() => handleSelectAttendanceMode('disabled')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition-colors cursor-pointer shrink-0"
                  >
                    <PowerOff className="w-3.5 h-3.5" />
                    Desativar Agente de IA
                  </button>
                )}
              </div>

              {/* Agent Identity, Tone, Max Turns, Fallback Sector */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nome do Agente de IA
                  </label>
                  <input
                    type="text"
                    value={aiAgent.agentName}
                    onChange={(e) => updateAiAgent({ agentName: e.target.value })}
                    placeholder="Ex.: Bia, Assistente Virtual, Atendente IA"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-[#6D28D9]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Tom de comunicação
                  </label>
                  <select
                    value={aiAgent.tone}
                    onChange={(e) =>
                      updateAiAgent({ tone: e.target.value as AiAgentTone })
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-[#6D28D9]"
                  >
                    <option value="cordial">Cordial e acolhedor (WhatsApp humanizado)</option>
                    <option value="profissional">Profissional e corporativo</option>
                    <option value="objetivo">Direto e objetivo</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Máximo de interações antes de transferir
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={aiAgent.maxTurnsBeforeTransfer}
                      onChange={(e) =>
                        updateAiAgent({
                          maxTurnsBeforeTransfer: Math.max(
                            1,
                            Math.min(10, Number(e.target.value) || 4)
                          ),
                        })
                      }
                      className="w-20 rounded-lg border border-slate-300 px-3 py-2 text-sm text-center tabular-nums"
                    />
                    <span className="text-xs text-slate-500">
                      mensagens da IA (evita conversas longas sem encaminhar)
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Setor padrão (quando cliente pedir humano ou atingir o limite)
                  </label>
                  <select
                    value={aiAgent.fallbackSectorId || defaultSectorId}
                    onChange={(e) =>
                      updateAiAgent({ fallbackSectorId: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-[#6D28D9]"
                  >
                    {activeCompany.sectors.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Business Instructions */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Instruções e contexto da empresa para a IA
                </label>
                <p className="text-[11px] text-slate-500 mb-1.5">
                  Explique o que sua empresa faz, informações básicas que a IA pode responder e o que deve sempre encaminhar para um humano.
                </p>
                <textarea
                  rows={4}
                  value={aiAgent.instructions}
                  onChange={(e) => updateAiAgent({ instructions: e.target.value })}
                  placeholder="Ex.: Somos uma distribuidora de cosméticos no atacado. Atendemos salões e revendedores. Pedidos mínimos, boletos e negociações devem ser encaminhados para o setor correspondente."
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-[#6D28D9]"
                />
              </div>

              {/* Transfer Message Template */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Modelo de mensagem ao transferir para o setor
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      openAutoMsgEditor({
                        kind: 'transfer',
                        title: 'Editar mensagem automática de transferência',
                        subtitle:
                          'Use {{setor}} para inserir automaticamente o nome do setor escolhido pela IA.',
                        text: aiAgent.transferMessageTemplate || '',
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-violet-200 bg-violet-50 hover:bg-violet-100 text-[#6D28D9] text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                    Editar
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 mb-1.5">
                  Use <code className="px-1 py-0.5 rounded bg-slate-100 text-slate-700">{'{{setor}}'}</code> para inserir automaticamente o nome do setor escolhido pela IA.
                </p>
                <div className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-800 whitespace-pre-wrap leading-relaxed min-h-[56px]">
                  {aiAgent.transferMessageTemplate || (
                    <span className="text-slate-400 italic">Nenhuma mensagem definida.</span>
                  )}
                </div>
              </div>

              {/* Sector Routing Rules */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <div className="flex items-center gap-2">
                  <ArrowRightLeft className="w-4 h-4 text-[#6D28D9]" />
                  <h4 className="font-display font-bold text-sm text-slate-900">
                    Regras de encaminhamento por setor ({activeCompany.sectors.length})
                  </h4>
                </div>
                <p className="text-xs text-slate-500">
                  Descreva que tipos de assuntos a IA deve transferir para cada setor cadastrado nesta empresa.
                </p>

                <div className="space-y-2.5">
                  {activeCompany.sectors.map((sector) => (
                    <div
                      key={sector.id}
                      className="p-3.5 rounded-[10px] bg-slate-50 border border-slate-200/80 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: sector.color || '#6D28D9' }}
                          />
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {sector.name}
                          </span>
                        </div>
                        {sector.description && (
                          <span className="text-[11px] text-slate-500 truncate max-w-[55%]">
                            {sector.description}
                          </span>
                        )}
                      </div>
                      <input
                        type="text"
                        value={aiAgent.sectorRules?.[sector.id] || ''}
                        onChange={(e) =>
                          updateAiAgent({
                            sectorRules: {
                              ...(aiAgent.sectorRules || {}),
                              [sector.id]: e.target.value,
                            },
                          })
                        }
                        placeholder={`Quando encaminhar para ${sector.name}? Ex.: boletos, notas fiscais, novos pedidos, suporte...`}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-[#6D28D9]"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Extra Toggles */}
              <div className="pt-2 border-t border-slate-100 space-y-2.5">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(aiAgent.collectNameBeforeTransfer)}
                    onChange={(e) =>
                      updateAiAgent({
                        collectNameBeforeTransfer: e.target.checked,
                      })
                    }
                    className="mt-0.5 rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                  />
                  <span className="text-xs text-slate-700">
                    <strong>Pedir o nome do cliente</strong> antes de transferir quando o contato estiver salvo apenas como número de telefone.
                  </span>
                </label>

                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={aiAgent.fallbackToMenuOnError !== false}
                    onChange={(e) =>
                      updateAiAgent({
                        fallbackToMenuOnError: e.target.checked,
                      })
                    }
                    className="mt-0.5 rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                  />
                  <span className="text-xs text-slate-700">
                    <strong>Contingência automática:</strong> se a IA estiver temporariamente indisponível, enviar o menu numerado abaixo para que o cliente nunca fique sem resposta.
                  </span>
                </label>
              </div>
            </div>
          )}

          {/* Activation Trigger */}
          <div className="bg-white border border-slate-200/80 rounded-[12px] p-5">
            <h3 className="font-display font-bold text-sm text-slate-900 mb-3">
              {isAiMode
                ? 'Quando o Agente de IA deve atender primeiro'
                : 'Quando ativar o menu automático'}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {(
                [
                  {
                    value: 'sempre',
                    title: 'Sempre antes do atendente',
                    desc: isAiMode
                      ? 'A IA faz o primeiro atendimento em toda nova conversa e transfere para o setor.'
                      : 'Faz a triagem inicial em todas as novas conversas.',
                  },
                  {
                    value: 'sem_atendente',
                    title: 'Sem atendente online',
                    desc: 'Ativa quando nenhum atendente da empresa estiver online.',
                  },
                  {
                    value: 'fora_horario',
                    title: 'Fora do horário',
                    desc: 'Ativa apenas fora do expediente configurado.',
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

          {/* Welcome Message (Menu Mode / Fallback) */}
          <div className="bg-white border border-slate-200/80 rounded-[12px] p-5">
            <div className="flex items-start justify-between gap-3 mb-2">
              <div>
                <label className="block font-display font-bold text-sm text-slate-900">
                  {isAiMode
                    ? 'Mensagem de boas-vindas do menu de contingência'
                    : 'Mensagem de boas-vindas'}
                </label>
                {isAiMode && (
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Usada apenas se a contingência para o menu numerado estiver ativada ou se você voltar para o modo tradicional.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  openAutoMsgEditor({
                    kind: 'welcome',
                    title: 'Editar mensagem de boas-vindas',
                    subtitle:
                      'Esta mensagem é enviada automaticamente ao cliente no início do atendimento pelo menu.',
                    text: draft.welcomeMessage || '',
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-violet-50 hover:border-violet-300 hover:text-[#6D28D9] text-slate-700 text-xs font-semibold transition-colors cursor-pointer shrink-0"
              >
                <Pencil className="w-3.5 h-3.5" />
                Editar
              </button>
            </div>
            <div className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-800 whitespace-pre-wrap leading-relaxed min-h-[72px]">
              {draft.welcomeMessage || (
                <span className="text-slate-400 italic">Nenhuma mensagem definida.</span>
              )}
            </div>
          </div>

          {/* Numbered Options */}
          <div className="bg-white border border-slate-200/80 rounded-[12px] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-sm text-slate-900">
                  {isAiMode
                    ? 'Opções do menu numerado (contingência / modo tradicional)'
                    : 'Opções numeradas do menu'}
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
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="block text-[11px] font-medium text-slate-500">
                        Mensagem de resposta automática
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          openAutoMsgEditor({
                            kind: 'option',
                            optionId: opt.id,
                            optionNumber: opt.number,
                            optionLabel: opt.label,
                            title: `Editar mensagem automática — Opção ${opt.number}`,
                            subtitle: opt.label
                              ? `Enviada automaticamente quando o cliente escolher "${opt.label}".`
                              : 'Enviada automaticamente quando o cliente escolher esta opção.',
                            text: opt.replyText || '',
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-violet-50 hover:border-violet-300 hover:text-[#6D28D9] text-slate-700 text-[11px] font-semibold transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        Editar
                      </button>
                    </div>
                    <div className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed min-h-[48px]">
                      {opt.replyText || (
                        <span className="text-slate-400 italic">
                          Nenhuma mensagem cadastrada. Clique em Editar para definir.
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* No-response Fallback */}
          <div className="bg-white border border-slate-200/80 rounded-[12px] p-5">
            <h3 className="font-display font-bold text-sm text-slate-900 mb-3">
              Se o cliente não responder ao atendimento automático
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
                    noResponseMinutes: Number(e.target.value) || 10,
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
                  Reenviar mensagem e criar follow-up automático
                </option>
                <option value="encerrar">Encerrar atendimento automaticamente</option>
                <option value="deixar_fila">Deixar aguardando na fila</option>
              </select>
            </div>
            <p className="mt-2.5 text-xs text-slate-500">
              O encerramento automático só ocorre quando já houve pelo menos uma conversa com um atendente humano e a última mensagem foi enviada por esse atendente, após{' '}
              <strong className="text-slate-700">
                {draft.noResponseAction === 'encerrar'
                  ? Math.max(1, Number(draft.noResponseMinutes) || 10)
                  : 10}{' '}
                minutos
              </strong>{' '}
              sem resposta do cliente. Atendimentos sem nenhuma interação de atendente (mesmo com resposta automática/IA) ou cuja última mensagem seja do cliente nunca são encerrados automaticamente.
            </p>
            {draft.noResponseAction === 'encerrar' && (
              <div className="mt-3 pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600">
                <span>
                  Ao encerrar automaticamente por inatividade, o cliente receberá a mensagem avisando que o atendimento foi finalizado e que ele pode chamar novamente a qualquer momento.
                </span>
                <button
                  type="button"
                  onClick={() => openConfigTab('motivos')}
                  className="text-xs font-semibold text-[#6D28D9] hover:text-[#5B21B6] whitespace-nowrap shrink-0"
                >
                  Personalizar mensagem →
                </button>
              </div>
            )}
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
            <div
              className={`${
                isAiMode ? 'bg-[#5B21B6]' : 'bg-[#075E54]'
              } text-white rounded-t-[20px] px-4 py-3 flex items-center justify-between transition-colors`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                  {isAiMode ? (
                    <Sparkles className="w-4 h-4" />
                  ) : (
                    <Bot className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold truncate">
                    {isAiMode ? aiAgent.agentName || activeCompany.name : activeCompany.name}
                  </div>
                  <div className="text-[10px] text-white/80">
                    {simMode === 'fora'
                      ? 'Simulando: Fora do horário'
                      : isAiMode
                      ? 'Simulador real · Agente de IA'
                      : 'Simulando: Menu numerado'}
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
            <div
              ref={simScrollRef}
              className="whatsapp-canvas h-[390px] overflow-y-auto p-3 space-y-2.5"
            >
              {simMessages.map((m) => {
                if (m.sender === 'system') {
                  return (
                    <div key={m.id} className="flex justify-center">
                      <div className="max-w-[92%] rounded-xl px-3 py-2 text-[11px] leading-relaxed whitespace-pre-wrap bg-emerald-50 border border-emerald-200 text-emerald-900 text-center shadow-2xs flex items-start gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        <span className="text-left">{m.text}</span>
                      </div>
                    </div>
                  );
                }
                if (m.sender === 'error') {
                  return (
                    <div key={m.id} className="flex justify-center">
                      <div className="max-w-[92%] rounded-xl px-3 py-2 text-[11px] leading-relaxed whitespace-pre-wrap bg-amber-50 border border-amber-300 text-amber-900 shadow-2xs flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>{m.text}</span>
                      </div>
                    </div>
                  );
                }
                return (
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
                      {m.sender === 'bot' && m.senderName && (
                        <div className="text-[10px] font-bold text-[#6D28D9] mb-0.5">
                          {m.senderName}
                        </div>
                      )}
                      {m.text}
                      <div className="text-[9px] text-slate-400 text-right mt-1 tabular-nums">
                        {m.time}
                      </div>
                    </div>
                  </div>
                );
              })}
              {isBotTyping && (
                <div className="flex justify-start">
                  <div className="max-w-[88%] rounded-[10px] px-3 py-2.5 text-xs bg-white text-slate-800 shadow-2xs flex items-center gap-1.5">
                    <span
                      className={`font-bold animate-pulse tracking-wide uppercase ${
                        isAiMode ? 'text-[#6D28D9]' : 'text-emerald-600'
                      }`}
                    >
                      {isAiMode ? 'IA ANALISANDO' : 'DIGITANDO'}
                    </span>
                    <span className="flex gap-0.5">
                      <span
                        className={`w-1.5 h-1.5 rounded-full animate-bounce [animation-delay:-0.3s] ${
                          isAiMode ? 'bg-[#6D28D9]' : 'bg-emerald-600'
                        }`}
                      ></span>
                      <span
                        className={`w-1.5 h-1.5 rounded-full animate-bounce [animation-delay:-0.15s] ${
                          isAiMode ? 'bg-[#6D28D9]' : 'bg-emerald-600'
                        }`}
                      ></span>
                      <span
                        className={`w-1.5 h-1.5 rounded-full animate-bounce ${
                          isAiMode ? 'bg-[#6D28D9]' : 'bg-emerald-600'
                        }`}
                      ></span>
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Quick Tester Buttons */}
            <div className="bg-[#F0F2F5] px-2.5 pt-2 pb-1 flex items-center gap-1.5 overflow-x-auto">
              {isAiMode
                ? quickAiExamples.map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      disabled={isBotTyping}
                      onClick={() => void handleSimReply(sample)}
                      className="px-2.5 py-1 rounded-full bg-white border border-violet-200 text-[11px] font-medium text-violet-800 hover:border-[#6D28D9] hover:bg-violet-50 shrink-0 disabled:opacity-50"
                    >
                      {sample}
                    </button>
                  ))
                : draft.options.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      disabled={isBotTyping}
                      onClick={() => void handleSimReply(String(o.number))}
                      className="px-2.5 py-1 rounded-full bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 hover:border-sky-500 hover:text-sky-700 shrink-0 tabular-nums disabled:opacity-50"
                    >
                      Enviar {o.number}
                    </button>
                  ))}
            </div>

            {/* Simulator Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSimReply(simInput);
              }}
              className="bg-[#F0F2F5] rounded-b-[20px] p-2.5 flex items-center gap-2"
            >
              <input
                type="text"
                value={simInput}
                onChange={(e) => setSimInput(e.target.value)}
                placeholder={
                  isAiMode
                    ? 'Escreva como um cliente...'
                    : 'Digite 1, 2, 3...'
                }
                className="flex-1 rounded-full bg-white px-3.5 py-1.5 text-xs text-slate-800 border border-slate-200 focus:outline-none"
              />
              <button
                type="submit"
                disabled={isBotTyping || !simInput.trim()}
                className={`w-8 h-8 rounded-full text-white flex items-center justify-center shrink-0 disabled:opacity-50 ${
                  isAiMode
                    ? 'bg-[#6D28D9] hover:bg-[#5B21B6]'
                    : 'bg-[#075E54] hover:bg-[#064c44]'
                }`}
                aria-label="Enviar resposta de teste"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        </div>
      </div>

      {/* Modal: Editar Mensagem Automática com Confirmação */}
      {autoMsgEdit && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-[14px] border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-violet-100 text-[#6D28D9] flex items-center justify-center shrink-0">
                  <Pencil className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-display font-bold text-sm text-slate-900 truncate">
                    {autoMsgConfirmStep ? 'Confirmar alteração' : autoMsgEdit.title}
                  </h3>
                  <p className="text-[11px] text-slate-500 truncate">
                    {autoMsgEdit.subtitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeAutoMsgEditor}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!autoMsgConfirmStep ? (
              <form onSubmit={handleRequestAutoMsgConfirm} className="p-5 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Texto da mensagem automática
                  </label>
                  <textarea
                    rows={5}
                    required
                    value={autoMsgDraftText}
                    onChange={(e) => setAutoMsgDraftText(e.target.value)}
                    placeholder="Digite o texto corrigido da mensagem automática..."
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-[#6D28D9]"
                    autoFocus
                  />
                </div>
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={closeAutoMsgEditor}
                    className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Salvar alteração
                  </button>
                </div>
              </form>
            ) : (
              <div className="p-5 space-y-4">
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="text-xs text-amber-900 leading-relaxed">
                    <strong>Confirme a alteração:</strong> esta mensagem será usada imediatamente nos próximos atendimentos automáticos desta empresa.
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold text-slate-500 mb-1.5">
                    Prévia da nova mensagem:
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed max-h-48 overflow-y-auto">
                    {autoMsgDraftText.trim()}
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setAutoMsgConfirmStep(false)}
                    className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Voltar e ajustar
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmAutoMsgSave}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Confirmar e salvar
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

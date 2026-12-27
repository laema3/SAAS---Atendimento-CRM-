import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  CalendarClock,
  Check,
  CheckCheck,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Film,
  Forward,
  Image as ImageIcon,
  Info,
  Kanban,
  Loader2,
  Lock,
  MessageSquareText,
  Mic,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Pause,
  Play,
  Phone,
  Plus,
  RefreshCw,
  Reply,
  Search,
  Send,
  Smartphone,
  Sparkles,
  Tag,
  User,
  UserCheck,
  X,
  ZoomIn,
  Pencil,
  Trash2,
} from 'lucide-react';
import {
  deduplicateConversationMessages,
  phoneMatchKey,
  useCrm,
} from '../context/CrmContext';
import { ContactAvatar } from '../components/ContactAvatar';
import { NICHE_META } from '../data/seedData';
import {
  ChannelType,
  ChatMessage,
  Contact,
  Conversation,
  DEFAULT_CLOSING_CLIENT_MESSAGE,
  DEFAULT_CLOSING_REASONS,
  QuickReply,
  QuotedReplyRef,
  cleanPixKeyValue,
  getCompanyWhatsAppLines,
  getMenuSectionLabel,
  isWhatsAppLineConnected,
  resolveCompanyFeatures,
  resolvePixKeyType,
} from '../types/crm';
import {
  buildClosingClientMessage,
  buildReopenFieldsForConversation,
  computeFollowUpGroup,
  downloadFile,
  ensureMessageTimestampWithDate,
  formatCurrentTime,
  getConversationActivityDayKeyInTimezone,
  getConversationCardSummary,
  getConversationReopenDetails,
  getDateKeyInTimezone,
  getInitials,
  getLocalIsoDate,
  getTimeWithOffset,
  interpolateTemplate,
  isClosingLifecycleMessage,
  isConversationVisibleToUser,
  isReopenLifecycleMessage,
  maskPhoneForRole,
  parseDisplayTimestampSortKey,
  parseMessageTimestampMs,
  sliceMessagesSinceLastClosure,
} from '../utils/crmHelpers';
import {
  resolveFunnelAutomationConfig,
  syncDealForConversationEvent,
} from '../utils/funnelAutomation';
import {
  deleteWhatsAppMessage,
  editWhatsAppMessage,
  sendWhatsAppMessage,
  storeMessageMediaOnServer,
} from '../services/whatsappApi';
import { sendMetaMessage } from '../services/metaApi';
import {
  summarizeConversationWithAi,
  transcribeAudioMessage,
} from '../services/aiApi';

const CHANNEL_BADGE_META: Record<
  ChannelType,
  { label: string; className: string }
> = {
  whatsapp: {
    label: 'WhatsApp',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  instagram: {
    label: 'Instagram',
    className: 'bg-pink-50 text-[#E1306C] border-pink-200',
  },
  facebook: {
    label: 'Facebook',
    className: 'bg-blue-50 text-[#1877F2] border-blue-200',
  },
};

type SlaPulseLevel = 'none' | 'green' | 'blue' | 'red';

function normalizeSlaCompareText(text: string): string {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isAutomatedAgentMsg(
  m: ChatMessage,
  outOfHoursMessage?: string
): boolean {
  if (m.sender !== 'agent') return false;
  const id = m.id || '';
  if (
    id.startsWith('wa-auto-') ||
    id.startsWith('wa-ai-') ||
    id.startsWith('meta-auto-') ||
    id.startsWith('meta-ai-') ||
    id.startsWith('meta-ooh-')
  ) {
    return true;
  }
  const sn = (m.senderName || '').toLowerCase();
  if (
    sn.startsWith('atendimento automático') ||
    sn.startsWith('ausência automática') ||
    sn.startsWith('agendamento automático') ||
    sn.includes('fora de horário') ||
    sn.includes('fora do horário') ||
    sn.includes('chatbot')
  ) {
    return true;
  }
  const msgNorm = normalizeSlaCompareText(m.text || '');
  if (msgNorm) {
    if (
      msgNorm.includes('fora do nosso horario') ||
      msgNorm.includes('fora do hosso horario') ||
      msgNorm.includes('fora do horario de expediente') ||
      msgNorm.includes('fora do horario de atendimento')
    ) {
      return true;
    }
    if (outOfHoursMessage) {
      const templateHead = normalizeSlaCompareText(
        outOfHoursMessage.split('{')[0] || ''
      ).slice(0, 48);
      if (templateHead.length >= 18 && msgNorm.includes(templateHead)) {
        return true;
      }
    }
  }
  return false;
}

function formatSlaWaitLabel(waitMinutes: number): string {
  if (waitMinutes < 60) {
    return `${waitMinutes} min sem atendimento`;
  }
  if (waitMinutes < 24 * 60) {
    const hours = Math.floor(waitMinutes / 60);
    const mins = waitMinutes % 60;
    return mins > 0
      ? `${hours}h ${mins}min sem atendimento`
      : `${hours}h sem atendimento`;
  }
  const days = Math.floor(waitMinutes / (24 * 60));
  const remHours = Math.floor((waitMinutes % (24 * 60)) / 60);
  return remHours > 0
    ? `${days}d ${remHours}h sem atendimento`
    : `${days}d sem atendimento`;
}

function getConversationSlaAlert(
  conv: Conversation,
  contactCreatedAt: string | undefined,
  nowMs: number,
  outOfHoursMessage?: string
): { level: SlaPulseLevel; waitMinutes: number } {
  if (conv.status === 'finalizada' || conv.aiTriageStatus === 'ativo') {
    return { level: 'none', waitMinutes: 0 };
  }

  const allMsgs = Array.isArray(conv.messages) ? conv.messages : [];
  if (allMsgs.length === 0 && !conv.reopenedAtMs && !conv.reopenedAt) {
    return { level: 'none', waitMinutes: 0 };
  }

  const getMsgMs = (m: ChatMessage): number =>
    typeof m.timestampMs === 'number' && m.timestampMs > 946_684_800_000
      ? m.timestampMs
      : parseMessageTimestampMs(m.timestamp, m.id, contactCreatedAt);

  // Determine the exact reopen boundary timestamp so reopened conversations ALWAYS
  // restart their waiting timer from ZERO at the moment of reopening (never pulling
  // historical wait times from before the conversation was closed/reopened).
  let reopenBoundaryMs = 0;
  if (typeof conv.reopenedAtMs === 'number' && conv.reopenedAtMs > 946_684_800_000) {
    reopenBoundaryMs = Math.max(reopenBoundaryMs, conv.reopenedAtMs);
  }
  if (conv.reopenedAt) {
    const parsedReopen = parseMessageTimestampMs(
      conv.reopenedAt,
      undefined,
      contactCreatedAt
    );
    if (parsedReopen > 946_684_800_000 && parsedReopen <= nowMs + 120_000) {
      reopenBoundaryMs = Math.max(reopenBoundaryMs, parsedReopen);
    }
  }
  for (const m of allMsgs) {
    if (!m) continue;
    if (isClosingLifecycleMessage(m) || isReopenLifecycleMessage(m)) {
      const ts = getMsgMs(m);
      if (ts > 946_684_800_000 && ts <= nowMs + 120_000) {
        reopenBoundaryMs = Math.max(reopenBoundaryMs, ts);
      }
    }
  }

  const rawCycleMsgs = sliceMessagesSinceLastClosure(allMsgs, contactCreatedAt);
  // Strictly discard any historical message older than the reopen boundary
  const msgs =
    reopenBoundaryMs > 0
      ? rawCycleMsgs.filter((m) => {
          const ts = getMsgMs(m);
          return ts >= reopenBoundaryMs - 1000;
        })
      : rawCycleMsgs;

  let lastHumanAgentIdx = -1;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (
      msgs[i].sender === 'agent' &&
      !isAutomatedAgentMsg(msgs[i], outOfHoursMessage)
    ) {
      lastHumanAgentIdx = i;
      break;
    }
  }

  const tailAfterHuman = msgs.slice(lastHumanAgentIdx + 1);
  let waitStartMs = 0;

  // Considera mensagens em aberto tanto do expediente quanto após o horário de expediente (inclusive virada de dia)
  for (const m of tailAfterHuman) {
    if (m.sender === 'client') {
      const ts = getMsgMs(m);
      if (ts > 946_684_800_000 && ts <= nowMs + 60_000) {
        waitStartMs = reopenBoundaryMs > 0 ? Math.max(ts, reopenBoundaryMs) : ts;
        break;
      }
    }
  }

  if (!waitStartMs && conv.unanswered) {
    for (let i = tailAfterHuman.length - 1; i >= 0; i--) {
      const ts = getMsgMs(tailAfterHuman[i]);
      if (ts > 946_684_800_000 && ts <= nowMs + 60_000) {
        waitStartMs = reopenBoundaryMs > 0 ? Math.max(ts, reopenBoundaryMs) : ts;
        break;
      }
    }
  }

  // If the conversation was just reopened and no human agent has replied yet in this new cycle,
  // count waiting time from ZERO starting at the reopen moment (as if it just arrived).
  if (!waitStartMs && reopenBoundaryMs > 0 && lastHumanAgentIdx === -1) {
    waitStartMs = reopenBoundaryMs;
  }

  if (!waitStartMs) {
    return { level: 'none', waitMinutes: 0 };
  }

  const elapsedMs = Math.max(0, nowMs - waitStartMs);
  const waitMinutes = Math.max(0, Math.floor(elapsedMs / 60_000));
  if (elapsedMs > 10 * 60 * 1000) {
    return { level: 'red', waitMinutes };
  }
  if (elapsedMs > 5 * 60 * 1000) {
    return { level: 'blue', waitMinutes };
  }
  if (elapsedMs > 3 * 60 * 1000) {
    return { level: 'green', waitMinutes };
  }

  return { level: 'none', waitMinutes: 0 };
}

const getContactAvatarBg = (name: string): string => {
  const map: Record<string, string> = {
    'marcos pereira': '#059669',
    'padaria pão dourado': '#B45309',
    'ana ribeiro': '#2563EB',
    'roberto alves': '#7C3AED',
    'cond. jardim das flores': '#065F46',
    'luiza martins': '#9D174D',
  };
  const key = name.trim().toLowerCase();
  if (map[key]) return map[key];
  const colors = ['#059669', '#B45309', '#2563EB', '#7C3AED', '#065F46', '#9D174D'];
  let sum = 0;
  for (let i = 0; i < name.length; i++) sum += name.charCodeAt(i);
  return colors[sum % colors.length];
};

const getScreenshotTagBadgeClass = (tag: string): string => {
  const lower = tag.toLowerCase();
  if (lower.includes('orçamento') || lower.includes('orcamento')) {
    return 'bg-[#FEF3C7] text-[#92400E]';
  }
  if (lower.includes('comercial')) {
    return 'bg-[#EDE9FE] text-[#5B21B6]';
  }
  if (lower.includes('ativo') || lower.includes('concluido')) {
    return 'bg-[#D1FAE5] text-[#065F46]';
  }
  if (lower.includes('inadimplente') || lower.includes('atrasado')) {
    return 'bg-[#FFE4E6] text-[#9F1239]';
  }
  if (lower.includes('residencial')) {
    return 'bg-[#E0F2FE] text-[#0369A1]';
  }
  return 'bg-slate-100 text-slate-700';
};

export const CaixaEntradaScreen: React.FC = () => {
  const {
    activeCompany,
    activeUser,
    selectedConversationId,
    setSelectedConversationId,
    activeSectorId,
    userSectors,
    switchActiveSectorWithPassword,
    draftInboxMessage,
    setDraftInboxMessage,
    updateActiveCompany,
    sendInternalMessage,
    addNotification,
    scheduleFollowUpOnServer,
    logAudit,
    saasSegments,
    showToast,
  } = useCrm();

  const isMaster = activeUser.role === 'master';
  const canManageTagsAndAi = activeUser.role !== 'usuario';

  const [searchTerm, setSearchTerm] = useState('');
  const [filterTab, setFilterTab] = useState<
    | 'todas'
    | 'minhas'
    | 'fila'
    | 'ia'
    | 'chatbot'
    | 'grupos'
    | 'nao_lidas'
    | 'sem_resposta'
    | 'fechadas'
  >('todas');
  const [channelFilter, setChannelFilter] = useState<'todos' | ChannelType>(
    'todos'
  );
  const [messageInput, setMessageInput] = useState('');
  const [selectedQuickReply, setSelectedQuickReply] = useState<QuickReply | null>(null);
  const [sendWithoutTitleToggle, setSendWithoutTitleToggle] = useState(false);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [replyingToMessage, setReplyingToMessage] = useState<QuotedReplyRef | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [forwardingMessage, setForwardingMessage] = useState<ChatMessage | null>(null);
  const [forwardSearch, setForwardSearch] = useState('');
  const [forwardSelectedContactIds, setForwardSelectedContactIds] = useState<string[]>([]);
  const [isForwarding, setIsForwarding] = useState(false);

  const handleStartEditMessage = (msg: ChatMessage) => {
    if (msg.deleted || msg.sender !== 'agent') return;
    if (!isConversationClaimedByMe) {
      showToast('Clique em "Assumir conversa" para editar esta mensagem.', 'warning');
      return;
    }
    setReplyingToMessage(null);
    setEditingMessageId(msg.id);
    setMessageInput(msg.text || '');
    setOpenMessageMenuId(null);
    window.setTimeout(() => {
      messageInputRef.current?.focus();
    }, 30);
  };

  const handleCancelEdit = () => {
    setEditingMessageId(null);
    setMessageInput('');
  };

  const handleDeleteMessage = async (msgId: string) => {
    if (!activeConversation) return;
    const targetMsg = activeConversation.messages.find((m) => m.id === msgId);
    if (!targetMsg || targetMsg.deleted) return;
    setOpenMessageMenuId(null);
    if (editingMessageId === msgId) {
      setEditingMessageId(null);
      setMessageInput('');
    }
    const delNowMs = Date.now();
    const targetConvId = activeConversation.id;

    // Tombstone instead of array removal so background sync never resurrects deleted messages
    updateActiveCompany(
      (comp) => ({
        ...comp,
        conversations: comp.conversations.map((c) => {
          if (c.id !== targetConvId) return c;
          const nextMsgs = c.messages.map((m) =>
            m.id === msgId
              ? {
                  ...m,
                  deleted: true,
                  deletedAt: delNowMs,
                  text: 'Mensagem apagada',
                  mediaUrl: undefined,
                  fileName: undefined,
                  pixKey: undefined,
                }
              : m
          );
          const isLast = c.messages[c.messages.length - 1]?.id === msgId;
          return {
            ...c,
            messages: nextMsgs,
            lastMessage: isLast ? 'Mensagem apagada' : c.lastMessage,
          };
        }),
      }),
      { immediate: true }
    );

    const activeChannel: ChannelType =
      activeConversation.channel || activeContact?.channel || 'whatsapp';
    const waMsgId = resolveWaMessageId(targetMsg);
    if (
      activeChannel === 'whatsapp' &&
      waMsgId &&
      (activeContact?.phone || activeContact?.whatsappJid)
    ) {
      const delRes = await deleteWhatsAppMessage(
        activeContact?.phone || activeContact?.whatsappJid || '',
        waMsgId,
        activeContact?.whatsappJid,
        activeConversation.connectionId
      );
      if (!delRes.ok) {
        showToast(
          `Mensagem apagada no CRM, mas o WhatsApp retornou: ${
            delRes.error || 'não foi possível apagar para todos'
          }`,
          'warning'
        );
        return;
      }
      showToast('Mensagem apagada para todos no WhatsApp.', 'success');
      return;
    }

    showToast('Mensagem apagada.', 'info');
  };

  const handleStartForwardMessage = (msg: ChatMessage) => {
    if (msg.deleted) return;
    setOpenMessageMenuId(null);
    setForwardingMessage(msg);
    setForwardSearch('');
    setForwardSelectedContactIds([]);
  };

  const handleToggleForwardContact = (contactId: string) => {
    setForwardSelectedContactIds((prev) =>
      prev.includes(contactId)
        ? prev.filter((id) => id !== contactId)
        : [...prev, contactId]
    );
  };

  const handleConfirmForwardMessage = async () => {
    if (!forwardingMessage || forwardSelectedContactIds.length === 0 || isForwarding) {
      return;
    }
    setIsForwarding(true);
    try {
      const msg = forwardingMessage;
      const isMediaMsg =
        msg.type === 'image' ||
        msg.type === 'video' ||
        msg.type === 'audio' ||
        msg.type === 'pdf';

      let resolvedMediaDataUrl: string | undefined;
      if (isMediaMsg) {
        if (msg.mediaUrl && msg.mediaUrl.startsWith('data:')) {
          resolvedMediaDataUrl = msg.mediaUrl;
        } else {
          const mediaQs = buildMediaQueryParams(msg);
          const candidateUrl =
            msg.mediaUrl && !msg.mediaUrl.includes('whatsapp_kitchen')
              ? msg.mediaUrl.startsWith('/api/whatsapp/media-raw/') &&
                !msg.mediaUrl.includes('?')
                ? `${msg.mediaUrl}?${mediaQs}`
                : msg.mediaUrl
              : `/api/whatsapp/media-raw/${encodeURIComponent(
                  activeCompany.id || 'laema'
                )}/${encodeURIComponent(msg.id)}?${mediaQs}`;
          try {
            const resp = await fetch(candidateUrl);
            if (resp.ok) {
              const blob = await resp.blob();
              resolvedMediaDataUrl = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onloadend = () =>
                  typeof reader.result === 'string'
                    ? resolve(reader.result)
                    : reject(new Error('Falha ao converter mídia'));
                reader.onerror = () => reject(new Error('Falha ao ler mídia'));
                reader.readAsDataURL(blob);
              });
            }
          } catch {
            resolvedMediaDataUrl = undefined;
          }
        }
      }

      const rawCaption = msg.pixKey || msg.text || '';
      const isPlaceholderCaption =
        rawCaption === '[Imagem recebida]' ||
        rawCaption === '[Imagem enviada]' ||
        rawCaption === '[Vídeo recebido]' ||
        rawCaption === '[Vídeo enviado]' ||
        rawCaption === '[Áudio recebido]' ||
        rawCaption === '[Áudio enviado]' ||
        rawCaption === '[Arquivo recebido]';
      const forwardText = isMediaMsg
        ? isPlaceholderCaption
          ? ''
          : rawCaption
        : rawCaption || msg.fileName || '';

      if (!forwardText && !resolvedMediaDataUrl) {
        showToast(
          'Não foi possível carregar a mídia original para encaminhar.',
          'warning'
        );
        return;
      }

      const nowMs = Date.now();
      const nowTime = formatCurrentTime(nowMs);
      const selectedContacts = forwardSelectedContactIds
        .map((id) => activeCompany.contacts.find((c) => c.id === id))
        .filter((c): c is Contact => Boolean(c));

      let deliveredCount = 0;
      const failedNames: string[] = [];
      const createdEntries: Array<{
        contact: Contact;
        chatMsg: ChatMessage;
      }> = [];

      for (let i = 0; i < selectedContacts.length; i += 1) {
        const targetContact = selectedContacts[i];
        const existingConv = activeCompany.conversations.find(
          (c) => c.contactId === targetContact.id
        );
        const connId =
          existingConv?.connectionId || activeConversation?.connectionId || 'default';
        const fwdMsgId = `msg-fwd-${nowMs}-${i}`;
        const sendRes =
          targetContact.phone || targetContact.whatsappJid
            ? await sendWhatsAppMessage(
                targetContact.phone || targetContact.whatsappJid || '',
                forwardText,
                targetContact.whatsappJid,
                undefined,
                resolvedMediaDataUrl && isMediaMsg
                  ? {
                      mediaUrl: resolvedMediaDataUrl,
                      mediaType: msg.type as 'image' | 'video' | 'audio' | 'pdf',
                      fileName: msg.fileName,
                      clientMsgId: fwdMsgId,
                    }
                  : undefined,
                undefined,
                connId
              )
            : { ok: false, error: 'Contato sem telefone/WhatsApp' };

        if (resolvedMediaDataUrl && isMediaMsg) {
          void storeMessageMediaOnServer(
            fwdMsgId,
            resolvedMediaDataUrl,
            msg.fileName,
            msg.type as 'image' | 'video' | 'audio' | 'pdf',
            connId
          );
        }

        const displayText =
          forwardText ||
          (msg.type === 'image'
            ? '[Imagem enviada]'
            : msg.type === 'video'
            ? '[Vídeo enviado]'
            : msg.type === 'audio'
            ? '[Áudio enviado]'
            : msg.fileName
            ? `[Arquivo] ${msg.fileName}`
            : 'Mensagem encaminhada');

        const chatMsg: ChatMessage = {
          id: fwdMsgId,
          waMessageId: sendRes.ok ? sendRes.messageId : undefined,
          sender: 'agent',
          senderName: activeUser.name,
          omitSenderName: true,
          forwarded: true,
          type: resolvedMediaDataUrl && isMediaMsg ? msg.type : 'text',
          text: displayText,
          mediaUrl: resolvedMediaDataUrl && isMediaMsg ? resolvedMediaDataUrl : undefined,
          fileName: resolvedMediaDataUrl && isMediaMsg ? msg.fileName : undefined,
          fileSize: resolvedMediaDataUrl && isMediaMsg ? msg.fileSize : undefined,
          duration: resolvedMediaDataUrl && isMediaMsg ? msg.duration : undefined,
          timestamp: nowTime,
          timestampMs: nowMs + i,
          read: true,
        };

        createdEntries.push({ contact: targetContact, chatMsg });
        if (sendRes.ok) {
          deliveredCount += 1;
        } else {
          failedNames.push(
            `${targetContact.name} (${sendRes.error || 'falha no WhatsApp'})`
          );
        }
      }

      if (createdEntries.length > 0) {
        updateActiveCompany(
          (comp) => {
            const nextConversations = [...comp.conversations];
            const fallbackSectorId =
              activeConversation?.sectorId || comp.sectors[0]?.id || 'sec-geral';
            for (const entry of createdEntries) {
              const idx = nextConversations.findIndex(
                (c) => c.contactId === entry.contact.id
              );
              if (idx >= 0) {
                const existing = nextConversations[idx];
                nextConversations[idx] = {
                  ...existing,
                  lastMessage: entry.chatMsg.text,
                  lastMessageTime: nowTime,
                  messages: [...existing.messages, entry.chatMsg],
                };
              } else {
                nextConversations.unshift({
                  id: `conv-fwd-${nowMs}-${entry.contact.id}`,
                  contactId: entry.contact.id,
                  sectorId: fallbackSectorId,
                  assigneeId: activeUser.id,
                  claimedByAssignee: true,
                  claimedAt: nowMs,
                  channel: 'whatsapp',
                  connectionId: activeConversation?.connectionId || 'default',
                  status: 'aberta',
                  unreadCount: 0,
                  unanswered: false,
                  transfersCount: 0,
                  startedAt: nowTime,
                  durationMinutes: 0,
                  firstResponseMinutes: 0,
                  lastMessage: entry.chatMsg.text,
                  lastMessageTime: nowTime,
                  messages: [entry.chatMsg],
                });
              }
            }
            return {
              ...comp,
              conversations: nextConversations,
            };
          },
          { immediate: true }
        );
      }

      setForwardingMessage(null);
      setForwardSelectedContactIds([]);
      setForwardSearch('');

      if (failedNames.length === 0) {
        showToast(
          `Mensagem encaminhada para ${deliveredCount} ${
            deliveredCount === 1 ? 'contato' : 'contatos'
          }!`,
          'success'
        );
      } else if (deliveredCount > 0) {
        showToast(
          `Encaminhada para ${deliveredCount}, mas falhou para: ${failedNames
            .slice(0, 2)
            .join(', ')}`,
          'warning'
        );
      } else {
        showToast(
          `Não foi possível encaminhar no WhatsApp: ${failedNames[0] || 'erro ao enviar'}`,
          'warning'
        );
      }
    } finally {
      setIsForwarding(false);
    }
  };
  const [openMessageMenuId, setOpenMessageMenuId] = useState<string | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const messageInputRef = useRef<HTMLInputElement>(null);

  // Internal team conversation / note shortcut (always available below client composer)
  const [internalNoteInput, setInternalNoteInput] = useState('');
  const [internalMentionQuery, setInternalMentionQuery] = useState<string | null>(null);
  const [internalMentionStart, setInternalMentionStart] = useState<number>(-1);
  const [internalMentionIdx, setInternalMentionIdx] = useState(0);
  const internalNoteTextareaRef = useRef<HTMLTextAreaElement>(null);

  const internalMentionCandidates = useMemo(() => {
    if (internalMentionQuery === null) return [] as Array<{ id: string; name: string; subtitle: string }>;
    const q = internalMentionQuery.trim().toLowerCase();
    const list: Array<{ id: string; name: string; subtitle: string }> = [
      { id: 'all', name: 'Todos', subtitle: 'Notificar toda a equipe' },
      ...activeCompany.users
        .filter((u) => u.id !== activeUser.id)
        .map((u) => ({
          id: u.id,
          name: u.name,
          subtitle:
            u.role === 'master'
              ? 'Master'
              : u.role === 'administrativo'
              ? 'Administrativo'
              : 'Atendente',
        })),
    ];
    if (!q) return list.slice(0, 8);
    return list
      .filter((item) => item.name.toLowerCase().includes(q))
      .slice(0, 8);
  }, [internalMentionQuery, activeCompany.users, activeUser.id]);

  const handleInternalNoteChange = (val: string, cursorPos?: number) => {
    setInternalNoteInput(val);
    const caret = typeof cursorPos === 'number' ? cursorPos : val.length;
    const beforeCaret = val.slice(0, caret);
    const mentionMatch = beforeCaret.match(/(?:^|\s)@([^\s@]*)$/);
    if (mentionMatch) {
      const atIdx = beforeCaret.lastIndexOf('@');
      setInternalMentionStart(atIdx);
      setInternalMentionQuery(mentionMatch[1] || '');
      setInternalMentionIdx(0);
    } else {
      setInternalMentionQuery(null);
      setInternalMentionStart(-1);
    }
  };

  const handleInsertInternalMention = (candidate: { id: string; name: string }) => {
    const el = internalNoteTextareaRef.current;
    const caret = el ? el.selectionStart ?? internalNoteInput.length : internalNoteInput.length;
    const start = internalMentionStart >= 0 ? internalMentionStart : internalNoteInput.lastIndexOf('@', caret);
    const before = start >= 0 ? internalNoteInput.slice(0, start) : internalNoteInput;
    const after = internalNoteInput.slice(caret);
    const inserted = `@${candidate.name} `;
    const nextVal = `${before}${inserted}${after}`;
    setInternalNoteInput(nextVal);
    setInternalMentionQuery(null);
    setInternalMentionStart(-1);
    setInternalMentionIdx(0);
    window.setTimeout(() => {
      if (el) {
        const pos = before.length + inserted.length;
        el.focus();
        el.setSelectionRange(pos, pos);
      }
    }, 10);
  };

  const handleTriggerAtMentionButton = () => {
    const el = internalNoteTextareaRef.current;
    const caret = el ? el.selectionStart ?? internalNoteInput.length : internalNoteInput.length;
    const needsSpace = caret > 0 && !/\s$/.test(internalNoteInput.slice(0, caret));
    const prefix = needsSpace ? ' @' : '@';
    const nextVal = `${internalNoteInput.slice(0, caret)}${prefix}${internalNoteInput.slice(caret)}`;
    const nextCaret = caret + prefix.length;
    handleInternalNoteChange(nextVal, nextCaret);
    window.setTimeout(() => {
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    }, 10);
  };

  const handleSendInternalNote = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = internalNoteInput.trim();
    if (!trimmed || !activeConversation) return;

    const nowMs = Date.now();
    const nowTime = formatCurrentTime(nowMs);
    const lowerText = trimmed.toLowerCase();
    const mentionedAll = /(?:^|\s)@todos(?:\b|$)/i.test(trimmed);
    const mentionedUsers = activeCompany.users.filter(
      (u) =>
        u.id !== activeUser.id &&
        lowerText.includes(`@${u.name.trim().toLowerCase()}`)
    );

    const noteMsg: ChatMessage = {
      id: `note-int-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
      sender: 'system',
      senderName: activeUser.name,
      type: 'text',
      text: trimmed,
      timestamp: nowTime,
      timestampMs: nowMs,
      read: true,
      isInternalNote: true,
      mentionedUserIds: mentionedAll
        ? ['all']
        : mentionedUsers.map((u) => u.id),
      mentionedUserNames: mentionedAll
        ? ['Todos']
        : mentionedUsers.map((u) => u.name),
    };

    const targetConvId = activeConversation.id;
    updateActiveCompany(
      (comp) => ({
        ...comp,
        conversations: comp.conversations.map((c) =>
          c.id === targetConvId
            ? {
                ...c,
                messages: [...c.messages, noteMsg],
              }
            : c
        ),
      }),
      { immediate: true }
    );

    // Bridge to real-time internal team chat so tagged colleagues (or team) receive immediate alert
    const contextPrefix = activeContact?.name
      ? `[Conversa: ${activeContact.name}] `
      : '';
    if (mentionedUsers.length > 0 && !mentionedAll) {
      for (const u of mentionedUsers) {
        sendInternalMessage(`${contextPrefix}${trimmed}`, u.id, u.name);
      }
    } else {
      sendInternalMessage(`${contextPrefix}${trimmed}`, 'all', 'Equipe');
    }

    setInternalNoteInput('');
    setInternalMentionQuery(null);
    setInternalMentionStart(-1);
    setInternalMentionIdx(0);
    showToast(
      mentionedUsers.length > 0 && !mentionedAll
        ? `Nota interna enviada para ${mentionedUsers.map((u) => u.name).join(', ')}.`
        : 'Nota interna salva e enviada para a equipe.',
      'success'
    );
    window.setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 50);
  };
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferSectorId, setTransferSectorId] = useState('');
  const [transferAssigneeId, setTransferAssigneeId] = useState('');
  const [transferNote, setTransferNote] = useState('');
  const [headerTagsOpen, setHeaderTagsOpen] = useState(false);
  const [newQuickTagName, setNewQuickTagName] = useState('');
  const [newQuickTagColor, setNewQuickTagColor] = useState('#6D28D9');
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);

  // Audio Transcription & AI Conversation Summary state
  const [transcribingMessageIds, setTranscribingMessageIds] = useState<
    Record<string, boolean>
  >({});
  const [aiSummaryPanelOpen, setAiSummaryPanelOpen] = useState(false);
  const [aiSummaryLoading, setAiSummaryLoading] = useState(false);
  const [aiSummaryError, setAiSummaryError] = useState<string | null>(null);
  const [transcribingAllAudios, setTranscribingAllAudios] = useState(false);
  const [showContactDetails, setShowContactDetails] = useState<boolean>(() => {
    try {
      return localStorage.getItem('laema_inbox_show_contact_details') === 'true';
    } catch {
      return false;
    }
  });
  const toggleContactDetails = (next?: boolean) => {
    setShowContactDetails((prev) => {
      const value = typeof next === 'boolean' ? next : !prev;
      try {
        localStorage.setItem('laema_inbox_show_contact_details', value ? 'true' : 'false');
      } catch {}
      return value;
    });
  };
  const [mobileView, setMobileView] = useState<'list' | 'chat'>('list');

  // Closing reason modal states
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [selectedCloseReasonId, setSelectedCloseReasonId] = useState('');
  const [closeNote, setCloseNote] = useState('');
  const [sendClosingNotice, setSendClosingNotice] = useState(true);
  const [addingInlineReason, setAddingInlineReason] = useState(false);
  const [inlineReasonLabel, setInlineReasonLabel] = useState('');
  const [inlineReasonColor, setInlineReasonColor] = useState('#6D28D9');

  // Interactive media playback states
  const [playingMediaId, setPlayingMediaId] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [lightboxVideo, setLightboxVideo] = useState<{ url: string; title?: string } | null>(null);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const headerActionsScrollRef = useRef<HTMLDivElement | null>(null);
  const [headerActionsScrollState, setHeaderActionsScrollState] = useState({
    canLeft: false,
    canRight: false,
  });

  const syncHeaderActionsScroll = () => {
    const el = headerActionsScrollRef.current;
    if (!el) return;
    const canLeft = el.scrollLeft > 4;
    const canRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setHeaderActionsScrollState((prev) =>
      prev.canLeft === canLeft && prev.canRight === canRight
        ? prev
        : { canLeft, canRight }
    );
  };

  const scrollHeaderActionsBy = (deltaX: number) => {
    const el = headerActionsScrollRef.current;
    if (!el) return;
    el.scrollBy({ left: deltaX, behavior: 'smooth' });
  };

  useEffect(() => {
    syncHeaderActionsScroll();
    const el = headerActionsScrollRef.current;
    if (!el) return;
    const onResize = () => syncHeaderActionsScroll();
    window.addEventListener('resize', onResize);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => syncHeaderActionsScroll());
      ro.observe(el);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      if (ro) ro.disconnect();
    };
  }, [selectedConversationId, mobileView]);

  const handleTogglePlayAudio = (msgId: string, mediaUrl?: string) => {
    if (playingMediaId === msgId) {
      if (currentAudioRef.current) {
        currentAudioRef.current.pause();
        currentAudioRef.current = null;
      }
      setPlayingMediaId(null);
      return;
    }

    if (currentAudioRef.current) {
      currentAudioRef.current.pause();
      currentAudioRef.current = null;
    }

    setPlayingMediaId(msgId);

    if (mediaUrl) {
      let finalPlayUrl = mediaUrl;
      if (mediaUrl.startsWith('data:')) {
        try {
          const arr = mediaUrl.split(',');
          const mimeMatch = arr[0].match(/:(.*?);/);
          const mime = mimeMatch ? mimeMatch[1] : 'audio/ogg';
          const bstr = atob(arr[1]);
          let n = bstr.length;
          const u8arr = new Uint8Array(n);
          while (n--) {
            u8arr[n] = bstr.charCodeAt(n);
          }
          const blob = new Blob([u8arr], { type: mime });
          finalPlayUrl = URL.createObjectURL(blob);
        } catch {}
      }

      const audio = new Audio(finalPlayUrl);
      currentAudioRef.current = audio;
      audio.onended = () => {
        setPlayingMediaId(null);
        currentAudioRef.current = null;
      };
      audio.onerror = () => {
        playSynthesizedAudioPreview();
      };
      audio.play().catch(() => {
        playSynthesizedAudioPreview();
      });
    } else {
      playSynthesizedAudioPreview();
    }
  };

  const playSynthesizedAudioPreview = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) {
        setTimeout(() => setPlayingMediaId(null), 1500);
        return;
      }
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.3);
      osc.frequency.exponentialRampToValueAtTime(550, ctx.currentTime + 0.6);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.01, ctx.currentTime + 1.2);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 1.2);
      setTimeout(() => {
        setPlayingMediaId(null);
        try { ctx.close(); } catch {}
      }, 1500);
    } catch {
      setTimeout(() => setPlayingMediaId(null), 1500);
    }
  };

  const [recoveringMediaId, setRecoveringMediaId] = useState<string | null>(null);
  const [failedMediaIds, setFailedMediaIds] = useState<Record<string, boolean>>(() => {
    try {
      const saved = sessionStorage.getItem('laema_failed_media_ids');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed as Record<string, boolean>;
      }
    } catch {}
    return {};
  });
  const markMediaFailed = (msgId: string) => {
    setFailedMediaIds((prev) => {
      if (prev[msgId]) return prev;
      const next = { ...prev, [msgId]: true };
      try {
        sessionStorage.setItem('laema_failed_media_ids', JSON.stringify(next));
      } catch {}
      return next;
    });
  };
  const attemptedAutoRecoverIdsRef = useRef<Set<string>>(new Set());
  const syncedLocalMediaIdsRef = useRef<Set<string>>(new Set());

  const createBlobUrlFromDataUrl = (
    mediaUrl: string,
    fallbackMime = 'application/pdf'
  ): string | null => {
    try {
      if (!mediaUrl.startsWith('data:')) return mediaUrl;
      const commaIdx = mediaUrl.indexOf(',');
      if (commaIdx <= 0) return null;
      const header = mediaUrl.slice(0, commaIdx);
      const base64 = mediaUrl.slice(commaIdx + 1);
      const mimeMatch = header.match(/data:([^;]+)/i);
      let mime = mimeMatch ? mimeMatch[1].trim() : fallbackMime;
      if (
        fallbackMime === 'application/pdf' &&
        (!mime || mime === 'application/octet-stream')
      ) {
        mime = 'application/pdf';
      }
      const binStr = atob(base64);
      const len = binStr.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binStr.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: mime });
      return URL.createObjectURL(blob);
    } catch {
      return null;
    }
  };

  const openBlobUrlInNewTab = (url: string) => {
    try {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch {
      showToast('Não foi possível abrir o arquivo em outra aba.', 'warning');
    }
  };

  const buildMediaQueryParams = (msg?: ChatMessage): string => {
    const params = new URLSearchParams();
    params.set('companyId', activeCompany.id || 'laema');
    if (activeContact?.whatsappJid) {
      params.set('remoteJid', activeContact.whatsappJid);
    }
    if (activeContact?.phone) {
      params.set('phone', activeContact.phone);
    }
    if (msg?.id) {
      const tsMatch = msg.id.match(/^m-(\d{13})/);
      if (tsMatch) params.set('timestamp', tsMatch[1]);
    }
    return params.toString();
  };

  const downloadMediaUrlAsBlob = async (
    mediaUrl: string,
    fallbackFileName = 'documento.pdf',
    msgForRecovery?: ChatMessage
  ) => {
    try {
      let hrefUrl = mediaUrl;
      let revokeAfter = false;

      if (mediaUrl.startsWith('data:')) {
        const blobUrl = createBlobUrlFromDataUrl(
          mediaUrl,
          fallbackFileName.toLowerCase().endsWith('.pdf')
            ? 'application/pdf'
            : 'application/octet-stream'
        );
        if (!blobUrl) {
          showToast('Formato de arquivo inválido para download.', 'warning');
          return;
        }
        hrefUrl = blobUrl;
        revokeAfter = true;
      } else {
        if (msgForRecovery) setRecoveringMediaId(msgForRecovery.id);
        try {
          const res = await fetch(mediaUrl, { cache: 'no-store' });
          if (!res.ok) {
            if (msgForRecovery) {
              await recoverMediaForMessage(msgForRecovery, 'download', false);
            } else {
              showToast('Arquivo indisponível no servidor no momento.', 'warning');
            }
            return;
          }
          const blob = await res.blob();
          if (!blob || blob.size === 0) {
            showToast('O arquivo retornado está vazio.', 'warning');
            return;
          }
          hrefUrl = URL.createObjectURL(blob);
          revokeAfter = true;
        } finally {
          if (msgForRecovery) {
            setRecoveringMediaId((cur) => (cur === msgForRecovery.id ? null : cur));
          }
        }
      }

      const a = document.createElement('a');
      a.href = hrefUrl;
      a.download = fallbackFileName;
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      if (revokeAfter) {
        setTimeout(() => URL.revokeObjectURL(hrefUrl), 60_000);
      }
    } catch {
      showToast('Não foi possível baixar o arquivo.', 'warning');
    }
  };

  const openMediaInNewTab = async (
    mediaUrl: string,
    fallbackMime = 'application/pdf',
    msgForRecovery?: ChatMessage
  ) => {
    try {
      if (mediaUrl.startsWith('data:')) {
        const bUrl = createBlobUrlFromDataUrl(mediaUrl, fallbackMime);
        if (bUrl) {
          openBlobUrlInNewTab(bUrl);
          setTimeout(() => URL.revokeObjectURL(bUrl), 120_000);
        }
        return;
      }

      if (msgForRecovery) setRecoveringMediaId(msgForRecovery.id);
      try {
        const res = await fetch(mediaUrl, { cache: 'no-store' });
        if (!res.ok) {
          if (msgForRecovery) {
            await recoverMediaForMessage(msgForRecovery, 'open_pdf', false);
          } else {
            showToast('Arquivo indisponível no servidor no momento.', 'warning');
          }
          return;
        }
        const rawBlob = await res.blob();
        const typedBlob =
          rawBlob.type && rawBlob.type !== 'application/octet-stream'
            ? rawBlob
            : new Blob([rawBlob], { type: fallbackMime });
        const bUrl = URL.createObjectURL(typedBlob);
        openBlobUrlInNewTab(bUrl);
        setTimeout(() => URL.revokeObjectURL(bUrl), 120_000);
      } finally {
        if (msgForRecovery) {
          setRecoveringMediaId((cur) => (cur === msgForRecovery.id ? null : cur));
        }
      }
    } catch {
      showToast('Não foi possível abrir o arquivo.', 'warning');
    }
  };

  const recoverMediaForMessage = async (
    msg: ChatMessage,
    actionAfter?: 'download' | 'open_pdf' | 'image' | 'video' | 'audio',
    silent = false
  ): Promise<string | null> => {
    const cid = activeCompany.id || 'laema';
    if (!silent) {
      setRecoveringMediaId(msg.id);
    }
    try {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 14000);
      const qs = buildMediaQueryParams(msg);
      const r = await fetch(
        `/api/whatsapp/media/${encodeURIComponent(msg.id)}?${qs}`,
        {
          headers: { 'X-Company-Id': cid },
          cache: 'no-store',
          signal: controller.signal,
        }
      ).finally(() => window.clearTimeout(timeoutId));

      if (r.ok) {
        const data = (await r.json()) as {
          ok?: boolean;
          mediaUrl?: string;
          rawUrl?: string;
          fileName?: string;
        } | null;

        if (data?.ok && data.mediaUrl) {
          const recoveredDataUrl = data.mediaUrl;
          const storedUrl = data.rawUrl || recoveredDataUrl;
          const recoveredName = data.fileName || msg.fileName;
          setFailedMediaIds((prev) => {
            if (!prev[msg.id]) return prev;
            const next = { ...prev };
            delete next[msg.id];
            return next;
          });
          updateActiveCompany((comp) => ({
            ...comp,
            conversations: comp.conversations.map((c) => ({
              ...c,
              messages: c.messages.map((m) =>
                m.id === msg.id
                  ? {
                      ...m,
                      mediaUrl: storedUrl,
                      fileName: m.fileName || recoveredName,
                    }
                  : m
              ),
            })),
          }));

          if (actionAfter === 'download') {
            const fName =
              recoveredName || msg.text?.replace('[Arquivo] ', '') || 'documento.pdf';
            await downloadMediaUrlAsBlob(recoveredDataUrl, fName);
          } else if (actionAfter === 'open_pdf') {
            await openMediaInNewTab(recoveredDataUrl, 'application/pdf');
          } else if (actionAfter === 'image') {
            setLightboxImage(recoveredDataUrl);
          } else if (actionAfter === 'video') {
            setLightboxVideo({
              url: storedUrl,
              title: recoveredName || 'Vídeo',
            });
          } else if (actionAfter === 'audio') {
            handleTogglePlayAudio(msg.id, storedUrl);
          }
          return storedUrl;
        }
      }

      if (!silent) {
        showToast(
          'Não foi possível recuperar este arquivo do servidor nem do WhatsApp conectado. Se o arquivo foi recebido antes da atualização, peça o reenvio ao cliente.',
          'warning'
        );
      }
      return null;
    } catch {
      if (!silent) {
        showToast('Tempo esgotado ao buscar o arquivo no WhatsApp. Tente novamente em instantes.', 'warning');
      }
      return null;
    } finally {
      if (!silent) {
        setRecoveringMediaId((cur) => (cur === msg.id ? null : cur));
      }
    }
  };

  // Follow-up modal state
  const [followupModalOpen, setFollowupModalOpen] = useState(false);
  const [fuReason, setFuReason] = useState('');
  const [fuDate, setFuDate] = useState(() => getLocalIsoDate());
  const [fuTime, setFuTime] = useState(() => getTimeWithOffset(5));
  const [fuAutoSend, setFuAutoSend] = useState(true);

  // Contact notes draft
  const [notesDraft, setNotesDraft] = useState('');
  const [tagPickerOpen, setTagPickerOpen] = useState(false);

  // Create Call modal state
  const [createCallModalOpen, setCreateCallModalOpen] = useState(false);
  const [newCallName, setNewCallName] = useState('');
  const [newCallPhone, setNewCallPhone] = useState('');
  const [newCallChannel, setNewCallChannel] = useState<ChannelType>('whatsapp');
  const [newCallSectorId, setNewCallSectorId] = useState('');

  // Active Call Modal State
  const [activeCallModalOpen, setActiveCallModalOpen] = useState(false);
  const [callTimerSeconds, setCallTimerSeconds] = useState(0);
  const [dialFormat, setDialFormat] = useState<'ddd' | 'zero_ddd' | 'local' | 'e164'>(() => {
    try {
      const saved = localStorage.getItem('laema_dial_format');
      if (saved === 'ddd' || saved === 'zero_ddd' || saved === 'local' || saved === 'e164') {
        return saved;
      }
    } catch {}
    return 'ddd';
  });
  const [customDialNumber, setCustomDialNumber] = useState('');

  // Restore mandatory 9th digit on 12-digit Brazilian mobile numbers from WhatsApp JIDs and produce clean dialer strings
  const buildDialFormats = (rawPhone: string) => {
    let digits = (rawPhone || '').replace(/\D/g, '');
    if (
      digits.startsWith('55') &&
      digits.length === 12 &&
      /^[6-9]$/.test(digits[4])
    ) {
      digits = `${digits.slice(0, 4)}9${digits.slice(4)}`;
    } else if (digits.length === 10 && /^[6-9]$/.test(digits[2])) {
      digits = `55${digits.slice(0, 2)}9${digits.slice(2)}`;
    } else if (digits.length === 11 && digits[2] === '9') {
      digits = `55${digits}`;
    } else if (digits.length === 10) {
      digits = `55${digits}`;
    }

    const national = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits;
    const localNum = national.length >= 10 ? national.slice(2) : national;
    const e164 = digits.startsWith('55') ? `+${digits}` : `+55${digits}`;

    return {
      ddd: national,
      zero_ddd: national ? `0${national}` : '',
      local: localNum,
      e164,
      whatsappDigits: digits.startsWith('55') ? digits : `55${national}`,
    };
  };

  const triggerSystemTelDial = (dialStr: string) => {
    const clean = dialStr.replace(/[^\d+*#]/g, '');
    if (!clean) return;
    try {
      const link = document.createElement('a');
      link.href = `tel:${clean}`;
      link.target = '_top';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      // Fallback handled by visible anchor button in modal
    }
  };

  const handleOpenCallModal = () => {
    if (!activeContact) return;
    const formats = buildDialFormats(activeContact.phone);
    const chosenNumber = formats[dialFormat] || formats.ddd;
    setCustomDialNumber(chosenNumber);
    setActiveCallModalOpen(true);
    triggerSystemTelDial(chosenNumber);
  };

  const handleSelectDialFormat = (nextFmt: 'ddd' | 'zero_ddd' | 'local' | 'e164') => {
    setDialFormat(nextFmt);
    try {
      localStorage.setItem('laema_dial_format', nextFmt);
    } catch {}
    if (activeContact) {
      const formats = buildDialFormats(activeContact.phone);
      setCustomDialNumber(formats[nextFmt] || formats.ddd);
    }
  };

  useEffect(() => {
    let interval: any;
    if (activeCallModalOpen) {
      interval = setInterval(() => {
        setCallTimerSeconds((s) => s + 1);
      }, 1000);
    } else {
      setCallTimerSeconds(0);
    }
    return () => clearInterval(interval);
  }, [activeCallModalOpen]);

  const handleEndCall = () => {
    setActiveCallModalOpen(false);
    if (activeConversation && activeContact) {
      const mins = Math.floor(callTimerSeconds / 60);
      const secs = callTimerSeconds % 60;
      const durationStr = `${mins}m ${secs}s`;
      const dialedDisplay = customDialNumber.trim() || activeContact.phone;
      const sysMsg: ChatMessage = {
        id: `sys-call-${Date.now()}`,
        sender: 'system',
        type: 'system',
        text: `Ligação telefônica para ${activeContact.name} (${dialedDisplay}) · Duração: ${durationStr}`,
        timestamp: formatCurrentTime(),
      };
      appendMessage(sysMsg, false);
      showToast(`Chamada encerrada. Duração: ${durationStr}`, 'success');
    }
    setCallTimerSeconds(0);
  };

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const prevScrolledConvIdRef = useRef<string | null>(null);
  const prevLastMsgIdRef = useRef<string | null>(null);
  const prevMobileViewRef = useRef<'list' | 'chat'>(mobileView);
  const convOpenedAtRef = useRef<number>(0);

  const matchedSegLabel =
    saasSegments.find((s) => s.id === activeCompany.niche)?.label ||
    activeCompany.niche;
  const nicheMeta = NICHE_META[activeCompany.niche] || {
    ...NICHE_META.outro,
    label: matchedSegLabel || NICHE_META.outro.label,
  };

  const contactsIndex = useMemo(() => {
    const byId = new Map<string, Contact>();
    const byTail = new Map<string, Contact>();
    for (const c of activeCompany.contacts) {
      byId.set(c.id, c);
      const tail = c.phone.replace(/\D/g, '').slice(-8);
      if (tail.length === 8 && !byTail.has(tail)) {
        byTail.set(tail, c);
      }
    }
    return { byId, byTail };
  }, [activeCompany.contacts]);

  const [visibleConvLimit, setVisibleConvLimit] = useState(80);
  useEffect(() => {
    setVisibleConvLimit(80);
  }, [activeCompany.id, filterTab, channelFilter, searchTerm]);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 5000);
    return () => window.clearInterval(timer);
  }, []);

  const resolveContact = (contactId: string) => {
    const existing = contactsIndex.byId.get(contactId);
    if (existing) return existing;
    let digits = (contactId || '').replace(/\D/g, '');
    if (digits.length >= 8) {
      const tail = digits.slice(-8);
      const byPhone = contactsIndex.byTail.get(tail);
      if (byPhone) return byPhone;
    }
    if (
      digits.startsWith('55') &&
      digits.length === 12 &&
      /^[6-9]$/.test(digits[4])
    ) {
      digits = `${digits.slice(0, 4)}9${digits.slice(4)}`;
    }
    const formattedPhone =
      digits.startsWith('55') && digits.length === 13
        ? `+55 ${digits.slice(2, 4)} ${digits.slice(4, 9)}-${digits.slice(9)}`
        : digits.startsWith('55') && digits.length === 12
        ? `+55 ${digits.slice(2, 4)} ${digits.slice(4, 8)}-${digits.slice(8)}`
        : digits
        ? `+${digits}`
        : 'Contato WhatsApp';
    return {
      id: contactId || 'ct-fallback',
      name: formattedPhone,
      phone: formattedPhone,
      address: 'Contato via WhatsApp',
      nicheValue: 'Atendimento WhatsApp',
      propertyType: 'WhatsApp',
      tags: ['WhatsApp'],
      assigneeId: '',
      notes: '',
      whatsappJid: digits ? `${digits}@s.whatsapp.net` : undefined,
      source: 'whatsapp' as const,
      createdAt: 'Hoje',
    };
  };

  // Active attendance module (e.g. Faturamento / Call Center)
  const [sectorSwitchModalOpen, setSectorSwitchModalOpen] = useState(false);
  const [sectorSwitchTargetId, setSectorSwitchTargetId] = useState('');
  const [sectorSwitchPass, setSectorSwitchPass] = useState('');
  const [sectorSwitchErr, setSectorSwitchErr] = useState<string | null>(null);
  const [sectorSwitchLoading, setSectorSwitchLoading] = useState(false);

  const activeModuleObj = useMemo(
    () => activeCompany.sectors.find((s) => s.id === activeSectorId) || null,
    [activeCompany.sectors, activeSectorId]
  );

  const companyLines = useMemo(
    () => getCompanyWhatsAppLines(activeCompany),
    [activeCompany]
  );

  const lineByIdMap = useMemo(
    () => new Map(companyLines.map((l) => [l.id, l])),
    [companyLines]
  );

  const canFilterByLine =
    (activeUser.role === 'master' || activeUser.role === 'administrativo') &&
    companyLines.length > 1;

  const [lineFilter, setLineFilter] = useState<string>('todas');

  useEffect(() => {
    setLineFilter('todas');
  }, [activeCompany.id]);

  // Filter inbox conversations by active module and vendor WhatsApp line portfolio,
  // with defensive uniqueness by (connectionId, phone/contact) so duplicate cards never render.
  const permittedConversations = useMemo(() => {
    const visible = activeCompany.conversations.filter((conv) =>
      isConversationVisibleToUser(
        conv,
        activeUser,
        activeSectorId,
        activeCompany.sectors,
        activeCompany.whatsappConnections
      )
    );
    const unique: Conversation[] = [];
    const seenIds = new Set<string>();
    const idxByThreadKey = new Map<string, number>();

    for (const conv of visible) {
      if (!conv?.id || seenIds.has(conv.id)) continue;
      seenIds.add(conv.id);

      const ct = resolveContact(conv.contactId);
      const rawRef = ct?.whatsappJid || ct?.phone || conv.contactId || '';
      const isGroup =
        rawRef.includes('@g.us') ||
        (ct?.phone || '').includes('g.us') ||
        conv.contactId.includes('g.us');
      const lineKey = conv.connectionId || 'default';
      const pKey = !isGroup
        ? phoneMatchKey(ct?.phone || ct?.whatsappJid || '')
        : '';
      const threadKey = isGroup
        ? `${lineKey}:grp:${ct?.whatsappJid || conv.contactId}`
        : pKey.length >= 8
          ? `${lineKey}:ph:${pKey}`
          : `${lineKey}:ct:${conv.contactId}`;

      const existingIdx = idxByThreadKey.get(threadKey);
      if (existingIdx === undefined) {
        idxByThreadKey.set(threadKey, unique.length);
        unique.push(conv);
      } else {
        const prev = unique[existingIdx];
        const prevIsSelected = prev.id === selectedConversationId;
        const currIsSelected = conv.id === selectedConversationId;
        const prevScore =
          (prevIsSelected ? 1_000_000 : 0) +
          (prev.status !== 'finalizada' ? 10_000 : 0) +
          (prev.messages?.length || 0);
        const currScore =
          (currIsSelected ? 1_000_000 : 0) +
          (conv.status !== 'finalizada' ? 10_000 : 0) +
          (conv.messages?.length || 0);
        if (currScore > prevScore) {
          unique[existingIdx] = conv;
        }
      }
    }
    return unique;
  }, [
    activeCompany.conversations,
    activeCompany.sectors,
    activeCompany.whatsappConnections,
    activeSectorId,
    activeUser,
    contactsIndex,
    selectedConversationId,
  ]);

  const filteredConversations = useMemo(() => {
    const matched = permittedConversations.filter((conv) => {
      const contact = resolveContact(conv.contactId);

      const convChannel: ChannelType = conv.channel || contact.channel || 'whatsapp';
      if (channelFilter !== 'todos' && convChannel !== channelFilter) {
        return false;
      }

      if (canFilterByLine && lineFilter !== 'todas') {
        const convLineId = conv.connectionId || 'default';
        if (convLineId !== lineFilter) return false;
      }

      // Tab Filtering Rules
      if (filterTab === 'fechadas') {
        if (conv.status !== 'finalizada') return false;
      } else if (filterTab === 'minhas') {
        if (conv.status === 'finalizada' || conv.assigneeId !== activeUser.id) return false;
      } else if (filterTab === 'fila') {
        // Fila: unassigned or assigned to current attendant or in attendant's sector
        if (conv.status === 'finalizada') return false;
        if (
          conv.assigneeId &&
          conv.assigneeId !== activeUser.id &&
          !activeUser.sectorIds.includes(conv.sectorId)
        ) {
          return false;
        }
      } else if (filterTab === 'ia') {
        // I.A: conversations handled by AI triage agent or tagged AI
        if (conv.status === 'finalizada') return false;
        const isAiManaged =
          conv.aiTriageStatus === 'ativo' ||
          conv.aiTriageStatus === 'transferido';
        const hasAiTag = contact.tags?.some((t) => t.toLowerCase().includes('ia') || t.toLowerCase().includes('bot'));
        if (!isAiManaged && !hasAiTag && !conv.lastMessage.toLowerCase().includes('bot')) return false;
      } else if (filterTab === 'chatbot') {
        // Chatbot interactions
        if (conv.status === 'finalizada') return false;
        const isBot = contact.source === 'whatsapp' && conv.messages.some((m) => m.sender === 'system' || m.text.includes('*'));
        if (!isBot) return false;
      } else if (filterTab === 'grupos') {
        // Grupos: contacts or JIDs containing group indicators
        if (conv.status === 'finalizada') return false;
        const isGroup = contact.name.toLowerCase().includes('grupo') || contact.phone.includes('g.us') || contact.address.toLowerCase().includes('grupo');
        if (!isGroup) return false;
      } else if (filterTab === 'nao_lidas') {
        if (conv.status === 'finalizada' || conv.unreadCount <= 0) return false;
      } else if (filterTab === 'sem_resposta') {
        if (!conv.unanswered || conv.status === 'finalizada') return false;
      } else {
        // 'todas': hide finished conversations from active inbox list
        if (conv.status === 'finalizada') return false;
      }

      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const match =
          contact.name.toLowerCase().includes(q) ||
          contact.phone.toLowerCase().includes(q) ||
          conv.lastMessage.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });

    const sortKeyByConvId = new Map<string, number>();
    for (const conv of matched) {
      const ct = resolveContact(conv.contactId);
      sortKeyByConvId.set(
        conv.id,
        getConversationCardSummary(conv, ct.createdAt).sortKey
      );
    }
    return matched.sort((a, b) => {
      const diff = (sortKeyByConvId.get(b.id) || 0) - (sortKeyByConvId.get(a.id) || 0);
      if (diff !== 0) return diff;
      return b.id.localeCompare(a.id);
    });
  }, [
    permittedConversations,
    contactsIndex,
    channelFilter,
    canFilterByLine,
    lineFilter,
    filterTab,
    activeUser.id,
    searchTerm,
    selectedConversationId,
  ]);

  const activeConversation = useMemo(() => {
    if (!selectedConversationId) return null;
    const fromFiltered = filteredConversations.find(
      (c) => c.id === selectedConversationId
    );
    if (fromFiltered) return fromFiltered;
    const fromPermitted = permittedConversations.find(
      (c) => c.id === selectedConversationId
    );
    if (
      fromPermitted &&
      fromPermitted.status !== 'finalizada' &&
      fromPermitted.assigneeId === activeUser.id &&
      fromPermitted.claimedByAssignee === true
    ) {
      // Assumed conversations stay fixed on screen even while browsing other tabs
      return fromPermitted;
    }
    return null;
  }, [
    permittedConversations,
    filteredConversations,
    selectedConversationId,
    activeUser.id,
  ]);

  const activeContact = useMemo(() => {
    if (!activeConversation) return null;
    return resolveContact(activeConversation.contactId);
  }, [activeConversation, activeCompany.contacts]);

  // Immediately clear selection if the currently viewed conversation was finalized
  // whenever the user is viewing an open tab (never auto-opening another conversation).
  useEffect(() => {
    if (filterTab === 'fechadas' || !selectedConversationId) return;
    const selectedConv = activeCompany.conversations.find(
      (c) => c.id === selectedConversationId
    );
    if (selectedConv && selectedConv.status === 'finalizada') {
      setSelectedConversationId(null);
      setMobileView('list');
    }
  }, [
    activeCompany.conversations,
    filterTab,
    selectedConversationId,
    setSelectedConversationId,
  ]);

  // Sort messages inside the active conversation in natural WhatsApp chronological order (oldest at top, latest at bottom right above the input)
  const orderedActiveMessages = useMemo(() => {
    if (!activeConversation) return [];
    const fallbackDate = activeContact?.createdAt;
    const cleanMessages = deduplicateConversationMessages(
      activeConversation.messages,
      fallbackDate
    );
    return cleanMessages
      .map((msg, originalIdx) => {
        const displayTs = ensureMessageTimestampWithDate(
          msg.timestamp,
          msg.id,
          fallbackDate,
          msg.timestampMs
        );
        return {
          msg,
          originalIdx,
          ts: parseDisplayTimestampSortKey(displayTs, msg.timestampMs, msg.id),
        };
      })
      .sort((a, b) => {
        if (a.ts !== b.ts) return a.ts - b.ts;
        return a.originalIdx - b.originalIdx;
      })
      .map((entry) => entry.msg);
  }, [activeConversation?.messages, activeContact?.createdAt]);

  const lastOrderedMessageId =
    orderedActiveMessages.length > 0
      ? orderedActiveMessages[orderedActiveMessages.length - 1].id
      : null;

  // Apply prefilled draft message from Follow-ups / Cobranças
  useEffect(() => {
    if (draftInboxMessage) {
      setMessageInput(draftInboxMessage);
      setDraftInboxMessage('');
      setMobileView('chat');
    }
  }, [draftInboxMessage, setDraftInboxMessage]);

  useEffect(() => {
    if (activeContact) {
      setNotesDraft(activeContact.notes || '');
    }
  }, [activeContact?.id]);

  useEffect(() => {
    setAiSummaryPanelOpen(false);
    setAiSummaryError(null);
  }, [activeConversation?.id]);

  const untranscribedAudioMessages = useMemo(() => {
    return orderedActiveMessages.filter((m) => {
      const isAud =
        m.type === 'audio' ||
        m.text?.startsWith('[Áudio recebido]') ||
        m.text?.startsWith('[Áudio enviado]') ||
        m.text?.startsWith('[Áudio]');
      return isAud && !m.audioTranscription?.trim();
    });
  }, [orderedActiveMessages]);

  const handleTranscribeAudio = async (
    msg: ChatMessage,
    silent = false
  ): Promise<string | null> => {
    if (!activeConversation) return null;
    if (transcribingMessageIds[msg.id]) return null;

    setTranscribingMessageIds((prev) => ({ ...prev, [msg.id]: true }));
    try {
      const tsMatch = msg.id.match(/^m-(\d{13})/);
      const timestamp =
        typeof msg.timestampMs === 'number' && msg.timestampMs > 0
          ? msg.timestampMs
          : tsMatch
          ? Number(tsMatch[1])
          : undefined;

      const res = await transcribeAudioMessage({
        companyId: activeCompany.id || 'laema',
        msgId: msg.id,
        remoteJid: activeContact?.whatsappJid,
        phone: activeContact?.phone,
        timestamp,
        audioDataUrl:
          msg.mediaUrl && msg.mediaUrl.startsWith('data:')
            ? msg.mediaUrl
            : undefined,
      });

      if (!res.ok || !res.transcription) {
        if (!silent) {
          showToast(
            res.error || 'Não foi possível transcrever este áudio.',
            'warning'
          );
        }
        return null;
      }

      const transcribedText = res.transcription;
      const transcribedAt = res.transcribedAt || formatCurrentTime();
      const targetConvId = activeConversation.id;

      updateActiveCompany((comp) => ({
        ...comp,
        conversations: comp.conversations.map((c) =>
          c.id === targetConvId
            ? {
                ...c,
                messages: c.messages.map((m) =>
                  m.id === msg.id
                    ? {
                        ...m,
                        audioTranscription: transcribedText,
                        audioTranscribedAt: transcribedAt,
                      }
                    : m
                ),
              }
            : c
        ),
      }));

      if (!silent) {
        showToast('Áudio transcrito com sucesso!', 'success');
      }
      return transcribedText;
    } finally {
      setTranscribingMessageIds((prev) => {
        if (!prev[msg.id]) return prev;
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
    }
  };

  const handleGenerateAiSummary = async (options?: {
    transcribePendingAudios?: boolean;
  }) => {
    if (!activeConversation || !activeContact) return;
    if (orderedActiveMessages.length === 0) {
      showToast('Não há mensagens nesta conversa para resumir.', 'warning');
      return;
    }

    setAiSummaryPanelOpen(true);
    setHeaderTagsOpen(false);
    setTransferOpen(false);
    setAiSummaryError(null);
    setAiSummaryLoading(true);

    try {
      const freshTranscriptions = new Map<string, string>();
      if (
        options?.transcribePendingAudios &&
        untranscribedAudioMessages.length > 0
      ) {
        setTranscribingAllAudios(true);
        const toTranscribe = untranscribedAudioMessages.slice(-5);
        for (const audioMsg of toTranscribe) {
          const text = await handleTranscribeAudio(audioMsg, true);
          if (text) {
            freshTranscriptions.set(audioMsg.id, text);
          }
        }
        setTranscribingAllAudios(false);
      }

      const convSectorName =
        activeCompany.sectors.find((s) => s.id === activeConversation.sectorId)
          ?.name || 'Atendimento';

      const payloadMessages = orderedActiveMessages.map((m) => ({
        sender: m.sender,
        senderName: m.senderName,
        type: m.type,
        text: m.text,
        timestamp: m.timestamp,
        audioTranscription:
          freshTranscriptions.get(m.id) || m.audioTranscription,
      }));

      const res = await summarizeConversationWithAi({
        companyId: activeCompany.id || 'laema',
        contactName: activeContact.name,
        sectorName: convSectorName,
        companyName: activeCompany.name,
        nicheLabel: nicheMeta.label,
        messages: payloadMessages,
      });

      if (!res.ok || !res.summary) {
        const errText =
          res.error || 'Não foi possível gerar o resumo com IA.';
        setAiSummaryError(errText);
        showToast(errText, 'warning');
        return;
      }

      const generatedSummary = res.summary;
      const targetConvId = activeConversation.id;
      updateActiveCompany((comp) => ({
        ...comp,
        conversations: comp.conversations.map((c) =>
          c.id === targetConvId ? { ...c, aiSummary: generatedSummary } : c
        ),
      }));
      logAudit('Gerou resumo com IA', activeContact.name);
      showToast('Resumo com IA gerado com sucesso!', 'success');
    } finally {
      setTranscribingAllAudios(false);
      setAiSummaryLoading(false);
    }
  };

  const handleCopyAiSummary = async () => {
    const s = activeConversation?.aiSummary;
    if (!s || !activeContact) return;
    const lines = [
      `Resumo do atendimento — ${activeContact.name}`,
      `Intenção: ${s.intent} | Sentimento: ${s.sentiment}`,
      '',
      s.summary,
      ...(s.keyPoints.length > 0
        ? ['', 'Pontos principais:', ...s.keyPoints.map((p) => `- ${p}`)]
        : []),
      ...(s.pendingActions.length > 0
        ? ['', 'Próximos passos:', ...s.pendingActions.map((p) => `- ${p}`)]
        : []),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      showToast('Resumo copiado para a área de transferência.', 'success');
    } catch {
      showToast('Não foi possível copiar o resumo automaticamente.', 'warning');
    }
  };

  const handleCopyTranscription = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast('Transcrição copiada!', 'success');
    } catch {
      showToast('Não foi possível copiar a transcrição.', 'warning');
    }
  };

  const handleCreateCall = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCallName.trim() || !newCallPhone.trim()) return;

    const contactName = newCallName.trim();
    const contactPhone = newCallPhone.trim();
    const targetLine =
      (canFilterByLine && lineFilter !== 'todas'
        ? lineByIdMap.get(lineFilter)
        : undefined) ||
      companyLines.find((l) => l.assignedUserId === activeUser.id) ||
      companyLines[0];
    const targetConnId = targetLine?.id || 'default';
    const targetConnLabel = targetLine?.label || 'Linha Principal';

    let digits = contactPhone.replace(/\D/g, '');
    if (
      digits.startsWith('55') &&
      digits.length === 12 &&
      /^[6-9]$/.test(digits[4])
    ) {
      digits = `${digits.slice(0, 4)}9${digits.slice(4)}`;
    } else if (digits.length === 10 && /^[6-9]$/.test(digits[2])) {
      digits = `55${digits.slice(0, 2)}9${digits.slice(2)}`;
    } else if (digits.length === 11 && digits[2] === '9') {
      digits = `55${digits}`;
    }
    const formattedPhone =
      digits.startsWith('55') && digits.length === 13
        ? `+55 ${digits.slice(2, 4)} ${digits.slice(4, 9)}-${digits.slice(9)}`
        : digits.startsWith('55') && digits.length === 12
        ? `+55 ${digits.slice(2, 4)} ${digits.slice(4, 8)}-${digits.slice(8)}`
        : digits.length === 11
        ? `+55 ${digits.slice(0, 2)} ${digits.slice(2, 7)}-${digits.slice(7)}`
        : digits.length === 10
        ? `+55 ${digits.slice(0, 2)} 9${digits.slice(2, 6)}-${digits.slice(6)}`
        : contactPhone;
    const whatsappJid = digits
      ? `${digits.startsWith('55') ? digits : '55' + digits}@s.whatsapp.net`
      : undefined;

    const inputPhoneKey = phoneMatchKey(contactPhone);

    const existingContact = activeCompany.contacts.find((c) => {
      const cKey = phoneMatchKey(c.phone || c.whatsappJid || '');
      const samePhone =
        inputPhoneKey.length >= 8 && cKey.length >= 8 && cKey === inputPhoneKey;
      if (!samePhone) return false;
      return (
        companyLines.length <= 1 || (c.connectionId || 'default') === targetConnId
      );
    });

    const contactId = existingContact ? existingContact.id : `ct-${Date.now()}`;

    const existingConv = activeCompany.conversations.find((c) => {
      if (existingContact && c.contactId === existingContact.id) {
        return (
          companyLines.length <= 1 || (c.connectionId || 'default') === targetConnId
        );
      }
      const ct = resolveContact(c.contactId);
      const cKey = phoneMatchKey(ct?.phone || ct?.whatsappJid || '');
      const samePhone =
        inputPhoneKey.length >= 8 && cKey.length >= 8 && cKey === inputPhoneKey;
      if (!samePhone) return false;
      return (
        companyLines.length <= 1 || (c.connectionId || 'default') === targetConnId
      );
    });

    const convId = existingConv ? existingConv.id : `conv-${Date.now()}`;
    const resolvedSectorId =
      newCallSectorId ||
      existingConv?.sectorId ||
      targetLine?.sectorId ||
      activeCompany.sectors[0]?.id ||
      'sec-fiscal';

    const nowTime = formatCurrentTime();
    const nowMs = Date.now();

    updateActiveCompany((comp) => {
      let nextContacts = [...comp.contacts];
      if (!existingContact) {
        nextContacts.unshift({
          id: contactId,
          name: contactName,
          phone: formattedPhone,
          address: 'Não informado',
          nicheValue: 'Atendimento manual',
          propertyType: 'Geral',
          tags: ['Novo Contato'],
          assigneeId: activeUser.id,
          connectionId: targetConnId,
          notes: 'Iniciado via Nova Conversa',
          createdAt: new Date().toLocaleDateString('pt-BR'),
          channel: newCallChannel,
          whatsappJid,
        });
      } else {
        nextContacts = nextContacts.map((ct) =>
          ct.id === existingContact.id
            ? {
                ...ct,
                name: ct.name && !ct.name.startsWith('+') ? ct.name : contactName,
                phone: formattedPhone,
                whatsappJid: whatsappJid || ct.whatsappJid,
                assigneeId: activeUser.id,
              }
            : ct
        );
      }

      let nextConversations = [...comp.conversations];
      if (existingConv) {
        nextConversations = nextConversations.map((c) => {
          if (c.id !== existingConv.id) return c;
          const isReopening = c.status === 'finalizada';
          return {
            ...c,
            sectorId: resolvedSectorId,
            assigneeId: activeUser.id,
            claimedByAssignee: true,
            claimedAt: nowMs,
            claimReleasedAt: undefined,
            status: 'aberta' as const,
            unanswered: false,
            unreadCount: 0,
            closedAt: undefined,
            closedAtMs: undefined,
            closedBy: undefined,
            reopenedAt: isReopening ? nowTime : c.reopenedAt,
            reopenedAtMs: isReopening ? nowMs : c.reopenedAtMs,
            reopenedBy: isReopening ? activeUser.name : c.reopenedBy,
            channel: newCallChannel,
            lastMessage: `Conversa iniciada por ${activeUser.name}`,
            lastMessageTime: nowTime,
            messages: [
              ...c.messages,
              {
                id: `sys-start-${nowMs}`,
                sender: 'system' as const,
                type: 'system' as const,
                text: `Conversa iniciada por ${activeUser.name}${
                  companyLines.length > 1 ? ` · Linha: ${targetConnLabel}` : ''
                }.`,
                timestamp: nowTime,
                timestampMs: nowMs,
              },
            ],
          };
        });
      } else {
        nextConversations.unshift({
          id: convId,
          contactId,
          sectorId: resolvedSectorId,
          assigneeId: activeUser.id,
          claimedByAssignee: true,
          claimedAt: nowMs,
          connectionId: targetConnId,
          connectionLabel: targetConnLabel,
          status: 'aberta',
          unreadCount: 0,
          unanswered: false,
          lastMessage: 'Conversa iniciada',
          lastMessageTime: nowTime,
          startedAt: nowTime,
          durationMinutes: 0,
          firstResponseMinutes: 0,
          transfersCount: 0,
          channel: newCallChannel,
          messages: [
            {
              id: `sys-start-${nowMs}`,
              sender: 'system',
              type: 'system',
              text: `Conversa iniciada manualmente por ${activeUser.name}${
                companyLines.length > 1 ? ` · Linha: ${targetConnLabel}` : ''
              }`,
              timestamp: nowTime,
              timestampMs: nowMs,
            },
          ],
        });
      }

      return {
        ...comp,
        contacts: nextContacts,
        conversations: nextConversations,
      };
    }, { immediate: true });

    if (filterTab === 'fechadas') {
      setFilterTab('todas');
    }

    setSelectedConversationId(convId);
    setCreateCallModalOpen(false);
    setNewCallName('');
    setNewCallPhone('');
    setMobileView('chat');
    showToast(`Conversa iniciada com ${contactName}.`, 'success');
    logAudit(`Iniciou conversa com ${contactName}`, activeCompany.name);
  };

  useEffect(() => {
    if (activeConversation) {
      setTransferSectorId(activeConversation.sectorId);
      setTransferAssigneeId(activeConversation.assigneeId);
    }
  }, [activeConversation?.id]);

  // Always land straight on the latest message at the bottom when opening/switching a conversation, and smoothly scroll down when new messages arrive
  useLayoutEffect(() => {
    const convId = activeConversation?.id || null;
    if (!convId) {
      prevScrolledConvIdRef.current = null;
      prevLastMsgIdRef.current = null;
      return;
    }

    const isSwitchingConversation = prevScrolledConvIdRef.current !== convId;
    const isEnteringMobileChat =
      prevMobileViewRef.current !== 'chat' && mobileView === 'chat';
    const hasNewLatestMessage = Boolean(
      lastOrderedMessageId && lastOrderedMessageId !== prevLastMsgIdRef.current
    );

    prevScrolledConvIdRef.current = convId;
    prevLastMsgIdRef.current = lastOrderedMessageId;
    prevMobileViewRef.current = mobileView;

    const scrollToLatest = (behavior: 'auto' | 'smooth') => {
      const container = messagesContainerRef.current;
      if (!container) return;
      if (behavior === 'smooth') {
        container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
      } else {
        container.scrollTop = container.scrollHeight;
      }
    };

    if (isSwitchingConversation || isEnteringMobileChat) {
      convOpenedAtRef.current = Date.now();
      scrollToLatest('auto');
      const rafId = window.requestAnimationFrame(() => scrollToLatest('auto'));
      const timerId = window.setTimeout(() => scrollToLatest('auto'), 120);
      return () => {
        window.cancelAnimationFrame(rafId);
        window.clearTimeout(timerId);
      };
    }

    if (hasNewLatestMessage) {
      scrollToLatest('smooth');
      const rafId = window.requestAnimationFrame(() => scrollToLatest('smooth'));
      return () => {
        window.cancelAnimationFrame(rafId);
      };
    }
  }, [activeConversation?.id, orderedActiveMessages.length, lastOrderedMessageId, mobileView]);

  // Automatically sync any local data: media to server & heal missing mediaUrl for files/images in the open conversation
  useEffect(() => {
    if (!activeConversation) return;

    for (const m of activeConversation.messages) {
      if (
        m.mediaUrl &&
        m.mediaUrl.startsWith('data:') &&
        !syncedLocalMediaIdsRef.current.has(m.id)
      ) {
        syncedLocalMediaIdsRef.current.add(m.id);
        const mType =
          m.type === 'image' || m.type === 'video' || m.type === 'audio' || m.type === 'pdf'
            ? m.type
            : undefined;
        void storeMessageMediaOnServer(
          m.id,
          m.mediaUrl,
          m.fileName,
          mType,
          activeConversation.connectionId
        );
      }
    }

    const missingMediaMsgs = activeConversation.messages.filter((m) => {
      if (m.mediaUrl) return false;
      if (attemptedAutoRecoverIdsRef.current.has(m.id)) return false;
      return (
        m.type === 'pdf' ||
        m.type === 'image' ||
        m.type === 'video' ||
        m.type === 'audio' ||
        m.text?.startsWith('[Arquivo]') ||
        m.text?.startsWith('[Imagem') ||
        m.text?.startsWith('[Figurinha') ||
        m.text?.startsWith('[Vídeo') ||
        m.text?.startsWith('[Áudio')
      );
    });
    if (missingMediaMsgs.length === 0) return;

    let cancelled = false;
    (async () => {
      for (const m of missingMediaMsgs) {
        if (cancelled) break;
        attemptedAutoRecoverIdsRef.current.add(m.id);
        await recoverMediaForMessage(m, undefined, true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeConversation?.id, activeConversation?.messages.length]);

  const slashSuggestions = useMemo(() => {
    if (!messageInput.startsWith('/')) return [];
    const query = messageInput.toLowerCase();
    return activeCompany.quickReplies.filter((qr) =>
      qr.shortcut.toLowerCase().startsWith(query)
    );
  }, [messageInput, activeCompany.quickReplies]);

  const handleSelectConversation = (convId: string) => {
    setSelectedConversationId(convId);
    setMobileView('chat');
    setTransferOpen(false);
    // Only mutate workspace if this conversation actually has unread messages to clear
    const targetConv = activeCompany.conversations.find((c) => c.id === convId);
    if (targetConv && (targetConv.unreadCount || 0) > 0) {
      updateActiveCompany((comp) => ({
        ...comp,
        conversations: comp.conversations.map((c) =>
          c.id === convId && (c.unreadCount || 0) > 0 ? { ...c, unreadCount: 0 } : c
        ),
      }));
    }
  };

  const appendMessage = (msg: ChatMessage, isClient = false) => {
    if (!activeConversation) return;
    const nowMs = Date.now();
    const stampedMsg: ChatMessage =
      typeof msg.timestampMs === 'number' && msg.timestampMs > 946_684_800_000
        ? msg
        : { ...msg, timestampMs: nowMs };
    updateActiveCompany((comp) => ({
      ...comp,
      whatsapp: {
        ...comp.whatsapp,
        messagesToday: comp.whatsapp.messagesToday + 1,
      },
      conversations: comp.conversations.map((c) => {
        if (c.id !== activeConversation.id) return c;
        const staysFinalized = c.status === 'finalizada';
        return {
          ...c,
          status: c.status,
          assigneeId: !isClient && !staysFinalized && !c.assigneeId ? activeUser.id : c.assigneeId,
          claimedByAssignee:
            !isClient && !staysFinalized && (c.claimedByAssignee || c.assigneeId === activeUser.id)
              ? true
              : c.claimedByAssignee,
          claimedAt:
            !isClient && !staysFinalized && (c.claimedByAssignee || c.assigneeId === activeUser.id)
              ? c.claimedAt || nowMs
              : c.claimedAt,
          claimReleasedAt: !isClient && !staysFinalized ? undefined : c.claimReleasedAt,
          unanswered: staysFinalized ? false : isClient,
          unreadCount: 0,
          lastMessage: stampedMsg.text || stampedMsg.fileName || 'Mídia enviada',
          lastMessageTime: stampedMsg.timestamp,
          messages: [...c.messages, stampedMsg],
        };
      }),
    }));
  };

  const isConversationClaimedByMe = Boolean(
    activeConversation &&
      activeConversation.status !== 'finalizada' &&
      activeConversation.assigneeId === activeUser.id &&
      activeConversation.claimedByAssignee === true
  );

  // ESC closes open overlays first; otherwise hides the conversation messages UNLESS
  // the user has assumed/claimed the conversation (assumed chats remain fixed on screen).
  useEffect(() => {
    const handleGlobalEscape = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      if (lightboxImage) {
        setLightboxImage(null);
        return;
      }
      if (lightboxVideo) {
        setLightboxVideo(null);
        return;
      }
      if (openMessageMenuId) {
        setOpenMessageMenuId(null);
        return;
      }
      if (closeModalOpen) {
        setCloseModalOpen(false);
        return;
      }
      if (followupModalOpen) {
        setFollowupModalOpen(false);
        return;
      }
      if (createCallModalOpen) {
        setCreateCallModalOpen(false);
        return;
      }
      if (activeCallModalOpen) {
        setActiveCallModalOpen(false);
        return;
      }
      if (sectorSwitchModalOpen) {
        setSectorSwitchModalOpen(false);
        return;
      }
      if (transferOpen) {
        setTransferOpen(false);
        return;
      }
      if (headerTagsOpen) {
        setHeaderTagsOpen(false);
        return;
      }
      if (tagPickerOpen) {
        setTagPickerOpen(false);
        return;
      }
      if (attachMenuOpen) {
        setAttachMenuOpen(false);
        return;
      }
      if (aiSummaryPanelOpen) {
        setAiSummaryPanelOpen(false);
        return;
      }
      if (forwardingMessage) {
        setForwardingMessage(null);
        setForwardSelectedContactIds([]);
        return;
      }
      if (editingMessageId) {
        setEditingMessageId(null);
        setMessageInput('');
        return;
      }
      if (replyingToMessage) {
        setReplyingToMessage(null);
        return;
      }
      if (activeConversation && !isConversationClaimedByMe) {
        setSelectedConversationId(null);
        setMobileView('list');
      }
    };
    window.addEventListener('keydown', handleGlobalEscape);
    return () => {
      window.removeEventListener('keydown', handleGlobalEscape);
    };
  }, [
    activeConversation,
    isConversationClaimedByMe,
    lightboxImage,
    lightboxVideo,
    openMessageMenuId,
    closeModalOpen,
    followupModalOpen,
    createCallModalOpen,
    activeCallModalOpen,
    sectorSwitchModalOpen,
    transferOpen,
    headerTagsOpen,
    tagPickerOpen,
    attachMenuOpen,
    aiSummaryPanelOpen,
    forwardingMessage,
    editingMessageId,
    replyingToMessage,
    setSelectedConversationId,
  ]);

  useEffect(() => {
    setReplyingToMessage(null);
    setEditingMessageId(null);
    setOpenMessageMenuId(null);
    setInternalMentionQuery(null);
    setInternalMentionStart(-1);
  }, [selectedConversationId]);

  useEffect(() => {
    if (!openMessageMenuId) return;
    const handleOutsideClick = () => setOpenMessageMenuId(null);
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpenMessageMenuId(null);
    };
    window.addEventListener('click', handleOutsideClick);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('click', handleOutsideClick);
      window.removeEventListener('keydown', handleKey);
    };
  }, [openMessageMenuId]);

  const resolveWaMessageId = (msg: ChatMessage): string | undefined => {
    if (msg.waMessageId && msg.waMessageId.trim()) return msg.waMessageId.trim();
    if (msg.id.startsWith('wa-in-')) return msg.id.slice('wa-in-'.length);
    return undefined;
  };

  const handleStartReplyToMessage = (msg: ChatMessage) => {
    setOpenMessageMenuId(null);
    if (!isConversationClaimedByMe) {
      showToast('Clique em "Assumir conversa" para responder esta mensagem.', 'warning');
      return;
    }
    const authorName =
      msg.sender === 'agent'
        ? msg.senderName || activeUser.name || 'Você'
        : activeContact?.name || 'Cliente';
    const previewText =
      msg.pixKey ||
      msg.text ||
      (msg.type === 'image'
        ? '[Imagem]'
        : msg.type === 'video'
        ? '[Vídeo]'
        : msg.type === 'audio'
        ? '[Áudio]'
        : msg.fileName
        ? `[Arquivo] ${msg.fileName}`
        : 'Mensagem');

    setReplyingToMessage({
      messageId: msg.id,
      waMessageId: resolveWaMessageId(msg),
      sender: msg.sender,
      senderName: authorName,
      text: previewText.trim().slice(0, 220),
      type: msg.type,
      participant: msg.waParticipant,
    });
    window.setTimeout(() => {
      messageInputRef.current?.focus();
    }, 30);
  };

  const scrollToQuotedMessage = (ref: QuotedReplyRef) => {
    const container = messagesContainerRef.current;
    if (!container) return;
    const selectors = [
      `[data-msg-id="${CSS.escape(ref.messageId)}"]`,
      ...(ref.waMessageId
        ? [
            `[data-wa-id="${CSS.escape(ref.waMessageId)}"]`,
            `[data-msg-id="${CSS.escape(`wa-in-${ref.waMessageId}`)}"]`,
          ]
        : []),
    ];
    let targetEl: HTMLElement | null = null;
    for (const sel of selectors) {
      targetEl = container.querySelector(sel) as HTMLElement | null;
      if (targetEl) break;
    }
    if (!targetEl) {
      showToast('Mensagem original fora da visualização atual.', 'info');
      return;
    }
    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const foundId = targetEl.getAttribute('data-msg-id') || ref.messageId;
    setHighlightedMessageId(foundId);
    window.setTimeout(() => {
      setHighlightedMessageId((prev) => (prev === foundId ? null : prev));
    }, 1800);
  };

  const handleSelectQuickReply = (qr: QuickReply) => {
    setMessageInput(qr.isPix ? cleanPixKeyValue(qr.content) : qr.content);
    setSelectedQuickReply(qr);
    setSendWithoutTitleToggle(true);
  };

  const handleCopyMessageValue = async (
    msgId: string,
    valueToCopy: string,
    toastLabel = 'Mensagem copiada para a área de transferência!'
  ) => {
    try {
      await navigator.clipboard.writeText(valueToCopy);
      setCopiedMessageId(msgId);
      showToast(toastLabel, 'success');
      window.setTimeout(() => {
        setCopiedMessageId((prev) => (prev === msgId ? null : prev));
      }, 2200);
    } catch {
      showToast('Não foi possível copiar automaticamente.', 'warning');
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = messageInput.trim();
    if (!text || !activeConversation) return;
    if (editingMessageId) {
      const targetMsg = activeConversation.messages.find(
        (m) => m.id === editingMessageId
      );
      const editNowMs = Date.now();
      const targetConvId = activeConversation.id;
      updateActiveCompany(
        (comp) => ({
          ...comp,
          conversations: comp.conversations.map((c) =>
            c.id === targetConvId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === editingMessageId
                      ? {
                          ...m,
                          text,
                          edited: true,
                          editedAt: editNowMs,
                        }
                      : m
                  ),
                  lastMessage:
                    c.messages[c.messages.length - 1]?.id === editingMessageId
                      ? text
                      : c.lastMessage,
                }
              : c
          ),
        }),
        { immediate: true }
      );
      setEditingMessageId(null);
      setMessageInput('');
      setSelectedQuickReply(null);
      setSendWithoutTitleToggle(false);

      const activeChannel: ChannelType =
        activeConversation.channel || activeContact?.channel || 'whatsapp';
      const waMsgId = targetMsg ? resolveWaMessageId(targetMsg) : undefined;
      if (
        activeChannel === 'whatsapp' &&
        targetMsg &&
        waMsgId &&
        (activeContact?.phone || activeContact?.whatsappJid)
      ) {
        const senderPrefixName = targetMsg.senderName || activeUser.name;
        const outboundEditText =
          targetMsg.omitSenderName || !senderPrefixName
            ? text
            : text.startsWith(`*${senderPrefixName}`)
            ? text
            : `*${senderPrefixName}:*\n${text}`;
        const editRes = await editWhatsAppMessage(
          activeContact?.phone || activeContact?.whatsappJid || '',
          waMsgId,
          outboundEditText,
          activeContact?.whatsappJid,
          activeConversation.connectionId
        );
        if (!editRes.ok) {
          showToast(
            `Mensagem editada no CRM, mas o WhatsApp retornou: ${
              editRes.error || 'não foi possível editar no WhatsApp'
            }`,
            'warning'
          );
          return;
        }
        showToast('Mensagem editada no CRM e no WhatsApp!', 'success');
        return;
      }

      showToast('Mensagem editada com sucesso.', 'success');
      return;
    }

    if (!isConversationClaimedByMe) {
      showToast('Clique em "Assumir conversa" para habilitar o envio de mensagens.', 'warning');
      return;
    }

    // Resolve exact shortcut match or selected / content-matched quick reply
    const exactShortcut = activeCompany.quickReplies.find(
      (q) => q.shortcut.toLowerCase() === text.toLowerCase()
    );
    const cleanedInput = cleanPixKeyValue(text);
    const matchedQuickReply =
      exactShortcut ||
      (selectedQuickReply &&
      (text === selectedQuickReply.content.trim() ||
        cleanedInput === cleanPixKeyValue(selectedQuickReply.content))
        ? selectedQuickReply
        : activeCompany.quickReplies.find(
            (q) =>
              q.content.trim() === text || cleanPixKeyValue(q.content) === cleanedInput
          )) ||
      null;

    const isPixSend = Boolean(matchedQuickReply?.isPix);
    // Todas as mensagens rápidas são enviadas sem o título/nome da empresa ou atendente
    const omitSenderTitle = Boolean(matchedQuickReply || sendWithoutTitleToggle);
    const finalBody = isPixSend
      ? cleanPixKeyValue(matchedQuickReply ? matchedQuickReply.content : text)
      : exactShortcut
      ? exactShortcut.content
      : text;

    const resolvedPixType = isPixSend
      ? resolvePixKeyType(finalBody, matchedQuickReply?.pixKeyType)
      : undefined;
    const pixDeliveryMode = isPixSend
      ? matchedQuickReply?.pixDeliveryMode || 'pix_button'
      : undefined;

    const activeReplyRef = replyingToMessage;
    const sendNowMs = Date.now();
    const localMsgId = `msg-${sendNowMs}`;
    const newMsg: ChatMessage = {
      id: localMsgId,
      sender: 'agent',
      senderName: omitSenderTitle ? undefined : activeUser.name,
      omitSenderName: omitSenderTitle || undefined,
      pixKey: isPixSend ? finalBody : undefined,
      pixKeyType: resolvedPixType,
      pixDeliveryMode,
      replyTo: activeReplyRef || undefined,
      type: 'text',
      text: finalBody,
      timestamp: formatCurrentTime(sendNowMs),
      timestampMs: sendNowMs,
      read: true,
    };

    appendMessage(newMsg, false);
    setMessageInput('');
    setSelectedQuickReply(null);
    setSendWithoutTitleToggle(false);
    setReplyingToMessage(null);

    const activeChannel: ChannelType =
      activeConversation.channel || activeContact?.channel || 'whatsapp';

    const agentPrefix = `*${activeUser.name}:*\n`;
    const outboundTextForClient = omitSenderTitle
      ? finalBody
      : finalBody.startsWith(`*${activeUser.name}`)
      ? finalBody
      : `${agentPrefix}${finalBody}`;

    if (
      (activeChannel === 'instagram' || activeChannel === 'facebook') &&
      activeContact?.externalRecipientId
    ) {
      const metaRes = await sendMetaMessage(
        activeChannel,
        activeContact.externalRecipientId,
        outboundTextForClient
      );
      if (!metaRes.ok) {
        showToast(
          `Mensagem registrada no CRM, mas o ${
            activeChannel === 'instagram' ? 'Instagram' : 'Facebook'
          } retornou: ${metaRes.error || 'erro ao enviar'}`,
          'warning'
        );
      }
    } else if (activeContact?.phone || activeContact?.whatsappJid) {
      const replyPayload = activeReplyRef?.waMessageId
        ? {
            waMessageId: activeReplyRef.waMessageId,
            text: activeReplyRef.text,
            fromMe: activeReplyRef.sender === 'agent',
            participant: activeReplyRef.participant,
          }
        : undefined;
      const result = await sendWhatsAppMessage(
        activeContact.phone || activeContact.whatsappJid || '',
        outboundTextForClient,
        activeContact.whatsappJid,
        undefined,
        undefined,
        undefined,
        activeConversation.connectionId,
        isPixSend && resolvedPixType
          ? {
              key: finalBody,
              keyType: resolvedPixType,
              merchantName:
                matchedQuickReply?.pixMerchantName?.trim() || activeCompany.name,
              deliveryMode: pixDeliveryMode || 'pix_button',
            }
          : undefined,
        replyPayload
      );
      if (result.ok) {
        const shouldUpdateContact = Boolean(
          result.jid && result.jid !== activeContact.whatsappJid
        );
        const sentWaId = result.messageId;
        if (shouldUpdateContact || sentWaId) {
          const targetConvId = activeConversation.id;
          updateActiveCompany((comp) => ({
            ...comp,
            contacts: shouldUpdateContact
              ? comp.contacts.map((c) =>
                  c.id === activeContact.id
                    ? {
                        ...c,
                        whatsappJid: result.jid,
                        phone: result.phone || c.phone,
                      }
                    : c
                )
              : comp.contacts,
            conversations: sentWaId
              ? comp.conversations.map((conv) =>
                  conv.id === targetConvId
                    ? {
                        ...conv,
                        messages: conv.messages.map((m) =>
                          m.id === localMsgId ? { ...m, waMessageId: sentWaId } : m
                        ),
                      }
                    : conv
                )
              : comp.conversations,
          }));
        }
      } else {
        showToast(
          `Mensagem registrada no CRM, mas o WhatsApp retornou: ${
            result.error || 'erro ao enviar'
          }`,
          'warning'
        );
      }
    }
  };

  const compressImageDataUrl = (rawDataUrl: string): Promise<string> =>
    new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1280;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawDataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          const compressed = canvas.toDataURL('image/jpeg', 0.85);
          resolve(compressed.length < rawDataUrl.length ? compressed : rawDataUrl);
        } catch {
          resolve(rawDataUrl);
        }
      };
      img.onerror = () => resolve(rawDataUrl);
      img.src = rawDataUrl;
    });

  const handleRealFileSelected = (
    kind: 'image' | 'video' | 'audio' | 'pdf',
    file: File
  ) => {
    if (!activeConversation) return;
    if (!isConversationClaimedByMe) {
      showToast('Clique em "Assumir conversa" para enviar anexos.', 'warning');
      return;
    }
    const reader = new FileReader();
    reader.onload = async (e) => {
      const rawDataUrl = e.target?.result as string;
      const dataUrl =
        kind === 'image' ? await compressImageDataUrl(rawDataUrl) : rawDataUrl;
      const fileNowMs = Date.now();
      const now = formatCurrentTime(fileNowMs);
      const msgId = `msg-${fileNowMs}`;
      let msg: ChatMessage;

      if (kind === 'image') {
        msg = {
          id: msgId,
          sender: 'agent',
          senderName: activeUser.name,
          type: 'image',
          text: file.name ? `[Imagem] ${file.name}` : '[Imagem enviada]',
          mediaUrl: dataUrl,
          fileName: file.name || 'imagem.jpg',
          timestamp: now,
          timestampMs: fileNowMs,
          read: true,
        };
      } else if (kind === 'video') {
        msg = {
          id: msgId,
          sender: 'agent',
          senderName: activeUser.name,
          type: 'video',
          text: file.name ? `[Vídeo] ${file.name}` : '[Vídeo enviado]',
          mediaUrl: dataUrl,
          fileName: file.name || 'video.mp4',
          duration: '0:30',
          timestamp: now,
          timestampMs: fileNowMs,
          read: true,
        };
      } else if (kind === 'audio') {
        msg = {
          id: msgId,
          sender: 'agent',
          senderName: activeUser.name,
          type: 'audio',
          text: '[Áudio enviado]',
          mediaUrl: dataUrl,
          fileName: file.name || 'audio.mp3',
          duration: '0:15',
          timestamp: now,
          timestampMs: fileNowMs,
          read: true,
        };
      } else {
        msg = {
          id: msgId,
          sender: 'agent',
          senderName: activeUser.name,
          type: 'pdf',
          text: `[Arquivo] ${file.name}`,
          mediaUrl: dataUrl,
          fileName: file.name,
          fileSize: `${Math.round(file.size / 1024)} KB`,
          timestamp: now,
          timestampMs: fileNowMs,
          read: true,
        };
      }

      const activeReplyRef = replyingToMessage;
      if (activeReplyRef) {
        msg = { ...msg, replyTo: activeReplyRef };
        setReplyingToMessage(null);
      }

      syncedLocalMediaIdsRef.current.add(msgId);
      appendMessage(msg, false);

      // Persist sent media on the server (Memory + Disk + PostgreSQL) so it never gets lost on reload or sync
      void storeMessageMediaOnServer(
        msgId,
        dataUrl,
        file.name || undefined,
        kind,
        activeConversation.connectionId
      );

      if (activeContact?.phone || activeContact?.whatsappJid) {
        const sendRes = await sendWhatsAppMessage(
          activeContact.phone || activeContact.whatsappJid || '',
          '',
          activeContact.whatsappJid,
          undefined,
          {
            mediaUrl: dataUrl,
            mediaType: kind,
            fileName: file.name || undefined,
            clientMsgId: msgId,
          },
          undefined,
          activeConversation.connectionId,
          undefined,
          activeReplyRef?.waMessageId
            ? {
                waMessageId: activeReplyRef.waMessageId,
                text: activeReplyRef.text,
                fromMe: activeReplyRef.sender === 'agent',
                participant: activeReplyRef.participant,
              }
            : undefined
        );
        if (!sendRes.ok) {
          showToast(
            `Anexo salvo na conversa, mas o WhatsApp retornou: ${
              sendRes.error || 'erro ao enviar mídia'
            }`,
            'warning'
          );
          return;
        }
        if (sendRes.messageId) {
          const targetConvId = activeConversation.id;
          const sentWaId = sendRes.messageId;
          updateActiveCompany((comp) => ({
            ...comp,
            conversations: comp.conversations.map((conv) =>
              conv.id === targetConvId
                ? {
                    ...conv,
                    messages: conv.messages.map((m) =>
                      m.id === msgId ? { ...m, waMessageId: sentWaId } : m
                    ),
                  }
                : conv
            ),
          }));
        }
      }
      showToast(`Arquivo "${file.name || 'anexo'}" enviado com sucesso.`, 'success');
    };
    reader.onerror = () => {
      showToast('Erro ao ler o arquivo selecionado.', 'warning');
    };
    reader.readAsDataURL(file);
  };

  const handleConfirmTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConversation || !activeContact) return;
    const targetAgent = activeCompany.users.find((u) => u.id === transferAssigneeId);
    const resolvedSectorId =
      targetAgent &&
      targetAgent.role !== 'master' &&
      targetAgent.sectorIds.length > 0 &&
      !targetAgent.sectorIds.includes(transferSectorId)
        ? targetAgent.sectorIds[0]
        : transferSectorId || activeCompany.sectors[0]?.id || 'sec-fiscal';

    const targetSector = activeCompany.sectors.find((s) => s.id === resolvedSectorId);
    const agentLabel = targetAgent ? targetAgent.name : 'Qualquer do setor';

    const sysMsg: ChatMessage = {
      id: `sys-${Date.now()}`,
      sender: 'system',
      type: 'system',
      text: `Conversa transferida por ${activeUser.name} para ${
        targetSector?.name || 'Setor'
      } (${agentLabel})${transferNote.trim() ? ` · Obs.: ${transferNote.trim()}` : ''}`,
      timestamp: formatCurrentTime(),
    };

    const clientNoticeText = `Olá ${activeContact.name.split(' ')[0]}! Seu atendimento foi transferido para o departamento *${
      targetSector?.name || 'Atendimento'
    }* e agora será acompanhado por *${agentLabel}*. Um momento que já vamos falar com você!`;

    const clientNoticeMsg: ChatMessage = {
      id: `msg-${Date.now()}`,
      sender: 'agent',
      senderName: activeUser.name,
      type: 'text',
      text: clientNoticeText,
      timestamp: formatCurrentTime(),
      timestampMs: Date.now(),
      read: true,
    };

    updateActiveCompany(
      (comp) => {
        const hasContactInList = comp.contacts.some((ct) => ct.id === activeContact.id);
        const nextContacts = hasContactInList
          ? comp.contacts.map((ct) =>
              ct.id === activeContact.id && transferAssigneeId
                ? { ...ct, assigneeId: transferAssigneeId }
                : ct
            )
          : [
              {
                ...activeContact,
                assigneeId: transferAssigneeId || activeContact.assigneeId || '',
              },
              ...comp.contacts,
            ];

        return {
          ...comp,
          contacts: nextContacts,
          deals: syncDealForConversationEvent(comp, {
            conversationId: activeConversation.id,
            contactId: activeContact.id,
            contactName: activeContact.name,
            sectorId: resolvedSectorId,
            event: 'transfer',
            serviceHint: transferNote.trim() || activeConversation.lastMessage,
            extraTextHints: activeConversation.messages
              .filter((m) => m.sender === 'client')
              .slice(-5)
              .map((m) => m.text),
          }),
          pendingTransferAlert: {
            userId: transferAssigneeId || '',
            contactName: activeContact.name,
            sectorName: targetSector?.name || 'Setor',
            fromUser: activeUser.name,
            conversationId: activeConversation.id,
            timestamp: Date.now(),
          },
          conversations: comp.conversations.map((c) =>
            c.id === activeConversation.id
              ? {
                  ...c,
                  status: c.status === 'finalizada' ? 'finalizada' : 'aberta',
                  unanswered: c.status === 'finalizada' ? false : true,
                  unreadCount:
                    c.status === 'finalizada' ? 0 : Math.max(c.unreadCount || 0, 1),
                  sectorId: resolvedSectorId,
                  connectionId:
                    (activeCompany.whatsappConnections || []).find(
                      (conn) => conn.sectorId === resolvedSectorId
                    )?.id || c.connectionId,
                  assigneeId: transferAssigneeId,
                  claimedByAssignee: false,
                  claimReleasedAt: Date.now(),
                  aiTriageStatus: 'assumido_humano',
                  transfersCount: c.transfersCount + 1,
                  lastMessage: clientNoticeText,
                  lastMessageTime: formatCurrentTime(),
                  messages: [...c.messages, sysMsg, clientNoticeMsg],
                }
              : c
          ),
        };
      },
      { immediate: true }
    );

    // Dispatch real WhatsApp message to client
    if (activeContact.phone || activeContact.whatsappJid) {
      const targetConvId = activeConversation.id;
      const localNoticeId = clientNoticeMsg.id;
      void sendWhatsAppMessage(
        activeContact.phone || activeContact.whatsappJid || '',
        clientNoticeText,
        activeContact.whatsappJid,
        `transfer-${targetConvId}-${localNoticeId}`,
        undefined,
        undefined,
        activeConversation.connectionId
      ).then((res) => {
        if (res.ok && res.messageId) {
          const sentWaId = res.messageId;
          updateActiveCompany((comp) => ({
            ...comp,
            conversations: comp.conversations.map((conv) =>
              conv.id === targetConvId
                ? {
                    ...conv,
                    messages: conv.messages.map((m) =>
                      m.id === localNoticeId ? { ...m, waMessageId: sentWaId } : m
                    ),
                  }
                : conv
            ),
          }));
        } else if (!res.ok) {
          showToast(
            `Conversa transferida no CRM, mas o aviso no WhatsApp retornou: ${
              res.error || 'erro ao enviar'
            }`,
            'warning'
          );
        }
      });
    }

    addNotification({
      type: 'transferencia',
      title: `Conversa transferida para ${targetSector?.name || 'setor'}`,
      description: `${activeContact.name} → ${agentLabel}${
        transferNote.trim() ? ` (${transferNote.trim()})` : ''
      }`,
      time: 'agora',
      targetSection: 'caixa',
      targetId: activeConversation.id,
    });
    logAudit(
      `Transferiu conversa para ${targetSector?.name || 'setor'} (${agentLabel})`,
      activeContact.name
    );
    setTransferNote('');
    setTransferOpen(false);
    if (
      activeUser.role !== 'master' &&
      (transferAssigneeId !== activeUser.id ||
        (activeSectorId &&
          activeSectorId !== 'todos' &&
          resolvedSectorId !== activeSectorId))
    ) {
      setSelectedConversationId('');
    }
    showToast(`Conversa transferida para ${targetSector?.name} (${agentLabel}).`, 'success');
  };

  const availableClosingReasons = useMemo(
    () =>
      Array.isArray(activeCompany.closingReasons) &&
      activeCompany.closingReasons.length > 0
        ? activeCompany.closingReasons
        : DEFAULT_CLOSING_REASONS,
    [activeCompany.closingReasons]
  );

  const handleToggleFinish = () => {
    if (!activeConversation) return;
    const isFinished = activeConversation.status === 'finalizada';
    if (!isFinished) {
      setSelectedCloseReasonId('');
      setCloseNote('');
      setSendClosingNotice(
        activeCompany.settings.sendClosingMessageToClient !== false
      );
      setAddingInlineReason(false);
      setInlineReasonLabel('');
      setCloseModalOpen(true);
      return;
    }

    const reopenNowMs = Math.max(
      Date.now(),
      (activeConversation.closedAtMs || 0) + 2500
    );
    const reopenedAtStr = formatCurrentTime(reopenNowMs);
    const reopenPatch = buildReopenFieldsForConversation(
      activeConversation,
      reopenedAtStr,
      activeUser.name,
      activeContact?.createdAt,
      reopenNowMs
    );
    const sysMsg: ChatMessage = {
      id: `sys-reopen-manual-${reopenNowMs}`,
      sender: 'system',
      type: 'system',
      text: `Conversa reaberta por ${activeUser.name} em ${reopenedAtStr}${
        reopenPatch.lastClosedAt
          ? ` · Último fechamento: ${reopenPatch.lastClosedAt}`
          : ''
      }.`,
      timestamp: reopenedAtStr,
      timestampMs: reopenNowMs,
    };
    updateActiveCompany(
      (comp) => ({
        ...comp,
        deals: activeContact
          ? syncDealForConversationEvent(comp, {
              conversationId: activeConversation.id,
              contactId: activeContact.id,
              contactName: activeContact.name,
              sectorId: activeConversation.sectorId,
              event: 'reopen',
            })
          : comp.deals,
        conversations: comp.conversations.map((c) =>
          c.id === activeConversation.id
            ? {
                ...c,
                status: 'aberta',
                unanswered: false,
                claimedByAssignee: false,
                claimedAt: undefined,
                claimReleasedAt: reopenNowMs,
                ...reopenPatch,
                messages: [...c.messages, sysMsg],
              }
            : c
        ),
      }),
      { immediate: true }
    );
    if (activeContact) {
      logAudit('Reabriu atendimento', activeContact.name);
    }
    setFilterTab('todas');
    showToast('Conversa reaberta e movida para TODAS.', 'success');
  };

  const handleAddInlineClosingReason = () => {
    const label = inlineReasonLabel.trim();
    if (!label) return;
    const newId = `cr-${Date.now()}`;
    updateActiveCompany((comp) => {
      const current =
        Array.isArray(comp.closingReasons) && comp.closingReasons.length > 0
          ? comp.closingReasons
          : DEFAULT_CLOSING_REASONS;
      return {
        ...comp,
        closingReasons: [
          ...current,
          { id: newId, label, color: inlineReasonColor },
        ],
      };
    });
    setSelectedCloseReasonId(newId);
    setInlineReasonLabel('');
    setAddingInlineReason(false);
    showToast(`Motivo "${label}" adicionado e selecionado!`, 'success');
  };

  const handleConfirmFinishWithReason = () => {
    if (!activeConversation) return;
    const chosen = availableClosingReasons.find(
      (r) => r.id === selectedCloseReasonId
    );
    if (!chosen) {
      showToast('Selecione um motivo de fechamento para finalizar.', 'warning');
      return;
    }

    const trimmedNote = closeNote.trim();
    const closedAtTime = formatCurrentTime();
    const nowMs = Date.now();
    const targetContactId = activeConversation.contactId;
    const normalizeFinishPhoneKey = (raw?: string): string => {
      const digits = (raw || '').replace(/\D/g, '');
      if (!digits) return '';
      const noBr = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits;
      if (noBr.length === 11 && noBr[2] === '9') return noBr.slice(0, 2) + noBr.slice(3);
      return noBr.length >= 8 ? noBr.slice(-10) : noBr;
    };
    const targetPhoneKey = normalizeFinishPhoneKey(
      activeContact?.phone || activeContact?.whatsappJid || targetContactId
    );
    const computeSafeCloseTs = (msgs: ChatMessage[]): number => {
      let maxExistingTs = 0;
      const maxSaneTs = nowMs + 5 * 60_000;
      for (const m of msgs || []) {
        if (!m) continue;
        if (
          typeof m.timestampMs === 'number' &&
          m.timestampMs > 946_684_800_000 &&
          m.timestampMs <= maxSaneTs &&
          m.timestampMs > maxExistingTs
        ) {
          maxExistingTs = m.timestampMs;
        }
        const idMatch = typeof m.id === 'string' ? m.id.match(/(1[5-9]\d{11})/) : null;
        if (idMatch) {
          const idTs = Number(idMatch[1]);
          if (idTs <= maxSaneTs && idTs > maxExistingTs) {
            maxExistingTs = idTs;
          }
        }
      }
      return Math.max(nowMs, maxExistingTs + 1000);
    };
    const safeCloseTs = computeSafeCloseTs(activeConversation.messages || []);
    const sysMsg: ChatMessage = {
      id: `sys-close-${safeCloseTs}`,
      sender: 'system',
      type: 'system',
      text: `Atendimento finalizado por ${activeUser.name} · Motivo: ${chosen.label}${
        trimmedNote ? ` (${trimmedNote})` : ''
      }.`,
      timestamp: closedAtTime,
      timestampMs: safeCloseTs,
    };

    const isGroupChat = Boolean(
      activeContact?.phone?.includes('g.us') ||
        activeContact?.whatsappJid?.includes('@g.us')
    );
    const shouldNotifyClient = Boolean(sendClosingNotice && activeContact && !isGroupChat);
    const closingTextToClient = shouldNotifyClient
      ? buildClosingClientMessage(
          activeCompany.settings.closingMessageTemplate ||
            DEFAULT_CLOSING_CLIENT_MESSAGE,
          {
            contactName: activeContact?.name,
            companyName: activeCompany.name,
            reasonLabel: chosen.label,
          }
        )
      : '';

    const clientClosingMsg: ChatMessage | null = shouldNotifyClient
      ? {
          id: `msg-close-${safeCloseTs + 1}`,
          sender: 'agent',
          senderName: activeUser.name,
          type: 'text',
          text: closingTextToClient,
          timestamp: closedAtTime,
          timestampMs: safeCloseTs + 1,
          read: true,
        }
      : null;

    const finishedConvId = activeConversation.id;

    updateActiveCompany(
      (comp) => {
        const contactById = new Map(comp.contacts.map((ct) => [ct.id, ct]));
        return {
          ...comp,
          deals: activeContact
            ? syncDealForConversationEvent(comp, {
                conversationId: finishedConvId,
                contactId: activeContact.id,
                contactName: activeContact.name,
                sectorId: activeConversation.sectorId,
                event: 'finish',
                targetStageId: chosen.targetStageId,
                serviceHint: trimmedNote || activeConversation.lastMessage,
              })
            : comp.deals,
          conversations: comp.conversations.map((c) => {
            const ct = contactById.get(c.contactId);
            const cPhoneKey = normalizeFinishPhoneKey(
              ct?.phone || ct?.whatsappJid || c.contactId
            );
            const isSameThread =
              c.id === finishedConvId ||
              (targetContactId && c.contactId === targetContactId) ||
              (targetPhoneKey.length >= 8 && cPhoneKey === targetPhoneKey);
            if (!isSameThread) return c;
            const convSafeTs = Math.max(
              safeCloseTs,
              computeSafeCloseTs(c.messages || [])
            );
            const convSysMsg: ChatMessage =
              convSafeTs === safeCloseTs
                ? sysMsg
                : {
                    ...sysMsg,
                    id: `sys-close-${convSafeTs}`,
                    timestampMs: convSafeTs,
                  };
            const convClientClosingMsg: ChatMessage | null = clientClosingMsg
              ? convSafeTs === safeCloseTs
                ? clientClosingMsg
                : {
                    ...clientClosingMsg,
                    id: `msg-close-${convSafeTs + 1}`,
                    timestampMs: convSafeTs + 1,
                  }
              : null;
            return {
              ...c,
              status: 'finalizada',
              unanswered: false,
              unreadCount: 0,
              claimedByAssignee: false,
              claimedAt: undefined,
              claimReleasedAt: convSafeTs,
              aiTriageStatus: undefined,
              aiTriageTurns: 0,
              closingReason: chosen.label,
              closingNote: trimmedNote || undefined,
              closedAt: closedAtTime,
              closedAtMs: convSafeTs,
              closedBy: activeUser.name,
              lastClosedAt: closedAtTime,
              lastClosedBy: activeUser.name,
              reopenedAt: undefined,
              reopenedAtMs: undefined,
              reopenedBy: undefined,
              lastMessage: convClientClosingMsg
                ? closingTextToClient
                : c.lastMessage,
              lastMessageTime: convClientClosingMsg
                ? closedAtTime
                : c.lastMessageTime,
              messages: convClientClosingMsg
                ? [...c.messages, convSysMsg, convClientClosingMsg]
                : [...c.messages, convSysMsg],
            };
          }),
        };
      },
      { immediate: true }
    );

    // Also finalize authoritatively on the backend (including any duplicate phone records in Postgres/disk)
    void fetch(
      `/api/workspace/finalize-conversation?companyId=${encodeURIComponent(
        activeCompany.id
      )}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Company-Id': activeCompany.id,
        },
        body: JSON.stringify({
          companyId: activeCompany.id,
          conversationId: finishedConvId,
          contactId: targetContactId,
          phone: activeContact?.phone || activeContact?.whatsappJid || '',
          closingReason: chosen.label,
          closingNote: trimmedNote || undefined,
          closedBy: activeUser.name,
          closedAt: closedAtTime,
          closedAtMs: safeCloseTs,
          sysMessage: sysMsg,
          clientClosingMessage: clientClosingMsg,
        }),
      }
    ).catch(() => {});

    setSelectedConversationId(null);
    setMobileView('list');

    if (shouldNotifyClient && activeContact) {
      const activeChannel: ChannelType =
        activeConversation.channel || activeContact.channel || 'whatsapp';
      if (
        (activeChannel === 'instagram' || activeChannel === 'facebook') &&
        activeContact.externalRecipientId
      ) {
        void sendMetaMessage(
          activeChannel,
          activeContact.externalRecipientId,
          closingTextToClient
        );
      } else if (activeContact.phone || activeContact.whatsappJid) {
        const localCloseMsgId = clientClosingMsg?.id;
        void sendWhatsAppMessage(
          activeContact.phone || activeContact.whatsappJid || '',
          closingTextToClient,
          activeContact.whatsappJid,
          `close-manual-${finishedConvId}-${nowMs}`,
          undefined,
          undefined,
          activeConversation.connectionId
        ).then((res) => {
          if (res.ok && res.messageId && localCloseMsgId) {
            const sentWaId = res.messageId;
            updateActiveCompany((comp) => ({
              ...comp,
              conversations: comp.conversations.map((conv) =>
                conv.id === finishedConvId
                  ? {
                      ...conv,
                      messages: conv.messages.map((m) =>
                        m.id === localCloseMsgId ? { ...m, waMessageId: sentWaId } : m
                      ),
                    }
                  : conv
              ),
            }));
          }
        });
      }
    }

    if (activeContact) {
      logAudit(
        `Finalizou atendimento — Motivo: ${chosen.label}`,
        activeContact.name
      );
    }

    setCloseModalOpen(false);
    setSelectedCloseReasonId('');
    setCloseNote('');
    showToast(
      shouldNotifyClient
        ? `Atendimento finalizado (${chosen.label}), movido para FECHADAS e aviso enviado ao cliente.`
        : `Atendimento finalizado (${chosen.label}) e movido para FECHADAS.`,
      'success'
    );
  };

  const handleSaveNotes = () => {
    if (!activeContact) return;
    updateActiveCompany((comp) => ({
      ...comp,
      contacts: comp.contacts.map((c) =>
        c.id === activeContact.id ? { ...c, notes: notesDraft } : c
      ),
    }));
    showToast('Anotações internas salvas.', 'success');
  };

  const claimNoticeSentRef = useRef<Map<string, number>>(new Map());

  const handleClaimConversation = () => {
    if (!activeConversation || !activeContact) return;
    if (isConversationClaimedByMe) {
      showToast('Você já é o responsável por esta conversa.', 'info');
      return;
    }

    const nowMs =
      activeConversation.status === 'finalizada'
        ? Math.max(Date.now(), (activeConversation.closedAtMs || 0) + 2500)
        : Date.now();
    const nowTime = formatCurrentTime(nowMs);
    const currentSector = activeCompany.sectors.find(
      (s) => s.id === activeConversation.sectorId
    );
    const rawFirstName = (activeContact.name || '').trim().split(' ')[0];
    const hasReadableClientName =
      Boolean(rawFirstName) &&
      !rawFirstName.startsWith('+') &&
      !/^\d+$/.test(rawFirstName.replace(/\D/g, ''));

    const greetingPrefix = hasReadableClientName ? `Olá, ${rawFirstName}!` : 'Olá!';
    const sectorPart = currentSector ? ` do setor *${currentSector.name}*` : '';
    const clientClaimNoticeText = `${greetingPrefix} Meu nome é *${activeUser.name}*${sectorPart}`;

    // Prevent sending duplicate claim greeting notices in the same open attendance cycle
    // (after the last closure, reopen, or transfer) for the same operator.
    const isReopeningByClaim = activeConversation.status === 'finalizada';
    const cycleMessages = isReopeningByClaim
      ? []
      : sliceMessagesSinceLastClosure(
          activeConversation.messages,
          activeContact.createdAt
        );
    let lastTransferIdx = -1;
    for (let i = cycleMessages.length - 1; i >= 0; i -= 1) {
      const m = cycleMessages[i];
      const txt = m?.text || '';
      if (
        m?.sender === 'system' &&
        (txt.startsWith('Transferido') ||
          txt.includes('transferida') ||
          txt.includes('reativou a triagem'))
      ) {
        lastTransferIdx = i;
        break;
      }
    }
    const msgsSinceTransfer =
      lastTransferIdx >= 0 ? cycleMessages.slice(lastTransferIdx + 1) : cycleMessages;

    const normalizedMyName = (activeUser.name || '').trim().toLowerCase();
    const alreadySentClaimByMeInCycle = msgsSinceTransfer.some((m) => {
      if (!m) return false;
      const cleanTxt = (m.text || '').replace(/\*/g, '').toLowerCase();
      if (
        m.sender === 'agent' &&
        (cleanTxt.includes('assumi o seu atendimento') ||
          cleanTxt.includes('meu nome é')) &&
        ((m.senderName || '').trim().toLowerCase() === normalizedMyName ||
          (normalizedMyName && cleanTxt.includes(normalizedMyName)))
      ) {
        return true;
      }
      if (
        m.sender === 'system' &&
        normalizedMyName &&
        cleanTxt.startsWith(`atendimento assumido por ${normalizedMyName}`)
      ) {
        return true;
      }
      return false;
    });

    const lockKey = `${activeCompany.id}:${activeConversation.id}:${activeUser.id}:${activeConversation.transfersCount || 0}`;
    const lastLockTs = claimNoticeSentRef.current.get(lockKey) || 0;
    const recentlySentLock = nowMs - lastLockTs < 15 * 60_000;
    const shouldDispatchClaimGreeting = !alreadySentClaimByMeInCycle && !recentlySentLock;

    if (shouldDispatchClaimGreeting) {
      claimNoticeSentRef.current.set(lockKey, nowMs);
    }

    const sysMsg: ChatMessage = {
      id: `sys-claim-${nowMs}`,
      sender: 'system',
      type: 'system',
      text: `Atendimento assumido por ${activeUser.name}.`,
      timestamp: nowTime,
      timestampMs: nowMs,
    };

    const clientClaimMsg: ChatMessage | null = shouldDispatchClaimGreeting
      ? {
          id: `msg-claim-${nowMs + 1}`,
          sender: 'agent',
          senderName: activeUser.name,
          type: 'text',
          text: clientClaimNoticeText,
          timestamp: nowTime,
          timestampMs: nowMs + 1,
          read: true,
        }
      : null;

    updateActiveCompany(
      (comp) => ({
        ...comp,
        contacts: comp.contacts.map((ct) =>
          ct.id === activeContact.id ? { ...ct, assigneeId: activeUser.id } : ct
        ),
        deals: syncDealForConversationEvent(comp, {
          conversationId: activeConversation.id,
          contactId: activeContact.id,
          contactName: activeContact.name,
          sectorId: activeConversation.sectorId,
          event: 'claim',
          serviceHint: activeConversation.lastMessage,
          extraTextHints: activeConversation.messages
            .filter((m) => m.sender === 'client')
            .slice(-5)
            .map((m) => m.text),
        }),
        conversations: comp.conversations.map((c) => {
          if (c.id !== activeConversation.id) return c;
          const isReopeningClosed = c.status === 'finalizada';
          const reopenPatch = isReopeningClosed
            ? buildReopenFieldsForConversation(
                c,
                nowTime,
                activeUser.name,
                activeContact.createdAt,
                nowMs
              )
            : null;
          const reopenSysMsg: ChatMessage | null =
            isReopeningClosed && reopenPatch
              ? {
                  id: `sys-reopen-manual-${nowMs - 1}`,
                  sender: 'system',
                  type: 'system',
                  text: `Conversa reaberta por ${activeUser.name} em ${nowTime}${
                    reopenPatch.lastClosedAt
                      ? ` · Último fechamento: ${reopenPatch.lastClosedAt}`
                      : ''
                  }.`,
                  timestamp: nowTime,
                  timestampMs: nowMs - 1,
                }
              : null;
          const appendedMsgs: ChatMessage[] = [];
          if (reopenSysMsg) appendedMsgs.push(reopenSysMsg);
          appendedMsgs.push(sysMsg);
          if (clientClaimMsg) appendedMsgs.push(clientClaimMsg);
          return {
            ...c,
            status: 'aberta',
            ...(reopenPatch || {}),
            assigneeId: activeUser.id,
            claimedByAssignee: true,
            claimedAt: nowMs,
            claimReleasedAt: undefined,
            aiTriageStatus: 'assumido_humano',
            unanswered: false,
            unreadCount: 0,
            lastMessage: clientClaimMsg ? clientClaimNoticeText : c.lastMessage,
            lastMessageTime: clientClaimMsg ? nowTime : c.lastMessageTime,
            messages: [...c.messages, ...appendedMsgs],
          };
        }),
      }),
      { immediate: true }
    );

    const activeChannel: ChannelType =
      activeConversation.channel || activeContact.channel || 'whatsapp';

    if (shouldDispatchClaimGreeting) {
      const cycleAnchorId =
        msgsSinceTransfer[0]?.id || String(activeConversation.transfersCount || 0);
      const claimClientMsgId = `claim-${activeConversation.id}-${activeUser.id}-${activeConversation.transfersCount || 0}-${cycleAnchorId}`;

      if (
        (activeChannel === 'instagram' || activeChannel === 'facebook') &&
        activeContact.externalRecipientId
      ) {
        void sendMetaMessage(
          activeChannel,
          activeContact.externalRecipientId,
          clientClaimNoticeText
        );
      } else if (activeContact.phone || activeContact.whatsappJid) {
        const targetConvId = activeConversation.id;
        const localClaimMsgId = clientClaimMsg?.id;
        void sendWhatsAppMessage(
          activeContact.phone || activeContact.whatsappJid || '',
          clientClaimNoticeText,
          activeContact.whatsappJid,
          claimClientMsgId,
          undefined,
          undefined,
          activeConversation.connectionId
        ).then((res) => {
          if (res.ok && res.messageId && localClaimMsgId) {
            const sentWaId = res.messageId;
            updateActiveCompany((comp) => ({
              ...comp,
              conversations: comp.conversations.map((conv) =>
                conv.id === targetConvId
                  ? {
                      ...conv,
                      messages: conv.messages.map((m) =>
                        m.id === localClaimMsgId ? { ...m, waMessageId: sentWaId } : m
                      ),
                    }
                  : conv
              ),
            }));
          }
        });
      }
    }

    logAudit(`Assumiu atendimento de ${activeContact.name}`, activeContact.name);
    showToast(
      shouldDispatchClaimGreeting
        ? `Você assumiu a conversa e sua identificação (${activeUser.name}) foi enviada ao cliente.`
        : `Você retomou o atendimento (${activeUser.name}) sem reenviar aviso duplicado ao cliente.`,
      'success'
    );
  };

  const closedConversationsCount = useMemo(
    () => permittedConversations.filter((c) => c.status === 'finalizada').length,
    [permittedConversations]
  );

  const handleToggleTag = (tagName: string) => {
    if (!activeContact) return;
    const hasTag = activeContact.tags.includes(tagName);
    const updatedTags = hasTag
      ? activeContact.tags.filter((t) => t !== tagName)
      : [...activeContact.tags, tagName];
    updateActiveCompany((comp) => {
      const exists = comp.contacts.some((c) => c.id === activeContact.id);
      return {
        ...comp,
        contacts: exists
          ? comp.contacts.map((c) =>
              c.id === activeContact.id ? { ...c, tags: updatedTags } : c
            )
          : [{ ...activeContact, tags: updatedTags }, ...comp.contacts],
      };
    });
  };

  const handleCreateQuickTag = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageTagsAndAi) {
      showToast('Apenas administradores ou master podem criar novas etiquetas.', 'warning');
      return;
    }
    const label = newQuickTagName.trim();
    if (!label || !activeContact) return;
    const alreadyExists = activeCompany.tags.some(
      (t) => t.name.trim().toLowerCase() === label.toLowerCase()
    );
    const existingTagName =
      activeCompany.tags.find(
        (t) => t.name.trim().toLowerCase() === label.toLowerCase()
      )?.name || label;

    updateActiveCompany((comp) => {
      const nextTags = alreadyExists
        ? comp.tags
        : [
            ...comp.tags,
            {
              id: `tag-${Date.now()}`,
              name: label,
              color: newQuickTagColor,
            },
          ];
      const contactExists = comp.contacts.some((c) => c.id === activeContact.id);
      const nextContactTags = activeContact.tags.includes(existingTagName)
        ? activeContact.tags
        : [...activeContact.tags, existingTagName];
      return {
        ...comp,
        tags: nextTags,
        contacts: contactExists
          ? comp.contacts.map((c) =>
              c.id === activeContact.id ? { ...c, tags: nextContactTags } : c
            )
          : [{ ...activeContact, tags: nextContactTags }, ...comp.contacts],
      };
    });
    setNewQuickTagName('');
    showToast(`Etiqueta "${existingTagName}" aplicada à conversa.`, 'success');
  };

  const handleCreateFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeContact || !fuReason.trim()) return;
    const group = computeFollowUpGroup(fuDate, fuTime);
    const body = interpolateTemplate(activeCompany.settings.followupTemplate, {
      nome: activeContact.name.split(' ')[0],
      atendente: activeUser.name.split(' ')[0],
    });
    const newFu = {
      id: `fu-${Date.now()}`,
      contactId: activeContact.id,
      contactName: activeContact.name,
      reason: fuReason.trim(),
      assigneeId: activeUser.id,
      dueDate: fuDate,
      dueTime: fuTime,
      status: 'pendente' as const,
      group,
      autoSend: fuAutoSend,
      customMessage: body,
      autoSendStatus: fuAutoSend ? ('agendado' as const) : undefined,
    };

    updateActiveCompany((comp) => ({
      ...comp,
      followups: [newFu, ...comp.followups],
    }));
    setFuReason('');
    setFollowupModalOpen(false);

    if (fuAutoSend) {
      const res = await scheduleFollowUpOnServer(newFu);
      if (res.ok) {
        showToast(
          `Follow-up automático agendado para ${activeContact.name} às ${fuTime}.`,
          'success'
        );
      } else {
        showToast(
          res.error || 'Follow-up salvo, mas houve erro ao agendar o envio automático.',
          'warning'
        );
      }
    } else {
      showToast(`Follow-up agendado para ${activeContact.name}.`, 'success');
    }
  };

  const activeSector = activeCompany.sectors.find(
    (s) => s.id === activeConversation?.sectorId
  );
  const activeAssignee = activeCompany.users.find(
    (u) => u.id === activeConversation?.assigneeId
  );
  const funnelDisplayName = getMenuSectionLabel(
    'funil',
    activeCompany.customMenuLabels
  );
  const funnelConfig = resolveFunnelAutomationConfig(activeCompany);
  const activeDeal = useMemo(() => {
    if (!activeConversation || !activeContact) return null;
    return (
      activeCompany.deals.find(
        (d) =>
          d.conversationId === activeConversation.id ||
          d.contactId === activeContact.id
      ) || null
    );
  }, [activeCompany.deals, activeConversation, activeContact]);

  const handleManualStageSelect = (nextStageId: string) => {
    if (!isMaster) {
      showToast('Apenas o usuário Master pode alterar etapas no Kanban.', 'warning');
      return;
    }
    if (!activeConversation || !activeContact || !nextStageId) return;
    const col = activeCompany.funnelColumns.find((c) => c.id === nextStageId);
    const nowIso = new Date().toISOString();
    updateActiveCompany((comp) => {
      const existingIdx = comp.deals.findIndex(
        (d) =>
          d.conversationId === activeConversation.id ||
          d.contactId === activeContact.id
      );
      if (existingIdx >= 0) {
        const nextDeals = comp.deals.map((d, i) =>
          i === existingIdx
            ? {
                ...d,
                stageId: nextStageId,
                daysInStage: 0,
                mode: 'manual' as const,
                manualOverride: true,
                conversationId: d.conversationId || activeConversation.id,
                sectorId: d.sectorId || activeConversation.sectorId,
                updatedAt: nowIso,
              }
            : d
        );
        return { ...comp, deals: nextDeals };
      }
      return {
        ...comp,
        deals: [
          {
            id: `deal-man-${Date.now()}`,
            contactId: activeContact.id,
            contactName: activeContact.name,
            serviceTitle:
              activeConversation.lastMessage?.slice(0, 80) ||
              `Atendimento (${activeSector?.name || 'Geral'})`,
            value: 0,
            stageId: nextStageId,
            daysInStage: 0,
            mode: 'manual',
            manualOverride: true,
            conversationId: activeConversation.id,
            sectorId: activeConversation.sectorId,
            source: 'manual',
            updatedAt: nowIso,
          },
          ...comp.deals,
        ],
      };
    });
    showToast(
      `Contato movido manualmente para "${col?.title || nextStageId}" em ${funnelDisplayName}.`,
      'success'
    );
  };

  const handleRestoreDealAutoMode = () => {
    if (!isMaster) {
      showToast('Apenas o usuário Master pode alterar o modo no Kanban.', 'warning');
      return;
    }
    if (!activeDeal || !activeConversation || !activeContact) return;
    updateActiveCompany((comp) => {
      const unlockedDeals = comp.deals.map((d) =>
        d.id === activeDeal.id
          ? { ...d, mode: 'automatica' as const, manualOverride: false }
          : d
      );
      const evt =
        activeConversation.status === 'finalizada'
          ? 'finish'
          : activeConversation.claimedByAssignee
          ? 'claim'
          : 'incoming';
      return {
        ...comp,
        deals: syncDealForConversationEvent(
          { ...comp, deals: unlockedDeals },
          {
            conversationId: activeConversation.id,
            contactId: activeContact.id,
            contactName: activeContact.name,
            sectorId: activeConversation.sectorId,
            event: evt,
          }
        ),
      };
    });
    showToast('Card devolvido ao controle automático.', 'info');
  };

  const sectorAgents = activeCompany.users.filter((u) =>
    u.sectorIds.includes(transferSectorId)
  );

  // Fechamento de conversas é estritamente manual — sem regra de fim do dia.

  // --- Bulk multi-select & finalize without closing reason ---
  const [bulkSelectMode, setBulkSelectMode] = useState(false);
  const [bulkSelectedIds, setBulkSelectedIds] = useState<string[]>([]);
  const [bulkClosing, setBulkClosing] = useState(false);
  const [bulkConfirmModalOpen, setBulkConfirmModalOpen] = useState(false);

  const selectableOpenConversations = useMemo(
    () =>
      filterTab === 'fechadas'
        ? []
        : filteredConversations.filter((c) => c.status !== 'finalizada'),
    [filterTab, filteredConversations]
  );

  const selectableOpenIds = useMemo(
    () => selectableOpenConversations.map((c) => c.id),
    [selectableOpenConversations]
  );

  const selectablePreviousDayIds = useMemo(() => {
    const tz = activeCompany.businessHours?.timezone || 'America/Sao_Paulo';
    const todayKey = getDateKeyInTimezone(nowMs, tz);
    const ids: string[] = [];
    for (const conv of selectableOpenConversations) {
      const contact = resolveContact(conv.contactId);
      const actKey = getConversationActivityDayKeyInTimezone(
        conv,
        contact?.createdAt,
        tz,
        nowMs
      );
      if (actKey && actKey < todayKey) {
        ids.push(conv.id);
      }
    }
    return ids;
  }, [
    selectableOpenConversations,
    activeCompany.businessHours?.timezone,
    activeCompany.contacts,
    nowMs,
  ]);

  const selectableAnsweredOldIds = useMemo(() => {
    const prevSet = new Set(selectablePreviousDayIds);
    return selectableOpenConversations
      .filter((c) => prevSet.has(c.id) && !c.unanswered)
      .map((c) => c.id);
  }, [selectableOpenConversations, selectablePreviousDayIds]);

  const bulkSelectedSet = useMemo(
    () => new Set(bulkSelectedIds),
    [bulkSelectedIds]
  );

  const allSelectableChecked =
    selectableOpenIds.length > 0 &&
    selectableOpenIds.every((id) => bulkSelectedSet.has(id));

  useEffect(() => {
    if (filterTab === 'fechadas') {
      setBulkSelectMode(false);
      setBulkSelectedIds([]);
      setBulkConfirmModalOpen(false);
    }
  }, [filterTab]);

  useEffect(() => {
    if (bulkSelectedIds.length === 0) return;
    const openIdSet = new Set(
      activeCompany.conversations
        .filter((c) => c.status !== 'finalizada')
        .map((c) => c.id)
    );
    setBulkSelectedIds((prev) => {
      const pruned = prev.filter((id) => openIdSet.has(id));
      return pruned.length === prev.length ? prev : pruned;
    });
  }, [activeCompany.conversations]);

  const toggleBulkSelectId = (convId: string) => {
    setBulkSelectedIds((prev) =>
      prev.includes(convId)
        ? prev.filter((id) => id !== convId)
        : [...prev, convId]
    );
  };

  const handleToggleSelectAllVisible = () => {
    if (allSelectableChecked) {
      setBulkSelectedIds([]);
    } else {
      setBulkSelectedIds(selectableOpenIds);
    }
  };

  const handleBulkFinalizeSelected = async () => {
    if (bulkSelectedIds.length === 0 || bulkClosing) return;
    setBulkClosing(true);

    const normPhone = (raw?: string): string => {
      const digits = (raw || '').replace(/\D/g, '');
      if (!digits) return '';
      const noBr =
        digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits;
      if (noBr.length === 11 && noBr[2] === '9') {
        return noBr.slice(0, 2) + noBr.slice(3);
      }
      return noBr.length >= 8 ? noBr.slice(-10) : noBr;
    };

    const selectedIdSet = new Set(bulkSelectedIds);
    const targetContactIds = new Set<string>();
    const targetPhoneKeys = new Set<string>();
    const payloadItems: Array<{
      conversationId: string;
      contactId: string;
      phone: string;
    }> = [];

    for (const conv of activeCompany.conversations) {
      if (!selectedIdSet.has(conv.id) || conv.status === 'finalizada') continue;
      const ct = resolveContact(conv.contactId);
      if (conv.contactId) targetContactIds.add(conv.contactId);
      const pk = normPhone(ct?.phone || ct?.whatsappJid || conv.contactId);
      if (pk.length >= 8) targetPhoneKeys.add(pk);
      payloadItems.push({
        conversationId: conv.id,
        contactId: conv.contactId,
        phone: ct?.phone || ct?.whatsappJid || '',
      });
    }

    if (payloadItems.length === 0) {
      setBulkClosing(false);
      setBulkSelectedIds([]);
      setBulkSelectMode(false);
      return;
    }

    const closeNowMs = Date.now();
    const closedAtStr = formatCurrentTime(closeNowMs);
    const closedByName = activeUser.name || 'Atendente';
    let locallyClosedCount = 0;

    updateActiveCompany(
      (comp) => {
        const compContactById = new Map(comp.contacts.map((ct) => [ct.id, ct]));
        return {
          ...comp,
          conversations: comp.conversations.map((c) => {
            if (c.status === 'finalizada') return c;
            const ct = compContactById.get(c.contactId);
            const cPhoneKey = normPhone(ct?.phone || ct?.whatsappJid || c.contactId);
            const matches =
              selectedIdSet.has(c.id) ||
              targetContactIds.has(c.contactId) ||
              (cPhoneKey.length >= 8 && targetPhoneKeys.has(cPhoneKey));
            if (!matches) return c;

            locallyClosedCount += 1;
            const safeMsgs = Array.isArray(c.messages) ? c.messages : [];
            let maxExistingTs = 0;
            const maxSaneTs = closeNowMs + 5 * 60_000;
            for (const m of safeMsgs) {
              if (
                typeof m?.timestampMs === 'number' &&
                m.timestampMs > 946_684_800_000 &&
                m.timestampMs <= maxSaneTs &&
                m.timestampMs > maxExistingTs
              ) {
                maxExistingTs = m.timestampMs;
              }
              const idMatch =
                typeof m?.id === 'string' ? m.id.match(/(1[5-9]\d{11})/) : null;
              if (idMatch) {
                const idTs = Number(idMatch[1]);
                if (idTs <= maxSaneTs && idTs > maxExistingTs) {
                  maxExistingTs = idTs;
                }
              }
            }
            const safeCloseTs = Math.max(closeNowMs, maxExistingTs + 1000);
            const sysMsgId = `sys-close-bulk-${safeCloseTs}-${c.id}`;
            const hasSys = safeMsgs.some((m) => m?.id === sysMsgId);
            return {
              ...c,
              status: 'finalizada' as const,
              unanswered: false,
              unreadCount: 0,
              claimedByAssignee: false,
              claimedAt: undefined,
              claimReleasedAt: safeCloseTs,
              aiTriageStatus: undefined,
              aiTriageTurns: 0,
              closingReason: undefined,
              closingNote: undefined,
              closedAt: closedAtStr,
              closedAtMs: safeCloseTs,
              closedBy: closedByName,
              lastClosedAt: closedAtStr,
              lastClosedBy: closedByName,
              reopenedAt: undefined,
              reopenedAtMs: undefined,
              reopenedBy: undefined,
              messages: hasSys
                ? safeMsgs.map((m) =>
                    m?.id === sysMsgId ? { ...m, timestampMs: safeCloseTs } : m
                  )
                : [
                    ...safeMsgs,
                    {
                      id: sysMsgId,
                      sender: 'system' as const,
                      type: 'system' as const,
                      text: `Atendimento finalizado em lote por ${closedByName} (sem motivo).`,
                      timestamp: closedAtStr,
                      timestampMs: safeCloseTs,
                    },
                  ],
            };
          }),
        };
      },
      { immediate: true }
    );

    if (selectedConversationId && selectedIdSet.has(selectedConversationId)) {
      setSelectedConversationId(null);
      setMobileView('list');
    }

    try {
      await fetch(
        `/api/workspace/finalize-conversations-bulk?companyId=${encodeURIComponent(
          activeCompany.id || 'laema'
        )}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Company-Id': activeCompany.id || 'laema',
          },
          body: JSON.stringify({
            companyId: activeCompany.id || 'laema',
            items: payloadItems,
            closedBy: closedByName,
            closedAt: closedAtStr,
            closedAtMs: closeNowMs,
          }),
        }
      );
    } catch {
      // Immediate workspace sync above already persists changes
    } finally {
      setBulkClosing(false);
    }

    const totalClosed = Math.max(locallyClosedCount, payloadItems.length);
    setBulkConfirmModalOpen(false);
    setBulkSelectedIds([]);
    setBulkSelectMode(false);
    logAudit(
      'Finalizou conversas em lote (sem motivo)',
      `${totalClosed} conversa(s) encerrada(s)`
    );
    showToast(
      `${totalClosed} conversa(s) finalizada(s) sem motivo e movida(s) para FECHADAS.`,
      'success'
    );
  };

  return (
    <div className="flex gap-3 lg:gap-5 h-[calc(100dvh-132px)] lg:h-[calc(100vh-140px)] min-h-[420px] lg:min-h-[620px]">
      {/* COLUMN 1: Conversation List */}
      <section
        className={`${
          mobileView === 'list' ? 'flex' : 'hidden'
        } md:flex flex-col w-full md:w-[310px] lg:w-[320px] shrink-0 bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden`}
      >
        <div className="p-3.5 border-b border-slate-100/80 space-y-2">
          {/* Active Attendance Module Strip + Password-Protected Switch Button */}
          {userSectors.length > 0 && (
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{
                    backgroundColor:
                      activeSectorId === 'todos'
                        ? '#6D28D9'
                        : activeModuleObj?.color || userSectors[0]?.color || '#16A34A',
                  }}
                />
                <span className="text-[11px] font-bold text-slate-800 truncate">
                  {activeSectorId === 'todos'
                    ? 'Todos os módulos'
                    : activeModuleObj?.name || userSectors[0]?.name}
                </span>
                {activeUser.role === 'master' &&
                  activeSectorId &&
                  activeSectorId !== 'todos' &&
                  activeCompany.conversations.length > permittedConversations.length && (
                    <span
                      className="text-[10px] font-semibold text-slate-500 whitespace-nowrap shrink-0 tabular-nums"
                      title={`Exibindo apenas conversas do módulo selecionado (${permittedConversations.length} de ${activeCompany.conversations.length} conversas da empresa)`}
                    >
                      ({permittedConversations.length}/{activeCompany.conversations.length})
                    </span>
                  )}
              </div>
              {userSectors.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const nextDefault =
                      userSectors.find((s) => s.id !== activeSectorId)?.id ||
                      userSectors[0]?.id ||
                      '';
                    setSectorSwitchTargetId(nextDefault);
                    setSectorSwitchPass('');
                    setSectorSwitchErr(null);
                    setSectorSwitchModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold whitespace-nowrap transition-colors shrink-0"
                  title="Trocar de módulo de atendimento mediante senha"
                >
                  <Lock className="w-2.5 h-2.5" />
                  Alterar módulo
                </button>
              )}
            </div>
          )}

          {/* Manager WhatsApp Line Filter (Multi-Vendedores) */}
          {canFilterByLine && (
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-purple-50/70 border border-purple-200/70">
              <Smartphone className="w-3.5 h-3.5 text-[#6D28D9] shrink-0" />
              <select
                value={lineFilter}
                onChange={(e) => setLineFilter(e.target.value)}
                aria-label="Filtrar por linha WhatsApp"
                className="flex-1 bg-transparent text-[11px] font-bold text-slate-800 focus:outline-none truncate cursor-pointer"
              >
                <option value="todas">
                  Todas as linhas ({companyLines.length})
                </option>
                {companyLines.map((ln) => {
                  const vendor = activeCompany.users.find(
                    (u) => u.id === ln.assignedUserId
                  );
                  return (
                    <option key={ln.id} value={ln.id}>
                      {ln.status === 'conectado' ? '● ' : '○ '}
                      {ln.label}
                      {vendor ? ` (${vendor.name.split(' ')[0]})` : ''}
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar conversa"
                className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setNewCallSectorId(
                  activeSectorId && activeSectorId !== 'todos'
                    ? activeSectorId
                    : activeCompany.sectors[0]?.id || ''
                );
                setCreateCallModalOpen(true);
              }}
              className="px-2.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold whitespace-nowrap flex items-center gap-1 shadow-2xs transition-colors shrink-0"
              title="Nova conversa"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Nova conversa</span>
            </button>
          </div>



          {/* Inbox Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1 pt-1 pb-0.5 text-[11px]">
            {[
              { id: 'todas', label: 'ABERTAS' },
              { id: 'minhas', label: 'MEUS' },
              { id: 'fila', label: 'FILA' },
              {
                id: 'fechadas',
                label:
                  closedConversationsCount > 0
                    ? `FECHADAS (${closedConversationsCount})`
                    : 'FECHADAS',
              },
              { id: 'nao_lidas', label: 'NÃO LIDAS' },
              { id: 'sem_resposta', label: 'NÃO RESPONDIDAS' },
              { id: 'chatbot', label: 'CHATBOT' },
              { id: 'ia', label: 'I.A' },
              { id: 'grupos', label: 'GRUPOS' },
            ].map((tab) => {
              const active = filterTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setFilterTab(tab.id as any);
                    if (!isConversationClaimedByMe) {
                      setSelectedConversationId(null);
                      setMobileView('list');
                    }
                  }}
                  className={`px-2 py-1 rounded-lg font-bold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-[#15803D] text-white shadow-2xs'
                      : tab.id === 'fechadas'
                      ? 'bg-slate-100 text-slate-700 hover:bg-emerald-50 hover:text-emerald-800 border border-slate-200/80'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Bulk Select & Close Without Reason Controls */}
          {filterTab !== 'fechadas' && selectableOpenConversations.length > 0 && (
            !bulkSelectMode ? (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setBulkSelectMode(true);
                    setBulkSelectedIds([]);
                  }}
                  className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-purple-50 hover:border-purple-300 text-slate-700 hover:text-[#6D28D9] text-[11px] font-bold transition-colors cursor-pointer"
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  Selecionar várias para finalizar
                </button>
              </div>
            ) : (
              <div className="mt-1 p-2.5 rounded-xl bg-purple-50/90 border border-purple-200 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-[11px] font-bold text-slate-800 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={allSelectableChecked}
                      onChange={handleToggleSelectAllVisible}
                      className="w-4 h-4 rounded border-slate-300 text-[#6D28D9] accent-[#6D28D9] cursor-pointer"
                    />
                    <span>
                      {allSelectableChecked
                        ? 'Desmarcar todas'
                        : `Marcar todas (${selectableOpenIds.length})`}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setBulkSelectMode(false);
                      setBulkSelectedIds([]);
                    }}
                    className="p-1 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-white/70 transition-colors cursor-pointer"
                    title="Cancelar seleção"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {(selectablePreviousDayIds.length > 0 ||
                  selectableAnsweredOldIds.length > 0) && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {selectablePreviousDayIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setBulkSelectedIds(selectablePreviousDayIds)}
                        className="px-2 py-1 rounded-lg bg-white hover:bg-amber-50 border border-amber-300 text-amber-800 text-[10px] font-bold transition-colors cursor-pointer"
                      >
                        Dias anteriores ({selectablePreviousDayIds.length})
                      </button>
                    )}
                    {selectableAnsweredOldIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setBulkSelectedIds(selectableAnsweredOldIds)}
                        className="px-2 py-1 rounded-lg bg-white hover:bg-emerald-50 border border-emerald-300 text-emerald-800 text-[10px] font-bold transition-colors cursor-pointer"
                      >
                        Antigas respondidas ({selectableAnsweredOldIds.length})
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  disabled={bulkSelectedIds.length === 0 || bulkClosing}
                  onClick={() => setBulkConfirmModalOpen(true)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 disabled:cursor-not-allowed text-white text-[11px] font-bold shadow-2xs transition-colors cursor-pointer"
                >
                  {bulkClosing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  {bulkSelectedIds.length > 0
                    ? `Finalizar ${bulkSelectedIds.length} sem motivo`
                    : 'Marque as conversas abaixo'}
                </button>
              </div>
            )
          )}
        </div>

        <div className="flex-1 overflow-y-auto py-2 space-y-1">
          {filteredConversations.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 space-y-1">
              <p className="font-semibold text-slate-700">Nenhuma conversa ativa</p>
              <p className="text-[11px] text-slate-400">
                Aguardando novas mensagens no WhatsApp ou use o botão &ldquo;Nova conversa&rdquo;.
              </p>
            </div>
          ) : (
            <>
              {filteredConversations.slice(0, visibleConvLimit).map((conv) => {
              const contact = resolveContact(conv.contactId);
              const isSelected = activeConversation?.id === conv.id;
              const primaryTag = contact.tags[0];
              const displayPhone = maskPhoneForRole(
                contact.phone,
                activeUser.role,
                activeCompany.settings.lgpdMaskPhone
              );
              const cardSummary = getConversationCardSummary(
                conv,
                contact.createdAt
              );
              const displayLastTime = cardSummary.displayTime;
              const displayLastMessage = cardSummary.displayText;
              const slaAlert = getConversationSlaAlert(
                conv,
                contact.createdAt,
                nowMs,
                activeCompany.businessHours?.outOfHoursMessage
              );
              const reopenInfo = getConversationReopenDetails(
                conv,
                contact.createdAt
              );
              const slaCardClass =
                slaAlert.level === 'red'
                  ? 'sla-pulse-red'
                  : slaAlert.level === 'blue'
                  ? 'sla-pulse-blue'
                  : slaAlert.level === 'green'
                  ? 'sla-pulse-green'
                  : isSelected
                  ? 'bg-[#DCFCE7] shadow-2xs border border-transparent'
                  : 'bg-transparent hover:bg-slate-50 border border-transparent';

              const isBulkChecked = bulkSelectMode && bulkSelectedSet.has(conv.id);
              const canBulkCheck = bulkSelectMode && conv.status !== 'finalizada';

              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => {
                    if (canBulkCheck) {
                      toggleBulkSelectId(conv.id);
                    } else {
                      handleSelectConversation(conv.id);
                    }
                  }}
                  className={`w-[calc(100%-16px)] mx-2 my-1 text-left p-3 rounded-xl transition-all flex items-start gap-2.5 ${
                    isBulkChecked
                      ? 'bg-purple-50/90 ring-2 ring-[#6D28D9] border border-transparent shadow-2xs'
                      : slaCardClass
                  }`}
                >
                  {canBulkCheck && (
                    <span
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleBulkSelectId(conv.id);
                      }}
                      className="mt-1 shrink-0 flex items-center justify-center"
                    >
                      <input
                        type="checkbox"
                        checked={isBulkChecked}
                        onChange={() => {}}
                        tabIndex={-1}
                        aria-label={`Selecionar conversa com ${contact.name}`}
                        className="w-4 h-4 rounded border-slate-300 text-[#6D28D9] accent-[#6D28D9] cursor-pointer pointer-events-none"
                      />
                    </span>
                  )}
                  <ContactAvatar
                    companyId={activeCompany.id || 'laema'}
                    connectionId={conv.connectionId || contact.connectionId}
                    name={contact.name}
                    phone={contact.phone}
                    jid={contact.whatsappJid}
                    avatarUrl={contact.avatarUrl}
                    whatsappConnected={isWhatsAppLineConnected(
                      activeCompany,
                      conv.connectionId
                    )}
                    sizeClass="w-10 h-10"
                    textSizeClass="text-xs"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                        {contact.name}
                      </span>
                      <span className="text-[10px] text-red-600 tabular-nums shrink-0 font-semibold ml-auto">
                        {displayLastTime}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums mt-0.5 leading-tight">
                      {displayPhone}
                    </div>
                    <div className="text-xs text-slate-600 truncate mt-1 leading-normal">
                      {displayLastMessage}
                    </div>
                    <div className="flex flex-wrap items-center gap-1 mt-1.5">
                      {slaAlert.level !== 'none' && (
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full text-white tabular-nums shadow-2xs ${
                            slaAlert.level === 'red'
                              ? 'bg-red-600'
                              : slaAlert.level === 'blue'
                              ? 'bg-blue-600'
                              : 'bg-emerald-600'
                          }`}
                        >
                          <Clock className="w-2.5 h-2.5" />
                          {formatSlaWaitLabel(slaAlert.waitMinutes)}
                        </span>
                      )}
                      {conv.status !== 'finalizada' &&
                        conv.claimedByAssignee &&
                        conv.assigneeId && (
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              conv.assigneeId === activeUser.id
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                            }`}
                          >
                            <UserCheck className="w-2.5 h-2.5" />
                            {conv.assigneeId === activeUser.id
                              ? 'Com você'
                              : `Assumida: ${
                                  activeCompany.users.find((u) => u.id === conv.assigneeId)
                                    ?.name || 'Atendente'
                                }`}
                          </span>
                        )}
                      {conv.aiTriageStatus === 'ativo' && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-100 text-violet-800 border border-violet-200">
                          <Sparkles className="w-2.5 h-2.5" />
                          IA em triagem
                        </span>
                      )}
                      {conv.aiTriageStatus === 'transferido' && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <Sparkles className="w-2.5 h-2.5" />
                          Transferido pela IA
                        </span>
                      )}
                      {companyLines.length > 1 && (
                        <span
                          className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-purple-50 text-purple-800 border border-purple-200/80 max-w-[160px] truncate"
                          title={`Linha WhatsApp: ${
                            lineByIdMap.get(conv.connectionId || 'default')?.label ||
                            conv.connectionLabel ||
                            'Linha Principal'
                          }`}
                        >
                          <Smartphone className="w-2.5 h-2.5 shrink-0" />
                          <span className="truncate">
                            {lineByIdMap.get(conv.connectionId || 'default')?.label ||
                              conv.connectionLabel ||
                              'Linha Principal'}
                          </span>
                        </span>
                      )}
                      {primaryTag && (
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full inline-block ${getScreenshotTagBadgeClass(
                            primaryTag
                          )}`}
                        >
                          {primaryTag}
                        </span>
                      )}
                      {reopenInfo && (
                        <div
                          className="w-full flex flex-wrap items-center gap-1 mt-0.5"
                          title={`Último fechamento: ${reopenInfo.lastClosedAt}${
                            reopenInfo.lastClosedBy ? ` (${reopenInfo.lastClosedBy})` : ''
                          } · Reaberta em: ${reopenInfo.reopenedAt}${
                            reopenInfo.reopenedBy ? ` (${reopenInfo.reopenedBy})` : ''
                          }`}
                        >
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 tabular-nums">
                            <Lock className="w-2.5 h-2.5 text-slate-500" />
                            Fechada: {reopenInfo.lastClosedDate}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 tabular-nums">
                            <RefreshCw className="w-2.5 h-2.5 text-amber-700" />
                            Reaberta: {reopenInfo.reopenedDate}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
              {filteredConversations.length > visibleConvLimit && (
                <div className="px-3 py-2">
                  <button
                    type="button"
                    onClick={() => setVisibleConvLimit((prev) => prev + 80)}
                    className="w-full py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-xl border border-emerald-200 transition-colors cursor-pointer"
                  >
                    Carregar mais conversas ({filteredConversations.length - visibleConvLimit} restantes)
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </section>

        {/* COLUMN 2: Chat Thread matching screenshot */}
        <section
          className={`${
            mobileView === 'chat' ? 'flex' : 'hidden'
          } md:flex flex-col flex-1 min-w-0 max-w-full bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden`}
        >
          {!activeConversation || !activeContact ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500">
              <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center text-slate-400 mb-3">
                <MessageSquareText className="w-6 h-6" />
              </div>
              <p className="text-sm font-bold text-slate-800">
                {filteredConversations.length > 0
                  ? 'Selecione uma conversa'
                  : 'Nenhuma conversa nesta aba'}
              </p>
              <p className="text-xs text-slate-500 max-w-sm mt-1 leading-relaxed">
                {filteredConversations.length > 0
                  ? 'Clique em uma conversa na lista ao lado para visualizar as mensagens. Pressione ESC para ocultá-la ou clique em Assumir conversa para mantê-la fixa na tela.'
                  : 'Assim que receber mensagens no WhatsApp ou iniciar uma nova conversa, elas aparecerão na lista ao lado.'}
              </p>
            </div>
          ) : (
            <>
              {/* Chat Header matching Screenshot */}
              <div className="bg-white border-b border-slate-100 px-3 sm:px-4 py-2.5 sm:py-3 flex flex-col lg:flex-row lg:flex-wrap lg:items-center justify-between gap-2.5 shrink-0 min-w-0">
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 w-full lg:w-auto lg:min-w-[200px] lg:flex-1">
                  <button
                    type="button"
                    onClick={() => setMobileView('list')}
                    className="md:hidden p-1.5 -ml-1 rounded-lg text-slate-600 hover:bg-slate-100"
                    aria-label="Voltar para conversas"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <ContactAvatar
                    companyId={activeCompany.id || 'laema'}
                    connectionId={activeConversation.connectionId || activeContact.connectionId}
                    name={activeContact.name}
                    phone={activeContact.phone}
                    jid={activeContact.whatsappJid}
                    avatarUrl={activeContact.avatarUrl}
                    whatsappConnected={isWhatsAppLineConnected(
                      activeCompany,
                      activeConversation.connectionId
                    )}
                    sizeClass="w-10 h-10"
                    textSizeClass="text-xs"
                  />
                  <div className="min-w-0">
                    <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                      {activeContact.name} · {maskPhoneForRole(
                        activeContact.phone,
                        activeUser.role,
                        activeCompany.settings.lgpdMaskPhone
                      )}
                    </h2>
                    <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
                      <span>Setor {activeSector?.name || 'Comercial'}</span>
                      {companyLines.length > 1 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-800 border border-purple-200">
                          <Smartphone className="w-2.5 h-2.5" />
                          {lineByIdMap.get(activeConversation.connectionId || 'default')
                            ?.label ||
                            activeConversation.connectionLabel ||
                            'Linha Principal'}
                        </span>
                      )}
                      {activeConversation.status !== 'finalizada' &&
                        activeConversation.claimedByAssignee &&
                        activeConversation.assigneeId && (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              activeConversation.assigneeId === activeUser.id
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                            }`}
                          >
                            <UserCheck className="w-2.5 h-2.5" />
                            {activeConversation.assigneeId === activeUser.id
                              ? 'Atendido por você'
                              : `Assumida por ${activeAssignee?.name || 'Outro atendente'}`}
                          </span>
                        )}
                      {activeConversation.aiTriageStatus === 'ativo' && (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-100 text-violet-800 border border-violet-200"
                          title="O Agente de IA está realizando a triagem inicial desta conversa"
                        >
                          <Sparkles className="w-2.5 h-2.5" />
                          IA atendendo ({activeConversation.aiTriageTurns || 0}/{activeCompany.chatbot.aiAgent?.maxTurnsBeforeTransfer || 4})
                        </span>
                      )}
                      {activeConversation.aiTriageStatus === 'transferido' && (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200"
                          title={activeConversation.aiTransferReason || 'Transferido automaticamente pelo Agente de IA'}
                        >
                          <Sparkles className="w-2.5 h-2.5" />
                          IA → {activeConversation.aiTransferredSectorName || activeSector?.name || 'Setor'}
                        </span>
                      )}
                      {activeConversation.aiTriageStatus === 'pausado' && activeCompany.chatbot.aiAgent?.enabled && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                          IA pausada
                        </span>
                      )}
                      {activeContact.tags.map((tag) => {
                        const tagDef = activeCompany.tags.find((t) => t.name === tag);
                        return (
                          <span
                            key={tag}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border border-slate-200 bg-slate-50 text-slate-700"
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: tagDef?.color || '#6D28D9' }}
                            />
                            {tag}
                          </span>
                        );
                      })}
                      {activeConversation.status === 'finalizada' &&
                        activeConversation.closingReason && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold">
                            <CheckCircle2 className="w-3 h-3" />
                            {activeConversation.closingReason}
                          </span>
                        )}
                      {(() => {
                        const activeReopenInfo = getConversationReopenDetails(
                          activeConversation,
                          activeContact.createdAt
                        );
                        if (!activeReopenInfo) return null;
                        return (
                          <>
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200 tabular-nums"
                              title={
                                activeReopenInfo.lastClosedBy
                                  ? `Último fechamento por ${activeReopenInfo.lastClosedBy}`
                                  : 'Data do último fechamento'
                              }
                            >
                              <Lock className="w-2.5 h-2.5 text-slate-500" />
                              Último fechamento: {activeReopenInfo.lastClosedAt}
                            </span>
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 tabular-nums"
                              title={
                                activeReopenInfo.reopenedBy
                                  ? `Reaberta por ${activeReopenInfo.reopenedBy}`
                                  : 'Data da reabertura'
                              }
                            >
                              <RefreshCw className="w-2.5 h-2.5 text-amber-700" />
                              Reaberta em: {activeReopenInfo.reopenedAt}
                            </span>
                          </>
                        );
                      })()}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 w-full lg:w-auto min-w-0 max-w-full">
                  <button
                    type="button"
                    disabled={!headerActionsScrollState.canLeft}
                    onClick={() => scrollHeaderActionsBy(-180)}
                    className="lg:hidden w-7 h-7 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 disabled:opacity-30 transition-colors"
                    title="Ver opções anteriores"
                    aria-label="Ver opções anteriores"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <div
                    ref={headerActionsScrollRef}
                    onScroll={syncHeaderActionsScroll}
                    className="flex flex-nowrap lg:flex-wrap items-center justify-start lg:justify-end gap-1.5 flex-1 min-w-0 max-w-full overflow-x-auto lg:overflow-visible py-0.5 lg:py-0 touch-pan-x kanban-header-scroll-hidden"
                  >
                    {canManageTagsAndAi && activeCompany.chatbot.aiAgent?.enabled && activeConversation.status !== 'finalizada' && (
                      <button
                        type="button"
                        onClick={() => {
                          const isPausedOrHuman =
                            activeConversation.aiTriageStatus === 'pausado' ||
                            activeConversation.aiTriageStatus === 'assumido_humano' ||
                            activeConversation.aiTriageStatus === 'transferido';
                          const nextStatus = isPausedOrHuman ? 'ativo' : 'pausado';
                          const sysNotice: ChatMessage = {
                            id: `sys-ai-tgl-${Date.now()}`,
                            sender: 'system',
                            type: 'system',
                            text: isPausedOrHuman
                              ? `${activeUser.name} reativou a triagem automática pelo Agente de IA nesta conversa.`
                              : `${activeUser.name} pausou o Agente de IA nesta conversa.`,
                            timestamp: formatCurrentTime(),
                          };
                          updateActiveCompany((comp) => ({
                            ...comp,
                            conversations: comp.conversations.map((c) =>
                              c.id === activeConversation.id
                                ? {
                                    ...c,
                                    aiTriageStatus: nextStatus,
                                    aiTriageTurns: isPausedOrHuman ? 0 : c.aiTriageTurns,
                                    claimedByAssignee: isPausedOrHuman ? false : c.claimedByAssignee,
                                    claimedAt: isPausedOrHuman ? undefined : c.claimedAt,
                                    claimReleasedAt: isPausedOrHuman ? Date.now() : c.claimReleasedAt,
                                    assigneeId: isPausedOrHuman ? '' : c.assigneeId,
                                    messages: [...c.messages, sysNotice],
                                  }
                                : c
                            ),
                          }));
                          showToast(
                            isPausedOrHuman
                              ? 'Agente de IA reativado para esta conversa.'
                              : 'Agente de IA pausado para esta conversa.',
                            'info'
                          );
                        }}
                        className={`shrink-0 border px-2.5 py-1.5 rounded-lg text-xs font-bold shadow-2xs transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                          activeConversation.aiTriageStatus === 'ativo' || !activeConversation.aiTriageStatus
                            ? 'border-violet-300 bg-violet-50 hover:bg-violet-100 text-violet-900'
                            : 'border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
                        }`}
                        title={
                          activeConversation.aiTriageStatus === 'ativo' || !activeConversation.aiTriageStatus
                            ? 'Pausar respostas automáticas do Agente de IA nesta conversa'
                            : 'Devolver esta conversa para triagem do Agente de IA'
                        }
                      >
                        <Sparkles className="w-3.5 h-3.5 text-violet-700" />
                        {activeConversation.aiTriageStatus === 'ativo' || !activeConversation.aiTriageStatus
                          ? 'Pausar IA'
                          : 'Reativar IA'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleClaimConversation}
                      className={`shrink-0 border px-2.5 py-1.5 rounded-lg text-xs font-bold shadow-2xs transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                        isConversationClaimedByMe
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border-emerald-300 bg-[#DCFCE7] hover:bg-emerald-200 text-emerald-900'
                      }`}
                      title="Assumir esta conversa (pausa automaticamente a IA e fixa na tela)"
                    >
                      <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
                      {isConversationClaimedByMe ? 'Atendido por mim' : 'Assumir conversa'}
                    </button>
                    {!isConversationClaimedByMe && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedConversationId(null);
                          setMobileView('list');
                        }}
                        className="shrink-0 border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 px-2 py-1.5 rounded-lg text-xs font-semibold shadow-2xs transition-colors whitespace-nowrap flex items-center gap-1 cursor-pointer"
                        title="Ocultar mensagens da tela (ou pressione ESC). Assuma a conversa para deixá-la fixa."
                      >
                        <X className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">ESC</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleOpenCallModal}
                      className="shrink-0 border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 px-2.5 py-1.5 rounded-lg text-xs font-bold shadow-2xs transition-colors whitespace-nowrap flex items-center gap-1.5"
                      title="Fazer ligação telefônica para o contato"
                    >
                      <Phone className="w-3.5 h-3.5 text-sky-600" />
                      Ligar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (aiSummaryPanelOpen) {
                          setAiSummaryPanelOpen(false);
                        } else if (activeConversation.aiSummary) {
                          setAiSummaryPanelOpen(true);
                          setHeaderTagsOpen(false);
                          setTransferOpen(false);
                        } else {
                          void handleGenerateAiSummary();
                        }
                      }}
                      disabled={aiSummaryLoading}
                      className={`shrink-0 border px-2.5 py-1.5 rounded-lg text-xs font-semibold shadow-2xs transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                        aiSummaryPanelOpen || activeConversation.aiSummary
                          ? 'border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-900'
                          : 'border-slate-200 bg-white hover:bg-indigo-50 hover:border-indigo-200 text-slate-700'
                      }`}
                      title="Gerar ou visualizar resumo inteligente desta conversa com IA"
                    >
                      {aiSummaryLoading ? (
                        <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                      )}
                      Resumo IA
                      {activeConversation.aiSummary && !aiSummaryLoading && (
                        <span className="w-1.5 h-1.5 rounded-full bg-indigo-600" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderTagsOpen((v) => !v);
                        setTransferOpen(false);
                        setAiSummaryPanelOpen(false);
                      }}
                      className={`shrink-0 border px-2.5 py-1.5 rounded-lg text-xs font-semibold shadow-2xs transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                        headerTagsOpen || activeContact.tags.length > 0
                          ? 'border-purple-300 bg-purple-50 hover:bg-purple-100 text-purple-900'
                          : 'border-slate-200 bg-white hover:bg-purple-50 hover:border-purple-200 text-slate-700'
                      }`}
                      title="Aplicar ou remover etiquetas nesta conversa"
                    >
                      <Tag className="w-3.5 h-3.5 text-purple-600" />
                      Etiquetas
                      {activeContact.tags.length > 0 && (
                        <span className="inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full bg-purple-600 text-white text-[10px] font-bold">
                          {activeContact.tags.length}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTransferOpen((v) => !v);
                        setHeaderTagsOpen(false);
                        setAiSummaryPanelOpen(false);
                      }}
                      className="shrink-0 border border-amber-300 bg-[#FFFBEB] hover:bg-amber-100/70 text-amber-900 px-2.5 py-1.5 rounded-lg text-xs font-semibold shadow-2xs transition-colors whitespace-nowrap"
                    >
                      Transferir conversa
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleFinish}
                      className="shrink-0 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 px-2.5 py-1.5 rounded-lg text-xs font-semibold shadow-2xs transition-colors whitespace-nowrap"
                    >
                      {activeConversation.status === 'finalizada'
                        ? 'Reabrir'
                        : 'Finalizar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleContactDetails()}
                      className={`shrink-0 border px-2.5 py-1.5 rounded-lg text-xs font-semibold shadow-2xs transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                        showContactDetails
                          ? 'border-slate-300 bg-slate-100 hover:bg-slate-200/80 text-slate-800'
                          : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                      }`}
                      title={
                        showContactDetails
                          ? 'Esconder painel Dados do contato'
                          : 'Mostrar painel Dados do contato'
                      }
                      aria-label={
                        showContactDetails
                          ? 'Esconder dados do contato'
                          : 'Mostrar dados do contato'
                      }
                    >
                      {showContactDetails ? (
                        <PanelRightClose className="w-3.5 h-3.5 text-slate-600" />
                      ) : (
                        <PanelRightOpen className="w-3.5 h-3.5 text-slate-600" />
                      )}
                      <span>Dados</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={!headerActionsScrollState.canRight}
                    onClick={() => scrollHeaderActionsBy(180)}
                    className="lg:hidden w-7 h-7 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 disabled:opacity-30 transition-colors"
                    title="Ver mais opções"
                    aria-label="Ver mais opções"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

            {/* AI Conversation Summary Panel */}
            {aiSummaryPanelOpen && (
              <div className="bg-gradient-to-br from-indigo-50/90 via-white to-purple-50/70 border-b border-indigo-200 px-4 py-3.5 space-y-3 shrink-0 max-h-[48vh] overflow-y-auto">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-950">
                      <Sparkles className="w-4 h-4 text-indigo-600" />
                      Resumo com IA
                    </span>
                    {activeConversation.aiSummary && !aiSummaryLoading && (
                      <>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide border ${
                            activeConversation.aiSummary.sentiment === 'positivo'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : activeConversation.aiSummary.sentiment === 'urgente'
                              ? 'bg-red-50 text-red-800 border-red-200'
                              : activeConversation.aiSummary.sentiment === 'negativo'
                              ? 'bg-amber-50 text-amber-900 border-amber-200'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {activeConversation.aiSummary.sentiment === 'positivo'
                            ? 'Sentimento positivo'
                            : activeConversation.aiSummary.sentiment === 'urgente'
                            ? 'Urgente'
                            : activeConversation.aiSummary.sentiment === 'negativo'
                            ? 'Atenção / Negativo'
                            : 'Neutro'}
                        </span>
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold bg-indigo-100/80 text-indigo-900 border border-indigo-200">
                          {activeConversation.aiSummary.intent}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          Atualizado em {activeConversation.aiSummary.generatedAt}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {activeConversation.aiSummary && !aiSummaryLoading && (
                      <button
                        type="button"
                        onClick={() => void handleCopyAiSummary()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold"
                        title="Copiar resumo completo"
                      >
                        <Copy className="w-3 h-3" />
                        Copiar
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={aiSummaryLoading}
                      onClick={() => void handleGenerateAiSummary()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-indigo-200 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-[11px] font-semibold"
                    >
                      {aiSummaryLoading ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3 h-3" />
                      )}
                      {activeConversation.aiSummary ? 'Atualizar resumo' : 'Gerar resumo'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAiSummaryPanelOpen(false)}
                      className="p-1 text-slate-400 hover:text-slate-700"
                      aria-label="Fechar resumo com IA"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {untranscribedAudioMessages.length > 0 && !aiSummaryLoading && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-purple-200 bg-purple-50/70 px-3 py-2 text-[11px] text-purple-950">
                    <span className="flex items-center gap-1.5">
                      <Mic className="w-3.5 h-3.5 text-[#6D28D9] shrink-0" />
                      Há <strong>{untranscribedAudioMessages.length}</strong> áudio
                      {untranscribedAudioMessages.length > 1 ? 's' : ''} ainda não transcrito
                      {untranscribedAudioMessages.length > 1 ? 's' : ''} nesta conversa.
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleGenerateAiSummary({ transcribePendingAudios: true })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-[11px] font-semibold"
                    >
                      <Sparkles className="w-3 h-3" />
                      Transcrever áudios e resumir
                    </button>
                  </div>
                )}

                {aiSummaryLoading ? (
                  <div className="flex items-center gap-2.5 py-4 text-xs text-indigo-900">
                    <Loader2 className="w-4 h-4 text-indigo-600 animate-spin shrink-0" />
                    <span>
                      {transcribingAllAudios
                        ? 'Transcrevendo os áudios pendentes da conversa antes de gerar o resumo...'
                        : 'Analisando o histórico da conversa e gerando resumo com IA...'}
                    </span>
                  </div>
                ) : aiSummaryError ? (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800">
                    {aiSummaryError}
                  </div>
                ) : activeConversation.aiSummary ? (
                  <div className="space-y-3">
                    {orderedActiveMessages.length >
                      activeConversation.aiSummary.messageCount && (
                      <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                        Chegaram{' '}
                        <strong>
                          {orderedActiveMessages.length -
                            activeConversation.aiSummary.messageCount}
                        </strong>{' '}
                        nova(s) mensagem(ns) após este resumo. Clique em{' '}
                        <strong>Atualizar resumo</strong> para incluir as mais recentes.
                      </div>
                    )}

                    <p className="text-xs text-slate-800 leading-relaxed bg-white/90 border border-indigo-100 rounded-xl p-3 shadow-2xs">
                      {activeConversation.aiSummary.summary}
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {activeConversation.aiSummary.keyPoints.length > 0 && (
                        <div className="bg-white/90 border border-slate-200/80 rounded-xl p-3 space-y-1.5">
                          <div className="text-[11px] font-bold text-slate-900">
                            Pontos principais
                          </div>
                          <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                            {activeConversation.aiSummary.keyPoints.map((pt, i) => (
                              <li key={i} className="leading-snug">
                                {pt}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {activeConversation.aiSummary.pendingActions.length > 0 && (
                        <div className="bg-white/90 border border-slate-200/80 rounded-xl p-3 space-y-1.5">
                          <div className="text-[11px] font-bold text-slate-900">
                            Próximos passos sugeridos
                          </div>
                          <ul className="space-y-1 text-xs text-slate-700">
                            {activeConversation.aiSummary.pendingActions.map((act, i) => (
                              <li key={i} className="flex items-start gap-1.5 leading-snug">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                                <span>{act}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>

                    {activeConversation.aiSummary.suggestedReply && (
                      <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="min-w-0">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 mb-0.5">
                            Sugestão de resposta
                          </div>
                          <p className="text-xs text-slate-800 leading-relaxed">
                            {activeConversation.aiSummary.suggestedReply}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setMessageInput(
                              activeConversation.aiSummary?.suggestedReply || ''
                            );
                            showToast(
                              'Sugestão inserida no campo de mensagem. Revise e envie.',
                              'info'
                            );
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shrink-0 self-start sm:self-center"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Usar resposta
                        </button>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            )}

            {/* Quick Etiquetas Banner */}
            {headerTagsOpen && (
              <div className="bg-purple-50/70 border-b border-purple-200 px-4 py-3 space-y-2.5 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-purple-950 flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5 text-purple-600" />
                    Etiquetas da conversa ({activeContact.name})
                  </span>
                  <button
                    type="button"
                    onClick={() => setHeaderTagsOpen(false)}
                    className="text-purple-700 hover:text-purple-950"
                    aria-label="Fechar painel de etiquetas"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {activeCompany.tags.length === 0 ? (
                    <span className="text-xs text-purple-700/70">
                      {canManageTagsAndAi
                        ? 'Nenhuma etiqueta cadastrada ainda. Crie uma abaixo:'
                        : 'Nenhuma etiqueta cadastrada ainda.'}
                    </span>
                  ) : (
                    activeCompany.tags.map((t) => {
                      const active = activeContact.tags.includes(t.name);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => handleToggleTag(t.name)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold transition-all border ${
                            active
                              ? 'bg-purple-700 text-white border-purple-700 shadow-2xs'
                              : 'bg-white text-slate-700 border-purple-200 hover:border-purple-400'
                          }`}
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: active ? '#FFFFFF' : t.color }}
                          />
                          <span>{t.name}</span>
                          {active && <Check className="w-3 h-3" />}
                        </button>
                      );
                    })
                  )}
                </div>

                {canManageTagsAndAi && (
                  <form
                    onSubmit={handleCreateQuickTag}
                    className="flex flex-wrap items-center gap-2 pt-1 border-t border-purple-200/70"
                  >
                    <input
                      type="text"
                      value={newQuickTagName}
                      onChange={(e) => setNewQuickTagName(e.target.value)}
                      placeholder="Nova etiqueta (ex.: VIP, Urgente, Orçamento)..."
                      className="flex-1 min-w-[180px] rounded-lg border border-purple-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-purple-500"
                    />
                    <div className="flex items-center gap-1">
                      {['#6D28D9', '#0284C7', '#059669', '#D97706', '#DC2626', '#EC4899'].map(
                        (c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setNewQuickTagColor(c)}
                            className={`w-5 h-5 rounded-full transition-transform ${
                              newQuickTagColor === c
                                ? 'ring-2 ring-offset-1 ring-purple-700 scale-110'
                                : 'opacity-75 hover:opacity-100'
                            }`}
                            style={{ backgroundColor: c }}
                            aria-label={`Cor ${c}`}
                          />
                        )
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={!newQuickTagName.trim()}
                      className="px-3 py-1.5 rounded-lg bg-purple-700 hover:bg-purple-800 disabled:opacity-50 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Criar e aplicar
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* Yellow Transfer Banner */}
            {transferOpen && (
              <form
                onSubmit={handleConfirmTransfer}
                className="bg-amber-50 border-b border-amber-200 px-4 py-3 space-y-2.5 shrink-0"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-amber-950">
                    Transferir conversa para outro setor ou atendente
                  </span>
                  <button
                    type="button"
                    onClick={() => setTransferOpen(false)}
                    className="text-amber-800 hover:text-amber-950"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={transferSectorId}
                    onChange={(e) => {
                      setTransferSectorId(e.target.value);
                      setTransferAssigneeId('');
                    }}
                    className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none"
                  >
                    {activeCompany.sectors.map((s) => (
                      <option key={s.id} value={s.id}>
                        Setor: {s.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={transferAssigneeId}
                    onChange={(e) => {
                      const chosenId = e.target.value;
                      setTransferAssigneeId(chosenId);
                      if (chosenId) {
                        const chosenUser = activeCompany.users.find((u) => u.id === chosenId);
                        if (
                          chosenUser &&
                          chosenUser.role !== 'master' &&
                          chosenUser.sectorIds.length > 0 &&
                          !chosenUser.sectorIds.includes(transferSectorId)
                        ) {
                          setTransferSectorId(chosenUser.sectorIds[0]);
                        }
                      }
                    }}
                    className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none"
                  >
                    <option value="">Qualquer do setor (fila)</option>
                    {[...activeCompany.users]
                      .sort((a, b) =>
                        a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' })
                      )
                      .map((u) => {
                      const secNames = activeCompany.sectors
                        .filter((s) => u.sectorIds.includes(s.id))
                        .map((s) => s.name)
                        .join(', ');
                      return (
                        <option key={u.id} value={u.id}>
                          {u.name} {secNames ? `(${secNames})` : ''}
                        </option>
                      );
                    })}
                  </select>
                  <input
                    type="text"
                    value={transferNote}
                    onChange={(e) => setTransferNote(e.target.value)}
                    placeholder="Observação interna..."
                    className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setTransferOpen(false)}
                    className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-medium text-amber-950 hover:bg-amber-100/50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                  >
                    Confirmar transferência
                  </button>
                </div>
              </form>
            )}

            {/* Messages Feed (Chronological: oldest at top, newest/latest at bottom) */}
            <div
              ref={messagesContainerRef}
              className="flex-1 overflow-y-auto bg-[#FAF8F5] px-5 py-4 space-y-3"
            >
              {orderedActiveMessages.map((msg, idx) => {
                const fullMsgTimestamp = ensureMessageTimestampWithDate(
                  msg.timestamp,
                  msg.id,
                  activeContact.createdAt
                );
                const currentDateOnly =
                  fullMsgTimestamp.match(/\d{2}\/\d{2}\/\d{4}/)?.[0] || '';
                const prevMsg = idx > 0 ? orderedActiveMessages[idx - 1] : null;
                const prevDateOnly = prevMsg
                  ? ensureMessageTimestampWithDate(
                      prevMsg.timestamp,
                      prevMsg.id,
                      activeContact.createdAt
                    ).match(/\d{2}\/\d{2}\/\d{4}/)?.[0] || ''
                  : '';
                const showDateDivider =
                  Boolean(currentDateOnly) && currentDateOnly !== prevDateOnly;

                const dateDividerNode = showDateDivider ? (
                  <div className="flex justify-center my-2">
                    <span className="bg-slate-200/80 text-slate-700 text-[10px] font-bold px-3 py-1 rounded-full shadow-2xs tabular-nums">
                      {currentDateOnly}
                    </span>
                  </div>
                ) : null;

                if (msg.isInternalNote) {
                  const isMyNote = msg.senderName === activeUser.name;
                  const canRemoveNote =
                    isMyNote ||
                    activeUser.role === 'master' ||
                    activeUser.role === 'administrativo';
                  return (
                    <React.Fragment key={msg.id}>
                      {dateDividerNode}
                      <div
                        data-msg-id={msg.id}
                        className={`flex ${isMyNote ? 'justify-end' : 'justify-start'}`}
                      >
                        <div className="internal-note-bubble group/note relative max-w-[88%] sm:max-w-[74%] rounded-2xl border px-4 py-3 shadow-2xs">
                          <div className="flex items-center justify-between gap-3 mb-1">
                            <div className="internal-note-bubble-header flex items-center gap-1.5 text-[11px] font-bold text-amber-900 min-w-0">
                              <Lock className="w-3 h-3 text-amber-500 shrink-0" />
                              <span className="truncate">
                                {msg.senderName || 'Equipe'}
                              </span>
                              <span aria-hidden="true" className="opacity-50">·</span>
                              <span className="internal-note-bubble-sub font-semibold text-amber-700 whitespace-nowrap">
                                Nota interna
                              </span>
                            </div>
                            {canRemoveNote && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (!activeConversation) return;
                                  const convId = activeConversation.id;
                                  updateActiveCompany(
                                    (comp) => ({
                                      ...comp,
                                      conversations: comp.conversations.map((c) =>
                                        c.id === convId
                                          ? {
                                              ...c,
                                              messages: c.messages.map((m) =>
                                                m.id === msg.id
                                                  ? {
                                                      ...m,
                                                      deleted: true,
                                                      deletedAt: Date.now(),
                                                      text: 'Nota interna removida',
                                                    }
                                                  : m
                                              ),
                                            }
                                          : c
                                      ),
                                    }),
                                    { immediate: true }
                                  );
                                }}
                                className="opacity-0 group-hover/note:opacity-100 p-1 rounded-md text-amber-700/70 hover:text-rose-500 hover:bg-amber-500/15 transition-all cursor-pointer"
                                title="Remover nota interna"
                                aria-label="Remover nota interna"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          {msg.deleted ? (
                            <p className="internal-note-bubble-footer text-xs italic text-amber-800/70">
                              Nota interna removida
                            </p>
                          ) : (
                            <p className="internal-note-bubble-text text-[13px] leading-relaxed whitespace-pre-wrap break-words text-amber-950">
                              {msg.text.split(/(@[\p{L}\p{N}_.-]+(?:\s+[\p{L}\p{N}_.-]+)?)/gu).map((part, pIdx) =>
                                part.startsWith('@') ? (
                                  <span
                                    key={pIdx}
                                    className="internal-note-bubble-header font-bold text-amber-900 underline decoration-amber-400/80 underline-offset-2"
                                  >
                                    {part}
                                  </span>
                                ) : (
                                  <React.Fragment key={pIdx}>{part}</React.Fragment>
                                )
                              )}
                            </p>
                          )}
                          <div className="internal-note-bubble-footer mt-1.5 flex items-center justify-between gap-3 text-[10px] text-amber-800/80">
                            <span>Visível apenas para a equipe</span>
                            <span className="internal-note-bubble-time tabular-nums font-semibold text-amber-900">
                              {fullMsgTimestamp}
                            </span>
                          </div>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                }

                if (msg.sender === 'system') {
                  return (
                    <React.Fragment key={msg.id}>
                      {dateDividerNode}
                      <div className="flex justify-center my-2">
                        <div className="bg-amber-50/95 border border-amber-200/80 text-amber-900 text-[11px] px-3 py-1.5 rounded-lg max-w-lg text-center shadow-2xs">
                          {msg.text} · <span className="tabular-nums text-red-600 font-semibold">{fullMsgTimestamp}</span>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                }

                const isAgent = msg.sender === 'agent';
                const isPlaying = playingMediaId === msg.id;

                const isDeletedMsg = Boolean(msg.deleted);
                const isImage =
                  !isDeletedMsg &&
                  (msg.type === 'image' ||
                    msg.text?.startsWith('[Imagem recebida]') ||
                    msg.text?.startsWith('[Imagem enviada]') ||
                    msg.text?.startsWith('[Imagem]') ||
                    msg.text?.startsWith('[Figurinha'));
                const isVideo =
                  !isDeletedMsg &&
                  (msg.type === 'video' ||
                    msg.text?.startsWith('[Vídeo recebido]') ||
                    msg.text?.startsWith('[Vídeo enviado]') ||
                    msg.text?.startsWith('[Vídeo]'));
                const isAudio =
                  !isDeletedMsg &&
                  (msg.type === 'audio' ||
                    msg.text?.startsWith('[Áudio recebido]') ||
                    msg.text?.startsWith('[Áudio enviado]') ||
                    msg.text?.startsWith('[Áudio]'));
                const isPdf =
                  !isDeletedMsg &&
                  (msg.type === 'pdf' || msg.text?.startsWith('[Arquivo]'));

                const isGenericPlaceholder =
                  msg.text === '[Vídeo recebido]' ||
                  msg.text === '[Vídeo enviado]' ||
                  msg.text === '[Imagem recebida]' ||
                  msg.text === '[Imagem enviada]' ||
                  msg.text === '[Figurinha recebida]' ||
                  msg.text === '[Áudio recebido]' ||
                  msg.text === '[Áudio enviado]' ||
                  msg.text === '[Arquivo recebido]';
                const captionText = isGenericPlaceholder ? null : msg.text;
                const mediaQs = buildMediaQueryParams(msg);
                const rawMediaEndpointUrl = `/api/whatsapp/media-raw/${encodeURIComponent(
                  activeCompany.id || 'laema'
                )}/${encodeURIComponent(msg.id)}?${mediaQs}`;
                const effectiveMediaUrl =
                  msg.mediaUrl && !msg.mediaUrl.includes('whatsapp_kitchen')
                    ? msg.mediaUrl.startsWith('/api/whatsapp/media-raw/') && !msg.mediaUrl.includes('?')
                      ? `${msg.mediaUrl}?${mediaQs}`
                      : msg.mediaUrl
                    : rawMediaEndpointUrl;
                const isMediaFailed = Boolean(failedMediaIds[msg.id]);

                const waMsgIdAttr = resolveWaMessageId(msg) || '';
                const isMenuOpen = openMessageMenuId === msg.id;
                const isHighlighted = highlightedMessageId === msg.id;

                return (
                  <React.Fragment key={msg.id}>
                    {dateDividerNode}
                    <div
                      data-msg-id={msg.id}
                      data-wa-id={waMsgIdAttr}
                      className={`flex ${isAgent ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`group/msg relative max-w-[85%] sm:max-w-[72%] rounded-2xl p-4 shadow-xs transition-all ${
                          isAgent
                            ? 'bg-[#DCFCE7] text-slate-900'
                            : 'bg-white border border-slate-100/90 text-slate-900'
                        } ${
                          isHighlighted
                            ? 'ring-2 ring-[#6D28D9] ring-offset-2'
                            : ''
                        }`}
                      >
                        {/* WhatsApp-style Hover Actions (Responder + Dropdown menu) */}
                        {!isDeletedMsg && (
                          <div
                            className={`absolute top-2 right-2 z-10 flex items-center gap-1 transition-opacity ${
                              isMenuOpen
                                ? 'opacity-100'
                                : 'opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100'
                            }`}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => handleStartReplyToMessage(msg)}
                              className={`p-1 rounded-full border shadow-2xs transition-colors cursor-pointer ${
                                isAgent
                                  ? 'bg-[#DCFCE7]/95 border-emerald-300/80 text-emerald-800 hover:bg-white'
                                  : 'bg-white/95 border-slate-200 text-slate-600 hover:text-[#6D28D9] hover:border-purple-200'
                              }`}
                              title="Responder esta mensagem"
                              aria-label="Responder esta mensagem"
                            >
                              <Reply className="w-3.5 h-3.5" />
                            </button>
                            <div className="relative">
                              <button
                                type="button"
                                onClick={() =>
                                  setOpenMessageMenuId((prev) =>
                                    prev === msg.id ? null : msg.id
                                  )
                                }
                                className={`p-1 rounded-full border shadow-2xs transition-colors cursor-pointer ${
                                  isAgent
                                    ? 'bg-[#DCFCE7]/95 border-emerald-300/80 text-emerald-800 hover:bg-white'
                                    : 'bg-white/95 border-slate-200 text-slate-600 hover:text-slate-900'
                                }`}
                                title="Opções da mensagem"
                                aria-label="Opções da mensagem"
                              >
                                <ChevronDown className="w-3.5 h-3.5" />
                              </button>

                              {isMenuOpen && (
                                <div
                                  className={`absolute top-full mt-1 w-44 rounded-xl bg-white border border-slate-200 shadow-xl py-1 z-30 ${
                                    isAgent ? 'right-0' : 'left-0'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => handleStartReplyToMessage(msg)}
                                    className="w-full px-3 py-2 text-left text-xs font-medium text-slate-800 hover:bg-purple-50 hover:text-[#6D28D9] flex items-center gap-2.5 transition-colors cursor-pointer"
                                  >
                                    <Reply className="w-3.5 h-3.5 shrink-0" />
                                    Responder
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleStartForwardMessage(msg)}
                                    className="w-full px-3 py-2 text-left text-xs font-medium text-slate-800 hover:bg-emerald-50 hover:text-emerald-700 flex items-center gap-2.5 transition-colors cursor-pointer"
                                  >
                                    <Forward className="w-3.5 h-3.5 shrink-0" />
                                    Encaminhar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenMessageMenuId(null);
                                      void handleCopyMessageValue(
                                        msg.id,
                                        msg.pixKey || msg.text || msg.fileName || '',
                                        'Mensagem copiada!'
                                      );
                                    }}
                                    className="w-full px-3 py-2 text-left text-xs font-medium text-slate-800 hover:bg-slate-50 flex items-center gap-2.5 transition-colors cursor-pointer"
                                  >
                                    <Copy className="w-3.5 h-3.5 shrink-0" />
                                    Copiar
                                  </button>
                                  {isAgent && msg.sender === 'agent' && (
                                    <>
                                      {msg.type === 'text' && (
                                        <button
                                          type="button"
                                          onClick={() => handleStartEditMessage(msg)}
                                          className="w-full px-3 py-2 text-left text-xs font-medium text-slate-800 hover:bg-amber-50 flex items-center gap-2.5 transition-colors cursor-pointer"
                                        >
                                          <Pencil className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                                          Editar
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => void handleDeleteMessage(msg.id)}
                                        className="w-full px-3 py-2 text-left text-xs font-medium text-rose-600 hover:bg-rose-50 flex items-center gap-2.5 transition-colors cursor-pointer"
                                      >
                                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                                        Apagar
                                      </button>
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {msg.forwarded && !isDeletedMsg && (
                          <div className="flex items-center gap-1 text-[11px] italic text-slate-500 mb-1 pr-10">
                            <Forward className="w-3 h-3 shrink-0" />
                            <span>Encaminhada</span>
                          </div>
                        )}

                        {/* Quoted / Replied Message Preview Card */}
                        {msg.replyTo && !isDeletedMsg && (
                          <button
                            type="button"
                            onClick={() => scrollToQuotedMessage(msg.replyTo!)}
                            className={`w-full text-left mb-2 px-2.5 py-1.5 rounded-lg border-l-[3px] transition-colors cursor-pointer ${
                              isAgent
                                ? 'bg-emerald-950/[0.06] hover:bg-emerald-950/[0.1] border-emerald-600'
                                : 'bg-slate-100/90 hover:bg-slate-200/70 border-[#6D28D9]'
                            }`}
                            title="Clique para ir até a mensagem original"
                          >
                            <div
                              className={`text-[11px] font-bold truncate ${
                                msg.replyTo.sender === 'agent'
                                  ? 'text-[#6D28D9]'
                                  : 'text-emerald-700'
                              }`}
                            >
                              {msg.replyTo.senderName}
                            </div>
                            <p className="text-[11px] text-slate-600 line-clamp-2 break-words mt-0.5">
                              {msg.replyTo.text}
                            </p>
                          </button>
                        )}

                        {isAgent && msg.senderName && !msg.omitSenderName && !isDeletedMsg && (
                          <div className="text-[11px] font-bold text-emerald-800 mb-1 pr-12 flex items-center gap-1">
                            <span>{msg.senderName}</span>
                          </div>
                        )}
                        {/* IMAGE MESSAGE */}
                        {isImage && (
                          <div className="mb-2 space-y-1.5">
                            {!isMediaFailed ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setLightboxImage(effectiveMediaUrl)}
                                  className="rounded-xl overflow-hidden hover:opacity-95 transition-opacity max-w-full cursor-pointer text-left block group border border-slate-200/80"
                                  title="Clique para ampliar"
                                >
                                  <div className="relative">
                                    <img
                                      src={effectiveMediaUrl}
                                      alt={msg.fileName || 'Imagem'}
                                      onLoad={() => {
                                        const container = messagesContainerRef.current;
                                        if (
                                          container &&
                                          Date.now() - convOpenedAtRef.current < 1500
                                        ) {
                                          container.scrollTop = container.scrollHeight;
                                        }
                                      }}
                                      onError={() => markMediaFailed(msg.id)}
                                      className="max-h-72 rounded-xl object-contain bg-slate-950/5 w-full shadow-2xs"
                                    />
                                    <div className="absolute inset-0 bg-black/25 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-xs font-semibold rounded-xl gap-1">
                                      <ZoomIn className="w-4 h-4" /> Ampliar imagem
                                    </div>
                                  </div>
                                </button>
                                <div className="flex items-center gap-3 text-[11px]">
                                  <a
                                    href={
                                      msg.mediaUrl && !msg.mediaUrl.startsWith('data:')
                                        ? msg.mediaUrl
                                        : rawMediaEndpointUrl
                                    }
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => {
                                      if (msg.mediaUrl && msg.mediaUrl.startsWith('data:')) {
                                        const bUrl = createBlobUrlFromDataUrl(
                                          msg.mediaUrl,
                                          'image/jpeg'
                                        );
                                        if (bUrl) e.currentTarget.href = bUrl;
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-semibold"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    Abrir imagem em outra aba
                                  </a>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void downloadMediaUrlAsBlob(
                                        effectiveMediaUrl,
                                        msg.fileName || 'imagem.jpg',
                                        msg
                                      )
                                    }
                                    className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 font-medium"
                                  >
                                    <Download className="w-3 h-3" />
                                    Baixar
                                  </button>
                                </div>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void recoverMediaForMessage(msg, 'image')}
                                className="bg-slate-100 hover:bg-slate-200/80 border border-slate-200 rounded-xl p-3.5 flex items-center gap-3 text-slate-700 w-64 max-w-full text-left cursor-pointer transition-colors"
                                title="Clique para recarregar a imagem"
                              >
                                <ImageIcon className="w-6 h-6 text-emerald-600 shrink-0" />
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-semibold truncate">
                                    {msg.fileName || 'Imagem do WhatsApp'}
                                  </div>
                                  <div className="text-[10px] text-emerald-700 font-medium">
                                    {recoveringMediaId === msg.id
                                      ? 'Buscando no servidor / WhatsApp...'
                                      : 'Clique para baixar / recarregar'}
                                  </div>
                                </div>
                                <Download className="w-4 h-4 text-slate-500 shrink-0" />
                              </button>
                            )}
                          </div>
                        )}

                        {/* VIDEO MESSAGE */}
                        {isVideo && (
                          <div className="mb-2 space-y-1.5">
                            {!isMediaFailed ? (
                              <>
                                <div className="rounded-xl overflow-hidden bg-slate-950 border border-slate-800 w-72 max-w-full shadow-xs">
                                  <video
                                    src={effectiveMediaUrl}
                                    controls
                                    preload="none"
                                    playsInline
                                    onError={() => markMediaFailed(msg.id)}
                                    className="max-h-72 w-full bg-slate-950"
                                  />
                                </div>
                                <div className="flex items-center gap-3 text-[11px]">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setLightboxVideo({
                                        url: effectiveMediaUrl,
                                        title: msg.fileName || 'Vídeo',
                                      })
                                    }
                                    className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-semibold"
                                  >
                                    <ZoomIn className="w-3 h-3" />
                                    Ampliar vídeo
                                  </button>
                                  <a
                                    href={
                                      msg.mediaUrl && !msg.mediaUrl.startsWith('data:')
                                        ? msg.mediaUrl
                                        : rawMediaEndpointUrl
                                    }
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => {
                                      if (msg.mediaUrl && msg.mediaUrl.startsWith('data:')) {
                                        const bUrl = createBlobUrlFromDataUrl(
                                          msg.mediaUrl,
                                          'video/mp4'
                                        );
                                        if (bUrl) e.currentTarget.href = bUrl;
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 font-medium"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    Abrir em nova aba
                                  </a>
                                </div>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void recoverMediaForMessage(msg, 'video')}
                                className="bg-slate-100 hover:bg-slate-200/80 border border-slate-200 rounded-xl p-3.5 flex items-center gap-3 text-slate-700 w-64 max-w-full text-left cursor-pointer transition-colors"
                              >
                                <Film className="w-6 h-6 text-emerald-600 shrink-0" />
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-semibold truncate">
                                    {msg.fileName || 'Vídeo do WhatsApp'}
                                  </div>
                                  <div className="text-[10px] text-emerald-700 font-medium">
                                    {recoveringMediaId === msg.id
                                      ? 'Buscando no servidor / WhatsApp...'
                                      : 'Clique para baixar / recarregar'}
                                  </div>
                                </div>
                                <Download className="w-4 h-4 text-slate-500 shrink-0" />
                              </button>
                            )}
                          </div>
                        )}

                        {/* AUDIO MESSAGE */}
                        {isAudio && (
                          <div className="py-1 space-y-2 min-w-[240px]">
                            {!isMediaFailed ? (
                              <>
                                <audio
                                  src={effectiveMediaUrl}
                                  controls
                                  preload="none"
                                  onError={() => markMediaFailed(msg.id)}
                                  className="h-9 w-64 max-w-full"
                                />
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
                                  <span>{msg.duration || '0:15'} · Mensagem de áudio</span>
                                  <div className="flex items-center gap-2.5">
                                    <button
                                      type="button"
                                      disabled={Boolean(transcribingMessageIds[msg.id])}
                                      onClick={() => void handleTranscribeAudio(msg)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 font-semibold transition-colors disabled:opacity-60"
                                      title="Transcrever áudio em texto com IA"
                                    >
                                      {transcribingMessageIds[msg.id] ? (
                                        <>
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                          Transcrevendo...
                                        </>
                                      ) : (
                                        <>
                                          <Sparkles className="w-3 h-3" />
                                          {msg.audioTranscription
                                            ? 'Retranscrever'
                                            : 'Transcrever áudio'}
                                        </>
                                      )}
                                    </button>
                                    <a
                                      href={
                                        msg.mediaUrl && !msg.mediaUrl.startsWith('data:')
                                          ? msg.mediaUrl
                                          : rawMediaEndpointUrl
                                      }
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => {
                                        if (msg.mediaUrl && msg.mediaUrl.startsWith('data:')) {
                                          const bUrl = createBlobUrlFromDataUrl(
                                            msg.mediaUrl,
                                            'audio/ogg'
                                          );
                                          if (bUrl) e.currentTarget.href = bUrl;
                                        }
                                      }}
                                      className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-semibold"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                      Abrir áudio
                                    </a>
                                  </div>
                                </div>
                              </>
                            ) : (
                              <div className="flex items-center justify-between gap-2.5">
                                <div className="flex items-center gap-2.5">
                                  <button
                                    type="button"
                                    onClick={() => void recoverMediaForMessage(msg, 'audio')}
                                    className="w-9 h-9 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 hover:bg-emerald-700 shadow-2xs"
                                  >
                                    <Play className="w-4 h-4 ml-0.5 fill-white" />
                                  </button>
                                  <div className="text-xs text-slate-700">
                                    <div className="font-semibold">Mensagem de áudio</div>
                                    <div className="text-[10px] text-emerald-700">
                                      {recoveringMediaId === msg.id
                                        ? 'Buscando no servidor / WhatsApp...'
                                        : 'Clique para baixar / recarregar'}
                                    </div>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  disabled={Boolean(transcribingMessageIds[msg.id])}
                                  onClick={() => void handleTranscribeAudio(msg)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-[10px] font-semibold shrink-0 disabled:opacity-60"
                                >
                                  {transcribingMessageIds[msg.id] ? (
                                    <>
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                      Transcrevendo...
                                    </>
                                  ) : (
                                    <>
                                      <Sparkles className="w-3 h-3" />
                                      Transcrever
                                    </>
                                  )}
                                </button>
                              </div>
                            )}

                            {/* Saved Audio Transcription Box */}
                            {msg.audioTranscription && (
                              <div className="rounded-xl border border-indigo-200/80 bg-white/85 p-2.5 space-y-1 shadow-2xs">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-indigo-700">
                                    <Sparkles className="w-3 h-3" />
                                    Transcrição do áudio
                                    {msg.audioTranscribedAt ? ` · ${msg.audioTranscribedAt}` : ''}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleCopyTranscription(msg.audioTranscription || '')
                                    }
                                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 hover:text-indigo-700"
                                    title="Copiar transcrição"
                                  >
                                    <Copy className="w-3 h-3" />
                                    Copiar
                                  </button>
                                </div>
                                <p className="text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">
                                  {msg.audioTranscription}
                                </p>
                              </div>
                            )}
                          </div>
                        )}

                        {/* PDF DOCUMENT (Verified fetch + opens cleanly in a new tab/page or downloads without 404 errors) */}
                        {isPdf && (
                          <div className="mb-2 flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              disabled={recoveringMediaId === msg.id}
                              onClick={() =>
                                void openMediaInNewTab(
                                  effectiveMediaUrl,
                                  'application/pdf',
                                  msg
                                )
                              }
                              className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white hover:bg-emerald-50/60 border border-emerald-300 shadow-2xs cursor-pointer text-left transition-colors max-w-full disabled:opacity-60"
                              title="Clique para abrir o PDF / documento em outra página"
                            >
                              <span className="px-1.5 py-0.5 rounded bg-red-600 text-white font-bold text-[10px] uppercase tracking-wider shrink-0">
                                PDF / Arq
                              </span>
                              <span className="text-xs font-semibold text-slate-900 truncate max-w-[180px] sm:max-w-[220px]">
                                {msg.fileName ||
                                  msg.text?.replace('[Arquivo] ', '') ||
                                  'documento.pdf'}
                              </span>
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 shrink-0 ml-1">
                                <ExternalLink className="w-3.5 h-3.5" />
                                {recoveringMediaId === msg.id ? 'Carregando...' : 'Abrir'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={recoveringMediaId === msg.id}
                              onClick={() => {
                                const fileName =
                                  msg.fileName ||
                                  msg.text?.replace('[Arquivo] ', '') ||
                                  'documento.pdf';
                                void downloadMediaUrlAsBlob(effectiveMediaUrl, fileName, msg);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-white/90 hover:bg-white border border-slate-200 text-slate-700 text-[11px] font-semibold shadow-2xs transition-colors disabled:opacity-60"
                              title="Baixar arquivo no computador"
                            >
                              <Download className="w-3.5 h-3.5 text-emerald-600" />
                              Baixar
                            </button>
                          </div>
                        )}

                        {/* Message text / Caption / Click-to-copy Pix Key */}
                        {(() => {
                          const fencedMatch = captionText
                            ? captionText.trim().match(/^`{3}\s*([^\n`]+)\s*`{3}$/)
                            : null;
                          const copyablePixKey =
                            msg.pixKey || (fencedMatch ? fencedMatch[1].trim() : null);

                          if (copyablePixKey) {
                            const isCopied = copiedMessageId === msg.id;
                            return (
                              <div className="mt-1 space-y-2">
                                <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wide text-emerald-800">
                                  <span>
                                    {msg.pixKey
                                      ? `Chave Pix${msg.pixKeyType ? ` · ${msg.pixKeyType}` : ''}`
                                      : 'Código copiável'}
                                  </span>
                                  {msg.pixDeliveryMode === 'pix_button' ||
                                  msg.pixDeliveryMode === 'pix_button_and_text' ? (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-600/15 text-emerald-900">
                                      Botão WhatsApp
                                    </span>
                                  ) : (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-900/5 text-slate-700">
                                      Sem título
                                    </span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCopyMessageValue(msg.id, copyablePixKey)
                                  }
                                  className="w-full text-left px-3 py-2 rounded-xl bg-white/90 hover:bg-white border border-emerald-300/80 flex items-center justify-between gap-2.5 transition-colors shadow-2xs cursor-pointer"
                                  title="Clique para copiar apenas a chave"
                                >
                                  <span className="font-mono text-[13px] font-bold text-slate-900 break-all">
                                    {copyablePixKey}
                                  </span>
                                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold shrink-0">
                                    {isCopied ? (
                                      <>
                                        <Check className="w-3 h-3" />
                                        Copiado
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3 h-3" />
                                        Copiar
                                      </>
                                    )}
                                  </span>
                                </button>
                              </div>
                            );
                          }

                          if (isDeletedMsg) {
                            return (
                              <p className="text-[13px] italic text-slate-500 flex items-center gap-1.5 py-0.5">
                                <Trash2 className="w-3.5 h-3.5 shrink-0 opacity-70" />
                                <span>Mensagem apagada</span>
                              </p>
                            );
                          }

                          return captionText ? (
                            <p className="text-[13px] leading-relaxed whitespace-pre-wrap mt-1">
                              {captionText}
                            </p>
                          ) : null;
                        })()}

                        <div className="text-[10px] text-red-600 text-right mt-1.5 tabular-nums font-semibold flex items-center justify-end gap-1.5">
                          {msg.edited && !isDeletedMsg && (
                            <span className="italic text-slate-500 font-medium">
                              Editada
                            </span>
                          )}
                          <span>{fullMsgTimestamp}</span>
                        </div>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            {/* Quick Replies Bar + Input Composer */}
            <div className="bg-white border-t border-slate-200 px-3 pt-2 pb-3 space-y-2 shrink-0 relative">
              {/* Slash Autocomplete Popover */}
              {slashSuggestions.length > 0 && (
                <div className="absolute bottom-full left-3 right-3 mb-1 bg-white border border-slate-200 rounded-[10px] shadow-lg overflow-hidden z-20">
                  <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-100 text-[11px] font-semibold text-slate-500">
                    Respostas rápidas disponíveis
                  </div>
                  {slashSuggestions.map((qr) => (
                    <button
                      key={qr.id}
                      type="button"
                      onClick={() => handleSelectQuickReply(qr)}
                      className="w-full text-left px-3 py-2 hover:bg-purple-50 transition-colors border-b border-slate-100 last:border-b-0"
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`text-xs font-bold ${
                            qr.isPix ? 'text-emerald-700' : 'text-[#6D28D9]'
                          }`}
                        >
                          {qr.shortcut}
                        </span>
                        <span className="text-xs font-medium text-slate-700">
                          {qr.title}
                        </span>
                        {qr.isPix && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                            PIX · 1 toque
                          </span>
                        )}
                        {!qr.isPix && qr.omitSenderName && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                            Sem título
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">
                        {qr.content}
                      </p>
                    </button>
                  ))}
                </div>
              )}

              {/* Clickable Quick Reply Chips (Disabled until conversation is claimed) */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <span className="text-[11px] text-slate-400 shrink-0">Rápidas:</span>
                {activeCompany.quickReplies.map((qr) => (
                  <button
                    key={qr.id}
                    type="button"
                    disabled={!isConversationClaimedByMe}
                    onClick={() => {
                      if (!isConversationClaimedByMe) return;
                      handleSelectQuickReply(qr);
                    }}
                    className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                      !isConversationClaimedByMe
                        ? 'bg-slate-100/70 text-slate-400 cursor-not-allowed opacity-60'
                        : qr.isPix
                        ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-semibold'
                        : 'bg-slate-100 hover:bg-purple-50 hover:text-[#6D28D9] text-slate-700'
                    }`}
                    title={
                      qr.isPix
                        ? `Enviar chave Pix (${qr.content}) sem título da empresa/atendente`
                        : `${qr.title} (enviado sem título da empresa/atendente)`
                    }
                  >
                    {qr.isPix && (
                      <span className="text-[9px] font-extrabold px-1 py-0.2 rounded bg-emerald-600 text-white">
                        PIX
                      </span>
                    )}
                    {qr.shortcut}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={!isConversationClaimedByMe}
                  onClick={() => {
                    if (!isConversationClaimedByMe) return;
                    setSendWithoutTitleToggle((v) => !v);
                  }}
                  className={`ml-auto px-2 py-1 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    !isConversationClaimedByMe
                      ? 'border-slate-200 text-slate-300 cursor-not-allowed'
                      : sendWithoutTitleToggle
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:text-slate-900'
                  }`}
                  title="Enviar próxima mensagem sem o nome/título do atendente acima do texto"
                >
                  {sendWithoutTitleToggle ? '✓ Sem título' : 'Sem título'}
                </button>
              </div>

              {/* Active Pix / Clean Send Indicator */}
              {isConversationClaimedByMe &&
                (selectedQuickReply?.isPix || sendWithoutTitleToggle) && (
                  <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold text-[10px] shrink-0">
                        {selectedQuickReply?.isPix ? 'PIX' : 'LIMPO'}
                      </span>
                      <span className="truncate font-medium">
                        {selectedQuickReply?.isPix
                          ? `Chave Pix pronta (${resolvePixKeyType(
                              messageInput || selectedQuickReply.content,
                              selectedQuickReply.pixKeyType
                            )}) · Sem título do atendente · ${
                              selectedQuickReply.pixDeliveryMode === 'clean_text'
                                ? 'Somente chave limpa'
                                : selectedQuickReply.pixDeliveryMode ===
                                  'pix_button_and_text'
                                ? 'Botão Copiar Pix + chave limpa'
                                : 'Botão nativo Copiar chave Pix'
                            }`
                          : 'Esta mensagem será enviada pura, sem o nome/título do atendente acima.'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedQuickReply(null);
                        setSendWithoutTitleToggle(false);
                      }}
                      className="text-emerald-700 hover:text-emerald-950 p-0.5 shrink-0"
                      title="Voltar ao envio normal com título"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

              {/* Assumir conversa banner whenever the chat is not yet claimed by the logged-in user */}
              {activeConversation && !isConversationClaimedByMe && (
                <div
                  className={`p-3 rounded-xl border flex items-center justify-between gap-3 text-xs ${
                    activeConversation.assigneeId && activeConversation.assigneeId !== activeUser.id
                      ? 'bg-amber-50 border-amber-200/80 text-amber-900'
                      : 'bg-purple-50 border-purple-200/80 text-purple-950'
                  }`}
                >
                  <div>
                    {activeConversation.assigneeId && activeConversation.assigneeId !== activeUser.id ? (
                      <>
                        <span className="font-semibold">Conversa em atendimento por:</span>{' '}
                        <span className="font-bold underline">
                          {activeCompany.users.find((u) => u.id === activeConversation.assigneeId)?.name || 'Outro atendente'}
                        </span>
                        <p className="text-[11px] text-amber-800/90 mt-0.5">
                          O chat com o cliente está desabilitado. Clique em &ldquo;Assumir conversa&rdquo; para responder ao cliente — nota interna para a equipe você já pode deixar abaixo.
                        </p>
                      </>
                    ) : (
                      <>
                        <span className="font-semibold">Ninguém assumiu este atendimento</span>
                        <p className="text-[11px] text-purple-800/90 mt-0.5">
                          Assuma para responder ao cliente. Nota interna para a equipe você já pode deixar abaixo.
                        </p>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleClaimConversation}
                    className={`px-3.5 py-2 rounded-lg text-white font-bold text-xs shadow-2xs whitespace-nowrap shrink-0 transition-colors ${
                      activeConversation.assigneeId && activeConversation.assigneeId !== activeUser.id
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-[#6D28D9] hover:bg-[#5B21B6]'
                    }`}
                  >
                    Assumir conversa
                  </button>
                </div>
              )}

              {/* Quoted Reply Preview Bar above composer */}
              {isConversationClaimedByMe && replyingToMessage && (
                <div
                  className={`flex items-start justify-between gap-2.5 px-3 py-2 rounded-xl border border-slate-200 border-l-4 bg-slate-50/95 ${
                    replyingToMessage.sender === 'agent'
                      ? 'border-l-[#6D28D9]'
                      : 'border-l-emerald-600'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold">
                      <Reply
                        className={`w-3.5 h-3.5 shrink-0 ${
                          replyingToMessage.sender === 'agent'
                            ? 'text-[#6D28D9]'
                            : 'text-emerald-700'
                        }`}
                      />
                      <span
                        className={`truncate ${
                          replyingToMessage.sender === 'agent'
                            ? 'text-[#6D28D9]'
                            : 'text-emerald-700'
                        }`}
                      >
                        Respondendo a {replyingToMessage.senderName}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 line-clamp-2 break-words mt-0.5">
                      {replyingToMessage.text}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReplyingToMessage(null)}
                    className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors shrink-0 cursor-pointer"
                    title="Cancelar resposta citada (Esc)"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Editing Message Banner */}
              {editingMessageId && (
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 border-l-4 border-l-amber-500">
                  <div className="min-w-0 flex-1 flex items-center gap-2">
                    <Pencil className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-amber-800">
                        Editando mensagem
                      </div>
                      <p className="text-[11px] text-amber-700/80 truncate">
                        Altere o texto abaixo e pressione Enter para atualizar no CRM e no WhatsApp.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    className="p-1 rounded-md text-amber-600 hover:text-amber-900 hover:bg-amber-100 transition-colors shrink-0 cursor-pointer"
                    title="Cancelar edição (Esc)"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Message Form (Always visible, disabled until user clicks Assumir conversa) */}
              <form onSubmit={handleSendMessage} className="flex items-center gap-2">
                <div className="relative">
                  <button
                    type="button"
                    disabled={!isConversationClaimedByMe}
                    onClick={() => {
                      if (!isConversationClaimedByMe) return;
                      setAttachMenuOpen((v) => !v);
                    }}
                    className={`p-2.5 rounded-lg border transition-colors ${
                      isConversationClaimedByMe
                        ? 'border-slate-200 text-slate-600 hover:bg-slate-50'
                        : 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed opacity-60'
                    }`}
                    aria-label="Anexar arquivo"
                    title={
                      isConversationClaimedByMe
                        ? 'Anexar imagem, vídeo, áudio ou PDF'
                        : 'Assuma a conversa para anexar arquivos'
                    }
                  >
                    <Paperclip className="w-4 h-4" />
                  </button>

                  {/* Hidden File Inputs */}
                  <input
                    id="file-input-image"
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleRealFileSelected('image', file);
                      e.target.value = '';
                    }}
                  />
                  <input
                    id="file-input-video"
                    type="file"
                    accept="video/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleRealFileSelected('video', file);
                      e.target.value = '';
                    }}
                  />
                  <input
                    id="file-input-audio"
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleRealFileSelected('audio', file);
                      e.target.value = '';
                    }}
                  />
                  <input
                    id="file-input-pdf"
                    type="file"
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.txt"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleRealFileSelected('pdf', file);
                      e.target.value = '';
                    }}
                  />

                  {attachMenuOpen && isConversationClaimedByMe && (
                    <div className="absolute bottom-full left-0 mb-2 w-48 bg-white border border-slate-200 rounded-[10px] shadow-lg py-1 z-30">
                      <button
                        type="button"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          document.getElementById('file-input-image')?.click();
                        }}
                        className="w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                      >
                        <ImageIcon className="w-4 h-4 text-sky-600" />
                        Escolher imagem...
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          document.getElementById('file-input-video')?.click();
                        }}
                        className="w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                      >
                        <Film className="w-4 h-4 text-purple-600" />
                        Escolher vídeo...
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          document.getElementById('file-input-audio')?.click();
                        }}
                        className="w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                      >
                        <Mic className="w-4 h-4 text-emerald-600" />
                        Escolher áudio...
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          document.getElementById('file-input-pdf')?.click();
                        }}
                        className="w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                      >
                        <FileText className="w-4 h-4 text-red-600" />
                        Escolher documento...
                      </button>
                    </div>
                  )}
                </div>

                <input
                  ref={messageInputRef}
                  type="text"
                  disabled={!isConversationClaimedByMe}
                  value={messageInput}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && editingMessageId) {
                      handleCancelEdit();
                      return;
                    }
                    if (e.key === 'Escape' && replyingToMessage) {
                      setReplyingToMessage(null);
                    }
                  }}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setMessageInput(nextVal);
                    if (
                      selectedQuickReply &&
                      nextVal.trim() !== selectedQuickReply.content.trim() &&
                      cleanPixKeyValue(nextVal) !==
                        cleanPixKeyValue(selectedQuickReply.content)
                    ) {
                      setSelectedQuickReply(null);
                    }
                  }}
                  onPaste={(e) => {
                    if (!isConversationClaimedByMe) return;
                    const items = e.clipboardData?.items;
                    if (!items) return;
                    for (let i = 0; i < items.length; i++) {
                      const item = items[i];
                      if (item.type.startsWith('image/')) {
                        const pastedFile = item.getAsFile();
                        if (pastedFile) {
                          e.preventDefault();
                          handleRealFileSelected('image', pastedFile);
                          return;
                        }
                      }
                    }
                  }}
                  placeholder={
                    editingMessageId
                      ? 'Edite o texto da mensagem e clique em Salvar...'
                      : isConversationClaimedByMe
                      ? 'Digite uma mensagem, cole uma imagem (Ctrl+V) ou / para respostas rápidas...'
                      : 'Clique em "Assumir conversa" para habilitar o chat...'
                  }
                  className={`flex-1 rounded-lg border px-3.5 py-2 text-sm focus:outline-none ${
                    editingMessageId
                      ? 'border-amber-400 text-slate-900 bg-amber-50/40 focus:ring-2 focus:ring-amber-400/30 focus:border-amber-500'
                      : isConversationClaimedByMe
                      ? 'border-slate-300 text-slate-900 bg-white focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]'
                      : 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                  }`}
                />

                <button
                  type="submit"
                  disabled={!isConversationClaimedByMe}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium transition-colors shrink-0 ${
                    !isConversationClaimedByMe
                      ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                      : editingMessageId
                      ? 'bg-amber-600 hover:bg-amber-700 text-white'
                      : 'bg-[#6D28D9] hover:bg-[#5B21B6] text-white'
                  }`}
                >
                  {editingMessageId ? (
                    <>
                      <Check className="w-4 h-4" />
                      <span className="hidden sm:inline">Salvar</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      <span className="hidden sm:inline">Enviar</span>
                    </>
                  )}
                </button>
              </form>

              {/* Internal Team Conversation / Note Shortcut (Always enabled, never sent to client) */}
              <div className="relative">
                {internalMentionQuery !== null && internalMentionCandidates.length > 0 && (
                  <div className="internal-note-mention-menu absolute bottom-full left-0 right-0 mb-1.5 bg-white border border-amber-300 rounded-xl shadow-lg overflow-hidden z-30">
                    <div className="internal-note-mention-menu-header px-3 py-1.5 bg-amber-50 border-b border-amber-100 text-[11px] font-semibold text-amber-900 flex items-center justify-between">
                      <span>Marcar colega na conversa interna</span>
                      <span className="text-[10px] font-normal opacity-80">
                        Enter ou clique para selecionar
                      </span>
                    </div>
                    <div className="max-h-44 overflow-y-auto divide-y divide-slate-100">
                      {internalMentionCandidates.map((cand, idx) => (
                        <button
                          key={cand.id}
                          type="button"
                          onMouseDown={(ev) => {
                            ev.preventDefault();
                            handleInsertInternalMention(cand);
                          }}
                          className={`internal-note-mention-item w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                            idx === internalMentionIdx
                              ? 'internal-note-mention-item-active bg-amber-50 text-amber-950'
                              : 'text-slate-700 hover:bg-amber-50/60'
                          }`}
                        >
                          <span className="font-semibold truncate">@{cand.name}</span>
                          <span className="text-[11px] opacity-70 shrink-0">
                            {cand.subtitle}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <form
                  onSubmit={handleSendInternalNote}
                  className="internal-note-composer rounded-2xl border px-3.5 pt-2.5 pb-2 transition-all"
                >
                  <textarea
                    ref={internalNoteTextareaRef}
                    rows={2}
                    value={internalNoteInput}
                    onChange={(e) =>
                      handleInternalNoteChange(e.target.value, e.target.selectionStart)
                    }
                    onKeyDown={(e) => {
                      if (
                        internalMentionQuery !== null &&
                        internalMentionCandidates.length > 0
                      ) {
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          setInternalMentionIdx(
                            (prev) => (prev + 1) % internalMentionCandidates.length
                          );
                          return;
                        }
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          setInternalMentionIdx(
                            (prev) =>
                              (prev - 1 + internalMentionCandidates.length) %
                              internalMentionCandidates.length
                          );
                          return;
                        }
                        if (e.key === 'Enter' || e.key === 'Tab') {
                          e.preventDefault();
                          const chosen =
                            internalMentionCandidates[internalMentionIdx] ||
                            internalMentionCandidates[0];
                          if (chosen) handleInsertInternalMention(chosen);
                          return;
                        }
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          setInternalMentionQuery(null);
                          setInternalMentionStart(-1);
                          return;
                        }
                      }
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSendInternalNote();
                      }
                    }}
                    placeholder="Nota só pra equipe. Use @ pra marcar alguém."
                    className="internal-note-textarea w-full resize-none border-0 text-xs sm:text-[13px] focus:outline-none leading-relaxed max-h-24"
                  />

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <div className="internal-note-meta flex items-center gap-2 min-w-0 text-[11px] text-amber-800/80">
                      <Lock className="w-3 h-3 text-amber-500 shrink-0" />
                      <span className="truncate">
                        Para salvar a nota interna, clique no avião.
                      </span>
                      <button
                        type="button"
                        onClick={handleTriggerAtMentionButton}
                        className="internal-note-mention-trigger text-amber-900 hover:text-amber-950 font-semibold underline decoration-amber-400 underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
                        title="Inserir @ para marcar um colega"
                      >
                        @ Marcar
                      </button>
                    </div>
                    <button
                      type="submit"
                      disabled={!internalNoteInput.trim()}
                      title="Salvar nota interna e notificar equipe"
                      aria-label="Salvar nota interna"
                      className="internal-note-send-btn w-9 h-9 rounded-full disabled:cursor-not-allowed flex items-center justify-center shadow-xs transition-colors shrink-0 cursor-pointer"
                    >
                      <Send className="w-4 h-4 -translate-x-[1px] translate-y-[0.5px]" />
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </>
        )}
      </section>

      {/* COLUMN 3: Collapsible Contact Details Sidebar */}
      {activeContact && activeConversation && showContactDetails && (
        <aside className="fixed inset-y-4 right-4 z-50 w-[320px] max-w-[90vw] shadow-2xl xl:static xl:inset-auto xl:z-auto xl:w-[300px] 2xl:w-[320px] xl:shadow-xs shrink-0 bg-white rounded-2xl border border-slate-200/80 flex flex-col p-5 overflow-y-auto space-y-4">
          {/* Header */}
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-bold text-base text-slate-900 tracking-tight">
              Dados do contato
            </h3>
            <button
              type="button"
              onClick={() => toggleContactDetails(false)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
              title="Esconder painel Dados do contato"
              aria-label="Esconder dados do contato"
            >
              <span>Esconder</span>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Contact Avatar & Identity */}
          <div className="flex items-center gap-3 pb-2 border-b border-slate-100">
            <ContactAvatar
              companyId={activeCompany.id || 'laema'}
              connectionId={activeConversation.connectionId || activeContact.connectionId}
              name={activeContact.name}
              phone={activeContact.phone}
              jid={activeContact.whatsappJid}
              avatarUrl={activeContact.avatarUrl}
              whatsappConnected={isWhatsAppLineConnected(
                activeCompany,
                activeConversation.connectionId
              )}
              sizeClass="w-12 h-12"
              textSizeClass="text-sm"
            />
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 truncate">
                {activeContact.name}
              </div>
              <div className="text-xs text-slate-500 tabular-nums truncate">
                {maskPhoneForRole(
                  activeContact.phone,
                  activeUser.role,
                  activeCompany.settings.lgpdMaskPhone
                )}
              </div>
            </div>
          </div>

          {/* Contact Fields matching screenshot */}
          <div className="space-y-2 text-xs leading-relaxed text-slate-700">
            <div>
              <span className="text-slate-600">Nome: </span>
              <span className="font-bold text-slate-900">{activeContact.name}</span>
            </div>
            <div>
              <span className="text-slate-600">Celular: </span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {maskPhoneForRole(
                  activeContact.phone,
                  activeUser.role,
                  activeCompany.settings.lgpdMaskPhone
                )}
              </span>
            </div>
            <div>
              <span className="text-slate-600">Endereço da visita: </span>
              <span className="text-slate-900 font-medium">{activeContact.address}</span>
            </div>
            <div>
              <span className="text-slate-600">Tipo de imóvel: </span>
              <span className="text-slate-900 font-medium">
                {activeContact.propertyType || 'Casa'}
              </span>
            </div>
          </div>

          {/* Etiquetas */}
          <div className="pt-1">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-slate-600">Etiquetas</span>
              <button
                type="button"
                onClick={() => setTagPickerOpen((v) => !v)}
                className="text-[11px] font-medium text-[#6D28D9] hover:underline inline-flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" />
                Editar
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {activeContact.tags.length === 0 ? (
                <span className="text-xs text-slate-400">Sem etiquetas</span>
              ) : (
                activeContact.tags.map((tag) => (
                  <span
                    key={tag}
                    className={`px-3 py-1 rounded-full text-xs font-semibold shadow-2xs ${getScreenshotTagBadgeClass(
                      tag
                    )}`}
                  >
                    {tag}
                  </span>
                ))
              )}
            </div>

            {tagPickerOpen && (
              <div className="mt-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                {activeCompany.tags.map((t) => {
                  const checked = activeContact.tags.includes(t.name);
                  return (
                    <label
                      key={t.id}
                      className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer py-0.5"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleTag(t.name)}
                        className="rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                      />
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: t.color }}
                      />
                      <span>{t.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* Setor e responsável */}
          <div className="pt-1">
            <div className="text-xs font-semibold text-slate-600 mb-1">
              Setor e responsável
            </div>
            <div className="text-xs font-bold text-slate-900">
              {activeSector?.name || 'Comercial'} · {activeAssignee?.name || 'Juliana Souza'}
            </div>
          </div>

          {/* Etapa no Funil (Automática / Manual) */}
          <div className="pt-1">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-xs font-semibold text-slate-600 inline-flex items-center gap-1">
                <Kanban className="w-3.5 h-3.5 text-[#6D28D9]" />
                {funnelDisplayName}
              </span>
              {activeDeal ? (
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                    activeDeal.manualOverride || activeDeal.mode === 'manual'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-purple-50 text-[#6D28D9] border-purple-200'
                  }`}
                >
                  {activeDeal.manualOverride || activeDeal.mode === 'manual'
                    ? 'Manual'
                    : 'Automática'}
                </span>
              ) : (
                <span className="text-[10px] font-medium text-slate-400">
                  {funnelConfig.mode === 'automatica' ? 'Auto ativo' : 'Modo manual'}
                </span>
              )}
            </div>
            {isMaster ? (
              <>
                <select
                  value={activeDeal?.stageId || ''}
                  onChange={(e) => handleManualStageSelect(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#6D28D9]"
                >
                  {!activeDeal && (
                    <option value="">Selecionar / enviar para etapa...</option>
                  )}
                  {activeCompany.funnelColumns.map((col) => (
                    <option key={col.id} value={col.id}>
                      {col.title}
                    </option>
                  ))}
                </select>
                {activeDeal &&
                  (activeDeal.manualOverride || activeDeal.mode === 'manual') &&
                  funnelConfig.mode === 'automatica' && (
                    <button
                      type="button"
                      onClick={handleRestoreDealAutoMode}
                      className="mt-1 text-[11px] font-semibold text-[#6D28D9] hover:underline"
                    >
                      Voltar ao controle automático
                    </button>
                  )}
              </>
            ) : (
              <div className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-semibold text-slate-700 flex items-center justify-between gap-2">
                <span className="truncate">
                  {activeCompany.funnelColumns.find((c) => c.id === activeDeal?.stageId)
                    ?.title || 'Sem etapa definida'}
                </span>
                <Lock className="w-3 h-3 text-slate-400 shrink-0" />
              </div>
            )}
          </div>

          {/* Anotações internas */}
          <div className="pt-1">
            <div className="text-xs font-semibold text-slate-600 mb-1.5">
              Anotações internas
            </div>
            <textarea
              rows={3}
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              onBlur={handleSaveNotes}
              placeholder="Observações visíveis apenas para a equipe..."
              className="w-full rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#6D28D9] resize-none shadow-2xs"
            />
            {notesDraft !== (activeContact.notes || '') && (
              <button
                type="button"
                onClick={handleSaveNotes}
                className="mt-1 text-[11px] font-semibold text-[#6D28D9] hover:underline"
              >
                Salvar anotações
              </button>
            )}
          </div>

          {/* CTA Agendar Follow-up */}
          <div className="pt-2 mt-auto">
            <button
              type="button"
              onClick={() => {
                setFuDate(getLocalIsoDate());
                setFuTime(getTimeWithOffset(5));
                setFuAutoSend(true);
                setFollowupModalOpen(true);
              }}
              className="w-full py-2.5 px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold transition-colors shadow-2xs text-center cursor-pointer"
            >
              Agendar follow-up
            </button>
          </div>
        </aside>
      )}

      {/* Lightbox for Image Messages */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div className="relative max-w-3xl max-h-[88vh]">
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              className="absolute -top-10 right-0 text-white hover:text-slate-300"
            >
              <X className="w-6 h-6" />
            </button>
            <img
              src={lightboxImage}
              alt="Visualização ampliada"
              referrerPolicy="no-referrer"
              className="max-h-[85vh] rounded-[12px] object-contain"
            />
          </div>
        </div>
      )}

      {/* Lightbox for Video Messages */}
      {lightboxVideo && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
          onClick={() => setLightboxVideo(null)}
        >
          <div
            className="relative max-w-2xl w-full bg-slate-900 rounded-2xl overflow-hidden shadow-2xl border border-slate-700"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-slate-800 text-white flex items-center justify-between border-b border-slate-700">
              <span className="text-sm font-semibold truncate">
                {lightboxVideo.title || 'Vídeo recebido'}
              </span>
              <button
                type="button"
                onClick={() => setLightboxVideo(null)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-700 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 bg-black flex items-center justify-center">
              <video
                controls
                autoPlay
                src={lightboxVideo.url}
                className="max-h-[75vh] w-full rounded-lg"
              />
            </div>
          </div>
        </div>
      )}

      {/* Modal: Agendar Follow-up */}
      {followupModalOpen && activeContact && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-[12px] border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900">
                Agendar follow-up — {activeContact.name}
              </h3>
              <button
                type="button"
                onClick={() => setFollowupModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleCreateFollowup(e)} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Motivo do retorno
                </label>
                <input
                  type="text"
                  required
                  value={fuReason}
                  onChange={(e) => setFuReason(e.target.value)}
                  placeholder="Ex.: Confirmar aprovação do orçamento enviado"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-[#6D28D9]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Data
                  </label>
                  <input
                    type="date"
                    value={fuDate}
                    onChange={(e) => setFuDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Horário
                  </label>
                  <input
                    type="time"
                    value={fuTime}
                    onChange={(e) => setFuTime(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>
              <label className="flex items-start gap-2.5 p-3 rounded-[10px] bg-emerald-50/70 border border-emerald-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={fuAutoSend}
                  onChange={(e) => setFuAutoSend(e.target.checked)}
                  className="mt-0.5 rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500"
                />
                <div className="text-xs">
                  <div className="font-semibold text-emerald-900">
                    Enviar automaticamente no WhatsApp
                  </div>
                  <p className="text-[11px] text-emerald-800/80 mt-0.5">
                    Usa o modelo de follow-up configurado e dispara no horário escolhido.
                  </p>
                </div>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFollowupModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium"
                >
                  Salvar follow-up
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Iniciar Nova Conversa */}
      {createCallModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-[12px] border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  Iniciar Nova Conversa no WhatsApp
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Inicie o atendimento preenchendo o nome e o número de WhatsApp do cliente.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateCallModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateCall} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nome do cliente / contato
                </label>
                <input
                  type="text"
                  required
                  value={newCallName}
                  onChange={(e) => setNewCallName(e.target.value)}
                  placeholder="Ex.: João Silva"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Telefone / WhatsApp (com DDD)
                </label>
                <input
                  type="text"
                  required
                  value={newCallPhone}
                  onChange={(e) => setNewCallPhone(e.target.value)}
                  placeholder="(34) 99888-7766"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-600 tabular-nums"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Canal
                  </label>
                  <select
                    value={newCallChannel}
                    onChange={(e) => setNewCallChannel(e.target.value as ChannelType)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    <option value="whatsapp">WhatsApp</option>
                    {resolveCompanyFeatures(activeCompany).socialChannels && (
                      <>
                        <option value="instagram">Instagram</option>
                        <option value="facebook">Facebook</option>
                      </>
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Setor responsável
                  </label>
                  <select
                    value={newCallSectorId}
                    onChange={(e) => setNewCallSectorId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    {activeCompany.sectors.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateCallModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium"
                >
                  Iniciar Conversa
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Chamada Ativa / Softphone com Nono Dígito Automático */}
      {activeCallModalOpen && activeContact && (() => {
        const dialFormats = buildDialFormats(activeContact.phone);
        const cleanHrefDigits = (customDialNumber || dialFormats.ddd).replace(/[^\d+*#]/g, '');
        return (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
            <div className="bg-slate-900 text-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4 border border-slate-800 animate-in fade-in zoom-in-95 duration-150">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-sky-950 border border-sky-800 text-sky-300 text-xs font-mono font-bold tabular-nums">
                  <span className="w-2 h-2 rounded-full bg-sky-400 animate-ping" />
                  Em chamada · {String(Math.floor(callTimerSeconds / 60)).padStart(2, '0')}:{String(callTimerSeconds % 60).padStart(2, '0')}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveCallModalOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                  title="Fechar sem registrar"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="text-center space-y-1">
                <div className="w-14 h-14 rounded-full bg-sky-600/25 border border-sky-400/40 flex items-center justify-center mx-auto text-sky-400 mb-2">
                  <Phone className="w-6 h-6" />
                </div>
                <h3 className="text-base font-bold text-white">{activeContact.name}</h3>
                <p className="text-xs text-slate-400 tabular-nums">
                  9º dígito corrigido automaticamente para operadoras do Brasil
                </p>
              </div>

              {/* Format Switcher for Brazilian Carriers / PABX / Softphones */}
              <div className="space-y-1.5 text-left">
                <label className="block text-[11px] font-semibold text-slate-300">
                  Formato de discagem (escolha o padrão da sua linha / PABX):
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'ddd', label: 'DDD + Número', sample: dialFormats.ddd },
                      { id: 'zero_ddd', label: '0 + DDD + Número', sample: dialFormats.zero_ddd },
                      { id: 'local', label: 'Local (sem DDD)', sample: dialFormats.local },
                      { id: 'e164', label: 'Internacional (+55)', sample: dialFormats.e164 },
                    ] as const
                  ).map((fmt) => (
                    <button
                      key={fmt.id}
                      type="button"
                      onClick={() => handleSelectDialFormat(fmt.id)}
                      className={`px-2.5 py-2 rounded-lg border text-left transition-colors ${
                        dialFormat === fmt.id
                          ? 'border-sky-400 bg-sky-950/90 text-white'
                          : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <div className="text-[11px] font-bold">{fmt.label}</div>
                      <div className="text-[11px] text-sky-300 font-mono tabular-nums truncate">
                        {fmt.sample}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Editable number to dial (allows adding PABX prefix or operator code like 015/021) */}
              <div className="space-y-1.5 text-left">
                <label className="block text-[11px] font-semibold text-slate-300">
                  Número para discar (adicione prefixo do ramal se necessário):
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={customDialNumber}
                    onChange={(e) => setCustomDialNumber(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono font-bold text-white tabular-nums focus:outline-none focus:border-sky-400"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(cleanHrefDigits);
                      showToast(`Número ${cleanHrefDigits} copiado!`, 'info');
                    }}
                    className="px-3 py-2 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 shrink-0"
                  >
                    Copiar
                  </button>
                </div>
              </div>

              {/* Direct Action Buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <a
                  href={`tel:${cleanHrefDigits}`}
                  target="_top"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold shadow-sm transition-colors"
                >
                  <Phone className="w-4 h-4" />
                  Discar no Telefone / Ramal
                </a>
                <a
                  href={`whatsapp://send?phone=${dialFormats.whatsappDigits}`}
                  target="_top"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-sm transition-colors"
                >
                  <Phone className="w-4 h-4" />
                  Chamar no WhatsApp App
                </a>
              </div>

              <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setActiveCallModalOpen(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleEndCall}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-md transition-colors"
                >
                  <X className="w-4 h-4" />
                  Encerrar e registrar no histórico
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal: Motivo de Fechamento do Atendimento */}
      {closeModalOpen && activeConversation && activeContact && (
        <div
          className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px] z-50 flex items-center justify-center p-4"
          onClick={() => setCloseModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-display font-bold text-base text-slate-900 flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-[#6D28D9] shrink-0" />
                  Finalizar atendimento
                </h3>
                <p className="text-xs text-slate-500 truncate mt-0.5">
                  {activeContact.name} · Setor {activeSector?.name || 'Comercial'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCloseModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                aria-label="Fechar janela"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div>
                <div className="flex items-center justify-between mb-2.5">
                  <label className="text-xs font-bold text-slate-800">
                    Clique no motivo de fechamento
                  </label>
                  {(activeUser.role === 'master' ||
                    activeUser.role === 'administrativo') && (
                    <button
                      type="button"
                      onClick={() => setAddingInlineReason((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6D28D9] hover:text-[#5B21B6]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {addingInlineReason ? 'Cancelar novo motivo' : 'Novo motivo'}
                    </button>
                  )}
                </div>

                {addingInlineReason && (
                  <div className="mb-3 p-3 rounded-xl border border-purple-200 bg-purple-50/50 flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={inlineReasonLabel}
                      onChange={(e) => setInlineReasonLabel(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddInlineClosingReason();
                        }
                      }}
                      placeholder="Ex.: Guia DAS enviada / Reunião agendada"
                      className="flex-1 min-w-[180px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-[#6D28D9]"
                    />
                    <input
                      type="color"
                      value={inlineReasonColor}
                      onChange={(e) => setInlineReasonColor(e.target.value)}
                      className="w-8 h-8 rounded-lg border border-slate-300 cursor-pointer bg-white"
                      title="Cor do motivo"
                    />
                    <button
                      type="button"
                      onClick={handleAddInlineClosingReason}
                      className="px-3 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold"
                    >
                      Adicionar
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {availableClosingReasons.map((reason) => {
                    const isSelected = selectedCloseReasonId === reason.id;
                    return (
                      <button
                        key={reason.id}
                        type="button"
                        onClick={() => setSelectedCloseReasonId(reason.id)}
                        className={`text-left px-3.5 py-3 rounded-xl border transition-all flex items-center justify-between gap-2.5 ${
                          isSelected
                            ? 'border-[#6D28D9] bg-purple-50/80 ring-2 ring-[#6D28D9]/20'
                            : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="w-3 h-3 rounded-full shrink-0"
                            style={{ backgroundColor: reason.color }}
                          />
                          <span
                            className={`text-xs font-semibold leading-snug ${
                              isSelected ? 'text-[#5B21B6]' : 'text-slate-800'
                            }`}
                          >
                            {reason.label}
                          </span>
                        </div>
                        {isSelected && (
                          <Check className="w-4 h-4 text-[#6D28D9] shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Observação do fechamento (opcional)
                </label>
                <textarea
                  rows={2}
                  value={closeNote}
                  onChange={(e) => setCloseNote(e.target.value)}
                  placeholder="Ex.: Cliente recebeu o documento fiscal e confirmou o recebimento..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/20 focus:border-[#6D28D9]"
                />
              </div>

              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 space-y-2">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sendClosingNotice}
                    onChange={(e) => setSendClosingNotice(e.target.checked)}
                    className="mt-0.5 rounded border-emerald-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span className="text-xs font-semibold text-emerald-950">
                    Enviar mensagem ao cliente avisando que o atendimento foi finalizado e que ele pode chamar novamente a qualquer momento
                  </span>
                </label>
                {sendClosingNotice && (
                  <p className="text-[11px] text-emerald-900 bg-white/80 border border-emerald-200/80 rounded-lg px-2.5 py-2 leading-relaxed">
                    {buildClosingClientMessage(
                      activeCompany.settings.closingMessageTemplate ||
                        DEFAULT_CLOSING_CLIENT_MESSAGE,
                      {
                        contactName: activeContact.name,
                        companyName: activeCompany.name,
                        reasonLabel:
                          availableClosingReasons.find(
                            (r) => r.id === selectedCloseReasonId
                          )?.label || 'Atendimento concluído',
                      }
                    )}
                  </p>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-3">
              <span className="text-[11px] text-slate-500">
                {selectedCloseReasonId
                  ? 'Pronto para registrar no histórico.'
                  : 'Escolha um motivo acima para liberar o fechamento.'}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setCloseModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={!selectedCloseReasonId}
                  onClick={handleConfirmFinishWithReason}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
                    selectedCloseReasonId
                      ? 'bg-[#6D28D9] hover:bg-[#5B21B6] text-white shadow-2xs'
                      : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Confirmar fechamento
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Alterar módulo de atendimento mediante senha */}
      {sectorSwitchModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Lock className="w-4 h-4 text-emerald-600" />
                Alterar módulo de atendimento
              </h3>
              <button
                type="button"
                disabled={sectorSwitchLoading}
                onClick={() => setSectorSwitchModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Escolha para qual módulo vinculado deseja ir e confirme com a senha de{' '}
              <span className="font-semibold text-slate-900">{activeUser.name}</span>.
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!sectorSwitchTargetId || sectorSwitchLoading) return;
                setSectorSwitchLoading(true);
                setSectorSwitchErr(null);
                const result = await switchActiveSectorWithPassword(
                  sectorSwitchTargetId,
                  sectorSwitchPass
                );
                setSectorSwitchLoading(false);
                if (result.ok) {
                  setSectorSwitchModalOpen(false);
                  setSectorSwitchPass('');
                  setSectorSwitchErr(null);
                } else {
                  setSectorSwitchErr(result.error || 'Senha incorreta.');
                }
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Módulo de destino
                </label>
                <select
                  value={sectorSwitchTargetId}
                  disabled={sectorSwitchLoading}
                  onChange={(e) => setSectorSwitchTargetId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600"
                >
                  {activeUser.role === 'master' && (
                    <option value="todos">Todos os módulos</option>
                  )}
                  {userSectors.map((sec) => (
                    <option key={sec.id} value={sec.id}>
                      {sec.name}
                      {sec.id === activeSectorId ? ' (Atual)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Sua senha de acesso
                </label>
                <input
                  type="password"
                  required
                  autoFocus
                  disabled={sectorSwitchLoading}
                  value={sectorSwitchPass}
                  onChange={(e) => {
                    setSectorSwitchPass(e.target.value);
                    if (sectorSwitchErr) setSectorSwitchErr(null);
                  }}
                  placeholder="Digite sua senha"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600"
                />
                {sectorSwitchErr && (
                  <p className="mt-1.5 text-xs font-medium text-rose-600">
                    {sectorSwitchErr}
                  </p>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={sectorSwitchLoading}
                  onClick={() => setSectorSwitchModalOpen(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={sectorSwitchLoading || sectorSwitchTargetId === activeSectorId}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold"
                >
                  {sectorSwitchLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Confirmar e Alterar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Confirmação de Finalização em Lote (Sem Motivo) */}
      {bulkConfirmModalOpen && bulkSelectedIds.length > 0 && (() => {
        const selectedPreview = activeCompany.conversations
          .filter((c) => bulkSelectedSet.has(c.id) && c.status !== 'finalizada')
          .map((c) => {
            const ct = resolveContact(c.contactId);
            const summary = getConversationCardSummary(c, ct.createdAt);
            return {
              id: c.id,
              name: ct.name,
              time: summary.displayTime,
            };
          });
        const shownPreview = selectedPreview.slice(0, 5);
        const remainingCount = Math.max(0, selectedPreview.length - shownPreview.length);

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md p-5 sm:p-6 space-y-4 animate-in fade-in zoom-in-95 duration-150">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-purple-100 text-[#6D28D9] flex items-center justify-center shrink-0">
                    <CheckSquare className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-display font-bold text-base text-slate-900">
                      Confirmar finalização em lote
                    </h3>
                    <p className="text-xs text-slate-500">
                      Encerramento silencioso sem motivo
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={bulkClosing}
                  onClick={() => setBulkConfirmModalOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2.5">
                <p className="text-sm text-slate-700 leading-relaxed">
                  Deseja realmente finalizar{' '}
                  <strong className="text-slate-900">
                    {selectedPreview.length}{' '}
                    {selectedPreview.length === 1
                      ? 'conversa selecionada'
                      : 'conversas selecionadas'}
                  </strong>{' '}
                  sem informar motivo?
                </p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Elas serão movidas imediatamente para a aba <strong>FECHADAS</strong> e nenhuma mensagem de encerramento será enviada aos clientes.
                </p>

                {shownPreview.length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-1.5 max-h-40 overflow-y-auto">
                    {shownPreview.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-semibold text-slate-800 truncate">
                          {item.name}
                        </span>
                        <span className="text-[10px] text-slate-500 tabular-nums shrink-0">
                          {item.time}
                        </span>
                      </div>
                    ))}
                    {remainingCount > 0 && (
                      <div className="text-[11px] font-semibold text-[#6D28D9] pt-1 border-t border-slate-200/80">
                        + {remainingCount}{' '}
                        {remainingCount === 1
                          ? 'outra conversa selecionada'
                          : 'outras conversas selecionadas'}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={bulkClosing}
                  onClick={() => setBulkConfirmModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={bulkClosing}
                  onClick={() => void handleBulkFinalizeSelected()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-xs font-bold shadow-xs cursor-pointer"
                >
                  {bulkClosing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  {bulkClosing
                    ? 'Finalizando...'
                    : `Sim, finalizar ${selectedPreview.length}`}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Forward Message Modal (WhatsApp-style) */}
      {forwardingMessage && (() => {
        const q = forwardSearch.trim().toLowerCase();
        const qDigits = forwardSearch.replace(/\D/g, '');
        const candidateContacts = activeCompany.contacts
          .filter((ct) => Boolean(ct.phone || ct.whatsappJid))
          .filter((ct) => {
            if (!q) return true;
            const nameMatch = (ct.name || '').toLowerCase().includes(q);
            const phoneDigits = (ct.phone || '').replace(/\D/g, '');
            const phoneMatch = qDigits ? phoneDigits.includes(qDigits) : false;
            return nameMatch || phoneMatch;
          })
          .slice(0, 60);

        return (
          <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden flex flex-col max-h-[85vh]">
              <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
                    <Forward className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Encaminhar mensagem
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Selecione um ou mais contatos do WhatsApp
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isForwarding}
                  onClick={() => {
                    setForwardingMessage(null);
                    setForwardSelectedContactIds([]);
                  }}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-5 py-3 bg-slate-50 border-b border-slate-100 space-y-2.5">
                <div className="rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs text-slate-700 line-clamp-2">
                  {forwardingMessage.pixKey ||
                    forwardingMessage.text ||
                    forwardingMessage.fileName ||
                    'Mídia'}
                </div>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={forwardSearch}
                    onChange={(e) => setForwardSearch(e.target.value)}
                    placeholder="Buscar contato por nome ou telefone..."
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500"
                    autoFocus
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-100 px-2 py-1">
                {candidateContacts.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    Nenhum contato encontrado.
                  </div>
                ) : (
                  candidateContacts.map((ct) => {
                    const checked = forwardSelectedContactIds.includes(ct.id);
                    return (
                      <button
                        key={ct.id}
                        type="button"
                        onClick={() => handleToggleForwardContact(ct.id)}
                        className={`w-full px-3 py-2.5 rounded-xl flex items-center gap-3 text-left transition-colors cursor-pointer ${
                          checked ? 'bg-emerald-50/90' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div
                          className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                            checked
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : 'border-slate-300 bg-white'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3" />}
                        </div>
                        <ContactAvatar
                          companyId={activeCompany.id || 'laema'}
                          connectionId={ct.connectionId}
                          name={ct.name}
                          phone={ct.phone}
                          jid={ct.whatsappJid}
                          avatarUrl={ct.avatarUrl}
                          sizeClass="w-8 h-8"
                          textSizeClass="text-[11px]"
                          whatsappConnected={isWhatsAppLineConnected(activeCompany)}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {ct.name}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {maskPhoneForRole(
                              ct.phone,
                              activeUser.role,
                              activeCompany.settings.lgpdMaskPhone
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="px-5 py-3.5 border-t border-slate-100 bg-white flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500">
                  {forwardSelectedContactIds.length === 0
                    ? 'Nenhum contato selecionado'
                    : `${forwardSelectedContactIds.length} selecionado(s)`}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isForwarding}
                    onClick={() => {
                      setForwardingMessage(null);
                      setForwardSelectedContactIds([]);
                    }}
                    className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={
                      forwardSelectedContactIds.length === 0 || isForwarding
                    }
                    onClick={() => void handleConfirmForwardMessage()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold shadow-xs cursor-pointer"
                  >
                    {isForwarding ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Forward className="w-3.5 h-3.5" />
                    )}
                    {isForwarding
                      ? 'Encaminhando...'
                      : `Encaminhar (${forwardSelectedContactIds.length})`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};

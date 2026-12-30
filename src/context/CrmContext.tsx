import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import {
  AuditLogItem,
  AppointmentItem,
  ChatMessage,
  CompanyFeatureFlags,
  CompanyNiche,
  CompanyWorkspace,
  Contact,
  Conversation,
  FollowUpItem,
  FunnelDeal,
  InternalChatMessage,
  InvoiceItem,
  NotificationItem,
  SaasCompanyStatus,
  SaasCompanySummary,
  SaasPlanId,
  SaasSegmentItem,
  Sector,
  SectionId,
  TeamUser,
  UserRole,
  WhatsAppConnectionLine,
  WhatsAppOrderItem,
  ALL_MENU_SECTIONS,
  DEFAULT_CLOSING_CLIENT_MESSAGE,
  DEFAULT_CLOSING_REASONS,
  DEFAULT_MASTER_SECTIONS,
  DEFAULT_ADMIN_SECTIONS,
  DEFAULT_ATENDENTE_SECTIONS,
  DEFAULT_SAAS_SEGMENTS,
  LAEMA_MASTER_PASS_REV,
  getCompanyWhatsAppLines,
  isSectionAllowedForUser,
  isWhatsAppLineConnected,
  resolveCompanyFeatures,
} from '../types/crm';
import {
  WhatsAppBookingSession,
  buildPublicBookingUrl,
  formatIsoDateBr,
  processWhatsAppBookingTurn,
} from '../utils/schedulingHelpers';
import {
  WaOrderSession,
  formatCurrencyBrl,
  processWhatsAppOrderTurn,
} from '../utils/whatsappOrderHelpers';
import {
  INITIAL_COMPANY,
  INITIAL_NOTIFICATIONS,
  LAEMA_PRIMARY_COMPANY,
  LS_GUARATO_COMPANY,
} from '../data/seedData';
import {
  buildClosingClientMessage,
  buildReopenFieldsForConversation,
  createBackgroundSafeInterval,
  ensureMessageTimestampWithDate,
  evaluateBusinessHours,
  formatCurrentTime,
  formatDateTimeNow,
  getBrowserNotificationPermission,
  getConversationSortTimestampMs,
  getLastClosingLifecycleTimestamp,
  interpolateTemplate,
  isAppMinimizedOrBackground,
  isConversationLatestLifecycleClosed,
  isConversationVisibleToUser,
  isReopenLifecycleMessage,
  isClaimLifecycleMessage,
  parseDueDateTimeMs,
  parseMessageTimestampMs,
  playNotificationChime,
  readLocalNotificationPrefs,
  registerAudioUnlockListeners,
  requestBrowserNotificationPermission,
  setOsAppBadge,
  setTabFaviconBadge,
  sliceMessagesSinceLastClosure,
  sortUsersAlphabetically,
  triggerBrowserAlert,
  unlockNotificationAudio,
  writeLocalNotificationPrefs,
} from '../utils/crmHelpers';
import { notifyServerAppVersion } from '../utils/appUpdate';
import {
  cancelAutoFollowUp,
  clearAndResyncWhatsAppContacts,
  getIncomingWhatsAppMessages,
  getIncomingWhatsAppMessagesBatch,
  getScheduledFollowUps,
  getWhatsAppContacts,
  getWhatsAppLinesStatus,
  getWhatsAppStatus,
  IncomingBaileysMessage,
  pollWhatsAppUnified,
  scheduleAutoFollowUp,
  sendWhatsAppMessage,
  setActiveWhatsAppCompanyId,
  SyncedWaContact,
  syncWhatsAppContacts,
  syncOldWhatsAppChats,
  WhatsAppChatHistoryAnchor,
} from '../services/whatsappApi';
import {
  getIncomingMetaMessages,
  getMetaStatus,
  MetaStatusResponse,
  sendMetaMessage,
  setActiveMetaCompanyId,
} from '../services/metaApi';
import { requestAiTriageReply } from '../services/aiApi';
import { syncDealForConversationEvent } from '../utils/funnelAutomation';

export function phoneMatchKey(rawPhone: string): string {
  if (!rawPhone || rawPhone.includes('@g.us') || rawPhone.includes('g.us')) return '';
  const digits = rawPhone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('55') && digits.length === 13 && digits[4] === '9') {
    return `${digits.slice(0, 4)}${digits.slice(5)}`;
  }
  if (digits.startsWith('55') && digits.length === 12) {
    return digits;
  }
  if (digits.length === 11 && digits[2] === '9') {
    return `55${digits.slice(0, 2)}${digits.slice(3)}`;
  }
  if (digits.length === 10) {
    return `55${digits}`;
  }
  return digits;
}

function isLikelyRawPhoneOrLid(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 8 && digits === trimmed.replace(/[\s+\-()]/g, '');
}

/**
 * Returns a reliable epoch timestamp (ms) for a message ONLY when backed by real
 * epoch data (`timestampMs`, a 13-digit epoch embedded in `id`, or an explicit DD/MM/YYYY date).
 * Never resolves date-less "HH:MM" / "Agora" / "Hoje" strings to today's date, which previously
 * caused old messages to appear in the future and falsely reopen manually closed conversations.
 */
function getReliableMessageEpochMs(m?: Partial<ChatMessage> | null): number {
  if (!m) return 0;
  if (typeof m.timestampMs === 'number' && m.timestampMs > 946_684_800_000) {
    return m.timestampMs;
  }
  const id = typeof m.id === 'string' ? m.id : '';
  const ep = id.match(/(?:^|[^\d])(\d{13})(?:[^\d]|$)/);
  if (ep) {
    const parsed = Number(ep[1]);
    if (parsed > 946_684_800_000 && parsed < 4_000_000_000_000) {
      return parsed;
    }
  }
  const rawTs = typeof m.timestamp === 'string' ? m.timestamp.trim() : '';
  if (/\d{2}\/\d{2}\/\d{4}/.test(rawTs)) {
    const parsed = parseMessageTimestampMs(rawTs, id);
    if (parsed > 946_684_800_000) return parsed;
  }
  return 0;
}

function isClosingSystemMessage(m?: Partial<ChatMessage> | null): boolean {
  if (!m) return false;
  const id = typeof m.id === 'string' ? m.id : '';
  const txt = typeof m.text === 'string' ? m.text : '';
  if (
    id.startsWith('sys-close-') ||
    id.startsWith('msg-close-') ||
    id.startsWith('sys-autoclose-') ||
    id.startsWith('msg-autoclose-')
  ) {
    return true;
  }
  if (
    m.sender === 'system' &&
    (txt.startsWith('Atendimento finalizado') || txt.startsWith('Atendimento fechado'))
  ) {
    return true;
  }
  return false;
}

function isLegacyAutoCloseReason(reason?: string | null): boolean {
  if (!reason || typeof reason !== 'string') return false;
  const norm = reason
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  return (
    norm.includes('encerrado automaticamente') ||
    norm.includes('fim do dia') ||
    norm.includes('autoclose')
  );
}

function getEffectiveConvClosedAtMs(conv?: Partial<Conversation> | null): number {
  if (!conv) return 0;
  let best =
    typeof conv.closedAtMs === 'number' && conv.closedAtMs > 946_684_800_000
      ? conv.closedAtMs
      : 0;
  for (const m of conv.messages || []) {
    if (isClosingSystemMessage(m)) {
      const ts = getReliableMessageEpochMs(m);
      if (ts > best) best = ts;
    }
  }
  return best;
}

function getCanonicalWaStanzaId(m?: Partial<ChatMessage> | null): string {
  if (!m) return '';
  if (typeof m.waMessageId === 'string' && m.waMessageId.trim()) {
    return m.waMessageId.trim().replace(/^wa-in-/, '');
  }
  if (typeof m.id === 'string' && m.id.startsWith('wa-in-')) {
    return m.id.slice('wa-in-'.length).trim();
  }
  return '';
}

function parseEmbeddedAgentHeader(rawText?: string): {
  headerName: string;
  cleanBody: string;
} {
  const txt = typeof rawText === 'string' ? rawText : '';
  const match = txt.match(/^\*([^*\n:]{1,60}):\*\s*\r?\n([\s\S]*)$/);
  if (match) {
    return { headerName: match[1].trim(), cleanBody: match[2] };
  }
  return { headerName: '', cleanBody: txt };
}

function normalizeMsgCompareText(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function mergeSingleMessagePair(prev: ChatMessage, incoming: ChatMessage): ChatMessage {
  const prevIsEcho = Boolean(prev.id && prev.id.startsWith('wa-in-'));
  const nextIsEcho = Boolean(incoming.id && incoming.id.startsWith('wa-in-'));
  const isDeleted = Boolean(prev.deleted || incoming.deleted);
  const stanzaId = getCanonicalWaStanzaId(incoming) || getCanonicalWaStanzaId(prev);

  if (prev.sender === 'agent' && incoming.sender === 'agent' && prevIsEcho !== nextIsEcho) {
    const crm = prevIsEcho ? incoming : prev;
    const echo = prevIsEcho ? prev : incoming;
    const echoParsed = parseEmbeddedAgentHeader(echo.text);
    if (isDeleted) {
      return {
        ...echo,
        ...crm,
        id: crm.id,
        waMessageId: stanzaId || undefined,
        deleted: true,
        deletedAt: Math.max(prev.deletedAt || 0, incoming.deletedAt || 0) || Date.now(),
        text: 'Mensagem apagada',
        mediaUrl: undefined,
        fileName: undefined,
      };
    }
    return {
      ...echo,
      ...crm,
      id: crm.id,
      sender: 'agent',
      senderName: crm.senderName || echo.senderName || echoParsed.headerName || undefined,
      text: crm.text ?? echoParsed.cleanBody,
      waMessageId: stanzaId || undefined,
      mediaUrl: crm.mediaUrl || echo.mediaUrl,
      fileName: crm.fileName || echo.fileName,
      replyTo: crm.replyTo || echo.replyTo,
      timestamp: crm.timestamp || echo.timestamp,
      timestampMs: crm.timestampMs || echo.timestampMs,
    };
  }

  if (isDeleted) {
    return {
      ...prev,
      ...incoming,
      waMessageId: stanzaId || undefined,
      deleted: true,
      deletedAt: Math.max(prev.deletedAt || 0, incoming.deletedAt || 0) || Date.now(),
      text: 'Mensagem apagada',
      mediaUrl: undefined,
      fileName: undefined,
    };
  }
  const prevEditedAt = prev.editedAt || 0;
  const nextEditedAt = incoming.editedAt || 0;
  const usePrevEdit = Boolean(prev.edited) && (!incoming.edited || prevEditedAt >= nextEditedAt);
  return {
    ...prev,
    ...incoming,
    senderName: prev.senderName || incoming.senderName,
    text: usePrevEdit ? prev.text : incoming.text ?? prev.text,
    edited: Boolean(prev.edited || incoming.edited) || undefined,
    editedAt: Math.max(prevEditedAt, nextEditedAt) || undefined,
    waMessageId: stanzaId || undefined,
    mediaUrl: prev.mediaUrl || incoming.mediaUrl,
    fileName: prev.fileName || incoming.fileName,
    replyTo: prev.replyTo || incoming.replyTo,
    audioTranscription: incoming.audioTranscription || prev.audioTranscription,
    audioTranscribedAt: incoming.audioTranscribedAt || prev.audioTranscribedAt,
  };
}

export function deduplicateConversationMessages(
  messages: ChatMessage[] = [],
  fallbackCreatedAt?: string
): ChatMessage[] {
  if (!Array.isArray(messages) || messages.length <= 1) {
    return Array.isArray(messages) ? messages.filter((m) => Boolean(m && m.id)) : [];
  }

  const out: ChatMessage[] = [];
  const idxById = new Map<string, number>();
  const idxByWaId = new Map<string, number>();

  const getMsgEpoch = (m: ChatMessage): number => {
    const reliable = getReliableMessageEpochMs(m);
    if (reliable > 0) return reliable;
    return parseMessageTimestampMs(m.timestamp, m.id, fallbackCreatedAt);
  };

  for (const m of messages) {
    if (!m || !m.id) continue;

    const existingById = idxById.get(m.id);
    if (existingById !== undefined) {
      const merged = mergeSingleMessagePair(out[existingById], m);
      out[existingById] = merged;
      const wId = getCanonicalWaStanzaId(merged);
      if (wId) idxByWaId.set(wId, existingById);
      continue;
    }

    const waId = getCanonicalWaStanzaId(m);
    if (waId && idxByWaId.has(waId)) {
      const existingByWa = idxByWaId.get(waId)!;
      const merged = mergeSingleMessagePair(out[existingByWa], m);
      out[existingByWa] = merged;
      idxById.set(m.id, existingByWa);
      idxById.set(merged.id, existingByWa);
      continue;
    }

    if (m.sender === 'agent') {
      const mIsEcho = m.id.startsWith('wa-in-');
      let matchedIdx = -1;
      for (let i = out.length - 1; i >= 0; i -= 1) {
        const cand = out[i];
        if (cand.sender !== 'agent') continue;
        const candIsEcho = cand.id.startsWith('wa-in-');
        if (mIsEcho === candIsEcho) continue;

        const crm = mIsEcho ? cand : m;
        const echo = mIsEcho ? m : cand;
        if (getCanonicalWaStanzaId(crm)) continue;

        const crmBody = normalizeMsgCompareText(crm.text);
        const echoRaw = normalizeMsgCompareText(echo.text);
        const echoParsed = parseEmbeddedAgentHeader(echo.text);
        const echoClean = normalizeMsgCompareText(echoParsed.cleanBody);
        const crmSender = normalizeMsgCompareText(crm.senderName);
        const echoHeader = normalizeMsgCompareText(echoParsed.headerName);

        const textMatch =
          crmBody.length > 0 &&
          (crmBody === echoRaw ||
            (crmBody === echoClean &&
              (!crmSender || !echoHeader || crmSender === echoHeader)));
        const mediaMatch =
          Boolean(crm.type && crm.type !== 'text') &&
          crm.type === echo.type &&
          normalizeMsgCompareText(crm.fileName || crm.text) ===
            normalizeMsgCompareText(echo.fileName || echo.text);

        if (!textMatch && !mediaMatch) continue;

        const crmTsStr = (crm.timestamp || '').trim();
        const echoTsStr = (echo.timestamp || '').trim();
        const sameTsStr = Boolean(crmTsStr && crmTsStr === echoTsStr);
        const crmEpoch = getMsgEpoch(crm);
        const echoEpoch = getMsgEpoch(echo);
        const closeEpoch =
          crmEpoch > 0 && echoEpoch > 0 && Math.abs(crmEpoch - echoEpoch) <= 10 * 60_000;

        if (sameTsStr || closeEpoch) {
          matchedIdx = i;
          break;
        }
      }

      if (matchedIdx >= 0) {
        const merged = mergeSingleMessagePair(out[matchedIdx], m);
        out[matchedIdx] = merged;
        idxById.set(m.id, matchedIdx);
        idxById.set(merged.id, matchedIdx);
        const mergedWa = getCanonicalWaStanzaId(merged);
        if (mergedWa) idxByWaId.set(mergedWa, matchedIdx);
        continue;
      }
    }

    if (m.sender === 'system') {
      const mtxt = m.text || '';
      const isClientReopen =
        m.id.startsWith('sys-reopen-client-') ||
        mtxt.startsWith('Nova mensagem do cliente — conversa aberta');
      if (isClientReopen) {
        const waAnchor = m.id.match(/(wa-in-.+)$/)?.[1] || '';
        const mEpoch = getMsgEpoch(m);
        const mTsStr = (m.timestamp || '').trim();
        const dupReopen = out.some((cand) => {
          if (cand.sender !== 'system') return false;
          const ctxt = cand.text || '';
          if (
            !cand.id.startsWith('sys-reopen-client-') &&
            !ctxt.startsWith('Nova mensagem do cliente — conversa aberta')
          ) {
            return false;
          }
          if (waAnchor && cand.id.endsWith(waAnchor)) return true;
          const cTsStr = (cand.timestamp || '').trim();
          if (mTsStr && mTsStr === cTsStr) return true;
          const cEpoch = getMsgEpoch(cand);
          return mEpoch > 0 && cEpoch > 0 && Math.abs(mEpoch - cEpoch) <= 120_000;
        });
        if (dupReopen) continue;
      }

      const isClaimBanner =
        m.id.startsWith('sys-claim-') || mtxt.startsWith('Atendimento assumido por ');
      if (isClaimBanner) {
        const normClaim = normalizeMsgCompareText(mtxt);
        const mEpoch = getMsgEpoch(m);
        const mTsStr = (m.timestamp || '').trim();
        const prevLast = out[out.length - 1];
        if (prevLast && prevLast.sender === 'system') {
          const pNorm = normalizeMsgCompareText(prevLast.text);
          const pTsStr = (prevLast.timestamp || '').trim();
          const pEpoch = getMsgEpoch(prevLast);
          if (
            normClaim &&
            normClaim === pNorm &&
            ((mTsStr && mTsStr === pTsStr) ||
              (mEpoch > 0 && pEpoch > 0 && Math.abs(mEpoch - pEpoch) <= 60_000))
          ) {
            continue;
          }
        }
      }
    }

    const newIdx = out.length;
    out.push(m);
    idxById.set(m.id, newIdx);
    if (waId) idxByWaId.set(waId, newIdx);
  }

  return out;
}

export function deduplicateConversationsAndMessages(
  conversations: Conversation[] = [],
  contacts: Contact[] = []
): Conversation[] {
  if (!Array.isArray(conversations) || conversations.length === 0) return [];

  const contactById = new Map<string, Contact>();
  for (const ct of contacts) {
    if (ct && ct.id) contactById.set(ct.id, ct);
  }

  const deduped: Conversation[] = [];
  const idxById = new Map<string, number>();
  const idxByLinePhone = new Map<string, number>();
  const idxByLineContact = new Map<string, number>();

  const getSafeMsgSortTs = (
    m: ChatMessage,
    fallbackCreatedAt?: string
  ): number => {
    if (typeof m.timestampMs === 'number' && m.timestampMs > 946_684_800_000) {
      return m.timestampMs;
    }
    const raw = (m.timestamp || '').trim().toLowerCase();
    if (raw === 'agora' || raw === 'hoje') {
      const ep = (m.id || '').match(/(?:^|-)(\d{13})(?:-|$)/);
      return ep ? Number(ep[1]) : 0;
    }
    return parseMessageTimestampMs(m.timestamp, m.id, fallbackCreatedAt);
  };

  const isPreferredConvId = (idA: string, idB: string): boolean => {
    const aHas55 = /^conv-wa-(?:[^-]+-)?55\d{10,11}$/.test(idA);
    const bHas55 = /^conv-wa-(?:[^-]+-)?55\d{10,11}$/.test(idB);
    if (aHas55 !== bHas55) return aHas55;
    return false;
  };

  for (const conv of conversations) {
    if (!conv || !conv.id) continue;
    const connId = (conv.connectionId || 'default').trim() || 'default';
    const ct = conv.contactId ? contactById.get(conv.contactId) : undefined;
    const isGroup = Boolean(
      ct?.whatsappJid?.includes('@g.us') ||
        ct?.phone?.includes('g.us') ||
        conv.contactId?.includes('g.us')
    );
    const pKey = isGroup
      ? ''
      : phoneMatchKey(ct?.phone || '') ||
        phoneMatchKey(ct?.whatsappJid || '') ||
        phoneMatchKey(conv.contactId || '') ||
        phoneMatchKey(conv.id || '');
    const validPhoneKey = pKey.length >= 10 ? `${connId}:ph:${pKey}` : '';
    const validContactKey = conv.contactId ? `${connId}:ct:${conv.contactId}` : '';

    const cleanedMsgs = deduplicateConversationMessages(conv.messages, ct?.createdAt);
    const existingIdx =
      idxById.get(conv.id) ??
      (validPhoneKey ? idxByLinePhone.get(validPhoneKey) : undefined) ??
      (validContactKey ? idxByLineContact.get(validContactKey) : undefined);

    if (existingIdx === undefined) {
      const lastMsg = cleanedMsgs[cleanedMsgs.length - 1];
      const nextConv: Conversation =
        cleanedMsgs.length !== (conv.messages || []).length
          ? {
              ...conv,
              messages: cleanedMsgs,
              lastMessage: lastMsg?.text || conv.lastMessage,
              lastMessageTime: lastMsg?.timestamp || conv.lastMessageTime,
            }
          : conv;
      const newIdx = deduped.length;
      deduped.push(nextConv);
      idxById.set(nextConv.id, newIdx);
      if (validPhoneKey) idxByLinePhone.set(validPhoneKey, newIdx);
      if (validContactKey) idxByLineContact.set(validContactKey, newIdx);
      continue;
    }

    const existing = deduped[existingIdx];
    const combinedMessages = deduplicateConversationMessages(
      [...(existing.messages || []), ...cleanedMsgs],
      ct?.createdAt
    ).sort((a, b) => getSafeMsgSortTs(a, ct?.createdAt) - getSafeMsgSortTs(b, ct?.createdAt));
    const lastMsgObj = combinedMessages[combinedMessages.length - 1];

    const existingClaimed = Boolean(existing.claimedByAssignee && existing.assigneeId);
    const convClaimed = Boolean(conv.claimedByAssignee && conv.assigneeId);
    const preferNew =
      (conv.transfersCount || 0) > (existing.transfersCount || 0) ||
      ((conv.transfersCount || 0) === (existing.transfersCount || 0) &&
        ((convClaimed && !existingClaimed) ||
          (convClaimed &&
            existingClaimed &&
            (conv.claimedAt || 0) > (existing.claimedAt || 0)) ||
          (conv.status === 'aberta' && existing.status === 'finalizada') ||
          (Boolean(conv.assigneeId) && !existing.assigneeId)));
    const primary = preferNew ? conv : existing;
    const secondary = preferNew ? existing : conv;
    const canonicalId = isPreferredConvId(conv.id, existing.id)
      ? conv.id
      : isPreferredConvId(existing.id, conv.id)
      ? existing.id
      : primary.id;

    const maxClosedAtMs = Math.max(
      getEffectiveConvClosedAtMs(existing),
      getEffectiveConvClosedAtMs(conv)
    );
    const maxReopenedAtMs = Math.max(
      existing.reopenedAtMs || 0,
      conv.reopenedAtMs || 0
    );
    const hasReopenAfterClose =
      (maxReopenedAtMs > 0 && maxReopenedAtMs > maxClosedAtMs) ||
      combinedMessages.some((m) => {
        if (!m) return false;
        if (!isReopenLifecycleMessage(m) && !isClaimLifecycleMessage(m)) return false;
        const ts = getReliableMessageEpochMs(m);
        if (ts <= 0) return false;
        return maxClosedAtMs > 0 ? ts > maxClosedAtMs + 1000 : true;
      });
    const shouldStayClosed =
      isConversationLatestLifecycleClosed(combinedMessages) ||
      ((existing.status === 'finalizada' || conv.status === 'finalizada') &&
        !hasReopenAfterClose &&
        !(existing.status === 'aberta' && conv.status === 'aberta'));
    const closedSrc =
      conv.status === 'finalizada' && (conv.closedAtMs || 0) >= (existing.closedAtMs || 0)
        ? conv
        : existing.status === 'finalizada'
        ? existing
        : primary;

    const mergedConv: Conversation = shouldStayClosed
      ? {
          ...secondary,
          ...primary,
          id: canonicalId,
          contactId: primary.contactId || secondary.contactId,
          status: 'finalizada',
          assigneeId: primary.assigneeId || secondary.assigneeId || '',
          claimedByAssignee: false,
          claimedAt: undefined,
          claimReleasedAt:
            Math.max(
              existing.claimReleasedAt || 0,
              conv.claimReleasedAt || 0,
              maxClosedAtMs
            ) || undefined,
          sectorId: primary.assigneeId
            ? primary.sectorId
            : secondary.sectorId || primary.sectorId,
          transfersCount: Math.max(
            existing.transfersCount || 0,
            conv.transfersCount || 0
          ),
          unreadCount: 0,
          unanswered: false,
          closedAt: closedSrc.closedAt || primary.closedAt || secondary.closedAt,
          closedAtMs: maxClosedAtMs || undefined,
          closedBy: closedSrc.closedBy || primary.closedBy || secondary.closedBy,
          lastClosedAt:
            closedSrc.closedAt ||
            closedSrc.lastClosedAt ||
            primary.lastClosedAt ||
            secondary.lastClosedAt,
          lastClosedBy:
            closedSrc.closedBy ||
            closedSrc.lastClosedBy ||
            primary.lastClosedBy ||
            secondary.lastClosedBy,
          closingReason:
            closedSrc.closingReason ||
            primary.closingReason ||
            secondary.closingReason,
          closingNote:
            closedSrc.closingNote || primary.closingNote || secondary.closingNote,
          reopenedAt: undefined,
          reopenedAtMs: undefined,
          reopenedBy: undefined,
          lastMessage:
            lastMsgObj?.text || primary.lastMessage || secondary.lastMessage,
          lastMessageTime:
            lastMsgObj?.timestamp ||
            primary.lastMessageTime ||
            secondary.lastMessageTime,
          messages: combinedMessages,
        }
      : {
          ...secondary,
          ...primary,
          id: canonicalId,
          contactId: primary.contactId || secondary.contactId,
          status: 'aberta',
          closedAt: undefined,
          closedAtMs: undefined,
          closedBy: undefined,
          closingReason: undefined,
          closingNote: undefined,
          assigneeId: primary.assigneeId || secondary.assigneeId || '',
          claimedByAssignee:
            primary.claimedByAssignee ?? secondary.claimedByAssignee,
          claimedAt:
            Math.max(existing.claimedAt || 0, conv.claimedAt || 0) || undefined,
          claimReleasedAt:
            Math.max(
              existing.claimReleasedAt || 0,
              conv.claimReleasedAt || 0
            ) || undefined,
          sectorId: primary.assigneeId
            ? primary.sectorId
            : secondary.sectorId || primary.sectorId,
          transfersCount: Math.max(
            existing.transfersCount || 0,
            conv.transfersCount || 0
          ),
          unreadCount: Math.max(
            existing.unreadCount || 0,
            conv.unreadCount || 0
          ),
          unanswered: existing.unanswered || conv.unanswered,
          lastClosedAt:
            primary.lastClosedAt ||
            secondary.lastClosedAt ||
            existing.closedAt ||
            conv.closedAt,
          lastClosedBy:
            primary.lastClosedBy ||
            secondary.lastClosedBy ||
            existing.closedBy ||
            conv.closedBy,
          reopenedAt: primary.reopenedAt || secondary.reopenedAt,
          reopenedAtMs: maxReopenedAtMs || undefined,
          reopenedBy: primary.reopenedBy || secondary.reopenedBy,
          lastMessage:
            lastMsgObj?.text || primary.lastMessage || secondary.lastMessage,
          lastMessageTime:
            lastMsgObj?.timestamp ||
            primary.lastMessageTime ||
            secondary.lastMessageTime,
          messages: combinedMessages,
        };

    deduped[existingIdx] = mergedConv;
    idxById.set(conv.id, existingIdx);
    idxById.set(canonicalId, existingIdx);
    if (validPhoneKey) idxByLinePhone.set(validPhoneKey, existingIdx);
    if (validContactKey) idxByLineContact.set(validContactKey, existingIdx);
  }

  return deduped;
}

function mergeWhatsAppContactsIntoList(
  existing: Contact[],
  waContacts: SyncedWaContact[],
  defaultAssigneeId: string
): { contacts: Contact[]; added: number; updated: number } {
  const next = [...existing];
  let added = 0;
  let updated = 0;

  for (const wa of waContacts) {
    const waKey = phoneMatchKey(wa.phone);
    const waLidDigits = wa.lid ? wa.lid.split('@')[0].replace(/\D/g, '') : '';

    const idx = next.findIndex((c) => {
      if (c.whatsappJid && c.whatsappJid === wa.jid) return true;
      const cDigits = c.phone.replace(/\D/g, '');
      if (waLidDigits && cDigits === waLidDigits) return true;
      if (waKey && phoneMatchKey(c.phone) === waKey) return true;
      return false;
    });

    if (idx >= 0) {
      const cur = next[idx];
      const curDigits = cur.phone.replace(/\D/g, '');
      const needsPhoneRepair =
        (waLidDigits && curDigits === waLidDigits) ||
        (!curDigits.startsWith('55') && curDigits.length >= 14) ||
        (curDigits.startsWith('55') &&
          curDigits.length === 12 &&
          /^[6-9]$/.test(curDigits[4]));
      const needsNameUpgrade =
        isLikelyRawPhoneOrLid(cur.name) && !isLikelyRawPhoneOrLid(wa.name);
      const needsJid = cur.whatsappJid !== wa.jid;

      if (needsPhoneRepair || needsNameUpgrade || needsJid) {
        const repairedPhone = needsPhoneRepair
          ? formatPhoneFromContactId(wa.phone)
          : cur.phone;
        next[idx] = {
          ...cur,
          phone: repairedPhone,
          name: needsNameUpgrade
            ? wa.name
            : cur.name === cur.phone
            ? repairedPhone
            : cur.name,
          whatsappJid: wa.jid,
          source: cur.source || 'whatsapp',
        };
        updated += 1;
      }
    } else {
      next.push({
        id: `ct-wa-${wa.id}`,
        name: wa.name || wa.phone,
        phone: wa.phone,
        address: 'Sincronizado do WhatsApp',
        nicheValue: 'Contato WhatsApp',
        propertyType: 'WhatsApp',
        tags: ['WhatsApp'],
        assigneeId: defaultAssigneeId,
        notes: '',
        whatsappJid: wa.jid,
        source: 'whatsapp',
        createdAt: new Date().toLocaleDateString('pt-BR'),
      });
      added += 1;
    }
  }

  return { contacts: next, added, updated };
}

const STORAGE_KEY = 'laema_crm_individual_v1';
const CONFIG_BACKUP_STORAGE_KEY = 'laema_crm_config_backup_v1';
const COMPANY_CACHE_STORAGE_PREFIX = 'laema_crm_company_cache_v1_';
const AUTH_SESSION_STORAGE_KEY = 'laema_crm_auth_session_v1';

const VALID_SECTION_IDS: ReadonlySet<SectionId> = new Set<SectionId>([
  'painel',
  'caixa',
  'agendamentos',
  'chatbot',
  'followups',
  'funil',
  'contatos',
  'cobrancas',
  'relatorios',
  'setores',
  'whatsapp',
  'canais_sociais',
  'redes_sociais',
  'configuracoes',
]);

interface PersistedAuthSession {
  authenticated: boolean;
  companyId: string;
  userId: string;
  activeSection: SectionId;
  isSuperAdmin: boolean;
  saasAdminToken: string | null;
  homeSession: HomeModuleSession | null;
  savedAt: number;
}

function loadPersistedAuthSession(): PersistedAuthSession | null {
  try {
    const raw = localStorage.getItem(AUTH_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedAuthSession>;
    if (!parsed || parsed.authenticated !== true || typeof parsed.companyId !== 'string') {
      return null;
    }
    const cleanCompanyId = parsed.companyId.trim();
    if (!cleanCompanyId) return null;
    const rawSection = parsed.activeSection;
    const activeSection: SectionId =
      rawSection && VALID_SECTION_IDS.has(rawSection) ? rawSection : 'painel';
    return {
      authenticated: true,
      companyId: cleanCompanyId,
      userId: typeof parsed.userId === 'string' ? parsed.userId : '',
      activeSection,
      isSuperAdmin: Boolean(parsed.isSuperAdmin),
      saasAdminToken:
        typeof parsed.saasAdminToken === 'string' && parsed.saasAdminToken.trim()
          ? parsed.saasAdminToken
          : null,
      homeSession:
        parsed.homeSession && typeof parsed.homeSession === 'object'
          ? (parsed.homeSession as HomeModuleSession)
          : null,
      savedAt: Number(parsed.savedAt) || Date.now(),
    };
  } catch {
    return null;
  }
}

function savePersistedAuthSession(session: PersistedAuthSession): void {
  try {
    localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota errors
  }
}

function clearPersistedAuthSession(): void {
  try {
    localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function getCompanyCacheStorageKey(companyId: string): string {
  return `${COMPANY_CACHE_STORAGE_PREFIX}${(companyId || 'laema').trim() || 'laema'}`;
}

function loadCachedCompanyFromBrowser(companyId: string): Partial<CompanyWorkspace> | null {
  const cleanId = (companyId || 'laema').trim() || 'laema';
  try {
    const rawPerComp = localStorage.getItem(getCompanyCacheStorageKey(cleanId));
    if (rawPerComp) {
      const parsed = JSON.parse(rawPerComp) as {
        company?: Partial<CompanyWorkspace>;
      };
      if (parsed?.company && parsed.company.id === cleanId) {
        return parsed.company;
      }
    }
  } catch {}
  try {
    const rawMain = localStorage.getItem(STORAGE_KEY);
    if (rawMain) {
      const parsed = JSON.parse(rawMain) as {
        company?: Partial<CompanyWorkspace>;
      };
      if (parsed?.company && parsed.company.id === cleanId) {
        return parsed.company;
      }
    }
  } catch {}
  return null;
}

interface ToastMessage {
  id: string;
  text: string;
  tone: 'success' | 'info' | 'warning';
}

interface HomeModuleSession {
  homeCompanyId: string;
  userId: string;
  email: string;
  name: string;
  role: UserRole;
  initials: string;
  avatarBg: string;
  allowedSections?: SectionId[];
  linkedCompanyIds: string[];
  passwordProtectedSections: SectionId[];
}

interface CrmContextValue {
  activeCompany: CompanyWorkspace;
  activeUser: TeamUser;
  activeSection: SectionId;
  setActiveSection: (section: SectionId) => void;
  configInitialTab: string | null;
  openConfigTab: (tabId: string) => void;
  clearConfigInitialTab: () => void;
  setActiveUserId: (userId: string) => void;
  updateActiveCompany: (
    updater: (company: CompanyWorkspace) => CompanyWorkspace,
    options?: { immediate?: boolean }
  ) => void;
  isAuthenticated: boolean;
  login: (emailOrName: string, pass: string) => boolean;
  logout: () => void;
  notifications: NotificationItem[];
  addNotification: (
    notif: Omit<NotificationItem, 'id' | 'read'>,
    opts?: { forceDesktopAlert?: boolean }
  ) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  browserNotifPermission: NotificationPermission | 'unsupported';
  enableBackgroundAlerts: () => Promise<NotificationPermission | 'unsupported'>;
  saveNotificationSettings: (prefs: {
    notifySound: boolean;
    notifyBrowser: boolean;
    notifyTransfer: boolean;
    notifyDailyEmail: boolean;
  }) => Promise<{ ok: boolean; permission: NotificationPermission | 'unsupported' }>;
  testAttentionAlert: () => Promise<void>;
  testMinimizedAlertDelayed: () => Promise<void>;
  selectedConversationId: string | null;
  setSelectedConversationId: (id: string | null) => void;
  draftInboxMessage: string;
  setDraftInboxMessage: (msg: string) => void;
  openConversationForContact: (contactId: string, prefillMessage?: string) => void;
  logAudit: (action: string, target: string) => void;
  toast: ToastMessage | null;
  showToast: (text: string, tone?: 'success' | 'info' | 'warning') => void;
  // Firebase Cloud Sync
  firebaseUser: FirebaseUser | null;
  authReady: boolean;
  cloudSyncStatus: 'local' | 'syncing' | 'synced';
  signInWithGoogle: () => Promise<void>;
  signOutGoogle: () => Promise<void>;
  syncActiveCompanyToCloud: () => Promise<void>;
  // JSON Backup & Restore
  exportBackupJson: (includeOperationalData?: boolean) => void;
  importBackupJson: (rawJson: string) => Promise<{ ok: boolean; message: string }>;
  // WhatsApp Contacts Sync
  waContactsCount: number;
  syncContactsFromWhatsApp: (
    forceServerResync?: boolean,
    connectionId?: string
  ) => Promise<{ added: number; total: number; error?: string }>;
  clearAndResyncContacts: (connectionId?: string) => Promise<{
    total: number;
    resynced: boolean;
    error?: string;
  }>;
  syncOldConversations: (connectionId?: string) => Promise<{
    ok: boolean;
    total?: number;
    importedMessages?: number;
    importedConversations?: number;
    requestedChats?: number;
    error?: string;
  }>;
  // Automated Follow-ups
  scheduleFollowUpOnServer: (
    item: FollowUpItem
  ) => Promise<{ ok: boolean; error?: string }>;
  cancelFollowUpOnServer: (id: string) => Promise<void>;
  sendFollowUpNow: (
    item: FollowUpItem
  ) => Promise<{ ok: boolean; error?: string }>;
  // Meta (Instagram & Facebook)
  metaStatus: MetaStatusResponse | null;
  refreshMetaStatus: () => Promise<void>;
  // Clean Data Reset
  resetAllDataToClean: () => void;
  // SaaS Multi-Tenant & Smart Login
  isSuperAdmin: boolean;
  saasCompanies: SaasCompanySummary[];
  refreshSaasCompanies: () => Promise<void>;
  saasSegments: SaasSegmentItem[];
  setSaasSegments: React.Dispatch<React.SetStateAction<SaasSegmentItem[]>>;
  refreshSaasSegments: () => Promise<void>;
  saveSaasCompany: (payload: {
    id?: string;
    name: string;
    cnpj: string;
    niche: CompanyNiche;
    hasScheduling?: boolean;
    enabledFeatures?: Partial<CompanyFeatureFlags>;
    status: SaasCompanyStatus;
    plan: SaasPlanId;
    monthlyPrice: number;
    maxUsers: number;
    expiresAt?: string;
    masterName: string;
    masterEmail: string;
    masterPassword?: string;
    masterLinkedCompanyIds?: string[];
  }) => Promise<{ ok: boolean; error?: string; company?: SaasCompanySummary }>;
  toggleSaasCompanyStatus: (
    companyId: string,
    nextStatus: SaasCompanyStatus
  ) => Promise<{ ok: boolean; error?: string }>;
  deleteSaasCompany: (companyId: string) => Promise<{ ok: boolean; error?: string }>;
  recoverableLocalCompanies: Array<{
    id: string;
    name: string;
    usersCount: number;
    sectorsCount: number;
    raw: CompanyWorkspace;
  }>;
  restoreCompanyFromLocalCache: (
    companyId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  switchActiveCompanyById: (companyId: string) => Promise<boolean>;
  homeCompanyId: string | null;
  accessibleLinkedCompanies: SaasCompanySummary[];
  unlockedProtectedSections: SectionId[];
  switchLinkedModuleWithPassword: (
    targetCompanyId: string,
    password: string
  ) => Promise<{ ok: boolean; error?: string }>;
  verifyMenuModulePassword: (
    sectionId: SectionId,
    password: string
  ) => Promise<{ ok: boolean; error?: string }>;
  activeSectorId: string;
  userSectors: Sector[];
  switchActiveSectorWithPassword: (
    targetSectorId: string,
    password: string
  ) => Promise<{ ok: boolean; error?: string }>;
  smartLogin: (
    emailOrName: string,
    pass: string
  ) => Promise<{ ok: boolean; blocked?: boolean; error?: string; companyName?: string }>;
  sendInternalMessage: (text: string, recipientId?: string, recipientName?: string) => void;
  markInternalMessagesAsRead: (partnerId?: string) => void;
  clearInternalConversation: (partnerId: string) => void;
}

const CrmContext = createContext<CrmContextValue | null>(null);

const LEGACY_TEST_USER_IDS = new Set(['usr-juliana', 'usr-carlos', 'usr-fernanda']);

const CANONICAL_USER_ID_BY_EMAIL: Record<string, string> = {
  'lazaro@lsguarato.com.br': 'usr-lazaro',
  'rita@lsguarato.com.br': 'usr-1796837660320',
  'ilania@lsguarato.com.br': 'usr-1796837797969',
  'jaqueline@lsguarato.com.br': 'usr-1796837833211',
  'alexandre@lsguarato.com.br': 'usr-1796837856357',
  'aline@lsguarato.com.br': 'usr-1796837880811',
  'luiz@lsguarato.com.br': 'usr-1796837908519',
  'tatiane@lsguarato.com.br': 'usr-1796837959059',
};

const OLD_USER_ID_TO_CANONICAL: Record<string, string> = {
  'usr-rita': 'usr-1796837660320',
  'usr-ilania': 'usr-1796837797969',
  'usr-jaqueline': 'usr-1796837833211',
  'usr-alexandre': 'usr-1796837856357',
  'usr-aline': 'usr-1796837880811',
  'usr-luiz': 'usr-1796837908519',
};

function formatPhoneFromContactId(contactId: string): string {
  let digits = contactId.replace(/\D/g, '');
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
  if (digits.startsWith('55') && digits.length === 13) {
    return `+55 ${digits.slice(2, 4)} ${digits.slice(4, 9)}-${digits.slice(9)}`;
  }
  if (digits.startsWith('55') && digits.length === 12) {
    return `+55 ${digits.slice(2, 4)} ${digits.slice(4, 8)}-${digits.slice(8)}`;
  }
  return digits ? `+${digits}` : 'Contato WhatsApp';
}

function scrubLegacyTestBrandText(text: string | undefined, companyName: string): string {
  if (!text) return '';
  return text
    .replace(/\/dedet[a-z]*\/2via/gi, '/2via')
    .replace(/dedet[a-z]*(\s+controle\s+de\s+pragas(\s+ltda)?)?/gi, companyName);
}

function scrubLegacyTestBrandWorkspace(ws: CompanyWorkspace): CompanyWorkspace {
  const safeName = ws.name || 'LAEMA - Soluções Digitais';
  return {
    ...ws,
    chatbot: ws.chatbot
      ? {
          ...ws.chatbot,
          welcomeMessage: scrubLegacyTestBrandText(ws.chatbot.welcomeMessage, safeName),
          options: Array.isArray(ws.chatbot.options)
            ? ws.chatbot.options.map((opt) => ({
                ...opt,
                replyText: scrubLegacyTestBrandText(opt.replyText, safeName),
              }))
            : ws.chatbot.options,
        }
      : ws.chatbot,
    quickReplies: Array.isArray(ws.quickReplies)
      ? ws.quickReplies.map((qr) => ({
          ...qr,
          content: scrubLegacyTestBrandText(qr.content, safeName),
        }))
      : ws.quickReplies,
    templates: Array.isArray(ws.templates)
      ? ws.templates.map((tpl) => ({
          ...tpl,
          content: scrubLegacyTestBrandText(tpl.content, safeName),
        }))
      : ws.templates,
    settings: ws.settings
      ? {
          ...ws.settings,
          boletoTemplateBefore: scrubLegacyTestBrandText(
            ws.settings.boletoTemplateBefore,
            safeName
          ),
          boletoTemplateOverdue: scrubLegacyTestBrandText(
            ws.settings.boletoTemplateOverdue,
            safeName
          ),
          followupTemplate: scrubLegacyTestBrandText(
            ws.settings.followupTemplate,
            safeName
          ),
        }
      : ws.settings,
  };
}

function upgradeToLSGuaratoWorkspace(rawComp: Partial<CompanyWorkspace>): CompanyWorkspace {
  // 0. Primary SaaS Owner Company: LAEMA - Soluções Digitais (id: 'laema')
  if (rawComp.id === 'laema') {
    const rawLaemaSectors = Array.isArray(rawComp.sectors) ? rawComp.sectors : [];
    const hasLeakedLsSectors = rawLaemaSectors.some(
      (s) =>
        s?.id === 'sec-fiscal' ||
        (s?.name || '').trim().toUpperCase() === 'FISCAL' ||
        (s?.description || '').toLowerCase().includes('laudos sanitários')
    );
    const laemaSectors =
      rawLaemaSectors.length > 0 && !hasLeakedLsSectors
        ? rawLaemaSectors
        : LAEMA_PRIMARY_COMPANY.sectors;

    const lsGuaratoKnownEmails = new Set(
      LS_GUARATO_COMPANY.users.map((u) => (u.email || '').trim().toLowerCase())
    );
    const lsGuaratoKnownIds = new Set(LS_GUARATO_COMPANY.users.map((u) => u.id));

    const rawLaemaUsers = Array.isArray(rawComp.users) ? rawComp.users : [];
    const dedupedLaemaUsers: TeamUser[] = [];
    const seenLaemaKeys = new Set<string>();
    for (const u of rawLaemaUsers) {
      if (!u || !u.id) continue;
      const emailLower = (u.email || '').trim().toLowerCase();
      if (
        emailLower.endsWith('@lsguarato.com.br') ||
        (emailLower && lsGuaratoKnownEmails.has(emailLower)) ||
        lsGuaratoKnownIds.has(u.id)
      ) {
        continue;
      }
      const key = emailLower || u.id;
      if (seenLaemaKeys.has(key)) continue;
      seenLaemaKeys.add(key);
      dedupedLaemaUsers.push(u);
    }

    const hasLaemaMaster = dedupedLaemaUsers.some(
      (u) => (u.email || '').trim().toLowerCase() === 'lazaro@laemasolucoes.com.br'
    );
    const validLaemaSectorIds = new Set(laemaSectors.map((s) => s.id));
    const mergedLaemaUsers: TeamUser[] = (
      hasLaemaMaster
        ? dedupedLaemaUsers
        : [LAEMA_PRIMARY_COMPANY.users[0], ...dedupedLaemaUsers]
    ).map((u) => {
      const validUserSectors = Array.isArray(u.sectorIds)
        ? u.sectorIds.filter((sid) => validLaemaSectorIds.has(sid))
        : [];
      const emailLower = (u.email || '').trim().toLowerCase();
      const currentRev = typeof u.passwordSyncRev === 'number' ? u.passwordSyncRev : 0;
      const shouldResetLaemaMasterPass =
        emailLower === 'lazaro@laemasolucoes.com.br' &&
        currentRev < LAEMA_MASTER_PASS_REV;
      return {
        ...u,
        password: shouldResetLaemaMasterPass ? 'admlsg*30*' : u.password,
        passwordSyncRev: shouldResetLaemaMasterPass
          ? LAEMA_MASTER_PASS_REV
          : u.passwordSyncRev,
        sectorIds:
          u.role === 'master'
            ? laemaSectors.map((s) => s.id)
            : validUserSectors.length > 0
            ? validUserSectors
            : [laemaSectors[0].id],
        allowedSections:
          u.role === 'master'
            ? DEFAULT_MASTER_SECTIONS
            : u.allowedSections && u.allowedSections.length > 0
            ? u.allowedSections
            : DEFAULT_ATENDENTE_SECTIONS,
      };
    });

    const cleanedLaemaCnpj =
      (rawComp.cnpj || '').trim() === LS_GUARATO_COMPANY.cnpj
        ? ''
        : rawComp.cnpj ?? LAEMA_PRIMARY_COMPANY.cnpj;

    return scrubLegacyTestBrandWorkspace({
      ...LAEMA_PRIMARY_COMPANY,
      ...rawComp,
      id: 'laema',
      name:
        !rawComp.name ||
        rawComp.name.trim().toLowerCase().startsWith('ls guarato') ||
        rawComp.name.trim().toLowerCase() === 'laema – produtos e serviços digitais'
          ? LAEMA_PRIMARY_COMPANY.name
          : rawComp.name,
      cnpj: cleanedLaemaCnpj,
      sectors: laemaSectors,
      users: sortUsersAlphabetically(mergedLaemaUsers),
      contacts: Array.isArray(rawComp.contacts) ? rawComp.contacts : [],
      conversations: deduplicateConversationsAndMessages(
        Array.isArray(rawComp.conversations) ? rawComp.conversations : [],
        Array.isArray(rawComp.contacts) ? rawComp.contacts : []
      ),
      followups: Array.isArray(rawComp.followups) ? rawComp.followups : [],
      deals: Array.isArray(rawComp.deals) ? rawComp.deals : [],
      invoices: Array.isArray(rawComp.invoices) ? rawComp.invoices : [],
      auditLogs: Array.isArray(rawComp.auditLogs) ? rawComp.auditLogs : [],
      dailyAttendances: Array.isArray(rawComp.dailyAttendances)
        ? rawComp.dailyAttendances
        : [],
      internalMessages: Array.isArray(rawComp.internalMessages)
        ? rawComp.internalMessages
        : [],
      businessHours: rawComp.businessHours || LAEMA_PRIMARY_COMPANY.businessHours,
      chatbot: rawComp.chatbot || LAEMA_PRIMARY_COMPANY.chatbot,
      settings: rawComp.settings
        ? { ...LAEMA_PRIMARY_COMPANY.settings, ...rawComp.settings }
        : LAEMA_PRIMARY_COMPANY.settings,
      closingReasons:
        Array.isArray(rawComp.closingReasons) && rawComp.closingReasons.length > 0
          ? rawComp.closingReasons
          : DEFAULT_CLOSING_REASONS,
      disabledSections: [],
      contactsResetEpoch: Math.max(rawComp.contactsResetEpoch || 0, 3),
    });
  }

  // Multi-Tenant Client Company Isolation (other than 'ls_guarato' which is LS Guarato LTDA):
  const isLsGuaratoId = !rawComp.id || rawComp.id === 'ls_guarato' || /^dedet/i.test(rawComp.id);
  if (!isLsGuaratoId && rawComp.id) {
    const clientSectors =
      Array.isArray(rawComp.sectors) && rawComp.sectors.length > 0
        ? rawComp.sectors
        : [
            {
              id: 'sec-comercial',
              name: 'Comercial',
              color: '#6D28D9',
              description: 'Vendas, orçamentos e novos clientes.',
              hours: 'Seg a Sex, 08:00 – 18:00',
            },
            {
              id: 'sec-financeiro',
              name: 'Financeiro',
              color: '#059669',
              description: 'Boletos, 2ª via, notas fiscais e cobranças.',
              hours: 'Seg a Sex, 08:00 – 18:00',
            },
            {
              id: 'sec-suporte',
              name: 'Suporte / Atendimento',
              color: '#0284C7',
              description: 'Dúvidas gerais e acompanhamento de clientes.',
              hours: 'Seg a Sex, 08:00 – 18:00',
            },
          ];

    const clientMasterSections = DEFAULT_MASTER_SECTIONS.filter(
      (s) => s !== 'redes_sociais'
    );

    const clientUsers: TeamUser[] = (
      Array.isArray(rawComp.users) && rawComp.users.length > 0
        ? rawComp.users
        : ([
            {
              id: `usr-master-${rawComp.id}`,
              name: 'Administrador',
              email: rawComp.saasMasterEmail || `admin@${rawComp.id}.com.br`,
              password: '123456',
              role: 'master',
              sectorIds: clientSectors.map((s) => s.id),
              status: 'online',
              initials: 'AD',
              avatarBg: '#6D28D9',
              allowedSections: clientMasterSections,
            },
          ] as TeamUser[])
    ).map((u) => ({
      ...u,
      sectorIds:
        u.role === 'master'
          ? clientSectors.map((s) => s.id)
          : Array.isArray(u.sectorIds) && u.sectorIds.length > 0
          ? u.sectorIds
          : [clientSectors[0].id],
      allowedSections:
        u.role === 'master'
          ? clientMasterSections
          : u.allowedSections && u.allowedSections.length > 0
          ? u.allowedSections.filter((s) => s !== 'redes_sociais')
          : DEFAULT_ATENDENTE_SECTIONS,
    }));

    return scrubLegacyTestBrandWorkspace({
      ...LS_GUARATO_COMPANY,
      ...rawComp,
      id: rawComp.id,
      name: rawComp.name || 'Empresa Cliente',
      cnpj: rawComp.cnpj ?? '',
      sectors: clientSectors,
      users: sortUsersAlphabetically(clientUsers),
      contacts: Array.isArray(rawComp.contacts) ? rawComp.contacts : [],
      conversations: deduplicateConversationsAndMessages(
        Array.isArray(rawComp.conversations) ? rawComp.conversations : [],
        Array.isArray(rawComp.contacts) ? rawComp.contacts : []
      ),
      followups: Array.isArray(rawComp.followups) ? rawComp.followups : [],
      deals: Array.isArray(rawComp.deals) ? rawComp.deals : [],
      invoices: Array.isArray(rawComp.invoices) ? rawComp.invoices : [],
      auditLogs: Array.isArray(rawComp.auditLogs) ? rawComp.auditLogs : [],
      dailyAttendances: Array.isArray(rawComp.dailyAttendances)
        ? rawComp.dailyAttendances
        : [],
      internalMessages: Array.isArray(rawComp.internalMessages)
        ? rawComp.internalMessages
        : [],
      businessHours: rawComp.businessHours || LS_GUARATO_COMPANY.businessHours,
      chatbot: rawComp.chatbot || LS_GUARATO_COMPANY.chatbot,
      settings: rawComp.settings
        ? { ...LS_GUARATO_COMPANY.settings, ...rawComp.settings }
        : LS_GUARATO_COMPANY.settings,
      closingReasons:
        Array.isArray(rawComp.closingReasons) && rawComp.closingReasons.length > 0
          ? rawComp.closingReasons
          : DEFAULT_CLOSING_REASONS,
      disabledSections: rawComp.disabledSections || ['redes_sociais'],
      contactsResetEpoch: Math.max(rawComp.contactsResetEpoch || 0, 3),
    });
  }

  // Client Company 'ls_guarato': LS Guarato LTDA
  // 1. Normalize sectors: unify any duplicate FISCAL sector (like sec-1796837591133) into sec-fiscal
  const rawSectors = Array.isArray(rawComp.sectors) && rawComp.sectors.length > 0
    ? rawComp.sectors
    : LS_GUARATO_COMPANY.sectors;

  const baseSectors = [...LS_GUARATO_COMPANY.sectors];
  const sectorIdRemap = new Map<string, string>();
  sectorIdRemap.set('sec-1796837591133', 'sec-fiscal');

  for (const s of rawSectors) {
    if (!s || !s.id) continue;
    const nameUpper = (s.name || '').trim().toUpperCase();
    if (nameUpper === 'FISCAL' || s.id === 'sec-fiscal' || s.id.includes('fiscal')) {
      if (s.id !== 'sec-fiscal') {
        sectorIdRemap.set(s.id, 'sec-fiscal');
      }
      baseSectors[0] = {
        ...baseSectors[0],
        ...s,
        id: 'sec-fiscal',
        name: 'FISCAL',
      };
    } else if (s.id === 'sec-comercial' || s.id === 'sec-tecnico' || s.id === 'sec-financeiro') {
      // Apenas setores antigos do template padrão são mapeados para fiscal
      sectorIdRemap.set(s.id, 'sec-fiscal');
    } else {
      // Setores reais criados pelo usuário (RH, E-commerce, etc.) são preservados integralmente
      if (!baseSectors.some((b) => b.id === s.id)) {
        baseSectors.push(s);
      }
    }
  }

  const validSectorIds = new Set(baseSectors.map((s) => s.id));
  const normalizeSectorId = (secId?: string): string => {
    if (!secId) return 'sec-fiscal';
    if (sectorIdRemap.has(secId)) return sectorIdRemap.get(secId)!;
    if (validSectorIds.has(secId)) return secId;
    return 'sec-fiscal';
  };

  // 2. Deduplicate users by email / name and normalize their IDs & sectorIds
  const rawUsers = Array.isArray(rawComp.users) ? rawComp.users : [];
  const cleanedUsers = rawUsers.filter(
    (u) => u && u.id && !LEGACY_TEST_USER_IDS.has(u.id)
  );

  const userByEmailMap = new Map<string, TeamUser>();
  for (const u of cleanedUsers) {
    const emailKey = (u.email || u.name || u.id).trim().toLowerCase();
    const canonicalId =
      CANONICAL_USER_ID_BY_EMAIL[emailKey] ||
      OLD_USER_ID_TO_CANONICAL[u.id] ||
      u.id;
    const normalizedUser: TeamUser = {
      ...u,
      id: canonicalId,
    };
    const existing = userByEmailMap.get(emailKey);
    if (!existing) {
      userByEmailMap.set(emailKey, normalizedUser);
    } else {
      // Prefer the entry that has a custom password (not '123456')
      const preferNew =
        normalizedUser.password &&
        normalizedUser.password !== '123456' &&
        (!existing.password || existing.password === '123456');
      userByEmailMap.set(emailKey, preferNew ? normalizedUser : existing);
    }
  }

  // Ensure all 8 core LS Guarato team members exist
  for (const seedUser of LS_GUARATO_COMPANY.users) {
    const emailKey = seedUser.email.trim().toLowerCase();
    const existing = userByEmailMap.get(emailKey);
    if (existing) {
      userByEmailMap.set(emailKey, {
        ...seedUser,
        ...existing,
        id: seedUser.id,
        email: seedUser.email,
        password:
          existing.password && existing.password !== '123456'
            ? existing.password
            : seedUser.password,
        role: seedUser.id === 'usr-lazaro' ? 'master' : existing.role || seedUser.role,
      });
    } else {
      userByEmailMap.set(emailKey, seedUser);
    }
  }

  const lsGuaratoMasterSections = DEFAULT_MASTER_SECTIONS.filter(
    (s) => s !== 'redes_sociais'
  );

  const normalizedUsers = Array.from(userByEmailMap.values()).map((u) => {
    const mappedSectors =
      u.role === 'master'
        ? baseSectors.map((s) => s.id)
        : Array.from(
            new Set(
              (Array.isArray(u.sectorIds) && u.sectorIds.length > 0
                ? u.sectorIds
                : ['sec-fiscal']
              ).map(normalizeSectorId)
            )
          );

    return {
      ...u,
      sectorIds: mappedSectors,
      allowedSections:
        u.role === 'master'
          ? lsGuaratoMasterSections
          : u.allowedSections && u.allowedSections.length > 0
          ? u.allowedSections.filter((s) => s !== 'redes_sociais')
          : DEFAULT_ATENDENTE_SECTIONS,
    };
  });

  const validUserIds = new Set(normalizedUsers.map((u) => u.id));
  const normalizeUserId = (uid?: string, preserveUnknown = false): string => {
    if (!uid || LEGACY_TEST_USER_IDS.has(uid)) return '';
    if (OLD_USER_ID_TO_CANONICAL[uid]) return OLD_USER_ID_TO_CANONICAL[uid];
    if (validUserIds.has(uid)) return uid;
    // Preserve valid cross-company linked users (e.g. LAEMA master/admin operating LS Guarato)
    // when they have actively claimed or been assigned a conversation.
    return preserveUnknown ? uid : '';
  };

  // 3. Normalize contacts first so we can match conversations by phone number
  const needsContactZeroing =
    !rawComp.contactsResetEpoch || rawComp.contactsResetEpoch < 2;
  const needsConversationRepair =
    !rawComp.contactsResetEpoch || rawComp.contactsResetEpoch < 3;

  const baseContacts: Contact[] = (
    needsContactZeroing
      ? []
      : Array.isArray(rawComp.contacts)
      ? [...rawComp.contacts]
      : []
  ).map((ct) => {
    const rawDigits = (ct.phone || '').replace(/\D/g, '');
    if (
      rawDigits.startsWith('55') &&
      rawDigits.length === 12 &&
      /^[6-9]$/.test(rawDigits[4])
    ) {
      const fixedPhone = formatPhoneFromContactId(rawDigits);
      return {
        ...ct,
        phone: fixedPhone,
        name: ct.name === ct.phone ? fixedPhone : ct.name,
      };
    }
    return ct;
  });

  const mergeMessages = (
    msgsA: Conversation['messages'] = [],
    msgsB: Conversation['messages'] = []
  ): Conversation['messages'] => {
    const indexById = new Map<string, number>();
    const out: Conversation['messages'] = [];
    for (const m of [...msgsA, ...msgsB]) {
      if (!m || !m.id) continue;
      const existingIdx = indexById.get(m.id);
      if (existingIdx !== undefined) {
        out[existingIdx] = mergeSingleMessagePair(out[existingIdx], m);
        continue;
      }
      indexById.set(m.id, out.length);
      out.push(m);
    }
    return out;
  };

  // 4. Normalize conversations (fix sectorIds, assigneeIds, reopen legacy test-closed ones, and merge duplicates by phone)
  const rawConversations = Array.isArray(rawComp.conversations)
    ? rawComp.conversations
    : [];

  const mappedConversations: Conversation[] = rawConversations.map((conv) => {
    const hadLegacyAssignee = Boolean(
      conv.assigneeId && LEGACY_TEST_USER_IDS.has(conv.assigneeId)
    );
    const isLegitimatelyLocked =
      Boolean(conv.claimedByAssignee) ||
      (conv.transfersCount || 0) > 0 ||
      conv.aiTriageStatus === 'assumido_humano';
    const normAssignee = normalizeUserId(
      conv.assigneeId,
      isLegitimatelyLocked || conv.status === 'finalizada'
    );
    const assignedUser = normalizedUsers.find((u) => u.id === normAssignee);
    let normSector = normalizeSectorId(conv.sectorId || 'sec-comercial');
    if (
      assignedUser &&
      assignedUser.role !== 'master' &&
      assignedUser.sectorIds.length > 0 &&
      !assignedUser.sectorIds.includes(normSector)
    ) {
      normSector = assignedUser.sectorIds[0];
    }

    return {
      ...conv,
      sectorId: normSector,
      assigneeId:
        conv.status === 'finalizada' || isLegitimatelyLocked ? normAssignee : '',
      status: conv.status,
      unanswered: conv.unanswered,
    };
  });

  // Ensure every conversation has a contact record in baseContacts
  for (const conv of mappedConversations) {
    if (!conv.contactId) continue;
    if (!baseContacts.some((c) => c.id === conv.contactId)) {
      const formattedPhone = formatPhoneFromContactId(conv.contactId);
      const digits = conv.contactId.replace(/\D/g, '');
      baseContacts.push({
        id: conv.contactId,
        name: formattedPhone,
        phone: formattedPhone,
        address: 'Contato via WhatsApp',
        nicheValue: 'Atendimento WhatsApp',
        propertyType: 'WhatsApp',
        tags: ['WhatsApp'],
        assigneeId: conv.assigneeId || '',
        notes: '',
        whatsappJid: digits ? `${digits}@s.whatsapp.net` : undefined,
        source: 'whatsapp',
        createdAt: 'Hoje',
      });
    }
  }

  // Deduplicate conversations by line + phone/contactId and clean duplicate message echoes
  const normalizedConversations = deduplicateConversationsAndMessages(
    mappedConversations,
    baseContacts
  );

  const isLegacyName =
    !rawComp.name ||
    /dedet/i.test(rawComp.name) ||
    rawComp.name.trim() === '';

  const normalizedTransferAlert = rawComp.pendingTransferAlert
    ? {
        ...rawComp.pendingTransferAlert,
        userId:
          normalizeUserId(rawComp.pendingTransferAlert.userId) ||
          rawComp.pendingTransferAlert.userId,
      }
    : undefined;

  return scrubLegacyTestBrandWorkspace({
    ...LS_GUARATO_COMPANY,
    ...rawComp,
    id: 'ls_guarato',
    name: isLegacyName ? LS_GUARATO_COMPANY.name : rawComp.name!,
    sectors: baseSectors,
    users: sortUsersAlphabetically(normalizedUsers),
      contacts: baseContacts,
      conversations: normalizedConversations,
      internalMessages: Array.isArray(rawComp.internalMessages)
        ? rawComp.internalMessages
        : [],
      pendingTransferAlert: normalizedTransferAlert,
    contactsResetEpoch: Math.max(rawComp.contactsResetEpoch || 0, 3),
    businessHours: rawComp.businessHours || LS_GUARATO_COMPANY.businessHours,
    chatbot: rawComp.chatbot || LS_GUARATO_COMPANY.chatbot,
    settings: rawComp.settings
      ? { ...LS_GUARATO_COMPANY.settings, ...rawComp.settings }
      : LS_GUARATO_COMPANY.settings,
    closingReasons:
      Array.isArray(rawComp.closingReasons) && rawComp.closingReasons.length > 0
        ? rawComp.closingReasons
        : DEFAULT_CLOSING_REASONS,
    disabledSections: ['redes_sociais'],
  });
}

function isDefaultSeedConfig(cfg: Partial<CompanyWorkspace> | null | undefined): boolean {
  if (!cfg) return true;
  const sameCnpj = !cfg.cnpj || cfg.cnpj === INITIAL_COMPANY.cnpj;
  const noLogo = !cfg.logoUrl || cfg.logoUrl.trim() === '';
  const sameWelcome =
    !cfg.chatbot?.welcomeMessage ||
    cfg.chatbot.welcomeMessage === INITIAL_COMPANY.chatbot.welcomeMessage;
  const sameOutHours =
    !cfg.businessHours?.outOfHoursMessage ||
    cfg.businessHours.outOfHoursMessage === INITIAL_COMPANY.businessHours.outOfHoursMessage;
  const noCustomLabels =
    !cfg.customMenuLabels || Object.keys(cfg.customMenuLabels).length === 0;
  const sameFunnelCols =
    !Array.isArray(cfg.funnelColumns) ||
    (cfg.funnelColumns.length === INITIAL_COMPANY.funnelColumns.length &&
      cfg.funnelColumns.every((c, i) => c.title === INITIAL_COMPANY.funnelColumns[i]?.title));
  return (
    sameCnpj &&
    noLogo &&
    sameWelcome &&
    sameOutHours &&
    noCustomLabels &&
    sameFunnelCols
  );
}

function loadInitialState(): {
  company: CompanyWorkspace;
  activeUserId: string;
  notifications: NotificationItem[];
  configUpdatedAt: number;
  workspaceUpdatedAt: number;
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
  saasAdminToken: string | null;
  homeSession: HomeModuleSession | null;
  activeSection: SectionId;
} {
  const persistedAuth = loadPersistedAuthSession();
  let parsedCompany: Partial<CompanyWorkspace> | null = null;
  let parsedActiveUserId = INITIAL_COMPANY.users[0].id;
  let parsedNotifications = INITIAL_NOTIFICATIONS;
  let configUpdatedAt = 0;
  let workspaceUpdatedAt = 0;

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.company) {
        parsedCompany = parsed.company;
        parsedActiveUserId = parsed.activeUserId || parsedActiveUserId;
        parsedNotifications = parsed.notifications || INITIAL_NOTIFICATIONS;
        configUpdatedAt = Number(parsed.configUpdatedAt) || 0;
        workspaceUpdatedAt = Number(parsed.workspaceUpdatedAt) || 0;
      }
    }
  } catch {
    // Ignore parse error on full workspace
  }

  // If an authenticated session points to a different company than STORAGE_KEY (e.g. instant F5 after login/switch),
  // prefer that company's dedicated browser cache or create a clean shell so PostgreSQL sync hydrates it immediately.
  if (persistedAuth?.authenticated && persistedAuth.companyId) {
    if (!parsedCompany || parsedCompany.id !== persistedAuth.companyId) {
      const cachedTarget = loadCachedCompanyFromBrowser(persistedAuth.companyId);
      if (cachedTarget) {
        parsedCompany = cachedTarget;
      } else if (persistedAuth.companyId === INITIAL_COMPANY.id) {
        parsedCompany = INITIAL_COMPANY;
        configUpdatedAt = 0;
        workspaceUpdatedAt = 0;
      } else {
        const fallbackUser: TeamUser = persistedAuth.homeSession
          ? {
              id: persistedAuth.homeSession.userId,
              name: persistedAuth.homeSession.name,
              email: persistedAuth.homeSession.email,
              role: persistedAuth.homeSession.role,
              sectorIds: ['sec-comercial'],
              status: 'online',
              initials: persistedAuth.homeSession.initials,
              avatarBg: persistedAuth.homeSession.avatarBg,
              allowedSections: persistedAuth.homeSession.allowedSections,
              linkedCompanyIds: persistedAuth.homeSession.linkedCompanyIds,
              passwordProtectedSections:
                persistedAuth.homeSession.passwordProtectedSections,
            }
          : {
              ...INITIAL_COMPANY.users[0],
              id: persistedAuth.userId || `usr-master-${persistedAuth.companyId}`,
            };
        parsedCompany = {
          ...INITIAL_COMPANY,
          id: persistedAuth.companyId,
          contacts: [],
          conversations: [],
          users: [fallbackUser],
        };
        configUpdatedAt = 0;
        workspaceUpdatedAt = 0;
      }
    }
    if (persistedAuth.userId) {
      parsedActiveUserId = persistedAuth.userId;
    }
  }

  try {
    const rawCfgBackup = localStorage.getItem(CONFIG_BACKUP_STORAGE_KEY);
    if (rawCfgBackup) {
      const parsedCfg = JSON.parse(rawCfgBackup) as {
        companyId?: string;
        config?: Partial<CompanyWorkspace>;
        updatedAt?: number;
      };
      if (parsedCfg && parsedCfg.config && typeof parsedCfg.config === 'object') {
        const cfgTs = Number(parsedCfg.updatedAt) || 0;
        const sameCompany =
          Boolean(parsedCfg.companyId) &&
          Boolean(parsedCompany?.id) &&
          parsedCfg.companyId === parsedCompany?.id;
        if (sameCompany && cfgTs >= configUpdatedAt) {
          parsedCompany = {
            ...(parsedCompany || INITIAL_COMPANY),
            ...parsedCfg.config,
          };
          configUpdatedAt = Math.max(configUpdatedAt, cfgTs);
        }
      }
    }
  } catch {
    // Ignore parse error on config backup
  }

  let restoredSection: SectionId = 'painel';
  if (persistedAuth?.authenticated) {
    const candidate = persistedAuth.activeSection;
    const isProtected = Boolean(
      persistedAuth.homeSession?.passwordProtectedSections?.includes(candidate)
    );
    const isBlockedSuperAdminRoute =
      candidate === 'redes_sociais' &&
      (persistedAuth.companyId !== 'laema' || !persistedAuth.isSuperAdmin);
    if (VALID_SECTION_IDS.has(candidate) && !isProtected && !isBlockedSuperAdminRoute) {
      restoredSection = candidate;
    }
  }

  if (parsedCompany) {
    const upgradedCompany = upgradeToLSGuaratoWorkspace(parsedCompany);
    const mappedActiveId =
      OLD_USER_ID_TO_CANONICAL[parsedActiveUserId] || parsedActiveUserId;
    const validUserId = upgradedCompany.users.some((u) => u.id === mappedActiveId)
      ? mappedActiveId
      : upgradedCompany.users[0]?.id || 'usr-lazaro';

    // If user already customized the company in localStorage even before timestamps were tracked, assign a protective timestamp
    if (configUpdatedAt === 0 && !isDefaultSeedConfig(upgradedCompany)) {
      configUpdatedAt = Date.now() - 10_000;
    }

    return {
      company: upgradedCompany,
      activeUserId: validUserId,
      notifications: parsedNotifications,
      configUpdatedAt,
      workspaceUpdatedAt,
      isAuthenticated: Boolean(persistedAuth?.authenticated),
      isSuperAdmin: Boolean(persistedAuth?.authenticated && persistedAuth.isSuperAdmin),
      saasAdminToken: persistedAuth?.authenticated ? persistedAuth.saasAdminToken : null,
      homeSession: persistedAuth?.authenticated ? persistedAuth.homeSession : null,
      activeSection: restoredSection,
    };
  }

  return {
    company: INITIAL_COMPANY,
    activeUserId: INITIAL_COMPANY.users[0].id,
    notifications: INITIAL_NOTIFICATIONS,
    configUpdatedAt: 0,
    workspaceUpdatedAt: 0,
    isAuthenticated: Boolean(persistedAuth?.authenticated),
    isSuperAdmin: Boolean(persistedAuth?.authenticated && persistedAuth.isSuperAdmin),
    saasAdminToken: persistedAuth?.authenticated ? persistedAuth.saasAdminToken : null,
    homeSession: persistedAuth?.authenticated ? persistedAuth.homeSession : null,
    activeSection: restoredSection,
  };
}

export const CrmProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initial = useMemo(() => loadInitialState(), []);
  const [activeCompany, setActiveCompany] = useState<CompanyWorkspace>(initial.company);
  const [activeUserId, setActiveUserIdState] = useState<string>(initial.activeUserId);
  const [activeSection, setActiveSectionState] = useState<SectionId>(initial.activeSection);
  const [configInitialTab, setConfigInitialTab] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>(
    initial.notifications
  );
  const [browserNotifPermission, setBrowserNotifPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() => getBrowserNotificationPermission());
  const [isAppInBackground, setIsAppInBackground] = useState<boolean>(() =>
    isAppMinimizedOrBackground()
  );
  const [hasUnseenBackgroundAlert, setHasUnseenBackgroundAlert] =
    useState<boolean>(false);
  const [latestBackgroundTitle, setLatestBackgroundTitle] =
    useState<string>('Nova mensagem!');
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [draftInboxMessage, setDraftInboxMessage] = useState<string>('');
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(initial.isAuthenticated);
  const [isSuperAdmin, setIsSuperAdmin] = useState<boolean>(initial.isSuperAdmin);
  const [saasCompanies, setSaasCompanies] = useState<SaasCompanySummary[]>(() => {
    if (!initial.isSuperAdmin) return [];
    try {
      const raw = localStorage.getItem('laema_saas_companies_cache_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as SaasCompanySummary[];
      }
    } catch {}
    return [];
  });
  const [saasSegments, setSaasSegments] = useState<SaasSegmentItem[]>(DEFAULT_SAAS_SEGMENTS);
  const [homeSession, setHomeSession] = useState<HomeModuleSession | null>(initial.homeSession);
  const [unlockedProtectedSections, setUnlockedProtectedSections] = useState<SectionId[]>([]);
  const [activeSectorId, setActiveSectorId] = useState<string>('');
  const saasAdminTokenRef = useRef<string | null>(initial.saasAdminToken);

  const getSaasAdminHeaders = (includeJson = false): Record<string, string> => {
    const headers: Record<string, string> = {
      'X-Requested-With': 'LaemaCRM',
    };
    if (includeJson) {
      headers['Content-Type'] = 'application/json';
    }
    if (saasAdminTokenRef.current) {
      headers['Authorization'] = `Bearer ${saasAdminTokenRef.current}`;
    }
    return headers;
  };

  // Keep WhatsApp and Meta API clients pointed at the currently active company's isolated instances
  useEffect(() => {
    const cid = activeCompany.id || 'laema';
    setActiveWhatsAppCompanyId(cid);
    setActiveMetaCompanyId(cid);
    lastMetaIncomingTsRef.current = 0;
    seenMetaIdsRef.current.clear();
  }, [activeCompany.id]);

  const refreshSaasSegments = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch('/api/saas/segments', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        segments?: SaasSegmentItem[];
      };
      if (Array.isArray(data.segments) && data.segments.length > 0) {
        setSaasSegments(data.segments);
      }
    } catch {
      // Ignore transient fetch error
    }
  }, []);

  const refreshSaasCompanies = useCallback(
    async (tokenOverride?: string | null): Promise<void> => {
      const token =
        tokenOverride !== undefined ? tokenOverride : saasAdminTokenRef.current;
      if (!token) {
        setSaasCompanies([]);
        try {
          localStorage.removeItem('laema_saas_companies_cache_v1');
        } catch {}
        return;
      }
      try {
        const res = await fetch('/api/saas/companies', {
          cache: 'no-store',
          headers: {
            'X-Requested-With': 'LaemaCRM',
            Authorization: `Bearer ${token}`,
          },
        });
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) {
            setSaasCompanies([]);
            try {
              localStorage.removeItem('laema_saas_companies_cache_v1');
            } catch {}
          }
          return;
        }
        const data = (await res.json()) as {
          ok?: boolean;
          companies?: SaasCompanySummary[];
        };
        if (Array.isArray(data.companies)) {
          setSaasCompanies(data.companies);
          try {
            localStorage.setItem(
              'laema_saas_companies_cache_v1',
              JSON.stringify(data.companies)
            );
          } catch {}
        }
      } catch {
        // Ignore transient fetch error (keep cached company list available)
      }
    },
    []
  );

  useEffect(() => {
    void refreshSaasSegments();
    if (initial.isAuthenticated && initial.isSuperAdmin && initial.saasAdminToken) {
      void refreshSaasCompanies(initial.saasAdminToken);
    }
  }, []);

  useEffect(() => {
    if (!isAuthenticated) {
      clearPersistedAuthSession();
      return;
    }
    savePersistedAuthSession({
      authenticated: true,
      companyId: activeCompany.id || 'laema',
      userId: activeUserId,
      activeSection,
      isSuperAdmin,
      saasAdminToken: saasAdminTokenRef.current,
      homeSession,
      savedAt: Date.now(),
    });
  }, [
    isAuthenticated,
    activeCompany.id,
    activeUserId,
    activeSection,
    isSuperAdmin,
    homeSession,
  ]);

  const switchActiveCompanyById = async (targetCompanyId: string): Promise<boolean> => {
    const isLaemaMasterSession = Boolean(
      isSuperAdmin ||
        (homeSession?.homeCompanyId === 'laema' && homeSession?.role === 'master')
    );
    if (!isLaemaMasterSession) {
      return false;
    }
    const cleanId = (targetCompanyId || 'laema').trim();
    if (!saasAdminTokenRef.current && cleanId !== 'laema') {
      showToast(
        'Sessão de administrador expirada. Faça login novamente na LAEMA para alternar entre empresas.',
        'warning'
      );
      return false;
    }
    try {
      setActiveWhatsAppCompanyId(cleanId);
      const res = await fetch(
        `/api/workspace?companyId=${encodeURIComponent(cleanId)}`,
        { cache: 'no-store' }
      );
      if (!res.ok) return false;
      const data = await res.json();
      const loadedRaw = (data.workspace || data.config) as Partial<CompanyWorkspace> | null;
      const summary = saasCompanies.find((c) => c.id === cleanId);

      const baseComp = upgradeToLSGuaratoWorkspace(
        loadedRaw && typeof loadedRaw === 'object'
          ? { ...loadedRaw, id: cleanId }
          : {
              ...INITIAL_COMPANY,
              id: cleanId,
              name: summary?.name || (cleanId === 'laema' ? 'LAEMA - Soluções Digitais' : 'Empresa Cliente'),
              cnpj: summary?.cnpj || '',
              niche: summary?.niche || 'outro',
              contacts: [],
              conversations: [],
              users: [
                {
                  id: `usr-master-${cleanId}`,
                  name: summary?.masterName || 'Administrador',
                  email: summary?.masterEmail || `admin@${cleanId}.com.br`,
                  password: '123456',
                  role: 'master',
                  sectorIds: ['sec-comercial'],
                  status: 'online',
                  initials: 'AD',
                  avatarBg: '#6D28D9',
                  allowedSections: DEFAULT_MASTER_SECTIONS.filter(
                    (s) => s !== 'redes_sociais'
                  ),
                },
              ],
            }
      );

      const { workspace: nextComp, restoredFromLocal } =
        mergeServerWorkspaceWithLocalBackup(
          baseComp,
          activeCompanyRef.current.id === cleanId
            ? activeCompanyRef.current
            : loadCachedCompanyFromBrowser(cleanId)
        );

      // When returning to LAEMA, restore the original LAEMA Master user from homeSession
      const masterUser =
        cleanId === 'laema' && homeSession?.homeCompanyId === 'laema'
          ? nextComp.users.find(
              (u) =>
                u.id === homeSession.userId ||
                u.email.toLowerCase() === (homeSession.email || '').toLowerCase()
            ) ||
            nextComp.users.find((u) => u.role === 'master') ||
            nextComp.users[0]
          : nextComp.users.find((u) => u.role === 'master') || nextComp.users[0];

      const nowTs = Number(data.updatedAt) || Date.now();
      lastRemoteUpdatedAtRef.current = nowTs;
      lastAppliedServerTsRef.current = nowTs;
      lastAppliedConfigTsRef.current = Number(data.configUpdatedAt) || nowTs;
      lastSavedConfigJsonRef.current = JSON.stringify(extractCompanyConfig(nextComp));
      lastSavedOperationalJsonRef.current = extractOperationalFingerprint(baseComp);
      hasPendingLocalConfigEditRef.current = false;
      hasPendingLocalWorkspaceEditRef.current = restoredFromLocal;
      isApplyingRemoteRef.current = !restoredFromLocal;
      lastIncomingTsRef.current = 0;
      seenIncomingIdsRef.current.clear();
      lastAutoSyncedContactsCountRef.current = -1;

      setActiveCompany(nextComp);
      activeCompanyRef.current = nextComp;
      const nextActiveUserId = masterUser ? masterUser.id : activeUserId;
      if (masterUser) {
        setActiveUserIdState(masterUser.id);
      }
      // Reset active sector/module cleanly for the target company so filters from the previous company don't hide chats
      if (masterUser?.role === 'master' && (nextComp.sectors?.length || 0) > 1) {
        setActiveSectorId('todos');
      } else {
        setActiveSectorId(nextComp.sectors?.[0]?.id || '');
      }
      // If leaving LAEMA while on Painel Laema (admin), land cleanly on Painel
      const nextSection: SectionId =
        cleanId !== 'laema' && activeSection === 'redes_sociais'
          ? 'painel'
          : activeSection;
      if (nextSection !== activeSection) {
        setActiveSection(nextSection);
      }
      setUnlockedProtectedSections([]);
      setSelectedConversationId(null);
      setNotifications([]);
      savePersistedAuthSession({
        authenticated: true,
        companyId: nextComp.id,
        userId: nextActiveUserId,
        activeSection: nextSection,
        isSuperAdmin: true,
        saasAdminToken: saasAdminTokenRef.current,
        homeSession,
        savedAt: Date.now(),
      });
      if (saasAdminTokenRef.current) {
        void refreshSaasCompanies(saasAdminTokenRef.current);
      }
      showToast(
        cleanId === 'laema'
          ? `Voltou para a empresa principal: ${nextComp.name}`
          : `Ambiente ativo: ${nextComp.name}`,
        'success'
      );
      return true;
    } catch {
      showToast('Não foi possível carregar o ambiente da empresa selecionada.', 'warning');
      return false;
    }
  };

  const switchLinkedModuleWithPassword = async (
    targetCompanyId: string,
    password: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!isSuperAdmin || !saasAdminTokenRef.current || activeUser.role !== 'master') {
      return {
        ok: false,
        error: 'Apenas o usuário Master do SaaS pode alternar entre empresas.',
      };
    }
    const cleanTargetId = (targetCompanyId || '').trim();
    const cleanPassword = String(password || '');
    if (!cleanTargetId) {
      return { ok: false, error: 'Selecione um módulo de destino.' };
    }
    if (!cleanPassword) {
      return { ok: false, error: 'Informe sua senha para confirmar o acesso ao módulo.' };
    }

    const originCompanyId = homeSession?.homeCompanyId || activeCompanyRef.current.id;
    const originUserId = homeSession?.userId || activeUser.id;
    const originEmail = homeSession?.email || activeUser.email;

    try {
      const res = await fetch('/api/saas/switch-module', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'LaemaCRM',
        },
        body: JSON.stringify({
          homeCompanyId: originCompanyId,
          userId: originUserId,
          email: originEmail,
          password: cleanPassword,
          targetCompanyId: cleanTargetId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok || !data?.companyId) {
        return {
          ok: false,
          error:
            data?.error ||
            'Não foi possível acessar o módulo selecionado. Verifique sua senha e vinculação.',
        };
      }

      const resolvedId = String(data.companyId);
      setActiveWhatsAppCompanyId(resolvedId);

      const rawWs = (data.workspace || data.config) as Partial<CompanyWorkspace> | null;
      const baseTargetWorkspace: CompanyWorkspace =
        rawWs && typeof rawWs === 'object'
          ? upgradeToLSGuaratoWorkspace({ ...rawWs, id: resolvedId })
          : upgradeToLSGuaratoWorkspace({
              ...INITIAL_COMPANY,
              id: resolvedId,
              name: data.companySummary?.name || 'Módulo Vinculado',
              cnpj: data.companySummary?.cnpj || '',
              niche: data.companySummary?.niche || 'outro',
              contacts: [],
              conversations: [],
            });

      const { workspace: targetWorkspace, restoredFromLocal } =
        mergeServerWorkspaceWithLocalBackup(
          baseTargetWorkspace,
          activeCompanyRef.current.id === resolvedId
            ? activeCompanyRef.current
            : loadCachedCompanyFromBrowser(resolvedId)
        );

      const nowTs = Number(data.updatedAt) || Date.now();
      lastRemoteUpdatedAtRef.current = nowTs;
      lastAppliedServerTsRef.current = nowTs;
      lastAppliedConfigTsRef.current = Number(data.configUpdatedAt) || nowTs;
      lastSavedConfigJsonRef.current = JSON.stringify(
        extractCompanyConfig(targetWorkspace)
      );
      lastSavedOperationalJsonRef.current =
        extractOperationalFingerprint(baseTargetWorkspace);
      hasPendingLocalConfigEditRef.current = false;
      hasPendingLocalWorkspaceEditRef.current = restoredFromLocal;
      isApplyingRemoteRef.current = !restoredFromLocal;
      lastIncomingTsRef.current = 0;
      seenIncomingIdsRef.current.clear();
      lastAutoSyncedContactsCountRef.current = -1;

      let nextHomeSession = homeSession;
      if (data.authorizedUser) {
        nextHomeSession = {
          homeCompanyId: originCompanyId,
          userId: String(data.authorizedUser.id || originUserId),
          email: String(data.authorizedUser.email || originEmail),
          name: String(data.authorizedUser.name || activeUser.name),
          role: (data.authorizedUser.role as UserRole) || activeUser.role,
          initials: activeUser.initials,
          avatarBg: activeUser.avatarBg,
          allowedSections: homeSession?.allowedSections || activeUser.allowedSections,
          linkedCompanyIds: Array.isArray(data.authorizedUser.linkedCompanyIds)
            ? data.authorizedUser.linkedCompanyIds
            : homeSession?.linkedCompanyIds || activeUser.linkedCompanyIds || [],
          passwordProtectedSections: Array.isArray(
            data.authorizedUser.passwordProtectedSections
          )
            ? data.authorizedUser.passwordProtectedSections
            : homeSession?.passwordProtectedSections ||
              activeUser.passwordProtectedSections ||
              [],
        };
        setHomeSession(nextHomeSession);
      }

      setActiveCompany(targetWorkspace);
      activeCompanyRef.current = targetWorkspace;
      let resolvedUserId = activeUserId;
      if (resolvedId === originCompanyId) {
        const homeUser = targetWorkspace.users.find(
          (u) =>
            u.id === originUserId ||
            u.email.toLowerCase() === originEmail.toLowerCase()
        );
        if (homeUser) {
          resolvedUserId = homeUser.id;
          setActiveUserIdState(homeUser.id);
        }
      }
      setUnlockedProtectedSections([]);
      setSelectedConversationId(null);
      setNotifications([]);
      const nextSection =
        activeSection === 'redes_sociais' && resolvedId !== 'laema'
          ? 'painel'
          : activeSection;
      if (nextSection !== activeSection) {
        setActiveSectionState(nextSection);
      }
      savePersistedAuthSession({
        authenticated: true,
        companyId: targetWorkspace.id,
        userId: resolvedUserId,
        activeSection: nextSection,
        isSuperAdmin,
        saasAdminToken: saasAdminTokenRef.current,
        homeSession: nextHomeSession,
        savedAt: Date.now(),
      });
      if (isSuperAdmin && saasAdminTokenRef.current) {
        void refreshSaasCompanies();
      }
      void refreshSaasSegments();
      showToast(`Acesso autorizado ao módulo: ${targetWorkspace.name}`, 'success');
      return { ok: true };
    } catch {
      return {
        ok: false,
        error: 'Erro de comunicação com o servidor ao validar acesso ao módulo.',
      };
    }
  };

  const verifyMenuModulePassword = async (
    sectionId: SectionId,
    password: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const cleanPassword = String(password || '');
    if (!cleanPassword) {
      return { ok: false, error: 'Informe sua senha para desbloquear este módulo.' };
    }
    const originCompanyId = homeSession?.homeCompanyId || activeCompanyRef.current.id;
    const originUserId = homeSession?.userId || activeUser.id;
    const originEmail = homeSession?.email || activeUser.email;

    try {
      const res = await fetch('/api/saas/verify-module-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'LaemaCRM',
        },
        body: JSON.stringify({
          companyId: originCompanyId,
          userId: originUserId,
          email: originEmail,
          password: cleanPassword,
          sectionId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        return {
          ok: false,
          error: data?.error || 'Senha incorreta ou perfil sem permissão para este módulo.',
        };
      }
      setUnlockedProtectedSections((prev) =>
        prev.includes(sectionId) ? prev : [...prev, sectionId]
      );
      return { ok: true };
    } catch {
      return {
        ok: false,
        error: 'Não foi possível validar a senha com o servidor.',
      };
    }
  };

  const smartLogin = async (
    emailOrName: string,
    pass: string
  ): Promise<{
    ok: boolean;
    blocked?: boolean;
    error?: string;
    companyName?: string;
  }> => {
    const trimmed = emailOrName.trim().toLowerCase();

    // 1. Query server-side Multi-Tenant Smart Login (/api/saas/login) across all registered companies
    try {
      const res = await fetch('/api/saas/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ emailOrName: trimmed, password: pass }),
      });
      const data = await res.json().catch(() => null);

      if (data && data.blocked) {
        return {
          ok: false,
          blocked: true,
          companyName: data.companyName,
          error:
            data.error ||
            'O acesso desta empresa está temporariamente suspenso/bloqueado.',
        };
      }

      if (res.ok && data && data.ok && data.companyId && data.user) {
        const targetId = String(data.companyId);
        setActiveWhatsAppCompanyId(targetId);

        const rawWs =
          data.workspace && data.config && typeof data.workspace === 'object' && typeof data.config === 'object'
            ? ({ ...data.workspace, ...data.config } as Partial<CompanyWorkspace>)
            : ((data.workspace || data.config) as Partial<CompanyWorkspace> | null);
        const baseTargetWorkspace: CompanyWorkspace =
          rawWs && typeof rawWs === 'object'
            ? upgradeToLSGuaratoWorkspace({ ...rawWs, id: targetId })
            : targetId === activeCompanyRef.current.id
            ? activeCompanyRef.current
            : upgradeToLSGuaratoWorkspace({
                ...INITIAL_COMPANY,
                id: targetId,
                name: data.companySummary?.name || 'Empresa Cliente',
                cnpj: data.companySummary?.cnpj || '',
                users: [data.user],
              });

        const { workspace: targetWorkspace, restoredFromLocal } =
          mergeServerWorkspaceWithLocalBackup(
            baseTargetWorkspace,
            activeCompanyRef.current.id === targetId
              ? activeCompanyRef.current
              : loadCachedCompanyFromBrowser(targetId)
          );

        const nowTs = Number(data.updatedAt) || Date.now();
        lastRemoteUpdatedAtRef.current = nowTs;
        lastAppliedServerTsRef.current = nowTs;
        lastAppliedConfigTsRef.current = Number(data.configUpdatedAt) || nowTs;
        lastSavedConfigJsonRef.current = JSON.stringify(
          extractCompanyConfig(targetWorkspace)
        );
        lastSavedOperationalJsonRef.current =
          extractOperationalFingerprint(baseTargetWorkspace);
        hasPendingLocalConfigEditRef.current = false;
        hasPendingLocalWorkspaceEditRef.current = restoredFromLocal;
        isApplyingRemoteRef.current = !restoredFromLocal;
        lastIncomingTsRef.current = 0;
        seenIncomingIdsRef.current.clear();
        lastAutoSyncedContactsCountRef.current = -1;

        setActiveCompany(targetWorkspace);
        activeCompanyRef.current = targetWorkspace;

        const loggedUser =
          targetWorkspace.users.find(
            (u) =>
              u.id === data.user.id ||
              u.email.toLowerCase() === (data.user.email || '').toLowerCase()
          ) || data.user;

        const nextHomeSession: HomeModuleSession = {
          homeCompanyId: targetId,
          userId: loggedUser.id,
          email: loggedUser.email,
          name: loggedUser.name,
          role: loggedUser.role,
          initials: loggedUser.initials,
          avatarBg: loggedUser.avatarBg,
          allowedSections: loggedUser.allowedSections,
          linkedCompanyIds: Array.isArray(loggedUser.linkedCompanyIds)
            ? loggedUser.linkedCompanyIds
            : [],
          passwordProtectedSections: Array.isArray(loggedUser.passwordProtectedSections)
            ? loggedUser.passwordProtectedSections
            : [],
        };
        setActiveUserIdState(loggedUser.id);
        setHomeSession(nextHomeSession);
        setUnlockedProtectedSections([]);
        const nextIsSuperAdmin = Boolean(data.isSuperAdmin);
        const nextToken =
          nextIsSuperAdmin && typeof data.saasAdminToken === 'string'
            ? data.saasAdminToken
            : null;
        saasAdminTokenRef.current = nextToken;
        setIsSuperAdmin(nextIsSuperAdmin);
        setIsAuthenticated(true);
        setSelectedConversationId(null);
        savePersistedAuthSession({
          authenticated: true,
          companyId: targetWorkspace.id,
          userId: loggedUser.id,
          activeSection,
          isSuperAdmin: nextIsSuperAdmin,
          saasAdminToken: nextToken,
          homeSession: nextHomeSession,
          savedAt: Date.now(),
        });
        try {
          localStorage.setItem(
            getCompanyCacheStorageKey(targetWorkspace.id),
            JSON.stringify({
              company: sanitizeWorkspaceForCloud(targetWorkspace, 120_000),
              configUpdatedAt: Number(data.configUpdatedAt) || nowTs,
              workspaceUpdatedAt: nowTs,
            })
          );
        } catch {}
        if (nextIsSuperAdmin && nextToken) {
          void refreshSaasCompanies(nextToken);
        } else {
          setSaasCompanies([]);
        }
        void refreshSaasSegments();
        showToast(
          `Bem-vindo, ${loggedUser.name}! (${targetWorkspace.name})`,
          'success'
        );
        return { ok: true, companyName: targetWorkspace.name };
      }
    } catch {
      // Fallback to local activeCompany login if server is unreachable
    }

    // 2. Fallback: Check current activeCompany users in browser memory
    const found = activeCompany.users.find(
      (u) =>
        u.email.toLowerCase() === trimmed ||
        u.name.toLowerCase() === trimmed
    );
    if (found) {
      const userPass = found.password || '123456';
      if (pass === userPass) {
        if (
          activeCompany.saasStatus === 'bloqueado' &&
          !(activeCompany.id === 'laema' && found.role === 'master')
        ) {
          return {
            ok: false,
            blocked: true,
            companyName: activeCompany.name,
            error: `O acesso da empresa "${activeCompany.name}" está temporariamente bloqueado.`,
          };
        }
        const nextHomeSession: HomeModuleSession = {
          homeCompanyId: activeCompany.id,
          userId: found.id,
          email: found.email,
          name: found.name,
          role: found.role,
          initials: found.initials,
          avatarBg: found.avatarBg,
          allowedSections: found.allowedSections,
          linkedCompanyIds: Array.isArray(found.linkedCompanyIds)
            ? found.linkedCompanyIds
            : [],
          passwordProtectedSections: Array.isArray(found.passwordProtectedSections)
            ? found.passwordProtectedSections
            : [],
        };
        setActiveUserIdState(found.id);
        setHomeSession(nextHomeSession);
        setUnlockedProtectedSections([]);
        saasAdminTokenRef.current = null;
        setIsSuperAdmin(false);
        setSaasCompanies([]);
        setIsAuthenticated(true);
        savePersistedAuthSession({
          authenticated: true,
          companyId: activeCompany.id,
          userId: found.id,
          activeSection,
          isSuperAdmin: false,
          saasAdminToken: null,
          homeSession: nextHomeSession,
          savedAt: Date.now(),
        });
        void refreshSaasSegments();
        showToast(`Bem-vindo, ${found.name}! (${activeCompany.name})`, 'success');
        return { ok: true, companyName: activeCompany.name };
      }
    }

    return {
      ok: false,
      error: 'E-mail ou senha incorretos. Verifique os dados informados.',
    };
  };

  const login = (emailOrName: string, pass: string): boolean => {
    const trimmed = emailOrName.trim().toLowerCase();
    const found = activeCompany.users.find(
      (u) =>
        u.email.toLowerCase() === trimmed ||
        u.name.toLowerCase() === trimmed
    );
    if (found) {
      const userPass = found.password || '123456';
      if (pass === userPass) {
        const nextHomeSession: HomeModuleSession = {
          homeCompanyId: activeCompany.id,
          userId: found.id,
          email: found.email,
          name: found.name,
          role: found.role,
          initials: found.initials,
          avatarBg: found.avatarBg,
          allowedSections: found.allowedSections,
          linkedCompanyIds: Array.isArray(found.linkedCompanyIds)
            ? found.linkedCompanyIds
            : [],
          passwordProtectedSections: Array.isArray(found.passwordProtectedSections)
            ? found.passwordProtectedSections
            : [],
        };
        setActiveUserIdState(found.id);
        setHomeSession(nextHomeSession);
        setUnlockedProtectedSections([]);
        saasAdminTokenRef.current = null;
        setIsSuperAdmin(false);
        setSaasCompanies([]);
        setIsAuthenticated(true);
        savePersistedAuthSession({
          authenticated: true,
          companyId: activeCompany.id,
          userId: found.id,
          activeSection,
          isSuperAdmin: false,
          saasAdminToken: null,
          homeSession: nextHomeSession,
          savedAt: Date.now(),
        });
        void refreshSaasSegments();
        showToast(`Bem-vindo, ${found.name}!`, 'success');
        return true;
      }
    }
    return false;
  };

  const logout = () => {
    const token = saasAdminTokenRef.current;
    saasAdminTokenRef.current = null;
    if (token) {
      void fetch('/api/saas/logout', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }).catch(() => {});
    }
    clearPersistedAuthSession();
    try {
      localStorage.removeItem('laema_saas_companies_cache_v1');
      sessionStorage.setItem('laema_post_logout_login', '1');
    } catch {}
    setIsAuthenticated(false);
    setIsSuperAdmin(false);
    setSaasCompanies([]);
    setHomeSession(null);
    setUnlockedProtectedSections([]);
    showToast('Sessão encerrada com sucesso.', 'info');
  };

  const saveSaasCompany = async (payload: {
    id?: string;
    name: string;
    cnpj: string;
    niche: CompanyNiche;
    hasScheduling?: boolean;
    enabledFeatures?: Partial<CompanyFeatureFlags>;
    status: SaasCompanyStatus;
    plan: SaasPlanId;
    monthlyPrice: number;
    maxUsers: number;
    expiresAt?: string;
    masterName: string;
    masterEmail: string;
    masterPassword?: string;
    masterLinkedCompanyIds?: string[];
  }): Promise<{ ok: boolean; error?: string; company?: SaasCompanySummary }> => {
    try {
      const res = await fetch('/api/saas/companies', {
        method: 'POST',
        headers: getSaasAdminHeaders(true),
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        return {
          ok: false,
          error: data.error || 'Não foi possível salvar a empresa cliente.',
        };
      }
      await refreshSaasCompanies();
      if (Array.isArray(data.segments) && data.segments.length > 0) {
        setSaasSegments(data.segments);
      } else {
        await refreshSaasSegments();
      }
      if (data.workspace && data.company?.id === activeCompanyRef.current.id) {
        const upgraded = upgradeToLSGuaratoWorkspace(data.workspace);
        lastSavedConfigJsonRef.current = JSON.stringify(extractCompanyConfig(upgraded));
        lastSavedOperationalJsonRef.current = extractOperationalFingerprint(upgraded);
        isApplyingRemoteRef.current = true;
        setActiveCompany(upgraded);
        activeCompanyRef.current = upgraded;
      }
      return { ok: true, company: data.company };
    } catch {
      return { ok: false, error: 'Erro de conexão com o servidor SaaS.' };
    }
  };

  const toggleSaasCompanyStatus = async (
    companyId: string,
    nextStatus: SaasCompanyStatus
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch(
        `/api/saas/companies/${encodeURIComponent(companyId)}/status`,
        {
          method: 'POST',
          headers: getSaasAdminHeaders(true),
          body: JSON.stringify({ status: nextStatus }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        return {
          ok: false,
          error: data.error || 'Não foi possível alterar o status da empresa.',
        };
      }
      await refreshSaasCompanies();
      return { ok: true };
    } catch {
      return { ok: false, error: 'Erro ao comunicar com o servidor SaaS.' };
    }
  };

  const deleteSaasCompany = async (
    companyId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch(
        `/api/saas/companies/${encodeURIComponent(companyId)}`,
        {
          method: 'DELETE',
          headers: getSaasAdminHeaders(true),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        return {
          ok: false,
          error: data.error || 'Não foi possível excluir a empresa.',
        };
      }
      await refreshSaasCompanies();
      if (activeCompanyRef.current.id === companyId) {
        await switchActiveCompanyById('laema');
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Erro ao excluir empresa no servidor.' };
    }
  };

  const recoverableLocalCompanies = useMemo(() => {
    const list: Array<{
      id: string;
      name: string;
      usersCount: number;
      sectorsCount: number;
      raw: CompanyWorkspace;
    }> = [];
    try {
      const existingIds = new Set(saasCompanies.map((c) => c.id));
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (key.startsWith(COMPANY_CACHE_STORAGE_PREFIX)) {
          const rawStr = localStorage.getItem(key);
          if (!rawStr) continue;
          try {
            const parsed = JSON.parse(rawStr) as { company?: CompanyWorkspace };
            const comp = parsed?.company;
            if (comp && comp.id && comp.id !== 'laema' && !existingIds.has(comp.id)) {
              list.push({
                id: comp.id,
                name: comp.name || comp.id,
                usersCount: Array.isArray(comp.users) ? comp.users.length : 0,
                sectorsCount: Array.isArray(comp.sectors) ? comp.sectors.length : 0,
                raw: comp,
              });
            }
          } catch {}
        }
      }
    } catch {}
    return list;
  }, [saasCompanies]);

  const restoreCompanyFromLocalCache = async (
    targetCompanyId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const match = recoverableLocalCompanies.find((c) => c.id === targetCompanyId);
      if (!match) {
        return { ok: false, error: 'Empresa não encontrada no cache do navegador.' };
      }
      const rawWs = match.raw;
      const targetCid = (rawWs.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'laema';

      const wsRes = await fetch(
        `/api/workspace?companyId=${encodeURIComponent(targetCid)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Company-Id': targetCid,
            'X-Requested-With': 'LaemaCRM',
          },
          body: JSON.stringify({
            workspace: rawWs,
            config: extractCompanyConfig(rawWs),
          }),
        }
      );
      if (!wsRes.ok) {
        return { ok: false, error: 'Falha ao salvar workspace da empresa no servidor.' };
      }

      const masterUser = Array.isArray(rawWs.users)
        ? rawWs.users.find((u) => u.role === 'master') || rawWs.users[0]
        : undefined;

      const saveRes = await saveSaasCompany({
        id: targetCid,
        name: rawWs.name || 'Empresa Restaurada',
        cnpj: rawWs.cnpj || '',
        niche: rawWs.niche || 'outro',
        hasScheduling: rawWs.enabledFeatures?.scheduling ?? rawWs.hasScheduling ?? true,
        enabledFeatures: rawWs.enabledFeatures,
        status: 'ativo',
        plan: 'profissional',
        monthlyPrice: 297,
        maxUsers: Math.max(15, (rawWs.users?.length || 1) + 5),
        masterName: masterUser?.name || 'Administrador',
        masterEmail: masterUser?.email || `admin@${targetCid}.com.br`,
        masterPassword: masterUser?.password || '123456',
      });

      if (!saveRes.ok) {
        return { ok: false, error: saveRes.error || 'Erro ao registrar empresa no SaaS.' };
      }

      await refreshSaasCompanies();
      showToast(
        `Empresa "${rawWs.name}" restaurada com sucesso com todos os usuários e setores!`,
        'success'
      );
      return { ok: true };
    } catch {
      return { ok: false, error: 'Erro ao restaurar empresa do cache.' };
    }
  };

  // Firebase Auth & Cloud Sync State
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<'local' | 'syncing' | 'synced'>(
    'local'
  );
  const [waContactsCount, setWaContactsCount] = useState<number>(0);
  const [metaStatus, setMetaStatus] = useState<MetaStatusResponse | null>(null);

  const hasLoadedRemoteRef = useRef<boolean>(false);
  const hasLoadedFirestoreConfigRef = useRef<boolean>(false);
  const hasLoadedFirestoreWorkspaceRef = useRef<boolean>(false);
  const hasRemoteConfigDocRef = useRef<boolean>(initial.configUpdatedAt > 0);
  const hasPendingLocalConfigEditRef = useRef<boolean>(false);
  const hasPendingLocalWorkspaceEditRef = useRef<boolean>(false);
  const immediatePushRequestedRef = useRef<boolean>(false);
  const firstPendingWorkspaceEditAtRef = useRef<number>(0);
  const isApplyingRemoteRef = useRef<boolean>(false);
  const lastRemoteUpdatedAtRef = useRef<number>(
    Math.max(initial.configUpdatedAt, initial.workspaceUpdatedAt)
  );
  const lastLocalMutationAtRef = useRef<number>(initial.configUpdatedAt);
  const lastAppliedServerTsRef = useRef<number>(
    Math.max(initial.configUpdatedAt, initial.workspaceUpdatedAt)
  );
  const lastAppliedFirestoreTsRef = useRef<number>(initial.workspaceUpdatedAt);
  const lastAppliedConfigTsRef = useRef<number>(initial.configUpdatedAt);
  const lastSavedConfigJsonRef = useRef<string>('');
  const lastSavedOperationalJsonRef = useRef<string>('');
  const firestoreQuotaExceededRef = useRef<boolean>(false);
  const postgresBackendActiveRef = useRef<boolean>(false);
  const triggerWorkspaceSyncRef = useRef<(() => void) | null>(null);
  const workspacePushChainRef = useRef<Promise<void>>(Promise.resolve());

  const isFirestoreQuotaError = (err: unknown): boolean => {
    const code = (err as { code?: string })?.code || '';
    const msg = String((err as { message?: string })?.message || err || '');
    return (
      code === 'resource-exhausted' ||
      msg.includes('resource-exhausted') ||
      msg.includes('Quota exceeded') ||
      msg.includes('Quota limit exceeded')
    );
  };

  // Lightweight durable company configuration (saved to companies/{companyId}_config so it NEVER hits 1MB limit or resets on deploy)
  type CompanyConfigPayload = Pick<
    CompanyWorkspace,
    | 'name'
    | 'cnpj'
    | 'logoUrl'
    | 'niche'
    | 'hasScheduling'
    | 'enabledFeatures'
    | 'schedulingConfig'
    | 'orderConfig'
    | 'businessHours'
    | 'chatbot'
    | 'settings'
    | 'sectors'
    | 'users'
    | 'tags'
    | 'quickReplies'
    | 'templates'
    | 'funnelColumns'
    | 'followupRules'
    | 'customMenuLabels'
    | 'disabledSections'
    | 'closingReasons'
    | 'invites'
    | 'whatsappConnections'
  >;

  const extractCompanyConfig = (comp: CompanyWorkspace): CompanyConfigPayload => {
    const safeLogo =
      comp.logoUrl && comp.logoUrl.startsWith('data:') && comp.logoUrl.length > 260000
        ? undefined
        : comp.logoUrl;
    return {
      name: comp.name,
      cnpj: comp.cnpj,
      logoUrl: safeLogo,
      niche: comp.niche,
      hasScheduling: comp.hasScheduling,
      enabledFeatures: comp.enabledFeatures,
      schedulingConfig: comp.schedulingConfig,
      orderConfig: comp.orderConfig,
      businessHours: comp.businessHours,
      chatbot: comp.chatbot,
      settings: comp.settings,
      sectors: comp.sectors,
      users: comp.users,
      tags: comp.tags,
      quickReplies: comp.quickReplies,
      templates: comp.templates,
      funnelColumns: comp.funnelColumns,
      followupRules: comp.followupRules,
      customMenuLabels: comp.customMenuLabels,
      disabledSections: comp.disabledSections,
      closingReasons:
        Array.isArray(comp.closingReasons) && comp.closingReasons.length > 0
          ? comp.closingReasons
          : DEFAULT_CLOSING_REASONS,
      invites: comp.invites,
      whatsappConnections: Array.isArray(comp.whatsappConnections)
        ? comp.whatsappConnections
        : undefined,
    };
  };

  // Strip inline videos completely, replace large base64 data URLs with media-raw URLs, and omit logoUrl (stored in config doc)
  const sanitizeWorkspaceForCloud = (
    comp: CompanyWorkspace,
    maxMediaLen = 400_000
  ): CompanyWorkspace => {
    const cid = encodeURIComponent(comp.id || 'laema');
    return {
      ...comp,
      logoUrl: undefined,
      auditLogs: (comp.auditLogs || []).slice(0, 40),
      conversations: (comp.conversations || []).map((conv) => ({
        ...conv,
        messages: (conv.messages || []).slice(-80).map((m) => {
          if (m.mediaUrl && m.mediaUrl.startsWith('data:video/')) {
            return {
              ...m,
              mediaUrl: undefined,
            };
          }
          if (
            m.mediaUrl &&
            m.mediaUrl.startsWith('data:') &&
            m.mediaUrl.length > maxMediaLen
          ) {
            return {
              ...m,
              mediaUrl: `/api/whatsapp/media-raw/${cid}/${encodeURIComponent(m.id)}`,
            };
          }
          return m;
        }),
      })),
    };
  };

  const mergeInternalMessages = (
    msgsA: InternalChatMessage[] = [],
    msgsB: InternalChatMessage[] = []
  ): InternalChatMessage[] => {
    const byId = new Map<string, InternalChatMessage>();
    const upsert = (m: InternalChatMessage) => {
      if (!m || !m.id) return;
      const prev = byId.get(m.id);
      if (!prev) {
        byId.set(m.id, m);
        return;
      }
      const mergedReads = Array.from(
        new Set([...(prev.readByUsers || []), ...(m.readByUsers || [])])
      );
      const mergedCleared = Array.from(
        new Set([...(prev.clearedByUsers || []), ...(m.clearedByUsers || [])])
      );
      byId.set(m.id, {
        ...prev,
        ...m,
        read: Boolean(prev.read || m.read),
        ...(mergedReads.length > 0 ? { readByUsers: mergedReads } : {}),
        ...(mergedCleared.length > 0 ? { clearedByUsers: mergedCleared } : {}),
      });
    };
    for (const m of msgsA) upsert(m);
    for (const m of msgsB) upsert(m);
    return Array.from(byId.values())
      .filter((m) => {
        if (!m.recipientId || m.recipientId === 'all') return true;
        const cleared = m.clearedByUsers || [];
        return !(m.senderId && cleared.includes(m.senderId) && cleared.includes(m.recipientId));
      })
      .sort((a, b) => (a.timestampMs || 0) - (b.timestampMs || 0) || a.id.localeCompare(b.id))
      .slice(-300);
  };

  // Compact operational fingerprint so config-only edits NEVER rewrite the large operational workspace doc
  const extractOperationalFingerprint = (comp: CompanyWorkspace): string =>
    JSON.stringify({
      contacts: comp.contacts,
      conversations: comp.conversations,
      appointments: comp.appointments,
      orders: comp.orders || [],
      deals: comp.deals,
      followups: comp.followups,
      invoices: comp.invoices,
      auditLogs: (comp.auditLogs || []).slice(0, 40),
      dailyAttendances: comp.dailyAttendances,
      pendingTransferAlert: comp.pendingTransferAlert,
      contactsResetEpoch: comp.contactsResetEpoch,
      internalMessages: comp.internalMessages || [],
    });

  // Guarantee operational workspace JSON stays within budget (20MB for PostgreSQL/Server, 850KB for Firestore fallback)
  const buildSafeCloudWorkspaceJson = (
    comp: CompanyWorkspace,
    forFirestoreLimit = false
  ): {
    sanitized: CompanyWorkspace;
    json: string;
  } => {
    const MAX_BYTES = forFirestoreLimit ? 850_000 : 20_000_000;
    const byteLen = (str: string) => new TextEncoder().encode(str).length;

    let candidate = sanitizeWorkspaceForCloud(
      comp,
      forFirestoreLimit ? 180_000 : 6_000_000
    );
    let json = JSON.stringify(candidate);
    if (byteLen(json) <= MAX_BYTES) {
      return { sanitized: candidate, json };
    }

    // Step 1: Omit logoUrl from operational doc (it is stored durably in companies/{companyId}_config) and trim messages to 60
    candidate = {
      ...candidate,
      logoUrl: undefined,
      auditLogs: (candidate.auditLogs || []).slice(0, 40),
      conversations: (candidate.conversations || []).map((conv) => ({
        ...conv,
        messages: (conv.messages || []).slice(-60),
      })),
    };
    json = JSON.stringify(candidate);
    if (byteLen(json) <= MAX_BYTES) {
      return { sanitized: candidate, json };
    }

    // Step 2: Trim messages to 30 and prioritize contacts linked to active records
    const linkedContactIds = new Set<string>([
      ...(candidate.conversations || []).map((c) => c.contactId),
      ...(candidate.deals || []).map((d) => d.contactId),
      ...(candidate.followups || []).map((f) => f.contactId),
      ...(candidate.invoices || []).map((i) => i.contactId),
    ]);
    const linkedContacts = (candidate.contacts || []).filter((c) =>
      linkedContactIds.has(c.id)
    );
    const otherContacts = (candidate.contacts || []).filter(
      (c) => !linkedContactIds.has(c.id)
    );

    candidate = {
      ...candidate,
      conversations: (candidate.conversations || []).map((conv) => ({
        ...conv,
        messages: (conv.messages || []).slice(-30),
      })),
      contacts: [...linkedContacts, ...otherContacts.slice(-300)],
    };
    json = JSON.stringify(candidate);
    if (byteLen(json) <= MAX_BYTES) {
      return { sanitized: candidate, json };
    }

    // Step 3: Keep only linked contacts if still above 850KB
    candidate = {
      ...candidate,
      contacts: linkedContacts,
    };
    json = JSON.stringify(candidate);
    return { sanitized: candidate, json };
  };

  // Apply authoritative config document from PostgreSQL or Firestore
  const applyRemoteConfig = (
    remoteConfig: Partial<CompanyConfigPayload>,
    remoteTs: number,
    isInitialLoad: boolean,
    expectedCompanyId?: string,
    forceAuthoritative = false
  ) => {
    if (!remoteConfig || typeof remoteConfig !== 'object') return;
    if (expectedCompanyId && activeCompanyRef.current.id !== expectedCompanyId) return;

    const currentLocalComp = activeCompanyRef.current;
    const localIsCustomized = !isDefaultSeedConfig(currentLocalComp);
    const remoteIsDefaultSeed = isDefaultSeedConfig(remoteConfig);

    // CRITICAL PROTECTION: Never let default seed data or an older remote config overwrite customized local settings
    // UNLESS the server explicitly bumped contactsResetEpoch (forceAuthoritative = true)!
    if (!forceAuthoritative && localIsCustomized && remoteIsDefaultSeed) {
      hasPendingLocalConfigEditRef.current = true;
      return;
    }

    if (
      !forceAuthoritative &&
      lastAppliedConfigTsRef.current > 0 &&
      remoteTs > 0 &&
      remoteTs < lastAppliedConfigTsRef.current
    ) {
      // Local browser config is NEWER than remote config (e.g. after a fresh deploy or Firestore quota exhaustion)
      hasPendingLocalConfigEditRef.current = true;
      return;
    }

    const msSinceLocalEdit = Date.now() - lastLocalMutationAtRef.current;
    if (
      !forceAuthoritative &&
      !isInitialLoad &&
      msSinceLocalEdit < 4000 &&
      (remoteTs === 0 || remoteTs <= lastLocalMutationAtRef.current)
    ) {
      return;
    }

    if (
      !forceAuthoritative &&
      !isInitialLoad &&
      remoteTs > 0 &&
      remoteTs <= lastAppliedConfigTsRef.current
    ) {
      return;
    }

    if (forceAuthoritative) {
      hasPendingLocalConfigEditRef.current = false;
    }

    if (remoteTs > 0) {
      lastAppliedConfigTsRef.current = remoteTs;
      lastRemoteUpdatedAtRef.current = Math.max(lastRemoteUpdatedAtRef.current, remoteTs);
    }

    setActiveCompany((prev) => {
      if (expectedCompanyId && prev.id !== expectedCompanyId) return prev;
      const merged = upgradeToLSGuaratoWorkspace({
        ...prev,
        ...remoteConfig,
        id: prev.id,
        name: remoteConfig.name ?? prev.name,
        cnpj: remoteConfig.cnpj !== undefined ? remoteConfig.cnpj : prev.cnpj,
        logoUrl: remoteConfig.logoUrl !== undefined ? remoteConfig.logoUrl : prev.logoUrl,
        niche: remoteConfig.niche ?? prev.niche,
        hasScheduling:
          remoteConfig.hasScheduling !== undefined
            ? remoteConfig.hasScheduling
            : prev.hasScheduling,
        enabledFeatures:
          remoteConfig.enabledFeatures !== undefined
            ? remoteConfig.enabledFeatures
            : prev.enabledFeatures,
        schedulingConfig: remoteConfig.schedulingConfig ?? prev.schedulingConfig,
        orderConfig: remoteConfig.orderConfig ?? prev.orderConfig,
        businessHours: remoteConfig.businessHours ?? prev.businessHours,
        chatbot: remoteConfig.chatbot ?? prev.chatbot,
        settings: remoteConfig.settings
          ? { ...prev.settings, ...remoteConfig.settings }
          : prev.settings,
        sectors: Array.isArray(remoteConfig.sectors) && remoteConfig.sectors.length > 0
          ? remoteConfig.sectors
          : prev.sectors,
        users: Array.isArray(remoteConfig.users) && remoteConfig.users.length > 0
          ? sortUsersAlphabetically(remoteConfig.users)
          : sortUsersAlphabetically(prev.users),
        tags: Array.isArray(remoteConfig.tags) ? remoteConfig.tags : prev.tags,
        quickReplies: Array.isArray(remoteConfig.quickReplies)
          ? remoteConfig.quickReplies
          : prev.quickReplies,
        templates: Array.isArray(remoteConfig.templates)
          ? remoteConfig.templates
          : prev.templates,
        funnelColumns: Array.isArray(remoteConfig.funnelColumns) && remoteConfig.funnelColumns.length > 0
          ? remoteConfig.funnelColumns
          : prev.funnelColumns,
        followupRules: Array.isArray(remoteConfig.followupRules)
          ? remoteConfig.followupRules
          : prev.followupRules,
        customMenuLabels:
          remoteConfig.customMenuLabels !== undefined
            ? remoteConfig.customMenuLabels
            : prev.customMenuLabels,
        disabledSections:
          remoteConfig.disabledSections !== undefined
            ? remoteConfig.disabledSections
            : prev.disabledSections,
        closingReasons:
          Array.isArray(remoteConfig.closingReasons) &&
          remoteConfig.closingReasons.length > 0
            ? remoteConfig.closingReasons
            : prev.closingReasons || DEFAULT_CLOSING_REASONS,
        invites: Array.isArray(remoteConfig.invites) ? remoteConfig.invites : prev.invites,
      });

      lastSavedConfigJsonRef.current = JSON.stringify(extractCompanyConfig(merged));
      isApplyingRemoteRef.current = true;
      return merged;
    });
    setCloudSyncStatus('synced');
  };

  // Preserve locally cached conversations/contacts when logging in or switching after an ephemeral disk reset
  const mergeServerWorkspaceWithLocalBackup = (
    serverWs: CompanyWorkspace,
    localRaw: Partial<CompanyWorkspace> | null
  ): { workspace: CompanyWorkspace; restoredFromLocal: boolean } => {
    if (!localRaw || localRaw.id !== serverWs.id) {
      return { workspace: serverWs, restoredFromLocal: false };
    }
    const localResetEpoch = Number(localRaw.contactsResetEpoch) || 0;
    const serverResetEpoch = Number(serverWs.contactsResetEpoch) || 0;
    if (serverResetEpoch > localResetEpoch) {
      return { workspace: serverWs, restoredFromLocal: false };
    }

    const localContacts = Array.isArray(localRaw.contacts) ? localRaw.contacts : [];
    const localConvs = Array.isArray(localRaw.conversations) ? localRaw.conversations : [];
    const localInternalMsgs = Array.isArray(localRaw.internalMessages)
      ? localRaw.internalMessages
      : [];
    if (localContacts.length === 0 && localConvs.length === 0 && localInternalMsgs.length === 0) {
      return { workspace: serverWs, restoredFromLocal: false };
    }

    let restoredFromLocal = false;

    const serverInternalIds = new Set(
      (serverWs.internalMessages || []).map((m) => m.id)
    );
    if (localInternalMsgs.some((m) => m && m.id && !serverInternalIds.has(m.id))) {
      restoredFromLocal = true;
    }
    const mergedInternalMessages = mergeInternalMessages(
      localInternalMsgs,
      serverWs.internalMessages || []
    );

    const contactMap = new Map<string, Contact>();
    for (const c of serverWs.contacts || []) {
      if (c && c.id) contactMap.set(c.id, c);
    }
    for (const lc of localContacts) {
      if (lc && lc.id && !contactMap.has(lc.id)) {
        contactMap.set(lc.id, lc);
        restoredFromLocal = true;
      }
    }

    const convMap = new Map<string, Conversation>();
    for (const rc of serverWs.conversations || []) {
      if (rc && rc.id) convMap.set(rc.id, rc);
    }
    for (const lc of localConvs) {
      if (!lc || !lc.id) continue;
      const rc = convMap.get(lc.id);
      if (!rc) {
        convMap.set(lc.id, lc);
        restoredFromLocal = true;
      } else {
        const rcDeduped = deduplicateConversationMessages(rc.messages || []);
        const mergedMsgs = deduplicateConversationMessages([
          ...(lc.messages || []),
          ...rcDeduped,
        ]);
        if (mergedMsgs.length > rcDeduped.length) {
          restoredFromLocal = true;
        }
        const getSafeMergeMsgTs = (m: Conversation['messages'][number]): number => {
          if (typeof m.timestampMs === 'number' && m.timestampMs > 946_684_800_000) {
            return m.timestampMs;
          }
          const raw = (m.timestamp || '').trim().toLowerCase();
          if (raw === 'agora' || raw === 'hoje') {
            const ep = (m.id || '').match(/(?:^|-)(\d{13})(?:-|$)/);
            return ep ? Number(ep[1]) : 0;
          }
          return parseMessageTimestampMs(m.timestamp, m.id);
        };
        mergedMsgs.sort((a, b) => getSafeMergeMsgTs(a) - getSafeMergeMsgTs(b));
        const lastMsgObj = mergedMsgs[mergedMsgs.length - 1];
        const getConvClaimTs = (conv: Conversation): number => {
          let latest = typeof conv.claimedAt === 'number' && conv.claimedAt > 0 ? conv.claimedAt : 0;
          for (let i = (conv.messages || []).length - 1; i >= 0; i -= 1) {
            const m = conv.messages[i];
            if (!m) continue;
            if (
              (m.id && m.id.startsWith('sys-claim-')) ||
              (m.sender === 'system' &&
                (m.text || '').startsWith('Atendimento assumido por '))
            ) {
              const ts =
                typeof m.timestampMs === 'number' && m.timestampMs > 946_684_800_000
                  ? m.timestampMs
                  : parseMessageTimestampMs(m.timestamp, m.id);
              if (ts > latest) latest = ts;
              break;
            }
          }
          return latest;
        };
        const getConvReleaseTs = (conv: Conversation): number => {
          let latest =
            typeof conv.claimReleasedAt === 'number' && conv.claimReleasedAt > 0
              ? conv.claimReleasedAt
              : 0;
          for (let i = (conv.messages || []).length - 1; i >= 0; i -= 1) {
            const m = conv.messages[i];
            if (!m) continue;
            const txt = m.text || '';
            if (
              isReopenLifecycleMessage(m) ||
              (m.sender === 'system' &&
                (txt.includes('reativou a triagem') ||
                  txt.startsWith('Transferido') ||
                  txt.includes('transferida')))
            ) {
              const ts =
                typeof m.timestampMs === 'number' && m.timestampMs > 946_684_800_000
                  ? m.timestampMs
                  : parseMessageTimestampMs(m.timestamp, m.id);
              if (ts > latest) latest = ts;
              break;
            }
          }
          return latest;
        };
        const lcTransfers = lc.transfersCount || 0;
        const rcTransfers = rc.transfersCount || 0;
        let baseConv: Conversation;
        let preservedLocalClaim = false;
        if (rcTransfers > lcTransfers) {
          baseConv = rc;
        } else if (lcTransfers > rcTransfers) {
          baseConv = lc;
          preservedLocalClaim = true;
        } else {
          const localClaimed = Boolean(lc.claimedByAssignee && lc.assigneeId);
          const remoteClaimed = Boolean(rc.claimedByAssignee && rc.assigneeId);
          const localClaimTs = getConvClaimTs(lc);
          const remoteClaimTs = getConvClaimTs(rc);
          const localReleaseTs = getConvReleaseTs(lc);
          const remoteReleaseTs = getConvReleaseTs(rc);
          if (localClaimed && !remoteClaimed) {
            if (remoteReleaseTs > localClaimTs && remoteReleaseTs > 0) {
              baseConv = rc;
            } else {
              baseConv = lc;
              preservedLocalClaim = true;
            }
          } else if (remoteClaimed && !localClaimed) {
            if (localReleaseTs > remoteClaimTs && localReleaseTs > 0) {
              baseConv = lc;
              preservedLocalClaim = true;
            } else {
              baseConv = rc;
            }
          } else if (localClaimed && remoteClaimed) {
            baseConv = localClaimTs >= remoteClaimTs ? lc : rc;
          } else {
            baseConv = rc;
          }
        }
        const maxClosedAtMs = Math.max(
          getEffectiveConvClosedAtMs(lc),
          getEffectiveConvClosedAtMs(rc)
        );
        // ONLY explicit manual attendant reopen/claim after closure may reopen a finalized chat
        const hasManualReopenAfterClose = mergedMsgs.some((m) => {
          if (!m) return false;
          if (!isReopenLifecycleMessage(m) && !isClaimLifecycleMessage(m)) return false;
          const ts = getReliableMessageEpochMs(m);
          if (ts <= 0) return false;
          return maxClosedAtMs > 0 ? ts > maxClosedAtMs + 1000 : true;
        });
        const closedByLifecycle =
          isConversationLatestLifecycleClosed(mergedMsgs) ||
          ((lc.status === 'finalizada' || rc.status === 'finalizada') &&
            !hasManualReopenAfterClose);
        const closedSource =
          lc.status === 'finalizada' &&
          (lc.closedAtMs || 0) >= (rc.closedAtMs || 0)
            ? lc
            : rc.status === 'finalizada'
            ? rc
            : lc.status === 'finalizada'
            ? lc
            : baseConv;
        const resolvedClosedAtVal =
          closedSource.closedAt || lastMsgObj?.timestamp || baseConv.closedAt;
        const resolvedClosedByVal =
          closedSource.closedBy || closedSource.lastClosedBy || 'Atendente';
        const fallbackClosedMsgTs = mergedMsgs.reduce(
          (acc, m) => Math.max(acc, getReliableMessageEpochMs(m)),
          0
        );
        const resolvedClosedAtMs =
          maxClosedAtMs ||
          (typeof closedSource.closedAtMs === 'number' &&
          closedSource.closedAtMs > 946_684_800_000
            ? closedSource.closedAtMs
            : 0) ||
          fallbackClosedMsgTs ||
          undefined;
        const resolvedConv: Conversation = closedByLifecycle
          ? {
              ...lc,
              ...baseConv,
              status: 'finalizada',
              unanswered: false,
              unreadCount: 0,
              claimedByAssignee: false,
              claimedAt: undefined,
              aiTriageStatus: undefined,
              aiTriageTurns: 0,
              closedAt: resolvedClosedAtVal,
              closedAtMs: resolvedClosedAtMs,
              closedBy: resolvedClosedByVal,
              lastClosedAt:
                resolvedClosedAtVal ||
                baseConv.lastClosedAt ||
                rc.lastClosedAt ||
                lc.lastClosedAt,
              lastClosedBy:
                resolvedClosedByVal ||
                baseConv.lastClosedBy ||
                rc.lastClosedBy ||
                lc.lastClosedBy,
              reopenedAt: undefined,
              reopenedAtMs: undefined,
              reopenedBy: undefined,
              closingReason:
                closedSource.closingReason || 'Atendimento concluído',
              closingNote: closedSource.closingNote,
              messages: mergedMsgs,
              lastMessage: lastMsgObj?.text || baseConv.lastMessage || lc.lastMessage,
              lastMessageTime:
                lastMsgObj?.timestamp || baseConv.lastMessageTime || lc.lastMessageTime,
            }
          : {
              ...lc,
              ...baseConv,
              status: baseConv.status === 'finalizada' ? 'aberta' : baseConv.status,
              closedAt: undefined,
              closedAtMs: undefined,
              closedBy: undefined,
              closingReason: undefined,
              closingNote: undefined,
              lastClosedAt:
                baseConv.lastClosedAt ||
                rc.lastClosedAt ||
                lc.lastClosedAt ||
                (baseConv.status === 'finalizada' ? baseConv.closedAt : undefined),
              lastClosedBy:
                baseConv.lastClosedBy ||
                rc.lastClosedBy ||
                lc.lastClosedBy ||
                (baseConv.status === 'finalizada' ? baseConv.closedBy : undefined),
              reopenedAt: baseConv.reopenedAt || rc.reopenedAt || lc.reopenedAt,
              reopenedAtMs:
                Math.max(
                  baseConv.reopenedAtMs || 0,
                  rc.reopenedAtMs || 0,
                  lc.reopenedAtMs || 0
                ) || undefined,
              reopenedBy: baseConv.reopenedBy || rc.reopenedBy || lc.reopenedBy,
              messages: mergedMsgs,
              lastMessage: lastMsgObj?.text || baseConv.lastMessage || lc.lastMessage,
              lastMessageTime:
                lastMsgObj?.timestamp || baseConv.lastMessageTime || lc.lastMessageTime,
            };
        if (resolvedConv.status !== rc.status || preservedLocalClaim) {
          restoredFromLocal = true;
        }
        convMap.set(lc.id, resolvedConv);
      }
    }

    if (!restoredFromLocal) {
      return { workspace: serverWs, restoredFromLocal: false };
    }

    const mergedContacts = Array.from(contactMap.values());
    const mergedConversations = deduplicateConversationsAndMessages(
      Array.from(convMap.values()),
      mergedContacts
    ).sort((a, b) => {
      const ca = contactMap.get(a.contactId)?.createdAt;
      const cb = contactMap.get(b.contactId)?.createdAt;
      return (
        getConversationSortTimestampMs(b, cb) -
        getConversationSortTimestampMs(a, ca)
      );
    });

    const mergedFollowups =
      serverWs.followups.length > 0
        ? serverWs.followups
        : Array.isArray(localRaw.followups)
        ? localRaw.followups
        : [];
    const mergedDeals =
      serverWs.deals.length > 0
        ? serverWs.deals
        : Array.isArray(localRaw.deals)
        ? localRaw.deals
        : [];
    const mergedInvoices =
      serverWs.invoices.length > 0
        ? serverWs.invoices
        : Array.isArray(localRaw.invoices)
        ? localRaw.invoices
        : [];

    const mergedOrdersMap = new Map<string, WhatsAppOrderItem>();
    for (const o of Array.isArray(localRaw.orders) ? localRaw.orders : []) {
      if (o?.id) mergedOrdersMap.set(o.id, o);
    }
    for (const o of Array.isArray(serverWs.orders) ? serverWs.orders : []) {
      if (!o?.id) continue;
      const prevO = mergedOrdersMap.get(o.id);
      if (!prevO || (o.updatedAtMs || o.createdAtMs || 0) >= (prevO.updatedAtMs || prevO.createdAtMs || 0)) {
        mergedOrdersMap.set(o.id, o);
      }
    }
    const mergedOrders = Array.from(mergedOrdersMap.values()).sort(
      (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)
    );

    return {
      workspace: upgradeToLSGuaratoWorkspace({
        ...serverWs,
        contacts: mergedContacts,
        conversations: mergedConversations,
        internalMessages: mergedInternalMessages,
        orders: mergedOrders,
        followups: mergedFollowups,
        deals: mergedDeals,
        invoices: mergedInvoices,
      }),
      restoredFromLocal: true,
    };
  };

  // Merge remote workspace with local custom data so custom users, contacts, and incoming messages are NEVER lost
  const applyRemoteWorkspace = (
    remoteCompany: CompanyWorkspace,
    remoteTs: number,
    source: 'server' | 'firestore' | 'postgres' = 'firestore',
    isInitialLoad = false
  ) => {
    if (!remoteCompany || !remoteCompany.id) return;
    if (activeCompanyRef.current.id !== remoteCompany.id) return;

    const remoteIsAuthoritativeReset =
      (remoteCompany.contactsResetEpoch || 0) >
      (activeCompanyRef.current.contactsResetEpoch || 0);

    // Protect fresh local edits (e.g. saving CNPJ, logo, menu config) from being overwritten by an older poll/snapshot
    const msSinceLocalEdit = Date.now() - lastLocalMutationAtRef.current;
    if (
      !remoteIsAuthoritativeReset &&
      !isInitialLoad &&
      hasLoadedRemoteRef.current &&
      msSinceLocalEdit < 4000 &&
      (remoteTs === 0 || remoteTs <= lastLocalMutationAtRef.current)
    ) {
      return;
    }

    if (
      !remoteIsAuthoritativeReset &&
      (source === 'server' || source === 'postgres') &&
      !isInitialLoad &&
      remoteTs > 0 &&
      remoteTs <= lastAppliedServerTsRef.current
    ) {
      return;
    }
    if (
      !remoteIsAuthoritativeReset &&
      source === 'firestore' &&
      !isInitialLoad &&
      remoteTs > 0 &&
      remoteTs <= lastAppliedFirestoreTsRef.current
    ) {
      return;
    }

    if ((source === 'server' || source === 'postgres') && remoteTs > 0) {
      lastAppliedServerTsRef.current = remoteTs;
    }
    if (source === 'firestore' && remoteTs > 0) {
      lastAppliedFirestoreTsRef.current = remoteTs;
    }
    if (remoteTs > 0) {
      lastRemoteUpdatedAtRef.current = Math.max(lastRemoteUpdatedAtRef.current, remoteTs);
    }

    // Preserve local config whenever:
    // 1. Source is ephemeral disk ('server'), OR
    // 2. Source is 'firestore' and a dedicated config doc exists, OR
    // 3. Local config timestamp is newer than remoteTs, OR
    // 4. Local config is customized and remote workspace has default seed config!
    const localIsCustomized = !isDefaultSeedConfig(activeCompanyRef.current);
    const remoteIsDefaultSeed = isDefaultSeedConfig(remoteCompany);
    const localConfigIsNewer =
      lastAppliedConfigTsRef.current > 0 && remoteTs < lastAppliedConfigTsRef.current;

    const preserveAuthoritativeConfig =
      !remoteIsAuthoritativeReset &&
      (source === 'server' ||
        (source === 'firestore' && hasRemoteConfigDocRef.current) ||
        localConfigIsNewer ||
        (localIsCustomized && remoteIsDefaultSeed));

    if (remoteIsAuthoritativeReset) {
      hasPendingLocalConfigEditRef.current = false;
      hasPendingLocalWorkspaceEditRef.current = false;
    } else if (localConfigIsNewer || (localIsCustomized && remoteIsDefaultSeed)) {
      hasPendingLocalConfigEditRef.current = true;
    }

    setActiveCompany((prev) => {
      if (prev.id !== remoteCompany.id) return prev;

      const isAuthoritativeReset =
        (remoteCompany.contactsResetEpoch || 0) > (prev.contactsResetEpoch || 0);

      const remoteUsers = Array.isArray(remoteCompany.users) ? remoteCompany.users : [];
      const localUsers = Array.isArray(prev.users) ? prev.users : [];

      const remoteContacts = Array.isArray(remoteCompany.contacts) ? remoteCompany.contacts : [];
      const remoteConvs = Array.isArray(remoteCompany.conversations)
        ? remoteCompany.conversations
        : [];

      let finalContacts: Contact[];
      let finalConversations: Conversation[];
      let anyLocalOperationalPreserved = false;

      if (isAuthoritativeReset) {
        // Server bumped contactsResetEpoch (e.g. tenant isolation reset): replace local cache authoritatively
        finalContacts = remoteContacts;
        finalConversations = remoteConvs;
      } else {
        // Merge contacts so contacts created locally from incoming WhatsApp messages are never lost
        const localContacts = Array.isArray(prev.contacts) ? prev.contacts : [];
        const contactMap = new Map<string, Contact>();
        for (const c of remoteContacts) {
          if (c && c.id) contactMap.set(c.id, c);
        }
        for (const lc of localContacts) {
          if (!lc || !lc.id) continue;
          if (!contactMap.has(lc.id)) {
            contactMap.set(lc.id, lc);
          }
        }
        finalContacts = Array.from(contactMap.values());

        // Merge conversations and union their messages so incoming WhatsApp messages on any PC are never overwritten
        const localConvs = Array.isArray(prev.conversations) ? prev.conversations : [];
        const convMap = new Map<string, Conversation>();
        for (const c of localConvs) {
          if (c && c.id) convMap.set(c.id, c);
        }
        for (const rc of remoteConvs) {
          if (!rc || !rc.id) continue;
          const lc = convMap.get(rc.id);
          if (!lc) {
            convMap.set(rc.id, rc);
          } else {
            const rcDeduped = deduplicateConversationMessages(rc.messages || []);
            const mergedMsgs = deduplicateConversationMessages([
              ...(lc.messages || []),
              ...rcDeduped,
            ]);
            if (mergedMsgs.length > rcDeduped.length) {
              anyLocalOperationalPreserved = true;
            }
            const getSafeRemoteMergeMsgTs = (
              m: Conversation['messages'][number]
            ): number => {
              if (typeof m.timestampMs === 'number' && m.timestampMs > 946_684_800_000) {
                return m.timestampMs;
              }
              const raw = (m.timestamp || '').trim().toLowerCase();
              if (raw === 'agora' || raw === 'hoje') {
                const ep = (m.id || '').match(/(?:^|-)(\d{13})(?:-|$)/);
                return ep ? Number(ep[1]) : 0;
              }
              return parseMessageTimestampMs(m.timestamp, m.id);
            };
            mergedMsgs.sort(
              (a, b) => getSafeRemoteMergeMsgTs(a) - getSafeRemoteMergeMsgTs(b)
            );
            const lastMsgObj = mergedMsgs[mergedMsgs.length - 1];
            const getConvClaimTs = (conv: Conversation): number => {
              let latest = typeof conv.claimedAt === 'number' && conv.claimedAt > 0 ? conv.claimedAt : 0;
              for (let i = (conv.messages || []).length - 1; i >= 0; i -= 1) {
                const m = conv.messages[i];
                if (!m) continue;
                if (
                  (m.id && m.id.startsWith('sys-claim-')) ||
                  (m.sender === 'system' &&
                    (m.text || '').startsWith('Atendimento assumido por '))
                ) {
                  const ts = getReliableMessageEpochMs(m);
                  if (ts > latest) latest = ts;
                  break;
                }
              }
              return latest;
            };
            const getConvReleaseTs = (conv: Conversation): number => {
              let latest =
                typeof conv.claimReleasedAt === 'number' && conv.claimReleasedAt > 0
                  ? conv.claimReleasedAt
                  : 0;
              for (let i = (conv.messages || []).length - 1; i >= 0; i -= 1) {
                const m = conv.messages[i];
                if (!m) continue;
                const txt = m.text || '';
                if (
                  isReopenLifecycleMessage(m) ||
                  (m.sender === 'system' &&
                    (txt.includes('reativou a triagem') ||
                      txt.startsWith('Transferido') ||
                      txt.includes('transferida')))
                ) {
                  const ts = getReliableMessageEpochMs(m);
                  if (ts > latest) latest = ts;
                  break;
                }
              }
              return latest;
            };
            const nowGuardMs = Date.now();
            const ctForGuard = contactMap.get(rc.contactId) || contactMap.get(lc.contactId);
            const guardPhoneKey = phoneMatchKey(ctForGuard?.phone || ctForGuard?.whatsappJid || rc.contactId || '');
            const recentCloseRec =
              recentlyFinalizedConvsRef.current.get(`id:${rc.id}`) ||
              recentlyFinalizedConvsRef.current.get(`ct:${rc.contactId}`) ||
              (guardPhoneKey ? recentlyFinalizedConvsRef.current.get(`ph:${guardPhoneKey}`) : undefined);
            const isRecentlyClosedLocally = Boolean(
              recentCloseRec && nowGuardMs - recentCloseRec.recordedAt < 180_000
            );
            const maxClosedAtMs = Math.max(
              getEffectiveConvClosedAtMs(lc),
              getEffectiveConvClosedAtMs(rc),
              isRecentlyClosedLocally && recentCloseRec ? recentCloseRec.closedAtMs : 0
            );
            const rcIsDefunctAutoClose =
              rc.status === 'finalizada' &&
              lc.status !== 'finalizada' &&
              !isRecentlyClosedLocally &&
              isLegacyAutoCloseReason(rc.closingReason);
            const hasManualReopenAfterClose =
              (typeof lc.reopenedAtMs === 'number' &&
                lc.reopenedAtMs > maxClosedAtMs) ||
              (typeof rc.reopenedAtMs === 'number' &&
                rc.reopenedAtMs > maxClosedAtMs) ||
              mergedMsgs.some((m) => {
                if (!m) return false;
                if (!isReopenLifecycleMessage(m) && !isClaimLifecycleMessage(m)) return false;
                const ts = getReliableMessageEpochMs(m);
                if (ts <= 0) return false;
                return maxClosedAtMs > 0 ? ts > maxClosedAtMs + 1000 : true;
              });
            const isManuallyClosed =
              !rcIsDefunctAutoClose &&
              (isConversationLatestLifecycleClosed(mergedMsgs) ||
                ((isRecentlyClosedLocally || lc.status === 'finalizada' || rc.status === 'finalizada') &&
                  !hasManualReopenAfterClose));

            const lcTransfers = lc.transfersCount || 0;
            const rcTransfers = rc.transfersCount || 0;
            let baseConv: Conversation;
            let preservedLocalClaim = false;
            if (!isManuallyClosed && lc.status === 'finalizada' && rc.status !== 'finalizada') {
              baseConv = rc;
            } else if (!isManuallyClosed && rc.status === 'finalizada' && lc.status !== 'finalizada') {
              baseConv = lc;
              preservedLocalClaim = true;
            } else if (lc.status === 'finalizada' && rc.status !== 'finalizada') {
              baseConv = lc;
            } else if (rc.status === 'finalizada' && lc.status !== 'finalizada') {
              baseConv = rc;
            } else if (rcTransfers > lcTransfers) {
              baseConv = rc;
            } else if (lcTransfers > rcTransfers) {
              baseConv = lc;
              preservedLocalClaim = true;
            } else {
              const localClaimed = Boolean(lc.claimedByAssignee && lc.assigneeId);
              const remoteClaimed = Boolean(rc.claimedByAssignee && rc.assigneeId);
              const localClaimTs = getConvClaimTs(lc);
              const remoteClaimTs = getConvClaimTs(rc);
              const localReleaseTs = getConvReleaseTs(lc);
              const remoteReleaseTs = getConvReleaseTs(rc);
              if (localClaimed) {
                if (remoteClaimed && remoteClaimTs > localClaimTs) {
                  baseConv = rc;
                } else {
                  baseConv = lc;
                  preservedLocalClaim = true;
                }
              } else if (remoteClaimed) {
                if (localReleaseTs > remoteClaimTs && localReleaseTs > 0) {
                  baseConv = lc;
                  preservedLocalClaim = true;
                } else {
                  baseConv = rc;
                }
              } else {
                baseConv = rc;
              }
            }
            if (preservedLocalClaim) {
              anyLocalOperationalPreserved = true;
              hasPendingLocalWorkspaceEditRef.current = true;
              immediatePushRequestedRef.current = true;
            }

            if (isManuallyClosed && rc.status !== 'finalizada') {
              anyLocalOperationalPreserved = true;
              hasPendingLocalWorkspaceEditRef.current = true;
              immediatePushRequestedRef.current = true;
            }

            const closedSource =
              lc.status === 'finalizada' &&
              (lc.closedAtMs || 0) >= (rc.closedAtMs || 0)
                ? lc
                : rc.status === 'finalizada'
                ? rc
                : lc.status === 'finalizada'
                ? lc
                : baseConv;
            const resolvedClosedAtVal =
              closedSource.closedAt || lastMsgObj?.timestamp || baseConv.closedAt;
            const resolvedClosedByVal =
              closedSource.closedBy || closedSource.lastClosedBy || 'Usuário';
            const fallbackClosedMsgTs = mergedMsgs.reduce(
              (acc, m) => Math.max(acc, getReliableMessageEpochMs(m)),
              0
            );
            const resolvedClosedAtMs =
              maxClosedAtMs ||
              (typeof closedSource.closedAtMs === 'number' &&
              closedSource.closedAtMs > 946_684_800_000
                ? closedSource.closedAtMs
                : 0) ||
              fallbackClosedMsgTs ||
              undefined;

            convMap.set(
              rc.id,
              isManuallyClosed
                ? {
                    ...lc,
                    ...baseConv,
                    status: 'finalizada',
                    unanswered: false,
                    unreadCount: 0,
                    claimedByAssignee: false,
                    claimedAt: undefined,
                    aiTriageStatus: undefined,
                    aiTriageTurns: 0,
                    closedAt: resolvedClosedAtVal,
                    closedAtMs: resolvedClosedAtMs,
                    closedBy: resolvedClosedByVal,
                    lastClosedAt:
                      resolvedClosedAtVal ||
                      baseConv.lastClosedAt ||
                      rc.lastClosedAt ||
                      lc.lastClosedAt,
                    lastClosedBy:
                      resolvedClosedByVal ||
                      baseConv.lastClosedBy ||
                      rc.lastClosedBy ||
                      lc.lastClosedBy,
                    closingReason:
                      closedSource.closingReason || 'Encerrado manualmente',
                    closingNote: closedSource.closingNote,
                    reopenedAt: undefined,
                    reopenedAtMs: undefined,
                    reopenedBy: undefined,
                    messages: mergedMsgs,
                    lastMessage: lastMsgObj?.text || baseConv.lastMessage || lc.lastMessage,
                    lastMessageTime:
                      lastMsgObj?.timestamp || baseConv.lastMessageTime || lc.lastMessageTime,
                  }
                : {
                    ...lc,
                    ...baseConv,
                    status: 'aberta',
                    closedAt: undefined,
                    closedAtMs: undefined,
                    closedBy: undefined,
                    closingReason: undefined,
                    closingNote: undefined,
                    lastClosedAt:
                      baseConv.lastClosedAt ||
                      rc.lastClosedAt ||
                      lc.lastClosedAt ||
                      undefined,
                    lastClosedBy:
                      baseConv.lastClosedBy ||
                      rc.lastClosedBy ||
                      lc.lastClosedBy ||
                      undefined,
                    reopenedAt: baseConv.reopenedAt || rc.reopenedAt || lc.reopenedAt,
                    reopenedAtMs:
                      Math.max(
                        baseConv.reopenedAtMs || 0,
                        rc.reopenedAtMs || 0,
                        lc.reopenedAtMs || 0
                      ) || undefined,
                    reopenedBy: baseConv.reopenedBy || rc.reopenedBy || lc.reopenedBy,
                    messages: mergedMsgs,
                    lastMessage: lastMsgObj?.text || baseConv.lastMessage || lc.lastMessage,
                    lastMessageTime:
                      lastMsgObj?.timestamp || baseConv.lastMessageTime || lc.lastMessageTime,
                  }
            );
          }
        }

        // Propagate manual finalization across any duplicate conversations sharing the same contactId or phone
        const closedMetaByKey = new Map<
          string,
          { closedAtMs: number; closedAt?: string; closedBy?: string; closingReason?: string; closingNote?: string }
        >();
        const nowPropMs = Date.now();
        for (const [k, rec] of recentlyFinalizedConvsRef.current.entries()) {
          if (nowPropMs - rec.recordedAt < 180_000) {
            closedMetaByKey.set(k, {
              closedAtMs: rec.closedAtMs,
              closedAt: rec.closedAt,
              closedBy: rec.closedBy,
              closingReason: rec.closingReason,
            });
          } else {
            recentlyFinalizedConvsRef.current.delete(k);
          }
        }
        for (const cv of convMap.values()) {
          if (cv.status !== 'finalizada') continue;
          // Never propagate defunct automatic end-of-day closures across duplicate conversations
          if (isLegacyAutoCloseReason(cv.closingReason)) continue;
          const cvClosedMs = getEffectiveConvClosedAtMs(cv) || 1;
          const ct = contactMap.get(cv.contactId);
          const pk = phoneMatchKey(ct?.phone || ct?.whatsappJid || cv.contactId || '');
          const keys = [`id:${cv.id}`];
          if (cv.contactId) keys.push(`ct:${cv.contactId}`);
          if (pk) keys.push(`ph:${pk}`);
          for (const k of keys) {
            const existingMeta = closedMetaByKey.get(k);
            if (!existingMeta || cvClosedMs > existingMeta.closedAtMs) {
              closedMetaByKey.set(k, {
                closedAtMs: cvClosedMs,
                closedAt: cv.closedAt,
                closedBy: cv.closedBy,
                closingReason: cv.closingReason,
                closingNote: cv.closingNote,
              });
            }
          }
        }
        if (closedMetaByKey.size > 0) {
          for (const [cidKey, cv] of convMap.entries()) {
            if (cv.status === 'finalizada') continue;
            const ct = contactMap.get(cv.contactId);
            const pk = phoneMatchKey(ct?.phone || ct?.whatsappJid || cv.contactId || '');
            const match =
              closedMetaByKey.get(`id:${cv.id}`) ||
              (cv.contactId ? closedMetaByKey.get(`ct:${cv.contactId}`) : undefined) ||
              (pk ? closedMetaByKey.get(`ph:${pk}`) : undefined);
            if (!match) continue;
            // Keep open if reopened/claimed after closure OR if reopenedAtMs is newer than closure
            const hasNewerReopenField =
              typeof cv.reopenedAtMs === 'number' && cv.reopenedAtMs > match.closedAtMs;
            const hasManualReopen = (cv.messages || []).some((m) => {
              if (!isReopenLifecycleMessage(m) && !isClaimLifecycleMessage(m)) return false;
              const ts = getReliableMessageEpochMs(m);
              return ts > match.closedAtMs + 1000;
            });
            if (hasNewerReopenField || hasManualReopen) continue;
            convMap.set(cidKey, {
              ...cv,
              status: 'finalizada',
              unanswered: false,
              unreadCount: 0,
              claimedByAssignee: false,
              claimedAt: undefined,
              aiTriageStatus: undefined,
              aiTriageTurns: 0,
              closedAt: match.closedAt || cv.closedAt,
              closedAtMs: match.closedAtMs,
              closedBy: match.closedBy || cv.closedBy || 'Atendente',
              lastClosedAt: match.closedAt || cv.lastClosedAt,
              lastClosedBy: match.closedBy || cv.lastClosedBy,
              closingReason: match.closingReason || cv.closingReason || 'Encerrado manualmente',
              closingNote: match.closingNote || cv.closingNote,
              reopenedAt: undefined,
              reopenedAtMs: undefined,
              reopenedBy: undefined,
            });
          }
        }

        finalConversations = deduplicateConversationsAndMessages(
          Array.from(convMap.values()),
          finalContacts
        ).sort((a, b) => {
          const ca = contactMap.get(a.contactId)?.createdAt;
          const cb = contactMap.get(b.contactId)?.createdAt;
          return (
            getConversationSortTimestampMs(b, cb) -
            getConversationSortTimestampMs(a, ca)
          );
        });

        // Detect newly synced incoming client messages (e.g. received on backend or another PC)
        // so minimized browsers ALWAYS alert even if workspace sync arrived before Baileys poll.
        if (isInitialLoad) {
          for (const conv of finalConversations) {
            for (const m of conv.messages || []) {
              if (m?.id) seenAlertedClientMsgIdsRef.current.add(m.id);
            }
          }
        } else if (activeUserRef.current) {
          const prevMsgIdsByConv = new Map<string, Set<string>>();
          for (const lc of prev.conversations || []) {
            prevMsgIdsByConv.set(
              lc.id,
              new Set((lc.messages || []).map((m) => m.id))
            );
          }
          const recentCutoff = Date.now() - 5 * 60_000;
          const newlySyncedClientAlerts: Array<{
            convId: string;
            msgId: string;
            contactName: string;
            text: string;
            time: string;
          }> = [];
          for (const conv of finalConversations) {
            if (conv.status === 'finalizada') continue;
            if (
              !isConversationVisibleToUser(
                conv,
                activeUserRef.current,
                activeSectorIdRef.current,
                prev.sectors,
                prev.whatsappConnections
              )
            ) {
              continue;
            }
            const knownIds = prevMsgIdsByConv.get(conv.id);
            const recentMsgs = (conv.messages || []).slice(-5);
            for (const m of recentMsgs) {
              if (!m || !m.id || m.sender !== 'client') continue;
              if (knownIds?.has(m.id)) continue;
              if (seenAlertedClientMsgIdsRef.current.has(m.id)) continue;
              const msgTs = m.timestampMs || parseMessageTimestampMs(m.timestamp, m.id);
              seenAlertedClientMsgIdsRef.current.add(m.id);
              if (msgTs > 0 && msgTs < recentCutoff) continue;
              const ct = contactMap.get(conv.contactId);
              newlySyncedClientAlerts.push({
                convId: conv.id,
                msgId: m.id,
                contactName: ct?.name || ct?.phone || 'Cliente',
                text: m.text || 'Nova mensagem recebida',
                time: m.timestamp || formatCurrentTime(),
              });
            }
          }
          if (newlySyncedClientAlerts.length > 0) {
            const latest = newlySyncedClientAlerts[newlySyncedClientAlerts.length - 1];
            const alertTitle =
              newlySyncedClientAlerts.length > 1
                ? `${newlySyncedClientAlerts.length} novas mensagens no WhatsApp`
                : `WhatsApp de ${latest.contactName}`;
            window.setTimeout(() => {
              setNotifications((prevNotifs) => {
                const existingIds = new Set(prevNotifs.map((n) => n.id));
                const additions = newlySyncedClientAlerts
                  .filter((ev) => !existingIds.has(`notif-wa-${ev.msgId}`))
                  .map((ev) => ({
                    id: `notif-wa-${ev.msgId}`,
                    type: 'mensagem' as const,
                    title: `WhatsApp de ${ev.contactName}`,
                    description: ev.text.slice(0, 90),
                    time: ev.time,
                    read: false,
                    targetSection: 'caixa' as const,
                    targetId: ev.convId,
                  }));
                if (additions.length === 0) return prevNotifs;
                return [...additions, ...prevNotifs].slice(0, 20);
              });
              dispatchAttentionAlert({
                title: alertTitle,
                description: latest.text.slice(0, 120),
                tag: `wa-${latest.convId}`,
                targetSection: 'caixa',
                targetId: latest.convId,
              });
            }, 0);
          }
        }
      }

      const configOverlay: Partial<CompanyWorkspace> = preserveAuthoritativeConfig
        ? extractCompanyConfig(prev)
        : {};

      const remoteInternalMsgs = Array.isArray(remoteCompany.internalMessages)
        ? remoteCompany.internalMessages
        : [];
      const localInternalMsgs = Array.isArray(prev.internalMessages)
        ? prev.internalMessages
        : [];
      const finalInternalMessages = isAuthoritativeReset
        ? remoteInternalMsgs
        : mergeInternalMessages(localInternalMsgs, remoteInternalMsgs);

      const currentUid = activeUserRef.current?.id;
      if (!isInitialLoad && currentUid) {
        const localIds = new Set(localInternalMsgs.map((m) => m.id));
        const newlyReceivedForMe = finalInternalMessages.filter((m) => {
          if (localIds.has(m.id)) return false;
          if (seenInternalMsgIdsRef.current.has(m.id)) return false;
          if ((m.clearedByUsers || []).includes(currentUid)) return false;
          if (m.senderId === currentUid) return false;
          const isForMe =
            !m.recipientId || m.recipientId === 'all' || m.recipientId === currentUid;
          if (!isForMe) return false;
          const isReadByMe = Array.isArray(m.readByUsers)
            ? m.readByUsers.includes(currentUid)
            : Boolean(m.recipientId && m.recipientId !== 'all' && m.read);
          return !isReadByMe;
        });

        if (newlyReceivedForMe.length > 0) {
          for (const incomingInternal of newlyReceivedForMe) {
            seenInternalMsgIdsRef.current.add(incomingInternal.id);
          }
          const latestMsg = newlyReceivedForMe[newlyReceivedForMe.length - 1];
          const isPrivate = latestMsg.recipientId && latestMsg.recipientId !== 'all';
          window.setTimeout(() => {
            addNotification({
              type: 'mensagem',
              title: isPrivate
                ? `Mensagem privada de ${latestMsg.senderName}`
                : `Nova mensagem interna de ${latestMsg.senderName}`,
              description: latestMsg.text.slice(0, 90),
              time: latestMsg.timestamp || formatCurrentTime(),
              targetSection: 'setores',
              targetId: latestMsg.id,
            });
          }, 0);
        }
      } else {
        for (const m of finalInternalMessages) {
          seenInternalMsgIdsRef.current.add(m.id);
        }
      }

      const mergedOrdersMap = new Map<string, WhatsAppOrderItem>();
      if (!isAuthoritativeReset) {
        for (const o of Array.isArray(prev.orders) ? prev.orders : []) {
          if (o?.id) mergedOrdersMap.set(o.id, o);
        }
      }
      for (const o of Array.isArray(remoteCompany.orders) ? remoteCompany.orders : []) {
        if (!o?.id) continue;
        const prevO = mergedOrdersMap.get(o.id);
        if (!prevO || (o.updatedAtMs || o.createdAtMs || 0) >= (prevO.updatedAtMs || prevO.createdAtMs || 0)) {
          mergedOrdersMap.set(o.id, o);
        }
      }
      const finalOrders = Array.from(mergedOrdersMap.values()).sort(
        (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)
      );

      const nextWorkspace = upgradeToLSGuaratoWorkspace({
        ...remoteCompany,
        ...configOverlay,
        id: prev.id,
        users: isAuthoritativeReset
          ? remoteUsers
          : preserveAuthoritativeConfig
          ? prev.users
          : remoteUsers.length > 0
          ? remoteUsers
          : localUsers,
        contacts: finalContacts,
        conversations: finalConversations,
        internalMessages: finalInternalMessages,
        appointments: Array.isArray(remoteCompany.appointments)
          ? remoteCompany.appointments
          : prev.appointments || [],
        orders: finalOrders,
        orderConfig: preserveAuthoritativeConfig
          ? prev.orderConfig
          : remoteCompany.orderConfig || prev.orderConfig,
        businessHours: preserveAuthoritativeConfig
          ? prev.businessHours
          : remoteCompany.businessHours || prev.businessHours || INITIAL_COMPANY.businessHours,
      });

      if (!preserveAuthoritativeConfig) {
        lastSavedConfigJsonRef.current = JSON.stringify(extractCompanyConfig(nextWorkspace));
      }
      if (anyLocalOperationalPreserved) {
        // Keep the push pipeline armed so preserved local claims/messages propagate back to the server immediately
        hasPendingLocalWorkspaceEditRef.current = true;
        isApplyingRemoteRef.current = false;
      } else {
        lastSavedOperationalJsonRef.current = extractOperationalFingerprint(nextWorkspace);
        isApplyingRemoteRef.current = true;
      }
      return nextWorkspace;
    });
    setCloudSyncStatus('synced');
  };

  // Real-time multi-computer sync:
  // - Primary on Railway: PostgreSQL via /api/workspace (storageEngine === 'postgres') with ZERO Firebase usage or limits.
  // - Fallback when DATABASE_URL is not configured: Server disk + localStorage auto-rehydration + Firestore fallback.
  useEffect(() => {
    let cancelled = false;
    let unsubConfig: (() => void) | null = null;
    let unsubWorkspace: (() => void) | null = null;

    const currentCompanyId = activeCompany.id || 'laema';

    const pushCurrentBrowserStateToServer = () => {
      const nowTs = Math.max(Date.now(), lastAppliedConfigTsRef.current || 0);
      const currentComp = activeCompanyRef.current;
      const cid = currentComp.id || 'laema';
      const configObj = extractCompanyConfig(currentComp);
      const { sanitized } = buildSafeCloudWorkspaceJson(currentComp);
      lastSavedConfigJsonRef.current = JSON.stringify(configObj);
      lastSavedOperationalJsonRef.current = extractOperationalFingerprint(currentComp);
      fetch(`/api/workspace?companyId=${encodeURIComponent(cid)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Company-Id': cid,
        },
        body: JSON.stringify({
          companyId: cid,
          config: configObj,
          workspace: { ...sanitized, logoUrl: currentComp.logoUrl, id: cid },
          updatedAt: nowTs,
        }),
      }).catch(() => {});
    };

    const attachFirestoreFallback = () => {
      if (cancelled || postgresBackendActiveRef.current) return;
      const configRef = doc(db, 'companies', `${currentCompanyId}_config`);
      const compRef = doc(db, 'companies', currentCompanyId);

      unsubConfig = onSnapshot(
        configRef,
        (snap) => {
          if (postgresBackendActiveRef.current) return;
          const wasLoaded = hasLoadedFirestoreConfigRef.current;
          hasLoadedFirestoreConfigRef.current = true;
          if (snap.exists()) {
            const data = snap.data() as {
              companyConfig?: string;
              clientUpdatedAt?: number;
            };
            if (data.companyConfig) {
              try {
                const parsedConfig = JSON.parse(
                  data.companyConfig
                ) as Partial<CompanyConfigPayload>;
                const remoteTs =
                  typeof data.clientUpdatedAt === 'number'
                    ? data.clientUpdatedAt
                    : 0;
                hasRemoteConfigDocRef.current = true;
                applyRemoteConfig(parsedConfig, remoteTs, !wasLoaded);
              } catch (parseErr) {
                console.warn('[Laema Cloud Sync] Invalid config JSON:', parseErr);
              }
            }
          }
          if (hasLoadedFirestoreWorkspaceRef.current) {
            hasLoadedRemoteRef.current = true;
          }
        },
        (err) => {
          console.warn('[Laema Cloud Sync] Firestore config listener warning:', err);
          hasLoadedFirestoreConfigRef.current = true;
          if (hasLoadedFirestoreWorkspaceRef.current) {
            hasLoadedRemoteRef.current = true;
          }
        }
      );

      unsubWorkspace = onSnapshot(
        compRef,
        (snap) => {
          if (postgresBackendActiveRef.current) return;
          const wasLoaded = hasLoadedFirestoreWorkspaceRef.current;
          hasLoadedFirestoreWorkspaceRef.current = true;
          if (snap.exists()) {
            const data = snap.data() as {
              companyWorkspace?: string;
              clientUpdatedAt?: number;
            };
            if (data.companyWorkspace) {
              try {
                const remoteCompany = JSON.parse(data.companyWorkspace) as CompanyWorkspace;
                const remoteTs =
                  typeof data.clientUpdatedAt === 'number'
                    ? data.clientUpdatedAt
                    : 0;
                applyRemoteWorkspace(remoteCompany, remoteTs, 'firestore', !wasLoaded);
              } catch (parseErr) {
                console.warn('[Laema Cloud Sync] Invalid workspace JSON:', parseErr);
              }
            }
          }
          if (hasLoadedFirestoreConfigRef.current) {
            hasLoadedRemoteRef.current = true;
          }
        },
        (err) => {
          console.warn('[Laema Cloud Sync] Firestore workspace listener warning:', err);
          hasLoadedFirestoreWorkspaceRef.current = true;
          if (hasLoadedFirestoreConfigRef.current) {
            hasLoadedRemoteRef.current = true;
          }
        }
      );
    };

    let backendSyncInFlight = false;
    const syncFromBackendServer = (isInitial: boolean) => {
      if (!isInitial && backendSyncInFlight) {
        return;
      }
      backendSyncInFlight = true;
      const cid = activeCompanyRef.current.id || currentCompanyId || 'laema';
      const sinceTs = !isInitial
        ? Math.max(lastAppliedServerTsRef.current, lastAppliedConfigTsRef.current)
        : 0;
      const sinceQuery = sinceTs > 0 ? `&since=${sinceTs}` : '';
      fetch(`/api/workspace?companyId=${encodeURIComponent(cid)}${sinceQuery}`, {
        headers: { 'X-Company-Id': cid },
        cache: 'no-store',
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((res) => {
          if (cancelled || !res || activeCompanyRef.current.id !== cid) {
            if (isInitial && !cancelled) attachFirestoreFallback();
            return;
          }

          if (res.appVersion) {
            notifyServerAppVersion(res.appVersion, res.appReleaseDate);
          }

          if (res.notModified) {
            if (res.storageEngine === 'postgres') {
              postgresBackendActiveRef.current = true;
              setCloudSyncStatus('synced');
            }
            return;
          }

          const remoteTs = Number(res.updatedAt) || 0;
          const cfgTs = Number(res.configUpdatedAt) || remoteTs;

          if (res.storageEngine === 'postgres') {
            postgresBackendActiveRef.current = true;
            if (unsubConfig) {
              unsubConfig();
              unsubConfig = null;
            }
            if (unsubWorkspace) {
              unsubWorkspace();
              unsubWorkspace = null;
            }

            const isAuthoritativeServerReset = Boolean(
              (res.workspace &&
                (Number(res.workspace.contactsResetEpoch) || 0) >
                  (activeCompanyRef.current.contactsResetEpoch || 0)) ||
                (res.config &&
                  (Number(res.config.contactsResetEpoch) || 0) >
                    (activeCompanyRef.current.contactsResetEpoch || 0))
            );

            if (res.workspace && res.workspace.id) {
              applyRemoteWorkspace(res.workspace, remoteTs, 'postgres', isInitial);
            }
            if (res.config && typeof res.config === 'object') {
              applyRemoteConfig(
                res.config,
                cfgTs,
                isInitial,
                cid,
                isAuthoritativeServerReset
              );
            }

            hasLoadedFirestoreConfigRef.current = true;
            hasLoadedFirestoreWorkspaceRef.current = true;
            hasLoadedRemoteRef.current = true;
            setCloudSyncStatus('synced');

            // If PostgreSQL is brand-new/empty OR our local browser config is newer than PostgreSQL, push local state to PostgreSQL
            if (
              isInitial &&
              !isAuthoritativeServerReset &&
              ((!res.workspace && !res.config) ||
                (lastAppliedConfigTsRef.current > cfgTs &&
                  !isDefaultSeedConfig(activeCompanyRef.current)))
            ) {
              pushCurrentBrowserStateToServer();
            }
            return;
          }

          // Disk-backed server (when DATABASE_URL is not yet linked on Railway):
          // Apply server disk config/workspace if the server disk has newer data than this browser
          const isAuthoritativeDiskReset = Boolean(
            (res.workspace &&
              (Number(res.workspace.contactsResetEpoch) || 0) >
                (activeCompanyRef.current.contactsResetEpoch || 0)) ||
              (res.config &&
                (Number(res.config.contactsResetEpoch) || 0) >
                  (activeCompanyRef.current.contactsResetEpoch || 0))
          );

          if (
            res.workspace &&
            res.workspace.id &&
            (isAuthoritativeDiskReset || remoteTs > lastAppliedServerTsRef.current)
          ) {
            applyRemoteWorkspace(res.workspace, remoteTs, 'server', isInitial);
          }
          if (
            res.config &&
            typeof res.config === 'object' &&
            (isAuthoritativeDiskReset || cfgTs > lastAppliedConfigTsRef.current)
          ) {
            applyRemoteConfig(
              res.config,
              cfgTs,
              isInitial,
              cid,
              isAuthoritativeDiskReset
            );
          }

          // AUTO-RESTORE AFTER DEPLOY: If a fresh deploy wiped the server disk (remoteTs === 0) or this browser has newer customized settings, push this browser's saved settings back to the server immediately!
          if (
            isInitial &&
            !isAuthoritativeDiskReset &&
            (remoteTs === 0 || lastAppliedConfigTsRef.current > cfgTs) &&
            !isDefaultSeedConfig(activeCompanyRef.current)
          ) {
            pushCurrentBrowserStateToServer();
          }

          if (isInitial) {
            attachFirestoreFallback();
          }
        })
        .catch(() => {
          if (isInitial) attachFirestoreFallback();
        })
        .finally(() => {
          backendSyncInFlight = false;
        });
    };

    triggerWorkspaceSyncRef.current = () => syncFromBackendServer(false);
    syncFromBackendServer(true);
    let lastWorkspacePollAt = Date.now();
    const stopPollTimer = createBackgroundSafeInterval(() => {
      const now = Date.now();
      const minInterval = document.hidden ? 45_000 : 20_000;
      if (now - lastWorkspacePollAt < minInterval) return;
      lastWorkspacePollAt = now;
      syncFromBackendServer(false);
    }, 10_000);
    const handleVisibility = () => {
      if (!document.hidden) {
        lastWorkspacePollAt = Date.now();
        syncFromBackendServer(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      triggerWorkspaceSyncRef.current = null;
      stopPollTimer();
      document.removeEventListener('visibilitychange', handleVisibility);
      if (unsubConfig) unsubConfig();
      if (unsubWorkspace) unsubWorkspace();
    };
  }, [activeCompany.id]);

  // Push local state changes to PostgreSQL (or Server Disk + Firestore fallback), debounced, skipping no-ops
  useEffect(() => {
    if (
      !hasLoadedFirestoreConfigRef.current ||
      !hasLoadedFirestoreWorkspaceRef.current
    ) {
      return;
    }
    if (isApplyingRemoteRef.current) {
      isApplyingRemoteRef.current = false;
      return;
    }
    if (
      !hasPendingLocalConfigEditRef.current &&
      !hasPendingLocalWorkspaceEditRef.current
    ) {
      return;
    }

    const shouldPushConfig = hasPendingLocalConfigEditRef.current;
    const shouldPushWorkspace = hasPendingLocalWorkspaceEditRef.current;

    if (firstPendingWorkspaceEditAtRef.current === 0) {
      firstPendingWorkspaceEditAtRef.current = Date.now();
    }
    const elapsedSinceFirstEdit = Date.now() - firstPendingWorkspaceEditAtRef.current;
    const delayMs = immediatePushRequestedRef.current
      ? 80
      : elapsedSinceFirstEdit >= 1200
      ? 80
      : Math.max(120, 1200 - elapsedSinceFirstEdit);

    const timer = setTimeout(() => {
      const nowTs = Date.now();
      immediatePushRequestedRef.current = false;
      firstPendingWorkspaceEditAtRef.current = 0;
      const configObj = extractCompanyConfig(activeCompany);
      const nextConfigJson = JSON.stringify(configObj);
      const nextOperationalJson = extractOperationalFingerprint(activeCompany);

      const configChanged =
        shouldPushConfig && nextConfigJson !== lastSavedConfigJsonRef.current;
      const operationalChanged =
        shouldPushWorkspace &&
        nextOperationalJson !== lastSavedOperationalJsonRef.current;

      hasPendingLocalConfigEditRef.current = false;
      hasPendingLocalWorkspaceEditRef.current = false;

      if (!configChanged && !operationalChanged) {
        return;
      }

      lastRemoteUpdatedAtRef.current = nowTs;
      if (configChanged) {
        lastSavedConfigJsonRef.current = nextConfigJson;
        lastAppliedConfigTsRef.current = nowTs;
      }
      if (operationalChanged) {
        lastSavedOperationalJsonRef.current = nextOperationalJson;
        lastAppliedFirestoreTsRef.current = nowTs;
      }

      // 1. Always save to backend server (/api/workspace -> PostgreSQL on Railway or local disk cache) isolated by companyId
      // Send ONLY the changed slice (config vs workspace) and serialize pushes so concurrent saves never pile up
      const cid = activeCompany.id || 'laema';
      const workspacePack = operationalChanged
        ? buildSafeCloudWorkspaceJson(activeCompany)
        : null;
      const workspaceJson = workspacePack?.json || '';
      const payloadToServer: Record<string, unknown> = {
        companyId: cid,
        updatedAt: nowTs,
      };
      if (configChanged) {
        payloadToServer.config = configObj;
      }
      if (operationalChanged && workspacePack) {
        payloadToServer.workspace = {
          ...workspacePack.sanitized,
          logoUrl: activeCompany.logoUrl,
          id: cid,
        };
      }

      const serializedBody = JSON.stringify(payloadToServer);
      workspacePushChainRef.current = workspacePushChainRef.current
        .catch(() => {})
        .then(() =>
          fetch(`/api/workspace?companyId=${encodeURIComponent(cid)}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Company-Id': cid,
            },
            body: serializedBody,
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((res) => {
              if (typeof res?.updatedAt === 'number' && res.updatedAt > 0) {
                lastAppliedServerTsRef.current = Math.max(
                  lastAppliedServerTsRef.current,
                  res.updatedAt
                );
              }
              if (res?.storageEngine === 'postgres') {
                postgresBackendActiveRef.current = true;
                setCloudSyncStatus('synced');
              }
            })
            .catch(() => {})
        );

      // 2. When PostgreSQL is active on Railway, completely skip Firebase Firestore (zero quota limits!)
      if (postgresBackendActiveRef.current || firestoreQuotaExceededRef.current) {
        if (postgresBackendActiveRef.current) {
          setCloudSyncStatus('synced');
        }
        return;
      }

      const handleQuotaOrWriteError = (err: unknown, label: string) => {
        if (isFirestoreQuotaError(err)) {
          if (!firestoreQuotaExceededRef.current) {
            firestoreQuotaExceededRef.current = true;
            setCloudSyncStatus('local');
          }
          return;
        }
        console.warn(`[Laema Cloud Sync] Failed to write ${label} to Firestore:`, err);
      };

      if (configChanged) {
        hasRemoteConfigDocRef.current = true;
        const configRef = doc(db, 'companies', `${cid}_config`);
        setDoc(
          configRef,
          {
            companyConfig: nextConfigJson,
            clientUpdatedAt: nowTs,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        )
          .then(() => setCloudSyncStatus('synced'))
          .catch((err) => handleQuotaOrWriteError(err, 'config'));
      }

      if (operationalChanged) {
        const compRef = doc(db, 'companies', cid);
        setDoc(
          compRef,
          {
            companyWorkspace: workspaceJson,
            clientUpdatedAt: nowTs,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        )
          .then(() => setCloudSyncStatus('synced'))
          .catch((err) => handleQuotaOrWriteError(err, 'workspace'));
      }
    }, delayMs);

    return () => clearTimeout(timer);
  }, [activeCompany]);

  const activeUser = useMemo<TeamUser>(() => {
    if (!isSuperAdmin && homeSession && activeCompany.id !== homeSession.homeCompanyId) {
      const crossAllowed =
        homeSession.role === 'master'
          ? DEFAULT_MASTER_SECTIONS.filter((s) => s !== 'redes_sociais')
          : homeSession.allowedSections && homeSession.allowedSections.length > 0
          ? homeSession.allowedSections.filter((s) => s !== 'redes_sociais')
          : DEFAULT_ADMIN_SECTIONS;

      return {
        id: homeSession.userId,
        name: homeSession.name,
        email: homeSession.email,
        role: homeSession.role,
        sectorIds: activeCompany.sectors.map((s) => s.id),
        status: 'online',
        initials: homeSession.initials,
        avatarBg: homeSession.avatarBg,
        allowedSections: crossAllowed,
        linkedCompanyIds: homeSession.linkedCompanyIds,
        passwordProtectedSections: homeSession.passwordProtectedSections,
      };
    }

    return (
      activeCompany.users.find((u) => u.id === activeUserId) || activeCompany.users[0]
    );
  }, [activeCompany, activeUserId, isSuperAdmin, homeSession]);

  const activeUserRef = useRef<TeamUser>(activeUser);
  activeUserRef.current = activeUser;
  const activeSectorIdRef = useRef<string>(activeSectorId);
  activeSectorIdRef.current = activeSectorId;

  // Keep homeSession linked modules and protected sections synced when editing active user in home company
  useEffect(() => {
    if (!homeSession || activeCompany.id !== homeSession.homeCompanyId) return;
    const liveUser = activeCompany.users.find((u) => u.id === homeSession.userId);
    if (!liveUser) return;
    const nextLinked = Array.isArray(liveUser.linkedCompanyIds)
      ? liveUser.linkedCompanyIds
      : [];
    const nextProtected = Array.isArray(liveUser.passwordProtectedSections)
      ? liveUser.passwordProtectedSections
      : [];
    const sameLinked =
      nextLinked.length === homeSession.linkedCompanyIds.length &&
      nextLinked.every((id, idx) => id === homeSession.linkedCompanyIds[idx]);
    const sameProtected =
      nextProtected.length === homeSession.passwordProtectedSections.length &&
      nextProtected.every((id, idx) => id === homeSession.passwordProtectedSections[idx]);
    if (
      sameLinked &&
      sameProtected &&
      liveUser.role === homeSession.role &&
      liveUser.name === homeSession.name &&
      liveUser.email === homeSession.email
    ) {
      return;
    }
    setHomeSession((prev) =>
      prev
        ? {
            ...prev,
            name: liveUser.name,
            email: liveUser.email,
            role: liveUser.role,
            allowedSections: liveUser.allowedSections,
            linkedCompanyIds: nextLinked,
            passwordProtectedSections: nextProtected,
          }
        : prev
    );
  }, [activeCompany.id, activeCompany.users, homeSession]);

  useEffect(() => {
    if (!isAuthenticated) return;
    if (
      activeCompany.saasStatus === 'bloqueado' &&
      !isSuperAdmin &&
      !(activeCompany.id === 'laema' && activeUser?.role === 'master')
    ) {
      clearPersistedAuthSession();
      setIsAuthenticated(false);
      setIsSuperAdmin(false);
      setSaasCompanies([]);
      setHomeSession(null);
      setUnlockedProtectedSections([]);
      showToast(
        `O acesso da empresa "${activeCompany.name}" está temporariamente bloqueado.`,
        'warning'
      );
    }
  }, [
    isAuthenticated,
    activeCompany.id,
    activeCompany.name,
    activeCompany.saasStatus,
    activeUser?.role,
    isSuperAdmin,
  ]);

  // Only the SaaS Master (LAEMA master) can view or switch between SaaS companies.
  // Users, admins, and masters of other companies strictly see only their own company.
  const accessibleLinkedCompanies = useMemo(() => {
    if (isSuperAdmin && activeUser?.role === 'master') {
      return saasCompanies;
    }
    return [];
  }, [isSuperAdmin, activeUser?.role, saasCompanies]);

  const userSectors = useMemo<Sector[]>(() => {
    const allSectors = activeCompany.sectors || [];
    if (allSectors.length === 0) return [];
    const assignedIds = Array.isArray(activeUser?.sectorIds) ? activeUser.sectorIds : [];
    const matched = allSectors.filter((s) => assignedIds.includes(s.id));
    if (matched.length > 0) return matched;
    if (activeUser?.role === 'master') return allSectors;
    return [allSectors[0]];
  }, [activeCompany.sectors, activeUser?.sectorIds, activeUser?.role]);

  // Keep activeSectorId valid whenever company, user, or assigned modules change
  useEffect(() => {
    if (activeSectorId === 'todos' && activeUser?.role === 'master') {
      return;
    }
    if (userSectors.some((s) => s.id === activeSectorId)) {
      return;
    }
    if (
      activeUser?.role === 'master' &&
      userSectors.length === activeCompany.sectors.length &&
      activeCompany.sectors.length > 1
    ) {
      setActiveSectorId('todos');
      return;
    }
    setActiveSectorId(userSectors[0]?.id || activeCompany.sectors[0]?.id || '');
  }, [activeCompany.id, activeCompany.sectors, activeUser?.id, activeUser?.role, userSectors, activeSectorId]);

  const switchActiveSectorWithPassword = async (
    targetSectorId: string,
    password: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const cleanTarget = (targetSectorId || '').trim();
    const cleanPassword = String(password || '');
    if (!cleanTarget) {
      return { ok: false, error: 'Selecione o módulo de atendimento desejado.' };
    }
    if (!cleanPassword) {
      return { ok: false, error: 'Informe sua senha para alterar o módulo.' };
    }

    const originCompanyId = homeSession?.homeCompanyId || activeCompanyRef.current.id;
    const originUserId = homeSession?.userId || activeUser.id;
    const originEmail = homeSession?.email || activeUser.email;

    try {
      const res = await fetch('/api/saas/verify-sector-module', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'LaemaCRM',
        },
        body: JSON.stringify({
          companyId: activeCompanyRef.current.id,
          homeCompanyId: originCompanyId,
          userId: originUserId,
          email: originEmail,
          password: cleanPassword,
          targetSectorId: cleanTarget,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        return {
          ok: false,
          error:
            data?.error ||
            'Senha incorreta ou usuário sem permissão para este módulo.',
        };
      }

      setActiveSectorId(cleanTarget);
      const targetSectorObj = activeCompanyRef.current.sectors.find(
        (s) => s.id === cleanTarget
      );
      const targetName =
        cleanTarget === 'todos'
          ? 'Todos os módulos'
          : targetSectorObj?.name || 'Módulo selecionado';

      setSelectedConversationId(null);
      showToast(`Módulo ativo alterado para: ${targetName}`, 'success');
      return { ok: true };
    } catch {
      return {
        ok: false,
        error: 'Erro de comunicação com o servidor ao validar a senha.',
      };
    }
  };

  const pageBootTsRef = useRef<number>(Date.now());
  const lastIncomingTsRef = useRef<number>(0);
  const lastIncomingTsByLineRef = useRef<Map<string, number>>(new Map());
  const lastMetaIncomingTsRef = useRef<number>(Date.now());
  const seenIncomingIdsRef = useRef<Set<string>>(new Set());
  const seenAlertedClientMsgIdsRef = useRef<Set<string>>(new Set());
  const seenInternalMsgIdsRef = useRef<Set<string>>(new Set());
  const seenMetaIdsRef = useRef<Set<string>>(new Set());
  const seenFollowUpEventsRef = useRef<Set<string>>(new Set());
  const autoReplyCooldownRef = useRef<Map<string, number>>(new Map());
  const waBookingSessionsRef = useRef<Map<string, WhatsAppBookingSession>>(new Map());
  const waOrderSessionsRef = useRef<Map<string, WaOrderSession>>(new Map());
  const aiTriageInFlightRef = useRef<Set<string>>(new Set());
  const recentlyFinalizedConvsRef = useRef<
    Map<
      string,
      {
        closedAtMs: number;
        closedAt?: string;
        closedBy?: string;
        closingReason?: string;
        recordedAt: number;
      }
    >
  >(new Map());
  const activeCompanyRef = useRef<CompanyWorkspace>(activeCompany);
  const lastAutoSyncedContactsCountRef = useRef<number>(-1);
  const lastAutoSyncedContactsByLineRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    activeCompanyRef.current = activeCompany;
  }, [activeCompany]);

  useEffect(() => {
    lastIncomingTsRef.current = 0;
    lastIncomingTsByLineRef.current.clear();
    seenIncomingIdsRef.current.clear();
    seenAlertedClientMsgIdsRef.current.clear();
    waBookingSessionsRef.current.clear();
    waOrderSessionsRef.current.clear();
    aiTriageInFlightRef.current.clear();
    recentlyFinalizedConvsRef.current.clear();
    lastAutoSyncedContactsCountRef.current = -1;
    lastAutoSyncedContactsByLineRef.current.clear();
  }, [activeCompany.id]);

  // Persist to localStorage automatically (debounced so large workspaces NEVER block clicks/rendering)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const cfgTs = lastAppliedConfigTsRef.current || lastLocalMutationAtRef.current || Date.now();
      const wsTs = lastAppliedServerTsRef.current || cfgTs;

      try {
        localStorage.setItem(
          CONFIG_BACKUP_STORAGE_KEY,
          JSON.stringify({
            companyId: activeCompany.id,
            config: extractCompanyConfig(activeCompany),
            updatedAt: cfgTs,
          })
        );
      } catch {
        // Ignore config backup error
      }

      // Keep localStorage lightweight & fast (full workspace is persisted in PostgreSQL)
      const compactCompany: CompanyWorkspace =
        activeCompany.conversations.length > 250
          ? {
              ...activeCompany,
              conversations: activeCompany.conversations.slice(0, 250).map((cv) => ({
                ...cv,
                messages: cv.messages.slice(-50),
              })),
            }
          : activeCompany;

      const sanitizedCompact = sanitizeWorkspaceForCloud(compactCompany, 120_000);
      const persistSnapshot = {
        company: { ...sanitizedCompact, logoUrl: activeCompany.logoUrl },
        activeUserId,
        notifications,
        configUpdatedAt: cfgTs,
        workspaceUpdatedAt: wsTs,
      };

      try {
        localStorage.setItem(
          getCompanyCacheStorageKey(activeCompany.id),
          JSON.stringify({
            company: persistSnapshot.company,
            configUpdatedAt: cfgTs,
            workspaceUpdatedAt: wsTs,
          })
        );
      } catch {}

      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            ...persistSnapshot,
            company: compactCompany,
          })
        );
      } catch {
        // Fallback: if workspace exceeds 5MB browser localStorage quota, store sanitized workspace with /api/whatsapp/media-raw URLs
        try {
          const fallbackCompany: CompanyWorkspace =
            compactCompany.conversations.length > 120
              ? {
                  ...sanitizedCompact,
                  conversations: sanitizedCompact.conversations.slice(0, 120).map((cv) => ({
                    ...cv,
                    messages: cv.messages.slice(-30),
                  })),
                }
              : sanitizedCompact;
          localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
              ...persistSnapshot,
              company: { ...fallbackCompany, logoUrl: activeCompany.logoUrl },
            })
          );
        } catch {
          // Ignore if still exceeded
        }
      }
    }, 900);

    return () => window.clearTimeout(timer);
  }, [activeCompany, activeUserId, notifications]);

  // O(N) Map-indexed batch merger for BOTH live incoming batches and historical sync dumps
  const batchMergeWhatsAppMessages = (
    comp: CompanyWorkspace,
    incomingMsgs: IncomingBaileysMessage[],
    options?: {
      silentHistory?: boolean;
      liveCutoffTs?: number;
      lineMeta?: {
        connectionId: string;
        connectionLabel: string;
        assignedUserId?: string;
        sectorId?: string;
      };
    }
  ): {
    nextContacts: Contact[];
    nextConversations: Conversation[];
    importedMessages: number;
    importedConversations: number;
    liveMessagesDelta: number;
    liveIncomingEvents: Array<{
      msg: IncomingBaileysMessage;
      convId: string;
      replyJid: string;
      timeStr: string;
      normalizedIncomingKey: string;
      deterministicKey: string;
      wasClaimedByHuman: boolean;
      wasReopened: boolean;
    }>;
  } => {
    const silentHistory = Boolean(options?.silentHistory);
    const liveCutoffTs = options?.liveCutoffTs ?? 0;
    const targetConnId = options?.lineMeta?.connectionId || 'default';
    const targetConnLabel = options?.lineMeta?.connectionLabel || 'Linha Principal';
    const targetAssignedUserId = options?.lineMeta?.assignedUserId || '';
    const targetSectorId = options?.lineMeta?.sectorId || comp.sectors[0]?.id || '';

    const nextContacts = [...comp.contacts];
    const nextConversations = comp.conversations.map((c) => ({
      ...c,
      messages: [...c.messages],
    }));

    // Build O(1) lookup indices once
    const contactIdxById = new Map<string, number>();
    const contactIdxByJid = new Map<string, number>();
    const contactIdxByPhoneKey = new Map<string, number>();
    const contactIdxByRawDigits = new Map<string, number>();

    for (let i = 0; i < nextContacts.length; i += 1) {
      const c = nextContacts[i];
      contactIdxById.set(c.id, i);
      if (c.whatsappJid && !contactIdxByJid.has(c.whatsappJid)) {
        contactIdxByJid.set(c.whatsappJid, i);
      }
      const pk = phoneMatchKey(c.phone);
      if (pk && !contactIdxByPhoneKey.has(pk)) {
        contactIdxByPhoneKey.set(pk, i);
      }
      const rawD = c.phone.replace(/\D/g, '');
      if (rawD && !contactIdxByRawDigits.has(rawD)) {
        contactIdxByRawDigits.set(rawD, i);
      }
    }

    const convIdxById = new Map<string, number>();
    const convIdxByContactId = new Map<string, number>();
    const convIdxByPhoneKey = new Map<string, number>();
    const convIdxByAnyPhoneKey = new Map<string, number>();
    const msgIdxMapByConvIdx = new Map<number, Map<string, number>>();

    for (let i = 0; i < nextConversations.length; i += 1) {
      const cv = nextConversations[i];
      const ctIdx = contactIdxById.get(cv.contactId);
      const ctObj = ctIdx !== undefined ? nextContacts[ctIdx] : undefined;
      const pk = phoneMatchKey(ctObj?.phone || ctObj?.whatsappJid || cv.contactId || '');
      if (pk && !convIdxByAnyPhoneKey.has(pk)) {
        convIdxByAnyPhoneKey.set(pk, i);
      }
      const cvConnId = cv.connectionId || 'default';
      if (cvConnId !== targetConnId) continue;
      convIdxById.set(cv.id, i);
      if (cv.contactId && !convIdxByContactId.has(cv.contactId)) {
        convIdxByContactId.set(cv.contactId, i);
      }
      if (pk && !convIdxByPhoneKey.has(pk)) {
        convIdxByPhoneKey.set(pk, i);
      }
    }

    const getMsgIdxMap = (cIdx: number): Map<string, number> => {
      let map = msgIdxMapByConvIdx.get(cIdx);
      if (!map) {
        map = new Map<string, number>();
        const msgs = nextConversations[cIdx].messages;
        for (let j = 0; j < msgs.length; j += 1) {
          map.set(msgs[j].id, j);
          const stanzaId = getCanonicalWaStanzaId(msgs[j]);
          if (stanzaId) {
            map.set(`wa-in-${stanzaId}`, j);
          }
        }
        msgIdxMapByConvIdx.set(cIdx, map);
      }
      return map;
    };

    let importedMessages = 0;
    let liveMessagesDelta = 0;
    const touchedConvIdxs = new Set<number>();
    const liveIncomingEvents: Array<{
      msg: IncomingBaileysMessage;
      convId: string;
      replyJid: string;
      timeStr: string;
      normalizedIncomingKey: string;
      deterministicKey: string;
      wasClaimedByHuman: boolean;
      wasReopened: boolean;
    }> = [];

    const sortedMsgs = [...incomingMsgs].sort(
      (a, b) => (a.timestamp || 0) - (b.timestamp || 0)
    );

    for (const msg of sortedMsgs) {
      if (!msg || !msg.id) continue;
      const replyJid = msg.replyJid || msg.remoteJid;
      const jidDigits = replyJid ? replyJid.split('@')[0].split(':')[0].replace(/\D/g, '') : '';
      const normalizedIncomingKey = phoneMatchKey(msg.phone || '');
      const rawDigits = (msg.phone || '').replace(/\D/g, '');
      const deterministicKey = jidDigits || normalizedIncomingKey || rawDigits || msg.id;
      const lidDigits = msg.lidJid
        ? msg.lidJid.split('@')[0].replace(/\D/g, '')
        : '';
      const timeStr = formatCurrentTime(msg.timestamp);
      const isFromMeMsg = Boolean(msg.fromMe);

      let existingIdx: number | undefined;
      if (replyJid && contactIdxByJid.has(replyJid)) {
        existingIdx = contactIdxByJid.get(replyJid);
      } else if (lidDigits && contactIdxByRawDigits.has(lidDigits)) {
        existingIdx = contactIdxByRawDigits.get(lidDigits);
      } else if (normalizedIncomingKey && contactIdxByPhoneKey.has(normalizedIncomingKey)) {
        existingIdx = contactIdxByPhoneKey.get(normalizedIncomingKey);
      }

      let resolvedContact: Contact;
      if (existingIdx !== undefined) {
        const cur = nextContacts[existingIdx];
        const curDigits = cur.phone.replace(/\D/g, '');
        const needsPhoneRepair =
          (Boolean(lidDigits) && curDigits === lidDigits) ||
          (!curDigits.startsWith('55') && curDigits.length >= 14);
        const needsNameUpgrade =
          isLikelyRawPhoneOrLid(cur.name) &&
          Boolean(msg.pushName) &&
          !isLikelyRawPhoneOrLid(msg.pushName);

        if (needsPhoneRepair || needsNameUpgrade || (replyJid && cur.whatsappJid !== replyJid)) {
          resolvedContact = {
            ...cur,
            phone: needsPhoneRepair ? msg.phone : cur.phone,
            name: needsNameUpgrade ? msg.pushName : cur.name,
            whatsappJid: replyJid || cur.whatsappJid,
            source: cur.source || 'whatsapp',
          };
          nextContacts[existingIdx] = resolvedContact;
          if (replyJid) contactIdxByJid.set(replyJid, existingIdx);
          const repairedPk = phoneMatchKey(resolvedContact.phone);
          if (repairedPk) {
            contactIdxByPhoneKey.set(repairedPk, existingIdx);
            const existingConvForCt = convIdxByContactId.get(resolvedContact.id);
            if (existingConvForCt !== undefined) {
              if (!convIdxByPhoneKey.has(repairedPk)) {
                convIdxByPhoneKey.set(repairedPk, existingConvForCt);
              }
              if (!convIdxByAnyPhoneKey.has(repairedPk)) {
                convIdxByAnyPhoneKey.set(repairedPk, existingConvForCt);
              }
            }
          }
        } else {
          resolvedContact = cur;
        }
      } else {
        resolvedContact = {
          id: `ct-wa-${deterministicKey}`,
          name: msg.pushName || msg.phone,
          phone: msg.phone,
          address: 'Contato via WhatsApp',
          nicheValue: 'Atendimento WhatsApp',
          propertyType: 'WhatsApp',
          tags: [silentHistory ? 'WhatsApp' : 'Novo lead'],
          assigneeId: targetAssignedUserId,
          connectionId: targetConnId,
          notes: silentHistory
            ? `Contato sincronizado a partir do histórico do WhatsApp (${targetConnLabel}).`
            : `Contato criado automaticamente a partir de mensagem recebida no WhatsApp (${targetConnLabel}).`,
          whatsappJid: replyJid,
          source: 'whatsapp',
          createdAt: new Date(msg.timestamp || Date.now()).toLocaleDateString('pt-BR'),
        };
        const newIdx = nextContacts.length;
        nextContacts.push(resolvedContact);
        contactIdxById.set(resolvedContact.id, newIdx);
        if (replyJid) contactIdxByJid.set(replyJid, newIdx);
        if (normalizedIncomingKey) contactIdxByPhoneKey.set(normalizedIncomingKey, newIdx);
        if (rawDigits) contactIdxByRawDigits.set(rawDigits, newIdx);
      }

      const expectedConvId =
        targetConnId === 'default'
          ? `conv-wa-${deterministicKey}`
          : `conv-wa-${targetConnId}-${deterministicKey}`;

      let convIdx: number | undefined;
      if (convIdxById.has(expectedConvId)) {
        convIdx = convIdxById.get(expectedConvId);
      } else if (convIdxByContactId.has(resolvedContact.id)) {
        convIdx = convIdxByContactId.get(resolvedContact.id);
      } else if (normalizedIncomingKey && convIdxByPhoneKey.has(normalizedIncomingKey)) {
        convIdx = convIdxByPhoneKey.get(normalizedIncomingKey);
      } else if (normalizedIncomingKey && convIdxByAnyPhoneKey.has(normalizedIncomingKey)) {
        convIdx = convIdxByAnyPhoneKey.get(normalizedIncomingKey);
      }

      const expectedMsgId = `wa-in-${msg.id}`;
      const isHistorySyncMsg = Boolean(msg.isHistorySync);
      let isLiveRealtimeMsg =
        !silentHistory &&
        !isFromMeMsg &&
        !isHistorySyncMsg &&
        liveCutoffTs > 0 &&
        msg.timestamp >= liveCutoffTs;

      const recentlyClosedForIncoming =
        recentlyFinalizedConvsRef.current.get(`id:${expectedConvId}`) ||
        recentlyFinalizedConvsRef.current.get(`ct:${resolvedContact.id}`) ||
        (normalizedIncomingKey
          ? recentlyFinalizedConvsRef.current.get(`ph:${normalizedIncomingKey}`)
          : undefined);
      const isClosedByRecentGuard = Boolean(
        recentlyClosedForIncoming &&
          Date.now() - recentlyClosedForIncoming.recordedAt < 180_000
      );

      // Compute the effective closing timestamp for an existing finalized conversation (or recent local close)
      const existingConvForCheck =
        convIdx !== undefined ? nextConversations[convIdx] : undefined;
      const existingEffectiveCloseMs = existingConvForCheck
        ? Math.max(
            getEffectiveConvClosedAtMs(existingConvForCheck),
            isClosedByRecentGuard && recentlyClosedForIncoming
              ? recentlyClosedForIncoming.closedAtMs
              : 0
          )
        : isClosedByRecentGuard && recentlyClosedForIncoming
        ? recentlyClosedForIncoming.closedAtMs
        : 0;
      const fallbackLegacyCloseMs =
        existingEffectiveCloseMs > 0
          ? existingEffectiveCloseMs
          : existingConvForCheck && existingConvForCheck.messages.length > 0
          ? existingConvForCheck.messages.reduce(
              (acc, m) => Math.max(acc, getReliableMessageEpochMs(m)),
              0
            )
          : 0;

      // A genuine brand-new real-time client message arriving AFTER closure MUST open
      // straight into the Inbox (TODAS / FILA) with the timer reset to zero — never buried in FECHADAS.
      // History syncs, old reconnect backfills (isHistorySync), fromMe echoes, and older messages NEVER reopen.
      const nowArrivalMs = Date.now();
      const arrivalQueuedMs =
        typeof msg.queuedAt === 'number' && msg.queuedAt > 946_684_800_000
          ? msg.queuedAt
          : nowArrivalMs;
      const isExistingDefunctAutoClose = Boolean(
        existingConvForCheck?.status === 'finalizada' &&
          isLegacyAutoCloseReason(existingConvForCheck.closingReason)
      );
      const justManuallyClosedSecondsAgo = Boolean(
        isClosedByRecentGuard &&
          recentlyClosedForIncoming &&
          !isLegacyAutoCloseReason(recentlyClosedForIncoming.closingReason) &&
          nowArrivalMs - recentlyClosedForIncoming.closedAtMs < 5_000 &&
          msg.timestamp <= recentlyClosedForIncoming.closedAtMs + 2_000
      );
      const isGenuineNewClientArrival =
        !silentHistory &&
        !isFromMeMsg &&
        !isHistorySyncMsg &&
        !justManuallyClosedSecondsAgo &&
        msg.timestamp > 946_684_800_000 &&
        (isExistingDefunctAutoClose
          ? Math.abs(nowArrivalMs - msg.timestamp) <= 24 * 60 * 60 * 1000
          : fallbackLegacyCloseMs > 0
          ? msg.timestamp > fallbackLegacyCloseMs + 2_000 ||
            (arrivalQueuedMs > fallbackLegacyCloseMs + 2_000 &&
              msg.timestamp >= fallbackLegacyCloseMs - 90_000 &&
              Math.abs(nowArrivalMs - msg.timestamp) <= 15 * 60 * 1000)
          : msg.timestamp >= nowArrivalMs - 24 * 60 * 60 * 1000);

      if (
        (existingConvForCheck?.status === 'finalizada' || isClosedByRecentGuard) &&
        !isGenuineNewClientArrival
      ) {
        isLiveRealtimeMsg = false;
      }

      const chatMsg = {
        id: expectedMsgId,
        waMessageId: msg.id,
        waParticipant: msg.participant || undefined,
        sender: isFromMeMsg ? ('agent' as const) : ('client' as const),
        type: (msg.type || 'text') as any,
        text: msg.text,
        timestamp: timeStr,
        timestampMs: msg.timestamp,
        mediaUrl: msg.mediaUrl,
        duration: msg.duration,
        fileName: msg.fileName,
        read:
          silentHistory ||
          isFromMeMsg ||
          (!isLiveRealtimeMsg && !isGenuineNewClientArrival),
        replyTo: msg.quoted?.stanzaId
          ? {
              messageId: `wa-in-${msg.quoted.stanzaId}`,
              waMessageId: msg.quoted.stanzaId,
              sender: msg.quoted.fromMe ? ('agent' as const) : ('client' as const),
              senderName: msg.quoted.fromMe
                ? comp.name
                : msg.quoted.senderName || resolvedContact.name || msg.pushName || msg.phone,
              text: msg.quoted.text || 'Mensagem citada',
              participant: msg.quoted.participant,
            }
          : undefined,
      };

      if (convIdx !== undefined) {
        const conv = nextConversations[convIdx];
        const msgMap = getMsgIdxMap(convIdx);
        const existingMsgIdx = msgMap.get(expectedMsgId);
        if (existingMsgIdx !== undefined) {
          const existingMsg = conv.messages[existingMsgIdx];
          if (!existingMsg.mediaUrl && chatMsg.mediaUrl) {
            conv.messages[existingMsgIdx] = {
              ...existingMsg,
              mediaUrl: chatMsg.mediaUrl,
              fileName: existingMsg.fileName || chatMsg.fileName,
            };
            touchedConvIdxs.add(convIdx);
          }
          continue;
        }
        if (isFromMeMsg) {
          const rawEchoParsed = parseEmbeddedAgentHeader(msg.text || '');
          const normOutboundRaw = normalizeMsgCompareText(msg.text);
          const normOutboundClean = normalizeMsgCompareText(rawEchoParsed.cleanBody);
          const normOutboundHeader = normalizeMsgCompareText(rawEchoParsed.headerName);

          let matchedOutboundIdx = -1;
          for (let j = conv.messages.length - 1; j >= 0; j -= 1) {
            const m = conv.messages[j];
            if (m.sender === 'client') continue;
            if (m.waMessageId && m.waMessageId.replace(/^wa-in-/, '') === msg.id) {
              matchedOutboundIdx = j;
              break;
            }
            const existingBody = normalizeMsgCompareText(m.text);
            const existingSender = normalizeMsgCompareText(m.senderName);
            const textMatches =
              Boolean(existingBody) &&
              (existingBody === normOutboundRaw ||
                (existingBody === normOutboundClean &&
                  (!existingSender ||
                    !normOutboundHeader ||
                    existingSender === normOutboundHeader)));
            const mediaMatches =
              Boolean(msg.type && msg.type !== 'text') &&
              m.type === msg.type &&
              normalizeMsgCompareText(m.fileName || m.text) ===
                normalizeMsgCompareText(msg.fileName || msg.text);

            if (!textMatches && !mediaMatches) continue;

            const existingTs =
              typeof m.timestampMs === 'number' && m.timestampMs > 946_684_800_000
                ? m.timestampMs
                : parseMessageTimestampMs(m.timestamp, m.id, resolvedContact.createdAt);
            const sameFormattedMinute =
              Boolean(m.timestamp && timeStr) && m.timestamp.trim() === timeStr.trim();
            if (sameFormattedMinute || Math.abs(existingTs - msg.timestamp) <= 600_000) {
              matchedOutboundIdx = j;
              break;
            }
          }

          if (matchedOutboundIdx >= 0) {
            const prevLocalMsg = conv.messages[matchedOutboundIdx];
            if (!prevLocalMsg.waMessageId) {
              conv.messages[matchedOutboundIdx] = {
                ...prevLocalMsg,
                waMessageId: msg.id,
                mediaUrl: prevLocalMsg.mediaUrl || chatMsg.mediaUrl,
                fileName: prevLocalMsg.fileName || chatMsg.fileName,
              };
              msgMap.set(expectedMsgId, matchedOutboundIdx);
              touchedConvIdxs.add(convIdx);
            }
            continue;
          }
          const normOutboundTxt = normOutboundRaw;
          // If this conversation is already finalized and WhatsApp echoes back a closing notice
          // or an old automated bot message, skip appending it as a human attendant message
          if (
            conv.status === 'finalizada' &&
            (normOutboundTxt.startsWith('seu atendimento foi finalizado') ||
              normOutboundTxt.includes('seu atendimento foi finalizado. caso precise') ||
              (typeof conv.closedAtMs === 'number' &&
                conv.closedAtMs > 0 &&
                msg.timestamp <= conv.closedAtMs + 60_000))
          ) {
            continue;
          }
        }

        const wasFinished = conv.status === 'finalizada' || isClosedByRecentGuard;
        const shouldReopenForNewClientMsg = wasFinished && isGenuineNewClientArrival;
        const wasClaimedByHuman = wasFinished
          ? false
          : Boolean(conv.claimedByAssignee);

        if (shouldReopenForNewClientMsg) {
          const reopenNowMs = Math.max(
            Date.now(),
            fallbackLegacyCloseMs + 2500,
            msg.timestamp
          );
          const prevClosedAt = conv.closedAt
            ? ensureMessageTimestampWithDate(
                conv.closedAt,
                undefined,
                resolvedContact.createdAt
              )
            : getLastClosingLifecycleTimestamp(
                conv.messages,
                resolvedContact.createdAt
              ) || conv.lastClosedAt;
          const prevClosedBy = conv.closedBy || conv.lastClosedBy;
          const reopenMarkerId = `sys-reopen-client-${expectedMsgId}`;
          const hasRecentClientReopenBanner = conv.messages.some((m) => {
            if (m.sender !== 'system') return false;
            const mtxt = m.text || '';
            if (
              !m.id.startsWith('sys-reopen-client-') &&
              !mtxt.startsWith('Nova mensagem do cliente — conversa aberta')
            ) {
              return false;
            }
            if (m.id === reopenMarkerId || m.id.endsWith(expectedMsgId)) return true;
            const ts = getReliableMessageEpochMs(m);
            return ts > 0 && Math.abs(reopenNowMs - ts) <= 120_000;
          });
          if (!msgMap.has(reopenMarkerId) && !hasRecentClientReopenBanner) {
            msgMap.set(reopenMarkerId, conv.messages.length);
            conv.messages.push({
              id: reopenMarkerId,
              sender: 'system',
              type: 'system',
              text: `Nova mensagem do cliente — conversa aberta na Caixa de Entrada em ${timeStr}${
                prevClosedAt ? ` · Último fechamento: ${prevClosedAt}` : ''
              }.`,
              timestamp: timeStr,
              timestampMs: reopenNowMs - 1,
            });
          }
          chatMsg.timestampMs = Math.max(msg.timestamp, reopenNowMs);
          chatMsg.read = false;
          msgMap.set(expectedMsgId, conv.messages.length);
          conv.messages.push(chatMsg);

          conv.status = 'aberta';
          conv.sectorId = targetSectorId || conv.sectorId;
          conv.assigneeId = targetAssignedUserId || '';
          conv.claimedByAssignee = false;
          conv.claimedAt = undefined;
          conv.claimReleasedAt = reopenNowMs;
          conv.aiTriageStatus = undefined;
          conv.aiTriageTurns = 0;
          conv.aiTransferredSectorName = undefined;
          conv.aiTransferReason = undefined;
          conv.closingReason = undefined;
          conv.closingNote = undefined;
          conv.closedAt = undefined;
          conv.closedAtMs = undefined;
          conv.closedBy = undefined;
          conv.lastClosedAt = prevClosedAt;
          conv.lastClosedBy = prevClosedBy;
          conv.reopenedAt = timeStr;
          conv.reopenedAtMs = reopenNowMs;
          conv.reopenedBy = 'Cliente (WhatsApp)';
          conv.startedAt = timeStr;
          conv.durationMinutes = 0;
          conv.firstResponseMinutes = 0;
          conv.connectionId = targetConnId;
          conv.connectionLabel = targetConnLabel;
          conv.unreadCount = (conv.unreadCount || 0) + 1;
          conv.unanswered = true;

          // Release recent-close lock since a genuinely new message arrived after closing
          recentlyFinalizedConvsRef.current.delete(`id:${conv.id}`);
          if (conv.contactId) recentlyFinalizedConvsRef.current.delete(`ct:${conv.contactId}`);
          if (normalizedIncomingKey) {
            recentlyFinalizedConvsRef.current.delete(`ph:${normalizedIncomingKey}`);
          }

          if (isLiveRealtimeMsg || Date.now() - msg.timestamp < 10 * 60_000) {
            liveMessagesDelta += 1;
            liveIncomingEvents.push({
              msg,
              convId: conv.id,
              replyJid,
              timeStr,
              normalizedIncomingKey,
              deterministicKey,
              wasClaimedByHuman: false,
              wasReopened: true,
            });
          }
        } else if (wasFinished) {
          // Stale/history/echo message on a finalized conversation: record silently, keep closed
          msgMap.set(expectedMsgId, conv.messages.length);
          conv.messages.push(chatMsg);
          conv.status = 'finalizada';
          conv.unanswered = false;
          conv.unreadCount = 0;
        } else {
          msgMap.set(expectedMsgId, conv.messages.length);
          conv.messages.push(chatMsg);
          if (
            !silentHistory &&
            isFromMeMsg &&
            liveCutoffTs > 0 &&
            msg.timestamp >= liveCutoffTs
          ) {
            conv.unanswered = false;
          }
          if (isLiveRealtimeMsg) {
            conv.status = 'aberta';
            conv.connectionId = targetConnId;
            conv.connectionLabel = targetConnLabel;
            conv.unreadCount = (conv.unreadCount || 0) + 1;
            conv.unanswered = true;
            liveMessagesDelta += 1;
            liveIncomingEvents.push({
              msg,
              convId: conv.id,
              replyJid,
              timeStr,
              normalizedIncomingKey,
              deterministicKey,
              wasClaimedByHuman,
              wasReopened: false,
            });
          }
        }
        importedMessages += 1;
        touchedConvIdxs.add(convIdx);
      } else {
        const keepClosedForStaleRecentGuard =
          isClosedByRecentGuard &&
          Boolean(recentlyClosedForIncoming) &&
          !isGenuineNewClientArrival;
        const newConv: Conversation =
          keepClosedForStaleRecentGuard && recentlyClosedForIncoming
            ? {
                id: expectedConvId,
                contactId: resolvedContact.id,
                connectionId: targetConnId,
                connectionLabel: targetConnLabel,
                sectorId: targetSectorId,
                assigneeId: targetAssignedUserId,
                status: 'finalizada',
                unanswered: false,
                unreadCount: 0,
                closedAt: recentlyClosedForIncoming.closedAt,
                closedAtMs: recentlyClosedForIncoming.closedAtMs,
                closedBy: recentlyClosedForIncoming.closedBy || 'Atendente',
                closingReason:
                  recentlyClosedForIncoming.closingReason || 'Encerrado manualmente',
                lastMessage: msg.text,
                lastMessageTime: timeStr,
                startedAt: timeStr,
                durationMinutes: 0,
                firstResponseMinutes: 0,
                transfersCount: 0,
                messages: [chatMsg],
              }
            : {
                id: expectedConvId,
                contactId: resolvedContact.id,
                connectionId: targetConnId,
                connectionLabel: targetConnLabel,
                sectorId: targetSectorId,
                assigneeId: targetAssignedUserId,
                status: 'aberta',
                unanswered: !isFromMeMsg,
                unreadCount: isLiveRealtimeMsg || isGenuineNewClientArrival ? 1 : 0,
                lastMessage: msg.text,
                lastMessageTime: timeStr,
                startedAt: timeStr,
                durationMinutes: 0,
                firstResponseMinutes: 0,
                transfersCount: 0,
                messages: [chatMsg],
              };
        const newConvIdx = nextConversations.length;
        nextConversations.push(newConv);
        convIdxById.set(newConv.id, newConvIdx);
        convIdxByContactId.set(resolvedContact.id, newConvIdx);
        if (normalizedIncomingKey) {
          convIdxByPhoneKey.set(normalizedIncomingKey, newConvIdx);
          convIdxByAnyPhoneKey.set(normalizedIncomingKey, newConvIdx);
        }
        const newMsgMap = new Map<string, number>();
        newMsgMap.set(expectedMsgId, 0);
        msgIdxMapByConvIdx.set(newConvIdx, newMsgMap);

        if (isLiveRealtimeMsg && newConv.status !== 'finalizada') {
          liveMessagesDelta += 1;
          liveIncomingEvents.push({
            msg,
            convId: newConv.id,
            replyJid,
            timeStr,
            normalizedIncomingKey,
            deterministicKey,
            wasClaimedByHuman: false,
            wasReopened: false,
          });
        }
        importedMessages += 1;
        touchedConvIdxs.add(newConvIdx);
      }
    }

    if (touchedConvIdxs.size > 0) {
      for (const cIdx of touchedConvIdxs) {
        const conv = nextConversations[cIdx];
        const ctIdx = contactIdxById.get(conv.contactId);
        const createdAt = ctIdx !== undefined ? nextContacts[ctIdx]?.createdAt : undefined;
        conv.messages.sort((a, b) => {
          const ta =
            typeof a.timestampMs === 'number' && a.timestampMs > 946_684_800_000
              ? a.timestampMs
              : parseMessageTimestampMs(a.timestamp, a.id, createdAt);
          const tb =
            typeof b.timestampMs === 'number' && b.timestampMs > 946_684_800_000
              ? b.timestampMs
              : parseMessageTimestampMs(b.timestamp, b.id, createdAt);
          return ta - tb;
        });
        const newestMsg = conv.messages[conv.messages.length - 1];
        const oldestMsg = conv.messages[0];
        if (newestMsg) {
          conv.lastMessage = newestMsg.text || conv.lastMessage;
          conv.lastMessageTime = newestMsg.timestamp || conv.lastMessageTime;
        }
        if (oldestMsg && oldestMsg.timestamp && !conv.reopenedAtMs) {
          conv.startedAt = oldestMsg.timestamp;
        }
      }

      // Precompute sort timestamps ONCE in O(C) so `.sort()` does zero nested `.find()` calls!
      const sortTsMap = new Map<string, number>();
      for (const conv of nextConversations) {
        const ctIdx = contactIdxById.get(conv.contactId);
        const createdAt = ctIdx !== undefined ? nextContacts[ctIdx]?.createdAt : undefined;
        sortTsMap.set(conv.id, getConversationSortTimestampMs(conv, createdAt));
      }
      nextConversations.sort(
        (a, b) => (sortTsMap.get(b.id) || 0) - (sortTsMap.get(a.id) || 0)
      );
    }

    return {
      nextContacts,
      nextConversations,
      importedMessages,
      importedConversations: touchedConvIdxs.size,
      liveMessagesDelta,
      liveIncomingEvents,
    };
  };

  // Sync real Baileys connection status and incoming messages from backend (strictly isolated per activeCompany.id)
  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    let syncInFlight = false;
    const targetCid = activeCompany.id || 'laema';
    setActiveWhatsAppCompanyId(targetCid);

    const syncBaileys = async () => {
      if (syncInFlight) return;
      if (!active || activeCompanyRef.current.id !== targetCid) return;
      syncInFlight = true;
      setActiveWhatsAppCompanyId(targetCid);
      try {
        const configuredLines = getCompanyWhatsAppLines(activeCompanyRef.current);
        const lineIds = configuredLines.map((l) => l.id);
        const cursorsByLine: Record<string, number> = {};
        for (const lid of lineIds) {
          cursorsByLine[lid] =
            lid === 'default'
              ? Math.max(
                  lastIncomingTsRef.current,
                  lastIncomingTsByLineRef.current.get(lid) || 0
                )
              : lastIncomingTsByLineRef.current.get(lid) || 0;
        }

        const unifiedPoll = await pollWhatsAppUnified(lineIds, cursorsByLine);
        if (unifiedPoll.appVersion) {
          notifyServerAppVersion(unifiedPoll.appVersion, unifiedPoll.appReleaseDate);
        }
        if (!active || activeCompanyRef.current.id !== targetCid) return;

        // Piggybacked workspace timestamp check: trigger immediate sync ONLY if server has newer data
        const remoteWsTs = Math.max(
          Number(unifiedPoll.workspace?.updatedAt) || 0,
          Number(unifiedPoll.workspace?.configUpdatedAt) || 0
        );
        const localAppliedTs = Math.max(
          lastAppliedServerTsRef.current,
          lastAppliedConfigTsRef.current
        );
        if (remoteWsTs > localAppliedTs && triggerWorkspaceSyncRef.current) {
          triggerWorkspaceSyncRef.current();
        }

        const linesStatusMap = unifiedPoll.lines || {};
        const defaultSnap = linesStatusMap['default'] || (await getWhatsAppStatus('default'));
        const isDefaultConnected = defaultSnap?.status === 'connected';
        const defaultProvider =
          defaultSnap?.provider === 'meta_cloud' ? 'meta_cloud' : 'baileys';

        setActiveCompany((prev) => {
          if (prev.id !== targetCid) return prev;
          const nextDefaultStatus = isDefaultConnected ? 'conectado' : 'desconectado';
          const nextDefaultNumber = isDefaultConnected
            ? defaultSnap.phoneNumber || prev.whatsapp.number
            : '';
          const nextDefaultDevice = isDefaultConnected
            ? defaultSnap.deviceLabel || prev.whatsapp.device
            : '';
          const nextDefaultSync = isDefaultConnected
            ? defaultSnap.lastSync || prev.whatsapp.lastSync
            : '';

          const prevLines = Array.isArray(prev.whatsappConnections)
            ? prev.whatsappConnections
            : [];
          let linesChanged = false;
          const updatedLines: WhatsAppConnectionLine[] = prevLines.map((ln) => {
            const snap = linesStatusMap[ln.id];
            if (!snap) return ln;
            const lnConnected = snap.status === 'connected';
            const nextSt = lnConnected ? 'conectado' : 'desconectado';
            const nextNum = lnConnected ? snap.phoneNumber || ln.number : '';
            const nextDev = lnConnected ? snap.deviceLabel || ln.device : '';
            const nextSy = lnConnected ? snap.lastSync || ln.lastSync : '';
            const nextProv = snap.provider === 'meta_cloud' ? 'meta_cloud' : 'baileys';
            if (
              ln.status === nextSt &&
              ln.number === nextNum &&
              ln.device === nextDev &&
              ln.lastSync === nextSy &&
              ln.provider === nextProv
            ) {
              return ln;
            }
            linesChanged = true;
            return {
              ...ln,
              status: nextSt,
              provider: nextProv,
              number: nextNum,
              device: nextDev,
              lastSync: nextSy,
            };
          });

          const defaultChanged =
            prev.whatsapp.status !== nextDefaultStatus ||
            prev.whatsapp.provider !== defaultProvider ||
            prev.whatsapp.number !== nextDefaultNumber ||
            prev.whatsapp.device !== nextDefaultDevice ||
            prev.whatsapp.lastSync !== nextDefaultSync;

          if (!defaultChanged && !linesChanged) {
            return prev;
          }
          return {
            ...prev,
            whatsapp: {
              ...prev.whatsapp,
              status: nextDefaultStatus,
              provider: defaultProvider,
              number: nextDefaultNumber,
              device: nextDefaultDevice,
              lastSync: nextDefaultSync,
            },
            ...(prevLines.length > 0 ? { whatsappConnections: updatedLines } : {}),
          };
        });

        let totalConnectedContacts = 0;
        for (const line of configuredLines) {
          const snap = linesStatusMap[line.id];
          if (snap?.status === 'connected') {
            totalConnectedContacts += snap.contactsCount ?? 0;
          }
        }
        setWaContactsCount(totalConnectedContacts);

        const connectedLines = configuredLines.filter(
          (l) => linesStatusMap[l.id]?.status === 'connected'
        );
        if (connectedLines.length === 0) {
          return;
        }

        for (const line of connectedLines) {
          if (!active || activeCompanyRef.current.id !== targetCid) return;
          const lineId = line.id;
          const lineSnap = linesStatusMap[lineId];
          const lineMeta = {
            connectionId: lineId,
            connectionLabel: line.label || 'Linha Principal',
            assignedUserId: line.assignedUserId || '',
            sectorId: line.sectorId || activeCompanyRef.current.sectors[0]?.id || '',
          };

          const serverContactsCount = lineSnap?.contactsCount ?? 0;
          const prevLineContactsCount =
            lastAutoSyncedContactsByLineRef.current.get(lineId) ?? -1;
          if (
            serverContactsCount > 0 &&
            serverContactsCount !== prevLineContactsCount
          ) {
            lastAutoSyncedContactsByLineRef.current.set(lineId, serverContactsCount);
            if (lineId === 'default') {
              lastAutoSyncedContactsCountRef.current = serverContactsCount;
            }
            const fetched = await getWhatsAppContacts('', 600, lineId);
            if (
              active &&
              activeCompanyRef.current.id === targetCid &&
              fetched.contacts.length > 0
            ) {
              hasPendingLocalWorkspaceEditRef.current = true;
              isApplyingRemoteRef.current = false;
              setActiveCompany((comp) => {
                if (comp.id !== targetCid) return comp;
                const merged = mergeWhatsAppContactsIntoList(
                  comp.contacts,
                  fetched.contacts,
                  line.assignedUserId || comp.users[0]?.id || ''
                );
                if (merged.added === 0 && merged.updated === 0) return comp;
                return {
                  ...comp,
                  contacts: merged.contacts,
                };
              });
            }
          }

          let lineCursor =
            lineId === 'default'
              ? Math.max(
                  lastIncomingTsRef.current,
                  lastIncomingTsByLineRef.current.get(lineId) || 0
                )
              : lastIncomingTsByLineRef.current.get(lineId) || 0;

          const incoming: IncomingBaileysMessage[] = [];
          const initialUnifiedBatch = unifiedPoll.incomingByLine?.[lineId];
          let needsExtraPaging = false;
          if (initialUnifiedBatch && initialUnifiedBatch.messages.length > 0) {
            incoming.push(...initialUnifiedBatch.messages);
            let batchMaxTs = lineCursor;
            for (const m of initialUnifiedBatch.messages) {
              const qts = m.queuedAt || m.timestamp;
              if (qts > batchMaxTs) batchMaxTs = qts;
            }
            if (batchMaxTs > lineCursor) {
              lineCursor = batchMaxTs;
              lastIncomingTsByLineRef.current.set(lineId, lineCursor);
              if (lineId === 'default') lastIncomingTsRef.current = lineCursor;
            }
            needsExtraPaging = Boolean(initialUnifiedBatch.hasMore);
          }

          if (needsExtraPaging) {
            for (let page = 0; page < 7; page += 1) {
              const batch = await getIncomingWhatsAppMessagesBatch(lineCursor, lineId);
              if (!active || activeCompanyRef.current.id !== targetCid) return;
              if (batch.messages.length === 0) break;
              incoming.push(...batch.messages);
              let batchMaxTs = lineCursor;
              for (const m of batch.messages) {
                const qts = m.queuedAt || m.timestamp;
                if (qts > batchMaxTs) batchMaxTs = qts;
              }
              if (batchMaxTs > lineCursor) {
                lineCursor = batchMaxTs;
                lastIncomingTsByLineRef.current.set(lineId, lineCursor);
                if (lineId === 'default') lastIncomingTsRef.current = lineCursor;
              } else {
                break;
              }
              if (!batch.hasMore) break;
            }
          }
          if (!active || activeCompanyRef.current.id !== targetCid) return;

          if (incoming.length > 0) {
            const unseenBatch: IncomingBaileysMessage[] = [];
            for (const msg of incoming) {
              const effectiveQueueTs = msg.queuedAt || msg.timestamp;
              if (effectiveQueueTs > lineCursor) {
                lineCursor = effectiveQueueTs;
                lastIncomingTsByLineRef.current.set(lineId, lineCursor);
                if (lineId === 'default') lastIncomingTsRef.current = lineCursor;
              }
              const seenDedupeKey = `${lineId}:${msg.id}:${msg.mediaUrl ? 'media' : 'nomedia'}`;
              if (seenIncomingIdsRef.current.has(seenDedupeKey)) continue;
              seenIncomingIdsRef.current.add(seenDedupeKey);
              unseenBatch.push(msg);
            }

            if (unseenBatch.length > 0) {
              const liveCutoffTs = pageBootTsRef.current - 60_000;
              const currentComp = activeCompanyRef.current;
              const preview = batchMergeWhatsAppMessages(currentComp, unseenBatch, {
                liveCutoffTs,
                lineMeta,
              });

              if (preview.importedMessages > 0 || preview.importedConversations > 0) {
                hasPendingLocalWorkspaceEditRef.current = true;
                isApplyingRemoteRef.current = false;
                if (preview.liveIncomingEvents.length > 0) {
                  immediatePushRequestedRef.current = true;
                }
                setActiveCompany((comp) => {
                  if (comp.id !== targetCid) return comp;
                  const merged = batchMergeWhatsAppMessages(comp, unseenBatch, {
                    liveCutoffTs,
                    lineMeta,
                  });
                  let nextDeals = comp.deals;
                  if (merged.liveIncomingEvents.length > 0) {
                    let workingComp: CompanyWorkspace = {
                      ...comp,
                      contacts: merged.nextContacts,
                      conversations: merged.nextConversations,
                      deals: nextDeals,
                    };
                    for (const ev of merged.liveIncomingEvents) {
                      const isGroupEvt = Boolean(
                        ev.msg.phone?.includes('g.us') || ev.replyJid?.includes('@g.us')
                      );
                      if (ev.msg.fromMe || isGroupEvt) continue;
                      const evConv = merged.nextConversations.find((c) => c.id === ev.convId);
                      const evContact = evConv
                        ? merged.nextContacts.find((ct) => ct.id === evConv.contactId)
                        : undefined;
                      if (evConv && evContact) {
                        nextDeals = syncDealForConversationEvent(workingComp, {
                          conversationId: evConv.id,
                          contactId: evContact.id,
                          contactName: evContact.name,
                          sectorId: evConv.sectorId,
                          event: 'incoming',
                          serviceHint: ev.msg.text,
                          extraTextHints: evConv.messages
                            .filter((m) => m.sender === 'client')
                            .slice(-5)
                            .map((m) => m.text),
                          source: 'whatsapp',
                        });
                        workingComp = { ...workingComp, deals: nextDeals };
                      }
                    }
                  }
                  return {
                    ...comp,
                    contacts: merged.nextContacts,
                    conversations: merged.nextConversations,
                    deals: nextDeals,
                    whatsapp: {
                      ...comp.whatsapp,
                      messagesToday:
                        comp.whatsapp.messagesToday + merged.liveMessagesDelta,
                    },
                  };
                });
              }

              // Notifications & chatbot auto-replies run ONLY for live real-time incoming messages (max 5 per tick)
              const liveEvents = preview.liveIncomingEvents.slice(-5);
              if (liveEvents.length > 0) {
                const notifiableEvents = liveEvents.filter((ev) => {
                  const evConv = preview.nextConversations.find(
                    (c) =>
                      c.id === ev.convId ||
                      c.id ===
                        (lineId === 'default'
                          ? `conv-wa-${ev.deterministicKey}`
                          : `conv-wa-${lineId}-${ev.deterministicKey}`)
                  );
                  if (!evConv) return true;
                  return isConversationVisibleToUser(
                    evConv,
                    activeUserRef.current,
                    activeSectorIdRef.current,
                    currentComp.sectors,
                    currentComp.whatsappConnections
                  );
                });
              if (notifiableEvents.length > 0) {
                for (const ev of notifiableEvents) {
                  if (ev.msg?.id) {
                    seenAlertedClientMsgIdsRef.current.add(ev.msg.id);
                    seenAlertedClientMsgIdsRef.current.add(`wa-${ev.msg.id}`);
                  }
                }
                setNotifications((prev) =>
                  [
                    ...notifiableEvents.map((ev) => ({
                      id: `notif-wa-${ev.msg.id}`,
                      type: 'mensagem' as const,
                      title: `WhatsApp de ${ev.msg.pushName || ev.msg.phone}`,
                      description: ev.msg.text.slice(0, 90),
                      time: ev.timeStr,
                      read: false,
                      targetSection: 'caixa' as const,
                      targetId: ev.convId,
                    })),
                    ...prev,
                  ].slice(0, 20)
                );
                const latestEv = notifiableEvents[notifiableEvents.length - 1];
                const alertTitle =
                  notifiableEvents.length > 1
                    ? `${notifiableEvents.length} novas mensagens no WhatsApp`
                    : `WhatsApp de ${latestEv.msg.pushName || latestEv.msg.phone}`;
                dispatchAttentionAlert({
                  title: alertTitle,
                  description: latestEv.msg.text.slice(0, 120) || 'Nova mensagem recebida',
                  tag: `wa-${latestEv.convId}`,
                  targetSection: 'caixa',
                  targetId: latestEv.convId,
                });
              }

              const hoursEval = evaluateBusinessHours(currentComp.businessHours);
              const menuLines = currentComp.chatbot.options
                .map((o) => `*${o.number}* – ${o.label}`)
                .join('\n');

              for (const ev of liveEvents) {
                const { msg, convId, replyJid, timeStr, normalizedIncomingKey, deterministicKey, wasClaimedByHuman, wasReopened } = ev;
                const trimmedIncoming = (msg.text || '').trim();
                const isGroupMessage = Boolean(
                  replyJid?.includes('@g.us') || msg.phone?.includes('g.us')
                );
                if (isGroupMessage) continue;

                // Closed conversations reopened by a returning client must run as a brand-new conversation
                const bookingSessionKey = `${targetCid}:${normalizedIncomingKey || deterministicKey}`;
                if (wasReopened && normalizedIncomingKey) {
                  autoReplyCooldownRef.current.delete(`welcome:${normalizedIncomingKey}`);
                  autoReplyCooldownRef.current.delete(`ooh:${normalizedIncomingKey}`);
                  autoReplyCooldownRef.current.delete(`booking-link:${normalizedIncomingKey}`);
                  waBookingSessionsRef.current.delete(bookingSessionKey);
                  waOrderSessionsRef.current.delete(bookingSessionKey);
                }
                if (wasClaimedByHuman) {
                  waBookingSessionsRef.current.delete(bookingSessionKey);
                  waOrderSessionsRef.current.delete(bookingSessionKey);
                }

                let autoReplyText: string | null = null;
                let autoReplySenderName = 'Atendimento automático';
                let autoReplyDedupeKey = '';
                let autoRouteSectorId: string | undefined;
                let waitingForHumanAgent = false;
                let bookingHandled = false;
                let orderHandled = false;
                let createdBookingAppointment: AppointmentItem | null = null;
                let createdWhatsAppOrder: WhatsAppOrderItem | null = null;

                const companyFeatures = resolveCompanyFeatures(currentComp);
                const publicBookingUrl = companyFeatures.publicBookingLink
                  ? buildPublicBookingUrl(targetCid)
                  : null;
                const bookingWelcomeHint =
                  companyFeatures.scheduling && companyFeatures.whatsappSelfBooking && publicBookingUrl
                    ? `\n\n📅 _Para agendar um horário automaticamente, digite *agendar* ou acesse:_ ${publicBookingUrl}`
                    : companyFeatures.scheduling && companyFeatures.whatsappSelfBooking
                    ? `\n\n📅 _Para agendar um horário automaticamente por aqui, digite *agendar*._`
                    : companyFeatures.scheduling && publicBookingUrl
                    ? `\n\n📅 _Agende seu horário online:_ ${publicBookingUrl}`
                    : '';
                const orderWelcomeHint =
                  companyFeatures.whatsappOrders && currentComp.orderConfig?.enabled !== false
                    ? `\n\n🛒 _Para ver o cardápio e fazer seu pedido automaticamente, digite *pedir* ou *cardápio*._`
                    : '';

                const chatbotEnabled = currentComp.chatbot.enabled !== false;
                const aiAgentCfg = currentComp.chatbot.aiAgent;
                const isAiAgentEnabled = Boolean(chatbotEnabled && aiAgentCfg?.enabled);
                const hasOnlineAgent = currentComp.users.some(
                  (u) => u.status === 'online'
                );
                const triggerAllowsBot =
                  chatbotEnabled &&
                  (currentComp.chatbot.trigger === 'sempre' ||
                    (currentComp.chatbot.trigger === 'sem_atendente' &&
                      !hasOnlineAgent) ||
                    (currentComp.chatbot.trigger === 'fora_horario' &&
                      !hoursEval.isOpen));

                const mergedConv = preview.nextConversations.find(
                  (c) =>
                    c.id === convId ||
                    c.id === `conv-wa-${deterministicKey}`
                );
                const aiAlreadyFinishedOrPaused =
                  mergedConv?.aiTriageStatus === 'assumido_humano' ||
                  mergedConv?.aiTriageStatus === 'transferido' ||
                  mergedConv?.aiTriageStatus === 'pausado';

                // 24/7 WhatsApp Self-Booking & Online Booking Link handler (when enabled by company plan)
                if (
                  chatbotEnabled &&
                  companyFeatures.scheduling &&
                  (companyFeatures.whatsappSelfBooking || companyFeatures.publicBookingLink) &&
                  !wasClaimedByHuman &&
                  mergedConv &&
                  mergedConv.status !== 'finalizada' &&
                  trimmedIncoming
                ) {
                  const matchedContactForBook = preview.nextContacts.find(
                    (ct) => ct.id === mergedConv.contactId
                  );
                  const bookClientName =
                    matchedContactForBook?.name || msg.pushName || msg.phone;
                  const existingBookingSession =
                    waBookingSessionsRef.current.get(bookingSessionKey) || null;

                  // For link-only mode (no conversational flow), apply a 15-min cooldown per contact
                  const linkOnlyMode =
                    !companyFeatures.whatsappSelfBooking && companyFeatures.publicBookingLink;
                  const linkCooldownKey = `booking-link:${normalizedIncomingKey}`;
                  const linkCooldownOk =
                    !linkOnlyMode ||
                    Date.now() - (autoReplyCooldownRef.current.get(linkCooldownKey) || 0) >
                      15 * 60 * 1000;

                  if (linkCooldownOk) {
                    const turnResult = processWhatsAppBookingTurn({
                      company: currentComp,
                      existingSession: existingBookingSession,
                      incomingText: trimmedIncoming,
                      clientName: bookClientName,
                      clientPhone: msg.phone,
                      contactId: mergedConv.contactId,
                      publicBookingUrl,
                      whatsappSelfBookingEnabled: companyFeatures.whatsappSelfBooking,
                      publicBookingLinkEnabled: companyFeatures.publicBookingLink,
                    });

                    if (turnResult.handled && turnResult.replyText) {
                      bookingHandled = true;
                      if (turnResult.nextSession) {
                        waBookingSessionsRef.current.set(
                          bookingSessionKey,
                          turnResult.nextSession
                        );
                      } else {
                        waBookingSessionsRef.current.delete(bookingSessionKey);
                      }
                      if (linkOnlyMode) {
                        autoReplyCooldownRef.current.set(linkCooldownKey, Date.now());
                      }
                      autoReplyText = turnResult.replyText;
                      autoReplySenderName = companyFeatures.whatsappSelfBooking
                        ? 'Autoagendamento WhatsApp'
                        : 'Agendamento Online';
                      autoReplyDedupeKey = `auto-book-${msg.id}`;
                      if (turnResult.cancelledByUser) {
                        waitingForHumanAgent = true;
                      }
                      if (turnResult.createdAppointment) {
                        createdBookingAppointment = turnResult.createdAppointment;
                      }
                    }
                  }
                }

                // 24/7 Interactive WhatsApp Orders & Delivery Catalog Bot
                if (
                  !bookingHandled &&
                  chatbotEnabled &&
                  companyFeatures.whatsappOrders &&
                  currentComp.orderConfig?.enabled !== false &&
                  !wasClaimedByHuman &&
                  mergedConv &&
                  mergedConv.status !== 'finalizada' &&
                  trimmedIncoming
                ) {
                  const matchedContactForOrder = preview.nextContacts.find(
                    (ct) => ct.id === mergedConv.contactId
                  );
                  const orderClientName =
                    matchedContactForOrder?.name || msg.pushName || msg.phone;
                  const existingOrderSession =
                    waOrderSessionsRef.current.get(bookingSessionKey) || null;

                  const orderTurn = processWhatsAppOrderTurn({
                    company: currentComp,
                    existingSession: existingOrderSession,
                    incomingText: trimmedIncoming,
                    clientName: orderClientName,
                    clientPhone: msg.phone,
                    contactId: mergedConv.contactId,
                    conversationId: mergedConv.id,
                  });

                  if (orderTurn.handled && orderTurn.replyText) {
                    orderHandled = true;
                    if (orderTurn.nextSession) {
                      waOrderSessionsRef.current.set(
                        bookingSessionKey,
                        orderTurn.nextSession
                      );
                    } else {
                      waOrderSessionsRef.current.delete(bookingSessionKey);
                    }
                    autoReplyText = orderTurn.replyText;
                    autoReplySenderName = 'Pedidos WhatsApp';
                    autoReplyDedupeKey = `auto-order-${msg.id}`;
                    if (orderTurn.cancelledByUser) {
                      waitingForHumanAgent = true;
                    }
                    if (orderTurn.createdOrder) {
                      createdWhatsAppOrder = orderTurn.createdOrder;
                    }
                  }
                }

                if (bookingHandled || orderHandled) {
                  // Handled by self-booking or WhatsApp orders engine; skip generic OOH / AI / welcome menu for this turn
                } else if (
                  chatbotEnabled &&
                  !hoursEval.isOpen &&
                  currentComp.businessHours.outOfHoursEnabled &&
                  currentComp.chatbot.trigger !== 'fora_horario'
                ) {
                  const oohCooldownKey = `ooh:${normalizedIncomingKey}`;
                  const lastSentAt =
                    autoReplyCooldownRef.current.get(oohCooldownKey) || 0;
                  if (Date.now() - lastSentAt > 60 * 60 * 1000) {
                    autoReplyCooldownRef.current.set(oohCooldownKey, Date.now());
                    const absenceText = interpolateTemplate(
                      currentComp.businessHours.outOfHoursMessage,
                      {
                        empresa: currentComp.name,
                        horario_retorno: hoursEval.nextOpeningLabel,
                      }
                    );
                    autoReplyText =
                      currentComp.businessHours.includeMenuOutOfHours && menuLines
                        ? `${absenceText}\n\n${menuLines}`
                        : absenceText;
                    autoReplySenderName = 'Atendimento automático (Fora de horário)';
                    autoReplyDedupeKey = `auto-ooh-${msg.id}`;
                    waitingForHumanAgent = true;
                  }
                } else if (
                  isAiAgentEnabled &&
                  aiAgentCfg &&
                  triggerAllowsBot &&
                  !wasClaimedByHuman &&
                  !aiAlreadyFinishedOrPaused &&
                  mergedConv &&
                  mergedConv.status !== 'finalizada'
                ) {
                  // Live AI First-Contact Triage & Automatic Sector Transfer
                  const lockKey = mergedConv.id;
                  if (!aiTriageInFlightRef.current.has(lockKey)) {
                    aiTriageInFlightRef.current.add(lockKey);
                    const matchedContact = preview.nextContacts.find(
                      (ct) => ct.id === mergedConv.contactId
                    );
                    const contactDisplayName =
                      matchedContact?.name || msg.pushName || msg.phone;
                    const nicheSeg = saasSegments.find(
                      (s) => s.id === currentComp.niche
                    );
                    const triageMessages = sliceMessagesSinceLastClosure(
                      mergedConv.messages
                    )
                      .slice(-16)
                      .map((m) => ({
                        sender: m.sender,
                        senderName: m.senderName,
                        type: m.type,
                        text: m.text,
                        timestamp: m.timestamp,
                        audioTranscription: m.audioTranscription,
                      }));
                    const currentTurns = mergedConv.aiTriageTurns || 0;

                    void (async () => {
                      try {
                        const aiRes = await requestAiTriageReply({
                          companyId: targetCid,
                          companyName: currentComp.name,
                          nicheLabel: nicheSeg?.label || currentComp.niche,
                          contactName: contactDisplayName,
                          agentName: aiAgentCfg.agentName || 'Assistente Virtual IA',
                          tone: aiAgentCfg.tone || 'cordial',
                          instructions: aiAgentCfg.instructions || '',
                          transferMessageTemplate:
                            aiAgentCfg.transferMessageTemplate || '',
                          collectNameBeforeTransfer: Boolean(
                            aiAgentCfg.collectNameBeforeTransfer
                          ),
                          aiTurnsUsed: currentTurns,
                          maxTurnsBeforeTransfer:
                            aiAgentCfg.maxTurnsBeforeTransfer || 4,
                          fallbackSectorId: aiAgentCfg.fallbackSectorId || '',
                          sectors: currentComp.sectors.map((sec) => ({
                            id: sec.id,
                            name: sec.name,
                            description: sec.description,
                            aiRule: aiAgentCfg.sectorRules?.[sec.id] || '',
                          })),
                          messages: triageMessages,
                        });

                        if (!active || activeCompanyRef.current.id !== targetCid) {
                          return;
                        }

                        // Abort if a human agent claimed/paused while AI was generating
                        const latestConv = activeCompanyRef.current.conversations.find(
                          (c) =>
                            c.id === convId ||
                            c.id === `conv-wa-${deterministicKey}`
                        );
                        if (
                          latestConv &&
                          (latestConv.claimedByAssignee ||
                            latestConv.aiTriageStatus === 'assumido_humano' ||
                            latestConv.aiTriageStatus === 'pausado' ||
                            latestConv.status === 'finalizada')
                        ) {
                          return;
                        }

                        if (aiRes.ok && aiRes.reply) {
                          const nowTime = formatCurrentTime();
                          const replyText = aiRes.reply;
                          const agentLabel =
                            aiAgentCfg.agentName || 'Assistente Virtual IA';
                          const aiChatMsg = {
                            id: `wa-ai-${msg.id}`,
                            sender: 'agent' as const,
                            senderName: agentLabel,
                            type: 'text' as const,
                            text: replyText,
                            timestamp: nowTime,
                            timestampMs: Date.now(),
                            read: true,
                          };
                          const didTransfer =
                            aiRes.action === 'transfer' &&
                            Boolean(aiRes.targetSectorId);
                          const transferSysMsg = didTransfer
                            ? {
                                id: `sys-ai-tr-${msg.id}`,
                                sender: 'system' as const,
                                type: 'system' as const,
                                text: `${agentLabel} transferiu automaticamente para o setor ${aiRes.targetSectorName || 'Atendimento'}${aiRes.reason ? ` · Motivo: ${aiRes.reason}` : ''}.`,
                                timestamp: nowTime,
                                timestampMs: Date.now() + 1,
                              }
                            : null;

                          hasPendingLocalWorkspaceEditRef.current = true;
                          isApplyingRemoteRef.current = false;
                          setActiveCompany((comp) => {
                            if (comp.id !== targetCid) return comp;
                            const nextConversations = comp.conversations.map((c) => {
                              const isTarget =
                                c.id === convId ||
                                c.id === `conv-wa-${deterministicKey}`;
                              if (!isTarget) return c;
                              const alreadyLogged = c.messages.some(
                                (m) => m.id === aiChatMsg.id
                              );
                              const nextMsgs = alreadyLogged
                                ? c.messages
                                : transferSysMsg
                                ? [...c.messages, aiChatMsg, transferSysMsg]
                                : [...c.messages, aiChatMsg];
                              return {
                                ...c,
                                sectorId:
                                  didTransfer && aiRes.targetSectorId
                                    ? aiRes.targetSectorId
                                    : c.sectorId,
                                assigneeId: didTransfer ? '' : c.assigneeId,
                                claimedByAssignee: didTransfer
                                  ? false
                                  : c.claimedByAssignee,
                                aiTriageStatus: didTransfer
                                  ? ('transferido' as const)
                                  : ('ativo' as const),
                                aiTriageTurns: (c.aiTriageTurns || 0) + 1,
                                aiTransferredSectorName: didTransfer
                                  ? aiRes.targetSectorName || ''
                                  : c.aiTransferredSectorName,
                                aiTransferReason:
                                  aiRes.reason || c.aiTransferReason,
                                transfersCount: didTransfer
                                  ? (c.transfersCount || 0) + 1
                                  : c.transfersCount,
                                unanswered: didTransfer ? true : false,
                                lastMessage: replyText,
                                lastMessageTime: nowTime,
                                messages: nextMsgs,
                              };
                            });
                            const targetConvForDeal = nextConversations.find(
                              (c) =>
                                c.id === convId ||
                                c.id === `conv-wa-${deterministicKey}`
                            );
                            const nextDeals =
                              didTransfer && targetConvForDeal
                                ? syncDealForConversationEvent(comp, {
                                    conversationId: targetConvForDeal.id,
                                    contactId: targetConvForDeal.contactId,
                                    contactName: contactDisplayName,
                                    sectorId: aiRes.targetSectorId,
                                    event: 'ai_transfer',
                                    serviceHint: aiRes.reason || msg.text,
                                    extraTextHints: [
                                      aiRes.targetSectorName,
                                      ...targetConvForDeal.messages
                                        .filter((m) => m.sender === 'client')
                                        .slice(-5)
                                        .map((m) => m.text),
                                    ],
                                    source: 'ia',
                                  })
                                : comp.deals;
                            return {
                              ...comp,
                              conversations: nextConversations,
                              deals: nextDeals,
                              whatsapp: {
                                ...comp.whatsapp,
                                messagesToday: comp.whatsapp.messagesToday + 1,
                              },
                            };
                          });

                          if (didTransfer) {
                            const transferTitle = `IA transferiu para ${aiRes.targetSectorName || 'Setor'}`;
                            const transferDesc = `${contactDisplayName}: ${(aiRes.reason || replyText).slice(0, 85)}`;
                            setNotifications((prev) =>
                              [
                                {
                                  id: `notif-ai-tr-${msg.id}`,
                                  type: 'transferencia' as const,
                                  title: transferTitle,
                                  description: transferDesc,
                                  time: nowTime,
                                  read: false,
                                  targetSection: 'caixa' as const,
                                  targetId: convId,
                                },
                                ...prev,
                              ].slice(0, 20)
                            );
                            if (activeCompanyRef.current.settings.notifyTransfer !== false) {
                              dispatchAttentionAlert({
                                title: transferTitle,
                                description: transferDesc,
                                tag: `tr-${convId}`,
                                targetSection: 'caixa',
                                targetId: convId,
                              });
                            }
                          }

                          void sendWhatsAppMessage(
                            msg.phone,
                            replyText,
                            replyJid,
                            `auto-ai-${msg.id}`,
                            undefined,
                            undefined,
                            lineId
                          );
                        } else if (
                          aiAgentCfg.fallbackToMenuOnError &&
                          currentComp.chatbot.welcomeMessage?.trim()
                        ) {
                          // Graceful fallback to numbered menu when AI is unavailable
                          const welcomeCooldownKey = `welcome:${normalizedIncomingKey}`;
                          const lastWelcomeAt =
                            autoReplyCooldownRef.current.get(
                              welcomeCooldownKey
                            ) || 0;
                          if (Date.now() - lastWelcomeAt > 60 * 60 * 1000) {
                            autoReplyCooldownRef.current.set(
                              welcomeCooldownKey,
                              Date.now()
                            );
                            const welcomeText = interpolateTemplate(
                              currentComp.chatbot.welcomeMessage,
                              {
                                empresa: currentComp.name,
                                horario_retorno: hoursEval.nextOpeningLabel,
                              }
                            );
                            const fallbackText = menuLines
                              ? `${welcomeText}\n\n${menuLines}`
                              : welcomeText;
                            const nowTime = formatCurrentTime();
                            const fallbackMsg = {
                              id: `wa-auto-fb-${msg.id}`,
                              sender: 'agent' as const,
                              senderName:
                                'Atendimento automático (Contingência)',
                              type: 'text' as const,
                              text: fallbackText,
                              timestamp: nowTime,
                              timestampMs: Date.now(),
                              read: true,
                            };
                            hasPendingLocalWorkspaceEditRef.current = true;
                            isApplyingRemoteRef.current = false;
                            setActiveCompany((comp) => {
                              if (comp.id !== targetCid) return comp;
                              return {
                                ...comp,
                                conversations: comp.conversations.map((c) => {
                                  const isTarget =
                                    c.id === convId ||
                                    c.id === `conv-wa-${deterministicKey}`;
                                  if (!isTarget) return c;
                                  return {
                                    ...c,
                                    lastMessage: fallbackText,
                                    lastMessageTime: nowTime,
                                    messages: c.messages.some(
                                      (m) => m.id === fallbackMsg.id
                                    )
                                      ? c.messages
                                      : [...c.messages, fallbackMsg],
                                  };
                                }),
                              };
                            });
                            void sendWhatsAppMessage(
                              msg.phone,
                              fallbackText,
                              replyJid,
                              `auto-fb-${msg.id}`,
                              undefined,
                              undefined,
                              lineId
                            );
                          }
                        }
                      } finally {
                        aiTriageInFlightRef.current.delete(lockKey);
                      }
                    })();
                  }
                } else if (chatbotEnabled && !wasClaimedByHuman && !isAiAgentEnabled) {
                  const matchedOption = currentComp.chatbot.options.find(
                    (o) => String(o.number) === trimmedIncoming
                  );
                  if (matchedOption) {
                    autoReplyText = matchedOption.replyText;
                    autoReplySenderName = 'Atendimento automático';
                    autoReplyDedupeKey = `auto-opt-${msg.id}`;
                    if (
                      matchedOption.action === 'enviar_setor' &&
                      matchedOption.targetSectorId
                    ) {
                      autoRouteSectorId = matchedOption.targetSectorId;
                      waitingForHumanAgent = true;
                    } else if (matchedOption.action === 'fila') {
                      waitingForHumanAgent = true;
                    }
                  } else {
                    const shouldSendWelcome =
                      chatbotEnabled &&
                      (currentComp.chatbot.trigger === 'sempre' ||
                        (currentComp.chatbot.trigger === 'sem_atendente' &&
                          !hasOnlineAgent));

                    if (shouldSendWelcome && currentComp.chatbot.welcomeMessage?.trim()) {
                      const welcomeCooldownKey = `welcome:${normalizedIncomingKey}`;
                      const lastWelcomeAt =
                        autoReplyCooldownRef.current.get(welcomeCooldownKey) || 0;
                      if (Date.now() - lastWelcomeAt > 60 * 60 * 1000) {
                        autoReplyCooldownRef.current.set(
                          welcomeCooldownKey,
                          Date.now()
                        );
                        const welcomeText = interpolateTemplate(
                          currentComp.chatbot.welcomeMessage,
                          {
                            empresa: currentComp.name,
                            horario_retorno: hoursEval.nextOpeningLabel,
                          }
                        );
                        autoReplyText = menuLines
                          ? `${welcomeText}\n\n${menuLines}${bookingWelcomeHint}${orderWelcomeHint}`
                          : `${welcomeText}${bookingWelcomeHint}${orderWelcomeHint}`;
                        autoReplySenderName = 'Atendimento automático (Boas-vindas)';
                        autoReplyDedupeKey = `auto-welcome-${msg.id}`;
                      }
                    }
                  }
                }

                if (autoReplyText) {
                  const finalTextToSend = autoReplyText;
                  const newAppt = createdBookingAppointment;
                  const newOrder = createdWhatsAppOrder;
                  const autoChatMsg = {
                    id: `wa-auto-${msg.id}`,
                    sender: 'agent' as const,
                    senderName: autoReplySenderName,
                    type: 'text' as const,
                    text: finalTextToSend,
                    timestamp: timeStr,
                    timestampMs: Date.now(),
                    read: true,
                  };
                  const bookingSysMsg = newAppt
                    ? {
                        id: `sys-book-${newAppt.id}`,
                        sender: 'system' as const,
                        type: 'system' as const,
                        text: `Agendamento confirmado automaticamente pelo WhatsApp: ${newAppt.serviceName} com ${newAppt.professionalName} em ${formatIsoDateBr(newAppt.date)} às ${newAppt.timeSlot}.`,
                        timestamp: timeStr,
                        timestampMs: Date.now() + 1,
                      }
                    : null;
                  const orderSysMsg = newOrder
                    ? {
                        id: `sys-ord-${newOrder.id}`,
                        sender: 'system' as const,
                        type: 'system' as const,
                        text: `Pedido ${newOrder.orderNumber} recebido pelo WhatsApp (${newOrder.fulfillmentType === 'entrega' ? 'Entrega' : 'Retirada'} · ${formatCurrencyBrl(newOrder.total)} · ${newOrder.paymentMethod}).`,
                        timestamp: timeStr,
                        timestampMs: Date.now() + 2,
                      }
                    : null;

                  hasPendingLocalWorkspaceEditRef.current = true;
                  isApplyingRemoteRef.current = false;
                  setActiveCompany((comp) => {
                    const nextConversations = comp.conversations.map((c) => {
                      const isTarget =
                        c.id === convId ||
                        c.id === `conv-wa-${deterministicKey}`;
                      if (!isTarget) return c;
                      const alreadyLogged = c.messages.some(
                        (m) => m.id === autoChatMsg.id
                      );
                      const nextMsgs = alreadyLogged
                        ? c.messages
                        : [
                            ...c.messages,
                            autoChatMsg,
                            ...(bookingSysMsg ? [bookingSysMsg] : []),
                            ...(orderSysMsg ? [orderSysMsg] : []),
                          ];
                      return {
                        ...c,
                        sectorId: autoRouteSectorId || c.sectorId,
                        unanswered: waitingForHumanAgent,
                        lastMessage: finalTextToSend,
                        lastMessageTime: timeStr,
                        messages: nextMsgs,
                      };
                    });
                    const routedConv = autoRouteSectorId
                      ? nextConversations.find(
                          (c) =>
                            c.id === convId ||
                            c.id === `conv-wa-${deterministicKey}`
                        )
                      : undefined;
                    const routedContact = routedConv
                      ? comp.contacts.find((ct) => ct.id === routedConv.contactId)
                      : undefined;
                    const nextDeals =
                      autoRouteSectorId && routedConv
                        ? syncDealForConversationEvent(comp, {
                            conversationId: routedConv.id,
                            contactId: routedConv.contactId,
                            contactName:
                              routedContact?.name || msg.pushName || msg.phone,
                            sectorId: autoRouteSectorId,
                            event: 'menu_transfer',
                            serviceHint: msg.text,
                            source: 'whatsapp',
                          })
                        : comp.deals;
                    const prevAppts = Array.isArray(comp.appointments)
                      ? comp.appointments
                      : [];
                    const nextAppointments =
                      newAppt && !prevAppts.some((a) => a.id === newAppt.id)
                        ? [newAppt, ...prevAppts]
                        : prevAppts;
                    const prevOrders = Array.isArray(comp.orders) ? comp.orders : [];
                    const nextOrders =
                      newOrder && !prevOrders.some((o) => o.id === newOrder.id)
                        ? [newOrder, ...prevOrders]
                        : prevOrders;
                    return {
                      ...comp,
                      conversations: nextConversations,
                      deals: nextDeals,
                      appointments: nextAppointments,
                      orders: nextOrders,
                      whatsapp: {
                        ...comp.whatsapp,
                        messagesToday: comp.whatsapp.messagesToday + 1,
                      },
                    };
                  });

                  if (newAppt) {
                    setNotifications((prev) =>
                      [
                        {
                          id: `notif-book-${newAppt.id}`,
                          type: 'followup' as const,
                          title: `Novo agendamento via WhatsApp`,
                          description: `${newAppt.clientName} · ${newAppt.serviceName} (${formatIsoDateBr(newAppt.date)} às ${newAppt.timeSlot})`,
                          time: timeStr,
                          read: false,
                          targetSection: 'agendamentos' as const,
                          targetId: newAppt.id,
                        },
                        ...prev,
                      ].slice(0, 20)
                    );
                  }

                  if (newOrder) {
                    setNotifications((prev) =>
                      [
                        {
                          id: `notif-ord-${newOrder.id}`,
                          type: 'mensagem' as const,
                          title: `Novo pedido ${newOrder.orderNumber} via WhatsApp`,
                          description: `${newOrder.clientName} · ${formatCurrencyBrl(newOrder.total)} (${newOrder.fulfillmentType === 'entrega' ? 'Delivery' : 'Retirada'})`,
                          time: timeStr,
                          read: false,
                          targetSection: 'pedidos' as const,
                          targetId: newOrder.id,
                        },
                        ...prev,
                      ].slice(0, 20)
                    );
                    dispatchAttentionAlert({
                      title: `Novo pedido ${newOrder.orderNumber}`,
                      description: `${newOrder.clientName} · ${formatCurrencyBrl(newOrder.total)}`,
                      tag: `ord-${newOrder.id}`,
                      targetSection: 'pedidos',
                      targetId: newOrder.id,
                    });
                  }

                  void sendWhatsAppMessage(
                    msg.phone,
                    finalTextToSend,
                    replyJid,
                    autoReplyDedupeKey,
                    undefined,
                    undefined,
                    lineId
                  );
                }
              }
            }
          }
        }
        }

        // Sync automated follow-ups with backend scheduler
        const serverJobs = await getScheduledFollowUps();
        if (!active) return;

        const serverJobMap = new Map(serverJobs.map((j) => [j.id, j]));
        const latestComp = activeCompanyRef.current;

        // Ensure local pending auto-send follow-ups are registered on the server
        for (const fu of latestComp.followups) {
          if (
            fu.status === 'pendente' &&
            fu.autoSend &&
            fu.autoSendStatus !== 'enviado' &&
            fu.autoSendStatus !== 'erro' &&
            !serverJobMap.has(fu.id)
          ) {
            const contact = latestComp.contacts.find((c) => c.id === fu.contactId);
            if (!contact || contact.optedOut) continue;
            const assignee = latestComp.users.find((u) => u.id === fu.assigneeId);
            const msgText =
              fu.customMessage?.trim() ||
              interpolateTemplate(latestComp.settings.followupTemplate, {
                nome: contact.name.split(' ')[0],
                atendente: (assignee?.name || latestComp.users[0]?.name || 'Equipe').split(' ')[0],
              });
            void scheduleAutoFollowUp({
              id: fu.id,
              contactId: contact.id,
              contactName: contact.name,
              phone: contact.phone,
              jid: contact.whatsappJid,
              message: msgText,
              scheduledAt: parseDueDateTimeMs(fu.dueDate, fu.dueTime),
            });
          }
        }

        // Reconcile sent or failed server follow-ups back into CRM UI & Inbox
        for (const job of serverJobs) {
          const eventKey = `${job.id}:${job.status}:${job.updatedAt}`;
          if (seenFollowUpEventsRef.current.has(eventKey)) continue;

          const localFu = latestComp.followups.find((f) => f.id === job.id);
          if (!localFu) continue;

          if (job.status === 'sent' && localFu.autoSendStatus !== 'enviado') {
            seenFollowUpEventsRef.current.add(eventKey);
            const sentDate = new Date(job.sentAt || Date.now());
            const sentTimeStr = formatCurrentTime(job.sentAt || Date.now());

            hasPendingLocalWorkspaceEditRef.current = true;
            isApplyingRemoteRef.current = false;
            setActiveCompany((comp) => {
              const targetContact = comp.contacts.find((c) => c.id === localFu.contactId);
              const updatedContacts =
                targetContact && job.resolvedJid && targetContact.whatsappJid !== job.resolvedJid
                  ? comp.contacts.map((c) =>
                      c.id === targetContact.id
                        ? {
                            ...c,
                            whatsappJid: job.resolvedJid,
                            phone: job.resolvedPhone || c.phone,
                          }
                        : c
                    )
                  : comp.contacts;

              const autoMsg = {
                id: `fu-auto-${job.id}-${job.sentAt || Date.now()}`,
                sender: 'agent' as const,
                senderName: 'Follow-up automático',
                type: 'text' as const,
                text: job.message,
                timestamp: sentTimeStr,
                read: true,
              };

              const existingConv = comp.conversations.find(
                (c) => c.contactId === localFu.contactId
              );
              let nextConversations = comp.conversations;
              if (existingConv) {
                nextConversations = comp.conversations.map((c) =>
                  c.id === existingConv.id
                    ? {
                        ...c,
                        status: c.status,
                        unanswered: false,
                        lastMessage: job.message,
                        lastMessageTime: sentTimeStr,
                        messages: [...c.messages, autoMsg],
                      }
                    : c
                );
              } else if (targetContact) {
                const newConv: Conversation = {
                  id: `conv-fu-${Date.now()}`,
                  contactId: targetContact.id,
                  sectorId: comp.sectors[0]?.id || '',
                  assigneeId: localFu.assigneeId || comp.users[0]?.id || '',
                  status: 'aberta',
                  unanswered: false,
                  unreadCount: 0,
                  lastMessage: job.message,
                  lastMessageTime: sentTimeStr,
                  startedAt: sentTimeStr,
                  durationMinutes: 1,
                  firstResponseMinutes: 1,
                  transfersCount: 0,
                  messages: [autoMsg],
                };
                nextConversations = [newConv, ...comp.conversations];
              }

              return {
                ...comp,
                contacts: updatedContacts,
                conversations: nextConversations,
                followups: comp.followups.map((f) =>
                  f.id === job.id
                    ? {
                        ...f,
                        status: 'concluido' as const,
                        autoSendStatus: 'enviado' as const,
                        autoSentAt: sentTimeStr,
                        autoSendError: undefined,
                      }
                    : f
                ),
                whatsapp: {
                  ...comp.whatsapp,
                  messagesToday: comp.whatsapp.messagesToday + 1,
                },
              };
            });

            setNotifications((prev) =>
              [
                {
                  id: `notif-fu-sent-${job.id}-${Date.now()}`,
                  type: 'followup' as const,
                  title: `Follow-up enviado para ${job.contactName}`,
                  description: job.message.slice(0, 90),
                  time: sentTimeStr,
                  read: false,
                  targetSection: 'followups' as const,
                },
                ...prev,
              ].slice(0, 20)
            );
          } else if (
            job.status === 'failed' &&
            (localFu.autoSendStatus !== 'erro' ||
              localFu.autoSendError !== job.lastError)
          ) {
            seenFollowUpEventsRef.current.add(eventKey);
            hasPendingLocalWorkspaceEditRef.current = true;
            isApplyingRemoteRef.current = false;
            setActiveCompany((comp) => ({
              ...comp,
              followups: comp.followups.map((f) =>
                f.id === job.id
                  ? {
                      ...f,
                      autoSendStatus: 'erro' as const,
                      autoSendError:
                        job.lastError || 'Falha no envio automático pelo WhatsApp.',
                    }
                  : f
              ),
            }));
          }
        }
      } catch {
        // Ignore transient polling failures
      } finally {
        syncInFlight = false;
      }
    };

    let hiddenSkipToggle = false;
    void syncBaileys();
    const stopBaileysTimer = createBackgroundSafeInterval(() => {
      if (document.hidden) {
        hiddenSkipToggle = !hiddenSkipToggle;
        if (hiddenSkipToggle) return;
      }
      void syncBaileys();
    }, 4500);
    return () => {
      active = false;
      stopBaileysTimer();
    };
  }, [activeCompany.id, isAuthenticated]);

  // Automatic conversation closing is permanently disabled.
  // Conversations remain open indefinitely until finalized manually by an operator.

  // Poll Meta (Instagram Direct & Facebook Messenger) status and incoming messages per active company
  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    const targetCid = activeCompany.id || 'laema';
    setActiveMetaCompanyId(targetCid);

    let metaSyncInFlight = false;
    let lastMetaConnected = false;
    let lastMetaPollAt = 0;

    const syncMeta = async (force = false) => {
      if (metaSyncInFlight) return;
      if (!active || activeCompanyRef.current.id !== targetCid) return;

      const features = resolveCompanyFeatures(activeCompanyRef.current);
      if (!features.socialChannels) {
        setMetaStatus(null);
        return;
      }

      const now = Date.now();
      const targetInterval = document.hidden
        ? 45_000
        : lastMetaConnected
        ? 20_000
        : 60_000;
      if (!force && now - lastMetaPollAt < targetInterval) {
        return;
      }
      lastMetaPollAt = now;
      metaSyncInFlight = true;

      try {
        const snapshot = await getMetaStatus(targetCid);
        if (!active || activeCompanyRef.current.id !== targetCid) return;
        setMetaStatus(snapshot);
        lastMetaConnected = Boolean(
          snapshot.instagram.connected || snapshot.facebook.connected
        );

        if (!lastMetaConnected) {
          return;
        }

        const incomingMeta = await getIncomingMetaMessages(
          lastMetaIncomingTsRef.current,
          targetCid
        );
        if (!active || activeCompanyRef.current.id !== targetCid || incomingMeta.length === 0) {
          return;
        }

        for (const msg of incomingMeta) {
          if (msg.timestamp > lastMetaIncomingTsRef.current) {
            lastMetaIncomingTsRef.current = msg.timestamp;
          }
          if (seenMetaIdsRef.current.has(msg.id)) continue;
          seenMetaIdsRef.current.add(msg.id);

          const channelLabel =
            msg.channel === 'instagram' ? 'Instagram' : 'Facebook';
          const timeStr = formatCurrentTime();
          const currentComp = activeCompanyRef.current;
          const currentFeatures = resolveCompanyFeatures(currentComp);
          if (!currentFeatures.socialChannels) break;

          const existingContactBefore = currentComp.contacts.find(
            (c) =>
              c.channel === msg.channel &&
              c.externalRecipientId === msg.senderId
          );
          const contactIdResolved =
            existingContactBefore?.id || `ct-${msg.channel}-${msg.senderId}`;
          const existingConvBefore = currentComp.conversations.find(
            (c) => c.contactId === contactIdResolved
          );
          const wasFinishedMeta = existingConvBefore?.status === 'finalizada';
          const metaCloseMs = existingConvBefore
            ? getEffectiveConvClosedAtMs(existingConvBefore)
            : 0;
          const metaMsgTs = msg.timestamp || Date.now();
          const isMetaDefunctAutoClose = Boolean(
            wasFinishedMeta && isLegacyAutoCloseReason(existingConvBefore?.closingReason)
          );
          const isGenuineNewMetaArrival = isMetaDefunctAutoClose
            ? Math.abs(Date.now() - metaMsgTs) <= 24 * 60 * 60 * 1000
            : metaCloseMs > 0
            ? metaMsgTs > metaCloseMs + 2_000
            : Date.now() - metaMsgTs < 24 * 60 * 60 * 1000;
          const shouldReopenMeta = Boolean(wasFinishedMeta && isGenuineNewMetaArrival);
          const resolvedConvId =
            existingConvBefore?.id ||
            `conv-${msg.channel}-${msg.senderId}`;

          if (shouldReopenMeta) {
            const cooldownKey = `${targetCid}:${msg.channel}:${msg.senderId}`;
            autoReplyCooldownRef.current.delete(`ooh:${cooldownKey}`);
            autoReplyCooldownRef.current.delete(`welcome:${cooldownKey}`);
          }

          const reopenMetaMs = shouldReopenMeta
            ? Math.max(Date.now(), metaCloseMs + 2500, metaMsgTs)
            : metaMsgTs;

          const chatMsg: ChatMessage = {
            id: `meta-in-${msg.id}`,
            sender: 'client',
            type: (msg.type || 'text') as ChatMessage['type'],
            text: msg.text,
            mediaUrl: msg.mediaUrl,
            timestamp: timeStr,
            timestampMs: shouldReopenMeta ? reopenMetaMs : metaMsgTs,
            read: Boolean(wasFinishedMeta && !shouldReopenMeta),
          };

          hasPendingLocalWorkspaceEditRef.current = true;
          if (shouldReopenMeta) {
            immediatePushRequestedRef.current = true;
          }
          isApplyingRemoteRef.current = false;
          setActiveCompany((comp) => {
            if (comp.id !== targetCid) return comp;
            const existingIdx = comp.contacts.findIndex(
              (c) =>
                c.channel === msg.channel &&
                c.externalRecipientId === msg.senderId
            );
            const nextContacts = [...comp.contacts];
            let contact: Contact;

            if (existingIdx >= 0) {
              const cur = nextContacts[existingIdx];
              contact = {
                ...cur,
                name:
                  cur.name.startsWith('Instagram #') ||
                  cur.name.startsWith('Facebook #')
                    ? msg.senderName
                    : cur.name,
                channelHandle: msg.senderHandle || cur.channelHandle,
              };
              nextContacts[existingIdx] = contact;
            } else {
              contact = {
                id: contactIdResolved,
                name: msg.senderName,
                phone:
                  msg.senderHandle ||
                  (msg.channel === 'instagram'
                    ? 'Instagram Direct'
                    : 'Facebook Messenger'),
                address: `Contato via ${channelLabel}`,
                nicheValue: `Atendimento ${channelLabel}`,
                propertyType: channelLabel,
                tags: [channelLabel],
                assigneeId: '',
                notes: `Contato criado automaticamente via ${channelLabel}.`,
                channel: msg.channel,
                channelHandle: msg.senderHandle,
                externalRecipientId: msg.senderId,
                source: msg.channel,
                createdAt: new Date().toLocaleDateString('pt-BR'),
              };
              nextContacts.unshift(contact);
            }

            const existingConv = comp.conversations.find(
              (c) => c.contactId === contact.id
            );

            let nextConversations = comp.conversations;
            let activeConvForDeal: Conversation;
            if (existingConv) {
              const isConvFinished = existingConv.status === 'finalizada';
              const reopenNow = isConvFinished && isGenuineNewMetaArrival;
              const reopenPatch = reopenNow
                ? buildReopenFieldsForConversation(
                    existingConv,
                    timeStr,
                    `Cliente (${channelLabel})`,
                    contact.createdAt,
                    reopenMetaMs
                  )
                : null;
              const reopenSysMsg: ChatMessage | null = reopenNow
                ? {
                    id: `sys-reopen-client-${reopenMetaMs}-${chatMsg.id}`,
                    sender: 'system',
                    type: 'system',
                    text: `Nova mensagem do cliente — conversa aberta na Caixa de Entrada em ${timeStr}${
                      reopenPatch?.lastClosedAt
                        ? ` · Último fechamento: ${reopenPatch.lastClosedAt}`
                        : ''
                    }.`,
                    timestamp: timeStr,
                    timestampMs: reopenMetaMs - 1,
                  }
                : null;
              const staysClosed = isConvFinished && !reopenNow;
              activeConvForDeal = {
                ...existingConv,
                channel: msg.channel,
                status: staysClosed ? ('finalizada' as const) : ('aberta' as const),
                ...(reopenNow && reopenPatch
                  ? {
                      sectorId: comp.sectors[0]?.id || existingConv.sectorId,
                      assigneeId: '',
                      claimedByAssignee: false,
                      claimedAt: undefined,
                      claimReleasedAt: reopenMetaMs,
                      aiTriageStatus: undefined,
                      aiTriageTurns: 0,
                      aiTransferredSectorName: undefined,
                      aiTransferReason: undefined,
                      ...reopenPatch,
                    }
                  : {}),
                unanswered: staysClosed ? false : true,
                unreadCount: staysClosed ? 0 : existingConv.unreadCount + 1,
                lastMessage: msg.text,
                lastMessageTime: timeStr,
                messages: reopenSysMsg
                  ? [...existingConv.messages, reopenSysMsg, chatMsg]
                  : [...existingConv.messages, chatMsg],
              };
              nextConversations = comp.conversations.map((c) =>
                c.id === existingConv.id ? activeConvForDeal : c
              );
            } else {
              activeConvForDeal = {
                id: resolvedConvId,
                contactId: contact.id,
                channel: msg.channel,
                sectorId: comp.sectors[0]?.id || '',
                assigneeId: '',
                status: 'aberta',
                unanswered: true,
                unreadCount: 1,
                lastMessage: msg.text,
                lastMessageTime: timeStr,
                startedAt: timeStr,
                durationMinutes: 0,
                firstResponseMinutes: 0,
                transfersCount: 0,
                messages: [chatMsg],
              };
              nextConversations = [activeConvForDeal, ...comp.conversations];
            }

            const nextDeals =
              currentFeatures.socialKanbanSync &&
              activeConvForDeal.status !== 'finalizada'
                ? syncDealForConversationEvent(comp, {
                    conversationId: activeConvForDeal.id,
                    contactId: contact.id,
                    contactName: contact.name,
                    sectorId: activeConvForDeal.sectorId,
                    event: 'incoming',
                    serviceHint: msg.text,
                    extraTextHints: [channelLabel],
                    source: msg.channel,
                  })
                : comp.deals;

            return {
              ...comp,
              contacts: nextContacts,
              conversations: nextConversations,
              deals: nextDeals,
            };
          });

          if (wasFinishedMeta && !shouldReopenMeta) {
            continue;
          }

          setNotifications((prev) =>
            [
              {
                id: `notif-meta-${msg.id}`,
                type: 'mensagem' as const,
                title: `${channelLabel} de ${msg.senderName}`,
                description: msg.text.slice(0, 90),
                time: timeStr,
                read: false,
                targetSection: 'caixa' as const,
              },
              ...prev,
            ].slice(0, 20)
          );
          dispatchAttentionAlert({
            title: `${channelLabel} de ${msg.senderName}`,
            description: msg.text.slice(0, 120) || 'Nova mensagem recebida',
            tag: `meta-${msg.channel}-${msg.senderId}`,
            targetSection: 'caixa',
          });

          // Skip all automatic replies / AI triage if disabled via company checkbox
          if (!currentFeatures.socialAiTriage) {
            continue;
          }

          // Only automate for live recent messages (within 5 min) so stale history doesn't spam
          const isRecentLiveMsg =
            !msg.timestamp || Date.now() - msg.timestamp < 5 * 60 * 1000;
          if (!isRecentLiveMsg) {
            continue;
          }

          const wasClaimedByHuman =
            !wasFinishedMeta &&
            Boolean(
              existingConvBefore?.claimedByAssignee &&
                existingConvBefore?.assigneeId
            );
          const cooldownKey = `${targetCid}:${msg.channel}:${msg.senderId}`;

          // 1) Automatic out-of-hours reply on Instagram / Facebook (60m cooldown per sender)
          const hoursEval = evaluateBusinessHours(currentComp.businessHours);
          if (
            currentComp.chatbot?.enabled !== false &&
            !hoursEval.isOpen &&
            currentComp.businessHours.outOfHoursEnabled
          ) {
            const oohCooldownKey = `ooh:${cooldownKey}`;
            const lastSentAt =
              autoReplyCooldownRef.current.get(oohCooldownKey) || 0;
            if (Date.now() - lastSentAt > 60 * 60 * 1000) {
              autoReplyCooldownRef.current.set(oohCooldownKey, Date.now());
              const absenceText = interpolateTemplate(
                currentComp.businessHours.outOfHoursMessage,
                {
                  empresa: currentComp.name,
                  horario_retorno: hoursEval.nextOpeningLabel,
                }
              );
              const autoMetaMsg = {
                id: `meta-auto-${msg.id}`,
                sender: 'agent' as const,
                senderName: 'Atendimento automático (Fora de horário)',
                type: 'text' as const,
                text: absenceText,
                timestamp: timeStr,
                timestampMs: Date.now(),
                read: true,
              };
              hasPendingLocalWorkspaceEditRef.current = true;
              isApplyingRemoteRef.current = false;
              setActiveCompany((comp) => {
                if (comp.id !== targetCid) return comp;
                return {
                  ...comp,
                  conversations: comp.conversations.map((c) => {
                    if (c.id !== resolvedConvId) return c;
                    const already = c.messages.some(
                      (m) => m.id === autoMetaMsg.id
                    );
                    return {
                      ...c,
                      unanswered: true,
                      lastMessage: absenceText,
                      lastMessageTime: timeStr,
                      messages: already ? c.messages : [...c.messages, autoMetaMsg],
                    };
                  }),
                };
              });
              void sendMetaMessage(msg.channel, msg.senderId, absenceText, targetCid);
            }
            continue;
          }

          // 2) Live AI Agent First-Contact Triage & Automatic Sector Transfer on Social Channels
          const aiAgentCfg = currentComp.chatbot?.aiAgent;
          const aiAlreadyFinishedOrPaused =
            !wasFinishedMeta &&
            (existingConvBefore?.aiTriageStatus === 'transferido' ||
              existingConvBefore?.aiTriageStatus === 'assumido_humano' ||
              existingConvBefore?.aiTriageStatus === 'pausado');

          if (
            currentComp.chatbot?.enabled !== false &&
            aiAgentCfg?.enabled &&
            !wasClaimedByHuman &&
            !aiAlreadyFinishedOrPaused
          ) {
            const lockKey = `${targetCid}:${resolvedConvId}`;
            if (!aiTriageInFlightRef.current.has(lockKey)) {
              aiTriageInFlightRef.current.add(lockKey);
              const contactDisplayName =
                existingContactBefore?.name || msg.senderName;
              const nicheSeg = saasSegments.find(
                (s) => s.id === currentComp.niche
              );
              const baseMsgs = wasFinishedMeta
                ? [chatMsg]
                : [...(existingConvBefore?.messages || []), chatMsg];
              const triageMessages = sliceMessagesSinceLastClosure(baseMsgs)
                .slice(-16)
                .map((m) => ({
                  sender: m.sender,
                  senderName: m.senderName,
                  type: m.type,
                  text: m.text,
                  timestamp: m.timestamp,
                  audioTranscription: m.audioTranscription,
                }));
              const currentTurns = wasFinishedMeta
                ? 0
                : existingConvBefore?.aiTriageTurns || 0;

              void (async () => {
                try {
                  const aiRes = await requestAiTriageReply({
                    companyId: targetCid,
                    companyName: currentComp.name,
                    nicheLabel: nicheSeg?.label || currentComp.niche,
                    contactName: contactDisplayName,
                    agentName: aiAgentCfg.agentName || 'Assistente Virtual IA',
                    tone: aiAgentCfg.tone || 'cordial',
                    instructions: aiAgentCfg.instructions || '',
                    transferMessageTemplate:
                      aiAgentCfg.transferMessageTemplate || '',
                    collectNameBeforeTransfer: Boolean(
                      aiAgentCfg.collectNameBeforeTransfer
                    ),
                    aiTurnsUsed: currentTurns,
                    maxTurnsBeforeTransfer:
                      aiAgentCfg.maxTurnsBeforeTransfer || 4,
                    fallbackSectorId: aiAgentCfg.fallbackSectorId || '',
                    sectors: currentComp.sectors.map((sec) => ({
                      id: sec.id,
                      name: sec.name,
                      description: sec.description,
                      aiRule: aiAgentCfg.sectorRules?.[sec.id] || '',
                    })),
                    messages: triageMessages,
                  });

                  if (!active || activeCompanyRef.current.id !== targetCid) {
                    return;
                  }

                  const latestConv = activeCompanyRef.current.conversations.find(
                    (c) => c.id === resolvedConvId
                  );
                  if (
                    latestConv &&
                    (latestConv.claimedByAssignee ||
                      latestConv.aiTriageStatus === 'assumido_humano' ||
                      latestConv.aiTriageStatus === 'pausado' ||
                      latestConv.status === 'finalizada')
                  ) {
                    return;
                  }

                  if (aiRes.ok && aiRes.reply) {
                    const nowTime = formatCurrentTime();
                    const replyText = aiRes.reply;
                    const agentLabel =
                      aiAgentCfg.agentName || 'Assistente Virtual IA';
                    const aiChatMsg = {
                      id: `meta-ai-${msg.id}`,
                      sender: 'agent' as const,
                      senderName: agentLabel,
                      type: 'text' as const,
                      text: replyText,
                      timestamp: nowTime,
                      timestampMs: Date.now(),
                      read: true,
                    };
                    const didTransfer =
                      aiRes.action === 'transfer' &&
                      Boolean(aiRes.targetSectorId);
                    const transferSysMsg = didTransfer
                      ? {
                          id: `sys-meta-ai-tr-${msg.id}`,
                          sender: 'system' as const,
                          type: 'system' as const,
                          text: `${agentLabel} transferiu automaticamente para o setor ${aiRes.targetSectorName || 'Atendimento'}${aiRes.reason ? ` · Motivo: ${aiRes.reason}` : ''}.`,
                          timestamp: nowTime,
                          timestampMs: Date.now() + 1,
                        }
                      : null;

                    hasPendingLocalWorkspaceEditRef.current = true;
                    isApplyingRemoteRef.current = false;
                    setActiveCompany((comp) => {
                      if (comp.id !== targetCid) return comp;
                      const nextConversations = comp.conversations.map((c) => {
                        if (c.id !== resolvedConvId) return c;
                        const alreadyLogged = c.messages.some(
                          (m) => m.id === aiChatMsg.id
                        );
                        const nextMsgs = alreadyLogged
                          ? c.messages
                          : transferSysMsg
                          ? [...c.messages, aiChatMsg, transferSysMsg]
                          : [...c.messages, aiChatMsg];
                        return {
                          ...c,
                          sectorId:
                            didTransfer && aiRes.targetSectorId
                              ? aiRes.targetSectorId
                              : c.sectorId,
                          assigneeId: didTransfer ? '' : c.assigneeId,
                          claimedByAssignee: didTransfer
                            ? false
                            : c.claimedByAssignee,
                          aiTriageStatus: didTransfer
                            ? ('transferido' as const)
                            : ('ativo' as const),
                          aiTriageTurns: (c.aiTriageTurns || 0) + 1,
                          aiTransferredSectorName: didTransfer
                            ? aiRes.targetSectorName || ''
                            : c.aiTransferredSectorName,
                          aiTransferReason:
                            aiRes.reason || c.aiTransferReason,
                          transfersCount: didTransfer
                            ? (c.transfersCount || 0) + 1
                            : c.transfersCount,
                          unanswered: didTransfer ? true : false,
                          lastMessage: replyText,
                          lastMessageTime: nowTime,
                          messages: nextMsgs,
                        };
                      });

                      const targetConvForDeal = nextConversations.find(
                        (c) => c.id === resolvedConvId
                      );
                      const nextDeals =
                        didTransfer &&
                        targetConvForDeal &&
                        resolveCompanyFeatures(comp).socialKanbanSync
                          ? syncDealForConversationEvent(comp, {
                              conversationId: targetConvForDeal.id,
                              contactId: targetConvForDeal.contactId,
                              contactName: contactDisplayName,
                              sectorId: aiRes.targetSectorId,
                              event: 'ai_transfer',
                              serviceHint: aiRes.reason || msg.text,
                              extraTextHints: [
                                channelLabel,
                                aiRes.targetSectorName,
                                ...targetConvForDeal.messages
                                  .filter((m) => m.sender === 'client')
                                  .slice(-5)
                                  .map((m) => m.text),
                              ],
                              source: msg.channel,
                            })
                          : comp.deals;

                      return {
                        ...comp,
                        conversations: nextConversations,
                        deals: nextDeals,
                      };
                    });

                    void sendMetaMessage(
                      msg.channel,
                      msg.senderId,
                      replyText,
                      targetCid
                    );
                  }
                } catch {
                  // Ignore transient AI triage error
                } finally {
                  aiTriageInFlightRef.current.delete(lockKey);
                }
              })();
            }
          } else if (
            currentComp.chatbot &&
            currentComp.chatbot.enabled !== false &&
            (currentComp.chatbot.trigger === 'sempre' ||
              (currentComp.chatbot.trigger === 'sem_atendente' &&
                !wasClaimedByHuman) ||
              (currentComp.chatbot.trigger === 'fora_horario' &&
                !hoursEval.isOpen)) &&
            !wasClaimedByHuman &&
            (Boolean(currentComp.chatbot.welcomeMessage?.trim()) ||
              currentComp.chatbot.options.length > 0)
          ) {
            // 3) Classic numbered menu & welcome auto-reply on Social Channels
            const trimmed = (msg.text || '').trim();
            const matchedOpt = currentComp.chatbot.options.find(
              (o) => String(o.number) === trimmed
            );
            let replyText: string | null = null;
            let autoRouteSectorId: string | undefined;

            if (matchedOpt) {
              replyText = matchedOpt.replyText;
              if (
                matchedOpt.action === 'enviar_setor' &&
                matchedOpt.targetSectorId
              ) {
                autoRouteSectorId = matchedOpt.targetSectorId;
              }
            } else {
              const welcomeCooldownKey = `welcome:${cooldownKey}`;
              const lastWelcome =
                autoReplyCooldownRef.current.get(welcomeCooldownKey) || 0;
              if (Date.now() - lastWelcome > 60 * 60 * 1000) {
                autoReplyCooldownRef.current.set(welcomeCooldownKey, Date.now());
                const menuLines = currentComp.chatbot.options
                  .map((o) => `*${o.number}* - ${o.label}`)
                  .join('\n');
                replyText = menuLines
                  ? `${currentComp.chatbot.welcomeMessage}\n\n${menuLines}`
                  : currentComp.chatbot.welcomeMessage;
              }
            }

            if (replyText) {
              const finalReply = replyText;
              const botMsg = {
                id: `meta-bot-${msg.id}`,
                sender: 'agent' as const,
                senderName: 'Atendimento automático',
                type: 'text' as const,
                text: finalReply,
                timestamp: timeStr,
                timestampMs: Date.now(),
                read: true,
              };
              hasPendingLocalWorkspaceEditRef.current = true;
              isApplyingRemoteRef.current = false;
              setActiveCompany((comp) => {
                if (comp.id !== targetCid) return comp;
                const nextConversations = comp.conversations.map((c) => {
                  if (c.id !== resolvedConvId) return c;
                  const already = c.messages.some((m) => m.id === botMsg.id);
                  return {
                    ...c,
                    sectorId: autoRouteSectorId || c.sectorId,
                    lastMessage: finalReply,
                    lastMessageTime: timeStr,
                    messages: already ? c.messages : [...c.messages, botMsg],
                  };
                });
                const routedConv = nextConversations.find(
                  (c) => c.id === resolvedConvId
                );
                const nextDeals =
                  autoRouteSectorId &&
                  routedConv &&
                  resolveCompanyFeatures(comp).socialKanbanSync
                    ? syncDealForConversationEvent(comp, {
                        conversationId: routedConv.id,
                        contactId: routedConv.contactId,
                        contactName:
                          existingContactBefore?.name || msg.senderName,
                        sectorId: autoRouteSectorId,
                        event: 'menu_transfer',
                        serviceHint: matchedOpt?.label || msg.text,
                        extraTextHints: [channelLabel],
                        source: msg.channel,
                      })
                    : comp.deals;
                return {
                  ...comp,
                  conversations: nextConversations,
                  deals: nextDeals,
                };
              });
              void sendMetaMessage(
                msg.channel,
                msg.senderId,
                finalReply,
                targetCid
              );
            }
          }
        }
      } catch {
        // Ignore transient Meta polling errors
      } finally {
        metaSyncInFlight = false;
      }
    };

    void syncMeta(true);
    const stopMetaTimer = createBackgroundSafeInterval(() => {
      void syncMeta(false);
    }, 15_000);
    return () => {
      active = false;
      stopMetaTimer();
    };
  }, [activeCompany.id, isAuthenticated]);

  // Subscribe to Firebase Auth
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user && user.emailVerified && !postgresBackendActiveRef.current) {
        try {
          const userRef = doc(db, 'users', user.uid);
          const snap = await getDoc(userRef);
          if (!snap.exists()) {
            await setDoc(userRef, {
              uid: user.uid,
              displayName: (user.displayName || 'Administrador Laema').slice(0, 120),
              email: (user.email || 'usuario@laema.com.br').slice(0, 160),
              activeCompanyId: activeCompany.id,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          setCloudSyncStatus('synced');
        } catch (error) {
          if (isFirestoreQuotaError(error)) {
            firestoreQuotaExceededRef.current = true;
            setCloudSyncStatus('local');
          } else {
            handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
          }
        }
      } else if (!postgresBackendActiveRef.current) {
        setCloudSyncStatus('local');
      }
    });
    return unsub;
  }, []);

  const showToast = (
    text: string,
    tone: 'success' | 'info' | 'warning' = 'success'
  ) => {
    const id = `toast-${Date.now()}`;
    setToast({ id, text, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3600);
  };

  const setActiveUserId = (userId: string) => {
    const target = activeCompany.users.find((u) => u.id === userId);
    if (!target) return;
    setActiveUserIdState(userId);
    setUnlockedProtectedSections([]);

    // Strictly restrict SaaS Super Admin visibility to LAEMA's Master user only.
    // Switching to any normal user, admin, or any user of a client company revokes Super Admin UI access.
    const nextIsSuperAdmin =
      activeCompany.id === 'laema' &&
      target.role === 'master' &&
      Boolean(saasAdminTokenRef.current);
    setIsSuperAdmin(nextIsSuperAdmin);
    if (!nextIsSuperAdmin) {
      setSaasCompanies([]);
      if (activeSection === 'redes_sociais') {
        setActiveSectionState('painel');
      }
    } else {
      void refreshSaasCompanies();
    }

    setHomeSession({
      homeCompanyId: activeCompany.id,
      userId: target.id,
      email: target.email,
      name: target.name,
      role: target.role,
      initials: target.initials,
      avatarBg: target.avatarBg,
      allowedSections: target.allowedSections,
      linkedCompanyIds: Array.isArray(target.linkedCompanyIds)
        ? target.linkedCompanyIds
        : [],
      passwordProtectedSections: Array.isArray(target.passwordProtectedSections)
        ? target.passwordProtectedSections
        : [],
    });

    // If current section is not allowed for the new active user, redirect to their first permitted section
    if (!isSectionAllowedForUser(target, activeSection)) {
      const firstAllowed =
        ALL_MENU_SECTIONS.find((s) => isSectionAllowedForUser(target, s.id))?.id ||
        'caixa';
      setActiveSectionState(firstAllowed);
    }

    const roleLabel =
      target.role === 'master'
        ? 'Master'
        : target.role === 'administrativo'
        ? 'Administrativo'
        : 'Atendente normal';
    showToast(`Perfil ativo: ${target.name} (${roleLabel})`, 'info');
  };

  const setActiveSection = (section: SectionId) => {
    if (!isSectionAllowedForUser(activeUser, section)) {
      const sectionDef = ALL_MENU_SECTIONS.find((s) => s.id === section);
      showToast(
        `Acesso restrito: este usuário não possui permissão para acessar "${sectionDef?.label || 'este menu'}".`,
        'warning'
      );
      return;
    }
    setActiveSectionState(section);
  };

  const openConfigTab = (tabId: string) => {
    setConfigInitialTab(tabId);
    setActiveSection('configuracoes');
  };

  const clearConfigInitialTab = () => {
    setConfigInitialTab(null);
  };

  const updateActiveCompany = (
    updater: (company: CompanyWorkspace) => CompanyWorkspace,
    options?: { immediate?: boolean }
  ) => {
    lastLocalMutationAtRef.current = Date.now();
    hasPendingLocalConfigEditRef.current = true;
    hasPendingLocalWorkspaceEditRef.current = true;
    if (options?.immediate) {
      immediatePushRequestedRef.current = true;
    }
    isApplyingRemoteRef.current = false;
    setActiveCompany((prev) => {
      const next = updater(prev);
      const prevStatusById = new Map<string, string>();
      for (const c of prev.conversations || []) {
        prevStatusById.set(c.id, c.status);
      }
      const contactById = new Map<string, Contact>();
      for (const ct of next.contacts || []) {
        contactById.set(ct.id, ct);
      }
      const nowRec = Date.now();
      for (const c of next.conversations || []) {
        const oldStatus = prevStatusById.get(c.id);
        const ct = contactById.get(c.contactId);
        const pk = phoneMatchKey(ct?.phone || ct?.whatsappJid || c.contactId || '');
        const keys = [`id:${c.id}`];
        if (c.contactId) keys.push(`ct:${c.contactId}`);
        if (pk) keys.push(`ph:${pk}`);
        if (c.status === 'finalizada' && oldStatus !== 'finalizada') {
          const rec = {
            closedAtMs: getEffectiveConvClosedAtMs(c) || nowRec,
            closedAt: c.closedAt,
            closedBy: c.closedBy,
            closingReason: c.closingReason,
            recordedAt: nowRec,
          };
          for (const k of keys) {
            recentlyFinalizedConvsRef.current.set(k, rec);
          }
        } else if (c.status !== 'finalizada' && oldStatus === 'finalizada') {
          for (const k of keys) {
            recentlyFinalizedConvsRef.current.delete(k);
          }
        }
      }
      return next;
    });
  };

  const dispatchAttentionAlert = useCallback(
    (params: {
      title: string;
      description: string;
      tag?: string;
      targetSection?: SectionId;
      targetId?: string;
      forceDesktopAlert?: boolean;
    }) => {
      const comp = activeCompanyRef.current;
      const localPrefs = readLocalNotificationPrefs(comp.id);
      const notifySoundEnabled = localPrefs
        ? localPrefs.notifySound
        : comp.settings.notifySound !== false;
      const notifyBrowserEnabled = localPrefs
        ? localPrefs.notifyBrowser
        : comp.settings.notifyBrowser !== false;
      const inBackground = isAppMinimizedOrBackground();
      if (notifySoundEnabled) {
        playNotificationChime(
          inBackground || params.forceDesktopAlert ? 'urgent' : 'normal'
        );
      }
      if (inBackground) {
        setLatestBackgroundTitle(params.title);
        setHasUnseenBackgroundAlert(true);
      }
      if (notifyBrowserEnabled) {
        triggerBrowserAlert(params.title, params.description, {
          tag: params.tag,
          icon: '/pwa-192x192.png',
          forceWhenVisible: params.forceDesktopAlert,
          targetSection: params.targetSection,
          targetId: params.targetId,
          onClick: () => {
            if (params.targetSection) {
              setActiveSection(params.targetSection);
            }
            if (params.targetSection === 'caixa' && params.targetId) {
              setSelectedConversationId(params.targetId);
            }
          },
        });
      }
    },
    []
  );

  // Unlock Web Audio on first user interaction, track window minimized/background state,
  // and handle clicks on Service Worker desktop notifications.
  useEffect(() => {
    const cleanupAudio = registerAudioUnlockListeners();
    const syncVisibility = () => {
      const hidden = isAppMinimizedOrBackground();
      setIsAppInBackground(hidden);
      setBrowserNotifPermission(getBrowserNotificationPermission());
      if (!hidden) {
        setHasUnseenBackgroundAlert(false);
      }
    };
    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as
        | { type?: string; targetSection?: SectionId; targetId?: string | null }
        | undefined;
      if (data?.type === 'LAEMA_NOTIFICATION_CLICK') {
        if (data.targetSection) {
          setActiveSection(data.targetSection);
        }
        if (data.targetSection === 'caixa' && data.targetId) {
          setSelectedConversationId(data.targetId);
        }
      }
    };
    document.addEventListener('visibilitychange', syncVisibility);
    window.addEventListener('focus', syncVisibility);
    window.addEventListener('blur', syncVisibility);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }
    return () => {
      cleanupAudio();
      document.removeEventListener('visibilitychange', syncVisibility);
      window.removeEventListener('focus', syncVisibility);
      window.removeEventListener('blur', syncVisibility);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, []);

  // Flash browser tab title + pulsing favicon badge + OS taskbar badge when minimized/in background
  useEffect(() => {
    const baseTitle = `${activeCompany.name || 'LAEMA - Soluções Digitais'} | CRM para WhatsApp`;

    if (!isAuthenticated) {
      document.title = baseTitle;
      setTabFaviconBadge(0);
      setOsAppBadge(0);
      return;
    }

    const unansweredVisibleCount = activeCompany.conversations.filter(
      (c) =>
        c.status !== 'finalizada' &&
        (c.unanswered || c.unreadCount > 0) &&
        isConversationVisibleToUser(
          c,
          activeUser,
          activeSectorId,
          activeCompany.sectors,
          activeCompany.whatsappConnections
        )
    ).length;
    const unreadNotifsCount = notifications.filter((n) => !n.read).length;
    const alertCount = Math.max(unansweredVisibleCount, unreadNotifsCount);

    setOsAppBadge(alertCount);

    const shouldFlashInBackground =
      isAppInBackground && (hasUnseenBackgroundAlert || alertCount > 0);

    if (!shouldFlashInBackground) {
      document.title =
        alertCount > 0 ? `(${alertCount}) ${baseTitle}` : baseTitle;
      setTabFaviconBadge(alertCount, false);
      return;
    }

    const badgeNum = Math.max(1, alertCount);
    let flashPhase = true;
    const applyFlashFrame = () => {
      if (flashPhase) {
        document.title = `(${badgeNum}) 🔔 ${latestBackgroundTitle || 'Nova mensagem!'} — ${activeCompany.name}`;
        setTabFaviconBadge(badgeNum, true);
      } else {
        document.title = `(${badgeNum}) 💬 Aguardando atendimento — ${activeCompany.name}`;
        setTabFaviconBadge(badgeNum, false);
      }
      flashPhase = !flashPhase;
    };

    applyFlashFrame();
    const intervalId = window.setInterval(applyFlashFrame, 1100);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [
    isAuthenticated,
    isAppInBackground,
    hasUnseenBackgroundAlert,
    latestBackgroundTitle,
    notifications,
    activeCompany.conversations,
    activeCompany.sectors,
    activeCompany.name,
    activeUser,
    activeSectorId,
  ]);

  const enableBackgroundAlerts = useCallback(async () => {
    unlockNotificationAudio();
    const perm = await requestBrowserNotificationPermission();
    setBrowserNotifPermission(perm);
    if (perm === 'granted') {
      const currentSettings = activeCompanyRef.current.settings;
      writeLocalNotificationPrefs(activeCompanyRef.current.id, {
        notifySound: true,
        notifyBrowser: true,
        notifyTransfer: currentSettings.notifyTransfer,
        notifyDailyEmail: currentSettings.notifyDailyEmail,
      });
      updateActiveCompany((comp) => ({
        ...comp,
        settings: {
          ...comp.settings,
          notifyBrowser: true,
          notifySound: true,
        },
      }));
      playNotificationChime('urgent');
      triggerBrowserAlert(
        'Alertas em segundo plano ativados!',
        'Quando o navegador ou app estiver minimizado, você receberá aviso na tela, som e aba piscando.',
        {
          tag: 'laema-alerts-enabled',
          icon: '/pwa-192x192.png',
          forceWhenVisible: true,
        }
      );
      showToast(
        'Alertas com navegador/app minimizado ativados com sucesso!',
        'success'
      );
    } else if (perm === 'denied') {
      showToast(
        'As notificações estão bloqueadas no navegador. Clique no cadeado ao lado do endereço do site e permita Notificações.',
        'warning'
      );
    } else if (perm === 'unsupported') {
      showToast(
        'Este navegador não suporta pop-ups do sistema, mas o som e a aba piscando continuarão funcionando.',
        'info'
      );
    }
    return perm;
  }, [showToast]);

  const saveNotificationSettings = useCallback(
    async (prefs: {
      notifySound: boolean;
      notifyBrowser: boolean;
      notifyTransfer: boolean;
      notifyDailyEmail: boolean;
    }): Promise<{ ok: boolean; permission: NotificationPermission | 'unsupported' }> => {
      unlockNotificationAudio();
      let perm = getBrowserNotificationPermission();
      if (prefs.notifyBrowser && perm === 'default') {
        perm = await requestBrowserNotificationPermission();
      }
      setBrowserNotifPermission(perm);

      const comp = activeCompanyRef.current;
      writeLocalNotificationPrefs(comp.id, prefs);

      const updatedCompany: CompanyWorkspace = {
        ...comp,
        settings: {
          ...comp.settings,
          notifySound: prefs.notifySound,
          notifyBrowser: prefs.notifyBrowser,
          notifyTransfer: prefs.notifyTransfer,
          notifyDailyEmail: prefs.notifyDailyEmail,
        },
      };
      activeCompanyRef.current = updatedCompany;
      updateActiveCompany((c) => ({
        ...c,
        settings: {
          ...c.settings,
          notifySound: prefs.notifySound,
          notifyBrowser: prefs.notifyBrowser,
          notifyTransfer: prefs.notifyTransfer,
          notifyDailyEmail: prefs.notifyDailyEmail,
        },
      }));

      try {
        await syncActiveCompanyToCloud();
      } catch {
        // Local storage + state already persisted
      }

      if (prefs.notifySound) {
        playNotificationChime('normal');
      }

      if (prefs.notifyBrowser && perm === 'denied') {
        showToast(
          'Configurações salvas! Porém o Chrome bloqueou pop-ups — clique no cadeado ao lado da URL e libere "Notificações".',
          'warning'
        );
      } else {
        showToast(
          'Configurações de notificação salvas e aplicadas com sucesso!',
          'success'
        );
      }
      return { ok: true, permission: perm };
    },
    [showToast]
  );

  const addNotification = (
    notif: Omit<NotificationItem, 'id' | 'read'>,
    opts?: { forceDesktopAlert?: boolean }
  ) => {
    const newNotif: NotificationItem = {
      ...notif,
      id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      read: false,
    };
    setNotifications((prev) => [newNotif, ...prev].slice(0, 20));
    dispatchAttentionAlert({
      title: notif.title,
      description: notif.description,
      tag: newNotif.id,
      targetSection: notif.targetSection,
      targetId: notif.targetId,
      forceDesktopAlert: opts?.forceDesktopAlert,
    });
  };

  const testAttentionAlert = useCallback(async () => {
    unlockNotificationAudio();
    let perm = getBrowserNotificationPermission();
    if (perm === 'default') {
      perm = await requestBrowserNotificationPermission();
      setBrowserNotifPermission(perm);
    }
    addNotification(
      {
        type: 'mensagem',
        title: `Nova mensagem — ${activeCompanyRef.current.name}`,
        description:
          'Teste de alerta! Com o navegador minimizado, você verá este aviso na tela, ouvirá o som e a aba piscará.',
        time: 'agora',
        targetSection: 'caixa',
        targetId: activeCompanyRef.current.conversations[0]?.id,
      },
      { forceDesktopAlert: true }
    );
    if (perm === 'denied') {
      showToast(
        'Som tocado! Para ver o aviso fora do navegador quando minimizado, libere "Notificações" no cadeado do navegador.',
        'warning'
      );
    } else {
      showToast('Alerta de teste disparado!', 'success');
    }
  }, [showToast]);

  const testMinimizedAlertDelayed = useCallback(async () => {
    unlockNotificationAudio();
    let perm = getBrowserNotificationPermission();
    if (perm === 'default') {
      perm = await requestBrowserNotificationPermission();
      setBrowserNotifPermission(perm);
    }
    if (perm === 'denied') {
      showToast(
        'Notificações bloqueadas no navegador. Libere no cadeado da URL para receber avisos com a janela minimizada.',
        'warning'
      );
      return;
    }
    showToast(
      'Minimize o navegador agora! O alerta será disparado em 5 segundos.',
      'info'
    );
    const stopOnce = createBackgroundSafeInterval(() => {
      stopOnce();
      addNotification(
        {
          type: 'mensagem',
          title: `🔔 Nova mensagem — ${activeCompanyRef.current.name}`,
          description:
            'Teste com navegador minimizado concluído! Clique aqui para voltar direto para a conversa.',
          time: 'agora',
          targetSection: 'caixa',
          targetId: activeCompanyRef.current.conversations[0]?.id,
        },
        { forceDesktopAlert: true }
      );
    }, 5000);
  }, [showToast]);

  const markNotificationRead = (id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
  };

  const markAllNotificationsRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setHasUnseenBackgroundAlert(false);
  };

  const logAudit = (action: string, target: string) => {
    const entry: AuditLogItem = {
      id: `aud-${Date.now()}`,
      actorName: activeUser.name,
      action,
      target,
      timestamp: formatDateTimeNow(),
    };
    updateActiveCompany((comp) => ({
      ...comp,
      auditLogs: [entry, ...comp.auditLogs],
    }));
  };

  const openConversationForContact = (
    contactId: string,
    prefillMessage?: string
  ) => {
    const existingConv = activeCompany.conversations.find(
      (c) => c.contactId === contactId
    );
    if (existingConv) {
      if (existingConv.status === 'finalizada') {
        const nowMs = Date.now();
        const nowTime = formatDateTimeNow();
        updateActiveCompany(
          (comp) => ({
            ...comp,
            conversations: comp.conversations.map((c) =>
              c.id === existingConv.id
                ? {
                    ...c,
                    status: 'aberta' as const,
                    claimedByAssignee: true,
                    assigneeId: activeUser.id,
                    claimedAt: nowMs,
                    claimReleasedAt: undefined,
                    unanswered: false,
                    unreadCount: 0,
                    closedAt: undefined,
                    closedAtMs: undefined,
                    closedBy: undefined,
                    reopenedAt: nowTime,
                    reopenedAtMs: nowMs,
                    reopenedBy: activeUser.name,
                    messages: [
                      ...c.messages,
                      {
                        id: `sys-${nowMs}`,
                        sender: 'system' as const,
                        type: 'system' as const,
                        text: `Conversa reaberta por ${activeUser.name}.`,
                        timestamp: nowTime,
                        timestampMs: nowMs,
                      },
                    ],
                  }
                : c
            ),
          }),
          { immediate: true }
        );
      }
      setSelectedConversationId(existingConv.id);
    } else {
      const contact = activeCompany.contacts.find((c) => c.id === contactId);
      const allLines = getCompanyWhatsAppLines(activeCompany);
      const userAssignedLine = allLines.find(
        (l) => l.assignedUserId && l.assignedUserId === activeUser.id
      );
      const contactLine = contact?.connectionId
        ? allLines.find((l) => l.id === contact.connectionId)
        : undefined;
      const chosenLine = userAssignedLine || contactLine || allLines[0];
      const newConvId = `conv-${Date.now()}`;
      const newConv: Conversation = {
        id: newConvId,
        contactId,
        connectionId: chosenLine?.id || 'default',
        connectionLabel: chosenLine?.label || 'Linha Principal',
        sectorId:
          chosenLine?.sectorId || activeCompany.sectors[0]?.id || 'sec-comercial',
        assigneeId: activeUser.id,
        claimedByAssignee: true,
        status: 'aberta',
        unreadCount: 0,
        unanswered: false,
        lastMessage: prefillMessage || 'Nova conversa iniciada',
        lastMessageTime: 'Agora',
        startedAt: formatDateTimeNow(),
        durationMinutes: 1,
        firstResponseMinutes: 1,
        transfersCount: 0,
        messages: [
          {
            id: `sys-${Date.now()}`,
            sender: 'system',
            type: 'system',
            text: `Conversa iniciada com ${contact?.name || 'contato'} por ${activeUser.name}.`,
            timestamp: 'Agora',
          },
        ],
      };
      updateActiveCompany((comp) => ({
        ...comp,
        conversations: [newConv, ...comp.conversations],
      }));
      setSelectedConversationId(newConvId);
    }
    if (prefillMessage) {
      setDraftInboxMessage(prefillMessage);
    }
    setActiveSectionState('caixa');
  };

  const syncActiveCompanyToCloud = async () => {
    setCloudSyncStatus('syncing');
    try {
      const nowTs = Date.now();
      const configObj = extractCompanyConfig(activeCompany);
      const nextConfigJson = JSON.stringify(configObj);
      const nextOperationalJson = extractOperationalFingerprint(activeCompany);
      const { sanitized, json: workspaceJson } = buildSafeCloudWorkspaceJson(activeCompany);

      // 1. Save to backend (/api/workspace -> PostgreSQL on Railway or local disk cache) isolated by companyId
      const cid = activeCompany.id || 'laema';
      const serverRes = await fetch(`/api/workspace?companyId=${encodeURIComponent(cid)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Company-Id': cid,
        },
        body: JSON.stringify({
          companyId: cid,
          config: configObj,
          workspace: { ...sanitized, logoUrl: activeCompany.logoUrl, id: cid },
          updatedAt: nowTs,
        }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);

      const serverUpdatedTs =
        typeof serverRes?.updatedAt === 'number' && serverRes.updatedAt > 0
          ? serverRes.updatedAt
          : lastAppliedServerTsRef.current;
      lastRemoteUpdatedAtRef.current = nowTs;
      lastAppliedConfigTsRef.current = nowTs;
      lastAppliedFirestoreTsRef.current = nowTs;
      lastAppliedServerTsRef.current = serverUpdatedTs;
      lastSavedConfigJsonRef.current = nextConfigJson;
      lastSavedOperationalJsonRef.current = nextOperationalJson;
      hasRemoteConfigDocRef.current = true;
      hasPendingLocalConfigEditRef.current = false;
      hasPendingLocalWorkspaceEditRef.current = false;

      if (serverRes?.storageEngine === 'postgres' || postgresBackendActiveRef.current) {
        postgresBackendActiveRef.current = true;
        setCloudSyncStatus('synced');
        showToast(
          'Configurações, mensagens automáticas e dados salvos no PostgreSQL com sucesso!',
          'success'
        );
        return;
      }

      firestoreQuotaExceededRef.current = false;

      // 2. Fallback: Save durable company config & operational workspace to Firestore
      const sharedConfigRef = doc(db, 'companies', `${cid}_config`);
      await setDoc(
        sharedConfigRef,
        {
          companyConfig: nextConfigJson,
          clientUpdatedAt: nowTs,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      const sharedCompRef = doc(db, 'companies', cid);
      await setDoc(
        sharedCompRef,
        {
          companyWorkspace: workspaceJson,
          clientUpdatedAt: nowTs,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      setCloudSyncStatus('synced');
      showToast(
        'Configurações, mensagens automáticas e dados salvos na nuvem com sucesso!',
        'success'
      );
    } catch (error) {
      setCloudSyncStatus('local');
      if (isFirestoreQuotaError(error)) {
        firestoreQuotaExceededRef.current = true;
        showToast(
          'Dados salvos no servidor local! (Limite diário gratuito do Firebase atingido hoje).',
          'info'
        );
      } else {
        console.error('Erro ao sincronizar na nuvem:', error);
        showToast('Erro ao sincronizar dados na nuvem.', 'warning');
      }
    }
  };

  const signInWithGoogle = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      showToast('Conta Google conectada ao Laema CRM!', 'success');
    } catch {
      showToast('Login cancelado ou bloqueado pelo navegador.', 'warning');
    }
  };

  const signOutGoogle = async () => {
    await signOut(auth);
    setCloudSyncStatus('local');
    showToast('Sessão na nuvem encerrada. Modo local ativo.', 'info');
  };

  const syncContactsFromWhatsApp = async (
    forceServerResync = true,
    connectionId?: string
  ): Promise<{ added: number; total: number; error?: string }> => {
    const targetConnId = connectionId || 'default';
    try {
      const response = forceServerResync
        ? await syncWhatsAppContacts(false, targetConnId)
        : { ok: true, ...(await getWhatsAppContacts('', 600, targetConnId)) };

      if (!response.ok) {
        return {
          added: 0,
          total: 0,
          error: response.error || 'Não foi possível sincronizar os contatos.',
        };
      }

      setWaContactsCount(response.total);
      lastAutoSyncedContactsByLineRef.current.set(targetConnId, response.total);
      if (targetConnId === 'default') {
        lastAutoSyncedContactsCountRef.current = response.total;
      }

      let addedCount = 0;
      hasPendingLocalWorkspaceEditRef.current = true;
      isApplyingRemoteRef.current = false;
      setActiveCompany((comp) => {
        const line = getCompanyWhatsAppLines(comp).find((l) => l.id === targetConnId);
        const merged = mergeWhatsAppContactsIntoList(
          comp.contacts,
          response.contacts,
          line?.assignedUserId || comp.users[0]?.id || ''
        );
        addedCount = merged.added;
        if (merged.added === 0 && merged.updated === 0) return comp;
        return {
          ...comp,
          contacts: merged.contacts,
        };
      });

      return { added: addedCount, total: response.total };
    } catch {
      return {
        added: 0,
        total: 0,
        error: 'Erro ao consultar contatos no servidor WhatsApp.',
      };
    }
  };

  const clearAndResyncContacts = async (connectionId?: string): Promise<{
    total: number;
    resynced: boolean;
    error?: string;
  }> => {
    const targetConnId = connectionId || 'default';
    try {
      const response = await clearAndResyncWhatsAppContacts(targetConnId);
      setWaContactsCount(response.total);
      lastAutoSyncedContactsByLineRef.current.set(targetConnId, response.total);
      if (targetConnId === 'default') {
        lastAutoSyncedContactsCountRef.current = response.total;
      }

      hasPendingLocalWorkspaceEditRef.current = true;
      isApplyingRemoteRef.current = false;
      setActiveCompany((comp) => {
        const line = getCompanyWhatsAppLines(comp).find((l) => l.id === targetConnId);
        const activeConvContactIds = new Set(
          comp.conversations.map((cv) => cv.contactId)
        );
        const keptConvContacts = comp.contacts.filter((c) =>
          activeConvContactIds.has(c.id)
        );
        const merged = mergeWhatsAppContactsIntoList(
          keptConvContacts,
          response.contacts,
          line?.assignedUserId || comp.users[0]?.id || ''
        );
        return {
          ...comp,
          contacts: merged.contacts,
          contactsResetEpoch: Math.max(comp.contactsResetEpoch || 3, 3) + 1,
        };
      });

      return {
        total: response.total,
        resynced: response.resynced,
        error: response.ok ? undefined : response.error,
      };
    } catch {
      hasPendingLocalWorkspaceEditRef.current = true;
      isApplyingRemoteRef.current = false;
      setActiveCompany((comp) => {
        const activeConvContactIds = new Set(
          comp.conversations.map((cv) => cv.contactId)
        );
        return {
          ...comp,
          contacts: comp.contacts.filter((c) => activeConvContactIds.has(c.id)),
          contactsResetEpoch: Math.max(comp.contactsResetEpoch || 3, 3) + 1,
        };
      });
      return {
        total: 0,
        resynced: false,
      };
    }
  };

  const syncOldConversations = async (connectionId?: string): Promise<{
    ok: boolean;
    total?: number;
    importedMessages?: number;
    importedConversations?: number;
    requestedChats?: number;
    error?: string;
  }> => {
    const targetConnId = connectionId || 'default';
    try {
      const currentComp = activeCompanyRef.current;
      const targetCid = currentComp.id;
      const targetLine = getCompanyWhatsAppLines(currentComp).find(
        (l) => l.id === targetConnId
      );
      const lineMeta = {
        connectionId: targetConnId,
        connectionLabel: targetLine?.label || 'Linha Principal',
        assignedUserId: targetLine?.assignedUserId || '',
        sectorId: targetLine?.sectorId || currentComp.sectors[0]?.id || '',
      };

      // Build oldest known WhatsApp message anchor per conversation on this line
      const contactById = new Map(currentComp.contacts.map((c) => [c.id, c]));
      const lineConvs = currentComp.conversations.filter(
        (cv) => (cv.connectionId || 'default') === targetConnId
      );
      const convSortTs = new Map<string, number>();
      for (const conv of lineConvs) {
        convSortTs.set(
          conv.id,
          getConversationSortTimestampMs(conv, contactById.get(conv.contactId)?.createdAt)
        );
      }
      const sortedConvs = [...lineConvs].sort(
        (a, b) => (convSortTs.get(b.id) || 0) - (convSortTs.get(a.id) || 0)
      );

      const chatAnchors: WhatsAppChatHistoryAnchor[] = [];
      for (const conv of sortedConvs) {
        if (chatAnchors.length >= 30) break;
        const contact = contactById.get(conv.contactId);
        let oldestAnchor: WhatsAppChatHistoryAnchor | null = null;
        for (const m of conv.messages) {
          if (!m.id || !m.id.startsWith('wa-in-')) continue;
          const rawWaId = m.id.slice('wa-in-'.length).trim();
          if (rawWaId.length < 8 || /^wa-\d{13}-/i.test(rawWaId)) continue;
          const tsMs =
            typeof m.timestampMs === 'number' && m.timestampMs > 946_684_800_000
              ? m.timestampMs
              : parseMessageTimestampMs(m.timestamp, m.id, contact?.createdAt);
          if (!oldestAnchor || tsMs < oldestAnchor.oldestTimestampMs) {
            oldestAnchor = {
              remoteJid: contact?.whatsappJid || undefined,
              phone: contact?.phone || undefined,
              oldestMsgId: rawWaId,
              fromMe: m.sender !== 'client',
              oldestTimestampMs: tsMs,
            };
          }
        }
        if (oldestAnchor) {
          chatAnchors.push(oldestAnchor);
        }
      }

      const res = await syncOldWhatsAppChats(chatAnchors, targetConnId);
      if (!res.ok) {
        return {
          ok: false,
          error: res.error || 'Erro ao sincronizar conversas antigas.',
        };
      }

      const returnedMessages = Array.isArray(res.messages) ? res.messages : [];
      let importedMessages = 0;
      let importedConversations = 0;

      if (returnedMessages.length > 0 && activeCompanyRef.current.id === targetCid) {
        let lineMaxTs = lastIncomingTsByLineRef.current.get(targetConnId) || 0;
        for (const m of returnedMessages) {
          const effTs = m.queuedAt || m.timestamp || 0;
          if (effTs > lineMaxTs) {
            lineMaxTs = effTs;
          }
          seenIncomingIdsRef.current.add(
            `${targetConnId}:${m.id}:${m.mediaUrl ? 'media' : 'nomedia'}`
          );
        }
        lastIncomingTsByLineRef.current.set(targetConnId, lineMaxTs);
        if (targetConnId === 'default' && lineMaxTs > lastIncomingTsRef.current) {
          lastIncomingTsRef.current = lineMaxTs;
        }

        const preview = batchMergeWhatsAppMessages(
          activeCompanyRef.current,
          returnedMessages,
          { silentHistory: true, lineMeta }
        );
        importedMessages = preview.importedMessages;
        importedConversations = preview.importedConversations;

        if (preview.importedMessages > 0 || preview.importedConversations > 0) {
          hasPendingLocalWorkspaceEditRef.current = true;
          isApplyingRemoteRef.current = false;
          setActiveCompany((comp) => {
            if (comp.id !== targetCid) return comp;
            const merged = batchMergeWhatsAppMessages(comp, returnedMessages, {
              silentHistory: true,
              lineMeta,
            });
            return {
              ...comp,
              contacts: merged.nextContacts,
              conversations: merged.nextConversations,
            };
          });
        }
      }

      await syncContactsFromWhatsApp(false, targetConnId);
      return {
        ok: true,
        total: res.totalContacts,
        importedMessages,
        importedConversations,
        requestedChats: res.requestedChatsCount,
      };
    } catch (err: any) {
      return {
        ok: false,
        error: err?.message || 'Falha ao sincronizar conversas antigas.',
      };
    }
  };

  const scheduleFollowUpOnServer = async (
    item: FollowUpItem
  ): Promise<{ ok: boolean; error?: string }> => {
    const comp = activeCompanyRef.current;
    const contact = comp.contacts.find((c) => c.id === item.contactId);
    if (!contact) {
      return { ok: false, error: 'Contato não encontrado.' };
    }
    if (contact.optedOut) {
      return {
        ok: false,
        error: 'Contato em opt-out LGPD — envio automático bloqueado.',
      };
    }
    const assignee = comp.users.find((u) => u.id === item.assigneeId);
    const message =
      item.customMessage?.trim() ||
      interpolateTemplate(comp.settings.followupTemplate, {
        nome: contact.name.split(' ')[0],
        atendente: (assignee?.name || activeUser.name).split(' ')[0],
      });

    const result = await scheduleAutoFollowUp({
      id: item.id,
      contactId: contact.id,
      contactName: contact.name,
      phone: contact.phone,
      jid: contact.whatsappJid,
      message,
      scheduledAt: parseDueDateTimeMs(item.dueDate, item.dueTime),
    });

    if (!result.ok) {
      return { ok: false, error: result.error };
    }
    return { ok: true };
  };

  const cancelFollowUpOnServer = async (id: string): Promise<void> => {
    await cancelAutoFollowUp(id);
  };

  const sendFollowUpNow = async (
    item: FollowUpItem
  ): Promise<{ ok: boolean; error?: string }> => {
    const comp = activeCompanyRef.current;
    const contact = comp.contacts.find((c) => c.id === item.contactId);
    if (!contact) {
      return { ok: false, error: 'Contato não encontrado.' };
    }
    if (contact.optedOut) {
      return {
        ok: false,
        error: 'Contato em opt-out LGPD — envio bloqueado.',
      };
    }
    const userAssignedLine = getCompanyWhatsAppLines(comp).find(
      (l) => l.assignedUserId === activeUser.id
    );
    const targetConnId =
      contact.connectionId || userAssignedLine?.id || 'default';
    if (!isWhatsAppLineConnected(comp, targetConnId)) {
      return {
        ok: false,
        error: 'Conecte o WhatsApp primeiro na aba Conexão WhatsApp.',
      };
    }

    const assignee = comp.users.find((u) => u.id === item.assigneeId);
    const body =
      item.customMessage?.trim() ||
      interpolateTemplate(comp.settings.followupTemplate, {
        nome: contact.name.split(' ')[0],
        atendente: (assignee?.name || activeUser.name).split(' ')[0],
      });

    const sendRes = await sendWhatsAppMessage(
      contact.phone,
      body,
      contact.whatsappJid,
      undefined,
      undefined,
      undefined,
      targetConnId
    );

    if (!sendRes.ok) {
      updateActiveCompany((c) => ({
        ...c,
        followups: c.followups.map((f) =>
          f.id === item.id
            ? {
                ...f,
                autoSendStatus: 'erro',
                autoSendError: sendRes.error || 'Erro ao enviar via WhatsApp.',
              }
            : f
        ),
      }));
      return { ok: false, error: sendRes.error || 'Erro ao enviar via WhatsApp.' };
    }

    void cancelAutoFollowUp(item.id);
    const timeStr = formatCurrentTime();
    const sentMsg = {
      id: `fu-now-${Date.now()}`,
      sender: 'agent' as const,
      senderName: activeUser.name,
      type: 'text' as const,
      text: body,
      timestamp: timeStr,
      read: true,
    };

    updateActiveCompany((c) => {
      const existingConv = c.conversations.find((cv) => cv.contactId === contact.id);
      let nextConversations = c.conversations;
      if (existingConv) {
        nextConversations = c.conversations.map((cv) =>
          cv.id === existingConv.id
            ? {
                ...cv,
                status: cv.status,
                unanswered: false,
                lastMessage: body,
                lastMessageTime: timeStr,
                messages: [...cv.messages, sentMsg],
              }
            : cv
        );
      } else {
        const newConv: Conversation = {
          id: `conv-fu-${Date.now()}`,
          contactId: contact.id,
          sectorId: c.sectors[0]?.id || '',
          assigneeId: item.assigneeId || activeUser.id,
          status: 'aberta',
          unanswered: false,
          unreadCount: 0,
          lastMessage: body,
          lastMessageTime: timeStr,
          startedAt: timeStr,
          durationMinutes: 1,
          firstResponseMinutes: 1,
          transfersCount: 0,
          messages: [sentMsg],
        };
        nextConversations = [newConv, ...c.conversations];
      }

      return {
        ...c,
        contacts:
          sendRes.jid && sendRes.jid !== contact.whatsappJid
            ? c.contacts.map((ct) =>
                ct.id === contact.id
                  ? {
                      ...ct,
                      whatsappJid: sendRes.jid,
                      phone: sendRes.phone || ct.phone,
                    }
                  : ct
              )
            : c.contacts,
        conversations: nextConversations,
        followups: c.followups.map((f) =>
          f.id === item.id
            ? {
                ...f,
                status: 'concluido',
                autoSendStatus: 'enviado',
                autoSentAt: timeStr,
                autoSendError: undefined,
              }
            : f
        ),
        whatsapp: {
          ...c.whatsapp,
          messagesToday: c.whatsapp.messagesToday + 1,
        },
      };
    });

    logAudit('Enviou follow-up no WhatsApp', contact.name);
    return { ok: true };
  };

  const refreshMetaStatus = useCallback(async (): Promise<void> => {
    const comp = activeCompanyRef.current;
    if (!resolveCompanyFeatures(comp).socialChannels) {
      setMetaStatus(null);
      return;
    }
    try {
      const snapshot = await getMetaStatus(comp.id || 'laema');
      setMetaStatus(snapshot);
    } catch {
      // Ignore transient refresh failure
    }
  }, []);

  const exportBackupJson = (includeOperationalData = true) => {
    const comp = activeCompanyRef.current;
    const configPayload = extractCompanyConfig(comp);
    const nowIso = new Date().toISOString();
    const dateSlug = nowIso.slice(0, 10);

    const backupObject = {
      laemaBackupVersion: 2,
      exportedAt: nowIso,
      exportedTimestamp: Date.now(),
      includeOperationalData,
      config: {
        ...configPayload,
        logoUrl: comp.logoUrl,
      },
      workspace: includeOperationalData ? comp : undefined,
    };

    const jsonString = JSON.stringify(backupObject, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = includeOperationalData
      ? `laema_backup_completo_${dateSlug}.json`
      : `laema_backup_configuracoes_${dateSlug}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    logAudit(
      includeOperationalData
        ? 'Exportou backup JSON completo do sistema'
        : 'Exportou backup JSON das configurações',
      comp.name
    );
    showToast(
      includeOperationalData
        ? 'Backup JSON completo baixado com sucesso!'
        : 'Backup JSON das configurações baixado com sucesso!',
      'success'
    );
  };

  const importBackupJson = async (
    rawJson: string
  ): Promise<{ ok: boolean; message: string }> => {
    try {
      const parsed = JSON.parse(rawJson);
      if (!parsed || typeof parsed !== 'object') {
        return { ok: false, message: 'O arquivo selecionado não é um JSON válido.' };
      }

      const currentComp = activeCompanyRef.current;
      let mergedCandidate: Partial<CompanyWorkspace>;

      if (parsed.workspace && typeof parsed.workspace === 'object') {
        mergedCandidate = {
          ...currentComp,
          ...parsed.workspace,
          ...(parsed.config && typeof parsed.config === 'object' ? parsed.config : {}),
        };
      } else if (parsed.config && typeof parsed.config === 'object') {
        mergedCandidate = {
          ...currentComp,
          ...parsed.config,
        };
      } else if (parsed.company && typeof parsed.company === 'object') {
        mergedCandidate = {
          ...currentComp,
          ...parsed.company,
        };
      } else if (parsed.name || parsed.chatbot || parsed.businessHours || parsed.users) {
        mergedCandidate = {
          ...currentComp,
          ...parsed,
        };
      } else {
        return {
          ok: false,
          message:
            'Formato de backup não reconhecido. Selecione um arquivo .json exportado pelo Laema CRM.',
        };
      }

      const restoredCompany = upgradeToLSGuaratoWorkspace(mergedCandidate);
      const nowTs = Date.now();
      const configObj = extractCompanyConfig(restoredCompany);
      const nextConfigJson = JSON.stringify(configObj);
      const nextOperationalJson = extractOperationalFingerprint(restoredCompany);

      lastLocalMutationAtRef.current = nowTs;
      lastRemoteUpdatedAtRef.current = nowTs;
      lastAppliedConfigTsRef.current = nowTs;
      lastAppliedServerTsRef.current = nowTs;
      lastAppliedFirestoreTsRef.current = nowTs;
      lastSavedConfigJsonRef.current = nextConfigJson;
      lastSavedOperationalJsonRef.current = nextOperationalJson;
      hasRemoteConfigDocRef.current = true;
      hasPendingLocalConfigEditRef.current = false;
      hasPendingLocalWorkspaceEditRef.current = false;
      isApplyingRemoteRef.current = true;

      setActiveCompany(restoredCompany);
      activeCompanyRef.current = restoredCompany;

      // Save immediately to localStorage backup keys
      try {
        localStorage.setItem(
          CONFIG_BACKUP_STORAGE_KEY,
          JSON.stringify({
            companyId: restoredCompany.id,
            config: { ...configObj, logoUrl: restoredCompany.logoUrl },
            updatedAt: nowTs,
          })
        );
      } catch {}

      try {
        const { sanitized } = buildSafeCloudWorkspaceJson(restoredCompany);
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            company: { ...sanitized, logoUrl: restoredCompany.logoUrl },
            activeUserId,
            notifications,
            configUpdatedAt: nowTs,
            workspaceUpdatedAt: nowTs,
          })
        );
      } catch {}

      // Save immediately to backend server (/api/workspace -> PostgreSQL on Railway + server disk) isolated by companyId
      const cid = restoredCompany.id || 'laema';
      const { sanitized, json: workspaceJson } =
        buildSafeCloudWorkspaceJson(restoredCompany);
      const serverRes = await fetch(`/api/workspace?companyId=${encodeURIComponent(cid)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Company-Id': cid,
        },
        body: JSON.stringify({
          companyId: cid,
          config: { ...configObj, logoUrl: restoredCompany.logoUrl },
          workspace: { ...sanitized, logoUrl: restoredCompany.logoUrl, id: cid },
          updatedAt: nowTs,
        }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);

      if (serverRes?.storageEngine === 'postgres') {
        postgresBackendActiveRef.current = true;
        setCloudSyncStatus('synced');
      } else if (!firestoreQuotaExceededRef.current) {
        try {
          await setDoc(
            doc(db, 'companies', `${cid}_config`),
            {
              companyConfig: nextConfigJson,
              clientUpdatedAt: nowTs,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
          await setDoc(
            doc(db, 'companies', cid),
            {
              companyWorkspace: workspaceJson,
              clientUpdatedAt: nowTs,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
          setCloudSyncStatus('synced');
        } catch (err) {
          if (isFirestoreQuotaError(err)) {
            firestoreQuotaExceededRef.current = true;
          }
        }
      }

      showToast(
        'Backup restaurado e sincronizado com sucesso em todos os computadores!',
        'success'
      );
      return {
        ok: true,
        message: `Backup restaurado com sucesso! Empresa "${restoredCompany.name}", ${restoredCompany.users.length} usuários, mensagens automáticas, horários e configurações foram aplicados.`,
      };
    } catch {
      return {
        ok: false,
        message: 'Falha ao ler o arquivo JSON. Verifique se o arquivo não está corrompido.',
      };
    }
  };

  const resetAllDataToClean = () => {
    hasPendingLocalWorkspaceEditRef.current = true;
    isApplyingRemoteRef.current = false;
    setActiveCompany((comp) => ({
      ...comp,
      contacts: [],
      conversations: [],
      followups: [],
      invoices: [],
      deals: [],
      auditLogs: [],
      dailyAttendances: [],
    }));
    setNotifications([]);
    setSelectedConversationId(null);
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(getCompanyCacheStorageKey(activeCompany.id));
    showToast('Todos os dados de teste foram apagados com sucesso.', 'success');
  };

  const sendInternalMessage = useCallback(
    (text: string, recipientId?: string, recipientName?: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const nowMs = Date.now();
      const msg: InternalChatMessage = {
        id: `imsg-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
        senderId: activeUser.id,
        senderName: activeUser.name,
        recipientId: recipientId || 'all',
        recipientName: recipientName || 'Equipe',
        text: trimmed,
        timestamp: formatCurrentTime(),
        timestampMs: nowMs,
        read: false,
        readByUsers: [activeUser.id],
      };
      seenInternalMsgIdsRef.current.add(msg.id);
      lastLocalMutationAtRef.current = nowMs;
      hasPendingLocalWorkspaceEditRef.current = true;
      isApplyingRemoteRef.current = false;
      setActiveCompany((comp) => ({
        ...comp,
        internalMessages: [...(comp.internalMessages || []), msg],
      }));
    },
    [activeUser.id, activeUser.name]
  );

  const markInternalMessagesAsRead = useCallback(
    (partnerId?: string) => {
      const matchesPartner = (m: InternalChatMessage) => {
        if (!partnerId) {
          return !m.recipientId || m.recipientId === 'all' || m.recipientId === activeUser.id;
        }
        if (partnerId === 'all') {
          return !m.recipientId || m.recipientId === 'all';
        }
        return m.senderId === partnerId && m.recipientId === activeUser.id;
      };

      const currentMsgs = activeCompanyRef.current.internalMessages || [];
      const hasUnreadForMe = currentMsgs.some((m) => {
        if ((m.clearedByUsers || []).includes(activeUser.id)) return false;
        if (m.senderId === activeUser.id) return false;
        if (!matchesPartner(m)) return false;
        const isReadByMe = Array.isArray(m.readByUsers)
          ? m.readByUsers.includes(activeUser.id)
          : Boolean(m.recipientId && m.recipientId !== 'all' && m.read);
        return !isReadByMe;
      });
      if (!hasUnreadForMe) return;

      lastLocalMutationAtRef.current = Date.now();
      hasPendingLocalWorkspaceEditRef.current = true;
      isApplyingRemoteRef.current = false;
      setActiveCompany((comp) => {
        let updated = false;
        const nextMsgs = (comp.internalMessages || []).map((m) => {
          if ((m.clearedByUsers || []).includes(activeUser.id)) return m;
          if (m.senderId === activeUser.id) return m;
          if (!matchesPartner(m)) return m;
          const readList = Array.isArray(m.readByUsers) ? m.readByUsers : [];
          const isReadByMe = Array.isArray(m.readByUsers)
            ? readList.includes(activeUser.id)
            : Boolean(m.recipientId && m.recipientId !== 'all' && m.read);
          if (!isReadByMe) {
            updated = true;
            return {
              ...m,
              readByUsers: Array.from(new Set([...readList, activeUser.id])),
              read: true,
            };
          }
          return m;
        });
        if (!updated) return comp;
        return {
          ...comp,
          internalMessages: nextMsgs,
        };
      });
    },
    [activeUser.id]
  );

  const clearInternalConversation = useCallback(
    (partnerId: string) => {
      const targetId = partnerId || 'all';
      const belongsToConversation = (m: InternalChatMessage) => {
        if (targetId === 'all') {
          return !m.recipientId || m.recipientId === 'all';
        }
        return (
          (m.senderId === activeUser.id && m.recipientId === targetId) ||
          (m.senderId === targetId && m.recipientId === activeUser.id)
        );
      };

      const currentMsgs = activeCompanyRef.current.internalMessages || [];
      const hasAnyToClear = currentMsgs.some(
        (m) => belongsToConversation(m) && !(m.clearedByUsers || []).includes(activeUser.id)
      );
      if (!hasAnyToClear) return;

      lastLocalMutationAtRef.current = Date.now();
      hasPendingLocalWorkspaceEditRef.current = true;
      isApplyingRemoteRef.current = false;
      setActiveCompany((comp) => {
        const nextMsgs = (comp.internalMessages || [])
          .map((m) => {
            if (!belongsToConversation(m)) return m;
            const prevCleared = Array.isArray(m.clearedByUsers) ? m.clearedByUsers : [];
            const prevRead = Array.isArray(m.readByUsers) ? m.readByUsers : [];
            return {
              ...m,
              read: m.senderId === activeUser.id ? m.read : true,
              readByUsers: Array.from(new Set([...prevRead, activeUser.id])),
              clearedByUsers: Array.from(new Set([...prevCleared, activeUser.id])),
            };
          })
          .filter((m) => {
            if (!m.recipientId || m.recipientId === 'all') return true;
            const cleared = m.clearedByUsers || [];
            return !(m.senderId && cleared.includes(m.senderId) && cleared.includes(m.recipientId));
          });
        return {
          ...comp,
          internalMessages: nextMsgs,
        };
      });
    },
    [activeUser.id]
  );

  return (
    <CrmContext.Provider
      value={{
        activeCompany,
        activeUser,
        activeSection,
        setActiveSection,
        configInitialTab,
        openConfigTab,
        clearConfigInitialTab,
        setActiveUserId,
        updateActiveCompany,
        notifications,
        addNotification,
        markNotificationRead,
        markAllNotificationsRead,
        browserNotifPermission,
        enableBackgroundAlerts,
        saveNotificationSettings,
        testAttentionAlert,
        testMinimizedAlertDelayed,
        selectedConversationId,
        setSelectedConversationId,
        draftInboxMessage,
        setDraftInboxMessage,
        openConversationForContact,
        logAudit,
        toast,
        showToast,
        firebaseUser,
        authReady,
        cloudSyncStatus,
        signInWithGoogle,
        signOutGoogle,
        syncActiveCompanyToCloud,
        exportBackupJson,
        importBackupJson,
        waContactsCount,
        syncContactsFromWhatsApp,
        clearAndResyncContacts,
        syncOldConversations,
        scheduleFollowUpOnServer,
        cancelFollowUpOnServer,
        sendFollowUpNow,
        metaStatus,
        refreshMetaStatus,
        resetAllDataToClean,
        isAuthenticated,
        login,
        logout,
        isSuperAdmin,
        saasCompanies,
        refreshSaasCompanies,
        saasSegments,
        setSaasSegments,
        refreshSaasSegments,
        saveSaasCompany,
        toggleSaasCompanyStatus,
        deleteSaasCompany,
        recoverableLocalCompanies,
        restoreCompanyFromLocalCache,
        switchActiveCompanyById,
        homeCompanyId: homeSession?.homeCompanyId || activeCompany.id,
        accessibleLinkedCompanies,
        unlockedProtectedSections,
        switchLinkedModuleWithPassword,
        verifyMenuModulePassword,
        activeSectorId,
        userSectors,
        switchActiveSectorWithPassword,
        smartLogin,
        sendInternalMessage,
        markInternalMessagesAsRead,
        clearInternalConversation,
      }}
    >
      {children}
    </CrmContext.Provider>
  );
};

export function useCrm() {
  const ctx = useContext(CrmContext);
  if (!ctx) throw new Error('useCrm must be used inside CrmProvider');
  return ctx;
}

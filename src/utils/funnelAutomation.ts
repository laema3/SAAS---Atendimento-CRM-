import { CompanyWorkspace, Contact, Conversation, FunnelDeal } from '../types/crm';

export interface ResolvedFunnelAutomationConfig {
  mode: 'automatica' | 'manual';
  autoCreateOnIncoming: boolean;
  autoAdvanceOnClaim: boolean;
  autoFinishOnClose: boolean;
  entryStageId: string;
  progressStageId: string;
  finishStageId: string;
}

export type FunnelAutomationEvent =
  | 'incoming'
  | 'ai_transfer'
  | 'menu_transfer'
  | 'claim'
  | 'transfer'
  | 'finish'
  | 'reopen';

export function resolveFunnelAutomationConfig(
  comp: CompanyWorkspace
): ResolvedFunnelAutomationConfig {
  const cols = Array.isArray(comp.funnelColumns) ? comp.funnelColumns : [];
  const hasCol = (id?: string) => Boolean(id && cols.some((c) => c.id === id));

  const entryStageId = hasCol(comp.settings?.funnelEntryStageId)
    ? (comp.settings.funnelEntryStageId as string)
    : cols[0]?.id || 'novo_lead';

  const nonEntryFirst = cols.find((c) => c.id !== entryStageId && c.id !== 'perdido');
  const progressStageId = hasCol(comp.settings?.funnelProgressStageId)
    ? (comp.settings.funnelProgressStageId as string)
    : nonEntryFirst?.id || entryStageId;

  const finishHeuristic =
    cols.find((c) =>
      /fechado|conclu|finaliz|ativo/i.test(`${c.id} ${c.title}`)
    ) ||
    [...cols].reverse().find((c) => c.id !== 'perdido') ||
    cols[cols.length - 1];

  const finishStageId = hasCol(comp.settings?.funnelFinishStageId)
    ? (comp.settings.funnelFinishStageId as string)
    : finishHeuristic?.id || progressStageId;

  return {
    mode: comp.settings?.funnelMode === 'manual' ? 'manual' : 'automatica',
    autoCreateOnIncoming: comp.settings?.funnelAutoCreateOnIncoming !== false,
    autoAdvanceOnClaim: comp.settings?.funnelAutoAdvanceOnClaim !== false,
    autoFinishOnClose: comp.settings?.funnelAutoFinishOnClose !== false,
    entryStageId,
    progressStageId,
    finishStageId,
  };
}

function buildCompactServiceHint(hint?: string, sectorName?: string): string {
  const clean = (hint || '')
    .replace(/\s+/g, ' ')
    .replace(/^\[[^\]]+\]\s*/g, '')
    .trim();
  if (clean && clean.length > 3) {
    return clean.length > 90 ? `${clean.slice(0, 87)}...` : clean;
  }
  return sectorName ? `Atendimento (${sectorName})` : 'Atendimento via WhatsApp';
}

function resolveConversationContact(
  conv: Conversation,
  contactById: Map<string, Contact>,
  contactByTail: Map<string, Contact>
): { id: string; name: string; phone: string; whatsappJid?: string } {
  const exact = contactById.get(conv.contactId);
  if (exact) return exact;

  let digits = (conv.contactId || '').replace(/\D/g, '');
  if (digits.length >= 8) {
    const byTail = contactByTail.get(digits.slice(-8));
    if (byTail) return byTail;
  }
  if (digits.startsWith('55') && digits.length === 12 && /^[6-9]$/.test(digits[4])) {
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
    id: conv.contactId || `ct-conv-${conv.id}`,
    name: formattedPhone,
    phone: formattedPhone,
  };
}

export function syncDealForConversationEvent(
  comp: CompanyWorkspace,
  params: {
    conversationId: string;
    contactId: string;
    contactName: string;
    sectorId?: string;
    event: FunnelAutomationEvent;
    serviceHint?: string;
    source?: 'whatsapp' | 'ia' | 'manual';
  }
): FunnelDeal[] {
  const deals = Array.isArray(comp.deals) ? comp.deals : [];
  const cfg = resolveFunnelAutomationConfig(comp);

  // Global manual mode skips automatic card mutations
  if (cfg.mode === 'manual') {
    return deals;
  }

  if (params.event === 'incoming' && !cfg.autoCreateOnIncoming) {
    return deals;
  }
  if (
    (params.event === 'ai_transfer' ||
      params.event === 'menu_transfer' ||
      params.event === 'claim' ||
      params.event === 'transfer') &&
    !cfg.autoAdvanceOnClaim
  ) {
    return deals;
  }
  if (params.event === 'finish' && !cfg.autoFinishOnClose) {
    return deals;
  }

  const sectorName = comp.sectors.find((s) => s.id === params.sectorId)?.name;
  const nowIso = new Date().toISOString();

  const existingIdx = deals.findIndex(
    (d) =>
      (params.conversationId && d.conversationId === params.conversationId) ||
      (params.contactId && d.contactId === params.contactId)
  );

  let targetStageId = cfg.entryStageId;
  if (
    params.event === 'ai_transfer' ||
    params.event === 'menu_transfer' ||
    params.event === 'claim' ||
    params.event === 'transfer'
  ) {
    targetStageId = cfg.progressStageId;
  } else if (params.event === 'finish') {
    targetStageId = cfg.finishStageId;
  } else if (params.event === 'reopen') {
    targetStageId = cfg.progressStageId;
  }

  if (existingIdx >= 0) {
    const existing = deals[existingIdx];
    // Respect explicit manual adjustment lock or manual cards
    if (existing.manualOverride || existing.mode === 'manual') {
      return deals;
    }

    // On incoming message, don't regress a deal that is already in progress
    if (params.event === 'incoming') {
      const isAlreadyClosedOrLost =
        existing.stageId === cfg.finishStageId || existing.stageId === 'perdido';
      if (!isAlreadyClosedOrLost) {
        return deals;
      }
      // Re-opened closed deal moves back to entry stage
      targetStageId = cfg.entryStageId;
    }

    if (existing.stageId === targetStageId && existing.sectorId === (params.sectorId || existing.sectorId)) {
      return deals;
    }

    const updated: FunnelDeal = {
      ...existing,
      contactName: params.contactName || existing.contactName,
      conversationId: existing.conversationId || params.conversationId,
      sectorId: params.sectorId || existing.sectorId,
      stageId: targetStageId,
      daysInStage: existing.stageId === targetStageId ? existing.daysInStage : 0,
      mode: 'automatica',
      updatedAt: nowIso,
    };
    const next = [...deals];
    next[existingIdx] = updated;
    return next;
  }

  if (params.event === 'finish') {
    return deals;
  }

  const newDeal: FunnelDeal = {
    id: `deal-auto-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    contactId: params.contactId,
    contactName: params.contactName || 'Cliente WhatsApp',
    serviceTitle: buildCompactServiceHint(params.serviceHint, sectorName),
    value: 0,
    stageId: targetStageId,
    daysInStage: 0,
    mode: 'automatica',
    manualOverride: false,
    conversationId: params.conversationId,
    sectorId: params.sectorId,
    source: params.source || (params.event === 'ai_transfer' ? 'ia' : 'whatsapp'),
    updatedAt: nowIso,
  };

  return [newDeal, ...deals];
}

export function backfillAutomaticDealsFromConversations(
  comp: CompanyWorkspace,
  options?: { includeClosed?: boolean }
): { nextDeals: FunnelDeal[]; createdCount: number; updatedCount: number } {
  const cfg = resolveFunnelAutomationConfig(comp);
  const deals = [...(Array.isArray(comp.deals) ? comp.deals : [])];
  const contactById = new Map<string, Contact>();
  const contactByTail = new Map<string, Contact>();
  for (const c of comp.contacts || []) {
    contactById.set(c.id, c);
    const digits = (c.phone || '').replace(/\D/g, '');
    if (digits.length >= 8) {
      contactByTail.set(digits.slice(-8), c);
    }
  }
  const sectorMap = new Map(comp.sectors.map((s) => [s.id, s.name]));
  const includeClosed = options?.includeClosed !== false;
  let createdCount = 0;
  let updatedCount = 0;
  const nowIso = new Date().toISOString();

  // Process most recent conversations first (limit to 150)
  const candidates = (comp.conversations || []).slice(0, 150);

  for (const conv of candidates) {
    const contact = resolveConversationContact(conv, contactById, contactByTail);
    const isGroup = Boolean(
      contact.phone?.includes('g.us') ||
        contact.whatsappJid?.includes('@g.us') ||
        conv.contactId?.includes('g.us')
    );
    if (isGroup) continue;

    let desiredStage = cfg.entryStageId;
    if (conv.status === 'finalizada') {
      desiredStage = cfg.finishStageId;
    } else if (
      conv.claimedByAssignee ||
      conv.aiTriageStatus === 'assumido_humano' ||
      conv.aiTriageStatus === 'transferido'
    ) {
      desiredStage = cfg.progressStageId;
    }

    const existingIdx = deals.findIndex(
      (d) => d.conversationId === conv.id || d.contactId === contact.id || d.contactId === conv.contactId
    );

    if (existingIdx >= 0) {
      const existing = deals[existingIdx];
      if (!existing.manualOverride && existing.mode !== 'manual' && existing.stageId !== desiredStage) {
        deals[existingIdx] = {
          ...existing,
          conversationId: existing.conversationId || conv.id,
          sectorId: existing.sectorId || conv.sectorId,
          stageId: desiredStage,
          daysInStage: 0,
          mode: 'automatica',
          updatedAt: nowIso,
        };
        updatedCount += 1;
      }
      continue;
    }

    if (!includeClosed && conv.status === 'finalizada') continue;

    const firstClientMsg = conv.messages.find((m) => m.sender === 'client')?.text;
    const hint = firstClientMsg || conv.lastMessage;

    deals.push({
      id: `deal-auto-${Date.now()}-${createdCount}-${Math.random().toString(36).slice(2, 5)}`,
      contactId: contact.id,
      contactName: contact.name,
      serviceTitle: buildCompactServiceHint(hint, sectorMap.get(conv.sectorId)),
      value: 0,
      stageId: desiredStage,
      daysInStage: 0,
      mode: 'automatica',
      manualOverride: false,
      conversationId: conv.id,
      sectorId: conv.sectorId,
      source: conv.aiTriageStatus === 'transferido' ? 'ia' : 'whatsapp',
      updatedAt: nowIso,
    });
    createdCount += 1;
  }

  return { nextDeals: deals, createdCount, updatedCount };
}

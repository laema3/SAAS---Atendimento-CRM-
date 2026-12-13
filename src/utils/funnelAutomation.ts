import { CompanyWorkspace, Contact, Conversation, FunnelColumn, FunnelDeal } from '../types/crm';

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

const GENERIC_STAGE_TITLES = new Set([
  'novo',
  'novos',
  'novo lead',
  'novos leads',
  'entrada',
  'triagem',
  'em atendimento',
  'atendimento',
  'demonstracao',
  'negociacao',
  'orcamento enviado',
  'aguardando',
  'fechado',
  'fechamento',
  'concluido',
  'finalizado',
  'perdido',
  'ativo',
  'cliente ativo',
  'clientes ativos',
]);

export function normalizeSubjectText(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function containsNormalizedTerm(haystackNorm: string, rawTerm: string): boolean {
  const term = normalizeSubjectText(rawTerm);
  if (!term || term.length < 2) return false;
  // Exact phrase / word-boundary check using padded spaces
  return ` ${haystackNorm} `.includes(` ${term} `);
}

export function matchStageBySubject(
  comp: CompanyWorkspace,
  textHints: Array<string | undefined | null>
): FunnelColumn | null {
  const cols = Array.isArray(comp.funnelColumns) ? comp.funnelColumns : [];
  if (cols.length === 0) return null;

  const combinedRaw = textHints.filter(Boolean).join(' ');
  const haystackNorm = normalizeSubjectText(combinedRaw);
  if (!haystackNorm) return null;

  // Pass 1: explicit column keywords (longest phrase first for highest specificity)
  let bestCol: FunnelColumn | null = null;
  let bestTermLen = 0;

  for (const col of cols) {
    const kws = Array.isArray(col.keywords) ? col.keywords : [];
    for (const kw of kws) {
      const normKw = normalizeSubjectText(kw);
      if (normKw.length >= 2 && containsNormalizedTerm(haystackNorm, normKw)) {
        if (normKw.length > bestTermLen) {
          bestTermLen = normKw.length;
          bestCol = col;
        }
      }
    }
  }
  if (bestCol) return bestCol;

  // Pass 2: match non-generic column titles directly (e.g. "Nota Fiscal", "Boleto", "Folha")
  for (const col of cols) {
    if (col.autoMatchByTitle === false) continue;
    const normTitle = normalizeSubjectText(col.title);
    if (normTitle.length < 3 || GENERIC_STAGE_TITLES.has(normTitle)) continue;
    if (containsNormalizedTerm(haystackNorm, normTitle)) {
      if (normTitle.length > bestTermLen) {
        bestTermLen = normTitle.length;
        bestCol = col;
      }
    }
  }

  return bestCol;
}

export function isSubjectSpecificColumn(col?: FunnelColumn): boolean {
  if (!col) return false;
  if (Array.isArray(col.keywords) && col.keywords.length > 0) return true;
  if (col.autoMatchByTitle === false) return false;
  const normTitle = normalizeSubjectText(col.title);
  return normTitle.length >= 3 && !GENERIC_STAGE_TITLES.has(normTitle);
}

export function resolveFunnelAutomationConfig(
  comp: CompanyWorkspace
): ResolvedFunnelAutomationConfig {
  const cols = Array.isArray(comp.funnelColumns) ? comp.funnelColumns : [];
  const hasCol = (id?: string) => Boolean(id && cols.some((c) => c.id === id));

  const entryStageId = hasCol(comp.settings?.funnelEntryStageId)
    ? (comp.settings.funnelEntryStageId as string)
    : cols[0]?.id || 'novo_lead';

  const nonEntryFirst = cols.find(
    (c) =>
      c.id !== entryStageId &&
      c.id !== 'perdido' &&
      !/fechamento|fechado|conclu|finaliz/i.test(`${c.id} ${c.title}`)
  );
  const progressStageId = hasCol(comp.settings?.funnelProgressStageId)
    ? (comp.settings.funnelProgressStageId as string)
    : nonEntryFirst?.id || entryStageId;

  const finishHeuristic =
    cols.find((c) => /fechamento/i.test(normalizeSubjectText(`${c.id} ${c.title}`))) ||
    cols.find((c) => /fechado|conclu|finaliz/i.test(normalizeSubjectText(`${c.id} ${c.title}`))) ||
    cols.find((c) => /\bativo\b/i.test(normalizeSubjectText(`${c.id} ${c.title}`))) ||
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
    extraTextHints?: Array<string | undefined | null>;
    targetStageId?: string;
    source?: 'whatsapp' | 'instagram' | 'facebook' | 'ia' | 'manual';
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

  const cols = Array.isArray(comp.funnelColumns) ? comp.funnelColumns : [];
  const sectorName = comp.sectors.find((s) => s.id === params.sectorId)?.name;
  const nowIso = new Date().toISOString();

  const existingIdx = deals.findIndex(
    (d) =>
      (params.conversationId && d.conversationId === params.conversationId) ||
      (params.contactId && d.contactId === params.contactId)
  );
  const existing = existingIdx >= 0 ? deals[existingIdx] : undefined;

  const subjectMatchCol =
    params.event !== 'finish'
      ? matchStageBySubject(comp, [
          params.serviceHint,
          ...(params.extraTextHints || []),
          existing?.serviceTitle,
        ])
      : null;

  let resolvedStageId = cfg.entryStageId;
  if (params.event === 'finish') {
    const validOverride =
      params.targetStageId && cols.some((c) => c.id === params.targetStageId)
        ? params.targetStageId
        : undefined;
    resolvedStageId = validOverride || cfg.finishStageId;
  } else if (subjectMatchCol) {
    resolvedStageId = subjectMatchCol.id;
  } else if (
    params.event === 'ai_transfer' ||
    params.event === 'menu_transfer' ||
    params.event === 'claim' ||
    params.event === 'transfer' ||
    params.event === 'reopen'
  ) {
    resolvedStageId = cfg.progressStageId;
  }

  if (existing) {
    // Respect explicit manual adjustment lock or manual cards
    if (existing.manualOverride || existing.mode === 'manual') {
      return deals;
    }

    const existingCol = cols.find((c) => c.id === existing.stageId);
    const existingIsSubjectCol = isSubjectSpecificColumn(existingCol);

    if (params.event === 'incoming') {
      const isAlreadyClosedOrLost =
        existing.stageId === cfg.finishStageId || existing.stageId === 'perdido';
      if (!isAlreadyClosedOrLost) {
        // Only jump an open active card on incoming if a subject keyword matched a new subject stage
        if (!subjectMatchCol || subjectMatchCol.id === existing.stageId) {
          return deals;
        }
        resolvedStageId = subjectMatchCol.id;
      } else if (!subjectMatchCol) {
        resolvedStageId = cfg.entryStageId;
      }
    } else if (params.event !== 'finish' && !subjectMatchCol && existingIsSubjectCol) {
      // Keep subject-routed cards in their topic column when an agent claims or transfers
      resolvedStageId = existing.stageId;
    }

    const nextServiceTitle =
      subjectMatchCol &&
      (!existing.serviceTitle || existing.serviceTitle.startsWith('Atendimento'))
        ? buildCompactServiceHint(params.serviceHint || subjectMatchCol.title, sectorName)
        : existing.serviceTitle;

    if (
      existing.stageId === resolvedStageId &&
      existing.sectorId === (params.sectorId || existing.sectorId) &&
      existing.serviceTitle === nextServiceTitle
    ) {
      return deals;
    }

    const updated: FunnelDeal = {
      ...existing,
      contactName: params.contactName || existing.contactName,
      serviceTitle: nextServiceTitle,
      conversationId: existing.conversationId || params.conversationId,
      sectorId: params.sectorId || existing.sectorId,
      stageId: resolvedStageId,
      daysInStage: existing.stageId === resolvedStageId ? existing.daysInStage : 0,
      mode: 'automatica',
      updatedAt: nowIso,
    };
    const next = [...deals];
    next[existingIdx] = updated;
    return next;
  }

  // Create card directly (including on 'finish' so closed attendances always appear in FECHAMENTO)
  const newDeal: FunnelDeal = {
    id: `deal-auto-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    contactId: params.contactId,
    contactName: params.contactName || 'Cliente WhatsApp',
    serviceTitle: buildCompactServiceHint(
      params.serviceHint || subjectMatchCol?.title,
      sectorName
    ),
    value: 0,
    stageId: resolvedStageId,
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
  const cols = Array.isArray(comp.funnelColumns) ? comp.funnelColumns : [];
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
  const closingReasonStageByLabel = new Map<string, string>();
  for (const cr of comp.closingReasons || []) {
    if (cr.targetStageId && cols.some((c) => c.id === cr.targetStageId)) {
      closingReasonStageByLabel.set(normalizeSubjectText(cr.label), cr.targetStageId);
    }
  }

  const includeClosed = options?.includeClosed !== false;
  let createdCount = 0;
  let updatedCount = 0;
  const nowIso = new Date().toISOString();

  const candidates = (comp.conversations || []).slice(0, 150);

  for (const conv of candidates) {
    const contact = resolveConversationContact(conv, contactById, contactByTail);
    const isGroup = Boolean(
      contact.phone?.includes('g.us') ||
        contact.whatsappJid?.includes('@g.us') ||
        conv.contactId?.includes('g.us')
    );
    if (isGroup) continue;

    const clientTexts = conv.messages
      .filter((m) => m.sender === 'client')
      .slice(-8)
      .map((m) => m.text);
    const subjectMatchCol = matchStageBySubject(comp, [
      ...clientTexts,
      conv.lastMessage,
      conv.aiTransferReason,
    ]);

    let desiredStage = cfg.entryStageId;
    if (conv.status === 'finalizada') {
      const mappedReasonStage = conv.closingReason
        ? closingReasonStageByLabel.get(normalizeSubjectText(conv.closingReason))
        : undefined;
      desiredStage = mappedReasonStage || cfg.finishStageId;
    } else if (subjectMatchCol) {
      desiredStage = subjectMatchCol.id;
    } else if (
      conv.claimedByAssignee ||
      conv.aiTriageStatus === 'assumido_humano' ||
      conv.aiTriageStatus === 'transferido'
    ) {
      desiredStage = cfg.progressStageId;
    }

    const existingIdx = deals.findIndex(
      (d) =>
        d.conversationId === conv.id ||
        d.contactId === contact.id ||
        d.contactId === conv.contactId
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
    const hint = firstClientMsg || conv.lastMessage || subjectMatchCol?.title;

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

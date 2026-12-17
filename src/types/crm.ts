export type SectionId =
  | 'painel'
  | 'caixa'
  | 'agendamentos'
  | 'pedidos'
  | 'chatbot'
  | 'followups'
  | 'funil'
  | 'contatos'
  | 'cobrancas'
  | 'relatorios'
  | 'setores'
  | 'whatsapp'
  | 'canais_sociais'
  | 'marketing'
  | 'redes_sociais'
  | 'configuracoes';

export type ChannelType = 'whatsapp' | 'instagram' | 'facebook';

export type UserRole = 'master' | 'administrativo' | 'usuario';

export type CompanyNiche =
  | 'advocacia'
  | 'barbearia'
  | 'clinica_odontologica'
  | 'clinica_estetica'
  | 'salao_beleza'
  | 'padaria'
  | 'lanchonete'
  | 'hamburgueria'
  | 'supermercado'
  | 'academia'
  | 'profissionais_agendamento'
  | 'controle_de_pragas'
  | 'madeireira'
  | 'outro'
  | string;

export type NicheType = CompanyNiche;

export interface SaasSegmentItem {
  id: string;
  label: string;
  hasScheduling?: boolean;
  hasWhatsappOrders?: boolean;
}

export const DEFAULT_SAAS_SEGMENTS: SaasSegmentItem[] = [
  { id: 'advocacia', label: 'Advocacia', hasScheduling: true, hasWhatsappOrders: false },
  { id: 'barbearia', label: 'Barbearia', hasScheduling: true, hasWhatsappOrders: false },
  {
    id: 'clinica_odontologica',
    label: 'Clínica Odontológica',
    hasScheduling: true,
    hasWhatsappOrders: false,
  },
  {
    id: 'clinica_estetica',
    label: 'Clínica de Estética',
    hasScheduling: true,
    hasWhatsappOrders: false,
  },
  { id: 'salao_beleza', label: 'Salão de Beleza', hasScheduling: true, hasWhatsappOrders: false },
  { id: 'padaria', label: 'Padaria', hasScheduling: false, hasWhatsappOrders: true },
  { id: 'lanchonete', label: 'Lanchonete', hasScheduling: false, hasWhatsappOrders: true },
  { id: 'hamburgueria', label: 'Hamburgueria', hasScheduling: false, hasWhatsappOrders: true },
  { id: 'supermercado', label: 'Supermercado', hasScheduling: false, hasWhatsappOrders: true },
  { id: 'academia', label: 'Academia / Studio', hasScheduling: true, hasWhatsappOrders: false },
  {
    id: 'profissionais_agendamento',
    label: 'Profissionais / Consultório (Com Agendamento)',
    hasScheduling: true,
    hasWhatsappOrders: false,
  },
  {
    id: 'controle_de_pragas',
    label: 'Controle de Pragas / Serviços',
    hasScheduling: false,
    hasWhatsappOrders: false,
  },
  {
    id: 'madeireira',
    label: 'Madeireira / Materiais',
    hasScheduling: false,
    hasWhatsappOrders: false,
  },
  { id: 'outro', label: 'Outro Segmento / Geral', hasScheduling: false, hasWhatsappOrders: false },
];

export interface TeamUser {
  id: string;
  name: string;
  email: string;
  password?: string;
  /** Revisão monotônica da senha para evitar que caches antigos sobrescrevam redefinições. */
  passwordSyncRev?: number;
  role: UserRole;
  sectorIds: string[];
  status: 'online' | 'ausente';
  initials: string;
  avatarBg: string;
  allowedSections?: SectionId[];
  /** Outros módulos/empresas vinculados a usuários Administrativo ou Master no ato do cadastro (acesso mediante senha). */
  linkedCompanyIds?: string[];
  /** Módulos do menu lateral vinculados que exigem confirmação de senha ao abrir (Administrativo ou Master). */
  passwordProtectedSections?: SectionId[];
}

export const LAEMA_MASTER_PASS_REV = 1;

export interface MenuSectionDef {
  id: SectionId;
  label: string;
  description: string;
  dotColor: string;
  category: 'operacional' | 'gestao' | 'sistema';
}

export const ALL_MENU_SECTIONS: MenuSectionDef[] = [
  {
    id: 'painel',
    label: 'Painel',
    description: 'Métricas gerais e visão do negócio',
    dotColor: '#3B82F6',
    category: 'operacional',
  },
  {
    id: 'caixa',
    label: 'Caixa de entrada',
    description: 'Conversas, chat e mensagens em tempo real',
    dotColor: '#16A34A',
    category: 'operacional',
  },
  {
    id: 'agendamentos',
    label: 'Agendamentos',
    description: 'Agenda por dia e horário (08:00 às 18:00 personalizável)',
    dotColor: '#0EA5E9',
    category: 'operacional',
  },
  {
    id: 'pedidos',
    label: 'Pedidos WhatsApp',
    description: 'Cardápio, catálogo e pedidos recebidos pelo WhatsApp em tempo real',
    dotColor: '#F59E0B',
    category: 'operacional',
  },
  {
    id: 'chatbot',
    label: 'Atendimento automático',
    description: 'Menus e respostas automáticas do chatbot',
    dotColor: '#8B5CF6',
    category: 'operacional',
  },
  {
    id: 'followups',
    label: 'Follow-ups',
    description: 'Agendamentos e disparos automáticos',
    dotColor: '#EA580C',
    category: 'operacional',
  },
  {
    id: 'funil',
    label: 'Funil de vendas',
    description: 'Pipeline de propostas e oportunidades',
    dotColor: '#A855F7',
    category: 'operacional',
  },
  {
    id: 'contatos',
    label: 'Contatos',
    description: 'Lista e cadastro de clientes e leads',
    dotColor: '#06B6D4',
    category: 'operacional',
  },
  {
    id: 'cobrancas',
    label: 'Cobranças',
    description: 'Boletos, cobranças e financeiro',
    dotColor: '#EF4444',
    category: 'gestao',
  },
  {
    id: 'relatorios',
    label: 'Relatórios',
    description: 'Gráficos analíticos e auditoria',
    dotColor: '#EC4899',
    category: 'gestao',
  },
  {
    id: 'setores',
    label: 'Setores e usuários',
    description: 'Gestão de equipe e permissões de acesso',
    dotColor: '#EAB308',
    category: 'gestao',
  },
  {
    id: 'whatsapp',
    label: 'Conexão WhatsApp',
    description: 'QR Code e sincronização do WhatsApp',
    dotColor: '#10B981',
    category: 'sistema',
  },
  {
    id: 'canais_sociais',
    label: 'Redes Sociais',
    description: 'Conexão Instagram Direct e Facebook Messenger',
    dotColor: '#E1306C',
    category: 'sistema',
  },
  {
    id: 'marketing',
    label: 'Marketing & Campanhas',
    description: 'Agendamento de postagens, métricas de acessos e Meta Ads',
    dotColor: '#7C3AED',
    category: 'gestao',
  },
  {
    id: 'configuracoes',
    label: 'Configurações',
    description: 'Horários, templates e dados cadastrais',
    dotColor: '#64748B',
    category: 'sistema',
  },
  {
    id: 'redes_sociais',
    label: 'Painel Laema (admin)',
    description: 'Administração global da plataforma',
    dotColor: '#14B8A6',
    category: 'sistema',
  },
];

export const DEFAULT_MASTER_SECTIONS: SectionId[] = [
  'painel',
  'caixa',
  'agendamentos',
  'pedidos',
  'chatbot',
  'followups',
  'funil',
  'contatos',
  'cobrancas',
  'relatorios',
  'setores',
  'whatsapp',
  'canais_sociais',
  'marketing',
  'configuracoes',
  'redes_sociais',
];

export const DEFAULT_ADMIN_SECTIONS: SectionId[] = [
  'painel',
  'caixa',
  'agendamentos',
  'pedidos',
  'chatbot',
  'followups',
  'funil',
  'contatos',
  'cobrancas',
  'relatorios',
  'marketing',
  'setores',
  'configuracoes',
];

export const DEFAULT_ATENDENTE_SECTIONS: SectionId[] = [
  'painel',
  'caixa',
  'agendamentos',
  'pedidos',
  'chatbot',
  'followups',
  'funil',
  'contatos',
  'setores',
];

export const PROTECTED_MENU_SECTIONS: SectionId[] = ['configuracoes', 'setores'];

export const getMenuSectionLabel = (
  sectionId: SectionId,
  customLabels?: Partial<Record<SectionId, string>>
): string => {
  const custom = customLabels?.[sectionId]?.trim();
  if (custom) return custom;
  return ALL_MENU_SECTIONS.find((s) => s.id === sectionId)?.label || sectionId;
};

export const isSectionEnabledForCompany = (
  company?: {
    id?: string;
    disabledSections?: SectionId[];
    hasScheduling?: boolean;
    enabledFeatures?: Partial<CompanyFeatureFlags>;
  } | null,
  sectionId?: SectionId | null
): boolean => {
  if (!sectionId) return false;
  if (sectionId === 'redes_sociais' && company?.id && company.id !== 'laema') {
    return false;
  }
  if (sectionId === 'canais_sociais') {
    return resolveCompanyFeatures(company).socialChannels;
  }
  if (sectionId === 'marketing') {
    return resolveCompanyFeatures(company).marketingHub;
  }
  if (sectionId === 'pedidos') {
    return resolveCompanyFeatures(company).whatsappOrders;
  }
  if (PROTECTED_MENU_SECTIONS.includes(sectionId)) return true;
  if (sectionId === 'agendamentos') {
    if (typeof company?.enabledFeatures?.scheduling === 'boolean') {
      return company.enabledFeatures.scheduling;
    }
    if (company?.hasScheduling === false) {
      return false;
    }
    if (company?.hasScheduling === true) {
      return true;
    }
  }
  if (!company?.disabledSections || !Array.isArray(company.disabledSections)) {
    return true;
  }
  return !company.disabledSections.includes(sectionId);
};

export const isSectionAllowedForUser = (
  user?: TeamUser | null,
  sectionId?: SectionId | null
): boolean => {
  if (!user || !sectionId) return false;
  if (user.role === 'master') {
    return true;
  }
  if (sectionId === 'setores') return true;
  if (user.allowedSections && Array.isArray(user.allowedSections)) {
    return user.allowedSections.includes(sectionId);
  }
  if (user.role === 'administrativo') {
    return DEFAULT_ADMIN_SECTIONS.includes(sectionId);
  }
  return DEFAULT_ATENDENTE_SECTIONS.includes(sectionId);
};

export interface Sector {
  id: string;
  name: string;
  color: string;
  description: string;
  hours: string;
}

export interface TagItem {
  id: string;
  name: string;
  color: string;
}

export interface ClosingReasonItem {
  id: string;
  label: string;
  color: string;
  targetStageId?: string;
}

export const DEFAULT_CLOSING_REASONS: ClosingReasonItem[] = [
  { id: 'cr-resolvido', label: 'Resolvido / Atendimento concluído', color: '#16A34A' },
  { id: 'cr-venda', label: 'Venda / Orçamento aprovado', color: '#6D28D9' },
  { id: 'cr-documento', label: 'Documento / Guia enviada', color: '#2563EB' },
  { id: 'cr-sem-retorno', label: 'Sem retorno do cliente', color: '#D97706' },
  { id: 'cr-desistencia', label: 'Desistência / Não fechou', color: '#DC2626' },
  { id: 'cr-engano', label: 'Contato engano / Spam', color: '#64748B' },
  { id: 'cr-outro', label: 'Outro motivo', color: '#0D9488' },
];

export interface Contact {
  id: string;
  name: string;
  phone: string;
  address: string;
  nicheValue: string; // e.g., Praga relatada / Tipo de madeira / Categoria de pedido
  propertyType: string; // e.g., Residencial / Comercial / Galpão / Condomínio
  tags: string[];
  assigneeId: string;
  notes: string;
  optedOut?: boolean;
  whatsappJid?: string;
  avatarUrl?: string;
  channel?: ChannelType;
  channelHandle?: string;
  externalRecipientId?: string;
  connectionId?: string;
  source?: 'manual' | 'whatsapp' | 'instagram' | 'facebook';
  createdAt: string;
}

export type MessageType = 'text' | 'image' | 'video' | 'audio' | 'pdf' | 'system';

export interface ConversationAiSummary {
  summary: string;
  sentiment: 'positivo' | 'neutro' | 'negativo' | 'urgente';
  intent: string;
  keyPoints: string[];
  pendingActions: string[];
  suggestedReply: string;
  generatedAt: string;
  messageCount: number;
}

export interface QuotedReplyRef {
  messageId: string;
  waMessageId?: string;
  sender: 'client' | 'agent' | 'system';
  senderName: string;
  text: string;
  type?: MessageType;
  participant?: string;
}

export interface ChatMessage {
  id: string;
  sender: 'client' | 'agent' | 'system';
  senderName?: string;
  type: MessageType;
  text: string;
  timestamp: string;
  timestampMs?: number;
  mediaUrl?: string;
  duration?: string;
  fileName?: string;
  fileSize?: string;
  read?: boolean;
  audioTranscription?: string;
  audioTranscribedAt?: string;
  omitSenderName?: boolean;
  pixKey?: string;
  pixKeyType?: Exclude<PixKeyType, 'AUTO'>;
  pixDeliveryMode?: PixDeliveryMode;
  waMessageId?: string;
  waParticipant?: string;
  replyTo?: QuotedReplyRef;
}

export interface Conversation {
  id: string;
  contactId: string;
  channel?: ChannelType;
  connectionId?: string;
  connectionLabel?: string;
  sectorId: string;
  assigneeId: string; // empty string = fila / qualquer do setor
  claimedByAssignee?: boolean;
  claimedAt?: number;
  claimReleasedAt?: number;
  status: 'aberta' | 'aguardando' | 'finalizada';
  unreadCount: number;
  unanswered: boolean;
  lastMessage: string;
  lastMessageTime: string;
  startedAt: string;
  durationMinutes: number;
  firstResponseMinutes: number;
  transfersCount: number;
  closingReason?: string;
  closingNote?: string;
  closedAt?: string;
  closedAtMs?: number;
  closedBy?: string;
  lastClosedAt?: string;
  lastClosedBy?: string;
  reopenedAt?: string;
  reopenedBy?: string;
  aiSummary?: ConversationAiSummary;
  aiTriageStatus?: AiTriageStatus;
  aiTriageTurns?: number;
  aiTransferredSectorName?: string;
  aiTransferReason?: string;
  messages: ChatMessage[];
}

export type AiAgentTone = 'cordial' | 'profissional' | 'objetivo';

export type AiTriageStatus = 'ativo' | 'transferido' | 'assumido_humano' | 'pausado';

export interface AiAgentConfig {
  enabled: boolean;
  agentName: string;
  tone: AiAgentTone;
  instructions: string;
  greetingMessage: string;
  transferMessageTemplate: string;
  maxTurnsBeforeTransfer: number;
  fallbackSectorId?: string;
  sectorRules: Record<string, string>;
  collectNameBeforeTransfer?: boolean;
  fallbackToMenuOnError?: boolean;
}

export const DEFAULT_AI_AGENT_CONFIG: AiAgentConfig = {
  enabled: false,
  agentName: 'Assistente Virtual IA',
  tone: 'cordial',
  instructions:
    'Atenda o cliente com empatia e clareza em português do Brasil. Identifique rapidamente qual é a necessidade dele (pedido, boleto, nota fiscal, suporte, entrega, orçamento, etc.) e transfira para o setor responsável assim que ficar claro. Não invente valores, prazos ou promessas.',
  greetingMessage:
    'Olá! Sou o assistente virtual da {{empresa}}. Como posso ajudar você hoje? Me conte brevemente o que precisa para eu direcionar ao setor ideal.',
  transferMessageTemplate:
    'Perfeito! Já identifiquei como podemos te ajudar. Estou transferindo seu atendimento para o setor *{{setor}}* e um de nossos atendentes continuará por aqui em instantes.',
  maxTurnsBeforeTransfer: 4,
  fallbackSectorId: '',
  sectorRules: {},
  collectNameBeforeTransfer: false,
  fallbackToMenuOnError: true,
};

export interface ChatbotOption {
  id: string;
  number: number;
  label: string;
  replyText: string;
  action: 'enviar_setor' | 'resposta_automatica' | 'fila';
  targetSectorId?: string;
}

export interface ChatbotConfig {
  enabled?: boolean;
  trigger: 'fora_horario' | 'sem_atendente' | 'sempre';
  welcomeMessage: string;
  options: ChatbotOption[];
  noResponseMinutes: number;
  noResponseAction: 'reenviar_e_followup' | 'encerrar' | 'deixar_fila';
  aiAgent?: AiAgentConfig;
}

export interface FollowUpItem {
  id: string;
  contactId: string;
  contactName: string;
  reason: string;
  assigneeId: string;
  dueDate: string; // YYYY-MM-DD
  dueTime: string; // HH:mm
  status: 'pendente' | 'concluido';
  group: 'atrasados' | 'hoje' | 'proximos';
  autoSend?: boolean;
  customMessage?: string;
  autoSendStatus?: 'agendado' | 'enviado' | 'erro';
  autoSentAt?: string;
  autoSendError?: string;
}

export interface FollowUpRule {
  id: string;
  title: string;
  description: string;
  triggerDays: number;
  templateName: string;
  active: boolean;
}

export interface FunnelColumn {
  id: string;
  title: string;
  color: string;
  keywords?: string[];
  autoMatchByTitle?: boolean;
}

export interface FunnelDeal {
  id: string;
  contactId: string;
  contactName: string;
  serviceTitle: string;
  value: number;
  stageId: string;
  daysInStage: number;
  mode?: 'automatica' | 'manual';
  manualOverride?: boolean;
  conversationId?: string;
  sectorId?: string;
  source?: 'whatsapp' | 'instagram' | 'facebook' | 'ia' | 'manual';
  updatedAt?: string;
}

export interface InvoiceItem {
  id: string;
  contactId: string;
  clientName: string;
  amount: number;
  dueDate: string; // DD/MM/YYYY
  status: 'a_vencer' | 'vencido' | 'pago';
  boletoLink: string;
  lastReminderSentAt?: string;
}

export type PixKeyType = 'AUTO' | 'CNPJ' | 'CPF' | 'EMAIL' | 'PHONE' | 'EVP';
export type PixDeliveryMode = 'pix_button' | 'pix_button_and_text' | 'clean_text';

export interface QuickReply {
  id: string;
  shortcut: string; // e.g. /orcamento or /pix
  title: string;
  content: string;
  /** Quando true, envia a mensagem sem o prefixo "*Nome do Atendente:*" */
  omitSenderName?: boolean;
  /** Quando true, trata a resposta rápida como Chave Pix copiável */
  isPix?: boolean;
  /** Tipo da chave Pix (AUTO detecta automaticamente) */
  pixKeyType?: PixKeyType;
  /** Nome do recebedor exibido no botão nativo Pix do WhatsApp */
  pixMerchantName?: string;
  /** Modo de envio no WhatsApp */
  pixDeliveryMode?: PixDeliveryMode;
}

export function cleanPixKeyValue(raw: string): string {
  let cleaned = (raw || '').trim();
  // Remove accidental markdown triple or single backticks (e.g. ```12345678000199```)
  cleaned = cleaned.replace(/^`{1,3}\s*/, '').replace(/\s*`{1,3}$/, '').trim();
  // Strip wrapping quotes if pasted
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

export function resolvePixKeyType(
  rawKey: string,
  configured?: PixKeyType
): Exclude<PixKeyType, 'AUTO'> {
  if (configured && configured !== 'AUTO') return configured;
  const clean = cleanPixKeyValue(rawKey);
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return 'EMAIL';
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean)) {
    return 'EVP';
  }
  const digits = clean.replace(/\D/g, '');
  if (clean.startsWith('+') && digits.length >= 10 && digits.length <= 15) {
    return 'PHONE';
  }
  if (digits.length === 14 && /^[\d.\-/]+$/.test(clean)) return 'CNPJ';
  if (digits.length === 11 && /^[\d.\-]+$/.test(clean)) {
    // Formatted as phone like (11) 99999-9999 vs CPF
    if (clean.includes('(') || clean.includes(')')) return 'PHONE';
    return 'CPF';
  }
  if (digits.length >= 10 && digits.length <= 13 && /^[\d\s()+-]+$/.test(clean)) {
    return 'PHONE';
  }
  return 'EVP';
}

export function normalizePixKeyForWhatsApp(
  rawKey: string,
  keyType: Exclude<PixKeyType, 'AUTO'>
): string {
  const clean = cleanPixKeyValue(rawKey);
  if (keyType === 'CNPJ' || keyType === 'CPF') {
    const digits = clean.replace(/\D/g, '');
    return digits || clean;
  }
  if (keyType === 'PHONE') {
    const digits = clean.replace(/\D/g, '');
    if (!digits) return clean;
    if (clean.startsWith('+')) return `+${digits}`;
    if ((digits.length === 10 || digits.length === 11) && !digits.startsWith('55')) {
      return `+55${digits}`;
    }
    return `+${digits}`;
  }
  return clean;
}

export interface MessageTemplate {
  id: string;
  key: 'boas_vindas' | 'orcamento_enviado' | 'confirmacao_visita' | 'lembrete_boleto' | 'retomar_contato';
  name: string;
  content: string;
}

export interface NotificationItem {
  id: string;
  type: 'mensagem' | 'transferencia' | 'followup';
  title: string;
  description: string;
  time: string;
  read: boolean;
  targetSection: SectionId;
  targetId?: string;
}

export interface AuditLogItem {
  id: string;
  actorName: string;
  action: string;
  target: string;
  timestamp: string;
}

export interface PendingInvite {
  id: string;
  email: string;
  role: UserRole;
  sectorName: string;
  sentAt: string;
}

export type WaProviderType = 'baileys' | 'meta_cloud';

export interface WhatsAppConnectionInfo {
  status: 'conectado' | 'desconectado';
  provider?: WaProviderType;
  number: string;
  lastSync: string;
  messagesToday: number;
  device: string;
}

export interface WhatsAppConnectionLine {
  id: string; // 'default' for primary line, or unique id like 'line-1734...'
  label: string; // e.g. "Linha Principal", "Vendedor 1 - João"
  assignedUserId?: string; // TeamUser.id linked to this smartphone/line
  sectorId?: string; // Default sector for chats arriving on this line
  restrictVisibilityToAssignee?: boolean; // When true (default for assigned lines), only this vendor + Master/Admin see chats from this number
  status: 'conectado' | 'desconectado';
  provider?: WaProviderType;
  number: string;
  lastSync: string;
  messagesToday: number;
  device: string;
}

export function getCompanyWhatsAppLines(
  company: Pick<CompanyWorkspace, 'whatsapp' | 'whatsappConnections' | 'sectors'>
): WhatsAppConnectionLine[] {
  const existing = Array.isArray(company.whatsappConnections)
    ? company.whatsappConnections.filter((l) => l && typeof l.id === 'string' && l.id.trim())
    : [];
  const defaultExisting = existing.find((l) => l.id === 'default');
  const defaultLine: WhatsAppConnectionLine = {
    id: 'default',
    label: defaultExisting?.label || 'Linha Principal',
    assignedUserId: defaultExisting?.assignedUserId || '',
    sectorId: defaultExisting?.sectorId || company.sectors?.[0]?.id || '',
    restrictVisibilityToAssignee:
      typeof defaultExisting?.restrictVisibilityToAssignee === 'boolean'
        ? defaultExisting.restrictVisibilityToAssignee
        : Boolean(defaultExisting?.assignedUserId),
    status: company.whatsapp?.status || defaultExisting?.status || 'desconectado',
    provider: company.whatsapp?.provider || defaultExisting?.provider || 'baileys',
    number: company.whatsapp?.number || defaultExisting?.number || '',
    lastSync: company.whatsapp?.lastSync || defaultExisting?.lastSync || '',
    messagesToday:
      typeof company.whatsapp?.messagesToday === 'number'
        ? company.whatsapp.messagesToday
        : defaultExisting?.messagesToday || 0,
    device: company.whatsapp?.device || defaultExisting?.device || '',
  };
  const extras = existing.filter((l) => l.id !== 'default');
  return [defaultLine, ...extras];
}

export function isWhatsAppLineConnected(
  company: Pick<CompanyWorkspace, 'whatsapp' | 'whatsappConnections' | 'sectors'>,
  connectionId?: string
): boolean {
  const lines = getCompanyWhatsAppLines(company);
  const targetId = (connectionId || 'default').trim() || 'default';
  const target = lines.find((l) => l.id === targetId);
  if (target) return target.status === 'conectado';
  return company.whatsapp?.status === 'conectado';
}

export type AutoClosePolicy = 'padrao' | 'fim_do_dia';

export function isDefaultEndOfDayAutoCloseCompany(
  companyName?: string,
  company?: { id?: string; sectors?: Array<{ name?: string }> }
): boolean {
  const normalized = (companyName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .toLowerCase();
  if (!normalized.includes('guarato')) return false;
  // Strictly exclude Guarato Ecommerce from automatic end-of-day policy
  if (normalized.includes('ecommerce') || normalized.includes('e commerce')) {
    return false;
  }
  if (normalized.includes('fiscal')) return true;
  // Legacy LS Guarato Fiscal tenant may be named "LS Guarato LTDA" with sector FISCAL
  if (company?.id === 'ls_guarato') return true;
  if (
    Array.isArray(company?.sectors) &&
    company.sectors.some((s) => {
      const sn = (s?.name || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      return sn.includes('fiscal');
    })
  ) {
    return true;
  }
  return false;
}

export function resolveCompanyAutoClosePolicy(company?: {
  id?: string;
  name?: string;
  sectors?: Array<{ name?: string }>;
  settings?: { autoClosePolicy?: AutoClosePolicy };
}): AutoClosePolicy {
  const explicit = company?.settings?.autoClosePolicy;
  if (explicit === 'padrao' || explicit === 'fim_do_dia') {
    return explicit;
  }
  return isDefaultEndOfDayAutoCloseCompany(company?.name, company)
    ? 'fim_do_dia'
    : 'padrao';
}

export interface CompanySettingsData {
  followupStaleDays: number;
  followupAutoHours: string;
  notifySound: boolean;
  notifyBrowser: boolean;
  notifyTransfer: boolean;
  notifyDailyEmail: boolean;
  lgpdStopOnSair: boolean;
  lgpdMaskPhone: boolean;
  lgpdRetentionMonths: 12 | 24 | 60;
  boletoTemplateBefore: string;
  boletoTemplateOverdue: string;
  followupTemplate: string;
  throttledIntervalSec: number;
  sendClosingMessageToClient?: boolean;
  closingMessageTemplate?: string;
  /** Regra de fechamento automático na Caixa de Entrada ('padrao' ou 'fim_do_dia') */
  autoClosePolicy?: AutoClosePolicy;
  funnelMode?: 'automatica' | 'manual';
  funnelAutoCreateOnIncoming?: boolean;
  funnelAutoAdvanceOnClaim?: boolean;
  funnelAutoFinishOnClose?: boolean;
  funnelEntryStageId?: string;
  funnelProgressStageId?: string;
  funnelFinishStageId?: string;
}

export const DEFAULT_CLOSING_CLIENT_MESSAGE =
  'Seu atendimento foi finalizado. Caso precise de alguma coisa, pode nos chamar novamente aqui a qualquer momento! Obrigado pelo contato.';

export interface BusinessDaySchedule {
  dayIndex: number; // 0 = Domingo ... 6 = Sábado
  label: string;
  enabled: boolean;
  openTime: string;
  closeTime: string;
  hasBreak: boolean;
  breakStart: string;
  breakEnd: string;
}

export interface HolidayDate {
  id: string;
  date: string; // YYYY-MM-DD
  name: string;
}

export interface BusinessHoursConfig {
  timezone: string;
  days: BusinessDaySchedule[];
  outOfHoursEnabled: boolean;
  outOfHoursMessage: string;
  includeMenuOutOfHours: boolean;
  holidays: HolidayDate[];
}

export type AppointmentStatus = 'agendado' | 'confirmado' | 'concluido' | 'cancelado';

export interface AppointmentItem {
  id: string;
  contactId?: string;
  clientName: string;
  clientPhone: string;
  serviceName: string;
  professionalName: string;
  assigneeId?: string;
  date: string; // YYYY-MM-DD
  timeSlot: string; // HH:mm
  status: AppointmentStatus;
  source?: 'manual' | 'whatsapp_bot' | 'public_link';
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface SchedulingConfig {
  enabled: boolean;
  startTime: string; // e.g., '08:00'
  endTime: string; // e.g., '18:00'
  slotIntervalMinutes: 30 | 60;
  activeDays: number[]; // 0 = Dom, 1 = Seg, ..., 6 = Sáb
  timeSlots: string[]; // e.g. ['08:00', '09:00', ..., '18:00']
  /** Serviços exibidos no autoagendamento (WhatsApp e Link Online) */
  services?: string[];
  /** Profissionais exibidos no autoagendamento (se vazio, usa equipe da empresa) */
  professionals?: string[];
  /** Mensagem opcional de boas-vindas na página pública de agendamento */
  publicWelcomeMessage?: string;
  /** Palavras-chave extras que iniciam o autoagendamento no WhatsApp */
  bookingTriggerKeywords?: string[];
}

export const DEFAULT_SCHEDULING_CONFIG: SchedulingConfig = {
  enabled: true,
  startTime: '08:00',
  endTime: '18:00',
  slotIntervalMinutes: 60,
  activeDays: [1, 2, 3, 4, 5, 6], // Segunda a Sábado por padrão
  timeSlots: [
    '08:00',
    '09:00',
    '10:00',
    '11:00',
    '12:00',
    '13:00',
    '14:00',
    '15:00',
    '16:00',
    '17:00',
    '18:00',
  ],
};

export interface CatalogProductItem {
  id: string;
  code?: string;
  name: string;
  category: string;
  description?: string;
  price: number;
  unit?: string;
  available: boolean;
}

export interface WhatsAppOrderConfig {
  enabled: boolean;
  catalogTitle: string;
  welcomePrompt?: string;
  acceptDelivery: boolean;
  acceptPickup: boolean;
  deliveryFee: number;
  freeDeliveryAbove?: number;
  estimatedDeliveryMinutes: number;
  minOrderValue?: number;
  paymentMethods: string[];
  pixKey?: string;
  catalog: CatalogProductItem[];
}

export type WhatsAppOrderStatus =
  | 'novo'
  | 'em_preparo'
  | 'pronto'
  | 'saiu_entrega'
  | 'concluido'
  | 'cancelado';

export interface WhatsAppOrderLineItem {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  notes?: string;
}

export interface WhatsAppOrderItem {
  id: string;
  orderNumber: string;
  contactId?: string;
  conversationId?: string;
  clientName: string;
  clientPhone: string;
  items: WhatsAppOrderLineItem[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  fulfillmentType: 'entrega' | 'retirada';
  deliveryAddress?: string;
  paymentMethod: string;
  changeFor?: string;
  notes?: string;
  status: WhatsAppOrderStatus;
  source: 'whatsapp_bot' | 'manual';
  createdAt: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface CompanyWorkspace {
  id: string;
  name: string;
  cnpj: string;
  logoUrl?: string;
  niche: CompanyNiche;
  hasScheduling?: boolean;
  schedulingConfig?: SchedulingConfig;
  appointments?: AppointmentItem[];
  orderConfig?: WhatsAppOrderConfig;
  orders?: WhatsAppOrderItem[];
  whatsapp: WhatsAppConnectionInfo;
  whatsappConnections?: WhatsAppConnectionLine[];
  businessHours: BusinessHoursConfig;
  sectors: Sector[];
  users: TeamUser[];
  tags: TagItem[];
  contacts: Contact[];
  conversations: Conversation[];
  chatbot: ChatbotConfig;
  followups: FollowUpItem[];
  followupRules: FollowUpRule[];
  funnelColumns: FunnelColumn[];
  deals: FunnelDeal[];
  invoices: InvoiceItem[];
  quickReplies: QuickReply[];
  templates: MessageTemplate[];
  settings: CompanySettingsData;
  invites: PendingInvite[];
  auditLogs: AuditLogItem[];
  dailyAttendances: { day: string; total: number }[];
  pendingTransferAlert?: {
    userId: string;
    contactName: string;
    sectorName: string;
    fromUser: string;
    conversationId: string;
    timestamp: number;
  };
  contactsResetEpoch?: number;
  disabledSections?: SectionId[];
  enabledFeatures?: Partial<CompanyFeatureFlags>;
  customMenuLabels?: Partial<Record<SectionId, string>>;
  closingReasons?: ClosingReasonItem[];
  // SaaS Multi-Tenant metadata
  saasStatus?: SaasCompanyStatus;
  saasPlan?: SaasPlanId;
  saasMonthlyPrice?: number;
  saasMaxUsers?: number;
  saasExpiresAt?: string;
  saasCreatedAt?: string;
  saasMasterEmail?: string;
  internalMessages?: InternalChatMessage[];
}

export interface InternalChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  recipientId?: string; // 'all' or specific user id
  recipientName?: string;
  text: string;
  timestamp: string;
  timestampMs: number;
  read?: boolean;
  readByUsers?: string[];
  clearedByUsers?: string[];
}

export type SaasCompanyStatus = 'ativo' | 'bloqueado';

export type SaasPlanId = 'starter' | 'profissional' | 'enterprise';

export interface CompanyFeatureFlags {
  /** Agenda por dia e horário */
  scheduling: boolean;
  /** Autoagendamento interativo direto na conversa do WhatsApp */
  whatsappSelfBooking: boolean;
  /** Link exclusivo de agendamento online pelo celular/web */
  publicBookingLink: boolean;
  /** Cardápio/Catálogo e Pedidos automáticos pelo WhatsApp */
  whatsappOrders: boolean;
  /** Conexão de Instagram Direct e Facebook Messenger */
  socialChannels: boolean;
  /** Agente de IA / automação nas mensagens de Instagram e Facebook */
  socialAiTriage: boolean;
  /** Criação e atualização automática de leads sociais no Kanban */
  socialKanbanSync: boolean;
  /** Módulo de Marketing & Campanhas (Agendador de posts, Métricas e Meta Ads) */
  marketingHub: boolean;
}

export const DEFAULT_PLAN_FEATURES: Record<
  SaasPlanId,
  Omit<CompanyFeatureFlags, 'scheduling' | 'whatsappOrders'>
> = {
  starter: {
    whatsappSelfBooking: false,
    publicBookingLink: false,
    socialChannels: false,
    socialAiTriage: false,
    socialKanbanSync: false,
    marketingHub: false,
  },
  profissional: {
    whatsappSelfBooking: true,
    publicBookingLink: true,
    socialChannels: true,
    socialAiTriage: false,
    socialKanbanSync: true,
    marketingHub: true,
  },
  enterprise: {
    whatsappSelfBooking: true,
    publicBookingLink: true,
    socialChannels: true,
    socialAiTriage: true,
    socialKanbanSync: true,
    marketingHub: true,
  },
};

export const WHATSAPP_ORDERS_DEFAULT_NICHES = new Set<string>([
  'padaria',
  'lanchonete',
  'hamburgueria',
  'supermercado',
]);

export const SCHEDULING_DEFAULT_NICHES = new Set<string>([
  'advocacia',
  'barbearia',
  'clinica_odontologica',
  'clinica_estetica',
  'salao_beleza',
  'academia',
  'profissionais_agendamento',
]);

export function resolveCompanyFeatures(
  company?: {
    id?: string;
    niche?: CompanyNiche;
    hasScheduling?: boolean;
    enabledFeatures?: Partial<CompanyFeatureFlags>;
    disabledSections?: SectionId[];
  } | null
): CompanyFeatureFlags {
  const isLaema = company?.id === 'laema';
  const raw = company?.enabledFeatures;
  const scheduling =
    typeof raw?.scheduling === 'boolean'
      ? raw.scheduling
      : typeof company?.hasScheduling === 'boolean'
      ? company.hasScheduling
      : company?.niche && SCHEDULING_DEFAULT_NICHES.has(company.niche)
      ? true
      : !(company?.disabledSections || []).includes('agendamentos');

  const whatsappSelfBooking =
    scheduling &&
    (typeof raw?.whatsappSelfBooking === 'boolean'
      ? raw.whatsappSelfBooking
      : isLaema || Boolean(company?.niche && SCHEDULING_DEFAULT_NICHES.has(company.niche)));

  const publicBookingLink =
    scheduling &&
    (typeof raw?.publicBookingLink === 'boolean'
      ? raw.publicBookingLink
      : isLaema || Boolean(company?.niche && SCHEDULING_DEFAULT_NICHES.has(company.niche)));

  const whatsappOrders =
    typeof raw?.whatsappOrders === 'boolean'
      ? raw.whatsappOrders
      : isLaema ||
        Boolean(company?.niche && WHATSAPP_ORDERS_DEFAULT_NICHES.has(company.niche));

  const socialChannels =
    typeof raw?.socialChannels === 'boolean' ? raw.socialChannels : isLaema;

  const socialAiTriage =
    socialChannels &&
    (typeof raw?.socialAiTriage === 'boolean' ? raw.socialAiTriage : isLaema);

  const socialKanbanSync =
    socialChannels &&
    (typeof raw?.socialKanbanSync === 'boolean' ? raw.socialKanbanSync : isLaema);

  const marketingHub =
    typeof raw?.marketingHub === 'boolean' ? raw.marketingHub : isLaema;

  return {
    scheduling,
    whatsappSelfBooking,
    publicBookingLink,
    whatsappOrders,
    socialChannels,
    socialAiTriage,
    socialKanbanSync,
    marketingHub,
  };
}

export interface SaasCompanySummary {
  id: string;
  name: string;
  cnpj: string;
  niche: CompanyNiche;
  hasScheduling?: boolean;
  enabledFeatures?: Partial<CompanyFeatureFlags>;
  status: SaasCompanyStatus;
  plan: SaasPlanId;
  monthlyPrice: number;
  maxUsers: number;
  usersCount: number;
  masterName: string;
  masterEmail: string;
  masterLinkedCompanyIds?: string[];
  whatsappStatus?: 'conectado' | 'desconectado';
  whatsappNumber?: string;
  expiresAt?: string;
  createdAt: string;
}




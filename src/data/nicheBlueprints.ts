import {
  type BusinessHoursConfig,
  type ChatbotOption,
  type CompanyFeatureFlags,
  type CompanyNiche,
  type CompanyWorkspace,
  DEFAULT_SCHEDULING_CONFIG,
  type FunnelColumn,
  type QuickReply,
  type SchedulingConfig,
  type Sector,
  type TagItem,
  type WhatsAppOrderConfig,
} from '../types/crm.ts';

export type NicheBlueprintCategory = 'agendamento' | 'pedidos' | 'servicos';

export interface NicheBlueprint {
  id: CompanyNiche;
  label: string;
  category: NicheBlueprintCategory;
  summary: string;
  highlights: string[];
  defaultFeatures: Pick<
    CompanyFeatureFlags,
    'scheduling' | 'whatsappSelfBooking' | 'publicBookingLink' | 'whatsappOrders'
  >;
  sectors: Sector[];
  tags: TagItem[];
  funnelColumns: FunnelColumn[];
  quickReplies: QuickReply[];
  chatbotWelcomeTemplate: string;
  chatbotOptions: ChatbotOption[];
  businessHours: BusinessHoursConfig;
  schedulingConfig?: SchedulingConfig;
  orderConfig?: WhatsAppOrderConfig;
}

function buildHours(params: {
  weekdays: { open: string; close: string; hasBreak?: boolean; breakStart?: string; breakEnd?: string };
  saturday?: { enabled: boolean; open: string; close: string };
  sunday?: { enabled: boolean; open: string; close: string };
  mondayEnabled?: boolean;
}): BusinessHoursConfig {
  const mk = (
    dayIndex: number,
    label: string,
    enabled: boolean,
    openTime: string,
    closeTime: string,
    hasBreak = false,
    breakStart = '12:00',
    breakEnd = '13:00'
  ) => ({
    dayIndex,
    label,
    enabled,
    openTime,
    closeTime,
    hasBreak,
    breakStart,
    breakEnd,
  });

  const wd = params.weekdays;
  const monEnabled = params.mondayEnabled !== false;
  const sat = params.saturday || { enabled: false, open: '09:00', close: '13:00' };
  const sun = params.sunday || { enabled: false, open: '09:00', close: '13:00' };

  return {
    timezone: 'America/Sao_Paulo',
    outOfHoursEnabled: true,
    outOfHoursMessage:
      'Olá! 👋 Obrigado por entrar em contato com a *{empresa}*. No momento estamos fora do nosso horário de atendimento. Voltamos em *{horario_retorno}*. Deixe sua mensagem abaixo que retornaremos assim que abrirmos!',
    includeMenuOutOfHours: true,
    holidays: [
      { id: 'hol-1', date: '2026-12-25', name: 'Natal' },
      { id: 'hol-2', date: '2027-01-01', name: 'Confraternização Universal' },
    ],
    days: [
      mk(1, 'Segunda-feira', monEnabled, wd.open, wd.close, wd.hasBreak, wd.breakStart, wd.breakEnd),
      mk(2, 'Terça-feira', true, wd.open, wd.close, wd.hasBreak, wd.breakStart, wd.breakEnd),
      mk(3, 'Quarta-feira', true, wd.open, wd.close, wd.hasBreak, wd.breakStart, wd.breakEnd),
      mk(4, 'Quinta-feira', true, wd.open, wd.close, wd.hasBreak, wd.breakStart, wd.breakEnd),
      mk(5, 'Sexta-feira', true, wd.open, wd.close, wd.hasBreak, wd.breakStart, wd.breakEnd),
      mk(6, 'Sábado', sat.enabled, sat.open, sat.close, false),
      mk(0, 'Domingo', sun.enabled, sun.open, sun.close, false),
    ],
  };
}

function buildSchedulingTimeSlots(
  startTime: string,
  endTime: string,
  intervalMinutes: 30 | 60
): string[] {
  const [sh, sm] = startTime.split(':').map((n) => Number(n) || 0);
  const [eh, em] = endTime.split(':').map((n) => Number(n) || 0);
  const startTotal = sh * 60 + sm;
  const endTotal = eh * 60 + em;
  const slots: string[] = [];
  for (let m = startTotal; m <= endTotal; m += intervalMinutes) {
    const hStr = String(Math.floor(m / 60)).padStart(2, '0');
    const mStr = String(m % 60).padStart(2, '0');
    slots.push(`${hStr}:${mStr}`);
  }
  return slots;
}

export const NICHE_BLUEPRINTS: Record<string, NicheBlueprint> = {
  advocacia: {
    id: 'advocacia',
    label: 'Advocacia',
    category: 'agendamento',
    summary:
      'Escritório jurídico com agendamento de consultas pelo cliente, triagem por área do Direito e funil de honorários.',
    highlights: [
      'Agendamento de consultas pelo WhatsApp + Link online',
      'Setores jurídicos (Triagem, Consultivo, Processual e Financeiro)',
      'Funil jurídico: Lead → Consulta → Análise → Honorários → Contrato',
      'Etiquetas por área do Direito e solicitações de documentos',
    ],
    defaultFeatures: {
      scheduling: true,
      whatsappSelfBooking: true,
      publicBookingLink: true,
      whatsappOrders: false,
    },
    sectors: [
      {
        id: 'sec-triagem',
        name: 'Triagem & Consultas',
        color: '#6D28D9',
        description: 'Primeiro atendimento, qualificação inicial e agendamento de consultas.',
        hours: 'Seg a Sex, 08:30 – 18:00',
      },
      {
        id: 'sec-processual',
        name: 'Processual / Acompanhamento',
        color: '#0284C7',
        description: 'Andamento de processos, prazos, audiências e envio de documentos.',
        hours: 'Seg a Sex, 08:30 – 18:00',
      },
      {
        id: 'sec-financeiro',
        name: 'Financeiro & Honorários',
        color: '#059669',
        description: 'Contratos, parcelas de honorários, boletos e recibos.',
        hours: 'Seg a Sex, 08:30 – 18:00',
      },
    ],
    tags: [
      { id: 'tag-adv-1', name: 'Consulta Agendada', color: '#0EA5E9' },
      { id: 'tag-adv-2', name: 'Trabalhista', color: '#6D28D9' },
      { id: 'tag-adv-3', name: 'Cível / Família', color: '#2563EB' },
      { id: 'tag-adv-4', name: 'Previdenciário', color: '#059669' },
      { id: 'tag-adv-5', name: 'Docs Pendentes', color: '#D97706' },
      { id: 'tag-adv-6', name: 'Urgência / Prazo', color: '#DC2626' },
    ],
    funnelColumns: [
      { id: 'col-novo', title: 'Novo Contato', color: '#6D28D9' },
      { id: 'col-consulta', title: 'Consulta Agendada', color: '#0EA5E9' },
      { id: 'col-analise', title: 'Análise Documental', color: '#D97706' },
      { id: 'col-proposta', title: 'Proposta de Honorários', color: '#7C3AED' },
      { id: 'col-fechado', title: 'Contrato Assinado', color: '#059669' },
    ],
    quickReplies: [
      {
        id: 'qr-adv-1',
        shortcut: '/agenda',
        title: 'Agendar consulta jurídica',
        content:
          'Para agendar sua consulta jurídica com um de nossos advogados, basta digitar *agendar* aqui mesmo no WhatsApp e escolher o melhor dia e horário.',
      },
      {
        id: 'qr-adv-2',
        shortcut: '/docs',
        title: 'Solicitar documentos iniciais',
        content:
          'Para adiantarmos a análise do seu caso, por favor envie foto ou PDF do RG/CPF, comprovante de residência e os documentos relacionados à demanda.',
      },
      {
        id: 'qr-adv-3',
        shortcut: '/andamento',
        title: 'Consulta de processo',
        content:
          'Para consultar o andamento do seu processo, informe por gentileza seu nome completo ou CPF para localizarmos sua pasta imediatamente.',
      },
      {
        id: 'qr-adv-4',
        shortcut: '/online',
        title: 'Reunião presencial ou por vídeo',
        content:
          'Realizamos atendimentos presenciais em nosso escritório e também por videochamada com total sigilo profissional. Qual formato você prefere?',
      },
    ],
    chatbotWelcomeTemplate:
      'Olá! 👋 Bem-vindo ao escritório *{empresa}*. Como podemos auxiliar você hoje? Responda com o número da opção desejada:',
    chatbotOptions: [
      {
        id: 'opt-1',
        number: 1,
        label: 'Agendar Consulta / Novo Caso',
        replyText:
          'Perfeito! Para agendar sua consulta automaticamente, digite *agendar* ou informe brevemente o assunto para nossa equipe de Triagem.',
        action: 'enviar_setor',
        targetSectorId: 'sec-triagem',
      },
      {
        id: 'opt-2',
        number: 2,
        label: 'Andamento de Processo / Documentos',
        replyText:
          'Encaminhei sua mensagem para o setor Processual. Se puder, já informe seu nome completo ou CPF para agilizar a consulta.',
        action: 'enviar_setor',
        targetSectorId: 'sec-processual',
      },
      {
        id: 'opt-3',
        number: 3,
        label: 'Financeiro / Honorários e Boletos',
        replyText: 'Certo! Nosso setor Financeiro já recebeu sua solicitação e retornará em instantes.',
        action: 'enviar_setor',
        targetSectorId: 'sec-financeiro',
      },
    ],
    businessHours: buildHours({
      weekdays: { open: '08:30', close: '18:00', hasBreak: true, breakStart: '12:00', breakEnd: '13:30' },
      saturday: { enabled: false, open: '09:00', close: '12:00' },
    }),
    schedulingConfig: {
      ...DEFAULT_SCHEDULING_CONFIG,
      enabled: true,
      startTime: '08:30',
      endTime: '18:00',
      slotIntervalMinutes: 60,
      activeDays: [1, 2, 3, 4, 5],
      timeSlots: buildSchedulingTimeSlots('08:30', '18:00', 60),
      services: [
        'Consulta Jurídica Inicial',
        'Análise de Contrato / Parecer',
        'Direito Trabalhista',
        'Direito Cível / Família',
        'Direito Previdenciário (INSS)',
        'Reunião de Acompanhamento Processual',
      ],
      professionals: ['Dr(a). Titular', 'Equipe Consultiva', 'Equipe Trabalhista / Previdenciária'],
    },
  },

  barbearia: {
    id: 'barbearia',
    label: 'Barbearia',
    category: 'agendamento',
    summary:
      'Autoagendamento rápido de cortes e barba 24h pelo WhatsApp e link online, grade de 30 min e fidelização.',
    highlights: [
      'Agendamento 24h pelo WhatsApp (cliente digita "agendar") + Link online',
      'Grade otimizada de 30 minutos (Ter a Sáb, 09:00 às 20:00)',
      'Serviços prontos: Corte, Barba, Combo, Degradê e Sobrancelha',
      'Etiquetas para Clube Mensal, VIP e retorno automático',
    ],
    defaultFeatures: {
      scheduling: true,
      whatsappSelfBooking: true,
      publicBookingLink: true,
      whatsappOrders: false,
    },
    sectors: [
      {
        id: 'sec-agenda',
        name: 'Agendamentos & Recepção',
        color: '#0EA5E9',
        description: 'Marcação de horários, remarcações e dúvidas sobre serviços.',
        hours: 'Ter a Sáb, 09:00 – 20:00',
      },
      {
        id: 'sec-clube',
        name: 'Clube / Planos Mensais',
        color: '#6D28D9',
        description: 'Assinaturas recorrentes de corte/barba e atendimento VIP.',
        hours: 'Ter a Sáb, 09:00 – 20:00',
      },
    ],
    tags: [
      { id: 'tag-barb-1', name: 'Horário Agendado', color: '#0EA5E9' },
      { id: 'tag-barb-2', name: 'Clube Mensal', color: '#6D28D9' },
      { id: 'tag-barb-3', name: 'Combo Corte + Barba', color: '#059669' },
      { id: 'tag-barb-4', name: 'Cliente VIP', color: '#D97706' },
      { id: 'tag-barb-5', name: 'Retorno 15 dias', color: '#EC4899' },
    ],
    funnelColumns: [
      { id: 'col-novo', title: 'Novo Cliente', color: '#6D28D9' },
      { id: 'col-agendado', title: 'Horário Agendado', color: '#0EA5E9' },
      { id: 'col-atendido', title: 'Atendido', color: '#059669' },
      { id: 'col-clube', title: 'Assinante Clube', color: '#D97706' },
    ],
    quickReplies: [
      {
        id: 'qr-barb-1',
        shortcut: '/agendar',
        title: 'Link e comando de agendamento',
        content:
          'Fala, campeão! ✂️ Para escolher seu barbeiro, serviço e horário disponível agora mesmo, é só digitar *agendar* aqui!',
      },
      {
        id: 'qr-barb-2',
        shortcut: '/tabela',
        title: 'Valores dos serviços',
        content:
          '✂️ *Nossos principais serviços:*\n• Corte Masculino / Degradê\n• Barba Completa na Toalha Quente\n• Combo Corte + Barba\n• Sobrancelha / Pigmentação\nDigite *agendar* para garantir seu horário!',
      },
      {
        id: 'qr-barb-3',
        shortcut: '/clube',
        title: 'Clube mensal de corte e barba',
        content:
          'Temos planos mensais com cortes e barba ilimitados para você estar sempre alinhado! Quer conhecer as opções do nosso Clube?',
      },
    ],
    chatbotWelcomeTemplate:
      'Salve! ✂️ Bem-vindo à *{empresa}*! Escolha uma opção abaixo ou digite *agendar* para marcar seu horário automaticamente:',
    chatbotOptions: [
      {
        id: 'opt-1',
        number: 1,
        label: 'Agendar Corte ou Barba',
        replyText: 'Show! Digite *agendar* para escolher o serviço, barbeiro e horário disponível em segundos.',
        action: 'enviar_setor',
        targetSectorId: 'sec-agenda',
      },
      {
        id: 'opt-2',
        number: 2,
        label: 'Planos do Clube Mensal',
        replyText: 'Legal! Encaminhei sua mensagem para falar sobre nossos planos de assinatura.',
        action: 'enviar_setor',
        targetSectorId: 'sec-clube',
      },
      {
        id: 'opt-3',
        number: 3,
        label: 'Falar com a Recepção',
        replyText: 'Já estamos chamando nossa recepção para te atender!',
        action: 'enviar_setor',
        targetSectorId: 'sec-agenda',
      },
    ],
    businessHours: buildHours({
      mondayEnabled: false,
      weekdays: { open: '09:00', close: '20:00', hasBreak: false },
      saturday: { enabled: true, open: '09:00', close: '19:00' },
    }),
    schedulingConfig: {
      ...DEFAULT_SCHEDULING_CONFIG,
      enabled: true,
      startTime: '09:00',
      endTime: '20:00',
      slotIntervalMinutes: 30,
      activeDays: [2, 3, 4, 5, 6],
      timeSlots: buildSchedulingTimeSlots('09:00', '20:00', 30),
      services: [
        'Corte Masculino / Degradê',
        'Barba Completa (Toalha Quente)',
        'Combo Corte + Barba',
        'Corte Infantil',
        'Sobrancelha na Navalha',
        'Pigmentação / Hidratação',
      ],
      professionals: ['Barbeiro Principal', 'Barbeiro 02', 'Qualquer barbeiro disponível'],
    },
  },

  clinica_odontologica: {
    id: 'clinica_odontologica',
    label: 'Clínica Odontológica',
    category: 'agendamento',
    summary:
      'Agendamento de avaliações e tratamentos odontológicos, triagem de urgências, convênios e lembretes de retorno.',
    highlights: [
      'Autoagendamento pelo WhatsApp + Link online de consultas',
      'Setores: Recepção & Agenda, Avaliação/Orçamento, Urgência e Financeiro',
      'Funil odontológico: Paciente → Avaliação → Orçamento → Em Tratamento',
      'Serviços prontos: Limpeza, Clareamento, Ortodontia, Implante e Urgência',
    ],
    defaultFeatures: {
      scheduling: true,
      whatsappSelfBooking: true,
      publicBookingLink: true,
      whatsappOrders: false,
    },
    sectors: [
      {
        id: 'sec-recepcao',
        name: 'Recepção & Agendamentos',
        color: '#0EA5E9',
        description: 'Marcação de avaliações, retornos, encaixes e urgências.',
        hours: 'Seg a Sex, 08:00 – 18:00 · Sáb 08:00 – 12:00',
      },
      {
        id: 'sec-orcamento',
        name: 'Avaliação & Planos de Tratamento',
        color: '#6D28D9',
        description: 'Apresentação de orçamentos, implantes, ortodontia e estética dental.',
        hours: 'Seg a Sex, 08:00 – 18:00',
      },
      {
        id: 'sec-convenios',
        name: 'Convênios & Financeiro',
        color: '#059669',
        description: 'Autorizações de convênios, parcelamentos e notas fiscais.',
        hours: 'Seg a Sex, 08:00 – 18:00',
      },
    ],
    tags: [
      { id: 'tag-od-1', name: 'Urgência / Dor', color: '#DC2626' },
      { id: 'tag-od-2', name: 'Avaliação Agendada', color: '#0EA5E9' },
      { id: 'tag-od-3', name: 'Particular', color: '#6D28D9' },
      { id: 'tag-od-4', name: 'Convênio', color: '#0284C7' },
      { id: 'tag-od-5', name: 'Ortodontia / Implante', color: '#059669' },
      { id: 'tag-od-6', name: 'Retorno 6 meses', color: '#D97706' },
    ],
    funnelColumns: [
      { id: 'col-novo', title: 'Novo Paciente', color: '#0EA5E9' },
      { id: 'col-avaliacao', title: 'Avaliação Agendada', color: '#6D28D9' },
      { id: 'col-orcamento', title: 'Orçamento Enviado', color: '#D97706' },
      { id: 'col-tratamento', title: 'Em Tratamento', color: '#0284C7' },
      { id: 'col-concluido', title: 'Tratamento Concluído', color: '#059669' },
    ],
    quickReplies: [
      {
        id: 'qr-od-1',
        shortcut: '/agendar',
        title: 'Agendar consulta odontológica',
        content:
          '🦷 Para agendar sua avaliação ou consulta odontológica rapidamente, digite *agendar* aqui no WhatsApp e escolha o melhor horário!',
      },
      {
        id: 'qr-od-2',
        shortcut: '/urgencia',
        title: 'Triagem de urgência',
        content:
          'Entendemos sua urgência! Informe por favor se há dor intensa, inchaço ou quebra de dente/aparelho para priorizarmos seu encaixe hoje mesmo.',
      },
      {
        id: 'qr-od-3',
        shortcut: '/convenio',
        title: 'Verificar convênio',
        content:
          'Por favor, envie uma foto da carteirinha do seu plano odontológico ou informe o nome do convênio e seu CPF para verificarmos a cobertura.',
      },
      {
        id: 'qr-od-4',
        shortcut: '/retorno',
        title: 'Lembrete de limpeza semestral',
        content:
          'Olá! Já faz 6 meses desde sua última profilaxia. Que tal agendar seu retorno preventivo? Digite *agendar* para escolher o horário ideal! 🦷',
      },
    ],
    chatbotWelcomeTemplate:
      'Olá! 🦷 Bem-vindo à *{empresa}*. Escolha uma opção abaixo ou digite *agendar* para marcar sua consulta automaticamente:',
    chatbotOptions: [
      {
        id: 'opt-1',
        number: 1,
        label: 'Agendar Avaliação / Consulta',
        replyText: 'Perfeito! Digite *agendar* para escolher o tratamento e horário disponível, ou aguarde nossa recepção.',
        action: 'enviar_setor',
        targetSectorId: 'sec-recepcao',
      },
      {
        id: 'opt-2',
        number: 2,
        label: 'Orçamentos (Implante, Aparelho, Clareamento)',
        replyText: 'Encaminhei seu contato para nossa consultora de tratamentos. Em instantes falaremos com você!',
        action: 'enviar_setor',
        targetSectorId: 'sec-orcamento',
      },
      {
        id: 'opt-3',
        number: 3,
        label: 'Convênios e Financeiro',
        replyText: 'Certo! Nosso setor de Convênios e Financeiro já recebeu sua solicitação.',
        action: 'enviar_setor',
        targetSectorId: 'sec-convenios',
      },
    ],
    businessHours: buildHours({
      weekdays: { open: '08:00', close: '18:30', hasBreak: true, breakStart: '12:00', breakEnd: '13:30' },
      saturday: { enabled: true, open: '08:00', close: '12:00' },
    }),
    schedulingConfig: {
      ...DEFAULT_SCHEDULING_CONFIG,
      enabled: true,
      startTime: '08:00',
      endTime: '18:30',
      slotIntervalMinutes: 30,
      activeDays: [1, 2, 3, 4, 5, 6],
      timeSlots: buildSchedulingTimeSlots('08:00', '18:30', 30),
      services: [
        'Avaliação Odontológica',
        'Limpeza e Profilaxia',
        'Clareamento Dental',
        'Ortodontia (Manutenção / Aparelho)',
        'Implante / Prótese Dentária',
        'Atendimento de Urgência',
      ],
      professionals: ['Dr(a). Clínico Geral', 'Especialista Ortodontia', 'Especialista Implantes / Estética'],
    },
  },

  clinica_estetica: {
    id: 'clinica_estetica',
    label: 'Clínica de Estética',
    category: 'agendamento',
    summary:
      'Autoagendamento de protocolos faciais e corporais, funil de fechamento de pacotes e retorno pós-sessão.',
    highlights: [
      'Agendamento 24h pelo WhatsApp + Link online exclusivo',
      'Setores: Avaliação & Agenda, Protocolos, Pós-tratamento e Financeiro',
      'Serviços prontos: Limpeza de Pele, Botox, Drenagem, Laser e Peeling',
      'Funil voltado para venda de pacotes e sessões recorrentes',
    ],
    defaultFeatures: {
      scheduling: true,
      whatsappSelfBooking: true,
      publicBookingLink: true,
      whatsappOrders: false,
    },
    sectors: [
      {
        id: 'sec-avaliacao',
        name: 'Avaliação & Agendamentos',
        color: '#EC4899',
        description: 'Agendamento de avaliações estéticas e sessões avulsas ou de pacote.',
        hours: 'Seg a Sex, 08:30 – 19:00 · Sáb 08:30 – 14:00',
      },
      {
        id: 'sec-protocolos',
        name: 'Consultoria de Pacotes',
        color: '#6D28D9',
        description: 'Protocolos personalizados, harmonização, combos e condições de pagamento.',
        hours: 'Seg a Sex, 08:30 – 19:00',
      },
      {
        id: 'sec-pos',
        name: 'Pós-procedimento & Retorno',
        color: '#059669',
        description: 'Orientações de cuidados pós-sessão e acompanhamento de resultados.',
        hours: 'Seg a Sex, 09:00 – 18:00',
      },
    ],
    tags: [
      { id: 'tag-est-1', name: 'Avaliação Agendada', color: '#EC4899' },
      { id: 'tag-est-2', name: 'Facial / Harmonização', color: '#6D28D9' },
      { id: 'tag-est-3', name: 'Corporal / Drenagem', color: '#0EA5E9' },
      { id: 'tag-est-4', name: 'Pacote Ativo', color: '#059669' },
      { id: 'tag-est-5', name: 'Cliente VIP', color: '#D97706' },
    ],
    funnelColumns: [
      { id: 'col-novo', title: 'Novo Lead', color: '#EC4899' },
      { id: 'col-avaliacao', title: 'Avaliação Agendada', color: '#0EA5E9' },
      { id: 'col-pacote', title: 'Proposta de Pacote', color: '#6D28D9' },
      { id: 'col-ativo', title: 'Em Protocolo', color: '#059669' },
      { id: 'col-renovacao', title: 'Renovação / Retorno', color: '#D97706' },
    ],
    quickReplies: [
      {
        id: 'qr-est-1',
        shortcut: '/agendar',
        title: 'Agendar avaliação ou sessão',
        content:
          '✨ Para agendar sua avaliação ou próxima sessão rapidamente, basta digitar *agendar* aqui mesmo no WhatsApp e escolher o melhor horário!',
      },
      {
        id: 'qr-est-2',
        shortcut: '/preparo',
        title: 'Cuidados pré-sessão',
        content:
          'Lembrete para sua sessão ✨: compareça com a pele limpa (se possível sem maquiagem), evite exposição solar direta e mantenha-se bem hidratada.',
      },
      {
        id: 'qr-est-3',
        shortcut: '/pacotes',
        title: 'Condições de pacotes',
        content:
          'Temos combos promocionais com desconto progressivo para pacotes de 5 ou 10 sessões e parcelamento facilitado! Qual procedimento você busca?',
      },
    ],
    chatbotWelcomeTemplate:
      'Olá! ✨ Seja bem-vinda à *{empresa}*. Escolha uma opção abaixo ou digite *agendar* para reservar seu horário:',
    chatbotOptions: [
      {
        id: 'opt-1',
        number: 1,
        label: 'Agendar Avaliação ou Sessão',
        replyText: 'Maravilha! Digite *agendar* para escolher o procedimento e o melhor horário disponível.',
        action: 'enviar_setor',
        targetSectorId: 'sec-avaliacao',
      },
      {
        id: 'opt-2',
        number: 2,
        label: 'Valores e Pacotes Promocionais',
        replyText: 'Encaminhei sua conversa para nossa consultora estética apresentar os melhores protocolos para você!',
        action: 'enviar_setor',
        targetSectorId: 'sec-protocolos',
      },
      {
        id: 'opt-3',
        number: 3,
        label: 'Pós-procedimento / Dúvidas',
        replyText: 'Nosso time de acompanhamento já vai te responder com todas as orientações.',
        action: 'enviar_setor',
        targetSectorId: 'sec-pos',
      },
    ],
    businessHours: buildHours({
      weekdays: { open: '08:30', close: '19:00', hasBreak: false },
      saturday: { enabled: true, open: '08:30', close: '14:00' },
    }),
    schedulingConfig: {
      ...DEFAULT_SCHEDULING_CONFIG,
      enabled: true,
      startTime: '08:30',
      endTime: '19:00',
      slotIntervalMinutes: 60,
      activeDays: [1, 2, 3, 4, 5, 6],
      timeSlots: buildSchedulingTimeSlots('08:30', '19:00', 60),
      services: [
        'Avaliação Estética Personalizada',
        'Limpeza de Pele Profunda',
        'Drenagem Linfática / Modeladora',
        'Toxina Botulínica / Harmonização Facial',
        'Depilação a Laser',
        'Peeling / Microagulhamento',
      ],
      professionals: ['Dra. Biomédica / Esteticista', 'Especialista Facial', 'Especialista Corporal'],
    },
  },

  salao_beleza: {
    id: 'salao_beleza',
    label: 'Salão de Beleza',
    category: 'agendamento',
    summary:
      'Agenda completa de cabelo, unhas, sobrancelhas e maquiagem com autoagendamento 24h pelo WhatsApp e link online.',
    highlights: [
      'Autoagendamento 24h pelo WhatsApp + Link online',
      'Setores: Recepção & Agenda, Cabelo & Química, Manicure e Noivas/Eventos',
      'Horário estendido (Ter a Sáb, 09:00 às 19:30) e slots de 45 min',
      'Serviços e etiquetas prontos para recorrência mensal',
    ],
    defaultFeatures: {
      scheduling: true,
      whatsappSelfBooking: true,
      publicBookingLink: true,
      whatsappOrders: false,
    },
    sectors: [
      {
        id: 'sec-recepcao',
        name: 'Recepção & Agendamentos',
        color: '#EC4899',
        description: 'Marcação e confirmação de horários de todos os serviços do salão.',
        hours: 'Ter a Sáb, 09:00 – 19:30',
      },
      {
        id: 'sec-cabelo',
        name: 'Cabelo & Química',
        color: '#6D28D9',
        description: 'Mechas, coloração, progressiva, tratamentos capilares e teste de mecha.',
        hours: 'Ter a Sáb, 09:00 – 19:30',
      },
      {
        id: 'sec-eventos',
        name: 'Noivas, Madrinhas & Eventos',
        color: '#D97706',
        description: 'Pacotes especiais de maquiagem, penteado e dia da noiva.',
        hours: 'Ter a Sáb, 09:00 – 19:30',
      },
    ],
    tags: [
      { id: 'tag-sal-1', name: 'Horário Agendado', color: '#0EA5E9' },
      { id: 'tag-sal-2', name: 'Cabelo / Mechas', color: '#6D28D9' },
      { id: 'tag-sal-3', name: 'Manicure / Pedicure', color: '#EC4899' },
      { id: 'tag-sal-4', name: 'Noiva / Evento', color: '#D97706' },
      { id: 'tag-sal-5', name: 'Pacote Mensal', color: '#059669' },
    ],
    funnelColumns: [
      { id: 'col-novo', title: 'Novo Contato', color: '#EC4899' },
      { id: 'col-agendado', title: 'Horário Reservado', color: '#0EA5E9' },
      { id: 'col-orcamento', title: 'Orçamento Química/Evento', color: '#6D28D9' },
      { id: 'col-fidelizada', title: 'Cliente Recorrente', color: '#059669' },
    ],
    quickReplies: [
      {
        id: 'qr-sal-1',
        shortcut: '/agendar',
        title: 'Agendar horário no salão',
        content:
          '💇‍♀️ Para escolher o serviço, profissional e horário disponível agora mesmo, digite *agendar* aqui no WhatsApp!',
      },
      {
        id: 'qr-sal-2',
        shortcut: '/mechas',
        title: 'Avaliação para mechas/química',
        content:
          'Para orçamento de mechas ou coloração, envie uma foto atual do seu cabelo (com luz natural) e uma referência do resultado desejado! ✨',
      },
      {
        id: 'qr-sal-3',
        shortcut: '/unhas',
        title: 'Pacote manicure e pedicure',
        content:
          'Temos combos semanais e mensais de Manicure + Pedicure com condições especiais. Deseja reservar seu horário fixo?',
      },
    ],
    chatbotWelcomeTemplate:
      'Olá! 💇‍♀️ Bem-vinda ao *{empresa}*! Escolha uma opção abaixo ou digite *agendar* para reservar seu horário:',
    chatbotOptions: [
      {
        id: 'opt-1',
        number: 1,
        label: 'Agendar Horário (Cabelo, Unhas, Sobrancelha)',
        replyText: 'Perfeito! Digite *agendar* para ver os horários livres e confirmar em segundos.',
        action: 'enviar_setor',
        targetSectorId: 'sec-recepcao',
      },
      {
        id: 'opt-2',
        number: 2,
        label: 'Orçamento de Mechas / Química',
        replyText: 'Encaminhei para nossa equipe de Cabelo & Química. Se puder, já envie uma foto do seu cabelo atual!',
        action: 'enviar_setor',
        targetSectorId: 'sec-cabelo',
      },
      {
        id: 'opt-3',
        number: 3,
        label: 'Noivas, Madrinhas e Maquiagem',
        replyText: 'Nosso setor de Eventos já recebeu sua mensagem e vai montar uma proposta especial para sua data!',
        action: 'enviar_setor',
        targetSectorId: 'sec-eventos',
      },
    ],
    businessHours: buildHours({
      mondayEnabled: false,
      weekdays: { open: '09:00', close: '19:30', hasBreak: false },
      saturday: { enabled: true, open: '08:30', close: '18:30' },
    }),
    schedulingConfig: {
      ...DEFAULT_SCHEDULING_CONFIG,
      enabled: true,
      startTime: '09:00',
      endTime: '19:30',
      slotIntervalMinutes: 30,
      activeDays: [2, 3, 4, 5, 6],
      timeSlots: buildSchedulingTimeSlots('09:00', '19:30', 30),
      services: [
        'Corte Feminino',
        'Escova e Hidratação',
        'Coloração / Mechas',
        'Manicure e Pedicure',
        'Design de Sobrancelhas',
        'Maquiagem e Penteado',
      ],
      professionals: ['Cabeleireira(o) Principal', 'Manicure / Pedicure', 'Maquiadora / Designer'],
    },
  },

  padaria: {
    id: 'padaria',
    label: 'Padaria',
    category: 'pedidos',
    summary:
      'Pedidos automáticos pelo WhatsApp com cardápio de pães, salgados, kits café da manhã e encomendas de bolos.',
    highlights: [
      'Cardápio e Pedidos automáticos 24h pelo WhatsApp (digite "pedir" ou "cardápio")',
      'Painel de Pedidos em tempo real (Novo → Preparo → Saiu p/ Entrega → Concluído)',
      'Avisos automáticos ao cliente no WhatsApp a cada etapa do pedido',
      'Setor dedicado para Encomendas de Bolos, Salgados e Coffee Break',
    ],
    defaultFeatures: {
      scheduling: false,
      whatsappSelfBooking: false,
      publicBookingLink: false,
      whatsappOrders: true,
    },
    sectors: [
      {
        id: 'sec-pedidos',
        name: 'Pedidos & Delivery',
        color: '#F59E0B',
        description: 'Pedidos do dia, pães quentinhos, café da manhã e entregas rápidas.',
        hours: 'Seg a Dom, 06:00 – 20:00',
      },
      {
        id: 'sec-encomendas',
        name: 'Encomendas (Bolos & Festas)',
        color: '#EC4899',
        description: 'Bolos confeitados, cento de salgados, kits festa e coffee break empresarial.',
        hours: 'Seg a Sáb, 08:00 – 18:00',
      },
      {
        id: 'sec-caixa',
        name: 'Caixa / Financeiro',
        color: '#059669',
        description: 'Comprovantes Pix, notas fiscais e convênios corporativos.',
        hours: 'Seg a Sáb, 08:00 – 18:00',
      },
    ],
    tags: [
      { id: 'tag-pad-1', name: 'Delivery', color: '#F59E0B' },
      { id: 'tag-pad-2', name: 'Retirada Balcão', color: '#0EA5E9' },
      { id: 'tag-pad-3', name: 'Encomenda Festa', color: '#EC4899' },
      { id: 'tag-pad-4', name: 'Pix Confirmado', color: '#059669' },
      { id: 'tag-pad-5', name: 'Cliente Frequente', color: '#6D28D9' },
    ],
    funnelColumns: [
      { id: 'col-novo', title: 'Novo Pedido / Cotação', color: '#F59E0B' },
      { id: 'col-confirmado', title: 'Pedido Confirmado', color: '#0EA5E9' },
      { id: 'col-producao', title: 'Em Produção / Encomenda', color: '#6D28D9' },
      { id: 'col-entregue', title: 'Entregue / Concluído', color: '#059669' },
    ],
    quickReplies: [
      {
        id: 'qr-pad-1',
        shortcut: '/cardapio',
        title: 'Enviar comando de pedido',
        content:
          '🥐 Para ver nosso cardápio atualizado com preços e fazer seu pedido automaticamente, é só digitar *pedir* ou *cardápio*!',
      },
      {
        id: 'qr-pad-2',
        shortcut: '/encomenda',
        title: 'Dados para encomenda de bolo/festa',
        content:
          '🎂 Para encomendas de bolos e salgados, informe: data e horário da retirada/entrega, quantidade aproximada de pessoas e sabor desejado!',
      },
      {
        id: 'qr-pad-3',
        shortcut: '/saiu',
        title: 'Pedido saiu para entrega',
        content: '🛵 Seu pedido quentinho acabou de sair para entrega! Em poucos minutos chegará até você.',
      },
    ],
    chatbotWelcomeTemplate:
      'Olá! 🥐 Bem-vindo à *{empresa}*! Digite *pedir* para ver nosso cardápio e fazer seu pedido agora mesmo, ou escolha uma opção:',
    chatbotOptions: [
      {
        id: 'opt-1',
        number: 1,
        label: 'Ver Cardápio e Fazer Pedido Agora',
        replyText: '🥐 Digite *pedir* ou *cardápio* para montar seu pedido automaticamente com cálculo do total!',
        action: 'enviar_setor',
        targetSectorId: 'sec-pedidos',
      },
      {
        id: 'opt-2',
        number: 2,
        label: 'Encomendas de Bolos, Salgados e Kits Festa',
        replyText: '🎂 Encaminhei para nosso setor de Encomendas! Informe a data e o que deseja encomendar.',
        action: 'enviar_setor',
        targetSectorId: 'sec-encomendas',
      },
      {
        id: 'opt-3',
        number: 3,
        label: 'Falar com o Caixa / Comprovante Pix',
        replyText: 'Certo! Já encaminhei sua mensagem para o Caixa.',
        action: 'enviar_setor',
        targetSectorId: 'sec-caixa',
      },
    ],
    businessHours: buildHours({
      weekdays: { open: '06:00', close: '20:00', hasBreak: false },
      saturday: { enabled: true, open: '06:00', close: '20:00' },
      sunday: { enabled: true, open: '06:30', close: '19:00' },
    }),
    orderConfig: {
      enabled: true,
      catalogTitle: 'Cardápio da Padaria',
      welcomePrompt: 'Escolha os itens pelo número (ex: *1* ou *2x 1, 3*) e finalize seu pedido em segundos!',
      acceptDelivery: true,
      acceptPickup: true,
      deliveryFee: 6,
      freeDeliveryAbove: 60,
      estimatedDeliveryMinutes: 30,
      minOrderValue: 15,
      paymentMethods: ['Pix', 'Cartão na entrega', 'Dinheiro'],
      catalog: [
        {
          id: 'prod-pad-1',
          name: 'Pão Francês Quentinho (500g)',
          category: 'Pães & Padaria',
          description: 'Aprox. 8 unidades fresquinhas',
          price: 9.5,
          unit: '500g',
          available: true,
        },
        {
          id: 'prod-pad-2',
          name: 'Pão de Queijo Mineiro (10 un)',
          category: 'Pães & Padaria',
          description: 'Assado na hora',
          price: 16.0,
          unit: 'porção',
          available: true,
        },
        {
          id: 'prod-pad-3',
          name: 'Kit Café da Manhã Completo',
          category: 'Combos & Kits',
          description: 'Pães, frios (presunto e mussarela), bolo caseiro e suco 500ml',
          price: 38.9,
          unit: 'kit',
          available: true,
        },
        {
          id: 'prod-pad-4',
          name: 'Bolo Caseiro de Cenoura c/ Chocolate',
          category: 'Bolos & Doces',
          description: 'Forma inteira com cobertura cremosa',
          price: 32.0,
          unit: 'un',
          available: true,
        },
        {
          id: 'prod-pad-5',
          name: 'Salgados Assados / Fritos (Porção 10 un)',
          category: 'Salgados',
          description: 'Coxinha, empada, enroladinho ou esfiha',
          price: 24.0,
          unit: '10 un',
          available: true,
        },
        {
          id: 'prod-pad-6',
          name: 'Suco Natural de Laranja 500ml',
          category: 'Bebidas',
          description: 'Espremido na hora',
          price: 11.0,
          unit: '500ml',
          available: true,
        },
      ],
    },
  },

  lanchonete: {
    id: 'lanchonete',
    label: 'Lanchonete',
    category: 'pedidos',
    summary:
      'Pedidos rápidos de lanches, porções, combos e sucos direto no WhatsApp com cálculo de entrega e acompanhamento.',
    highlights: [
      'Pedidos automáticos pelo WhatsApp com cardápio numerado e carrinho',
      'Painel de Pedidos estilo cozinha/balcão com aviso no WhatsApp ao cliente',
      'Cálculo automático de subtotal, taxa de entrega e frete grátis',
      'Horário estendido (até 23:00, incluindo finais de semana)',
    ],
    defaultFeatures: {
      scheduling: false,
      whatsappSelfBooking: false,
      publicBookingLink: false,
      whatsappOrders: true,
    },
    sectors: [
      {
        id: 'sec-pedidos',
        name: 'Pedidos & Cozinha',
        color: '#F59E0B',
        description: 'Recebimento de pedidos, observações de preparo e agilidade na chapa.',
        hours: 'Seg a Dom, 11:00 – 23:00',
      },
      {
        id: 'sec-delivery',
        name: 'Delivery & Entregadores',
        color: '#0EA5E9',
        description: 'Roteirização de entregas, confirmação de endereços e status.',
        hours: 'Seg a Dom, 11:00 – 23:00',
      },
    ],
    tags: [
      { id: 'tag-lan-1', name: 'Delivery', color: '#F59E0B' },
      { id: 'tag-lan-2', name: 'Retirada Balcão', color: '#0EA5E9' },
      { id: 'tag-lan-3', name: 'Combo', color: '#6D28D9' },
      { id: 'tag-lan-4', name: 'Pix Pago', color: '#059669' },
      { id: 'tag-lan-5', name: 'Cliente VIP', color: '#DC2626' },
    ],
    funnelColumns: [
      { id: 'col-novo', title: 'Novo Pedido', color: '#F59E0B' },
      { id: 'col-preparo', title: 'Em Preparo', color: '#0EA5E9' },
      { id: 'col-entrega', title: 'Saiu p/ Entrega', color: '#6D28D9' },
      { id: 'col-concluido', title: 'Entregue', color: '#059669' },
    ],
    quickReplies: [
      {
        id: 'qr-lan-1',
        shortcut: '/cardapio',
        title: 'Abrir cardápio automático',
        content:
          '🥪 Para ver nosso cardápio completo e fazer seu pedido na hora, digite *pedir* ou *cardápio* aqui no WhatsApp!',
      },
      {
        id: 'qr-lan-2',
        shortcut: '/preparo',
        title: 'Aviso de pedido em preparo',
        content: '🔥 Seu lanche já está na chapa! Assim que sair para entrega avisamos você por aqui.',
      },
      {
        id: 'qr-lan-3',
        shortcut: '/saiu',
        title: 'Aviso de entrega',
        content: '🛵 Seu pedido acabou de sair para entrega! Bom apetite!',
      },
    ],
    chatbotWelcomeTemplate:
      'Olá! 🥪 Bem-vindo à *{empresa}*! Digite *pedir* para abrir nosso cardápio e fazer seu pedido agora mesmo, ou escolha uma opção:',
    chatbotOptions: [
      {
        id: 'opt-1',
        number: 1,
        label: 'Ver Cardápio e Fazer Pedido',
        replyText: '🥪 Digite *pedir* ou *cardápio* para escolher seus lanches e bebidas automaticamente!',
        action: 'enviar_setor',
        targetSectorId: 'sec-pedidos',
      },
      {
        id: 'opt-2',
        number: 2,
        label: 'Acompanhar Meu Pedido / Entrega',
        replyText: '🛵 Encaminhei para o Delivery! Informe seu nome ou número do pedido para checarmos o status.',
        action: 'enviar_setor',
        targetSectorId: 'sec-delivery',
      },
    ],
    businessHours: buildHours({
      weekdays: { open: '11:00', close: '23:00', hasBreak: false },
      saturday: { enabled: true, open: '11:00', close: '23:30' },
      sunday: { enabled: true, open: '17:00', close: '23:00' },
    }),
    orderConfig: {
      enabled: true,
      catalogTitle: 'Cardápio da Lanchonete',
      welcomePrompt: 'Monte seu lanche digitando o número dos itens (ex: *1, 5* ou *2x 2, 6*):',
      acceptDelivery: true,
      acceptPickup: true,
      deliveryFee: 7,
      freeDeliveryAbove: 70,
      estimatedDeliveryMinutes: 35,
      minOrderValue: 18,
      paymentMethods: ['Pix', 'Cartão na entrega', 'Dinheiro'],
      catalog: [
        {
          id: 'prod-lan-1',
          name: 'X-Salada Especial',
          category: 'Lanches',
          description: 'Pão brioche, hambúrguer, queijo prato, alface, tomate e maionese da casa',
          price: 22.9,
          available: true,
        },
        {
          id: 'prod-lan-2',
          name: 'X-Bacon Completo',
          category: 'Lanches',
          description: 'Hambúrguer, bacon crocante, queijo cheddar, alface, tomate e molho especial',
          price: 27.9,
          available: true,
        },
        {
          id: 'prod-lan-3',
          name: 'X-Tudo da Casa',
          category: 'Lanches',
          description: 'Hambúrguer, bacon, ovo, presunto, queijo, milho, batata palha e salada',
          price: 32.9,
          available: true,
        },
        {
          id: 'prod-lan-4',
          name: 'Porção de Batata Frita c/ Cheddar e Bacon',
          category: 'Porções',
          description: '400g de fritas crocantes',
          price: 28.0,
          available: true,
        },
        {
          id: 'prod-lan-5',
          name: 'Refrigerante Lata 350ml',
          category: 'Bebidas',
          description: 'Coca-Cola, Guaraná ou Fanta',
          price: 7.0,
          available: true,
        },
        {
          id: 'prod-lan-6',
          name: 'Suco Natural 500ml',
          category: 'Bebidas',
          description: 'Laranja, abacaxi c/ hortelã ou maracujá',
          price: 11.5,
          available: true,
        },
      ],
    },
  },

  hamburgueria: {
    id: 'hamburgueria',
    label: 'Hamburgueria',
    category: 'pedidos',
    summary:
      'Experiência completa de delivery artesanal pelo WhatsApp: cardápio de burgers/combos, acompanhamento e status em tempo real.',
    highlights: [
      'Bot de Pedidos 24h no WhatsApp com combos, burgers, fritas e milkshakes',
      'Painel de Pedidos em tempo real com envio de status automático ao cliente',
      'Horário noturno pré-configurado (Ter a Dom, 18:00 às 23:30)',
      'Suporte a retirada no balcão, taxa de entrega e Pix',
    ],
    defaultFeatures: {
      scheduling: false,
      whatsappSelfBooking: false,
      publicBookingLink: false,
      whatsappOrders: true,
    },
    sectors: [
      {
        id: 'sec-pedidos',
        name: 'Pedidos & Chapa',
        color: '#EA580C',
        description: 'Pedidos de burgers artesanais, ponto da carne, adicionais e combos.',
        hours: 'Ter a Dom, 18:00 – 23:30',
      },
      {
        id: 'sec-delivery',
        name: 'Delivery & Motoboys',
        color: '#0EA5E9',
        description: 'Despacho de entregas, endereços e suporte ao cliente durante o trajeto.',
        hours: 'Ter a Dom, 18:00 – 23:30',
      },
    ],
    tags: [
      { id: 'tag-hamb-1', name: 'Delivery', color: '#EA580C' },
      { id: 'tag-hamb-2', name: 'Retirada Balcão', color: '#0EA5E9' },
      { id: 'tag-hamb-3', name: 'Combo Burger', color: '#6D28D9' },
      { id: 'tag-hamb-4', name: 'Pix Pago', color: '#059669' },
      { id: 'tag-hamb-5', name: 'Burger Lover (VIP)', color: '#DC2626' },
    ],
    funnelColumns: [
      { id: 'col-novo', title: 'Novo Pedido', color: '#EA580C' },
      { id: 'col-preparo', title: 'Na Chapa', color: '#F59E0B' },
      { id: 'col-entrega', title: 'Com Entregador', color: '#0EA5E9' },
      { id: 'col-entregue', title: 'Entregue', color: '#059669' },
    ],
    quickReplies: [
      {
        id: 'qr-hamb-1',
        shortcut: '/cardapio',
        title: 'Abrir cardápio de burgers',
        content:
          '🍔 Bateu a fome? Digite *pedir* ou *cardápio* aqui no WhatsApp para ver nossos burgers artesanais e combos e fechar seu pedido em segundos!',
      },
      {
        id: 'qr-hamb-2',
        shortcut: '/chapa',
        title: 'Burger na chapa',
        content: '🔥 Pedido confirmado! Seu burger artesanal já foi para a chapa. Avisaremos assim que sair!',
      },
      {
        id: 'qr-hamb-3',
        shortcut: '/saiu',
        title: 'Saiu com o motoboy',
        content: '🛵 Seu pedido acabou de sair quentinho com nosso entregador! Prepare o guardanapo 🍔',
      },
    ],
    chatbotWelcomeTemplate:
      'Fala! 🍔 Bem-vindo à *{empresa}*! Digite *pedir* para abrir nosso cardápio de burgers artesanais e fazer seu pedido agora mesmo:',
    chatbotOptions: [
      {
        id: 'opt-1',
        number: 1,
        label: 'Abrir Cardápio e Fazer Pedido',
        replyText: '🍔 Digite *pedir* ou *cardápio* para escolher seus burgers, combos e bebidas automaticamente!',
        action: 'enviar_setor',
        targetSectorId: 'sec-pedidos',
      },
      {
        id: 'opt-2',
        number: 2,
        label: 'Status do Meu Pedido / Entrega',
        replyText: '🛵 Encaminhei para o nosso Delivery! Informe o número do pedido para checarmos agora.',
        action: 'enviar_setor',
        targetSectorId: 'sec-delivery',
      },
    ],
    businessHours: buildHours({
      mondayEnabled: false,
      weekdays: { open: '18:00', close: '23:30', hasBreak: false },
      saturday: { enabled: true, open: '18:00', close: '23:59' },
      sunday: { enabled: true, open: '18:00', close: '23:30' },
    }),
    orderConfig: {
      enabled: true,
      catalogTitle: 'Cardápio Artesanal',
      welcomePrompt: 'Escolha os itens pelo número (ex: *1, 4* ou *2x 2, 5*) e informe o ponto da carne se desejar!',
      acceptDelivery: true,
      acceptPickup: true,
      deliveryFee: 8,
      freeDeliveryAbove: 90,
      estimatedDeliveryMinutes: 40,
      minOrderValue: 25,
      paymentMethods: ['Pix', 'Cartão na entrega', 'Dinheiro'],
      catalog: [
        {
          id: 'prod-hamb-1',
          name: 'Smash Clássico Duplo',
          category: 'Burgers Artesanais',
          description: '2x smash 90g, cheddar inglês, cebola caramelizada e molho da casa no brioche',
          price: 31.9,
          available: true,
        },
        {
          id: 'prod-hamb-2',
          name: 'Artesanal Bacon Supreme 180g',
          category: 'Burgers Artesanais',
          description: 'Blend angus 180g, duplo cheddar, bacon defumado e maionese de alho assado',
          price: 36.9,
          available: true,
        },
        {
          id: 'prod-hamb-3',
          name: 'Combo Casal (2 Burgers + Fritas G + 2 Refris)',
          category: 'Combos',
          description: '2x Smash Duplo + Batata Rústica Grande + 2 latas 350ml',
          price: 84.9,
          available: true,
        },
        {
          id: 'prod-hamb-4',
          name: 'Batata Rústica c/ Páprica e Maionese Verde',
          category: 'Porções & Acompanhamentos',
          description: 'Porção individual crocante',
          price: 18.9,
          available: true,
        },
        {
          id: 'prod-hamb-5',
          name: 'Milkshake Ovomaltine 400ml',
          category: 'Bebidas & Sobremesas',
          description: 'Sorvete artesanal cremoso',
          price: 21.9,
          available: true,
        },
        {
          id: 'prod-hamb-6',
          name: 'Refrigerante Lata 350ml',
          category: 'Bebidas & Sobremesas',
          description: 'Coca-Cola, Coca Zero ou Guaraná',
          price: 7.5,
          available: true,
        },
      ],
    },
  },

  supermercado: {
    id: 'supermercado',
    label: 'Supermercado',
    category: 'pedidos',
    summary:
      'Pedidos de compras, hortifrúti, açougue, ofertas da semana e cestas básicas pelo WhatsApp com separação e entrega.',
    highlights: [
      'Catálogo e Pedidos pelo WhatsApp (ofertas, cestas, kits e itens básicos)',
      'Painel de Pedidos para controle de separação, retirada e entregas',
      'Setores: Pedidos & Separação, Delivery, Atacado/Empresas e SAC',
      'Horário de supermercado (Seg a Sáb 08:00–21:00, Dom 08:00–14:00)',
    ],
    defaultFeatures: {
      scheduling: false,
      whatsappSelfBooking: false,
      publicBookingLink: false,
      whatsappOrders: true,
    },
    sectors: [
      {
        id: 'sec-pedidos',
        name: 'Pedidos & Separação',
        color: '#16A34A',
        description: 'Recebimento de listas de compras, ofertas da semana e separação na loja.',
        hours: 'Seg a Sáb, 08:00 – 21:00 · Dom 08:00 – 14:00',
      },
      {
        id: 'sec-delivery',
        name: 'Entregas / Delivery',
        color: '#0EA5E9',
        description: 'Agendamento de rotas de entrega e acompanhamento de pedidos.',
        hours: 'Seg a Sáb, 08:00 – 20:00',
      },
      {
        id: 'sec-atacado',
        name: 'Atacado & Empresas (CNPJ)',
        color: '#6D28D9',
        description: 'Cestas básicas empresariais, compras em volume e faturamento.',
        hours: 'Seg a Sex, 08:00 – 18:00',
      },
    ],
    tags: [
      { id: 'tag-sup-1', name: 'Delivery', color: '#0EA5E9' },
      { id: 'tag-sup-2', name: 'Retirada Loja', color: '#16A34A' },
      { id: 'tag-sup-3', name: 'Ofertas da Semana', color: '#F59E0B' },
      { id: 'tag-sup-4', name: 'Cesta Básica', color: '#6D28D9' },
      { id: 'tag-sup-5', name: 'Atacado / CNPJ', color: '#DC2626' },
    ],
    funnelColumns: [
      { id: 'col-novo', title: 'Lista / Pedido Novo', color: '#16A34A' },
      { id: 'col-separacao', title: 'Em Separação', color: '#F59E0B' },
      { id: 'col-entrega', title: 'Saiu p/ Entrega', color: '#0EA5E9' },
      { id: 'col-concluido', title: 'Entregue / Pago', color: '#059669' },
    ],
    quickReplies: [
      {
        id: 'qr-sup-1',
        shortcut: '/ofertas',
        title: 'Abrir catálogo de ofertas e pedidos',
        content:
          '🛒 Para ver nossas ofertas e fazer seu pedido agora mesmo pelo WhatsApp, digite *pedir* ou *ofertas*!',
      },
      {
        id: 'qr-sup-2',
        shortcut: '/separacao',
        title: 'Compras em separação',
        content: '🛒 Sua compra já está sendo separada com todo carinho pela nossa equipe! Assim que finalizar avisamos você.',
      },
      {
        id: 'qr-sup-3',
        shortcut: '/saiu',
        title: 'Entrega a caminho',
        content: '🚚 Suas compras acabaram de sair para entrega! Qualquer dúvida é só responder por aqui.',
      },
    ],
    chatbotWelcomeTemplate:
      'Olá! 🛒 Bem-vindo ao *{empresa}*! Digite *pedir* ou *ofertas* para ver nossos destaques e montar seu pedido agora mesmo, ou escolha uma opção:',
    chatbotOptions: [
      {
        id: 'opt-1',
        number: 1,
        label: 'Ver Ofertas e Fazer Pedido (Delivery / Retirada)',
        replyText: '🛒 Digite *pedir* ou *ofertas* para ver os itens disponíveis e montar seu pedido automaticamente!',
        action: 'enviar_setor',
        targetSectorId: 'sec-pedidos',
      },
      {
        id: 'opt-2',
        number: 2,
        label: 'Acompanhar Minha Entrega',
        replyText: '🚚 Encaminhei sua conversa para nossa equipe de Entregas!',
        action: 'enviar_setor',
        targetSectorId: 'sec-delivery',
      },
      {
        id: 'opt-3',
        number: 3,
        label: 'Cestas Básicas / Compras para Empresas',
        replyText: 'Nosso setor de Atacado & Empresas já recebeu sua mensagem e retornará com a melhor cotação.',
        action: 'enviar_setor',
        targetSectorId: 'sec-atacado',
      },
    ],
    businessHours: buildHours({
      weekdays: { open: '08:00', close: '21:00', hasBreak: false },
      saturday: { enabled: true, open: '08:00', close: '21:00' },
      sunday: { enabled: true, open: '08:00', close: '14:00' },
    }),
    orderConfig: {
      enabled: true,
      catalogTitle: 'Ofertas & Pedidos Supermercado',
      welcomePrompt: 'Escolha os itens pelo número (ex: *1, 3* ou *2x 2*) para montar seu carrinho:',
      acceptDelivery: true,
      acceptPickup: true,
      deliveryFee: 10,
      freeDeliveryAbove: 150,
      estimatedDeliveryMinutes: 60,
      minOrderValue: 40,
      paymentMethods: ['Pix', 'Cartão na entrega', 'Vale-Alimentação', 'Dinheiro'],
      catalog: [
        {
          id: 'prod-sup-1',
          name: 'Arroz Branco Tipo 1 (5kg)',
          category: 'Mercearia & Básicos',
          description: 'Pacote 5kg',
          price: 29.9,
          unit: 'pct',
          available: true,
        },
        {
          id: 'prod-sup-2',
          name: 'Feijão Carioca Tipo 1 (1kg)',
          category: 'Mercearia & Básicos',
          description: 'Pacote 1kg',
          price: 8.49,
          unit: 'pct',
          available: true,
        },
        {
          id: 'prod-sup-3',
          name: 'Kit Hortifrúti da Semana',
          category: 'Hortifrúti',
          description: 'Tomate, cebola, batata, cenoura, alface e frutas da estação',
          price: 44.9,
          unit: 'kit',
          available: true,
        },
        {
          id: 'prod-sup-4',
          name: 'Kit Churrasco Família (2kg)',
          category: 'Açougue & Frios',
          description: 'Contrafilé, linguiça toscana e pão de alho',
          price: 98.9,
          unit: 'kit',
          available: true,
        },
        {
          id: 'prod-sup-5',
          name: 'Cesta Básica Completa (18 itens)',
          category: 'Cestas & Kits',
          description: 'Itens essenciais de mercearia + higiene',
          price: 139.9,
          unit: 'cesta',
          available: true,
        },
        {
          id: 'prod-sup-6',
          name: 'Fardo Refrigerante 2L (6 un)',
          category: 'Bebidas',
          description: 'Sabores sortidos ou Coca-Cola',
          price: 54.0,
          unit: 'fardo',
          available: true,
        },
      ],
    },
  },
};

export function getNicheBlueprint(niche?: CompanyNiche | null): NicheBlueprint | null {
  if (!niche) return null;
  return NICHE_BLUEPRINTS[String(niche).trim().toLowerCase()] || null;
}

export function buildDefaultOrderConfigForNiche(
  niche?: CompanyNiche | null,
  enabled = true
): WhatsAppOrderConfig {
  const bp = getNicheBlueprint(niche);
  if (bp?.orderConfig) {
    return {
      ...bp.orderConfig,
      enabled,
      catalog: bp.orderConfig.catalog.map((item) => ({ ...item })),
      paymentMethods: [...bp.orderConfig.paymentMethods],
    };
  }
  return {
    enabled,
    catalogTitle: 'Cardápio / Catálogo WhatsApp',
    welcomePrompt: 'Escolha os itens pelo número (ex: *1* ou *2x 1, 3*):',
    acceptDelivery: true,
    acceptPickup: true,
    deliveryFee: 8,
    freeDeliveryAbove: 100,
    estimatedDeliveryMinutes: 40,
    minOrderValue: 20,
    paymentMethods: ['Pix', 'Cartão na entrega', 'Dinheiro'],
    catalog: [
      {
        id: 'prod-default-1',
        name: 'Item Principal',
        category: 'Destaques',
        description: 'Edite este item na aba Cardápio / Catálogo',
        price: 25.0,
        available: true,
      },
    ],
  };
}

export function applyNicheBlueprintToWorkspace(
  workspace: CompanyWorkspace,
  niche: CompanyNiche,
  options?: {
    preserveExistingContactsAndConversations?: boolean;
    companyNameOverride?: string;
  }
): CompanyWorkspace {
  const bp = getNicheBlueprint(niche);
  if (!bp) return workspace;

  const companyName = (options?.companyNameOverride || workspace.name || 'Nossa Empresa').trim();
  const nextFeatures: Partial<CompanyFeatureFlags> = {
    ...(workspace.enabledFeatures || {}),
    scheduling: bp.defaultFeatures.scheduling,
    whatsappSelfBooking: bp.defaultFeatures.whatsappSelfBooking,
    publicBookingLink: bp.defaultFeatures.publicBookingLink,
    whatsappOrders: bp.defaultFeatures.whatsappOrders,
  };

  const disabledSet = new Set(workspace.disabledSections || []);
  if (bp.defaultFeatures.scheduling) {
    disabledSet.delete('agendamentos');
  } else {
    disabledSet.add('agendamentos');
  }
  if (bp.defaultFeatures.whatsappOrders) {
    disabledSet.delete('pedidos');
  } else {
    disabledSet.add('pedidos');
  }

  const preserveData = Boolean(options?.preserveExistingContactsAndConversations);
  const nextSectors = preserveData && workspace.sectors.length > 0 ? workspace.sectors : bp.sectors.map((s) => ({ ...s }));
  const firstSectorId = nextSectors[0]?.id || bp.sectors[0]?.id || 'sec-comercial';

  const mappedOptions = bp.chatbotOptions.map((opt) => ({
    ...opt,
    targetSectorId: nextSectors.some((s) => s.id === opt.targetSectorId)
      ? opt.targetSectorId
      : firstSectorId,
  }));

  const existingTags = workspace.tags || [];
  const mergedTags = preserveData
    ? [
        ...existingTags,
        ...bp.tags.filter(
          (bt) => !existingTags.some((et) => et.name.toLowerCase() === bt.name.toLowerCase())
        ),
      ]
    : bp.tags.map((t) => ({ ...t }));

  const existingQuickReplies = workspace.quickReplies || [];
  const mergedQuickReplies = preserveData
    ? [
        ...existingQuickReplies,
        ...bp.quickReplies.filter(
          (bqr) =>
            !existingQuickReplies.some(
              (eqr) => eqr.shortcut.toLowerCase() === bqr.shortcut.toLowerCase()
            )
        ),
      ]
    : bp.quickReplies.map((q) => ({ ...q }));

  return {
    ...workspace,
    niche: bp.id,
    hasScheduling: bp.defaultFeatures.scheduling,
    enabledFeatures: nextFeatures,
    disabledSections: Array.from(disabledSet),
    sectors: nextSectors,
    tags: mergedTags,
    funnelColumns: preserveData && workspace.funnelColumns.length > 0 ? workspace.funnelColumns : bp.funnelColumns.map((c) => ({ ...c })),
    quickReplies: mergedQuickReplies,
    businessHours: bp.businessHours,
    schedulingConfig: bp.schedulingConfig
      ? {
          ...bp.schedulingConfig,
          enabled: bp.defaultFeatures.scheduling,
          services: [...(bp.schedulingConfig.services || [])],
          professionals: [...(bp.schedulingConfig.professionals || [])],
        }
      : {
          ...(workspace.schedulingConfig || DEFAULT_SCHEDULING_CONFIG),
          enabled: bp.defaultFeatures.scheduling,
        },
    orderConfig: bp.orderConfig
      ? {
          ...bp.orderConfig,
          enabled: bp.defaultFeatures.whatsappOrders,
          catalog: bp.orderConfig.catalog.map((item) => ({ ...item })),
          paymentMethods: [...bp.orderConfig.paymentMethods],
        }
      : workspace.orderConfig,
    orders: Array.isArray(workspace.orders) ? workspace.orders : [],
    chatbot: {
      ...workspace.chatbot,
      welcomeMessage: bp.chatbotWelcomeTemplate.replace(/\{empresa\}/g, companyName),
      options: mappedOptions,
    },
  };
}

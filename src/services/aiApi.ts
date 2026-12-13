import type { AiAgentTone, ChatMessage, ConversationAiSummary } from '../types/crm';

export interface TranscribeAudioPayload {
  companyId: string;
  msgId: string;
  remoteJid?: string;
  phone?: string;
  timestamp?: number;
  audioDataUrl?: string;
}

export interface TranscribeAudioResponse {
  ok: boolean;
  transcription?: string;
  transcribedAt?: string;
  error?: string;
}

export interface SummarizeConversationPayload {
  companyId: string;
  contactName: string;
  sectorName: string;
  companyName: string;
  nicheLabel?: string;
  messages: Array<
    Pick<
      ChatMessage,
      'sender' | 'senderName' | 'type' | 'text' | 'timestamp' | 'audioTranscription'
    >
  >;
}

export interface SummarizeConversationResponse {
  ok: boolean;
  summary?: ConversationAiSummary;
  error?: string;
}

export interface AiTriageSectorInput {
  id: string;
  name: string;
  description?: string;
  aiRule?: string;
}

export interface AiTriageReplyPayload {
  companyId: string;
  companyName: string;
  nicheLabel?: string;
  contactName: string;
  agentName: string;
  tone: AiAgentTone;
  instructions: string;
  transferMessageTemplate?: string;
  collectNameBeforeTransfer?: boolean;
  aiTurnsUsed: number;
  maxTurnsBeforeTransfer: number;
  fallbackSectorId?: string;
  sectors: AiTriageSectorInput[];
  messages: Array<
    Pick<
      ChatMessage,
      'sender' | 'senderName' | 'type' | 'text' | 'timestamp' | 'audioTranscription'
    >
  >;
}

export interface AiTriageReplyResponse {
  ok: boolean;
  reply?: string;
  action?: 'continue' | 'transfer';
  targetSectorId?: string;
  targetSectorName?: string;
  reason?: string;
  error?: string;
}

export async function transcribeAudioMessage(
  payload: TranscribeAudioPayload
): Promise<TranscribeAudioResponse> {
  try {
    const res = await fetch('/api/ai/transcribe-audio', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Company-Id': payload.companyId || 'laema',
        'X-Requested-With': 'LaemaCRM',
      },
      body: JSON.stringify({
        msgId: payload.msgId,
        remoteJid: payload.remoteJid,
        phone: payload.phone,
        timestamp: payload.timestamp,
        audioDataUrl: payload.audioDataUrl,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as TranscribeAudioResponse;
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        error:
          data.error ||
          'Não foi possível transcrever este áudio no momento.',
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      error: 'Erro de conexão com o servidor ao transcrever o áudio.',
    };
  }
}

export async function summarizeConversationWithAi(
  payload: SummarizeConversationPayload
): Promise<SummarizeConversationResponse> {
  try {
    const res = await fetch('/api/ai/summarize-conversation', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Company-Id': payload.companyId || 'laema',
        'X-Requested-With': 'LaemaCRM',
      },
      body: JSON.stringify({
        contactName: payload.contactName,
        sectorName: payload.sectorName,
        companyName: payload.companyName,
        nicheLabel: payload.nicheLabel,
        messages: payload.messages,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as SummarizeConversationResponse;
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        error:
          data.error ||
          'Não foi possível gerar o resumo com IA no momento.',
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      error: 'Erro de conexão com o servidor ao gerar o resumo com IA.',
    };
  }
}

export async function requestAiTriageReply(
  payload: AiTriageReplyPayload
): Promise<AiTriageReplyResponse> {
  try {
    const res = await fetch('/api/ai/triage-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Company-Id': payload.companyId || 'laema',
        'X-Requested-With': 'LaemaCRM',
      },
      body: JSON.stringify({
        companyName: payload.companyName,
        nicheLabel: payload.nicheLabel,
        contactName: payload.contactName,
        agentName: payload.agentName,
        tone: payload.tone,
        instructions: payload.instructions,
        transferMessageTemplate: payload.transferMessageTemplate,
        collectNameBeforeTransfer: payload.collectNameBeforeTransfer,
        aiTurnsUsed: payload.aiTurnsUsed,
        maxTurnsBeforeTransfer: payload.maxTurnsBeforeTransfer,
        fallbackSectorId: payload.fallbackSectorId,
        sectors: payload.sectors,
        messages: payload.messages,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as AiTriageReplyResponse;
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        error:
          data.error ||
          'Não foi possível obter resposta do Agente de IA no momento.',
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      error: 'Erro de conexão com o servidor ao consultar o Agente de IA.',
    };
  }
}

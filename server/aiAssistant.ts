import type { Express, NextFunction, Request, Response } from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const MAX_AUDIO_BYTES = 12 * 1024 * 1024; // 12 MB
const MAX_SUMMARY_MESSAGES = 120;
const MAX_MESSAGE_CHARS = 1500;

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/ogg',
  'audio/opus',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
  'audio/aac',
  'audio/flac',
  'audio/amr',
  'audio/3gpp',
]);

// Lightweight sliding-window rate limiter per client IP + route
const AI_RATE_WINDOW_MS = 60 * 1000;
const AI_RATE_MAX_REQ = 30;
const aiRateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkAiRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = aiRateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    if (aiRateBuckets.size > 2000) {
      for (const [k, v] of aiRateBuckets.entries()) {
        if (now > v.resetAt) aiRateBuckets.delete(k);
      }
    }
    aiRateBuckets.set(key, { count: 1, resetAt: now + AI_RATE_WINDOW_MS });
    return true;
  }
  if (entry.count >= AI_RATE_MAX_REQ) return false;
  entry.count += 1;
  return true;
}

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey = '';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

function normalizeAudioMime(rawMime: string): string {
  const base = rawMime.split(';')[0].trim().toLowerCase();
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'audio/x-wav') return 'audio/wav';
  if (base === 'audio/opus') return 'audio/ogg';
  if (ALLOWED_AUDIO_MIME_TYPES.has(base)) return base;
  return 'audio/ogg';
}

function parseAudioDataUrl(dataUrl: string): { mimeType: string; base64: string } | null {
  const trimmed = dataUrl.trim();
  if (!trimmed.startsWith('data:')) return null;
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx <= 5) return null;
  const header = trimmed.slice(0, commaIdx);
  const base64 = trimmed.slice(commaIdx + 1).replace(/\s+/g, '');
  if (!base64 || !/^[A-Za-z0-9+/=]+$/.test(base64)) return null;

  const mimeMatch = header.match(/^data:([^;]+)/i);
  const rawMime = mimeMatch ? mimeMatch[1].trim().toLowerCase() : '';
  if (!rawMime.startsWith('audio/') && rawMime !== 'application/ogg' && rawMime !== 'video/webm') {
    return null;
  }
  const normalizedMime =
    rawMime === 'application/ogg'
      ? 'audio/ogg'
      : rawMime === 'video/webm'
      ? 'audio/webm'
      : normalizeAudioMime(rawMime);

  const estimatedBytes = Math.floor((base64.length * 3) / 4);
  if (estimatedBytes <= 0 || estimatedBytes > MAX_AUDIO_BYTES) {
    return null;
  }
  return { mimeType: normalizedMime, base64 };
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
      ? err
      : 'Erro ao processar solicitação de IA.';
  const lower = rawMsg.toLowerCase();
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 503,
      message:
        'Chave da API de IA inválida ou sem permissão. Verifique a configuração em Settings > Secrets.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message:
        'Limite temporário de requisições da IA atingido. Aguarde alguns instantes e tente novamente.',
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 502,
      message: 'Serviço de IA temporariamente indisponível para o modelo solicitado.',
    };
  }
  return {
    status: 500,
    message: 'Não foi possível concluir o processamento com IA no momento. Tente novamente.',
  };
}

async function withTransientRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    const isTransient =
      msg.includes('503') ||
      msg.includes('500') ||
      msg.includes('unavailable') ||
      msg.includes('econnreset') ||
      msg.includes('fetch failed') ||
      msg.includes('timeout');
    if (!isTransient) throw err;
    await new Promise((r) => setTimeout(r, 850));
    return await fn();
  }
}

export interface AiAudioResolverParams {
  companyId: string;
  msgId: string;
  remoteJid?: string;
  phone?: string;
  timestamp?: number;
}

export function registerAiRoutes(
  app: Express,
  requireSameOriginClient: (req: Request, res: Response, next: NextFunction) => void,
  extractCompanyIdFromReq: (req: Request) => string,
  resolveStoredAudioMedia: (
    params: AiAudioResolverParams
  ) => Promise<{ mediaUrl: string; type?: string; fileName?: string } | null>
): void {
  // 1. Audio Transcription via Gemini ('gemini-3.5-transcribe')
  app.post(
    '/api/ai/transcribe-audio',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const companyId = extractCompanyIdFromReq(req);
      const clientKey = `${req.ip || 'local'}:${companyId}:transcribe`;
      if (!checkAiRateLimit(clientKey)) {
        res.status(429).json({
          ok: false,
          error: 'Muitas transcrições em sequência. Aguarde alguns segundos e tente novamente.',
        });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          ok: false,
          error:
            'A chave GEMINI_API_KEY não está configurada no servidor. Configure-a nas variáveis de ambiente / Secrets.',
        });
        return;
      }

      try {
        const body = req.body as
          | {
              msgId?: unknown;
              remoteJid?: unknown;
              phone?: unknown;
              timestamp?: unknown;
              audioDataUrl?: unknown;
            }
          | undefined;

        const msgId = typeof body?.msgId === 'string' ? body.msgId.trim().slice(0, 180) : '';
        const remoteJid =
          typeof body?.remoteJid === 'string' ? body.remoteJid.trim().slice(0, 140) : undefined;
        const phone =
          typeof body?.phone === 'string' ? body.phone.trim().slice(0, 40) : undefined;
        const timestamp =
          typeof body?.timestamp === 'number' && Number.isFinite(body.timestamp)
            ? body.timestamp
            : undefined;
        const clientAudioDataUrl =
          typeof body?.audioDataUrl === 'string' ? body.audioDataUrl : '';

        let parsedAudio: { mimeType: string; base64: string } | null = null;

        // Prefer server-side stored/recovered WhatsApp audio by msgId when available
        if (msgId) {
          const stored = await resolveStoredAudioMedia({
            companyId,
            msgId,
            remoteJid,
            phone,
            timestamp,
          });
          if (stored?.mediaUrl) {
            parsedAudio = parseAudioDataUrl(stored.mediaUrl);
          }
        }

        // Fallback to validated base64 audio data URL provided by client (e.g. locally uploaded/recorded audio)
        if (!parsedAudio && clientAudioDataUrl) {
          parsedAudio = parseAudioDataUrl(clientAudioDataUrl);
        }

        if (!parsedAudio) {
          res.status(404).json({
            ok: false,
            error:
              'Áudio não encontrado ou em formato não suportado. Tente recarregar o áudio primeiro.',
          });
          return;
        }

        const audioPart = {
          inlineData: {
            mimeType: parsedAudio.mimeType,
            data: parsedAudio.base64,
          },
        };

        const response = await withTransientRetry(() =>
          ai.models.generateContent({
            model: 'gemini-3.5-transcribe',
            contents: {
              parts: [
                audioPart,
                {
                  text: 'Transcreva fielmente este áudio de atendimento em português do Brasil (ou no idioma falado). Retorne apenas o texto transcrito, bem pontuado e legível, sem comentários extras nem marcações.',
                },
              ],
            },
          })
        );

        const transcription = (response.text || '').trim();
        if (!transcription) {
          res.status(422).json({
            ok: false,
            error: 'Não foi possível identificar fala audível neste áudio.',
          });
          return;
        }

        res.json({
          ok: true,
          transcription,
          transcribedAt: new Date().toLocaleTimeString('pt-BR', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        });
      } catch (err) {
        console.error('[AI] transcribe-audio error:', err);
        const mapped = formatGeminiError(err);
        res.status(mapped.status).json({ ok: false, error: mapped.message });
      }
    }
  );

  // 2. Conversation Summary via Gemini ('gemini-4-hydrogen')
  app.post(
    '/api/ai/summarize-conversation',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const companyId = extractCompanyIdFromReq(req);
      const clientKey = `${req.ip || 'local'}:${companyId}:summarize`;
      if (!checkAiRateLimit(clientKey)) {
        res.status(429).json({
          ok: false,
          error: 'Muitos resumos solicitados em sequência. Aguarde alguns segundos.',
        });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          ok: false,
          error:
            'A chave GEMINI_API_KEY não está configurada no servidor. Configure-a nas variáveis de ambiente / Secrets.',
        });
        return;
      }

      try {
        const body = req.body as
          | {
              contactName?: unknown;
              sectorName?: unknown;
              companyName?: unknown;
              nicheLabel?: unknown;
              messages?: unknown;
            }
          | undefined;

        const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
        if (rawMessages.length === 0) {
          res.status(400).json({
            ok: false,
            error: 'Não há mensagens suficientes nesta conversa para gerar o resumo.',
          });
          return;
        }

        const contactName =
          typeof body?.contactName === 'string' && body.contactName.trim()
            ? body.contactName.trim().slice(0, 120)
            : 'Cliente';
        const sectorName =
          typeof body?.sectorName === 'string' && body.sectorName.trim()
            ? body.sectorName.trim().slice(0, 80)
            : 'Atendimento';
        const companyName =
          typeof body?.companyName === 'string' && body.companyName.trim()
            ? body.companyName.trim().slice(0, 120)
            : 'Empresa';
        const nicheLabel =
          typeof body?.nicheLabel === 'string' && body.nicheLabel.trim()
            ? body.nicheLabel.trim().slice(0, 80)
            : '';

        const sliced = rawMessages.slice(-MAX_SUMMARY_MESSAGES);
        const transcriptLines: string[] = [];

        for (const item of sliced) {
          if (!item || typeof item !== 'object') continue;
          const m = item as Record<string, unknown>;
          const sender = m.sender === 'agent' ? 'Atendente' : m.sender === 'system' ? 'Sistema' : contactName;
          const senderName =
            typeof m.senderName === 'string' && m.senderName.trim() && m.sender === 'agent'
              ? `Atendente (${m.senderName.trim().slice(0, 50)})`
              : sender;
          const timestamp =
            typeof m.timestamp === 'string' ? m.timestamp.trim().slice(0, 30) : '';
          const type = typeof m.type === 'string' ? m.type : 'text';
          const text = typeof m.text === 'string' ? m.text.trim().slice(0, MAX_MESSAGE_CHARS) : '';
          const audioTranscription =
            typeof m.audioTranscription === 'string'
              ? m.audioTranscription.trim().slice(0, MAX_MESSAGE_CHARS)
              : '';

          let content = text;
          if (type === 'audio' && audioTranscription) {
            content = `[Áudio transcrito]: ${audioTranscription}`;
          } else if (type === 'audio' && !content) {
            content = '[Mensagem de áudio ainda não transcrita]';
          } else if (!content) {
            content = `[Mídia: ${type}]`;
          }

          transcriptLines.push(`${timestamp ? `[${timestamp}] ` : ''}${senderName}: ${content}`);
        }

        if (transcriptLines.length === 0) {
          res.status(400).json({
            ok: false,
            error: 'Não há conteúdo válido nesta conversa para resumir.',
          });
          return;
        }

        const prompt = [
          `Empresa: ${companyName}${nicheLabel ? ` (${nicheLabel})` : ''}`,
          `Setor atual: ${sectorName}`,
          `Cliente: ${contactName}`,
          '',
          'Histórico da conversa (ordem cronológica):',
          transcriptLines.join('\n'),
        ].join('\n');

        const response = await withTransientRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: prompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              systemInstruction:
                'Você é um assistente especialista em atendimento ao cliente e CRM corporativo no Brasil. Analise a conversa de WhatsApp fornecida e gere um resumo objetivo, fiel aos fatos e em português do Brasil. Nunca invente valores, datas ou promessas que não estejam explícitos no histórico. Se houver áudios transcritos, considere o conteúdo deles normalmente.',
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  summary: {
                    type: Type.STRING,
                    description:
                      'Resumo executivo claro e objetivo da conversa em 2 a 4 frases, destacando o contexto, pedido do cliente e situação atual.',
                  },
                  sentiment: {
                    type: Type.STRING,
                    enum: ['positivo', 'neutro', 'negativo', 'urgente'],
                    description:
                      'Sentimento predominante do cliente: positivo, neutro, negativo ou urgente.',
                  },
                  intent: {
                    type: Type.STRING,
                    description:
                      'Intenção principal do cliente em 2 a 6 palavras (ex.: Solicitação de orçamento, Segunda via de boleto, Suporte técnico).',
                  },
                  keyPoints: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description:
                      'De 2 a 5 pontos principais citados na conversa (produtos, valores, prazos, endereços, decisões ou dúvidas).',
                  },
                  pendingActions: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description:
                      'De 1 a 4 próximos passos práticos recomendados para o atendente.',
                  },
                  suggestedReply: {
                    type: Type.STRING,
                    description:
                      'Sugestão curta, cordial e pronta para enviar no WhatsApp dando continuidade ao atendimento.',
                  },
                },
                required: [
                  'summary',
                  'sentiment',
                  'intent',
                  'keyPoints',
                  'pendingActions',
                  'suggestedReply',
                ],
              },
            },
          })
        );

        const rawJson = (response.text || '').trim();
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(rawJson) as Record<string, unknown>;
        } catch {
          res.status(502).json({
            ok: false,
            error: 'A IA retornou um formato inesperado ao gerar o resumo. Tente novamente.',
          });
          return;
        }

        const sentimentRaw = String(parsed.sentiment || 'neutro').toLowerCase();
        const sentiment: 'positivo' | 'neutro' | 'negativo' | 'urgente' =
          sentimentRaw === 'positivo' ||
          sentimentRaw === 'negativo' ||
          sentimentRaw === 'urgente'
            ? sentimentRaw
            : 'neutro';

        const keyPoints = Array.isArray(parsed.keyPoints)
          ? parsed.keyPoints
              .map((p) => String(p || '').trim())
              .filter(Boolean)
              .slice(0, 6)
          : [];
        const pendingActions = Array.isArray(parsed.pendingActions)
          ? parsed.pendingActions
              .map((p) => String(p || '').trim())
              .filter(Boolean)
              .slice(0, 5)
          : [];

        const nowLabel = new Date().toLocaleString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        });

        res.json({
          ok: true,
          summary: {
            summary: String(parsed.summary || '').trim(),
            sentiment,
            intent: String(parsed.intent || 'Atendimento geral').trim(),
            keyPoints,
            pendingActions,
            suggestedReply: String(parsed.suggestedReply || '').trim(),
            generatedAt: nowLabel,
            messageCount: transcriptLines.length,
          },
        });
      } catch (err) {
        console.error('[AI] summarize-conversation error:', err);
        const mapped = formatGeminiError(err);
        res.status(mapped.status).json({ ok: false, error: mapped.message });
      }
    }
  );

  // 3. First-Contact AI Triage & Automatic Sector Routing ('gemini-4-hydrogen')
  app.post(
    '/api/ai/triage-reply',
    requireSameOriginClient,
    async (req: Request, res: Response) => {
      const companyId = extractCompanyIdFromReq(req);
      const clientKey = `${req.ip || 'local'}:${companyId}:triage`;
      if (!checkAiRateLimit(clientKey)) {
        res.status(429).json({
          ok: false,
          error: 'Limite temporário do Agente de IA atingido. Aguarde alguns segundos.',
        });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          ok: false,
          error:
            'A chave GEMINI_API_KEY não está configurada no servidor. Configure-a em Settings > Secrets ou nas variáveis do Railway.',
        });
        return;
      }

      try {
        const body = req.body as
          | {
              companyName?: unknown;
              nicheLabel?: unknown;
              contactName?: unknown;
              agentName?: unknown;
              tone?: unknown;
              instructions?: unknown;
              transferMessageTemplate?: unknown;
              collectNameBeforeTransfer?: unknown;
              aiTurnsUsed?: unknown;
              maxTurnsBeforeTransfer?: unknown;
              fallbackSectorId?: unknown;
              sectors?: unknown;
              messages?: unknown;
            }
          | undefined;

        const companyName =
          typeof body?.companyName === 'string' && body.companyName.trim()
            ? body.companyName.trim().slice(0, 120)
            : 'Empresa';
        const nicheLabel =
          typeof body?.nicheLabel === 'string' && body.nicheLabel.trim()
            ? body.nicheLabel.trim().slice(0, 80)
            : '';
        const contactName =
          typeof body?.contactName === 'string' && body.contactName.trim()
            ? body.contactName.trim().slice(0, 120)
            : 'Cliente';
        const agentName =
          typeof body?.agentName === 'string' && body.agentName.trim()
            ? body.agentName.trim().slice(0, 60)
            : 'Assistente Virtual IA';
        const rawTone = typeof body?.tone === 'string' ? body.tone.trim().toLowerCase() : 'cordial';
        const tone: 'cordial' | 'profissional' | 'objetivo' =
          rawTone === 'profissional' || rawTone === 'objetivo' ? rawTone : 'cordial';
        const instructions =
          typeof body?.instructions === 'string'
            ? body.instructions.trim().slice(0, 3000)
            : '';
        const transferMessageTemplate =
          typeof body?.transferMessageTemplate === 'string'
            ? body.transferMessageTemplate.trim().slice(0, 600)
            : '';
        const collectNameBeforeTransfer = Boolean(body?.collectNameBeforeTransfer);
        const aiTurnsUsed =
          typeof body?.aiTurnsUsed === 'number' && Number.isFinite(body.aiTurnsUsed)
            ? Math.max(0, Math.min(50, Math.floor(body.aiTurnsUsed)))
            : 0;
        const maxTurnsBeforeTransfer =
          typeof body?.maxTurnsBeforeTransfer === 'number' &&
          Number.isFinite(body.maxTurnsBeforeTransfer)
            ? Math.max(1, Math.min(12, Math.floor(body.maxTurnsBeforeTransfer)))
            : 4;
        const fallbackSectorId =
          typeof body?.fallbackSectorId === 'string'
            ? body.fallbackSectorId.trim().slice(0, 80)
            : '';

        const rawSectors = Array.isArray(body?.sectors) ? body.sectors : [];
        const sectors: Array<{ id: string; name: string; description: string; aiRule: string }> = [];
        for (const item of rawSectors.slice(0, 25)) {
          if (!item || typeof item !== 'object') continue;
          const s = item as Record<string, unknown>;
          const id = typeof s.id === 'string' ? s.id.trim().slice(0, 80) : '';
          const name = typeof s.name === 'string' ? s.name.trim().slice(0, 80) : '';
          if (!id || !name) continue;
          const description =
            typeof s.description === 'string' ? s.description.trim().slice(0, 240) : '';
          const aiRule = typeof s.aiRule === 'string' ? s.aiRule.trim().slice(0, 400) : '';
          sectors.push({ id, name, description, aiRule });
        }

        const sectorById = new Map(sectors.map((s) => [s.id, s]));

        const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
        const sliced = rawMessages.slice(-20);
        const transcriptLines: string[] = [];
        for (const item of sliced) {
          if (!item || typeof item !== 'object') continue;
          const m = item as Record<string, unknown>;
          const sender =
            m.sender === 'agent'
              ? `Assistente (${typeof m.senderName === 'string' && m.senderName.trim() ? m.senderName.trim().slice(0, 40) : agentName})`
              : m.sender === 'system'
              ? 'Sistema'
              : `Cliente (${contactName})`;
          const type = typeof m.type === 'string' ? m.type : 'text';
          const text =
            typeof m.text === 'string' ? m.text.trim().slice(0, 1200) : '';
          const audioTranscription =
            typeof m.audioTranscription === 'string'
              ? m.audioTranscription.trim().slice(0, 1200)
              : '';
          let content = text;
          if (type === 'audio' && audioTranscription) {
            content = `[Áudio transcrito]: ${audioTranscription}`;
          } else if (type === 'audio' && !content) {
            content = '[Cliente enviou um áudio]';
          } else if (!content) {
            content = `[Mídia: ${type}]`;
          }
          transcriptLines.push(`${sender}: ${content}`);
        }

        if (transcriptLines.length === 0) {
          res.status(400).json({
            ok: false,
            error: 'Envie ao menos uma mensagem do cliente para executar a triagem.',
          });
          return;
        }

        const toneGuide =
          tone === 'objetivo'
            ? 'Seja direto, educado e objetivo, sem rodeios.'
            : tone === 'profissional'
            ? 'Mantenha postura corporativa, clara, educada e formal na medida certa.'
            : 'Seja acolhedor, simpático, natural e humano (como um bom recepcionista no WhatsApp).';

        const isFinalTurn = aiTurnsUsed + 1 >= maxTurnsBeforeTransfer;
        const sectorsBlock =
          sectors.length > 0
            ? sectors
                .map(
                  (s) =>
                    `- ID: "${s.id}" | Nome: "${s.name}"${s.description ? ` | Descrição: ${s.description}` : ''}${s.aiRule ? ` | Quando encaminhar: ${s.aiRule}` : ''}`
                )
                .join('\n')
            : '(Nenhum setor cadastrado ainda)';

        const fallbackSector =
          (fallbackSectorId && sectorById.get(fallbackSectorId)) || sectors[0] || null;

        const systemInstruction = [
          `Você é ${agentName}, agente de IA de primeiro atendimento e triagem no WhatsApp da empresa "${companyName}"${nicheLabel ? ` (segmento: ${nicheLabel})` : ''}.`,
          toneGuide,
          'Seu papel é fazer o PRIMEIRO ATENDIMENTO antes de um atendente humano assumir: cumprimentar brevemente (se for o início), entender a necessidade do cliente e transferir para o setor mais adequado assim que o assunto estiver claro.',
          'REGRAS IMPORTANTES:',
          '1. Escreva sempre em português do Brasil, em formato natural de WhatsApp (1 a 3 frases curtas, sem textão).',
          '2. Nunca invente preços, prazos, estoque, status de pedido, boletos ou promessas que não estejam explicitamente nas instruções da empresa.',
          '3. Se o cliente já deixou claro o que precisa (ex: pediu boleto/nota fiscal, quer fazer um pedido, quer suporte, entrega, etc.) e isso corresponde a um dos setores disponíveis, defina action="transfer" e escolha o targetSectorId exato do setor.',
          '4. Se o cliente pedir explicitamente para falar com um atendente humano, defina action="transfer" usando o setor mais coerente com o contexto ou o setor padrão.',
          '5. Se o cliente apenas cumprimentou ("oi", "bom dia", "olá") ou a mensagem estiver vaga entre setores, defina action="continue", deixe targetSectorId vazio e faça UMA pergunta breve e simpática para identificar o assunto.',
          collectNameBeforeTransfer
            ? '6. Antes de transferir, se o cliente ainda não informou o nome ou se o nome atual parecer apenas um número de telefone, peça educadamente o nome dele junto com o motivo do contato.'
            : '6. Não faça perguntas desnecessárias se o setor já estiver óbvio.',
          isFinalTurn && fallbackSector
            ? `7. ATENÇÃO: Esta é a interação limite (${aiTurnsUsed + 1}/${maxTurnsBeforeTransfer}). Você DEVE obrigatoriamente definir action="transfer" agora e escolher o setor mais provável (ou o setor padrão "${fallbackSector.name}" ID "${fallbackSector.id}").`
            : `7. Interação atual da IA: ${aiTurnsUsed + 1} de no máximo ${maxTurnsBeforeTransfer}.`,
          transferMessageTemplate
            ? `8. Quando decidir transferir (action="transfer"), inspire sua resposta no seguinte modelo de aviso de transferência (substituindo {{setor}} pelo nome do setor escolhido): "${transferMessageTemplate}"`
            : '8. Quando decidir transferir (action="transfer"), avise educadamente o cliente para qual setor está transferindo e que um atendente continuará em instantes.',
          instructions ? `\nINSTRUÇÕES DA EMPRESA:\n${instructions}` : '',
          `\nSETORES DISPONÍVEIS PARA TRANSFERÊNCIA:\n${sectorsBlock}`,
          fallbackSector
            ? `\nSETOR PADRÃO DE CONTINGÊNCIA: ID "${fallbackSector.id}" (${fallbackSector.name})`
            : '',
        ]
          .filter(Boolean)
          .join('\n');

        const prompt = [
          `Nome registrado do cliente: ${contactName}`,
          '',
          'Histórico recente da conversa:',
          transcriptLines.join('\n'),
          '',
          'Gere a próxima resposta do Agente de IA e decida se deve continuar a triagem (continue) ou transferir agora para um setor (transfer).',
        ].join('\n');

        const response = await withTransientRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: prompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  reply: {
                    type: Type.STRING,
                    description:
                      'Mensagem cordial e objetiva que será enviada ao cliente no WhatsApp.',
                  },
                  action: {
                    type: Type.STRING,
                    enum: ['continue', 'transfer'],
                    description:
                      'Use "transfer" quando já souber o setor adequado (ou cliente pedir humano/atingir limite). Use "continue" para fazer uma pergunta rápida de triagem.',
                  },
                  targetSectorId: {
                    type: Type.STRING,
                    description:
                      'ID exato de um dos setores fornecidos quando action="transfer". Deixe string vazia "" quando action="continue".',
                  },
                  reason: {
                    type: Type.STRING,
                    description:
                      'Motivo interno curto para a equipe humana (ex.: "Cliente precisa de 2ª via de boleto" ou "Aguardando cliente detalhar assunto").',
                  },
                },
                required: ['reply', 'action', 'targetSectorId', 'reason'],
              },
            },
          })
        );

        const rawJson = (response.text || '').trim();
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(rawJson) as Record<string, unknown>;
        } catch {
          res.status(502).json({
            ok: false,
            error: 'O Agente de IA retornou um formato inesperado. Tente novamente.',
          });
          return;
        }

        let action: 'continue' | 'transfer' =
          String(parsed.action || '').toLowerCase() === 'transfer' ? 'transfer' : 'continue';
        let targetSectorId = String(parsed.targetSectorId || '').trim();
        let reply = String(parsed.reply || '').trim();
        const reason =
          String(parsed.reason || '').trim().slice(0, 180) ||
          (action === 'transfer'
            ? 'Encaminhado automaticamente pela triagem de IA'
            : 'Em triagem inicial pela IA');

        // Enforce server-side routing safety & max turns limit
        if (isFinalTurn && sectors.length > 0 && action !== 'transfer') {
          action = 'transfer';
        }

        let resolvedSector = targetSectorId ? sectorById.get(targetSectorId) || null : null;
        if (action === 'transfer') {
          if (!resolvedSector && fallbackSector) {
            resolvedSector = fallbackSector;
          }
          if (!resolvedSector) {
            action = 'continue';
            targetSectorId = '';
          } else {
            targetSectorId = resolvedSector.id;
            if (!reply) {
              const tpl =
                transferMessageTemplate ||
                'Perfeito! Estou transferindo seu atendimento para o setor *{{setor}}*. Um atendente continuará com você em instantes.';
              reply = tpl.replace(/\{\{setor\}\}/gi, resolvedSector.name);
            }
          }
        } else {
          targetSectorId = '';
          if (!reply) {
            reply = `Olá! Sou ${agentName} da ${companyName}. Como posso te ajudar hoje?`;
          }
        }

        res.json({
          ok: true,
          reply,
          action,
          targetSectorId,
          targetSectorName: resolvedSector?.name || '',
          reason,
        });
      } catch (err) {
        console.error('[AI] triage-reply error:', err);
        const mapped = formatGeminiError(err);
        res.status(mapped.status).json({ ok: false, error: mapped.message });
      }
    }
  );
}

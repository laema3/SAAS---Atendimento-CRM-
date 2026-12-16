import {
  type CatalogProductItem,
  type CompanyWorkspace,
  type WhatsAppOrderConfig,
  type WhatsAppOrderItem,
  type WhatsAppOrderLineItem,
} from '../types/crm.ts';
import { buildDefaultOrderConfigForNiche } from '../data/nicheBlueprints.ts';

export type WaOrderSessionStep =
  | 'selecting_items'
  | 'fulfillment'
  | 'address'
  | 'payment'
  | 'confirm';

export interface WaOrderSession {
  step: WaOrderSessionStep;
  items: WhatsAppOrderLineItem[];
  fulfillmentType?: 'entrega' | 'retirada';
  deliveryAddress?: string;
  paymentMethod?: string;
  notes?: string;
  updatedAt: number;
}

const ORDER_SESSION_TTL_MS = 25 * 60 * 1000;

export function formatCurrencyBrl(value: number): string {
  return (Number(value) || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

export function normalizeOrderConfig(
  company: Pick<CompanyWorkspace, 'niche' | 'orderConfig'>
): WhatsAppOrderConfig {
  const base = buildDefaultOrderConfigForNiche(company.niche, true);
  if (!company.orderConfig) return base;
  return {
    ...base,
    ...company.orderConfig,
    catalog:
      Array.isArray(company.orderConfig.catalog) && company.orderConfig.catalog.length > 0
        ? company.orderConfig.catalog
        : base.catalog,
    paymentMethods:
      Array.isArray(company.orderConfig.paymentMethods) &&
      company.orderConfig.paymentMethods.length > 0
        ? company.orderConfig.paymentMethods
        : base.paymentMethods,
  };
}

export function isOrderTriggerMessage(text: string): boolean {
  const norm = (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  if (!norm) return false;
  return (
    norm === 'pedir' ||
    norm === 'pedido' ||
    norm === 'cardapio' ||
    norm === 'catalogo' ||
    norm === 'menu' ||
    norm === 'delivery' ||
    norm === 'ofertas' ||
    norm === 'comprar' ||
    norm.includes('fazer pedido') ||
    norm.includes('fazer um pedido') ||
    norm.includes('quero pedir') ||
    norm.includes('ver cardapio') ||
    norm.includes('ver o cardapio') ||
    norm.includes('ver catalogo') ||
    norm.includes('ver ofertas') ||
    norm.includes('mandar cardapio') ||
    norm.includes('enviar cardapio')
  );
}

function isCancelCommand(text: string): boolean {
  const norm = (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  return (
    norm === '0' ||
    norm === 'cancelar' ||
    norm === 'sair' ||
    norm === 'parar' ||
    norm === 'atendente' ||
    norm === 'humano'
  );
}

function isFinishItemsCommand(text: string): boolean {
  const norm = (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  return (
    norm === 'finalizar' ||
    norm === 'pronto' ||
    norm === 'fechar' ||
    norm === 'concluir' ||
    norm === 'continuar' ||
    norm === 'avancar' ||
    norm === 'so isso' ||
    norm === 'apenas isso' ||
    norm === 'ok'
  );
}

export function buildFormattedWhatsAppCatalog(
  companyName: string,
  config: WhatsAppOrderConfig
): { text: string; indexedItems: CatalogProductItem[] } {
  const activeItems = (config.catalog || []).filter((i) => i.available !== false);
  const byCategory = new Map<string, CatalogProductItem[]>();
  for (const item of activeItems) {
    const cat = (item.category || 'Geral').trim() || 'Geral';
    const list = byCategory.get(cat) || [];
    list.push(item);
    byCategory.set(cat, list);
  }

  const indexedItems: CatalogProductItem[] = [];
  const lines: string[] = [
    `🛒 *${config.catalogTitle || 'Cardápio'} — ${companyName}*`,
  ];
  if (config.welcomePrompt?.trim()) {
    lines.push(config.welcomePrompt.trim());
  }

  for (const [category, items] of byCategory.entries()) {
    lines.push('');
    lines.push(`*📌 ${category}*`);
    for (const item of items) {
      indexedItems.push(item);
      const num = indexedItems.length;
      const unitStr = item.unit ? ` (${item.unit})` : '';
      const descStr = item.description ? `\n   _${item.description}_` : '';
      lines.push(`*${num}* — ${item.name}${unitStr} · *${formatCurrencyBrl(item.price)}*${descStr}`);
    }
  }

  lines.push('');
  if (config.acceptDelivery) {
    const feeTxt =
      config.deliveryFee > 0
        ? `Taxa de entrega: ${formatCurrencyBrl(config.deliveryFee)}${
            config.freeDeliveryAbove
              ? ` (grátis acima de ${formatCurrencyBrl(config.freeDeliveryAbove)})`
              : ''
          }`
        : 'Entrega grátis';
    lines.push(`🛵 ${feeTxt} · Tempo médio: ~${config.estimatedDeliveryMinutes || 35} min`);
  }
  lines.push(
    '👉 Digite o *número* dos itens desejados (ex.: *1* ou *2x 1, 3*). Digite *0* para cancelar.'
  );

  return { text: lines.join('\n'), indexedItems };
}

function parseItemSelections(
  input: string,
  indexedItems: CatalogProductItem[]
): WhatsAppOrderLineItem[] {
  const results: WhatsAppOrderLineItem[] = [];
  const normalized = input.replace(/\be\b/gi, ',').replace(/\+/g, ',');
  const tokens = normalized
    .split(/[,;\n]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const addProduct = (product: CatalogProductItem, qty: number) => {
    const cleanQty = Math.max(1, Math.min(50, qty));
    const existing = results.find((r) => r.productId === product.id);
    if (existing) {
      existing.quantity += cleanQty;
      existing.subtotal = Number((existing.quantity * existing.unitPrice).toFixed(2));
    } else {
      results.push({
        productId: product.id,
        name: product.name,
        quantity: cleanQty,
        unitPrice: product.price,
        subtotal: Number((cleanQty * product.price).toFixed(2)),
      });
    }
  };

  for (const token of tokens) {
    // Pattern: "2x 3" or "2 x 3" or "2*3"
    const qtyFirst = token.match(/^(\d{1,2})\s*[xX*]\s*(\d{1,3})$/);
    if (qtyFirst) {
      const qty = Number(qtyFirst[1]);
      const idx = Number(qtyFirst[2]) - 1;
      if (idx >= 0 && idx < indexedItems.length) {
        addProduct(indexedItems[idx], qty);
      }
      continue;
    }

    // Pattern: "3 x2" or "3 (2)"
    const idxFirst = token.match(/^(\d{1,3})\s*[xX*]\s*(\d{1,2})$/);
    if (idxFirst) {
      const idx = Number(idxFirst[1]) - 1;
      const qty = Number(idxFirst[2]);
      if (idx >= 0 && idx < indexedItems.length) {
        addProduct(indexedItems[idx], qty);
      }
      continue;
    }

    // Pattern: pure number "1"
    const pureNum = token.match(/^(\d{1,3})$/);
    if (pureNum) {
      const idx = Number(pureNum[1]) - 1;
      if (idx >= 0 && idx < indexedItems.length) {
        addProduct(indexedItems[idx], 1);
      }
      continue;
    }

    // Fuzzy match by product name
    const cleanTok = token
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (cleanTok.length >= 3) {
      const matched = indexedItems.find((p) =>
        p.name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .includes(cleanTok)
      );
      if (matched) {
        addProduct(matched, 1);
      }
    }
  }

  return results;
}

function mergeLineItems(
  prev: WhatsAppOrderLineItem[],
  additions: WhatsAppOrderLineItem[]
): WhatsAppOrderLineItem[] {
  const map = new Map<string, WhatsAppOrderLineItem>();
  for (const item of prev) {
    map.set(item.productId, { ...item });
  }
  for (const add of additions) {
    const existing = map.get(add.productId);
    if (existing) {
      existing.quantity += add.quantity;
      existing.subtotal = Number((existing.quantity * existing.unitPrice).toFixed(2));
    } else {
      map.set(add.productId, { ...add });
    }
  }
  return Array.from(map.values());
}

function computeTotals(
  items: WhatsAppOrderLineItem[],
  config: WhatsAppOrderConfig,
  fulfillmentType: 'entrega' | 'retirada'
): { subtotal: number; deliveryFee: number; total: number } {
  const subtotal = Number(
    items.reduce((acc, i) => acc + i.unitPrice * i.quantity, 0).toFixed(2)
  );
  let deliveryFee = 0;
  if (fulfillmentType === 'entrega') {
    const freeAbove = Number(config.freeDeliveryAbove) || 0;
    deliveryFee =
      freeAbove > 0 && subtotal >= freeAbove ? 0 : Math.max(0, Number(config.deliveryFee) || 0);
  }
  const total = Number((subtotal + deliveryFee).toFixed(2));
  return { subtotal, deliveryFee, total };
}

function formatCartSummary(
  items: WhatsAppOrderLineItem[],
  config: WhatsAppOrderConfig,
  fulfillmentType?: 'entrega' | 'retirada',
  deliveryAddress?: string,
  paymentMethod?: string
): string {
  const lines = items.map(
    (i) => `• ${i.quantity}x ${i.name} — ${formatCurrencyBrl(i.subtotal)}`
  );
  const effectiveFulfillment = fulfillmentType || 'retirada';
  const { subtotal, deliveryFee, total } = computeTotals(items, config, effectiveFulfillment);
  lines.push('');
  lines.push(`Subtotal: *${formatCurrencyBrl(subtotal)}*`);
  if (fulfillmentType === 'entrega') {
    lines.push(
      `Entrega: *${deliveryFee > 0 ? formatCurrencyBrl(deliveryFee) : 'Grátis'}*`
    );
    if (deliveryAddress) {
      lines.push(`📍 Endereço: ${deliveryAddress}`);
    }
  } else if (fulfillmentType === 'retirada') {
    lines.push('🏪 Modalidade: *Retirada no local*');
  }
  if (paymentMethod) {
    lines.push(`💳 Pagamento: *${paymentMethod}*`);
  }
  lines.push(`💰 *Total: ${formatCurrencyBrl(total)}*`);
  return lines.join('\n');
}

export function processWhatsAppOrderTurn(params: {
  company: CompanyWorkspace;
  existingSession: WaOrderSession | null;
  incomingText: string;
  clientName: string;
  clientPhone: string;
  contactId?: string;
  conversationId?: string;
}): {
  handled: boolean;
  replyText?: string;
  nextSession?: WaOrderSession | null;
  createdOrder?: WhatsAppOrderItem | null;
  cancelledByUser?: boolean;
} {
  const {
    company,
    existingSession,
    incomingText,
    clientName,
    clientPhone,
    contactId,
    conversationId,
  } = params;
  const now = Date.now();
  const config = normalizeOrderConfig(company);
  const { text: catalogText, indexedItems } = buildFormattedWhatsAppCatalog(company.name, config);

  if (indexedItems.length === 0) {
    return { handled: false };
  }

  const activeSession =
    existingSession && now - existingSession.updatedAt <= ORDER_SESSION_TTL_MS
      ? existingSession
      : null;

  if (!activeSession) {
    if (!isOrderTriggerMessage(incomingText)) {
      return { handled: false };
    }
    return {
      handled: true,
      replyText: catalogText,
      nextSession: {
        step: 'selecting_items',
        items: [],
        updatedAt: now,
      },
    };
  }

  if (isCancelCommand(incomingText)) {
    return {
      handled: true,
      replyText:
        'Pedido cancelado! 👍 Se precisar falar com um atendente, basta enviar sua mensagem por aqui.',
      nextSession: null,
      cancelledByUser: true,
    };
  }

  if (isOrderTriggerMessage(incomingText) && activeSession.step === 'selecting_items') {
    return {
      handled: true,
      replyText: catalogText,
      nextSession: { ...activeSession, updatedAt: now },
    };
  }

  // Step 1: Selecting items
  if (activeSession.step === 'selecting_items') {
    if (isFinishItemsCommand(incomingText) && activeSession.items.length > 0) {
      const subtotal = activeSession.items.reduce((a, i) => a + i.subtotal, 0);
      if (config.minOrderValue && subtotal < config.minOrderValue) {
        return {
          handled: true,
          replyText: `O pedido mínimo é de *${formatCurrencyBrl(config.minOrderValue)}* (seu carrinho está em *${formatCurrencyBrl(subtotal)}*). Digite o número de mais itens para adicionar ou *0* para cancelar.`,
          nextSession: { ...activeSession, updatedAt: now },
        };
      }
      if (config.acceptDelivery && config.acceptPickup) {
        const feeInfo =
          config.deliveryFee > 0
            ? ` (taxa ${formatCurrencyBrl(config.deliveryFee)}${
                config.freeDeliveryAbove
                  ? `, grátis acima de ${formatCurrencyBrl(config.freeDeliveryAbove)}`
                  : ''
              })`
            : ' (grátis)';
        return {
          handled: true,
          replyText: `Perfeito! Como deseja receber seu pedido?\n\n*1* — Entrega (Delivery)${feeInfo}\n*2* — Retirada no local\n\nDigite *1* ou *2* (ou *0* para cancelar).`,
          nextSession: { ...activeSession, step: 'fulfillment', updatedAt: now },
        };
      }
      const autoFulfillment: 'entrega' | 'retirada' = config.acceptDelivery
        ? 'entrega'
        : 'retirada';
      if (autoFulfillment === 'entrega') {
        return {
          handled: true,
          replyText:
            '📍 Por favor, informe seu *endereço completo para entrega* (Rua, número, bairro e ponto de referência):',
          nextSession: {
            ...activeSession,
            fulfillmentType: 'entrega',
            step: 'address',
            updatedAt: now,
          },
        };
      }
      const payLines = config.paymentMethods
        .map((m, idx) => `*${idx + 1}* — ${m}`)
        .join('\n');
      return {
        handled: true,
        replyText: `💳 Qual será a *forma de pagamento*?\n\n${payLines}\n\nDigite o número da opção desejada:`,
        nextSession: {
          ...activeSession,
          fulfillmentType: 'retirada',
          step: 'payment',
          updatedAt: now,
        },
      };
    }

    const parsed = parseItemSelections(incomingText, indexedItems);
    if (parsed.length === 0) {
      return {
        handled: true,
        replyText:
          activeSession.items.length > 0
            ? 'Não identifiquei o número do item. Digite o *número* de mais itens do cardápio, *finalizar* para avançar ou *0* para cancelar.'
            : 'Não encontrei esse item. Digite apenas o *número* do item do cardápio (ex.: *1* ou *2x 1, 3*) ou *0* para cancelar.',
        nextSession: { ...activeSession, updatedAt: now },
      };
    }

    const updatedItems = mergeLineItems(activeSession.items, parsed);
    const summary = formatCartSummary(updatedItems, config);
    return {
      handled: true,
      replyText: `✅ *Adicionado ao seu pedido!*\n\n${summary}\n\n👉 Digite o número de mais itens para adicionar, ou digite *finalizar* para informar entrega e pagamento.`,
      nextSession: {
        ...activeSession,
        items: updatedItems,
        updatedAt: now,
      },
    };
  }

  // Step 2: Fulfillment (Entrega or Retirada)
  if (activeSession.step === 'fulfillment') {
    const norm = incomingText
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();
    const choseDelivery = norm === '1' || norm.includes('entreg') || norm.includes('delivery');
    const chosePickup = norm === '2' || norm.includes('retir') || norm.includes('balcao') || norm.includes('buscar');

    if (choseDelivery && config.acceptDelivery) {
      return {
        handled: true,
        replyText:
          '📍 Ótimo! Informe seu *endereço completo para entrega* (Rua, número, bairro e ponto de referência):',
        nextSession: {
          ...activeSession,
          fulfillmentType: 'entrega',
          step: 'address',
          updatedAt: now,
        },
      };
    }
    if (chosePickup && config.acceptPickup) {
      const payLines = config.paymentMethods
        .map((m, idx) => `*${idx + 1}* — ${m}`)
        .join('\n');
      return {
        handled: true,
        replyText: `🏪 Combinado, *Retirada no local*!\n\n💳 Escolha a *forma de pagamento*:\n\n${payLines}`,
        nextSession: {
          ...activeSession,
          fulfillmentType: 'retirada',
          step: 'payment',
          updatedAt: now,
        },
      };
    }
    return {
      handled: true,
      replyText: 'Por favor, digite *1* para Entrega (Delivery) ou *2* para Retirada no local.',
      nextSession: { ...activeSession, updatedAt: now },
    };
  }

  // Step 3: Delivery Address
  if (activeSession.step === 'address') {
    const addr = incomingText.trim();
    if (addr.length < 6) {
      return {
        handled: true,
        replyText:
          'Por favor, informe um endereço mais completo (Rua, número e bairro) para garantir a entrega:',
        nextSession: { ...activeSession, updatedAt: now },
      };
    }
    const payLines = config.paymentMethods
      .map((m, idx) => `*${idx + 1}* — ${m}`)
      .join('\n');
    return {
      handled: true,
      replyText: `📍 Endereço anotado!\n\n💳 Agora escolha a *forma de pagamento*:\n\n${payLines}`,
      nextSession: {
        ...activeSession,
        deliveryAddress: addr,
        step: 'payment',
        updatedAt: now,
      },
    };
  }

  // Step 4: Payment method
  if (activeSession.step === 'payment') {
    const norm = incomingText
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();
    const numChoice = Number(norm);
    let chosenPayment = '';
    if (
      Number.isInteger(numChoice) &&
      numChoice >= 1 &&
      numChoice <= config.paymentMethods.length
    ) {
      chosenPayment = config.paymentMethods[numChoice - 1];
    } else {
      const matched = config.paymentMethods.find((m) =>
        m
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .includes(norm)
      );
      if (matched) chosenPayment = matched;
    }

    if (!chosenPayment) {
      const payLines = config.paymentMethods
        .map((m, idx) => `*${idx + 1}* — ${m}`)
        .join('\n');
      return {
        handled: true,
        replyText: `Escolha uma opção válida de pagamento:\n\n${payLines}`,
        nextSession: { ...activeSession, updatedAt: now },
      };
    }

    const summary = formatCartSummary(
      activeSession.items,
      config,
      activeSession.fulfillmentType || 'retirada',
      activeSession.deliveryAddress,
      chosenPayment
    );
    const pixHint =
      chosenPayment.toLowerCase().includes('pix') && config.pixKey
        ? `\n🔑 Chave Pix: *${config.pixKey}*`
        : '';

    return {
      handled: true,
      replyText: `📋 *Confira o resumo do seu pedido:*\n\n${summary}${pixHint}\n\n*1* — Confirmar pedido agora ✅\n*0* — Cancelar`,
      nextSession: {
        ...activeSession,
        paymentMethod: chosenPayment,
        step: 'confirm',
        updatedAt: now,
      },
    };
  }

  // Step 5: Final Confirmation
  if (activeSession.step === 'confirm') {
    const norm = incomingText
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();
    const confirmed =
      norm === '1' ||
      norm === 'sim' ||
      norm === 's' ||
      norm === 'confirmar' ||
      norm === 'confirmo' ||
      norm === 'ok';
    if (!confirmed) {
      return {
        handled: true,
        replyText: 'Digite *1* para confirmar o pedido ou *0* para cancelar.',
        nextSession: { ...activeSession, updatedAt: now },
      };
    }

    const fulfillmentType = activeSession.fulfillmentType || 'retirada';
    const { subtotal, deliveryFee, total } = computeTotals(
      activeSession.items,
      config,
      fulfillmentType
    );
    const orderNumber = `PED-${String(Math.floor(1000 + Math.random() * 9000))}`;
    const createdOrder: WhatsAppOrderItem = {
      id: `ord-${now}-${Math.random().toString(36).slice(2, 6)}`,
      orderNumber,
      contactId,
      conversationId,
      clientName: clientName || clientPhone,
      clientPhone,
      items: activeSession.items,
      subtotal,
      deliveryFee,
      total,
      fulfillmentType,
      deliveryAddress: activeSession.deliveryAddress,
      paymentMethod: activeSession.paymentMethod || 'Pix',
      status: 'novo',
      source: 'whatsapp_bot',
      createdAt: new Date(now).toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }),
      createdAtMs: now,
      updatedAtMs: now,
    };

    const etaLine =
      fulfillmentType === 'entrega'
        ? `⏱️ Previsão estimada de entrega: *~${config.estimatedDeliveryMinutes || 35} min*.`
        : `⏱️ Previsão estimada para retirada: *~${Math.max(15, Math.round((config.estimatedDeliveryMinutes || 35) * 0.7))} min*.`;
    const pixNotice =
      createdOrder.paymentMethod.toLowerCase().includes('pix') && config.pixKey
        ? `\n🔑 Chave Pix: *${config.pixKey}* (pode enviar o comprovante aqui mesmo!)`
        : '';

    return {
      handled: true,
      replyText: `🎉 *Pedido ${orderNumber} recebido com sucesso!*\n\n${formatCartSummary(
        createdOrder.items,
        config,
        createdOrder.fulfillmentType,
        createdOrder.deliveryAddress,
        createdOrder.paymentMethod
      )}\n\n${etaLine}${pixNotice}\n\nNossa equipe já recebeu seu pedido e você será avisado por aqui a cada atualização! 🙌`,
      nextSession: null,
      createdOrder,
    };
  }

  return { handled: false };
}

import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChefHat,
  Clock,
  DollarSign,
  Edit3,
  Eye,
  MapPin,
  MessageSquare,
  Package,
  Plus,
  Search,
  Send,
  ShoppingBag,
  Store,
  Trash2,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import { getNicheBlueprint } from '../data/nicheBlueprints';
import { sendWhatsAppMessage } from '../services/whatsappApi';
import {
  type CatalogProductItem,
  type WhatsAppOrderConfig,
  type WhatsAppOrderItem,
  type WhatsAppOrderLineItem,
  type WhatsAppOrderStatus,
} from '../types/crm';
import {
  buildFormattedWhatsAppCatalog,
  formatCurrencyBrl,
  normalizeOrderConfig,
} from '../utils/whatsappOrderHelpers';
import { formatCurrentTime } from '../utils/crmHelpers';

const STATUS_META: Record<
  WhatsAppOrderStatus,
  {
    label: string;
    badgeCls: string;
    nextStatus?: WhatsAppOrderStatus;
    nextActionLabel?: string;
    whatsappNotice?: (order: WhatsAppOrderItem) => string;
  }
> = {
  novo: {
    label: 'Novo pedido',
    badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
    nextStatus: 'em_preparo',
    nextActionLabel: 'Aceitar e preparar',
    whatsappNotice: (o) =>
      `🔥 *Pedido ${o.orderNumber} confirmado!* Já começamos a preparar o seu pedido com todo carinho. Assim que ficar pronto avisamos você por aqui!`,
  },
  em_preparo: {
    label: 'Em preparo',
    badgeCls: 'bg-sky-50 text-sky-800 border-sky-200',
    nextStatus: 'saiu_entrega',
    nextActionLabel: 'Pronto / Saiu p/ entrega',
    whatsappNotice: (o) =>
      o.fulfillmentType === 'entrega'
        ? `🛵 *Pedido ${o.orderNumber} saiu para entrega!* Em poucos minutos chegará no endereço informado.`
        : `🏪 *Pedido ${o.orderNumber} está pronto para retirada!* Pode passar aqui no balcão para buscar.`,
  },
  pronto: {
    label: 'Pronto p/ retirada',
    badgeCls: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    nextStatus: 'concluido',
    nextActionLabel: 'Marcar como concluído',
    whatsappNotice: (o) =>
      `✅ *Pedido ${o.orderNumber} concluído!* Muito obrigado pela preferência. Sempre que precisar, basta digitar *pedir* por aqui! 🙌`,
  },
  saiu_entrega: {
    label: 'Saiu p/ entrega',
    badgeCls: 'bg-purple-50 text-purple-800 border-purple-200',
    nextStatus: 'concluido',
    nextActionLabel: 'Finalizar entrega',
    whatsappNotice: (o) =>
      `✅ *Pedido ${o.orderNumber} entregue!* Muito obrigado pela preferência. Quando quiser pedir novamente, basta digitar *pedir*! 🙌`,
  },
  concluido: {
    label: 'Concluído',
    badgeCls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  cancelado: {
    label: 'Cancelado',
    badgeCls: 'bg-rose-50 text-rose-800 border-rose-200',
  },
};

export const PedidosScreen: React.FC = () => {
  const {
    activeCompany,
    activeUser,
    updateActiveCompany,
    setActiveSection,
    setSelectedConversationId,
    showToast,
    logAudit,
  } = useCrm();

  const [activeTab, setActiveTab] = useState<'pedidos' | 'cardapio'>('pedidos');
  const [statusFilter, setStatusFilter] = useState<'todos' | WhatsAppOrderStatus>('todos');
  const [searchTerm, setSearchTerm] = useState('');
  const [notifyClientOnStatus, setNotifyClientOnStatus] = useState(true);
  const [showCatalogPreview, setShowCatalogPreview] = useState(false);

  // Product modal state
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [prodName, setProdName] = useState('');
  const [prodCategory, setProdCategory] = useState('');
  const [prodDescription, setProdDescription] = useState('');
  const [prodPrice, setProdPrice] = useState('');
  const [prodUnit, setProdUnit] = useState('');
  const [prodAvailable, setProdAvailable] = useState(true);

  // Manual order modal state
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [manualClientName, setManualClientName] = useState('');
  const [manualClientPhone, setManualClientPhone] = useState('');
  const [manualFulfillment, setManualFulfillment] = useState<'entrega' | 'retirada'>('entrega');
  const [manualAddress, setManualAddress] = useState('');
  const [manualPayment, setManualPayment] = useState('Pix');
  const [manualNotes, setManualNotes] = useState('');
  const [manualCart, setManualCart] = useState<Record<string, number>>({});

  const orderConfig = useMemo<WhatsAppOrderConfig>(
    () => normalizeOrderConfig(activeCompany),
    [activeCompany]
  );

  const orders = useMemo<WhatsAppOrderItem[]>(
    () =>
      [...(activeCompany.orders || [])].sort(
        (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)
      ),
    [activeCompany.orders]
  );

  const nicheBlueprint = useMemo(
    () => getNicheBlueprint(activeCompany.niche),
    [activeCompany.niche]
  );

  const todayStats = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const startMs = startOfToday.getTime();
    const todayOrders = orders.filter(
      (o) => (o.createdAtMs || 0) >= startMs && o.status !== 'cancelado'
    );
    const activeOrders = orders.filter(
      (o) =>
        o.status === 'novo' ||
        o.status === 'em_preparo' ||
        o.status === 'pronto' ||
        o.status === 'saiu_entrega'
    );
    const todayRevenue = todayOrders.reduce((acc, o) => acc + (Number(o.total) || 0), 0);
    const activeProducts = orderConfig.catalog.filter((p) => p.available !== false).length;
    return {
      todayCount: todayOrders.length,
      activeCount: activeOrders.length,
      todayRevenue,
      activeProducts,
    };
  }, [orders, orderConfig.catalog]);

  const filteredOrders = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== 'todos' && o.status !== statusFilter) return false;
      if (!q) return true;
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        o.clientName.toLowerCase().includes(q) ||
        o.clientPhone.toLowerCase().includes(q) ||
        o.items.some((it) => it.name.toLowerCase().includes(q))
      );
    });
  }, [orders, statusFilter, searchTerm]);

  const catalogPreviewText = useMemo(
    () => buildFormattedWhatsAppCatalog(activeCompany.name, orderConfig).text,
    [activeCompany.name, orderConfig]
  );

  const saveOrderConfigPatch = (patch: Partial<WhatsAppOrderConfig>, toastMsg?: string) => {
    updateActiveCompany((comp) => {
      const current = normalizeOrderConfig(comp);
      return {
        ...comp,
        orderConfig: {
          ...current,
          ...patch,
        },
      };
    });
    if (toastMsg) showToast(toastMsg, 'success');
  };

  const handleUpdateOrderStatus = async (
    order: WhatsAppOrderItem,
    nextStatus: WhatsAppOrderStatus
  ) => {
    const resolvedNext: WhatsAppOrderStatus =
      nextStatus === 'saiu_entrega' && order.fulfillmentType === 'retirada'
        ? 'pronto'
        : nextStatus;

    const nowMs = Date.now();
    const noticeFn =
      resolvedNext === 'pronto'
        ? STATUS_META.em_preparo.whatsappNotice
        : resolvedNext === 'em_preparo'
        ? STATUS_META.novo.whatsappNotice
        : resolvedNext === 'saiu_entrega'
        ? STATUS_META.em_preparo.whatsappNotice
        : resolvedNext === 'concluido'
        ? STATUS_META.saiu_entrega.whatsappNotice
        : undefined;

    const noticeText =
      notifyClientOnStatus && resolvedNext !== 'cancelado' && noticeFn
        ? noticeFn(order)
        : resolvedNext === 'cancelado' && notifyClientOnStatus
        ? `⚠️ *Pedido ${order.orderNumber} cancelado.* Caso tenha alguma dúvida, responda por aqui que nossa equipe ajuda você.`
        : null;

    updateActiveCompany(
      (comp) => ({
        ...comp,
        orders: (comp.orders || []).map((o) =>
          o.id === order.id ? { ...o, status: resolvedNext, updatedAtMs: nowMs } : o
        ),
        conversations:
          noticeText && order.conversationId
            ? comp.conversations.map((c) =>
                c.id === order.conversationId
                  ? {
                      ...c,
                      lastMessage: noticeText,
                      lastMessageTime: formatCurrentTime(nowMs),
                      messages: [
                        ...c.messages,
                        {
                          id: `msg-ord-st-${order.id}-${resolvedNext}-${nowMs}`,
                          sender: 'agent' as const,
                          senderName: activeUser.name,
                          type: 'text' as const,
                          text: noticeText,
                          timestamp: formatCurrentTime(nowMs),
                          timestampMs: nowMs,
                          read: true,
                        },
                      ],
                    }
                  : c
              )
            : comp.conversations,
      }),
      { immediate: true }
    );

    if (noticeText && order.clientPhone && activeCompany.whatsapp.status === 'conectado') {
      const contact = activeCompany.contacts.find((c) => c.id === order.contactId);
      void sendWhatsAppMessage(
        order.clientPhone,
        noticeText,
        contact?.whatsappJid,
        `order-status-${order.id}-${resolvedNext}`
      );
    }

    logAudit(
      `Atualizou pedido ${order.orderNumber} para ${STATUS_META[resolvedNext].label}`,
      order.clientName
    );
    showToast(
      `Pedido ${order.orderNumber} atualizado para "${STATUS_META[resolvedNext].label}".`,
      'success'
    );
  };

  const handleOpenProductModal = (item?: CatalogProductItem) => {
    if (item) {
      setEditingProductId(item.id);
      setProdName(item.name);
      setProdCategory(item.category);
      setProdDescription(item.description || '');
      setProdPrice(String(item.price));
      setProdUnit(item.unit || '');
      setProdAvailable(item.available !== false);
    } else {
      setEditingProductId(null);
      setProdName('');
      setProdCategory(orderConfig.catalog[0]?.category || 'Destaques');
      setProdDescription('');
      setProdPrice('');
      setProdUnit('');
      setProdAvailable(true);
    }
    setProductModalOpen(true);
  };

  const handleSaveProduct = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = prodName.trim();
    const numericPrice = Number(prodPrice.replace(',', '.'));
    if (!cleanName) {
      showToast('Informe o nome do produto ou item.', 'warning');
      return;
    }
    if (!Number.isFinite(numericPrice) || numericPrice < 0) {
      showToast('Informe um preço válido.', 'warning');
      return;
    }

    const nextItem: CatalogProductItem = {
      id: editingProductId || `prod-${Date.now()}`,
      name: cleanName,
      category: prodCategory.trim() || 'Destaques',
      description: prodDescription.trim() || undefined,
      price: Number(numericPrice.toFixed(2)),
      unit: prodUnit.trim() || undefined,
      available: prodAvailable,
    };

    const nextCatalog = editingProductId
      ? orderConfig.catalog.map((p) => (p.id === editingProductId ? nextItem : p))
      : [...orderConfig.catalog, nextItem];

    saveOrderConfigPatch(
      { catalog: nextCatalog },
      editingProductId ? 'Item atualizado no cardápio!' : 'Item adicionado ao cardápio!'
    );
    setProductModalOpen(false);
  };

  const handleDeleteProduct = (prodId: string) => {
    saveOrderConfigPatch(
      { catalog: orderConfig.catalog.filter((p) => p.id !== prodId) },
      'Item removido do cardápio.'
    );
  };

  const handleToggleProductAvailable = (prodId: string) => {
    saveOrderConfigPatch({
      catalog: orderConfig.catalog.map((p) =>
        p.id === prodId ? { ...p, available: p.available === false } : p
      ),
    });
  };

  const handleCreateManualOrder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualClientName.trim()) {
      showToast('Informe o nome do cliente.', 'warning');
      return;
    }
    const items: WhatsAppOrderLineItem[] = [];
    for (const [prodId, qty] of Object.entries(manualCart)) {
      if (qty <= 0) continue;
      const prod = orderConfig.catalog.find((p) => p.id === prodId);
      if (!prod) continue;
      items.push({
        productId: prod.id,
        name: prod.name,
        quantity: qty,
        unitPrice: prod.price,
        subtotal: Number((prod.price * qty).toFixed(2)),
      });
    }
    if (items.length === 0) {
      showToast('Selecione ao menos 1 item do cardápio para o pedido.', 'warning');
      return;
    }
    const subtotal = Number(items.reduce((a, i) => a + i.subtotal, 0).toFixed(2));
    const freeAbove = Number(orderConfig.freeDeliveryAbove) || 0;
    const deliveryFee =
      manualFulfillment === 'entrega'
        ? freeAbove > 0 && subtotal >= freeAbove
          ? 0
          : Number(orderConfig.deliveryFee) || 0
        : 0;
    const total = Number((subtotal + deliveryFee).toFixed(2));
    const nowMs = Date.now();
    const orderNumber = `PED-${String(Math.floor(1000 + Math.random() * 9000))}`;

    const newOrder: WhatsAppOrderItem = {
      id: `ord-${nowMs}`,
      orderNumber,
      clientName: manualClientName.trim(),
      clientPhone: manualClientPhone.trim(),
      items,
      subtotal,
      deliveryFee,
      total,
      fulfillmentType: manualFulfillment,
      deliveryAddress:
        manualFulfillment === 'entrega' ? manualAddress.trim() || undefined : undefined,
      paymentMethod: manualPayment,
      notes: manualNotes.trim() || undefined,
      status: 'novo',
      source: 'manual',
      createdAt: new Date(nowMs).toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }),
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    updateActiveCompany(
      (comp) => ({
        ...comp,
        orders: [newOrder, ...(comp.orders || [])],
      }),
      { immediate: true }
    );
    logAudit(`Registrou pedido manual ${orderNumber}`, newOrder.clientName);
    showToast(`Pedido ${orderNumber} criado com sucesso!`, 'success');
    setManualModalOpen(false);
    setManualClientName('');
    setManualClientPhone('');
    setManualAddress('');
    setManualNotes('');
    setManualCart({});
  };

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display font-bold text-xl text-slate-900">
                Pedidos pelo WhatsApp &amp; Cardápio
              </h1>
              <p className="text-xs text-slate-500">
                {nicheBlueprint
                  ? `Fluxo automático configurado para ${nicheBlueprint.label} — clientes digitam "pedir" ou "cardápio" no WhatsApp.`
                  : 'Receba e gerencie pedidos automáticos pelo WhatsApp em tempo real.'}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() =>
              saveOrderConfigPatch(
                { enabled: !orderConfig.enabled },
                !orderConfig.enabled
                  ? 'Bot de Pedidos pelo WhatsApp ativado!'
                  : 'Bot de Pedidos pelo WhatsApp pausado.'
              )
            }
            className={`px-3 py-2 rounded-xl border text-xs font-bold transition-colors flex items-center gap-2 cursor-pointer ${
              orderConfig.enabled
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                : 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                orderConfig.enabled ? 'bg-emerald-500' : 'bg-slate-400'
              }`}
            />
            Bot WhatsApp: {orderConfig.enabled ? 'Ativo 24h' : 'Pausado'}
          </button>

          <button
            type="button"
            onClick={() => setManualModalOpen(true)}
            className="px-3.5 py-2 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Novo pedido manual
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
            <span>Pedidos hoje</span>
            <ShoppingBag className="w-4 h-4 text-amber-600" />
          </div>
          <p className="mt-1.5 font-display font-bold text-2xl text-slate-900">
            {todayStats.todayCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
            <span>Em aberto / preparo</span>
            <ChefHat className="w-4 h-4 text-sky-600" />
          </div>
          <p className="mt-1.5 font-display font-bold text-2xl text-slate-900">
            {todayStats.activeCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
            <span>Faturamento hoje</span>
            <DollarSign className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="mt-1.5 font-display font-bold text-2xl text-emerald-700">
            {formatCurrencyBrl(todayStats.todayRevenue)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
            <span>Itens ativos no cardápio</span>
            <Package className="w-4 h-4 text-purple-600" />
          </div>
          <p className="mt-1.5 font-display font-bold text-2xl text-slate-900">
            {todayStats.activeProducts}
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-2 flex-wrap">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('pedidos')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'pedidos'
                ? 'bg-[#6D28D9] text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            Pedidos ({orders.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('cardapio')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'cardapio'
                ? 'bg-[#6D28D9] text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            Cardápio / Catálogo &amp; Delivery ({orderConfig.catalog.length})
          </button>
        </div>

        {activeTab === 'pedidos' && (
          <label className="flex items-center gap-2 text-xs text-slate-600 font-medium cursor-pointer select-none">
            <input
              type="checkbox"
              checked={notifyClientOnStatus}
              onChange={(e) => setNotifyClientOnStatus(e.target.checked)}
              className="rounded border-slate-300 text-[#6D28D9]"
            />
            Avisar cliente no WhatsApp ao avançar etapa
          </label>
        )}
      </div>

      {/* TAB 1: ORDERS LIST */}
      {activeTab === 'pedidos' ? (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'todos', label: 'Todos' },
                  { id: 'novo', label: 'Novos' },
                  { id: 'em_preparo', label: 'Em preparo' },
                  { id: 'pronto', label: 'Prontos' },
                  { id: 'saiu_entrega', label: 'Saiu p/ entrega' },
                  { id: 'concluido', label: 'Concluídos' },
                  { id: 'cancelado', label: 'Cancelados' },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStatusFilter(st.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    statusFilter === st.id
                      ? 'bg-purple-50 border-purple-300 text-purple-800'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            <div className="relative min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar pedido, cliente ou item..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-[#6D28D9]"
              />
            </div>
          </div>

          {filteredOrders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-2">
              <ShoppingBag className="w-10 h-10 text-slate-300 mx-auto" />
              <h3 className="font-display font-bold text-sm text-slate-800">
                Nenhum pedido encontrado
              </h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Quando um cliente enviar <strong>&ldquo;pedir&rdquo;</strong> ou{' '}
                <strong>&ldquo;cardápio&rdquo;</strong> no WhatsApp, o pedido entra automaticamente
                aqui com todos os itens, endereço e pagamento.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredOrders.map((order) => {
                const meta = STATUS_META[order.status];
                return (
                  <div
                    key={order.id}
                    className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-2xs flex flex-col justify-between"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-display font-bold text-sm text-slate-900">
                              {order.orderNumber}
                            </span>
                            <span
                              className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${meta.badgeCls}`}
                            >
                              {meta.label}
                            </span>
                            <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                              {order.source === 'whatsapp_bot' ? 'Bot WhatsApp' : 'Manual'}
                            </span>
                          </div>
                          <p className="text-xs font-semibold text-slate-800 mt-1">
                            {order.clientName}
                            {order.clientPhone ? (
                              <span className="font-normal text-slate-500">
                                {' '}
                                · {order.clientPhone}
                              </span>
                            ) : null}
                          </p>
                        </div>
                        <span className="text-[11px] text-slate-500 flex items-center gap-1 shrink-0">
                          <Clock className="w-3 h-3" />
                          {order.createdAt}
                        </span>
                      </div>

                      {/* Items */}
                      <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5 space-y-1">
                        {order.items.map((it, idx) => (
                          <div
                            key={`${order.id}-${it.productId}-${idx}`}
                            className="flex items-center justify-between text-xs text-slate-700"
                          >
                            <span>
                              <strong className="text-slate-900">{it.quantity}x</strong> {it.name}
                            </span>
                            <span className="font-semibold text-slate-800">
                              {formatCurrencyBrl(it.subtotal)}
                            </span>
                          </div>
                        ))}
                        <div className="border-t border-slate-200 pt-1.5 mt-1.5 flex items-center justify-between text-xs">
                          <span className="text-slate-500">
                            {order.fulfillmentType === 'entrega'
                              ? `Entrega (${order.deliveryFee > 0 ? formatCurrencyBrl(order.deliveryFee) : 'Grátis'})`
                              : 'Retirada no local'}
                          </span>
                          <span className="font-display font-bold text-sm text-emerald-700">
                            Total: {formatCurrencyBrl(order.total)}
                          </span>
                        </div>
                      </div>

                      {/* Delivery & Payment details */}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          {order.fulfillmentType === 'entrega' ? (
                            <Truck className="w-3.5 h-3.5 text-amber-600" />
                          ) : (
                            <Store className="w-3.5 h-3.5 text-sky-600" />
                          )}
                          {order.fulfillmentType === 'entrega' ? 'Delivery' : 'Retirada'}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <DollarSign className="w-3.5 h-3.5 text-emerald-600" />
                          {order.paymentMethod}
                        </span>
                      </div>

                      {order.deliveryAddress && (
                        <p className="text-xs text-slate-600 flex items-start gap-1.5 bg-amber-50/60 border border-amber-200/60 rounded-lg px-2.5 py-1.5">
                          <MapPin className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                          <span>{order.deliveryAddress}</span>
                        </p>
                      )}

                      {order.notes && (
                        <p className="text-xs text-slate-500 italic">Obs.: {order.notes}</p>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        {order.conversationId && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedConversationId(order.conversationId!);
                              setActiveSection('caixa');
                            }}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            Abrir chat
                          </button>
                        )}
                        {order.status !== 'concluido' && order.status !== 'cancelado' && (
                          <button
                            type="button"
                            onClick={() => void handleUpdateOrderStatus(order, 'cancelado')}
                            className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Cancelar
                          </button>
                        )}
                      </div>

                      {meta.nextStatus && (
                        <button
                          type="button"
                          onClick={() => void handleUpdateOrderStatus(order, meta.nextStatus!)}
                          className="px-3 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          {notifyClientOnStatus ? (
                            <Send className="w-3.5 h-3.5" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          {order.status === 'em_preparo' && order.fulfillmentType === 'retirada'
                            ? 'Pronto p/ retirada'
                            : meta.nextActionLabel}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* TAB 2: CATALOG & DELIVERY SETTINGS */
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Left: Delivery & Bot Settings */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4 h-fit">
            <div className="flex items-center justify-between">
              <h2 className="font-display font-bold text-sm text-slate-900">
                Regras de Delivery &amp; Bot
              </h2>
              <button
                type="button"
                onClick={() => setShowCatalogPreview((v) => !v)}
                className="text-xs font-semibold text-[#6D28D9] hover:underline flex items-center gap-1 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                {showCatalogPreview ? 'Ocultar prévia' : 'Ver prévia WA'}
              </button>
            </div>

            {showCatalogPreview && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-[11px] text-slate-800 whitespace-pre-wrap font-mono max-h-64 overflow-y-auto">
                {catalogPreviewText}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Título do Cardápio / Catálogo
                </label>
                <input
                  type="text"
                  value={orderConfig.catalogTitle}
                  onChange={(e) => saveOrderConfigPatch({ catalogTitle: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={orderConfig.acceptDelivery}
                    onChange={(e) => saveOrderConfigPatch({ acceptDelivery: e.target.checked })}
                  />
                  Entrega (Delivery)
                </label>
                <label className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={orderConfig.acceptPickup}
                    onChange={(e) => saveOrderConfigPatch({ acceptPickup: e.target.checked })}
                  />
                  Retirada no local
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Taxa de entrega (R$)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={orderConfig.deliveryFee}
                    onChange={(e) =>
                      saveOrderConfigPatch({ deliveryFee: Number(e.target.value) || 0 })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Frete grátis acima (R$)
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={orderConfig.freeDeliveryAbove || 0}
                    onChange={(e) =>
                      saveOrderConfigPatch({
                        freeDeliveryAbove: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Tempo médio (min)
                  </label>
                  <input
                    type="number"
                    min="5"
                    value={orderConfig.estimatedDeliveryMinutes}
                    onChange={(e) =>
                      saveOrderConfigPatch({
                        estimatedDeliveryMinutes: Math.max(5, Number(e.target.value) || 35),
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Pedido mínimo (R$)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={orderConfig.minOrderValue || 0}
                    onChange={(e) =>
                      saveOrderConfigPatch({ minOrderValue: Number(e.target.value) || 0 })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Chave Pix (exibida ao confirmar pedido via Pix)
                </label>
                <input
                  type="text"
                  value={orderConfig.pixKey || ''}
                  onChange={(e) => saveOrderConfigPatch({ pixKey: e.target.value })}
                  placeholder="CNPJ, celular, e-mail ou chave aleatória"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800"
                />
              </div>
            </div>
          </div>

          {/* Right: Product Catalog CRUD */}
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h2 className="font-display font-bold text-sm text-slate-900">
                  Itens do Cardápio / Catálogo ({orderConfig.catalog.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Itens ativos são exibidos automaticamente quando o cliente envia &ldquo;pedir&rdquo;
                  ou &ldquo;cardápio&rdquo; no WhatsApp.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleOpenProductModal()}
                className="px-3 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Adicionar item
              </button>
            </div>

            <div className="divide-y divide-slate-100">
              {orderConfig.catalog.map((item, idx) => (
                <div
                  key={item.id}
                  className="py-3 flex items-center justify-between gap-3 flex-wrap"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                        #{idx + 1}
                      </span>
                      <span
                        className={`text-xs font-bold ${
                          item.available === false
                            ? 'text-slate-400 line-through'
                            : 'text-slate-900'
                        }`}
                      >
                        {item.name}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded bg-purple-50 text-purple-700 font-medium">
                        {item.category}
                      </span>
                    </div>
                    {item.description && (
                      <p className="text-xs text-slate-500 mt-0.5">{item.description}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-display font-bold text-sm text-emerald-700">
                      {formatCurrencyBrl(item.price)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleToggleProductAvailable(item.id)}
                      className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                        item.available !== false
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                          : 'bg-slate-100 border-slate-200 text-slate-500'
                      }`}
                    >
                      {item.available !== false ? 'Ativo' : 'Pausado'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenProductModal(item)}
                      className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                      title="Editar item"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteProduct(item.id)}
                      className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                      title="Excluir item"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Product Modal */}
      {productModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveProduct}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900">
                {editingProductId ? 'Editar item do cardápio' : 'Novo item do cardápio'}
              </h3>
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nome do produto *
                </label>
                <input
                  type="text"
                  required
                  value={prodName}
                  onChange={(e) => setProdName(e.target.value)}
                  placeholder="Ex.: Smash Clássico Duplo"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Categoria</label>
                  <input
                    type="text"
                    value={prodCategory}
                    onChange={(e) => setProdCategory(e.target.value)}
                    placeholder="Ex.: Burgers, Bebidas"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Preço (R$) *
                  </label>
                  <input
                    type="text"
                    required
                    value={prodPrice}
                    onChange={(e) => setProdPrice(e.target.value)}
                    placeholder="29,90"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Descrição curta
                </label>
                <input
                  type="text"
                  value={prodDescription}
                  onChange={(e) => setProdDescription(e.target.value)}
                  placeholder="Ingredientes, peso ou tamanho..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-2 items-center">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Unidade (opcional)
                  </label>
                  <input
                    type="text"
                    value={prodUnit}
                    onChange={(e) => setProdUnit(e.target.value)}
                    placeholder="Ex.: 500g, un, combo"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 mt-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prodAvailable}
                    onChange={(e) => setProdAvailable(e.target.checked)}
                  />
                  Disponível no bot
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold cursor-pointer"
              >
                Salvar item
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manual Order Modal */}
      {manualModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateManualOrder}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900">
                Registrar pedido manual
              </h3>
              <button
                type="button"
                onClick={() => setManualModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nome do cliente *
                </label>
                <input
                  type="text"
                  required
                  value={manualClientName}
                  onChange={(e) => setManualClientName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  WhatsApp / Telefone
                </label>
                <input
                  type="text"
                  value={manualClientPhone}
                  onChange={(e) => setManualClientPhone(e.target.value)}
                  placeholder="(11) 99999-9999"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Selecione os itens do cardápio
              </label>
              <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-48 overflow-y-auto">
                {orderConfig.catalog
                  .filter((p) => p.available !== false)
                  .map((p) => {
                    const qty = manualCart[p.id] || 0;
                    return (
                      <div
                        key={p.id}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-800 truncate">{p.name}</p>
                          <p className="text-[11px] text-emerald-700 font-semibold">
                            {formatCurrencyBrl(p.price)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setManualCart((prev) => ({
                                ...prev,
                                [p.id]: Math.max(0, (prev[p.id] || 0) - 1),
                              }))
                            }
                            className="w-6 h-6 rounded border border-slate-200 text-slate-700 font-bold cursor-pointer"
                          >
                            -
                          </button>
                          <span className="w-5 text-center font-bold text-slate-900">{qty}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setManualCart((prev) => ({
                                ...prev,
                                [p.id]: (prev[p.id] || 0) + 1,
                              }))
                            }
                            className="w-6 h-6 rounded border border-slate-200 text-slate-700 font-bold cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Modalidade</label>
                <select
                  value={manualFulfillment}
                  onChange={(e) =>
                    setManualFulfillment(e.target.value as 'entrega' | 'retirada')
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="entrega">Entrega (Delivery)</option>
                  <option value="retirada">Retirada no local</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Pagamento</label>
                <select
                  value={manualPayment}
                  onChange={(e) => setManualPayment(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  {orderConfig.paymentMethods.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {manualFulfillment === 'entrega' && (
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Endereço de entrega
                </label>
                <input
                  type="text"
                  value={manualAddress}
                  onChange={(e) => setManualAddress(e.target.value)}
                  placeholder="Rua, número, bairro..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Observações</label>
              <input
                type="text"
                value={manualNotes}
                onChange={(e) => setManualNotes(e.target.value)}
                placeholder="Ex.: Sem cebola, troco para R$ 50..."
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setManualModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold cursor-pointer"
              >
                Criar pedido
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

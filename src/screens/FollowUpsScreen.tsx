import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Loader2,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  Save,
  Search,
  Send,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  X,
  Zap,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import { Contact, Conversation, FollowUpItem, FollowUpRule } from '../types/crm';
import {
  computeFollowUpGroup,
  getLocalIsoDate,
  getTimeWithOffset,
  interpolateTemplate,
} from '../utils/crmHelpers';

export const FollowUpsScreen: React.FC = () => {
  const {
    activeCompany,
    activeUser,
    updateActiveCompany,
    openConversationForContact,
    scheduleFollowUpOnServer,
    cancelFollowUpOnServer,
    sendFollowUpNow,
    showToast,
  } = useCrm();

  const [showCompleted, setShowCompleted] = useState(false);
  const [templateDraft, setTemplateDraft] = useState(
    activeCompany.settings.followupTemplate
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [contactMode, setContactMode] = useState<'select' | 'new'>('select');
  const [contactSearch, setContactSearch] = useState('');
  const [contactId, setContactId] = useState(activeCompany.contacts[0]?.id || '');
  const [newContactName, setNewContactName] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [reason, setReason] = useState('');
  const [dueDate, setDueDate] = useState(() => getLocalIsoDate());
  const [dueTime, setDueTime] = useState(() => getTimeWithOffset(5));
  const [assigneeId, setAssigneeId] = useState(activeUser.id);
  const [autoSend, setAutoSend] = useState(true);
  const [customMessage, setCustomMessage] = useState('');
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [togglingAutoId, setTogglingAutoId] = useState<string | null>(null);

  // Editar follow-up agendado (com confirmação)
  const [editingFollowUpId, setEditingFollowUpId] = useState<string | null>(null);
  const [editingFollowUpContactName, setEditingFollowUpContactName] = useState('');
  const [pendingFollowUpEditConfirm, setPendingFollowUpEditConfirm] = useState<{
    id: string;
    contactName: string;
    reason: string;
    dueDate: string;
    dueTime: string;
    assigneeId: string;
    autoSend: boolean;
    customMessage: string;
  } | null>(null);

  // Editar modelo de mensagem automática de follow-up (com confirmação)
  const [isEditingTemplate, setIsEditingTemplate] = useState(false);
  const [confirmTemplateSaveOpen, setConfirmTemplateSaveOpen] = useState(false);

  // Regras automáticas: Adicionar / Editar / Excluir
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleTitle, setRuleTitle] = useState('');
  const [ruleDescription, setRuleDescription] = useState('');
  const [ruleTriggerDays, setRuleTriggerDays] = useState(3);
  const [ruleTemplateName, setRuleTemplateName] = useState('Retomar contato');
  const [ruleActive, setRuleActive] = useState(true);
  const [deleteRuleTarget, setDeleteRuleTarget] = useState<FollowUpRule | null>(null);

  const isWhatsAppConnected = activeCompany.whatsapp.status === 'conectado';

  const visibleItems = activeCompany.followups.filter((f) =>
    showCompleted ? true : f.status === 'pendente'
  );

  const filteredModalContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return activeCompany.contacts.slice(0, 120);
    return activeCompany.contacts
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q)
      )
      .slice(0, 120);
  }, [activeCompany.contacts, contactSearch]);

  const buildDefaultMessage = (
    targetContactIdOrName: string,
    targetAssigneeId: string,
    isDirectName = false
  ) => {
    let clientFirstName = 'Cliente';
    if (isDirectName) {
      const clean = targetContactIdOrName.trim();
      clientFirstName = clean ? clean.split(' ')[0] : 'Cliente';
    } else {
      const ct = activeCompany.contacts.find((c) => c.id === targetContactIdOrName);
      clientFirstName = (ct?.name || 'Cliente').split(' ')[0];
    }
    const asg = activeCompany.users.find((u) => u.id === targetAssigneeId);
    return interpolateTemplate(templateDraft, {
      nome: clientFirstName,
      atendente: (asg?.name || activeUser.name).split(' ')[0],
    });
  };

  const openNewModal = () => {
    const hasContacts = activeCompany.contacts.length > 0;
    const defaultContactId = activeCompany.contacts[0]?.id || '';
    setEditingFollowUpId(null);
    setEditingFollowUpContactName('');
    setContactMode(hasContacts ? 'select' : 'new');
    setContactSearch('');
    setContactId(defaultContactId);
    setNewContactName('');
    setNewContactPhone('');
    setReason('');
    setDueDate(getLocalIsoDate());
    setDueTime(getTimeWithOffset(5));
    setAssigneeId(activeUser.id);
    setAutoSend(true);
    if (hasContacts && defaultContactId) {
      setCustomMessage(buildDefaultMessage(defaultContactId, activeUser.id));
    } else {
      setCustomMessage(buildDefaultMessage('Cliente', activeUser.id, true));
    }
    setModalOpen(true);
  };

  const openEditFollowUpModal = (item: FollowUpItem) => {
    setEditingFollowUpId(item.id);
    setEditingFollowUpContactName(item.contactName);
    setContactMode('select');
    setContactId(item.contactId);
    setReason(item.reason);
    setDueDate(item.dueDate);
    setDueTime(item.dueTime);
    setAssigneeId(item.assigneeId);
    setAutoSend(Boolean(item.autoSend));
    setCustomMessage(
      item.customMessage?.trim() ||
        buildDefaultMessage(item.contactId, item.assigneeId)
    );
    setModalOpen(true);
  };

  const handleNewNameChange = (val: string) => {
    setNewContactName(val);
    setCustomMessage(buildDefaultMessage(val, assigneeId, true));
  };

  const handleSwitchToNewContact = (presetName = '') => {
    setContactMode('new');
    const initialName = presetName || newContactName;
    if (presetName) {
      setNewContactName(presetName);
    }
    setCustomMessage(buildDefaultMessage(initialName || 'Cliente', assigneeId, true));
  };

  const handleSwitchToSelect = () => {
    setContactMode('select');
    const targetId = contactId || activeCompany.contacts[0]?.id || '';
    if (targetId) {
      setContactId(targetId);
      setCustomMessage(buildDefaultMessage(targetId, assigneeId));
    }
  };

  const groups: {
    key: FollowUpItem['group'];
    title: string;
    subtitle: string;
    accentClass: string;
    badgeClass: string;
  }[] = [
    {
      key: 'atrasados',
      title: 'Atrasados',
      subtitle: 'Requerem contato prioritário',
      accentClass: 'text-red-700',
      badgeClass: 'bg-red-50 text-red-700 border-red-200',
    },
    {
      key: 'hoje',
      title: 'Hoje',
      subtitle: 'Previstos para hoje',
      accentClass: 'text-amber-700',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    },
    {
      key: 'proximos',
      title: 'Próximos',
      subtitle: 'Agendados para os próximos dias',
      accentClass: 'text-slate-700',
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    },
  ];

  const handleToggleRule = (ruleId: string) => {
    updateActiveCompany((comp) => ({
      ...comp,
      followupRules: comp.followupRules.map((r) =>
        r.id === ruleId ? { ...r, active: !r.active } : r
      ),
    }));
    showToast('Regra automática atualizada.', 'info');
  };

  const openNewRuleModal = () => {
    setEditingRuleId(null);
    setRuleTitle('');
    setRuleDescription('');
    setRuleTriggerDays(3);
    setRuleTemplateName(activeCompany.templates?.[0]?.name || 'Retomar contato');
    setRuleActive(true);
    setRuleModalOpen(true);
  };

  const openEditRuleModal = (rule: FollowUpRule) => {
    setEditingRuleId(rule.id);
    setRuleTitle(rule.title);
    setRuleDescription(rule.description);
    setRuleTriggerDays(rule.triggerDays || 1);
    setRuleTemplateName(rule.templateName || 'Retomar contato');
    setRuleActive(rule.active);
    setRuleModalOpen(true);
  };

  const handleSaveRule = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = ruleTitle.trim();
    if (!cleanTitle) {
      showToast('Por favor, informe o título da regra.', 'warning');
      return;
    }

    if (editingRuleId) {
      updateActiveCompany((comp) => ({
        ...comp,
        followupRules: comp.followupRules.map((r) =>
          r.id === editingRuleId
            ? {
                ...r,
                title: cleanTitle,
                description: ruleDescription.trim(),
                triggerDays: Math.max(1, Number(ruleTriggerDays) || 1),
                templateName: ruleTemplateName.trim() || 'Retomar contato',
                active: ruleActive,
              }
            : r
        ),
      }));
      showToast('Regra automática atualizada com sucesso.', 'success');
    } else {
      const newRule: FollowUpRule = {
        id: `rule-${Date.now()}`,
        title: cleanTitle,
        description: ruleDescription.trim(),
        triggerDays: Math.max(1, Number(ruleTriggerDays) || 1),
        templateName: ruleTemplateName.trim() || 'Retomar contato',
        active: ruleActive,
      };
      updateActiveCompany((comp) => ({
        ...comp,
        followupRules: [newRule, ...comp.followupRules],
      }));
      showToast('Nova regra automática criada com sucesso.', 'success');
    }

    setRuleModalOpen(false);
  };

  const handlePromptDeleteRule = (rule: FollowUpRule) => {
    setDeleteRuleTarget(rule);
  };

  const handleConfirmDeleteRule = () => {
    if (!deleteRuleTarget) return;
    const deletedTitle = deleteRuleTarget.title;
    updateActiveCompany((comp) => ({
      ...comp,
      followupRules: comp.followupRules.filter((r) => r.id !== deleteRuleTarget.id),
    }));
    setDeleteRuleTarget(null);
    showToast(`Regra "${deletedTitle}" excluída com sucesso.`, 'success');
  };

  const handleApplyActiveRules = async () => {
    const activeRules = activeCompany.followupRules.filter((r) => r.active);
    if (activeRules.length === 0) {
      showToast('Ative pelo menos uma regra automática primeiro.', 'warning');
      return;
    }

    const candidates = activeCompany.conversations.filter((conv) => {
      if (conv.status === 'finalizada') return false;
      const contact = activeCompany.contacts.find((c) => c.id === conv.contactId);
      if (!contact || contact.optedOut) return false;
      const alreadyPending = activeCompany.followups.some(
        (f) => f.contactId === contact.id && f.status === 'pendente'
      );
      return !alreadyPending && conv.unanswered;
    });

    if (candidates.length === 0) {
      showToast(
        'Todas as conversas abertas sem resposta já possuem follow-up pendente.',
        'info'
      );
      return;
    }

    const primaryRule = activeRules[0];
    const nowDate = getLocalIsoDate();
    const sendTime = getTimeWithOffset(1);
    const createdItems: FollowUpItem[] = [];

    for (const conv of candidates.slice(0, 10)) {
      const contact = activeCompany.contacts.find((c) => c.id === conv.contactId);
      if (!contact) continue;
      const assignee = activeCompany.users.find((u) => u.id === conv.assigneeId);
      const body = interpolateTemplate(templateDraft, {
        nome: contact.name.split(' ')[0],
        atendente: (assignee?.name || activeUser.name).split(' ')[0],
      });
      const newFu: FollowUpItem = {
        id: `fu-rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        contactId: contact.id,
        contactName: contact.name,
        reason: `Regra automática: ${primaryRule.title}`,
        assigneeId: conv.assigneeId || activeUser.id,
        dueDate: nowDate,
        dueTime: sendTime,
        status: 'pendente',
        group: 'hoje',
        autoSend: true,
        customMessage: body,
        autoSendStatus: 'agendado',
      };
      createdItems.push(newFu);
    }

    updateActiveCompany((comp) => ({
      ...comp,
      followups: [...createdItems, ...comp.followups],
    }));

    let scheduledCount = 0;
    for (const item of createdItems) {
      const res = await scheduleFollowUpOnServer(item);
      if (res.ok) scheduledCount += 1;
    }

    showToast(
      `${createdItems.length} follow-up(s) criado(s) e ${scheduledCount} agendado(s) para envio automático às ${sendTime}.`,
      'success'
    );
  };

  const handleToggleAutoSend = async (item: FollowUpItem) => {
    if (item.status === 'concluido') return;
    setTogglingAutoId(item.id);
    const nextAuto = !item.autoSend;

    if (nextAuto) {
      const updatedItem: FollowUpItem = {
        ...item,
        autoSend: true,
        autoSendStatus: 'agendado',
        autoSendError: undefined,
      };
      const res = await scheduleFollowUpOnServer(updatedItem);
      setTogglingAutoId(null);
      if (!res.ok) {
        showToast(res.error || 'Não foi possível ativar o envio automático.', 'warning');
        return;
      }
      updateActiveCompany((comp) => ({
        ...comp,
        followups: comp.followups.map((f) =>
          f.id === item.id ? updatedItem : f
        ),
      }));
      showToast(
        `Envio automático ativado para ${item.contactName} (${item.dueDate
          .split('-')
          .reverse()
          .join('/')} às ${item.dueTime}).`,
        'success'
      );
    } else {
      await cancelFollowUpOnServer(item.id);
      setTogglingAutoId(null);
      updateActiveCompany((comp) => ({
        ...comp,
        followups: comp.followups.map((f) =>
          f.id === item.id
            ? {
                ...f,
                autoSend: false,
                autoSendStatus: undefined,
                autoSendError: undefined,
              }
            : f
        ),
      }));
      showToast('Envio automático desativado para este follow-up.', 'info');
    }
  };

  const handleComplete = async (item: FollowUpItem) => {
    const nextStatus = item.status === 'pendente' ? 'concluido' : 'pendente';
    if (nextStatus === 'concluido') {
      await cancelFollowUpOnServer(item.id);
    }
    updateActiveCompany((comp) => ({
      ...comp,
      followups: comp.followups.map((f) =>
        f.id === item.id ? { ...f, status: nextStatus } : f
      ),
    }));
    showToast('Status do follow-up atualizado.', 'success');
  };

  const handleSendNow = async (item: FollowUpItem) => {
    setSendingId(item.id);
    const res = await sendFollowUpNow(item);
    setSendingId(null);
    if (res.ok) {
      showToast(`Follow-up enviado para ${item.contactName} via WhatsApp!`, 'success');
    } else {
      showToast(res.error || 'Não foi possível enviar agora.', 'warning');
    }
  };

  const handleOpenInInbox = (item: FollowUpItem) => {
    const assignee = activeCompany.users.find((u) => u.id === item.assigneeId);
    const body =
      item.customMessage?.trim() ||
      interpolateTemplate(templateDraft, {
        nome: item.contactName.split(' ')[0],
        atendente: (assignee?.name || activeUser.name).split(' ')[0],
      });
    openConversationForContact(item.contactId, body);
  };

  const handleRequestSaveTemplate = () => {
    if (!templateDraft.trim()) {
      showToast('Digite o texto do modelo de mensagem antes de salvar.', 'warning');
      return;
    }
    setConfirmTemplateSaveOpen(true);
  };

  const handleConfirmSaveTemplate = () => {
    updateActiveCompany((comp) => ({
      ...comp,
      settings: {
        ...comp.settings,
        followupTemplate: templateDraft.trim(),
      },
    }));
    setConfirmTemplateSaveOpen(false);
    setIsEditingTemplate(false);
    showToast('Modelo de mensagem de follow-up atualizado com sucesso!', 'success');
  };

  const handleConfirmEditFollowUp = async () => {
    if (!pendingFollowUpEditConfirm) return;
    const payload = pendingFollowUpEditConfirm;
    const existing = activeCompany.followups.find((f) => f.id === payload.id);
    if (!existing) {
      setPendingFollowUpEditConfirm(null);
      return;
    }

    const updatedItem: FollowUpItem = {
      ...existing,
      reason: payload.reason,
      dueDate: payload.dueDate,
      dueTime: payload.dueTime,
      group: computeFollowUpGroup(payload.dueDate, payload.dueTime),
      assigneeId: payload.assigneeId,
      autoSend: payload.autoSend,
      customMessage: payload.customMessage,
      autoSendStatus: payload.autoSend ? 'agendado' : undefined,
      autoSendError: undefined,
    };

    updateActiveCompany((comp) => ({
      ...comp,
      followups: comp.followups.map((f) =>
        f.id === updatedItem.id ? updatedItem : f
      ),
    }));

    await cancelFollowUpOnServer(updatedItem.id);
    if (updatedItem.autoSend) {
      const res = await scheduleFollowUpOnServer(updatedItem);
      if (!res.ok) {
        showToast(
          res.error ||
            'Alteração salva, mas não foi possível reagendar o envio automático no servidor.',
          'warning'
        );
      } else {
        showToast(
          `Mensagem automática de ${updatedItem.contactName} atualizada e reagendada!`,
          'success'
        );
      }
    } else {
      showToast(
        `Follow-up de ${updatedItem.contactName} atualizado com sucesso!`,
        'success'
      );
    }

    setPendingFollowUpEditConfirm(null);
    setModalOpen(false);
    setEditingFollowUpId(null);
    setEditingFollowUpContactName('');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      showToast('Por favor, informe o motivo ou ação do follow-up.', 'warning');
      return;
    }

    if (editingFollowUpId) {
      setPendingFollowUpEditConfirm({
        id: editingFollowUpId,
        contactName: editingFollowUpContactName || 'Contato',
        reason: reason.trim(),
        dueDate,
        dueTime,
        assigneeId,
        autoSend,
        customMessage: customMessage.trim(),
      });
      return;
    }

    let targetContact: Contact | undefined;

    if (contactMode === 'new') {
      const cleanName = newContactName.trim();
      const rawPhone = newContactPhone.trim();
      const digits = rawPhone.replace(/\D/g, '');

      if (!cleanName) {
        showToast('Informe o nome do novo contato.', 'warning');
        return;
      }
      if (digits.length < 8) {
        showToast('Informe um número de telefone/WhatsApp com DDD válido.', 'warning');
        return;
      }

      // Check if a contact with this phone already exists in contacts
      const existing = activeCompany.contacts.find((c) => {
        const cDigits = c.phone.replace(/\D/g, '');
        return (
          cDigits === digits ||
          (digits.length >= 8 && cDigits.endsWith(digits.slice(-8)))
        );
      });

      if (existing) {
        targetContact = existing;
      } else {
        const newContact: Contact = {
          id: `ct-${Date.now()}`,
          name: cleanName,
          phone: rawPhone,
          address: 'Endereço a confirmar',
          nicheValue: 'Follow-up',
          propertyType: 'A definir',
          tags: ['Follow-up'],
          assigneeId: assigneeId || activeUser.id,
          notes: 'Cadastrado no agendamento de follow-up',
          source: 'manual',
          createdAt: new Date().toLocaleDateString('pt-BR'),
        };

        const newConv: Conversation = {
          id: `conv-${Date.now()}`,
          contactId: newContact.id,
          sectorId: activeCompany.sectors[0]?.id || 'sec-comercial',
          assigneeId: assigneeId || activeUser.id,
          status: 'aberta',
          unreadCount: 0,
          unanswered: false,
          lastMessage: 'Contato cadastrado no agendamento de follow-up',
          lastMessageTime: 'Agora',
          startedAt: new Date().toLocaleTimeString('pt-BR', {
            hour: '2-digit',
            minute: '2-digit',
          }),
          durationMinutes: 1,
          firstResponseMinutes: 1,
          transfersCount: 0,
          messages: [
            {
              id: `sys-${Date.now()}`,
              sender: 'system',
              type: 'system',
              text: `Contato cadastrado por ${activeUser.name} no agendamento de follow-up.`,
              timestamp: 'Agora',
            },
          ],
        };

        targetContact = newContact;
        updateActiveCompany((comp) => ({
          ...comp,
          contacts: [newContact, ...comp.contacts],
          conversations: [newConv, ...comp.conversations],
        }));
      }
    } else {
      targetContact = activeCompany.contacts.find((c) => c.id === contactId);
      if (!targetContact) {
        showToast(
          'Selecione um contato existente ou clique em "+ Novo contato".',
          'warning'
        );
        return;
      }
    }

    const group = computeFollowUpGroup(dueDate, dueTime);
    const finalMessage =
      customMessage.trim() ||
      buildDefaultMessage(
        contactMode === 'new' ? targetContact.name : targetContact.id,
        assigneeId,
        contactMode === 'new'
      );

    const newItem: FollowUpItem = {
      id: `fu-${Date.now()}`,
      contactId: targetContact.id,
      contactName: targetContact.name,
      reason: reason.trim(),
      assigneeId,
      dueDate,
      dueTime,
      status: 'pendente',
      group,
      autoSend,
      customMessage: finalMessage,
      autoSendStatus: autoSend ? 'agendado' : undefined,
    };

    updateActiveCompany((comp) => ({
      ...comp,
      followups: [newItem, ...comp.followups],
    }));

    setReason('');
    setNewContactName('');
    setNewContactPhone('');
    setModalOpen(false);

    if (autoSend) {
      const res = await scheduleFollowUpOnServer(newItem);
      if (res.ok) {
        showToast(
          `Follow-up agendado com sucesso para ${targetContact.name} em ${dueDate
            .split('-')
            .reverse()
            .join('/')} às ${dueTime}.`,
          'success'
        );
      } else {
        updateActiveCompany((comp) => ({
          ...comp,
          followups: comp.followups.map((f) =>
            f.id === newItem.id
              ? { ...f, autoSendStatus: 'erro', autoSendError: res.error }
              : f
          ),
        }));
        showToast(
          res.error || 'Follow-up salvo, mas houve erro ao agendar o envio automático.',
          'warning'
        );
      }
    } else {
      showToast(
        `Follow-up manual salvo com sucesso para ${targetContact.name}.`,
        'success'
      );
    }
  };

  const insertVar = (v: string) => {
    setTemplateDraft((prev) => `${prev}${prev.endsWith(' ') ? '' : ' '}${v}`);
  };

  const autoScheduledCount = activeCompany.followups.filter(
    (f) => f.status === 'pendente' && f.autoSend && f.autoSendStatus !== 'erro'
  ).length;

  return (
    <div className="p-4 lg:p-6 max-w-[1440px] mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            Follow-ups e retornos programados
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            {autoScheduledCount > 0
              ? `${autoScheduledCount} envio(s) automático(s) programado(s) no servidor`
              : 'Agende mensagens com envio automático no WhatsApp na data e horário definidos.'}
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowCompleted((v) => !v)}
            className="px-3.5 py-2 rounded-[10px] border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 whitespace-nowrap"
          >
            {showCompleted ? 'Ocultar concluídos' : 'Mostrar concluídos'}
          </button>
          <button
            type="button"
            onClick={openNewModal}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Novo follow-up
          </button>
        </div>
      </div>

      {!isWhatsAppConnected && (
        <div className="bg-amber-50 border border-amber-200 rounded-[12px] px-4 py-3 flex items-center gap-2.5 text-xs text-amber-900">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            Conecte o WhatsApp na aba <strong>Conexão WhatsApp</strong> para que os follow-ups automáticos sejam disparados no horário programado.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Grouped Follow-ups */}
        <div className="xl:col-span-8 space-y-5">
          {groups.map((grp) => {
            const items = visibleItems.filter(
              (f) => computeFollowUpGroup(f.dueDate, f.dueTime) === grp.key
            );
            return (
              <div
                key={grp.key}
                className="bg-white border border-slate-200/80 rounded-[12px] overflow-hidden"
              >
                <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    {grp.key === 'atrasados' ? (
                      <AlertCircle className="w-4 h-4 text-red-600" />
                    ) : (
                      <CalendarClock className="w-4 h-4 text-amber-600" />
                    )}
                    <h3 className={`font-display font-bold text-sm ${grp.accentClass}`}>
                      {grp.title}
                    </h3>
                    <span className="text-xs text-slate-400 hidden sm:inline">
                      · {grp.subtitle}
                    </span>
                  </div>
                  <span
                    className={`text-xs font-semibold px-2 py-0.5 rounded-md border tabular-nums ${grp.badgeClass}`}
                  >
                    {items.length}
                  </span>
                </div>

                {items.length === 0 ? (
                  <div className="px-5 py-6 text-xs text-slate-500">
                    Nenhum item em {grp.title.toLowerCase()}.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {items.map((item) => {
                      const assignee = activeCompany.users.find(
                        (u) => u.id === item.assigneeId
                      );
                      const isDone = item.status === 'concluido';
                      const isSending = sendingId === item.id;
                      const isToggling = togglingAutoId === item.id;

                      return (
                        <div
                          key={item.id}
                          className={`px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                            isDone ? 'opacity-65 bg-slate-50/60' : 'hover:bg-slate-50/70'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span
                                className={`text-sm font-semibold text-slate-900 ${
                                  isDone ? 'line-through' : ''
                                }`}
                              >
                                {item.contactName}
                              </span>
                              {grp.key === 'atrasados' && !isDone && (
                                <span className="text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 px-1.5 py-0.5 rounded">
                                  Atrasado
                                </span>
                              )}
                              {!isDone && item.autoSend && item.autoSendStatus !== 'erro' && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                  <Zap className="w-3 h-3" />
                                  Envio automático ativo
                                </span>
                              )}
                              {item.autoSendStatus === 'enviado' && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                  <CheckCircle2 className="w-3 h-3" />
                                  Enviado{item.autoSentAt ? ` às ${item.autoSentAt}` : ''}
                                </span>
                              )}
                              {!isDone && item.autoSendStatus === 'erro' && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 px-1.5 py-0.5 rounded">
                                  <AlertCircle className="w-3 h-3" />
                                  Erro no envio automático
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-600 mt-0.5">
                              {item.reason}
                            </p>
                            {!isDone && item.autoSendError && (
                              <p className="text-[11px] text-red-600 mt-1">
                                {item.autoSendError}
                              </p>
                            )}
                            <div className="flex items-center gap-2 mt-1.5 text-[11px] text-slate-500 tabular-nums flex-wrap">
                              <span className="inline-flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                {item.dueDate.split('-').reverse().join('/')} às{' '}
                                {item.dueTime}
                              </span>
                              <span>·</span>
                              <span>Responsável: {assignee?.name || 'Equipe'}</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 flex-wrap">
                            {!isDone && (
                              <button
                                type="button"
                                onClick={() => openEditFollowUpModal(item)}
                                title="Editar mensagem e agendamento deste follow-up"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-violet-50 hover:border-violet-300 hover:text-[#6D28D9] text-xs font-medium whitespace-nowrap transition-colors"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                Editar
                              </button>
                            )}
                            {!isDone && (
                              <button
                                type="button"
                                disabled={isToggling}
                                onClick={() => void handleToggleAutoSend(item)}
                                title={
                                  item.autoSend
                                    ? 'Desativar envio automático'
                                    : 'Ativar envio automático no horário agendado'
                                }
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
                                  item.autoSend
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                    : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                                }`}
                              >
                                <Zap className="w-3.5 h-3.5" />
                                {isToggling
                                  ? '...'
                                  : item.autoSend
                                  ? 'Auto: ON'
                                  : 'Auto: OFF'}
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={isSending}
                              onClick={() => void handleSendNow(item)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-xs font-medium whitespace-nowrap"
                            >
                              {isSending ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Send className="w-3.5 h-3.5" />
                              )}
                              {isSending ? 'Enviando...' : 'Enviar agora'}
                            </button>

                            <button
                              type="button"
                              onClick={() => handleOpenInInbox(item)}
                              title="Abrir conversa na Caixa de entrada"
                              className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleComplete(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-xs font-medium whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                              {isDone ? 'Reabrir' : 'Concluir'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Right: Automatic Rules + Message Template */}
        <div className="xl:col-span-4 space-y-5">
          {/* Automatic Rules */}
          <div className="bg-white border border-slate-200/80 rounded-[12px] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-600" />
                <h3 className="font-display font-bold text-sm text-slate-900">
                  Regras automáticas
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={openNewRuleModal}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#6D28D9] hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Nova regra
                </button>
                <span className="text-slate-300">·</span>
                <button
                  type="button"
                  onClick={() => void handleApplyActiveRules()}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:underline"
                >
                  <Play className="w-3 h-3" />
                  Executar agora
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {activeCompany.followupRules.map((rule) => (
                <div
                  key={rule.id}
                  className="p-3.5 rounded-[10px] bg-[#F4F6F8] border border-slate-200/70 flex flex-col gap-2.5 transition-all hover:border-slate-300"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-slate-900">
                          {rule.title}
                        </span>
                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 tabular-nums">
                          {rule.triggerDays === 1 ? '1 dia' : `${rule.triggerDays} dias`}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                        {rule.description}
                      </p>
                      <div className="text-[11px] text-slate-500 mt-1.5 flex items-center gap-1.5 flex-wrap">
                        <span>Modelo:</span>
                        <span className="font-medium text-slate-700 bg-white px-2 py-0.5 rounded border border-slate-200">
                          {rule.templateName}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={rule.active}
                      onClick={() => handleToggleRule(rule.id)}
                      title={rule.active ? 'Desativar regra' : 'Ativar regra'}
                      className={`w-10 h-6 rounded-full transition-colors relative shrink-0 ${
                        rule.active ? 'bg-emerald-600' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`block w-4 h-4 rounded-full bg-white shadow-xs transition-transform ${
                          rule.active ? 'translate-x-5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-200/60">
                    <button
                      type="button"
                      onClick={() => openEditRuleModal(rule)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-[#6D28D9] px-2 py-1 rounded hover:bg-slate-200/50 transition-colors"
                    >
                      <Pencil className="w-3 h-3" />
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePromptDeleteRule(rule)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-red-600 hover:text-red-700 px-2 py-1 rounded hover:bg-red-50 transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                      Excluir
                    </button>
                  </div>
                </div>
              ))}

              {activeCompany.followupRules.length === 0 && (
                <div className="p-4 rounded-[10px] bg-slate-50 border border-slate-200 text-center space-y-2">
                  <p className="text-xs text-slate-500">
                    Nenhuma regra automática cadastrada.
                  </p>
                  <button
                    type="button"
                    onClick={openNewRuleModal}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-medium"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Criar primeira regra
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Message Template with {nome} and {atendente} */}
          <div className="bg-white border border-slate-200/80 rounded-[12px] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display font-bold text-sm text-slate-900">
                Modelo de mensagem de follow-up
              </h3>
              {!isEditingTemplate && (
                <button
                  type="button"
                  onClick={() => {
                    setTemplateDraft(activeCompany.settings.followupTemplate);
                    setIsEditingTemplate(true);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-violet-50 hover:border-violet-300 hover:text-[#6D28D9] text-slate-700 text-xs font-semibold transition-colors"
                >
                  <Pencil className="w-3 h-3" />
                  Editar
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Usado automaticamente nos disparos agendados e ao clicar em &ldquo;Enviar agora&rdquo;.
            </p>
            {isEditingTemplate ? (
              <>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => insertVar('{nome}')}
                    className="px-2 py-1 rounded-md bg-purple-50 text-[#6D28D9] text-xs font-semibold hover:bg-purple-100"
                  >
                    + {'{nome}'}
                  </button>
                  <button
                    type="button"
                    onClick={() => insertVar('{atendente}')}
                    className="px-2 py-1 rounded-md bg-purple-50 text-[#6D28D9] text-xs font-semibold hover:bg-purple-100"
                  >
                    + {'{atendente}'}
                  </button>
                </div>
                <textarea
                  rows={4}
                  value={templateDraft}
                  onChange={(e) => setTemplateDraft(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-[#6D28D9]"
                />
                <div className="p-3 rounded-lg bg-[#EFEAE2] border border-slate-200 text-xs text-slate-800">
                  <div className="text-[10px] font-semibold text-slate-500 mb-1">
                    Prévia preenchida
                  </div>
                  {interpolateTemplate(templateDraft, {
                    nome: 'Marina',
                    atendente: activeUser.name.split(' ')[0],
                  })}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTemplateDraft(activeCompany.settings.followupTemplate);
                      setIsEditingTemplate(false);
                    }}
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleRequestSaveTemplate}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Salvar modelo
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                  {activeCompany.settings.followupTemplate}
                </div>
                <div className="p-3 rounded-lg bg-[#EFEAE2] border border-slate-200 text-xs text-slate-800">
                  <div className="text-[10px] font-semibold text-slate-500 mb-1">
                    Prévia preenchida
                  </div>
                  {interpolateTemplate(activeCompany.settings.followupTemplate, {
                    nome: 'Marina',
                    atendente: activeUser.name.split(' ')[0],
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Modal: Novo / Editar Follow-up */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-[12px] border border-slate-200 shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900">
                {editingFollowUpId
                  ? 'Editar mensagem automática / follow-up'
                  : 'Agendar novo follow-up'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setModalOpen(false);
                  setEditingFollowUpId(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleCreate(e)} className="p-5 space-y-4">
              {/* Destinatário: Selecionar existente ou Criar novo */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Destinatário do follow-up
                </label>

                {editingFollowUpId ? (
                  <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 text-sm font-semibold text-slate-800">
                    {editingFollowUpContactName}
                  </div>
                ) : (
                  <>
                {/* Alternador de Modo */}
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg mb-3">
                  <button
                    type="button"
                    onClick={handleSwitchToSelect}
                    className={`flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-md text-xs font-medium transition-colors ${
                      contactMode === 'select'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    Contato existente ({activeCompany.contacts.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchToNewContact()}
                    className={`flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-md text-xs font-medium transition-colors ${
                      contactMode === 'new'
                        ? 'bg-[#6D28D9] text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    + Novo contato
                  </button>
                </div>

                {contactMode === 'select' ? (
                  <div className="space-y-2">
                    {activeCompany.contacts.length === 0 ? (
                      <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                        <p className="font-medium">Nenhum contato cadastrado no momento.</p>
                        <p className="text-[11px] text-amber-800/90 mt-1">
                          Cadastre o contato diretamente preenchendo o nome e telefone.
                        </p>
                        <button
                          type="button"
                          onClick={() => handleSwitchToNewContact()}
                          className="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#6D28D9] text-white text-xs font-medium hover:bg-[#5B21B6]"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          Cadastrar novo contato
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={contactSearch}
                            onChange={(e) => setContactSearch(e.target.value)}
                            placeholder="Filtrar contato por nome ou número..."
                            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 focus:outline-none focus:border-[#6D28D9]"
                          />
                        </div>

                        {filteredModalContacts.length > 0 ? (
                          <select
                            value={contactId}
                            onChange={(e) => {
                              const nextId = e.target.value;
                              setContactId(nextId);
                              setCustomMessage(buildDefaultMessage(nextId, assigneeId));
                            }}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:border-[#6D28D9]"
                          >
                            {filteredModalContacts.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name} · {c.phone}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-2">
                            <p>
                              Nenhum contato encontrado para &quot;{contactSearch}&quot;.
                            </p>
                            <button
                              type="button"
                              onClick={() => handleSwitchToNewContact(contactSearch)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#6D28D9] text-white text-xs font-medium hover:bg-[#5B21B6]"
                            >
                              <UserPlus className="w-3.5 h-3.5" />
                              Cadastrar &quot;{contactSearch}&quot; como novo contato
                            </button>
                          </div>
                        )}

                        <div className="flex items-center justify-between pt-0.5">
                          <span className="text-[11px] text-slate-500">
                            Não encontrou na lista?
                          </span>
                          <button
                            type="button"
                            onClick={() => handleSwitchToNewContact(contactSearch)}
                            className="text-[11px] font-semibold text-[#6D28D9] hover:underline inline-flex items-center gap-1"
                          >
                            <UserPlus className="w-3 h-3" />
                            Cadastrar novo contato
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  <div className="p-3.5 rounded-xl bg-purple-50/60 border border-purple-200/80 space-y-3">
                    <div className="flex items-center justify-between text-xs text-purple-900 font-semibold">
                      <span className="flex items-center gap-1.5">
                        <UserPlus className="w-4 h-4 text-[#6D28D9]" />
                        Cadastrar novo contato para o follow-up
                      </span>
                      {activeCompany.contacts.length > 0 && (
                        <button
                          type="button"
                          onClick={handleSwitchToSelect}
                          className="text-[11px] font-normal text-purple-700 hover:underline"
                        >
                          Voltar para lista existente
                        </button>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Nome do contato <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        required={contactMode === 'new'}
                        value={newContactName}
                        onChange={(e) => handleNewNameChange(e.target.value)}
                        placeholder="Ex.: Carlos Eduardo Silva"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:border-[#6D28D9]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Telefone / WhatsApp com DDD <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="tel"
                        required={contactMode === 'new'}
                        value={newContactPhone}
                        onChange={(e) => setNewContactPhone(e.target.value)}
                        placeholder="Ex.: (11) 98765-4321 ou 5511987654321"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:border-[#6D28D9]"
                      />
                      <p className="text-[11px] text-slate-500 mt-1">
                        O contato será salvo automaticamente no CRM e o follow-up será disparado para este número.
                      </p>
                    </div>
                  </div>
                )}
                  </>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Motivo / Ação
                </label>
                <input
                  type="text"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Ex.: Retomar orçamento enviado há 3 dias"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Data
                  </label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Horário
                  </label>
                  <input
                    type="time"
                    value={dueTime}
                    onChange={(e) => setDueTime(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Responsável
                </label>
                <select
                  value={assigneeId}
                  onChange={(e) => {
                    const nextAsg = e.target.value;
                    setAssigneeId(nextAsg);
                    if (contactMode === 'new') {
                      setCustomMessage(
                        buildDefaultMessage(newContactName || 'Cliente', nextAsg, true)
                      );
                    } else {
                      setCustomMessage(buildDefaultMessage(contactId, nextAsg));
                    }
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {[...activeCompany.users]
                    .sort((a, b) =>
                      a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' })
                    )
                    .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Mensagem a ser enviada no WhatsApp
                </label>
                <textarea
                  rows={3}
                  value={customMessage}
                  onChange={(e) => setCustomMessage(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-[#6D28D9]"
                />
              </div>
              <label className="flex items-start gap-2.5 p-3 rounded-[10px] bg-emerald-50/70 border border-emerald-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoSend}
                  onChange={(e) => setAutoSend(e.target.checked)}
                  className="mt-0.5 rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500"
                />
                <div className="text-xs">
                  <div className="font-semibold text-emerald-900">
                    Enviar automaticamente no WhatsApp na data e horário agendados
                  </div>
                  <p className="text-[11px] text-emerald-800/80 mt-0.5">
                    O servidor dispara a mensagem automaticamente no horário definido, mesmo que você saia desta tela.
                  </p>
                </div>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setModalOpen(false);
                    setEditingFollowUpId(null);
                  }}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium"
                >
                  {editingFollowUpId
                    ? 'Salvar alteração'
                    : autoSend
                    ? 'Agendar envio automático'
                    : 'Agendar lembrete'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Modal: Adicionar / Editar Regra Automática */}
      {ruleModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-[12px] border border-slate-200 shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#6D28D9]" />
                <h3 className="font-display font-bold text-base text-slate-900">
                  {editingRuleId ? 'Editar regra automática' : 'Nova regra automática'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRuleModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveRule} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Título da regra <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={ruleTitle}
                  onChange={(e) => setRuleTitle(e.target.value)}
                  placeholder="Ex.: Retomar contato após 3 dias sem resposta"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-[#6D28D9]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Descrição detalhada
                </label>
                <textarea
                  rows={2}
                  value={ruleDescription}
                  onChange={(e) => setRuleDescription(e.target.value)}
                  placeholder="Ex.: Agenda lembrete para o atendente caso o cliente não tenha respondido ao orçamento."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-[#6D28D9]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Gatilho (dias de espera)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    required
                    value={ruleTriggerDays}
                    onChange={(e) =>
                      setRuleTriggerDays(Math.max(1, parseInt(e.target.value) || 1))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums focus:outline-none focus:border-[#6D28D9]"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">Dias sem contato para disparar</p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Modelo sugerido
                  </label>
                  <input
                    type="text"
                    list="template-suggestions"
                    value={ruleTemplateName}
                    onChange={(e) => setRuleTemplateName(e.target.value)}
                    placeholder="Ex.: Retomar contato"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-[#6D28D9]"
                  />
                  <datalist id="template-suggestions">
                    {activeCompany.templates?.map((t) => (
                      <option key={t.id} value={t.name} />
                    ))}
                    <option value="Retomar contato" />
                    <option value="Confirmação de visita" />
                    <option value="Orçamento enviado" />
                    <option value="Boas-vindas" />
                  </datalist>
                </div>
              </div>

              <label className="flex items-center gap-2.5 p-3 rounded-[10px] bg-slate-50 border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ruleActive}
                  onChange={(e) => setRuleActive(e.target.checked)}
                  className="rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                />
                <div className="text-xs">
                  <span className="font-semibold text-slate-800">
                    Regra ativa
                  </span>
                  <p className="text-[11px] text-slate-500">
                    Será considerada nas execuções automáticas de follow-up.
                  </p>
                </div>
              </label>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setRuleModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium"
                >
                  {editingRuleId ? 'Salvar alterações' : 'Criar regra'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Confirmar Exclusão de Regra */}
      {deleteRuleTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-[12px] border border-slate-200 shadow-xl w-full max-w-sm p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-full bg-red-100 text-red-600 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-display font-bold text-base text-slate-900">
                  Excluir regra automática?
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Tem certeza de que deseja excluir a regra{' '}
                  <strong className="text-slate-900">&ldquo;{deleteRuleTarget.title}&rdquo;</strong>?
                  Esta ação não pode ser desfeita.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteRuleTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteRule}
                className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium"
              >
                Sim, excluir regra
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirmar alteração de Follow-up agendado */}
      {pendingFollowUpEditConfirm && (
        <div className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-[12px] border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-full bg-violet-100 text-[#6D28D9] shrink-0">
                <Pencil className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-display font-bold text-base text-slate-900">
                  Confirmar alteração do follow-up?
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Deseja salvar as alterações na mensagem automática agendada para{' '}
                  <strong className="text-slate-900">
                    {pendingFollowUpEditConfirm.contactName}
                  </strong>{' '}
                  ({pendingFollowUpEditConfirm.dueDate.split('-').reverse().join('/')} às{' '}
                  {pendingFollowUpEditConfirm.dueTime})?
                </p>
              </div>
            </div>

            {pendingFollowUpEditConfirm.customMessage && (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed max-h-40 overflow-y-auto">
                {pendingFollowUpEditConfirm.customMessage}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setPendingFollowUpEditConfirm(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50"
              >
                Voltar e ajustar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmEditFollowUp()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Confirmar alteração
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirmar alteração do Modelo de Mensagem de Follow-up */}
      {confirmTemplateSaveOpen && (
        <div className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-[12px] border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-full bg-violet-100 text-[#6D28D9] shrink-0">
                <Pencil className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-display font-bold text-base text-slate-900">
                  Confirmar alteração no modelo automático?
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Esta mensagem passará a ser utilizada nos próximos envios automáticos de follow-up.
                </p>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed max-h-40 overflow-y-auto">
              {templateDraft.trim()}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setConfirmTemplateSaveOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50"
              >
                Voltar e ajustar
              </button>
              <button
                type="button"
                onClick={handleConfirmSaveTemplate}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Confirmar e salvar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

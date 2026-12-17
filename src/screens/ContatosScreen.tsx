import React, { useMemo, useState } from 'react';
import { MessageSquare, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { ContactAvatar } from '../components/ContactAvatar';
import { useCrm } from '../context/CrmContext';
import { NICHE_META } from '../data/seedData';
import { Contact, getCompanyWhatsAppLines, isWhatsAppLineConnected } from '../types/crm';
import { maskPhoneForRole } from '../utils/crmHelpers';

export const ContatosScreen: React.FC = () => {
  const {
    activeCompany,
    activeUser,
    updateActiveCompany,
    openConversationForContact,
    syncContactsFromWhatsApp,
    clearAndResyncContacts,
    syncOldConversations,
    waContactsCount,
    saasSegments,
    showToast,
  } = useCrm();

  const [search, setSearch] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [syncingWa, setSyncingWa] = useState(false);
  const [clearingWa, setClearingWa] = useState(false);
  const [syncingOld, setSyncingOld] = useState(false);

  const companyLines = useMemo(
    () => getCompanyWhatsAppLines(activeCompany),
    [activeCompany]
  );
  const myAssignedLine = useMemo(
    () => companyLines.find((l) => l.assignedUserId === activeUser.id) || null,
    [companyLines, activeUser.id]
  );
  const isManager =
    activeUser.role === 'master' || activeUser.role === 'administrativo';
  const defaultSyncLineId = myAssignedLine?.id || 'default';

  const handleSyncOld = async () => {
    setSyncingOld(true);
    const res = await syncOldConversations(defaultSyncLineId);
    setSyncingOld(false);
    if (!res.ok) {
      showToast(res.error || 'Erro ao sincronizar conversas.', 'warning');
      return;
    }
    if ((res.importedMessages || 0) > 0) {
      showToast(
        `Sincronização concluída! ${res.importedMessages} mensagem(ns) antiga(s) importada(s) em ${res.importedConversations || 1} conversa(s).`,
        'success'
      );
      return;
    }
    showToast(
      `Agenda atualizada (${res.total || 0} contatos). Nenhuma mensagem mais antiga nova foi retornada pelo aparelho agora — para puxar o histórico inicial completo, reconecte via QR Code.`,
      'info'
    );
  };

  // New Contact Form
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [nicheValue, setNicheValue] = useState('');
  const [propertyType, setPropertyType] = useState('');
  const [selectedTag, setSelectedTag] = useState(activeCompany.tags[0]?.name || '');
  const [assigneeId, setAssigneeId] = useState(activeUser.id);

  const matchedSegLabel =
    saasSegments.find((s) => s.id === activeCompany.niche)?.label ||
    activeCompany.niche;
  const nicheMeta = NICHE_META[activeCompany.niche] || {
    ...NICHE_META.outro,
    label: matchedSegLabel || NICHE_META.outro.label,
  };

  const filteredContacts = useMemo(() => {
    return activeCompany.contacts.filter((c) => {
      if (!isManager && companyLines.length > 1) {
        const contactLineId = c.connectionId || 'default';
        const lineCfg = companyLines.find((l) => l.id === contactLineId);
        if (
          lineCfg?.assignedUserId &&
          lineCfg.restrictVisibilityToAssignee !== false &&
          lineCfg.assignedUserId !== activeUser.id &&
          c.assigneeId !== activeUser.id
        ) {
          return false;
        }
        if (
          myAssignedLine &&
          myAssignedLine.restrictVisibilityToAssignee !== false &&
          contactLineId !== myAssignedLine.id &&
          c.assigneeId !== activeUser.id
        ) {
          return false;
        }
      }
      if (tagFilter && !c.tags.includes(tagFilter)) return false;
      if (assigneeFilter && c.assigneeId !== assigneeFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const hit =
          c.name.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          c.address.toLowerCase().includes(q) ||
          c.nicheValue.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [
    activeCompany.contacts,
    isManager,
    companyLines,
    myAssignedLine,
    activeUser.id,
    tagFilter,
    assigneeFilter,
    search,
  ]);

  const handleCreateContact = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !phone.trim()) return;
    const newContact: Contact = {
      id: `ct-${Date.now()}`,
      name: name.trim(),
      phone: phone.trim(),
      address: address.trim() || 'Endereço a confirmar',
      nicheValue: nicheValue.trim() || 'A definir',
      propertyType: propertyType.trim() || 'Residencial',
      tags: selectedTag ? [selectedTag] : [],
      assigneeId,
      connectionId: myAssignedLine?.id || undefined,
      notes: '',
      createdAt: new Date().toLocaleDateString('pt-BR'),
    };
    updateActiveCompany((comp) => ({
      ...comp,
      contacts: [newContact, ...comp.contacts],
    }));
    setName('');
    setPhone('');
    setAddress('');
    setNicheValue('');
    setPropertyType('');
    setModalOpen(false);
    showToast(`Contato "${newContact.name}" cadastrado.`, 'success');
  };

  const handleSyncWhatsAppContacts = async () => {
    setSyncingWa(true);
    const result = await syncContactsFromWhatsApp(true, defaultSyncLineId);
    setSyncingWa(false);
    if (result.error) {
      showToast(result.error, 'warning');
      return;
    }
    if (result.total === 0) {
      showToast(
        'Nenhum contato retornado pelo WhatsApp ainda. Envie ou receba uma mensagem ou tente sincronizar novamente em alguns segundos.',
        'info'
      );
      return;
    }
    showToast(
      result.added > 0
        ? `${result.added} contato(s) importado(s) do WhatsApp (${result.total} sincronizados).`
        : `Agenda sincronizada (${result.total} contatos do WhatsApp atualizados).`,
      'success'
    );
  };

  const handleClearAndResyncContacts = async () => {
    setClearingWa(true);
    const result = await clearAndResyncContacts(defaultSyncLineId);
    setClearingWa(false);
    if (result.error) {
      showToast(result.error, 'warning');
      return;
    }
    if (result.resynced && result.total > 0) {
      showToast(
        `Contatos antigos apagados! ${result.total} contato(s) sincronizados do número oficial conectado.`,
        'success'
      );
    } else if (result.resynced) {
      showToast(
        'Contatos antigos zerados! O número oficial está conectado e sincronizará os contatos automaticamente.',
        'success'
      );
    } else {
      showToast(
        'Todos os contatos antigos foram zerados! Conecte o número oficial na aba Conexão WhatsApp para sincronizar.',
        'success'
      );
    }
  };

  return (
    <div className="p-4 lg:p-6 max-w-[1440px] mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            Base de contatos
          </h2>
          <p className="text-sm text-slate-500 mt-0.5 tabular-nums">
            {filteredContacts.length} de {activeCompany.contacts.length} contatos · Campos adaptados para{' '}
            <span className="font-medium text-slate-700">{nicheMeta.label}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={clearingWa || syncingWa}
            onClick={handleClearAndResyncContacts}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-[10px] border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-60 text-rose-700 text-sm font-medium whitespace-nowrap transition-colors"
            title="Apagar todos os contatos antigos de teste e sincronizar apenas os contatos do número conectado agora"
          >
            <Trash2 className={`w-4 h-4 ${clearingWa ? 'animate-pulse' : ''}`} />
            {clearingWa
              ? 'Zerando e sincronizando...'
              : 'Zerar e sincronizar número oficial'}
          </button>

          {activeCompany.whatsapp.status === 'conectado' && (
            <>
              <button
                type="button"
                disabled={syncingWa || clearingWa}
                onClick={handleSyncWhatsAppContacts}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-[10px] border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-60 text-emerald-800 text-sm font-medium whitespace-nowrap"
              >
                <RefreshCw className={`w-4 h-4 ${syncingWa ? 'animate-spin' : ''}`} />
                {syncingWa
                  ? 'Sincronizando...'
                  : waContactsCount > 0
                  ? `Sincronizar WhatsApp (${waContactsCount})`
                  : 'Sincronizar WhatsApp'}
              </button>
              <button
                type="button"
                disabled={syncingOld}
                onClick={handleSyncOld}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-[10px] border border-purple-200 bg-purple-50 hover:bg-purple-100 disabled:opacity-60 text-purple-800 text-sm font-medium whitespace-nowrap"
                title="Sincronizar conversas e histórico antigos do WhatsApp"
              >
                <RefreshCw className={`w-4 h-4 ${syncingOld ? 'animate-spin' : ''}`} />
                {syncingOld ? 'Sincronizando...' : 'Sincronizar conversas antigas'}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[10px] bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Novo contato
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200/80 rounded-[12px] p-4 grid grid-cols-1 md:grid-cols-12 gap-3">
        <div className="md:col-span-6 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nome, telefone ou endereço..."
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:border-[#6D28D9]"
          />
        </div>
        <div className="md:col-span-3">
          <select
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white text-slate-700"
          >
            <option value="">Todas as etiquetas</option>
            {activeCompany.tags.map((t) => (
              <option key={t.id} value={t.name}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <div className="md:col-span-3">
          <select
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white text-slate-700"
          >
            <option value="">Todos os atendentes</option>
            {[...activeCompany.users]
              .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }))
              .map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200/80 rounded-[12px] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Nome</th>
                <th className="py-3 px-4">Telefone</th>
                <th className="py-3 px-4">Endereço</th>
                <th className="py-3 px-4">{nicheMeta.fieldLabel}</th>
                <th className="py-3 px-4">Etiqueta</th>
                <th className="py-3 px-4">Responsável</th>
                <th className="py-3 px-4 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredContacts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-slate-500">
                    Nenhum contato encontrado para os filtros selecionados.
                  </td>
                </tr>
              ) : (
                filteredContacts.map((ct) => {
                  const assignee = activeCompany.users.find(
                    (u) => u.id === ct.assigneeId
                  );
                  return (
                    <tr
                      key={ct.id}
                      className="hover:bg-slate-50/70 transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <ContactAvatar
                            companyId={activeCompany.id || 'laema'}
                            connectionId={ct.connectionId}
                            name={ct.name}
                            phone={ct.phone}
                            jid={ct.whatsappJid}
                            avatarUrl={ct.avatarUrl}
                            whatsappConnected={isWhatsAppLineConnected(
                              activeCompany,
                              ct.connectionId
                            )}
                            sizeClass="w-9 h-9"
                            textSizeClass="text-xs"
                          />
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-900">{ct.name}</span>
                              {ct.source === 'whatsapp' && (
                                <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-1.5 py-0.5 rounded">
                                  WhatsApp
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500">{ct.propertyType}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {maskPhoneForRole(
                          ct.phone,
                          activeUser.role,
                          activeCompany.settings.lgpdMaskPhone
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-[230px] truncate">
                        {ct.address}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-800 max-w-[200px]">
                        {ct.nicheValue}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <div className="flex flex-wrap gap-1.5">
                          {ct.tags.map((tagName) => {
                            const def = activeCompany.tags.find(
                              (t) => t.name === tagName
                            );
                            return (
                              <span
                                key={tagName}
                                className="font-medium text-xs"
                                style={{ color: def?.color || '#475569' }}
                              >
                                {tagName}
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {assignee?.name || 'Sem responsável'}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openConversationForContact(ct.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                        >
                          <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
                          WhatsApp
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: Novo Contato */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-[12px] border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900">
                Cadastrar novo contato
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateContact} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nome completo / Empresa
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex.: Ana Paula Silva"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    WhatsApp / Celular
                  </label>
                  <input
                    type="text"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="(11) 99999-0000"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Endereço da visita / entrega
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Rua, número e bairro"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {nicheMeta.fieldLabel}
                  </label>
                  <input
                    type="text"
                    value={nicheValue}
                    onChange={(e) => setNicheValue(e.target.value)}
                    placeholder={nicheMeta.placeholder}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {nicheMeta.propertyLabel}
                  </label>
                  <input
                    type="text"
                    value={propertyType}
                    onChange={(e) => setPropertyType(e.target.value)}
                    placeholder="Ex.: Residencial / Comercial"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Etiqueta inicial
                  </label>
                  <select
                    value={selectedTag}
                    onChange={(e) => setSelectedTag(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    {activeCompany.tags.map((t) => (
                      <option key={t.id} value={t.name}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Responsável
                  </label>
                  <select
                    value={assigneeId}
                    onChange={(e) => setAssigneeId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    {[...activeCompany.users]
                      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }))
                      .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium"
                >
                  Salvar contato
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

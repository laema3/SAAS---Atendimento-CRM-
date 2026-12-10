import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  GripVertical,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import { FunnelColumn, getMenuSectionLabel } from '../types/crm';
import { formatBRL } from '../utils/crmHelpers';

const STAGE_COLOR_PRESETS = [
  '#3B82F6',
  '#8B5CF6',
  '#06B6D4',
  '#F59E0B',
  '#10B981',
  '#EF4444',
  '#EC4899',
  '#64748B',
];

export const FunilVendasScreen: React.FC = () => {
  const { activeCompany, updateActiveCompany, showToast, logAudit } = useCrm();

  const funnelDisplayName = getMenuSectionLabel(
    'funil',
    activeCompany.customMenuLabels
  );

  const [draggedDealId, setDraggedDealId] = useState<string | null>(null);
  const [dragOverColId, setDragOverColId] = useState<string | null>(null);

  // Rename Funnel Module (e.g., "Funil de vendas" -> "Fluxo Fiscal")
  const [renamingModule, setRenamingModule] = useState(false);
  const [moduleNameDraft, setModuleNameDraft] = useState(funnelDisplayName);

  // Column Create / Edit Modal
  const [colModalOpen, setColModalOpen] = useState(false);
  const [editingCol, setEditingCol] = useState<FunnelColumn | null>(null);
  const [colTitleInput, setColTitleInput] = useState('');
  const [colColorInput, setColColorInput] = useState('#6D28D9');

  // Column Delete Confirmation Modal
  const [deletingCol, setDeletingCol] = useState<FunnelColumn | null>(null);

  // New Deal Modal
  const [dealModalOpen, setDealModalOpen] = useState(false);
  const [contactId, setContactId] = useState(activeCompany.contacts[0]?.id || '');
  const [serviceTitle, setServiceTitle] = useState('');
  const [dealValue, setDealValue] = useState('450');
  const [stageId, setStageId] = useState(
    activeCompany.funnelColumns[0]?.id || 'novo_lead'
  );

  useEffect(() => {
    setModuleNameDraft(funnelDisplayName);
  }, [funnelDisplayName]);

  useEffect(() => {
    if (
      activeCompany.funnelColumns.length > 0 &&
      !activeCompany.funnelColumns.some((c) => c.id === stageId)
    ) {
      setStageId(activeCompany.funnelColumns[0].id);
    }
  }, [activeCompany.funnelColumns, stageId]);

  const handleSaveModuleName = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = moduleNameDraft.trim();
    updateActiveCompany((comp) => ({
      ...comp,
      customMenuLabels: {
        ...(comp.customMenuLabels || {}),
        funil: trimmed || 'Funil de vendas',
      },
    }));
    logAudit(
      `Renomeou o módulo de funil para "${trimmed || 'Funil de vendas'}"`,
      activeCompany.name
    );
    setRenamingModule(false);
    showToast(
      `Módulo renomeado para "${trimmed || 'Funil de vendas'}" no menu e nesta tela!`,
      'success'
    );
  };

  const moveDealToStage = (dealId: string, targetStageId: string) => {
    updateActiveCompany((comp) => ({
      ...comp,
      deals: comp.deals.map((d) =>
        d.id === dealId ? { ...d, stageId: targetStageId, daysInStage: 0 } : d
      ),
    }));
    const col = activeCompany.funnelColumns.find((c) => c.id === targetStageId);
    showToast(`Card movido para "${col?.title || targetStageId}".`, 'info');
  };

  const handleStepDeal = (dealId: string, currentStageId: string, dir: -1 | 1) => {
    const idx = activeCompany.funnelColumns.findIndex((c) => c.id === currentStageId);
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= activeCompany.funnelColumns.length) return;
    moveDealToStage(dealId, activeCompany.funnelColumns[nextIdx].id);
  };

  const handleDeleteDeal = (dealId: string) => {
    updateActiveCompany((comp) => ({
      ...comp,
      deals: comp.deals.filter((d) => d.id !== dealId),
    }));
    showToast('Card removido do quadro.', 'info');
  };

  const handleOpenAddCol = () => {
    setEditingCol(null);
    setColTitleInput('');
    setColColorInput('#6D28D9');
    setColModalOpen(true);
  };

  const handleOpenEditCol = (col: FunnelColumn) => {
    setEditingCol(col);
    setColTitleInput(col.title);
    setColColorInput(col.color || '#6D28D9');
    setColModalOpen(true);
  };

  const handleSaveColumn = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = colTitleInput.trim();
    if (!trimmed) return;

    if (editingCol) {
      updateActiveCompany((comp) => ({
        ...comp,
        funnelColumns: comp.funnelColumns.map((c) =>
          c.id === editingCol.id
            ? { ...c, title: trimmed, color: colColorInput }
            : c
        ),
      }));
      logAudit(`Editou aba "${trimmed}" em ${funnelDisplayName}`, activeCompany.name);
      showToast(`Aba "${trimmed}" atualizada com sucesso.`, 'success');
    } else {
      const id = `col_${Date.now()}`;
      updateActiveCompany((comp) => ({
        ...comp,
        funnelColumns: [
          ...comp.funnelColumns,
          { id, title: trimmed, color: colColorInput },
        ],
      }));
      logAudit(`Criou aba "${trimmed}" em ${funnelDisplayName}`, activeCompany.name);
      showToast(`Aba "${trimmed}" criada com sucesso!`, 'success');
    }
    setColModalOpen(false);
  };

  const handleMoveColumn = (colIndex: number, direction: -1 | 1) => {
    const targetIndex = colIndex + direction;
    if (targetIndex < 0 || targetIndex >= activeCompany.funnelColumns.length) return;
    updateActiveCompany((comp) => {
      const next = [...comp.funnelColumns];
      const [moved] = next.splice(colIndex, 1);
      next.splice(targetIndex, 0, moved);
      return { ...comp, funnelColumns: next };
    });
  };

  const handleConfirmDeleteColumn = () => {
    if (!deletingCol) return;
    if (activeCompany.funnelColumns.length <= 1) {
      showToast('É necessário manter pelo menos uma aba no quadro.', 'warning');
      setDeletingCol(null);
      return;
    }

    const fallbackCol = activeCompany.funnelColumns.find(
      (c) => c.id !== deletingCol.id
    );

    updateActiveCompany((comp) => ({
      ...comp,
      funnelColumns: comp.funnelColumns.filter((c) => c.id !== deletingCol.id),
      deals: comp.deals.map((d) =>
        d.stageId === deletingCol.id && fallbackCol
          ? { ...d, stageId: fallbackCol.id }
          : d
      ),
    }));
    logAudit(
      `Excluiu aba "${deletingCol.title}" em ${funnelDisplayName}`,
      activeCompany.name
    );
    showToast(`Aba "${deletingCol.title}" excluída.`, 'success');
    setDeletingCol(null);
  };

  const handleCreateDeal = (e: React.FormEvent) => {
    e.preventDefault();
    const contact = activeCompany.contacts.find((c) => c.id === contactId);
    if (!serviceTitle.trim()) return;
    updateActiveCompany((comp) => ({
      ...comp,
      deals: [
        {
          id: `deal-${Date.now()}`,
          contactId: contact?.id || `ct-manual-${Date.now()}`,
          contactName: contact?.name || 'Cliente avulso',
          serviceTitle: serviceTitle.trim(),
          value: Number(dealValue) || 0,
          stageId: stageId || comp.funnelColumns[0]?.id || 'novo_lead',
          daysInStage: 0,
        },
        ...comp.deals,
      ],
    }));
    setServiceTitle('');
    setDealValue('0');
    setDealModalOpen(false);
    showToast(`Item adicionado em ${funnelDisplayName}.`, 'success');
  };

  const totalPipelineValue = activeCompany.deals
    .filter((d) => d.stageId !== 'perdido')
    .reduce((acc, d) => acc + d.value, 0);

  return (
    <div className="p-4 lg:p-6 max-w-[1600px] mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          {renamingModule ? (
            <form
              onSubmit={handleSaveModuleName}
              className="flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                required
                autoFocus
                value={moduleNameDraft}
                onChange={(e) => setModuleNameDraft(e.target.value)}
                placeholder="Ex.: Fluxo Fiscal, Processos, Funil..."
                className="rounded-lg border border-[#6D28D9] px-3 py-1.5 text-base font-display font-bold text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25"
              />
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold"
              >
                Salvar nome
              </button>
              <button
                type="button"
                onClick={() => {
                  setRenamingModule(false);
                  setModuleNameDraft(funnelDisplayName);
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 text-xs font-medium"
              >
                Cancelar
              </button>
            </form>
          ) : (
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="font-display text-xl font-bold text-slate-900">
                {funnelDisplayName}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setModuleNameDraft(funnelDisplayName);
                  setRenamingModule(true);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-purple-50 hover:border-purple-200 hover:text-[#6D28D9] text-slate-600 text-xs font-medium transition-colors"
                title="Alterar o nome deste módulo no menu e na tela (ex.: Fluxo Fiscal)"
              >
                <Pencil className="w-3 h-3" />
                Renomear módulo
              </button>
            </div>
          )}
          <p className="text-sm text-slate-500 mt-0.5">
            Cadastre, edite, reordene ou exclua as abas abaixo conforme a rotina do setor. Cards com borda laranja estão parados há mais de{' '}
            <span className="font-semibold text-orange-700 tabular-nums">
              {activeCompany.settings.followupStaleDays} dias
            </span>
            . Valor ativo:{' '}
            <span className="font-semibold text-slate-800 tabular-nums">
              {formatBRL(totalPipelineValue)}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleOpenAddCol}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Nova aba / etapa
          </button>
          <button
            type="button"
            onClick={() => setDealModalOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Novo card
          </button>
        </div>
      </div>

      {/* Kanban Board */}
      <div className="flex gap-4 overflow-x-auto pb-4 items-start">
        {activeCompany.funnelColumns.map((col, colIndex) => {
          const colDeals = activeCompany.deals.filter((d) => d.stageId === col.id);
          const colTotal = colDeals.reduce((s, d) => s + d.value, 0);
          const isDropTarget = dragOverColId === col.id;

          return (
            <div
              key={col.id}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverColId(col.id);
              }}
              onDragLeave={() => setDragOverColId(null)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverColId(null);
                if (draggedDealId) {
                  moveDealToStage(draggedDealId, col.id);
                  setDraggedDealId(null);
                }
              }}
              className={`w-[295px] shrink-0 rounded-[12px] border transition-colors flex flex-col ${
                isDropTarget
                  ? 'bg-purple-50/70 border-[#6D28D9]'
                  : 'bg-slate-100/80 border-slate-200/80'
              }`}
            >
              {/* Column Top Bar */}
              <div
                className="h-1.5 rounded-t-[12px]"
                style={{ backgroundColor: col.color || '#6D28D9' }}
              />
              <div className="px-3.5 py-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: col.color || '#6D28D9' }}
                  />
                  <span className="font-display font-bold text-sm text-slate-900 truncate">
                    {col.title}
                  </span>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={colIndex === 0}
                    onClick={() => handleMoveColumn(colIndex, -1)}
                    className="p-1 text-slate-400 hover:text-slate-700 hover:bg-white rounded disabled:opacity-30 transition-colors"
                    title="Mover aba para a esquerda"
                  >
                    <ArrowLeft className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    disabled={colIndex === activeCompany.funnelColumns.length - 1}
                    onClick={() => handleMoveColumn(colIndex, 1)}
                    className="p-1 text-slate-400 hover:text-slate-700 hover:bg-white rounded disabled:opacity-30 transition-colors"
                    title="Mover aba para a direita"
                  >
                    <ArrowRight className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenEditCol(col)}
                    className="p-1 text-slate-400 hover:text-[#6D28D9] hover:bg-white rounded transition-colors"
                    title="Editar nome e cor da aba"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingCol(col)}
                    className="p-1 text-slate-400 hover:text-rose-600 hover:bg-white rounded transition-colors"
                    title="Excluir aba"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700 tabular-nums ml-0.5">
                    {colDeals.length}
                  </span>
                </div>
              </div>

              <div className="px-3.5 pb-2 text-[11px] font-medium text-slate-500 tabular-nums">
                {formatBRL(colTotal)}
              </div>

              {/* Cards */}
              <div className="px-2.5 pb-3 space-y-2.5 min-h-[240px]">
                {colDeals.map((deal) => {
                  const isStalled =
                    deal.daysInStage > activeCompany.settings.followupStaleDays &&
                    col.id !== 'fechado' &&
                    col.id !== 'perdido';

                  return (
                    <div
                      key={deal.id}
                      draggable
                      onDragStart={() => setDraggedDealId(deal.id)}
                      onDragEnd={() => {
                        setDraggedDealId(null);
                        setDragOverColId(null);
                      }}
                      className={`bg-white rounded-[10px] p-3.5 cursor-grab active:cursor-grabbing transition-all shadow-2xs group ${
                        isStalled
                          ? 'border-2 border-orange-400'
                          : 'border border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-semibold text-sm text-slate-900 leading-snug">
                          {deal.contactName}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleDeleteDeal(deal.id)}
                            className="p-1 text-slate-300 hover:text-rose-600 opacity-0 group-hover:opacity-100 transition-opacity"
                            title="Remover card"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                          <GripVertical className="w-4 h-4 text-slate-300 shrink-0" />
                        </div>
                      </div>
                      <p className="text-xs text-slate-600 mt-1 line-clamp-2">
                        {deal.serviceTitle}
                      </p>

                      <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                        <span className="font-display font-bold text-sm text-slate-900 tabular-nums">
                          {formatBRL(deal.value)}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-medium tabular-nums ${
                            isStalled ? 'text-orange-700 font-semibold' : 'text-slate-500'
                          }`}
                        >
                          {isStalled ? (
                            <AlertTriangle className="w-3 h-3 text-orange-500" />
                          ) : (
                            <Clock className="w-3 h-3" />
                          )}
                          {deal.daysInStage === 0
                            ? 'Hoje'
                            : `há ${deal.daysInStage} ${
                                deal.daysInStage === 1 ? 'dia' : 'dias'
                              }`}
                        </span>
                      </div>

                      {/* Accessible Quick Move Controls */}
                      <div className="mt-2.5 flex items-center justify-between gap-1">
                        <button
                          type="button"
                          disabled={colIndex === 0}
                          onClick={() => handleStepDeal(deal.id, col.id, -1)}
                          className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30"
                          title="Mover para aba anterior"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        {isStalled && (
                          <span className="text-[10px] font-semibold text-orange-700">
                            Parado &gt; {activeCompany.settings.followupStaleDays}d
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={colIndex === activeCompany.funnelColumns.length - 1}
                          onClick={() => handleStepDeal(deal.id, col.id, 1)}
                          className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30"
                          title="Avançar para próxima aba"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Modal: Cadastrar / Editar Aba do Funil */}
      {colModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-[12px] border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900">
                {editingCol ? 'Editar aba / etapa' : 'Nova aba / etapa'}
              </h3>
              <button
                type="button"
                onClick={() => setColModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveColumn} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nome da aba <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={colTitleInput}
                  onChange={(e) => setColTitleInput(e.target.value)}
                  placeholder="Ex.: Aguardando documentos, Apuração, Concluído..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-[#6D28D9]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-2">
                  Cor da aba
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  {STAGE_COLOR_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setColColorInput(preset)}
                      className={`w-7 h-7 rounded-full border-2 transition-transform ${
                        colColorInput === preset
                          ? 'border-slate-900 scale-110'
                          : 'border-white shadow-xs'
                      }`}
                      style={{ backgroundColor: preset }}
                      title={preset}
                    />
                  ))}
                  <input
                    type="color"
                    value={colColorInput}
                    onChange={(e) => setColColorInput(e.target.value)}
                    className="w-8 h-8 rounded-lg border border-slate-300 cursor-pointer"
                    title="Escolher outra cor"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setColModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium"
                >
                  {editingCol ? 'Salvar alterações' : 'Criar aba'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Excluir Aba do Funil */}
      {deletingCol && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-[12px] border border-slate-200 shadow-xl w-full max-w-sm p-6 space-y-4">
            <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div className="text-center space-y-1">
              <h3 className="font-display font-bold text-base text-slate-900">
                Excluir aba &ldquo;{deletingCol.title}&rdquo;?
              </h3>
              <p className="text-xs text-slate-500">
                Se houver cards nesta aba, eles serão movidos automaticamente para outra aba disponível.
              </p>
            </div>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingCol(null)}
                className="flex-1 px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteColumn}
                className="flex-1 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium"
              >
                Sim, excluir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Novo card */}
      {dealModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-[12px] border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900">
                Novo card em {funnelDisplayName}
              </h3>
              <button
                type="button"
                onClick={() => setDealModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateDeal} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Cliente
                </label>
                <select
                  value={contactId}
                  onChange={(e) => setContactId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {activeCompany.contacts.length === 0 && (
                    <option value="">Cliente avulso</option>
                  )}
                  {activeCompany.contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Descrição / Demanda
                </label>
                <input
                  type="text"
                  required
                  value={serviceTitle}
                  onChange={(e) => setServiceTitle(e.target.value)}
                  placeholder="Ex.: Fechamento fiscal mensal / Proposta comercial"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Valor estimado (R$)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={dealValue}
                    onChange={(e) => setDealValue(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Aba / Etapa inicial
                  </label>
                  <select
                    value={stageId}
                    onChange={(e) => setStageId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    {activeCompany.funnelColumns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDealModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium"
                >
                  Criar card
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

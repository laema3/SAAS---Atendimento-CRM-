import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bot,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Edit3,
  GripVertical,
  Hand,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import { FunnelColumn, FunnelDeal, getMenuSectionLabel } from '../types/crm';
import { formatBRL } from '../utils/crmHelpers';
import {
  backfillAutomaticDealsFromConversations,
  isSubjectSpecificColumn,
  resolveFunnelAutomationConfig,
} from '../utils/funnelAutomation';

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

const KANBAN_COLUMN_PAGE_SIZE = 20;

export const FunilVendasScreen: React.FC = () => {
  const { activeCompany, activeUser, updateActiveCompany, showToast, logAudit } = useCrm();
  const isMaster = activeUser.role === 'master';

  const funnelDisplayName = getMenuSectionLabel(
    'funil',
    activeCompany.customMenuLabels
  );

  const funnelCfg = useMemo(
    () => resolveFunnelAutomationConfig(activeCompany),
    [activeCompany]
  );

  const [draggedDealId, setDraggedDealId] = useState<string | null>(null);
  const [dragOverColId, setDragOverColId] = useState<string | null>(null);
  const [modeFilter, setModeFilter] = useState<'todos' | 'automatica' | 'manual'>('todos');
  const [rulesPanelOpen, setRulesPanelOpen] = useState(false);
  const [visibleCountByCol, setVisibleCountByCol] = useState<Record<string, number>>({});

  // Horizontal Kanban cursor / scrollbar state
  const kanbanScrollRef = useRef<HTMLDivElement>(null);
  const kanbanHeaderScrollRef = useRef<HTMLDivElement>(null);
  const kanbanTrackRef = useRef<HTMLDivElement>(null);
  const draggingThumbRef = useRef<{
    pointerId: number;
    startClientX: number;
    startScrollLeft: number;
  } | null>(null);
  const [isDraggingThumb, setIsDraggingThumb] = useState(false);
  const [scrollMetrics, setScrollMetrics] = useState({
    scrollLeft: 0,
    maxScrollLeft: 0,
    thumbWidthPct: 100,
    thumbLeftPct: 0,
  });

  // Rename Funnel Module (e.g., "Funil de vendas" -> "Etapas")
  const [renamingModule, setRenamingModule] = useState(false);
  const [moduleNameDraft, setModuleNameDraft] = useState(funnelDisplayName);

  // Column Create / Edit Modal
  const [colModalOpen, setColModalOpen] = useState(false);
  const [editingCol, setEditingCol] = useState<FunnelColumn | null>(null);
  const [colTitleInput, setColTitleInput] = useState('');
  const [colColorInput, setColColorInput] = useState('#6D28D9');
  const [colKeywordsInput, setColKeywordsInput] = useState('');
  const [colAutoMatchByTitle, setColAutoMatchByTitle] = useState(true);

  // Column Delete Confirmation Modal
  const [deletingCol, setDeletingCol] = useState<FunnelColumn | null>(null);

  // New / Edit Deal Modal
  const [dealModalOpen, setDealModalOpen] = useState(false);
  const [editingDeal, setEditingDeal] = useState<FunnelDeal | null>(null);
  const [contactId, setContactId] = useState(activeCompany.contacts[0]?.id || '');
  const [contactNameDraft, setContactNameDraft] = useState('');
  const [serviceTitle, setServiceTitle] = useState('');
  const [dealValue, setDealValue] = useState('0');
  const [stageId, setStageId] = useState(
    activeCompany.funnelColumns[0]?.id || 'novo_lead'
  );
  const [dealModeInput, setDealModeInput] = useState<'automatica' | 'manual'>('manual');

  useEffect(() => {
    setModuleNameDraft(funnelDisplayName);
  }, [funnelDisplayName]);

  useEffect(() => {
    setVisibleCountByCol({});
  }, [activeCompany.id, modeFilter]);

  const handleShowMoreInColumn = (colId: string) => {
    setVisibleCountByCol((prev) => ({
      ...prev,
      [colId]: (prev[colId] ?? KANBAN_COLUMN_PAGE_SIZE) + KANBAN_COLUMN_PAGE_SIZE,
    }));
  };

  const handleResetColumnLimit = (colId: string) => {
    setVisibleCountByCol((prev) => {
      const next = { ...prev };
      delete next[colId];
      return next;
    });
  };

  const syncKanbanScrollMetrics = () => {
    const el = kanbanScrollRef.current;
    if (!el) return;
    const header = kanbanHeaderScrollRef.current;
    if (header && Math.abs(header.scrollLeft - el.scrollLeft) > 0.5) {
      header.scrollLeft = el.scrollLeft;
    }
    const { scrollLeft, scrollWidth, clientWidth } = el;
    const maxScrollLeft = Math.max(0, scrollWidth - clientWidth);
    if (maxScrollLeft <= 2) {
      setScrollMetrics({
        scrollLeft: 0,
        maxScrollLeft: 0,
        thumbWidthPct: 100,
        thumbLeftPct: 0,
      });
      return;
    }
    const rawThumbPct = (clientWidth / scrollWidth) * 100;
    const thumbWidthPct = Math.max(12, Math.min(88, rawThumbPct));
    const progress = scrollLeft / maxScrollLeft;
    const thumbLeftPct = progress * (100 - thumbWidthPct);
    setScrollMetrics({
      scrollLeft,
      maxScrollLeft,
      thumbWidthPct,
      thumbLeftPct,
    });
  };

  const handleBoardScroll = () => {
    const board = kanbanScrollRef.current;
    const header = kanbanHeaderScrollRef.current;
    if (board && header && Math.abs(header.scrollLeft - board.scrollLeft) > 0.5) {
      header.scrollLeft = board.scrollLeft;
    }
    syncKanbanScrollMetrics();
  };

  const handleHeaderScroll = () => {
    const board = kanbanScrollRef.current;
    const header = kanbanHeaderScrollRef.current;
    if (board && header && Math.abs(board.scrollLeft - header.scrollLeft) > 0.5) {
      board.scrollLeft = header.scrollLeft;
    }
    syncKanbanScrollMetrics();
  };

  useEffect(() => {
    syncKanbanScrollMetrics();
    const el = kanbanScrollRef.current;
    if (!el) return;
    const handleResize = () => syncKanbanScrollMetrics();
    window.addEventListener('resize', handleResize);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => syncKanbanScrollMetrics());
      ro.observe(el);
    }
    return () => {
      window.removeEventListener('resize', handleResize);
      if (ro) ro.disconnect();
    };
  }, [activeCompany.funnelColumns.length, activeCompany.id]);

  const scrollKanbanBy = (deltaX: number) => {
    const el = kanbanScrollRef.current;
    if (!el) return;
    el.scrollBy({ left: deltaX, behavior: 'smooth' });
  };

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const track = kanbanTrackRef.current;
    const board = kanbanScrollRef.current;
    const header = kanbanHeaderScrollRef.current;
    if (!track || !board || scrollMetrics.maxScrollLeft <= 0) return;
    const rect = track.getBoundingClientRect();
    const thumbPx = (scrollMetrics.thumbWidthPct / 100) * rect.width;
    const usablePx = Math.max(1, rect.width - thumbPx);
    const clickOffset = e.clientX - rect.left - thumbPx / 2;
    const ratio = Math.max(0, Math.min(1, clickOffset / usablePx));
    const targetLeft = ratio * scrollMetrics.maxScrollLeft;
    board.scrollLeft = targetLeft;
    if (header) header.scrollLeft = targetLeft;
    syncKanbanScrollMetrics();
  };

  const handleThumbPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const board = kanbanScrollRef.current;
    if (!board || scrollMetrics.maxScrollLeft <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingThumbRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startScrollLeft: board.scrollLeft,
    };
    setIsDraggingThumb(true);
  };

  const handleThumbPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = draggingThumbRef.current;
    const track = kanbanTrackRef.current;
    const board = kanbanScrollRef.current;
    const header = kanbanHeaderScrollRef.current;
    if (!drag || !track || !board || scrollMetrics.maxScrollLeft <= 0) return;
    const rect = track.getBoundingClientRect();
    const thumbPx = (scrollMetrics.thumbWidthPct / 100) * rect.width;
    const usablePx = Math.max(1, rect.width - thumbPx);
    const deltaPx = e.clientX - drag.startClientX;
    const nextScrollLeft = Math.max(
      0,
      Math.min(
        scrollMetrics.maxScrollLeft,
        drag.startScrollLeft + (deltaPx / usablePx) * scrollMetrics.maxScrollLeft
      )
    );
    board.scrollLeft = nextScrollLeft;
    if (header) header.scrollLeft = nextScrollLeft;
    syncKanbanScrollMetrics();
  };

  const handleThumbPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingThumbRef.current?.pointerId === e.pointerId) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      draggingThumbRef.current = null;
      setIsDraggingThumb(false);
    }
  };

  const autoBackfillKeyRef = useRef<string>('');
  useEffect(() => {
    if (!isMaster) return;
    if (funnelCfg.mode !== 'automatica') return;
    if (!activeCompany.conversations || activeCompany.conversations.length === 0) return;
    const syncKey = `${activeCompany.id}:${activeCompany.conversations.length}`;
    if (autoBackfillKeyRef.current === syncKey) return;
    autoBackfillKeyRef.current = syncKey;

    const includeClosed = activeCompany.deals.length === 0;
    const preview = backfillAutomaticDealsFromConversations(activeCompany, {
      includeClosed,
    });
    if (preview.createdCount > 0 || preview.updatedCount > 0) {
      updateActiveCompany((comp) => {
        const res = backfillAutomaticDealsFromConversations(comp, {
          includeClosed: comp.deals.length === 0,
        });
        if (res.createdCount === 0 && res.updatedCount === 0) return comp;
        return { ...comp, deals: res.nextDeals };
      });
    }
  }, [
    isMaster,
    activeCompany.id,
    activeCompany.conversations.length,
    activeCompany.deals.length,
    funnelCfg.mode,
  ]);

  useEffect(() => {
    if (
      activeCompany.funnelColumns.length > 0 &&
      !activeCompany.funnelColumns.some((c) => c.id === stageId)
    ) {
      setStageId(activeCompany.funnelColumns[0].id);
    }
  }, [activeCompany.funnelColumns, stageId]);

  const requireMasterKanban = (): boolean => {
    if (isMaster) return true;
    showToast(
      'Apenas o usuário Master possui autoridade para alterar o Kanban.',
      'warning'
    );
    return false;
  };

  const handleSetFunnelMode = (nextMode: 'automatica' | 'manual') => {
    if (!requireMasterKanban()) return;
    updateActiveCompany((comp) => ({
      ...comp,
      settings: {
        ...comp.settings,
        funnelMode: nextMode,
      },
    }));
    logAudit(
      `Alterou modo de ${funnelDisplayName} para ${
        nextMode === 'automatica' ? 'Automática' : 'Manual'
      }`,
      activeCompany.name
    );
    showToast(
      nextMode === 'automatica'
        ? 'Etapa Automática ativada: novos atendimentos e avanços serão sincronizados automaticamente (com edição manual livre).'
        : 'Etapa Manual ativada: as movimentações automáticas foram pausadas e o controle está 100% manual.',
      'success'
    );
  };

  const handleSyncExistingConversations = () => {
    if (!requireMasterKanban()) return;
    let created = 0;
    let updated = 0;
    updateActiveCompany((comp) => {
      const res = backfillAutomaticDealsFromConversations(comp, {
        includeClosed: true,
      });
      created = res.createdCount;
      updated = res.updatedCount;
      return {
        ...comp,
        deals: res.nextDeals,
      };
    });
    if (created === 0 && updated === 0) {
      showToast('Todas as conversas já estão sincronizadas nas etapas.', 'info');
    } else {
      showToast(
        `Sincronização concluída: ${created} conversa(s) adicionada(s) e ${updated} atualizada(s).`,
        'success'
      );
    }
  };

  const handleSaveModuleName = (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireMasterKanban()) return;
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
    if (!requireMasterKanban()) return;
    const nowIso = new Date().toISOString();
    updateActiveCompany((comp) => ({
      ...comp,
      deals: comp.deals.map((d) =>
        d.id === dealId
          ? {
              ...d,
              stageId: targetStageId,
              daysInStage: 0,
              mode: 'manual',
              manualOverride: true,
              updatedAt: nowIso,
            }
          : d
      ),
    }));
    const col = activeCompany.funnelColumns.find((c) => c.id === targetStageId);
    showToast(
      `Card movido manualmente para "${col?.title || targetStageId}".`,
      'info'
    );
  };

  const handleStepDeal = (dealId: string, currentStageId: string, dir: -1 | 1) => {
    if (!requireMasterKanban()) return;
    const idx = activeCompany.funnelColumns.findIndex((c) => c.id === currentStageId);
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= activeCompany.funnelColumns.length) return;
    moveDealToStage(dealId, activeCompany.funnelColumns[nextIdx].id);
  };

  const handleDeleteDeal = (dealId: string) => {
    if (!requireMasterKanban()) return;
    updateActiveCompany((comp) => ({
      ...comp,
      deals: comp.deals.filter((d) => d.id !== dealId),
    }));
    showToast('Card removido do quadro.', 'info');
  };

  const handleOpenAddCol = () => {
    if (!requireMasterKanban()) return;
    setEditingCol(null);
    setColTitleInput('');
    setColColorInput('#6D28D9');
    setColKeywordsInput('');
    setColAutoMatchByTitle(true);
    setColModalOpen(true);
  };

  const handleOpenEditCol = (col: FunnelColumn) => {
    if (!requireMasterKanban()) return;
    setEditingCol(col);
    setColTitleInput(col.title);
    setColColorInput(col.color || '#6D28D9');
    setColKeywordsInput(Array.isArray(col.keywords) ? col.keywords.join(', ') : '');
    setColAutoMatchByTitle(col.autoMatchByTitle !== false);
    setColModalOpen(true);
  };

  const handleSaveColumn = (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireMasterKanban()) return;
    const trimmed = colTitleInput.trim();
    if (!trimmed) return;
    const parsedKeywords = colKeywordsInput
      .split(/[,;\n]+/)
      .map((k) => k.trim())
      .filter(Boolean);

    if (editingCol) {
      updateActiveCompany((comp) => ({
        ...comp,
        funnelColumns: comp.funnelColumns.map((c) =>
          c.id === editingCol.id
            ? {
                ...c,
                title: trimmed,
                color: colColorInput,
                keywords: parsedKeywords,
                autoMatchByTitle: colAutoMatchByTitle,
              }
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
          {
            id,
            title: trimmed,
            color: colColorInput,
            keywords: parsedKeywords,
            autoMatchByTitle: colAutoMatchByTitle,
          },
        ],
      }));
      logAudit(`Criou aba "${trimmed}" em ${funnelDisplayName}`, activeCompany.name);
      showToast(`Aba "${trimmed}" criada com sucesso!`, 'success');
    }
    setColModalOpen(false);
  };

  const handleCreateDefaultFechamentoCol = () => {
    if (!requireMasterKanban()) return;
    const existingFech = activeCompany.funnelColumns.find((c) =>
      /fechamento/i.test(c.title)
    );
    if (existingFech) {
      updateActiveCompany((comp) => ({
        ...comp,
        settings: { ...comp.settings, funnelFinishStageId: existingFech.id },
      }));
      showToast(`Etapa de finalização vinculada a "${existingFech.title}".`, 'success');
      return;
    }
    const newId = 'fechamento';
    updateActiveCompany((comp) => ({
      ...comp,
      funnelColumns: [
        ...comp.funnelColumns,
        { id: newId, title: 'FECHAMENTO', color: '#059669' },
      ],
      settings: {
        ...comp.settings,
        funnelFinishStageId: newId,
      },
    }));
    showToast('Aba "FECHAMENTO" criada e definida para encerramentos automáticos e manuais!', 'success');
  };

  const handleMoveColumn = (colIndex: number, direction: -1 | 1) => {
    if (!requireMasterKanban()) return;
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
    if (!requireMasterKanban()) return;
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

  const handleOpenNewDealModal = () => {
    if (!requireMasterKanban()) return;
    setEditingDeal(null);
    setContactId(activeCompany.contacts[0]?.id || '');
    setContactNameDraft('');
    setServiceTitle('');
    setDealValue('0');
    setStageId(funnelCfg.entryStageId || activeCompany.funnelColumns[0]?.id || 'novo_lead');
    setDealModeInput('manual');
    setDealModalOpen(true);
  };

  const handleOpenEditDealModal = (deal: FunnelDeal) => {
    if (!requireMasterKanban()) return;
    setEditingDeal(deal);
    setContactId(deal.contactId);
    setContactNameDraft(deal.contactName);
    setServiceTitle(deal.serviceTitle);
    setDealValue(String(deal.value || 0));
    setStageId(deal.stageId);
    setDealModeInput(
      deal.manualOverride || deal.mode === 'manual' ? 'manual' : 'automatica'
    );
    setDealModalOpen(true);
  };

  const handleSaveDeal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireMasterKanban()) return;
    if (!serviceTitle.trim()) return;
    const nowIso = new Date().toISOString();

    if (editingDeal) {
      updateActiveCompany((comp) => ({
        ...comp,
        deals: comp.deals.map((d) =>
          d.id === editingDeal.id
            ? {
                ...d,
                contactName: contactNameDraft.trim() || d.contactName,
                serviceTitle: serviceTitle.trim(),
                value: Number(dealValue) || 0,
                stageId: stageId || d.stageId,
                daysInStage: stageId !== d.stageId ? 0 : d.daysInStage,
                mode: dealModeInput,
                manualOverride: dealModeInput === 'manual',
                updatedAt: nowIso,
              }
            : d
        ),
      }));
      setDealModalOpen(false);
      setEditingDeal(null);
      showToast('Card atualizado com sucesso.', 'success');
      return;
    }

    const contact = activeCompany.contacts.find((c) => c.id === contactId);
    updateActiveCompany((comp) => ({
      ...comp,
      deals: [
        {
          id: `deal-${Date.now()}`,
          contactId: contact?.id || `ct-manual-${Date.now()}`,
          contactName: contact?.name || contactNameDraft.trim() || 'Cliente avulso',
          serviceTitle: serviceTitle.trim(),
          value: Number(dealValue) || 0,
          stageId: stageId || comp.funnelColumns[0]?.id || 'novo_lead',
          daysInStage: 0,
          mode: dealModeInput,
          manualOverride: dealModeInput === 'manual',
          source: 'manual',
          updatedAt: nowIso,
        },
        ...comp.deals,
      ],
    }));
    setServiceTitle('');
    setDealValue('0');
    setDealModalOpen(false);
    showToast(`Item adicionado em ${funnelDisplayName}.`, 'success');
  };

  const dealModeStats = useMemo(() => {
    let autoCount = 0;
    let manualCount = 0;
    for (const d of activeCompany.deals) {
      if (d.mode === 'automatica' && !d.manualOverride) {
        autoCount += 1;
      } else {
        manualCount += 1;
      }
    }
    return {
      total: activeCompany.deals.length,
      autoCount,
      manualCount,
    };
  }, [activeCompany.deals]);

  const validStageIds = useMemo(
    () => new Set(activeCompany.funnelColumns.map((c) => c.id)),
    [activeCompany.funnelColumns]
  );

  const visibleDeals = useMemo(() => {
    if (modeFilter === 'todos') return activeCompany.deals;
    if (modeFilter === 'automatica') {
      return activeCompany.deals.filter(
        (d) => d.mode === 'automatica' && !d.manualOverride
      );
    }
    return activeCompany.deals.filter(
      (d) => d.manualOverride || d.mode !== 'automatica'
    );
  }, [activeCompany.deals, modeFilter]);

  const totalPipelineValue = visibleDeals
    .filter((d) => d.stageId !== 'perdido')
    .reduce((acc, d) => acc + d.value, 0);

  const columnsWithDeals = useMemo(() => {
    return activeCompany.funnelColumns.map((col, colIndex) => {
      const colDeals = visibleDeals
        .filter(
          (d) =>
            d.stageId === col.id ||
            (colIndex === 0 && !validStageIds.has(d.stageId))
        )
        .sort((a, b) => {
          const timeB = b.updatedAt ? Date.parse(b.updatedAt) || 0 : 0;
          const timeA = a.updatedAt ? Date.parse(a.updatedAt) || 0 : 0;
          return timeB - timeA;
        });
      const colTotal = colDeals.reduce((s, d) => s + d.value, 0);
      return { col, colIndex, colDeals, colTotal };
    });
  }, [activeCompany.funnelColumns, visibleDeals, validStageIds]);

  return (
    <div className="p-4 lg:p-6 max-w-[1600px] mx-auto space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          {isMaster && renamingModule ? (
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
                placeholder="Ex.: Etapas, Fluxo Fiscal, Funil..."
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
              {isMaster ? (
                <button
                  type="button"
                  onClick={() => {
                    setModuleNameDraft(funnelDisplayName);
                    setRenamingModule(true);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-purple-50 hover:border-purple-200 hover:text-[#6D28D9] text-slate-600 text-xs font-medium transition-colors"
                  title="Alterar o nome deste módulo no menu e na tela"
                >
                  <Pencil className="w-3 h-3" />
                  Renomear módulo
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-slate-600 text-xs font-medium">
                  <Lock className="w-3 h-3 text-slate-400" />
                  Somente visualização · Edição exclusiva do Master
                </span>
              )}
            </div>
          )}
          <p className="text-sm text-slate-500 mt-0.5">
            Cards com borda laranja estão parados há mais de{' '}
            <span className="font-semibold text-orange-700 tabular-nums">
              {activeCompany.settings.followupStaleDays} dias
            </span>
            . Valor ativo:{' '}
            <span className="font-semibold text-slate-800 tabular-nums">
              {formatBRL(totalPipelineValue)}
            </span>
          </p>
        </div>

        {isMaster && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSyncExistingConversations}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] border border-purple-200 bg-purple-50 text-[#6D28D9] text-xs font-semibold hover:bg-purple-100 whitespace-nowrap"
              title="Importar conversas abertas da Caixa de Entrada para as etapas"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Sincronizar conversas
            </button>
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
              onClick={handleOpenNewDealModal}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Novo card manual
            </button>
          </div>
        )}
      </div>

      {/* Dual Mode Selector: Etapa Automática (Preferência) vs Etapa Manual */}
      <div className="bg-white rounded-[12px] border border-slate-200 p-3.5 shadow-2xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Two Mode Buttons */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 flex-1">
            <button
              type="button"
              disabled={!isMaster}
              onClick={() => handleSetFunnelMode('automatica')}
              className={`text-left rounded-[10px] border px-3.5 py-2.5 transition-all flex items-start gap-3 disabled:cursor-default ${
                funnelCfg.mode === 'automatica'
                  ? 'border-[#6D28D9] bg-purple-50/70 ring-1 ring-[#6D28D9]/25'
                  : 'border-slate-200 bg-slate-50/60 hover:bg-slate-50 disabled:opacity-60'
              }`}
            >
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                  funnelCfg.mode === 'automatica'
                    ? 'bg-[#6D28D9] text-white'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                <Sparkles className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold text-slate-900">
                    Etapa Automática
                  </span>
                  {funnelCfg.mode === 'automatica' && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                      Modo ativo
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                  Cria e avança cards sozinho pelo WhatsApp/IA, permitindo editar ou mover manualmente quando precisar.
                </p>
              </div>
            </button>

            <button
              type="button"
              disabled={!isMaster}
              onClick={() => handleSetFunnelMode('manual')}
              className={`text-left rounded-[10px] border px-3.5 py-2.5 transition-all flex items-start gap-3 disabled:cursor-default ${
                funnelCfg.mode === 'manual'
                  ? 'border-amber-500 bg-amber-50/70 ring-1 ring-amber-400/30'
                  : 'border-slate-200 bg-slate-50/60 hover:bg-slate-50 disabled:opacity-60'
              }`}
            >
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                  funnelCfg.mode === 'manual'
                    ? 'bg-amber-600 text-white'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                <Hand className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold text-slate-900">
                    Etapa Manual
                  </span>
                  {funnelCfg.mode === 'manual' && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-200 text-amber-900">
                      Modo ativo
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                  Pausa automações em segundo plano: o Master cria, edita e movimenta todos os cards manualmente.
                </p>
              </div>
            </button>
          </div>

          {/* Card Origin Filter + Rules Config Toggle */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setModeFilter('todos')}
                className={`px-2.5 py-1.5 rounded-md font-semibold transition-colors ${
                  modeFilter === 'todos'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Todas ({dealModeStats.total})
              </button>
              <button
                type="button"
                onClick={() => setModeFilter('automatica')}
                className={`px-2.5 py-1.5 rounded-md font-semibold transition-colors ${
                  modeFilter === 'automatica'
                    ? 'bg-white text-[#6D28D9] shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Automática ({dealModeStats.autoCount})
              </button>
              <button
                type="button"
                onClick={() => setModeFilter('manual')}
                className={`px-2.5 py-1.5 rounded-md font-semibold transition-colors ${
                  modeFilter === 'manual'
                    ? 'bg-white text-amber-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Manual ({dealModeStats.manualCount})
              </button>
            </div>

            {isMaster && (
              <button
                type="button"
                onClick={() => setRulesPanelOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                  rulesPanelOpen
                    ? 'border-[#6D28D9] bg-purple-50 text-[#6D28D9]'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Regras automáticas
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Automatic Rules Configuration (Master only) */}
        {isMaster && rulesPanelOpen && (
          <div className="pt-3 border-t border-slate-100 grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-800">
                Gatilhos da Etapa Automática
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={funnelCfg.autoCreateOnIncoming}
                  onChange={(e) =>
                    updateActiveCompany((comp) => ({
                      ...comp,
                      settings: {
                        ...comp.settings,
                        funnelAutoCreateOnIncoming: e.target.checked,
                      },
                    }))
                  }
                  className="rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                />
                Criar card automaticamente quando entrar novo atendimento no WhatsApp
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={funnelCfg.autoAdvanceOnClaim}
                  onChange={(e) =>
                    updateActiveCompany((comp) => ({
                      ...comp,
                      settings: {
                        ...comp.settings,
                        funnelAutoAdvanceOnClaim: e.target.checked,
                      },
                    }))
                  }
                  className="rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                />
                Avançar etapa quando a IA/menu transferir ou um atendente assumir
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={funnelCfg.autoFinishOnClose}
                  onChange={(e) =>
                    updateActiveCompany((comp) => ({
                      ...comp,
                      settings: {
                        ...comp.settings,
                        funnelAutoFinishOnClose: e.target.checked,
                      },
                    }))
                  }
                  className="rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                />
                Mover para a etapa final quando o atendimento for finalizado
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Etapa ao entrar mensagem
                </label>
                <select
                  value={funnelCfg.entryStageId}
                  onChange={(e) =>
                    updateActiveCompany((comp) => ({
                      ...comp,
                      settings: {
                        ...comp.settings,
                        funnelEntryStageId: e.target.value,
                      },
                    }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                >
                  {activeCompany.funnelColumns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Etapa ao assumir / transferir
                </label>
                <select
                  value={funnelCfg.progressStageId}
                  onChange={(e) =>
                    updateActiveCompany((comp) => ({
                      ...comp,
                      settings: {
                        ...comp.settings,
                        funnelProgressStageId: e.target.value,
                      },
                    }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                >
                  {activeCompany.funnelColumns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Etapa ao finalizar (manual/auto)
                </label>
                <select
                  value={funnelCfg.finishStageId}
                  onChange={(e) =>
                    updateActiveCompany((comp) => ({
                      ...comp,
                      settings: {
                        ...comp.settings,
                        funnelFinishStageId: e.target.value,
                      },
                    }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                >
                  {activeCompany.funnelColumns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
                {!activeCompany.funnelColumns.some((c) =>
                  /fechamento/i.test(c.title)
                ) && (
                  <button
                    type="button"
                    onClick={handleCreateDefaultFechamentoCol}
                    className="mt-1 text-[11px] font-semibold text-[#6D28D9] hover:underline"
                  >
                    + Criar aba &quot;FECHAMENTO&quot; automaticamente
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Kanban com menu fixo de títulos das abas + barra de rolagem horizontal */}
      <div>
        {/* Menu Fixo no topo ao rolar a página */}
        <div className="sticky top-0 z-20 bg-[#F8F9FB]/95 backdrop-blur-sm pt-2 pb-2 space-y-2 border-b border-slate-200/80 shadow-[0_6px_14px_-10px_rgba(15,23,42,0.22)]">
          {/* Barra de rolagem horizontal (cursor) quando há mais abas do que cabem na tela */}
          {scrollMetrics.maxScrollLeft > 2 && (
            <div className="bg-white border border-slate-200 rounded-xl px-3 py-2 shadow-2xs flex items-center gap-2.5 select-none">
              <button
                type="button"
                disabled={scrollMetrics.scrollLeft <= 2}
                onClick={() => scrollKanbanBy(-311)}
                className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center shrink-0 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                title="Rolar abas para a esquerda"
                aria-label="Rolar abas para a esquerda"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <div
                ref={kanbanTrackRef}
                onPointerDown={handleTrackPointerDown}
                role="scrollbar"
                aria-orientation="horizontal"
                aria-label="Barra de rolagem horizontal das abas do Kanban"
                aria-valuemin={0}
                aria-valuemax={Math.round(scrollMetrics.maxScrollLeft)}
                aria-valuenow={Math.round(scrollMetrics.scrollLeft)}
                className="relative flex-1 h-4 flex items-center cursor-pointer"
              >
                <div className="w-full h-2.5 rounded-full bg-slate-200/90 overflow-hidden relative">
                  <div
                    onPointerDown={handleThumbPointerDown}
                    onPointerMove={handleThumbPointerMove}
                    onPointerUp={handleThumbPointerUp}
                    onPointerCancel={handleThumbPointerUp}
                    style={{
                      width: `${scrollMetrics.thumbWidthPct}%`,
                      left: `${scrollMetrics.thumbLeftPct}%`,
                    }}
                    className={`absolute top-0 bottom-0 rounded-full transition-colors ${
                      isDraggingThumb
                        ? 'bg-[#5B21B6] cursor-grabbing'
                        : 'bg-[#6D28D9] hover:bg-[#5B21B6] cursor-grab'
                    }`}
                    title="Arraste para rolar as abas do Kanban"
                  />
                </div>
              </div>

              <button
                type="button"
                disabled={scrollMetrics.scrollLeft >= scrollMetrics.maxScrollLeft - 2}
                onClick={() => scrollKanbanBy(311)}
                className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center shrink-0 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                title="Rolar abas para a direita"
                aria-label="Rolar abas para a direita"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              <span className="hidden sm:inline text-[11px] font-medium text-slate-500 whitespace-nowrap tabular-nums">
                {activeCompany.funnelColumns.length} abas
              </span>
            </div>
          )}

          {/* Cabeçalhos fixos das abas (sincronizados horizontalmente com as colunas abaixo) */}
          <div
            ref={kanbanHeaderScrollRef}
            onScroll={handleHeaderScroll}
            className="flex gap-4 overflow-x-auto items-stretch kanban-header-scroll-hidden"
          >
            {columnsWithDeals.map(({ col, colIndex, colDeals, colTotal }) => {
              const isDropTarget = dragOverColId === col.id;
              return (
                <div
                  key={`header-${col.id}`}
                  onDragOver={(e) => {
                    if (!isMaster) return;
                    e.preventDefault();
                    setDragOverColId(col.id);
                  }}
                  onDragLeave={() => {
                    if (!isMaster) return;
                    setDragOverColId(null);
                  }}
                  onDrop={(e) => {
                    if (!isMaster) return;
                    e.preventDefault();
                    setDragOverColId(null);
                    if (draggedDealId) {
                      moveDealToStage(draggedDealId, col.id);
                      setDraggedDealId(null);
                    }
                  }}
                  className={`w-[295px] shrink-0 rounded-[12px] border overflow-hidden transition-colors flex flex-col shadow-xs ${
                    isDropTarget
                      ? 'bg-purple-50 border-[#6D28D9]'
                      : 'bg-white border-slate-200/90'
                  }`}
                >
                  {/* Faixa de cor ampliada no topo da aba */}
                  <div
                    className="h-3.5 w-full shrink-0"
                    style={{ backgroundColor: col.color || '#6D28D9' }}
                  />
                  <div className="px-3.5 pt-2.5 pb-1.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span
                        className="w-3.5 h-3.5 rounded-full shrink-0 ring-2 ring-slate-100"
                        style={{ backgroundColor: col.color || '#6D28D9' }}
                      />
                      <span className="font-display font-bold text-sm text-slate-900 truncate">
                        {col.title}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {isMaster && (
                        <>
                          <button
                            type="button"
                            disabled={colIndex === 0}
                            onClick={() => handleMoveColumn(colIndex, -1)}
                            className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded disabled:opacity-30 transition-colors"
                            title="Mover aba para a esquerda"
                          >
                            <ArrowLeft className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={colIndex === activeCompany.funnelColumns.length - 1}
                            onClick={() => handleMoveColumn(colIndex, 1)}
                            className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded disabled:opacity-30 transition-colors"
                            title="Mover aba para a direita"
                          >
                            <ArrowRight className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenEditCol(col)}
                            className="p-1 text-slate-400 hover:text-[#6D28D9] hover:bg-slate-100 rounded transition-colors"
                            title="Editar nome e cor da aba"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingCol(col)}
                            className="p-1 text-slate-400 hover:text-rose-600 hover:bg-slate-100 rounded transition-colors"
                            title="Excluir aba"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                      <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-slate-800 tabular-nums ml-0.5">
                        {colDeals.length}
                      </span>
                    </div>
                  </div>

                  <div className="px-3.5 pb-2.5 flex items-center justify-between gap-2 text-[11px] font-medium text-slate-500 tabular-nums mt-auto">
                    <span>{formatBRL(colTotal)}</span>
                    {isSubjectSpecificColumn(col) && (
                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-purple-50 text-[#6D28D9] border border-purple-200 text-[10px] font-semibold truncate max-w-[165px]"
                        title={
                          col.keywords && col.keywords.length > 0
                            ? `Transferência automática por assunto: ${col.keywords.join(', ')}`
                            : `Transferência automática quando o assunto citar "${col.title}"`
                        }
                      >
                        <Sparkles className="w-2.5 h-2.5 shrink-0" />
                        {col.keywords && col.keywords.length > 0
                          ? col.keywords.slice(0, 2).join(', ')
                          : `Assunto: ${col.title}`}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Kanban Board (Cards das colunas) */}
        <div
          ref={kanbanScrollRef}
          onScroll={handleBoardScroll}
          className="flex gap-4 overflow-x-auto pt-2.5 pb-4 items-start kanban-scrollbar"
        >
          {columnsWithDeals.map(({ col, colIndex, colDeals }) => {
            const isDropTarget = dragOverColId === col.id;
            const visibleLimit = visibleCountByCol[col.id] ?? KANBAN_COLUMN_PAGE_SIZE;
            const displayedDeals = colDeals.slice(0, visibleLimit);
            const remainingCount = Math.max(0, colDeals.length - displayedDeals.length);
            const isExpanded = visibleLimit > KANBAN_COLUMN_PAGE_SIZE;

            return (
              <div
                key={col.id}
                onDragOver={(e) => {
                  if (!isMaster) return;
                  e.preventDefault();
                  setDragOverColId(col.id);
                }}
                onDragLeave={() => {
                  if (!isMaster) return;
                  setDragOverColId(null);
                }}
                onDrop={(e) => {
                  if (!isMaster) return;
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
                {/* Cards */}
                <div className="p-2.5 pb-3 space-y-2.5 min-h-[240px]">
                {displayedDeals.map((deal) => {
                  const isStalled =
                    deal.daysInStage > activeCompany.settings.followupStaleDays &&
                    col.id !== 'fechado' &&
                    col.id !== 'perdido' &&
                    col.id !== funnelCfg.finishStageId;
                  const isAutoCard =
                    deal.mode === 'automatica' && !deal.manualOverride;
                  const dealSector = deal.sectorId
                    ? activeCompany.sectors.find((s) => s.id === deal.sectorId)
                    : undefined;

                  return (
                    <div
                      key={deal.id}
                      draggable={isMaster}
                      onDragStart={() => {
                        if (!isMaster) return;
                        setDraggedDealId(deal.id);
                      }}
                      onDragEnd={() => {
                        if (!isMaster) return;
                        setDraggedDealId(null);
                        setDragOverColId(null);
                      }}
                      className={`bg-white rounded-[10px] p-3.5 transition-all shadow-2xs group ${
                        isMaster ? 'cursor-grab active:cursor-grabbing' : ''
                      } ${
                        isStalled
                          ? 'border-2 border-orange-400'
                          : 'border border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-semibold text-sm text-slate-900 leading-snug">
                          {deal.contactName}
                        </div>
                        {isMaster && (
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleOpenEditDealModal(deal)}
                              className="p-1 text-slate-400 hover:text-[#6D28D9] opacity-70 group-hover:opacity-100 transition-opacity"
                              title="Editar manualmente / alterar etapa ou modo"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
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
                        )}
                      </div>

                      <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                            isAutoCard
                              ? 'bg-purple-50 text-[#6D28D9] border-purple-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {isAutoCard ? (
                            <Bot className="w-2.5 h-2.5" />
                          ) : (
                            <Hand className="w-2.5 h-2.5" />
                          )}
                          {isAutoCard ? 'Automática' : 'Manual'}
                        </span>
                        {dealSector && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600">
                            {dealSector.name}
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-slate-600 mt-1.5 line-clamp-2">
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

                      {/* Accessible Quick Move Controls (Master only) */}
                      {isMaster && (
                        <div className="mt-2.5 flex items-center justify-between gap-1.5">
                          <button
                            type="button"
                            disabled={colIndex === 0}
                            onClick={() => handleStepDeal(deal.id, col.id, -1)}
                            className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30 shrink-0"
                            title="Mover manualmente para aba anterior"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                          <select
                            value={deal.stageId}
                            onChange={(e) => moveDealToStage(deal.id, e.target.value)}
                            onMouseDown={(e) => e.stopPropagation()}
                            title="Escolher etapa manualmente"
                            className="flex-1 min-w-0 rounded border border-slate-200 bg-slate-50 hover:bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 truncate focus:outline-none focus:border-[#6D28D9]"
                          >
                            {activeCompany.funnelColumns.map((targetCol) => (
                              <option key={targetCol.id} value={targetCol.id}>
                                {targetCol.title}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={colIndex === activeCompany.funnelColumns.length - 1}
                            onClick={() => handleStepDeal(deal.id, col.id, 1)}
                            className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30 shrink-0"
                            title="Avançar manualmente para próxima aba"
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                      {isStalled && (
                        <div className="mt-1.5 text-center text-[10px] font-semibold text-orange-700">
                          Parado &gt; {activeCompany.settings.followupStaleDays}d
                        </div>
                      )}
                    </div>
                  );
                })}
                {colDeals.length === 0 && (
                  <div className="h-[120px] rounded-[10px] border border-dashed border-slate-300/80 flex items-center justify-center px-3 text-center text-[11px] text-slate-400">
                    {isMaster
                      ? 'Arraste um card para cá ou use o seletor de etapa'
                      : 'Nenhum card nesta etapa'}
                  </div>
                )}
                {colDeals.length > KANBAN_COLUMN_PAGE_SIZE && (
                  <div className="pt-1 space-y-1.5">
                    <div className="text-center text-[11px] font-medium text-slate-500 tabular-nums">
                      Mostrando {displayedDeals.length} de {colDeals.length} cards
                    </div>
                    {remainingCount > 0 && (
                      <button
                        type="button"
                        onClick={() => handleShowMoreInColumn(col.id)}
                        className="w-full py-2 px-3 rounded-[10px] border border-purple-200 bg-white hover:bg-purple-50 hover:border-[#6D28D9] text-[#6D28D9] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors shadow-2xs"
                      >
                        <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Carregar mais (+{Math.min(KANBAN_COLUMN_PAGE_SIZE, remainingCount)}) · {remainingCount}{' '}
                          {remainingCount === 1 ? 'restante' : 'restantes'}
                        </span>
                      </button>
                    )}
                    {isExpanded && (
                      <button
                        type="button"
                        onClick={() => handleResetColumnLimit(col.id)}
                        className="w-full py-1.5 px-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-white text-slate-600 hover:text-slate-900 text-[11px] font-medium flex items-center justify-center gap-1 transition-colors"
                      >
                        <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                        <span>Mostrar apenas {KANBAN_COLUMN_PAGE_SIZE}</span>
                      </button>
                    )}
                  </div>
                )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Modal: Cadastrar / Editar Aba do Funil */}
      {isMaster && colModalOpen && (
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
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Assuntos / palavras-chave automáticas (opcional)
                </label>
                <input
                  type="text"
                  value={colKeywordsInput}
                  onChange={(e) => setColKeywordsInput(e.target.value)}
                  placeholder="Ex.: nota fiscal, nf-e, nfe, danfe (separe por vírgula)"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-[#6D28D9]"
                />
                <label className="mt-2 flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={colAutoMatchByTitle}
                    onChange={(e) => setColAutoMatchByTitle(e.target.checked)}
                    className="rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                  />
                  Transferir automaticamente também quando o assunto mencionar o nome da aba
                </label>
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
      {isMaster && deletingCol && (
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

      {/* Modal: Novo card manual / Editar card */}
      {isMaster && dealModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-[12px] border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900">
                {editingDeal
                  ? `Editar card em ${funnelDisplayName}`
                  : `Novo card manual em ${funnelDisplayName}`}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setDealModalOpen(false);
                  setEditingDeal(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveDeal} className="p-5 space-y-4">
              {editingDeal ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Cliente
                  </label>
                  <input
                    type="text"
                    required
                    value={contactNameDraft}
                    onChange={(e) => setContactNameDraft(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              ) : (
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
              )}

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
                    Aba / Etapa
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

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Controle deste card
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDealModeInput('automatica')}
                    className={`px-3 py-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 ${
                      dealModeInput === 'automatica'
                        ? 'border-[#6D28D9] bg-purple-50 text-[#6D28D9]'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    <Bot className="w-3.5 h-3.5" />
                    Automática
                  </button>
                  <button
                    type="button"
                    onClick={() => setDealModeInput('manual')}
                    className={`px-3 py-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 ${
                      dealModeInput === 'manual'
                        ? 'border-amber-500 bg-amber-50 text-amber-800'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    <Hand className="w-3.5 h-3.5" />
                    Manual (livre)
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  No modo Manual, o card não será alterado pelas regras automáticas de chat.
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setDealModalOpen(false);
                    setEditingDeal(null);
                  }}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium"
                >
                  {editingDeal ? 'Salvar alterações' : 'Criar card'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

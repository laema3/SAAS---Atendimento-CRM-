import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckSquare,
  Clock,
  Cloud,
  KeyRound,
  Lock,
  MessageSquare,
  Pencil,
  Plus,
  Radio,
  Send,
  Shield,
  ShieldCheck,
  Square,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import {
  ALL_MENU_SECTIONS,
  DEFAULT_ADMIN_SECTIONS,
  DEFAULT_ATENDENTE_SECTIONS,
  DEFAULT_MASTER_SECTIONS,
  Sector,
  SectionId,
  TeamUser,
  UserRole,
  getMenuSectionLabel,
  isSectionAllowedForUser,
  isSectionEnabledForCompany,
} from '../types/crm';
import { getInitials, sortUsersAlphabetically } from '../utils/crmHelpers';

export const SetoresUsuariosScreen: React.FC = () => {
  const {
    activeCompany,
    activeUser,
    updateActiveCompany,
    showToast,
    logAudit,
    syncActiveCompanyToCloud,
    cloudSyncStatus,
    saasCompanies,
    saasSegments,
    isSuperAdmin,
    sendInternalMessage,
    markInternalMessagesAsRead,
    clearInternalConversation,
  } = useCrm();

  const unreadByPartnerId = useMemo(() => {
    const counts = new Map<string, number>();
    let latestUnreadPartner: string | null = null;
    let latestUnreadTs = -1;
    for (const m of activeCompany.internalMessages || []) {
      if ((m.clearedByUsers || []).includes(activeUser.id)) continue;
      if (m.senderId === activeUser.id) continue;
      const isForMe =
        !m.recipientId || m.recipientId === 'all' || m.recipientId === activeUser.id;
      if (!isForMe) continue;
      const isReadByMe = Array.isArray(m.readByUsers)
        ? m.readByUsers.includes(activeUser.id)
        : Boolean(m.recipientId && m.recipientId !== 'all' && m.read);
      if (isReadByMe) continue;
      const partnerKey =
        !m.recipientId || m.recipientId === 'all' ? 'all' : m.senderId;
      counts.set(partnerKey, (counts.get(partnerKey) || 0) + 1);
      if ((m.timestampMs || 0) >= latestUnreadTs) {
        latestUnreadTs = m.timestampMs || 0;
        latestUnreadPartner = partnerKey;
      }
    }
    return { counts, latestUnreadPartner };
  }, [activeCompany.internalMessages, activeUser.id]);

  const unreadInternalCount = useMemo(() => {
    let total = 0;
    unreadByPartnerId.counts.forEach((v) => {
      total += v;
    });
    return total;
  }, [unreadByPartnerId]);

  const [screenTab, setScreenTab] = useState<'setores_usuarios' | 'monitor_chat'>(() =>
    unreadInternalCount > 0 ? 'monitor_chat' : 'setores_usuarios'
  );
  const [internalText, setInternalText] = useState('');
  const [internalRecipientId, setInternalRecipientId] = useState<string>(() =>
    unreadByPartnerId.latestUnreadPartner || 'all'
  );
  const [pendingSwitchRecipientId, setPendingSwitchRecipientId] = useState<string | null>(null);
  const [confirmClearCurrentOnly, setConfirmClearCurrentOnly] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const currentConversationMsgs = useMemo(() => {
    return (activeCompany.internalMessages || []).filter((m) => {
      if ((m.clearedByUsers || []).includes(activeUser.id)) return false;
      if (internalRecipientId === 'all') {
        return !m.recipientId || m.recipientId === 'all';
      }
      return (
        (m.senderId === activeUser.id && m.recipientId === internalRecipientId) ||
        (m.senderId === internalRecipientId && m.recipientId === activeUser.id)
      );
    });
  }, [activeCompany.internalMessages, activeUser.id, internalRecipientId]);

  const getRecipientDisplayName = (targetId: string): string => {
    if (targetId === 'all') return 'Todos da Equipe (Geral)';
    return activeCompany.users.find((u) => u.id === targetId)?.name || 'Colega';
  };

  const handleRequestSwitchRecipient = (nextId: string) => {
    if (!nextId || nextId === internalRecipientId) return;
    if (currentConversationMsgs.length > 0) {
      setPendingSwitchRecipientId(nextId);
      setConfirmClearCurrentOnly(false);
      return;
    }
    setInternalRecipientId(nextId);
  };

  const handleConfirmSwitchAndClear = () => {
    if (confirmClearCurrentOnly) {
      clearInternalConversation(internalRecipientId);
      setConfirmClearCurrentOnly(false);
      showToast('Conversa apagada com sucesso.', 'info');
      return;
    }
    if (!pendingSwitchRecipientId) return;
    setInternalRecipientId(pendingSwitchRecipientId);
    setPendingSwitchRecipientId(null);
    setInternalText('');
  };

  useEffect(() => {
    const handleOpenInternal = (e: Event) => {
      const custom = e as CustomEvent<{ partnerId?: string }>;
      const targetPartner =
        custom.detail?.partnerId || unreadByPartnerId.latestUnreadPartner || 'all';
      setScreenTab('monitor_chat');
      if (targetPartner) {
        setInternalRecipientId(targetPartner);
      }
    };
    window.addEventListener('laema:open-internal-chat', handleOpenInternal);
    return () => {
      window.removeEventListener('laema:open-internal-chat', handleOpenInternal);
    };
  }, [unreadByPartnerId.latestUnreadPartner]);

  useEffect(() => {
    if (screenTab === 'monitor_chat') {
      markInternalMessagesAsRead(internalRecipientId);
    }
  }, [screenTab, internalRecipientId, markInternalMessagesAsRead, activeCompany.internalMessages]);

  useEffect(() => {
    if (screenTab === 'monitor_chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [screenTab, internalRecipientId, currentConversationMsgs.length]);

  const isAdminOrMaster =
    activeUser.role === 'master' || activeUser.role === 'administrativo';
  const isLaemaCompany = activeCompany.id === 'laema';

  const visibleUsers = sortUsersAlphabetically(
    isAdminOrMaster
      ? activeCompany.users
      : activeCompany.users.filter((u) => u.id === activeUser.id)
  );

  // Sector Modal & Form State
  const [sectorModalOpen, setSectorModalOpen] = useState(false);
  const [editingSectorId, setEditingSectorId] = useState<string | null>(null);
  const [secName, setSecName] = useState('');
  const [secColor, setSecColor] = useState('#6D28D9');
  const [secDesc, setSecDesc] = useState('');
  const [secHours, setSecHours] = useState('Seg a Sex, 08:00 – 18:00');

  // User Modal & Form State
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [uName, setUName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uRole, setURole] = useState<UserRole>('usuario');
  const [uSectorIds, setUSectorIds] = useState<string[]>(
    activeCompany.sectors[0]?.id ? [activeCompany.sectors[0].id] : []
  );
  const [uPassword, setUPassword] = useState('');
  const [uAllowedSections, setUAllowedSections] = useState<SectionId[]>(
    DEFAULT_ATENDENTE_SECTIONS
  );
  const [uLinkedCompanyIds, setULinkedCompanyIds] = useState<string[]>([]);
  const [uProtectedSections, setUProtectedSections] = useState<SectionId[]>([]);

  const assignableMenuSections = ALL_MENU_SECTIONS.filter((s) => {
    if (s.id === 'redes_sociais') return isLaemaCompany;
    if (s.id === 'canais_sociais') {
      return isSectionEnabledForCompany(activeCompany, 'canais_sociais');
    }
    return true;
  });
  const linkableCompanies =
    isLaemaCompany && isSuperAdmin && activeUser.role === 'master'
      ? saasCompanies.filter(
          (c) => c.id !== activeCompany.id && c.status !== 'bloqueado'
        )
      : [];
  const canAssignProtectedSections =
    uRole === 'master' || uRole === 'administrativo';
  const canAssignCompanyLinks =
    isLaemaCompany &&
    isSuperAdmin &&
    activeUser.role === 'master' &&
    (uRole === 'master' || uRole === 'administrativo');

  // Dedicated Change Password Modal State
  const [passwordModalUser, setPasswordModalUser] = useState<TeamUser | null>(null);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');

  // Delete Confirmation State
  const [deleteTarget, setDeleteTarget] = useState<{
    type: 'sector' | 'user';
    id: string;
    name: string;
  } | null>(null);

  // --- Sector Handlers ---
  const handleOpenCreateSector = () => {
    if (!isAdminOrMaster) return;
    setEditingSectorId(null);
    setSecName('');
    setSecColor('#6D28D9');
    setSecDesc('');
    setSecHours('Seg a Sex, 08:00 – 18:00');
    setSectorModalOpen(true);
  };

  const handleOpenEditSector = (sector: Sector) => {
    if (!isAdminOrMaster) return;
    setEditingSectorId(sector.id);
    setSecName(sector.name);
    setSecColor(sector.color || '#6D28D9');
    setSecDesc(sector.description);
    setSecHours(sector.hours);
    setSectorModalOpen(true);
  };

  const handleSaveSector = (e: React.FormEvent) => {
    e.preventDefault();
    if (!secName.trim() || !isAdminOrMaster) return;

    if (editingSectorId) {
      updateActiveCompany((comp) => ({
        ...comp,
        sectors: comp.sectors.map((s) =>
          s.id === editingSectorId
            ? {
                ...s,
                name: secName.trim(),
                color: secColor,
                description: secDesc.trim() || 'Atendimento especializado.',
                hours: secHours.trim() || 'Seg a Sex, 08:00 – 18:00',
              }
            : s
        ),
      }), { immediate: true });
      logAudit(`Editou setor: ${secName.trim()}`, activeCompany.name);
      showToast('Setor atualizado com sucesso.', 'success');
    } else {
      updateActiveCompany((comp) => ({
        ...comp,
        sectors: [
          ...comp.sectors,
          {
            id: `sec-${Date.now()}`,
            name: secName.trim(),
            color: secColor,
            description: secDesc.trim() || 'Atendimento especializado.',
            hours: secHours.trim() || 'Seg a Sex, 08:00 – 18:00',
          },
        ],
      }), { immediate: true });
      logAudit(`Criou setor: ${secName.trim()}`, activeCompany.name);
      showToast('Setor criado com sucesso.', 'success');
    }
    setSectorModalOpen(false);
  };

  // --- User Handlers ---
  const handleToggleSection = (secId: SectionId) => {
    if (!isAdminOrMaster) return;
    setUAllowedSections((prev) => {
      const removing = prev.includes(secId);
      if (removing) {
        setUProtectedSections((curr) => curr.filter((id) => id !== secId));
        return prev.filter((id) => id !== secId);
      }
      return [...prev, secId];
    });
  };

  const handleToggleProtectedSection = (secId: SectionId) => {
    if (!isAdminOrMaster || !canAssignProtectedSections) return;
    setUProtectedSections((prev) =>
      prev.includes(secId) ? prev.filter((id) => id !== secId) : [...prev, secId]
    );
  };

  const handleToggleLinkedCompany = (companyId: string) => {
    if (!isAdminOrMaster || !canAssignCompanyLinks) return;
    setULinkedCompanyIds((prev) =>
      prev.includes(companyId)
        ? prev.filter((id) => id !== companyId)
        : [...prev, companyId]
    );
  };

  const handleSelectAllSections = () => {
    if (!isAdminOrMaster) return;
    setUAllowedSections(assignableMenuSections.map((s) => s.id));
  };

  const handleDeselectAllSections = () => {
    if (!isAdminOrMaster) return;
    setUAllowedSections([]);
    setUProtectedSections([]);
  };

  const handleSetPresetAtendente = () => {
    if (!isAdminOrMaster) return;
    setUAllowedSections(DEFAULT_ATENDENTE_SECTIONS);
    setUProtectedSections((prev) =>
      prev.filter((id) => DEFAULT_ATENDENTE_SECTIONS.includes(id))
    );
  };

  const handleToggleUserSector = (sectorId: string) => {
    if (!isAdminOrMaster) return;
    setUSectorIds((prev) =>
      prev.includes(sectorId)
        ? prev.filter((id) => id !== sectorId)
        : [...prev, sectorId]
    );
  };

  const handleSelectAllUserSectors = () => {
    if (!isAdminOrMaster) return;
    setUSectorIds(activeCompany.sectors.map((s) => s.id));
  };

  const handleClearUserSectors = () => {
    if (!isAdminOrMaster) return;
    setUSectorIds([]);
  };

  const handleRoleChange = (newRole: UserRole) => {
    if (!isAdminOrMaster) return;
    setURole(newRole);
    if (newRole === 'master') {
      setUAllowedSections(
        activeCompany.id === 'laema'
          ? DEFAULT_MASTER_SECTIONS
          : DEFAULT_MASTER_SECTIONS.filter((s) => s !== 'redes_sociais')
      );
      if (uSectorIds.length <= 1 && activeCompany.sectors.length > 0) {
        setUSectorIds(activeCompany.sectors.map((s) => s.id));
      }
    } else if (newRole === 'administrativo') {
      setUAllowedSections(DEFAULT_ADMIN_SECTIONS);
    } else {
      setULinkedCompanyIds([]);
      setUProtectedSections([]);
      if (uAllowedSections.length >= DEFAULT_ADMIN_SECTIONS.length) {
        setUAllowedSections(DEFAULT_ATENDENTE_SECTIONS);
      }
    }
  };

  const handleOpenCreateUser = () => {
    if (!isAdminOrMaster) return;
    setEditingUserId(null);
    setUName('');
    setUEmail('');
    setUPassword('');
    setURole('usuario');
    setUSectorIds(activeCompany.sectors[0]?.id ? [activeCompany.sectors[0].id] : []);
    setUAllowedSections(DEFAULT_ATENDENTE_SECTIONS);
    setULinkedCompanyIds([]);
    setUProtectedSections([]);
    setUserModalOpen(true);
  };

  const handleOpenEditUser = (user: TeamUser) => {
    if (!isAdminOrMaster && user.id !== activeUser.id) return;
    setEditingUserId(user.id);
    setUName(user.name);
    setUEmail(user.email);
    setUPassword(user.password || '');
    setURole(user.role);
    const validSectorIds = activeCompany.sectors.map((s) => s.id);
    const existingSectors = Array.isArray(user.sectorIds)
      ? user.sectorIds.filter((id) => validSectorIds.includes(id))
      : [];
    setUSectorIds(
      existingSectors.length > 0
        ? existingSectors
        : user.role === 'master'
        ? validSectorIds
        : activeCompany.sectors[0]?.id
        ? [activeCompany.sectors[0].id]
        : []
    );
    const resolvedAllowed =
      user.allowedSections && user.allowedSections.length > 0
        ? user.allowedSections
        : user.role === 'master'
        ? DEFAULT_MASTER_SECTIONS
        : user.role === 'administrativo'
        ? DEFAULT_ADMIN_SECTIONS
        : DEFAULT_ATENDENTE_SECTIONS;
    setUAllowedSections(
      activeCompany.id === 'laema'
        ? resolvedAllowed
        : resolvedAllowed.filter((s) => s !== 'redes_sociais')
    );
    setULinkedCompanyIds(
      isLaemaCompany && (user.role === 'master' || user.role === 'administrativo')
        ? Array.isArray(user.linkedCompanyIds)
          ? user.linkedCompanyIds
          : []
        : []
    );
    setUProtectedSections(
      user.role === 'master' || user.role === 'administrativo'
        ? Array.isArray(user.passwordProtectedSections)
          ? user.passwordProtectedSections
          : []
        : []
    );
    setUserModalOpen(true);
  };

  const handleOpenPasswordModal = (user: TeamUser) => {
    if (!isAdminOrMaster && user.id !== activeUser.id) return;
    setPasswordModalUser(user);
    setNewPasswordInput('');
    setConfirmPasswordInput('');
  };

  const handleSaveNewPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordModalUser) return;
    const trimmed = newPasswordInput.trim();
    if (trimmed.length < 4) {
      showToast('A nova senha deve ter pelo menos 4 caracteres.', 'warning');
      return;
    }
    if (trimmed !== confirmPasswordInput.trim()) {
      showToast('A confirmação da senha não confere.', 'warning');
      return;
    }

    updateActiveCompany((comp) => ({
      ...comp,
      users: comp.users.map((u) =>
        u.id === passwordModalUser.id
          ? {
              ...u,
              password: trimmed,
              passwordSyncRev: Math.max((u.passwordSyncRev || 0) + 1, 2),
            }
          : u
      ),
    }));
    logAudit(`Alterou senha do usuário: ${passwordModalUser.name}`, activeCompany.name);
    showToast(`Senha de ${passwordModalUser.name} atualizada com sucesso!`, 'success');
    setPasswordModalUser(null);
  };

  const handleSaveUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (!uName.trim() || !uEmail.trim()) return;

    if (isAdminOrMaster && activeCompany.sectors.length > 0 && uSectorIds.length === 0) {
      showToast(
        'Marque pelo menos um módulo / setor que este usuário irá usar.',
        'warning'
      );
      return;
    }

    if (isAdminOrMaster && uAllowedSections.length === 0) {
      showToast(
        'Selecione pelo menos uma opção de menu habilitada para este usuário.',
        'warning'
      );
      return;
    }

    const sanitizedAllowed =
      activeCompany.id === 'laema'
        ? uAllowedSections
        : uAllowedSections.filter((s) => s !== 'redes_sociais');

    const sanitizedLinkedCompanies =
      isLaemaCompany && (uRole === 'master' || uRole === 'administrativo')
        ? Array.from(
            new Set(
              uLinkedCompanyIds.filter(
                (id) => id && id !== activeCompany.id && (isSuperAdmin || id !== 'laema')
              )
            )
          )
        : [];

    const sanitizedProtectedSections =
      uRole === 'master' || uRole === 'administrativo'
        ? Array.from(
            new Set(
              uProtectedSections.filter((secId) => sanitizedAllowed.includes(secId))
            )
          )
        : [];

    const validSectorIds = activeCompany.sectors.map((s) => s.id);
    const sanitizedSectorIds = Array.from(
      new Set(uSectorIds.filter((id) => validSectorIds.includes(id)))
    );

    if (editingUserId) {
      updateActiveCompany((comp) => ({
        ...comp,
        users: sortUsersAlphabetically(
          comp.users.map((u) =>
            u.id === editingUserId
              ? isAdminOrMaster
                ? {
                    ...u,
                    name: uName.trim(),
                    email: uEmail.trim(),
                    password: uPassword.trim() || u.password || '123456',
                    passwordSyncRev:
                      uPassword.trim() && uPassword.trim() !== (u.password || '')
                        ? Math.max((u.passwordSyncRev || 0) + 1, 2)
                        : u.passwordSyncRev,
                    role: uRole,
                    allowedSections: sanitizedAllowed,
                    linkedCompanyIds: isLaemaCompany
                      ? sanitizedLinkedCompanies
                      : uRole === 'master' || uRole === 'administrativo'
                      ? Array.isArray(u.linkedCompanyIds)
                        ? u.linkedCompanyIds
                        : []
                      : [],
                    passwordProtectedSections: sanitizedProtectedSections,
                    sectorIds:
                      sanitizedSectorIds.length > 0
                        ? sanitizedSectorIds
                        : comp.sectors[0]?.id
                        ? [comp.sectors[0].id]
                        : [],
                    initials: getInitials(uName.trim()),
                    avatarBg:
                      uRole === 'master'
                        ? '#6D28D9'
                        : uRole === 'administrativo'
                        ? '#0F766E'
                        : '#0284C7',
                  }
                : {
                    ...u,
                    name: uName.trim(),
                    email: uEmail.trim(),
                    password: uPassword.trim() || u.password || '123456',
                    passwordSyncRev:
                      uPassword.trim() && uPassword.trim() !== (u.password || '')
                        ? Math.max((u.passwordSyncRev || 0) + 1, 2)
                        : u.passwordSyncRev,
                    initials: getInitials(uName.trim()),
                  }
              : u
          )
        ),
      }));
      logAudit(`Editou usuário: ${uName.trim()}`, activeCompany.name);
      showToast('Dados do usuário atualizados com sucesso.', 'success');
    } else if (isAdminOrMaster) {
      updateActiveCompany((comp) => ({
        ...comp,
        users: sortUsersAlphabetically([
          ...comp.users,
          {
            id: `usr-${Date.now()}`,
            name: uName.trim(),
            email: uEmail.trim(),
            password: uPassword.trim() || '123456',
            passwordSyncRev: 2,
            role: uRole,
            allowedSections: sanitizedAllowed,
            linkedCompanyIds: sanitizedLinkedCompanies,
            passwordProtectedSections: sanitizedProtectedSections,
            sectorIds:
              sanitizedSectorIds.length > 0
                ? sanitizedSectorIds
                : comp.sectors[0]?.id
                ? [comp.sectors[0].id]
                : [],
            status: 'online',
            initials: getInitials(uName.trim()),
            avatarBg:
              uRole === 'master'
                ? '#6D28D9'
                : uRole === 'administrativo'
                ? '#0F766E'
                : '#0284C7',
          },
        ]),
      }));
      logAudit(`Adicionou usuário: ${uName.trim()}`, activeCompany.name);
      showToast('Usuário adicionado à equipe com módulos e permissões configurados.', 'success');
    }
    setUserModalOpen(false);
  };

  const handleToggleUserStatus = (userId: string) => {
    if (!isAdminOrMaster && userId !== activeUser.id) return;
    updateActiveCompany((comp) => ({
      ...comp,
      users: comp.users.map((u) =>
        u.id === userId
          ? { ...u, status: u.status === 'online' ? 'ausente' : 'online' }
          : u
      ),
    }));
  };

  // --- Delete Handlers ---
  const handleConfirmDelete = () => {
    if (!deleteTarget || !isAdminOrMaster) return;

    if (deleteTarget.type === 'sector') {
      if (activeCompany.sectors.length <= 1) {
        showToast('A empresa precisa ter pelo menos um setor de atendimento.', 'warning');
        setDeleteTarget(null);
        return;
      }
      updateActiveCompany((comp) => ({
        ...comp,
        sectors: comp.sectors.filter((s) => s.id !== deleteTarget.id),
        users: comp.users.map((u) => ({
          ...u,
          sectorIds: u.sectorIds.filter((id) => id !== deleteTarget.id),
        })),
      }));
      logAudit(`Excluiu setor: ${deleteTarget.name}`, activeCompany.name);
      showToast('Setor excluído com sucesso.', 'success');
    } else {
      if (activeCompany.users.length <= 1) {
        showToast('A empresa precisa ter pelo menos um usuário.', 'warning');
        setDeleteTarget(null);
        return;
      }
      updateActiveCompany((comp) => ({
        ...comp,
        users: comp.users.filter((u) => u.id !== deleteTarget.id),
      }));
      logAudit(`Excluiu usuário: ${deleteTarget.name}`, activeCompany.name);
      showToast('Usuário removido da equipe.', 'success');
    }
    setDeleteTarget(null);
  };

  return (
    <div className="p-4 lg:p-6 max-w-[1440px] mx-auto space-y-6">
      {/* Top Navigation Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setScreenTab('setores_usuarios')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors flex items-center gap-2 ${
            screenTab === 'setores_usuarios'
              ? 'bg-[#6D28D9] text-white shadow-xs'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Gestão de Setores e Usuários</span>
        </button>
        <button
          type="button"
          onClick={() => setScreenTab('monitor_chat')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors flex items-center gap-2 ${
            screenTab === 'monitor_chat'
              ? 'bg-[#6D28D9] text-white shadow-xs'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Activity className="w-4 h-4" />
          <span>Monitor em Tempo Real & Chat Interno</span>
          {unreadInternalCount > 0 && (
            <span className="tabular-nums text-xs font-bold px-2 py-0.5 rounded-full text-white bg-red-600 animate-pulse ring-2 ring-red-300 leading-none">
              {unreadInternalCount}
            </span>
          )}
        </button>
      </div>

      {screenTab === 'monitor_chat' ? (
        <div className="space-y-6">
          {/* Live Operator Workload Monitoring */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900 flex items-center gap-2">
                  <Radio className="w-5 h-5 text-emerald-600 animate-pulse" />
                  Atendentes Online e Conversas Atuais
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Visualização em tempo real de quem está conectado e quais clientes cada operador está atendendo.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {activeCompany.users.map((u) => {
                const userActiveConvs = activeCompany.conversations.filter(
                  (c) => c.assigneeId === u.id && c.status !== 'finalizada'
                );
                return (
                  <div
                    key={u.id}
                    className="border border-slate-200 rounded-xl p-4 bg-slate-50/60 flex flex-col justify-between space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className="w-10 h-10 rounded-xl flex items-center justify-center font-bold text-white text-xs shrink-0 shadow-2xs"
                          style={{ backgroundColor: u.avatarBg || '#6D28D9' }}
                        >
                          {u.initials || getInitials(u.name)}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 truncate">
                            {u.name}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {u.role === 'master' ? 'Master' : u.role === 'administrativo' ? 'Administrativo' : 'Atendente'}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold border shrink-0 ${
                          u.status === 'online'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        <span
                          className={`w-2 h-2 rounded-full ${
                            u.status === 'online' ? 'bg-emerald-500' : 'bg-slate-400'
                          }`}
                        />
                        {u.status === 'online' ? 'Online' : 'Ausente'}
                      </span>
                    </div>

                    <div className="border-t border-slate-200/70 pt-2.5 space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                        <span>Atendimentos ativos:</span>
                        <span className="px-2 py-0.5 rounded-md bg-purple-100 text-purple-900 font-bold tabular-nums">
                          {userActiveConvs.length}
                        </span>
                      </div>
                      {userActiveConvs.length === 0 ? (
                        <p className="text-[11px] text-slate-400 italic">
                          Nenhum atendimento atribuído no momento.
                        </p>
                      ) : (
                        <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
                          {userActiveConvs.map((conv) => {
                            const ct = activeCompany.contacts.find(
                              (c) => c.id === conv.contactId
                            );
                            return (
                              <div
                                key={conv.id}
                                className="bg-white border border-slate-200/80 rounded-lg p-2 text-xs flex items-center justify-between gap-2"
                              >
                                <span className="font-semibold text-slate-800 truncate">
                                  {ct?.name || 'Cliente'}
                                </span>
                                <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">
                                  {conv.lastMessageTime || 'Hoje'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Internal Team Chat */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900 flex items-center gap-2">
                  <MessageSquare className="w-5 h-5 text-[#6D28D9]" />
                  Chat Interno da Equipe
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Conversa atual:{' '}
                  <strong className="text-slate-700">
                    {getRecipientDisplayName(internalRecipientId)}
                  </strong>
                  {currentConversationMsgs.length > 0 &&
                    ' · Histórico salvo por conversa'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-500">Conversar com:</span>
                <select
                  value={internalRecipientId}
                  onChange={(e) => handleRequestSwitchRecipient(e.target.value)}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]"
                >
                  <option value="all">
                    📢 Todos da Equipe (Geral)
                    {(unreadByPartnerId.counts.get('all') || 0) > 0
                      ? ` (${unreadByPartnerId.counts.get('all')} nova)`
                      : ''}
                  </option>
                  {activeCompany.users
                    .filter((u) => u.id !== activeUser.id)
                    .map((u) => {
                      const uUnread = unreadByPartnerId.counts.get(u.id) || 0;
                      return (
                        <option key={u.id} value={u.id}>
                          👤 {u.name} ({u.role === 'master' ? 'Master' : u.role === 'administrativo' ? 'Admin' : 'Atendente'})
                          {uUnread > 0 ? ` • ${uUnread} não lida${uUnread > 1 ? 's' : ''}` : ''}
                        </option>
                      );
                    })}
                </select>
                {currentConversationMsgs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setPendingSwitchRecipientId(null);
                      setConfirmClearCurrentOnly(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition-colors"
                    title="Apagar conversa atual"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Apagar</span>
                  </button>
                )}
              </div>
            </div>

            {/* Unread call pills from other colleagues / general chat */}
            {Array.from(unreadByPartnerId.counts.entries()).some(
              ([pid, count]) => pid !== internalRecipientId && count > 0
            ) && (
              <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-xl bg-red-50/70 border border-red-200/80">
                <span className="text-[11px] font-bold text-red-700">
                  Novas mensagens aguardando em outra conversa:
                </span>
                {Array.from(unreadByPartnerId.counts.entries())
                  .filter(([pid, count]) => pid !== internalRecipientId && count > 0)
                  .map(([pid, count]) => (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => handleRequestSwitchRecipient(pid)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-red-300 hover:bg-red-50 text-xs font-semibold text-slate-800 shadow-2xs transition-colors"
                    >
                      <span>{pid === 'all' ? 'Todos da Equipe' : getRecipientDisplayName(pid)}</span>
                      <span className="tabular-nums text-[10px] font-bold px-1.5 py-0.5 rounded-full text-white bg-red-600 animate-pulse leading-none">
                        {count}
                      </span>
                    </button>
                  ))}
              </div>
            )}

            <div className="h-[360px] overflow-y-auto space-y-3 p-3 bg-slate-50/70 rounded-xl border border-slate-200/70">
              {currentConversationMsgs.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center p-6 text-slate-400">
                  <MessageSquare className="w-8 h-8 mb-2 opacity-50" />
                  <p className="text-xs font-semibold text-slate-600">
                    Nenhuma mensagem nesta conversa com{' '}
                    {getRecipientDisplayName(internalRecipientId)}.
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {internalRecipientId === 'all'
                      ? 'Envie uma mensagem para toda a equipe ou escolha um atendente acima para conversar no privado.'
                      : 'As conversas individuais ficam separadas e o histórico de cada usuário é mantido salvo.'}
                  </p>
                </div>
              ) : (
                <>
                  {currentConversationMsgs.map((m) => {
                    const isMe = m.senderId === activeUser.id;
                    const isPrivate = m.recipientId && m.recipientId !== 'all';
                    const recipientObj = isPrivate
                      ? activeCompany.users.find((u) => u.id === m.recipientId)
                      : null;
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                      >
                        <div className="flex flex-wrap items-center gap-1.5 mb-1 px-1">
                          <span className="text-[11px] font-bold text-slate-700">
                            {m.senderName}
                          </span>
                          {isPrivate && (
                            <span className="px-2 py-0.5 rounded bg-purple-100 text-[#6D28D9] text-[10px] font-semibold">
                              🔒 Privado para{' '}
                              {m.recipientId === activeUser.id
                                ? 'você'
                                : recipientObj?.name || m.recipientName || 'Colega'}
                            </span>
                          )}
                          <span className="text-[10px] text-slate-400 tabular-nums">
                            {m.timestamp}
                          </span>
                        </div>
                        <div
                          className={`max-w-[85%] sm:max-w-[70%] rounded-2xl px-4 py-2.5 text-xs sm:text-sm shadow-2xs ${
                            isMe
                              ? 'bg-[#6D28D9] text-white rounded-tr-xs'
                              : isPrivate && m.recipientId === activeUser.id
                              ? 'bg-purple-50 text-slate-900 border border-purple-200 rounded-tl-xs'
                              : 'bg-white text-slate-800 border border-slate-200/80 rounded-tl-xs'
                          }`}
                        >
                          {m.text}
                        </div>
                      </div>
                    );
                  })}
                  <div ref={chatEndRef} />
                </>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!internalText.trim()) return;
                const recipientObj = internalRecipientId === 'all' ? null : activeCompany.users.find(u => u.id === internalRecipientId);
                sendInternalMessage(internalText, internalRecipientId, recipientObj ? recipientObj.name : 'Equipe');
                setInternalText('');
                showToast(
                  internalRecipientId === 'all'
                    ? 'Mensagem enviada para toda a equipe.'
                    : `Mensagem privada enviada para ${recipientObj?.name || 'o atendente'}.`,
                  'success'
                );
              }}
              className="flex items-center gap-2 pt-1"
            >
              <input
                type="text"
                value={internalText}
                onChange={(e) => setInternalText(e.target.value)}
                placeholder={
                  internalRecipientId === 'all'
                    ? 'Digite uma mensagem para toda a equipe...'
                    : `Digite uma mensagem privada para ${activeCompany.users.find(u => u.id === internalRecipientId)?.name || 'o atendente'}...`
                }
                className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-xs sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs sm:text-sm font-semibold transition-colors shadow-2xs shrink-0"
              >
                <Send className="w-4 h-4" />
                <span>Enviar</span>
              </button>
            </form>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-bold text-slate-900">
                  Setores de atendimento
                </h2>
                <p className="text-sm text-slate-500 mt-0.5">
                  Organize filas, horários de expediente e transferências por departamento.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={syncActiveCompanyToCloud}
                  disabled={cloudSyncStatus === 'syncing'}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-sm font-semibold whitespace-nowrap transition-colors"
                  title="Salvar e enviar setores e usuários para todos os computadores"
                >
                  <Cloud className="w-4 h-4" />
                  {cloudSyncStatus === 'syncing' ? 'Sincronizando...' : 'Sincronizar em nuvem'}
                </button>
                {isAdminOrMaster && (
                  <button
                    type="button"
                    onClick={handleOpenCreateSector}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    Novo setor
                  </button>
                )}
              </div>
            </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {activeCompany.sectors.map((sector) => {
            const count = activeCompany.users.filter((u) =>
              u.sectorIds.includes(sector.id)
            ).length;
            return (
              <div
                key={sector.id}
                className="bg-white border border-slate-200/80 rounded-[12px] p-4 flex flex-col justify-between group"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: sector.color }}
                      />
                      <h3 className="font-display font-bold text-sm text-slate-900 truncate">
                        {sector.name}
                      </h3>
                    </div>
                    {isAdminOrMaster && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleOpenEditSector(sector)}
                          className="p-1.5 text-slate-400 hover:text-sky-600 rounded hover:bg-slate-50 transition-colors"
                          title="Editar setor"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDeleteTarget({
                              type: 'sector',
                              id: sector.id,
                              name: sector.name,
                            })
                          }
                          className="p-1.5 text-slate-400 hover:text-rose-600 rounded hover:bg-slate-50 transition-colors"
                          title="Excluir setor"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed line-clamp-2">
                    {sector.description}
                  </p>
                </div>
                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{sector.hours}</span>
                  </div>
                  <span className="font-semibold text-slate-700 tabular-nums inline-flex items-center gap-1 shrink-0 ml-2">
                    <Users className="w-3.5 h-3.5 text-slate-400" />
                    {count}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Users Table */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              {isAdminOrMaster ? 'Usuários e permissões' : 'Meu usuário e senha'}
            </h2>
            <p className="text-xs text-slate-500">
              {isAdminOrMaster
                ? 'Gerencie todos os usuários da equipe, senhas e permissões de acesso.'
                : 'Visualize os dados do seu perfil e altere sua própria senha de acesso.'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleOpenPasswordModal(activeUser)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] border border-purple-200 bg-purple-50 hover:bg-purple-100 text-[#6D28D9] text-sm font-semibold whitespace-nowrap transition-colors"
            >
              <KeyRound className="w-4 h-4" />
              Alterar minha senha
            </button>
            {isAdminOrMaster && (
              <button
                type="button"
                onClick={handleOpenCreateUser}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-sm font-medium whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                Novo usuário
              </button>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-[12px] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Nome</th>
                  <th className="py-3 px-4">E-mail</th>
                  <th className="py-3 px-4">Perfil</th>
                  <th className="py-3 px-4">Menus liberados</th>
                  <th className="py-3 px-4">Setores</th>
                  <th className="py-3 px-4 text-center">Status</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {visibleUsers.map((u) => {
                  const userSectors = activeCompany.sectors.filter((s) =>
                    u.sectorIds.includes(s.id)
                  );
                  const allowed =
                    u.allowedSections ||
                    (u.role === 'master'
                      ? DEFAULT_MASTER_SECTIONS
                      : DEFAULT_ATENDENTE_SECTIONS);
                  const total = ALL_MENU_SECTIONS.length;
                  const isFull = allowed.length === total;

                  return (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="w-8 h-8 rounded-full text-white text-xs font-semibold flex items-center justify-center shrink-0"
                            style={{ backgroundColor: u.avatarBg }}
                          >
                            {u.initials}
                          </span>
                          <span className="font-semibold text-slate-900">{u.name}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">{u.email}</td>
                      <td className="py-3 px-4 text-xs">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold ${
                            u.role === 'master'
                              ? 'bg-purple-50 text-[#6D28D9] border border-purple-200'
                              : u.role === 'administrativo'
                              ? 'bg-amber-50 text-amber-900 border border-amber-200'
                              : 'bg-sky-50 text-sky-800 border border-sky-200'
                          }`}
                        >
                          {u.role === 'master' ? (
                            <Shield className="w-3.5 h-3.5" />
                          ) : u.role === 'administrativo' ? (
                            <ShieldCheck className="w-3.5 h-3.5" />
                          ) : (
                            <UserCheck className="w-3.5 h-3.5" />
                          )}
                          {u.role === 'master' ? 'Master' : u.role === 'administrativo' ? 'Administrativo' : 'Atendente normal'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            title={allowed
                              .map((id) =>
                                getMenuSectionLabel(id, activeCompany.customMenuLabels)
                              )
                              .join(', ')}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium cursor-help ${
                              isFull
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : 'bg-slate-100 text-slate-700 border border-slate-200'
                            }`}
                          >
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                            {isFull
                              ? `Acesso total (${allowed.length}/${total})`
                              : `${allowed.length} de ${total} menus`}
                          </span>
                          {isLaemaCompany &&
                            (u.role === 'master' || u.role === 'administrativo') &&
                            (u.linkedCompanyIds?.length || 0) > 0 && (
                              <span
                                title={`Empresas vinculadas mediante senha: ${u.linkedCompanyIds
                                  ?.map(
                                    (cid) =>
                                      saasCompanies.find((c) => c.id === cid)?.name || cid
                                  )
                                  .join(', ')}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-purple-50 text-[#6D28D9] border border-purple-200"
                              >
                                <Lock className="w-3 h-3 shrink-0" />
                                +{u.linkedCompanyIds?.length} empresa
                                {(u.linkedCompanyIds?.length || 0) > 1 ? 's' : ''}
                              </span>
                            )}
                          {(u.role === 'master' || u.role === 'administrativo') &&
                            (u.passwordProtectedSections?.length || 0) > 0 && (
                              <span
                                title={`Menus com confirmação de senha: ${u.passwordProtectedSections
                                  ?.map((sid) =>
                                    getMenuSectionLabel(sid, activeCompany.customMenuLabels)
                                  )
                                  .join(', ')}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200"
                              >
                                <KeyRound className="w-3 h-3 shrink-0" />
                                {u.passwordProtectedSections?.length} com senha
                              </span>
                            )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {userSectors.length === 0 ? (
                          <span className="text-slate-400">Nenhum</span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1">
                            {userSectors.map((s) => (
                              <span
                                key={s.id}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-medium"
                              >
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: s.color || '#6D28D9' }}
                                />
                                {s.name}
                              </span>
                            ))}
                            {userSectors.length > 1 && (
                              <span
                                title="Este usuário pode alternar entre estes módulos usando senha"
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-purple-50 text-[#6D28D9] border border-purple-200 text-[10px] font-semibold"
                              >
                                <Lock className="w-2.5 h-2.5" />
                                Troca c/ senha
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <button
                          type="button"
                          onClick={() => handleToggleUserStatus(u.id)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                            u.status === 'online'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          {u.status === 'online' ? 'Online' : 'Ausente'}
                        </button>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenPasswordModal(u)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#6D28D9] bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded-md transition-colors"
                            title="Alterar senha"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>Alterar senha</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenEditUser(u)}
                            className="p-1.5 text-slate-400 hover:text-sky-600 rounded hover:bg-slate-100 transition-colors"
                            title="Editar usuário"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          {isAdminOrMaster && (
                            <button
                              type="button"
                              onClick={() =>
                                setDeleteTarget({
                                  type: 'user',
                                  id: u.id,
                                  name: u.name,
                                })
                              }
                              className="p-1.5 text-slate-400 hover:text-rose-600 rounded hover:bg-slate-100 transition-colors"
                              title="Excluir usuário"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Role Permissions Comparison */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200/80 rounded-[12px] p-5">
          <div className="flex items-center gap-2 mb-2.5">
            <Shield className="w-4 h-4 text-[#6D28D9]" />
            <h3 className="font-display font-bold text-sm text-slate-900">
              Perfil MASTER & ADMINISTRATIVO
            </h3>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Administradores e Master visualizam todos os usuários da empresa, podem criar novos usuários, gerenciar setores de atendimento e configurar permissões de menus para cada colaborador.
          </p>
        </div>
        <div className="bg-white border border-slate-200/80 rounded-[12px] p-5">
          <div className="flex items-center gap-2 mb-2.5">
            <UserCheck className="w-4 h-4 text-sky-600" />
            <h3 className="font-display font-bold text-sm text-slate-900">
              Perfil ATENDENTE NORMAL
            </h3>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Cada atendente visualiza apenas o seu próprio usuário e pode alterar a sua própria senha de acesso a qualquer momento.
          </p>
        </div>
        </div>
      </div>
      )}

      {/* Modal: Alterar Senha */}
      {passwordModalUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-[14px] border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-[#6D28D9]" />
                <h3 className="font-display font-bold text-base text-slate-900">
                  Alterar senha — {passwordModalUser.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPasswordModalUser(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveNewPassword} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nova senha <span className="text-red-500">*</span>
                </label>
                <input
                  type="password"
                  required
                  autoFocus
                  value={newPasswordInput}
                  onChange={(e) => setNewPasswordInput(e.target.value)}
                  placeholder="Digite a nova senha"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-[#6D28D9]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Confirmar nova senha <span className="text-red-500">*</span>
                </label>
                <input
                  type="password"
                  required
                  value={confirmPasswordInput}
                  onChange={(e) => setConfirmPasswordInput(e.target.value)}
                  placeholder="Repita a nova senha"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-[#6D28D9]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPasswordModalUser(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-semibold"
                >
                  Salvar nova senha
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Setor (Criar / Editar) */}
      {sectorModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-[12px] border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900">
                {editingSectorId ? 'Editar setor' : 'Criar novo setor'}
              </h3>
              <button
                type="button"
                onClick={() => setSectorModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveSector} className="p-5 space-y-4">
              <div className="flex items-center gap-3">
                <div className="flex-1">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nome do setor
                  </label>
                  <input
                    type="text"
                    required
                    value={secName}
                    onChange={(e) => setSecName(e.target.value)}
                    placeholder="Ex.: Pós-venda"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Cor
                  </label>
                  <input
                    type="color"
                    value={secColor}
                    onChange={(e) => setSecColor(e.target.value)}
                    className="w-11 h-9 rounded-lg border border-slate-300 cursor-pointer"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Descrição
                </label>
                <input
                  type="text"
                  value={secDesc}
                  onChange={(e) => setSecDesc(e.target.value)}
                  placeholder="Responsabilidades do departamento"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Horário de funcionamento
                </label>
                <input
                  type="text"
                  value={secHours}
                  onChange={(e) => setSecHours(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSectorModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium"
                >
                  {editingSectorId ? 'Salvar alterações' : 'Criar setor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Usuário (Adicionar / Editar) */}
      {userModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-[16px] border border-slate-200 shadow-xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[#6D28D9]" />
                <h3 className="font-display font-bold text-base text-slate-900">
                  {editingUserId ? 'Editar usuário e permissões' : 'Adicionar usuário à equipe'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setUserModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveUser} className="p-5 space-y-4 overflow-y-auto flex-1">
              {/* Basic Info */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nome completo <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={uName}
                    onChange={(e) => setUName(e.target.value)}
                    placeholder="Ex.: Rafael Santos"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-[#6D28D9]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    E-mail <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="email"
                    required
                    value={uEmail}
                    onChange={(e) => setUEmail(e.target.value)}
                    placeholder="rafael@empresa.com.br"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-[#6D28D9]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Senha de acesso
                  </label>
                  <input
                    type="password"
                    value={uPassword}
                    onChange={(e) => setUPassword(e.target.value)}
                    placeholder="•••••• (padrão: 123456)"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-[#6D28D9]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Hierarquia / Perfil <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={uRole}
                    disabled={!isAdminOrMaster}
                    onChange={(e) => handleRoleChange(e.target.value as UserRole)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white font-medium focus:outline-none focus:border-[#6D28D9] disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value="usuario">Atendente normal</option>
                    <option value="administrativo">Administrativo</option>
                    <option value="master">Master (Admin total)</option>
                  </select>
                </div>
              </div>

              {/* Quais módulos / setores de atendimento o usuário irá usar (Checkboxes) */}
              {isAdminOrMaster && (
                <div className="pt-3 border-t border-slate-200/80 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <label className="block text-xs font-bold text-slate-900">
                        Quais módulos / setores este usuário irá usar?{' '}
                        <span className="text-red-500">*</span>
                      </label>
                      <p className="text-[11px] text-slate-500">
                        Marque um ou mais módulos de atendimento (ex.: Faturamento, Call Center). Quando houver mais de um marcado, o usuário poderá alternar entre eles usando senha.
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 self-start sm:self-auto shrink-0">
                      <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 tabular-nums">
                        {uSectorIds.length} de {activeCompany.sectors.length} módulo
                        {uSectorIds.length === 1 ? '' : 's'}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={handleSelectAllUserSectors}
                      className="px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium transition-colors"
                    >
                      Marcar todos ({activeCompany.sectors.length})
                    </button>
                    <button
                      type="button"
                      onClick={handleClearUserSectors}
                      className="px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-600 hover:text-rose-700 text-[11px] font-medium transition-colors"
                    >
                      Desmarcar todos
                    </button>
                    {uSectorIds.length > 1 && (
                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-purple-50 text-[#6D28D9] border border-purple-200 text-[11px] font-semibold">
                        <Lock className="w-3 h-3" />
                        Troca entre módulos protegida por senha
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-2.5 bg-emerald-50/40 rounded-xl border border-emerald-200/70 max-h-48 overflow-y-auto">
                    {activeCompany.sectors.map((sector) => {
                      const checked = uSectorIds.includes(sector.id);
                      const isPrimary = uSectorIds[0] === sector.id;
                      return (
                        <label
                          key={sector.id}
                          className={`flex items-start gap-2.5 p-2.5 rounded-lg border transition-all cursor-pointer select-none ${
                            checked
                              ? 'bg-white border-emerald-500/70 shadow-2xs ring-1 ring-emerald-500/20'
                              : 'bg-white/60 border-slate-200 hover:border-emerald-300 opacity-75 hover:opacity-100'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleToggleUserSector(sector.id)}
                            className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: sector.color || '#6D28D9' }}
                              />
                              <span className="text-xs font-semibold text-slate-900 truncate">
                                {sector.name}
                              </span>
                              {isPrimary && (
                                <span className="ml-auto text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 shrink-0">
                                  Inicial
                                </span>
                              )}
                            </div>
                            <p className="text-[10px] text-slate-500 mt-0.5 leading-snug line-clamp-1">
                              {sector.description || sector.hours}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Menu Permissions Section (Only editable by Admin / Master) */}
              {isAdminOrMaster && (
              <div className="pt-3 border-t border-slate-200/80 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <label className="block text-xs font-bold text-slate-900">
                      Permissões de acesso aos menus (Checkboxes)
                    </label>
                    <p className="text-[11px] text-slate-500">
                      Marque as opções que estarão liberadas e visíveis no menu lateral deste usuário:
                    </p>
                  </div>
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-md bg-purple-50 text-[#6D28D9] border border-purple-200 self-start sm:self-auto tabular-nums">
                    {uAllowedSections.length} de {assignableMenuSections.length} liberados
                  </span>
                </div>

                {/* Presets and batch toggles */}
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-[11px] font-medium text-slate-400 mr-1">Atalhos rápidos:</span>
                  <button
                    type="button"
                    onClick={handleSelectAllSections}
                    className="px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium transition-colors"
                  >
                    Marcar todos ({assignableMenuSections.length})
                  </button>
                  <button
                    type="button"
                    onClick={handleSetPresetAtendente}
                    className="px-2.5 py-1 rounded-md border border-purple-200 bg-purple-50/70 hover:bg-purple-100 text-[#6D28D9] text-[11px] font-semibold transition-colors"
                  >
                    Padrão Atendente (7)
                  </button>
                  <button
                    type="button"
                    onClick={handleDeselectAllSections}
                    className="px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-600 hover:text-rose-700 text-[11px] font-medium transition-colors"
                  >
                    Desmarcar todos
                  </button>
                </div>

                {/* Checkbox cards with optional per-module password lock for Admin/Master */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-2 bg-slate-50/80 rounded-xl border border-slate-200/80 max-h-64 overflow-y-auto">
                  {assignableMenuSections.map((sec) => {
                    const isChecked = uAllowedSections.includes(sec.id);
                    const isLocked = uProtectedSections.includes(sec.id);
                    return (
                      <label
                        key={sec.id}
                        className={`flex items-start gap-2.5 p-2.5 rounded-lg border transition-all cursor-pointer select-none ${
                          isChecked
                            ? 'bg-white border-[#6D28D9]/50 shadow-2xs ring-1 ring-[#6D28D9]/20'
                            : 'bg-white/50 border-slate-200 hover:border-slate-300 opacity-70 hover:opacity-100'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleSection(sec.id)}
                          className="mt-0.5 rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: sec.dotColor }}
                            />
                            <span className="text-xs font-semibold text-slate-900 truncate">
                              {getMenuSectionLabel(sec.id, activeCompany.customMenuLabels)}
                            </span>
                            {canAssignProtectedSections && isChecked ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleToggleProtectedSection(sec.id);
                                }}
                                title={
                                  isLocked
                                    ? 'Exige senha ao abrir este módulo (clique para liberar direto)'
                                    : 'Clique para exigir senha ao abrir este módulo'
                                }
                                className={`ml-auto shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold border transition-colors ${
                                  isLocked
                                    ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                                    : 'bg-slate-100 text-slate-500 border-slate-200 hover:bg-purple-50 hover:text-[#6D28D9] hover:border-purple-200'
                                }`}
                              >
                                <Lock className="w-2.5 h-2.5" />
                                {isLocked ? 'Com senha' : 'Livre'}
                              </button>
                            ) : (
                              <span className="text-[9px] uppercase font-bold tracking-wider px-1.5 py-0.2 rounded bg-slate-100 text-slate-500 ml-auto shrink-0">
                                {sec.category}
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-slate-500 mt-0.5 leading-snug line-clamp-1">
                            {sec.description}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>

                {/* Multi-company linking (Exclusive to LAEMA primary workspace) */}
                {isLaemaCompany && (
                  <div className="pt-3 border-t border-slate-200/80 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                      <div className="flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-[#6D28D9] shrink-0" />
                        <div>
                          <label className="block text-xs font-bold text-slate-900">
                            Vinculação a outras empresas (mediante senha)
                          </label>
                          <p className="text-[11px] text-slate-500">
                            Disponível apenas na empresa LAEMA para perfis <strong>Administrativo</strong> e <strong>Master</strong>. Ao trocar de empresa, o sistema exige confirmação de senha.
                          </p>
                        </div>
                      </div>
                      {canAssignCompanyLinks && (
                        <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-purple-50 text-[#6D28D9] border border-purple-200 self-start sm:self-auto shrink-0">
                          {uLinkedCompanyIds.length} vinculada{uLinkedCompanyIds.length === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>

                    {!canAssignCompanyLinks ? (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-600 flex items-center gap-2">
                        <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>
                          Altere a hierarquia para <strong>Administrativo</strong> ou <strong>Master</strong> para vincular este usuário a outras empresas ou proteger menus com senha.
                        </span>
                      </div>
                    ) : linkableCompanies.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-3 py-2.5 text-[11px] text-slate-500">
                        Nenhuma outra empresa ativa disponível para vinculação no momento.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-2 bg-purple-50/40 rounded-xl border border-purple-200/60 max-h-40 overflow-y-auto">
                        {linkableCompanies.map((comp) => {
                          const checked = uLinkedCompanyIds.includes(comp.id);
                          return (
                            <label
                              key={comp.id}
                              className={`flex items-center gap-2.5 p-2.5 rounded-lg border transition-all cursor-pointer select-none ${
                                checked
                                  ? 'bg-white border-[#6D28D9]/60 shadow-2xs ring-1 ring-[#6D28D9]/20'
                                  : 'bg-white/70 border-slate-200 hover:border-purple-300'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggleLinkedCompany(comp.id)}
                                className="rounded border-slate-300 text-[#6D28D9] focus:ring-[#6D28D9]"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-semibold text-slate-900 truncate">
                                  {comp.name}
                                </div>
                                <div className="text-[10px] text-slate-500 truncate">
                                  {comp.cnpj ||
                                    saasSegments.find((s) => s.id === comp.niche)?.label ||
                                    comp.niche ||
                                    'Empresa SaaS'}
                                </div>
                              </div>
                              <Lock
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  checked ? 'text-[#6D28D9]' : 'text-slate-300'
                                }`}
                              />
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
              )}

              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <span className="text-[11px] text-slate-500">
                  {uRole === 'master'
                    ? 'Perfil Master configurado'
                    : uRole === 'administrativo'
                    ? 'Perfil Administrativo configurado'
                    : 'Perfil Atendente normal configurado'}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setUserModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-medium shadow-xs"
                  >
                    {editingUserId ? 'Salvar alterações' : 'Adicionar usuário'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-[12px] border border-slate-200 shadow-xl w-full max-w-sm overflow-hidden p-6 space-y-4">
            <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div className="text-center space-y-1">
              <h3 className="font-display font-bold text-base text-slate-900">
                Confirmar exclusão
              </h3>
              <p className="text-xs text-slate-500">
                Tem certeza que deseja excluir{' '}
                <span className="font-semibold text-slate-800">
                  "{deleteTarget.name}"
                </span>
                ? Esta ação não pode ser desfeita.
              </p>
            </div>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="flex-1 px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="flex-1 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium"
              >
                Sim, excluir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirmação para mudar de usuário ou apagar conversa manualmente no Chat Interno */}
      {(pendingSwitchRecipientId || confirmClearCurrentOnly) && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden p-6 space-y-4">
            <div
              className={`w-12 h-12 rounded-full flex items-center justify-center mx-auto ${
                confirmClearCurrentOnly
                  ? 'bg-amber-50 text-amber-600'
                  : 'bg-purple-50 text-[#6D28D9]'
              }`}
            >
              {confirmClearCurrentOnly ? (
                <AlertTriangle className="w-6 h-6" />
              ) : (
                <MessageSquare className="w-6 h-6" />
              )}
            </div>
            <div className="text-center space-y-1.5">
              <h3 className="font-display font-bold text-base text-slate-900">
                {confirmClearCurrentOnly
                  ? 'Apagar conversa atual?'
                  : 'Mudar de usuário no Chat Interno?'}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {confirmClearCurrentOnly ? (
                  <>
                    Tem certeza que deseja apagar toda a conversa atual com{' '}
                    <span className="font-semibold text-slate-900">
                      {getRecipientDisplayName(internalRecipientId)}
                    </span>
                    ?
                  </>
                ) : (
                  <>
                    Você está conversando com{' '}
                    <span className="font-semibold text-slate-900">
                      {getRecipientDisplayName(internalRecipientId)}
                    </span>
                    . Deseja mudar para{' '}
                    <span className="font-semibold text-[#6D28D9]">
                      {getRecipientDisplayName(pendingSwitchRecipientId || 'all')}
                    </span>
                    ? O histórico desta conversa continuará salvo.
                  </>
                )}
              </p>
            </div>
            <div className="flex items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => {
                  setPendingSwitchRecipientId(null);
                  setConfirmClearCurrentOnly(false);
                }}
                className="flex-1 px-4 py-2.5 rounded-xl border border-slate-300 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmSwitchAndClear}
                className={`flex-1 px-4 py-2.5 rounded-xl text-white text-xs sm:text-sm font-semibold shadow-xs ${
                  confirmClearCurrentOnly
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-[#6D28D9] hover:bg-[#5B21B6]'
                }`}
              >
                {confirmClearCurrentOnly
                  ? 'Sim, apagar conversa'
                  : 'Sim, mudar de usuário'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

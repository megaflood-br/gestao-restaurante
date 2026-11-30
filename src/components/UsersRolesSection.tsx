'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
} from 'lucide-react';
import { authFetch } from '@/lib/auth-client';
import {
  ALL_DELIVERY_MODULES,
  getDefaultRolePermissionsMap,
  MODULE_GROUPS_FOR_PERMISSIONS,
  MODULE_LABELS,
  ROLE_DEFINITIONS,
  SYSTEM_ROLES,
  suggestSystemRoleFromEmployeeRole,
} from '@/lib/rbac';
import { formatDateTimeBR } from '@/lib/formatters';
import type {
  AuthUserPublic,
  RolePermissionPolicy,
  RolePermissionsMap,
  SystemRole,
} from '@/types/auth';
import type { DeliveryModuleId, Employee } from '@/types/delivery';

interface UsersRolesSectionProps {
  currentUser: AuthUserPublic;
  employees: Employee[];
}

export function UsersRolesSection({
  currentUser,
  employees,
}: UsersRolesSectionProps) {
  const [users, setUsers] = useState<AuthUserPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Create form
  const [selectedEmployeeId, setSelectedEmployeeId] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<SystemRole>('cozinheira');
  const [password, setPassword] = useState('');
  const [creating, setCreating] = useState(false);

  // Row states
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [roleFilter, setRoleFilter] = useState<'todos' | SystemRole>('todos');

  // Dynamic role permissions configurator
  const [rolePermissions, setRolePermissions] = useState<RolePermissionsMap>(
    () => getDefaultRolePermissionsMap(),
  );
  const [selectedConfigRole, setSelectedConfigRole] =
    useState<SystemRole>('gerente');
  const [draftPolicy, setDraftPolicy] = useState<RolePermissionPolicy>(() => ({
    ...getDefaultRolePermissionsMap().gerente,
    allowedModules: [...getDefaultRolePermissionsMap().gerente.allowedModules],
  }));
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [policyFeedback, setPolicyFeedback] = useState<{
    type: 'ok' | 'error';
    message: string;
  } | null>(null);

  const selectedConfigRoleRef = useRef<SystemRole>(selectedConfigRole);
  selectedConfigRoleRef.current = selectedConfigRole;

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [usersRes, rolesRes] = await Promise.all([
        authFetch('/api/auth/users'),
        authFetch('/api/auth/roles'),
      ]);
      const usersData = (await usersRes.json()) as {
        ok?: boolean;
        users?: AuthUserPublic[];
        error?: string;
      };
      if (!usersRes.ok || !usersData.ok) {
        setError(usersData.error || 'Não foi possível carregar os usuários.');
      } else {
        setUsers(Array.isArray(usersData.users) ? usersData.users : []);
      }

      if (rolesRes.ok) {
        const rolesData = (await rolesRes.json()) as {
          ok?: boolean;
          rolePermissions?: RolePermissionsMap;
        };
        if (rolesData.ok && rolesData.rolePermissions) {
          setRolePermissions(rolesData.rolePermissions);
          const currentRolePolicy =
            rolesData.rolePermissions[selectedConfigRoleRef.current];
          if (currentRolePolicy) {
            setDraftPolicy({
              ...currentRolePolicy,
              allowedModules: [...currentRolePolicy.allowedModules],
            });
          }
        }
      }
    } catch {
      setError('Erro de conexão ao consultar usuários e permissões.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSelectConfigRole = (nextRole: SystemRole) => {
    setSelectedConfigRole(nextRole);
    setPolicyFeedback(null);
    const saved = rolePermissions[nextRole];
    setDraftPolicy({
      ...saved,
      allowedModules: [...saved.allowedModules],
    });
  };

  const handleToggleModuleInDraft = (moduleId: DeliveryModuleId) => {
    if (selectedConfigRole === 'admin' || moduleId === 'usuarios') return;
    setPolicyFeedback(null);
    setDraftPolicy((prev) => {
      const exists = prev.allowedModules.includes(moduleId);
      const nextList = exists
        ? prev.allowedModules.filter((m) => m !== moduleId)
        : ALL_DELIVERY_MODULES.filter(
            (m) => m === moduleId || prev.allowedModules.includes(m),
          );
      return { ...prev, allowedModules: nextList };
    });
  };

  const handleSelectAllModulesForRole = () => {
    if (selectedConfigRole === 'admin') return;
    setPolicyFeedback(null);
    setDraftPolicy((prev) => ({
      ...prev,
      allowedModules: ALL_DELIVERY_MODULES.filter((m) => m !== 'usuarios'),
    }));
  };

  const isDraftDirty = useMemo(() => {
    if (selectedConfigRole === 'admin') return false;
    const saved = rolePermissions[selectedConfigRole];
    if (!saved) return false;
    if (
      saved.canToggleStoreOpen !== draftPolicy.canToggleStoreOpen ||
      saved.canAccessKitchenPortal !== draftPolicy.canAccessKitchenPortal
    ) {
      return true;
    }
    if (saved.allowedModules.length !== draftPolicy.allowedModules.length) {
      return true;
    }
    return saved.allowedModules.some(
      (mod, index) => draftPolicy.allowedModules[index] !== mod,
    );
  }, [selectedConfigRole, rolePermissions, draftPolicy]);

  const handleSaveRolePolicy = async () => {
    if (selectedConfigRole === 'admin') return;
    if (draftPolicy.allowedModules.length === 0) {
      setPolicyFeedback({
        type: 'error',
        message: 'Selecione pelo menos 1 módulo para este cargo.',
      });
      return;
    }
    setSavingPolicy(true);
    setPolicyFeedback(null);
    try {
      const res = await authFetch('/api/auth/roles', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_role',
          role: selectedConfigRole,
          policy: draftPolicy,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        rolePermissions?: RolePermissionsMap;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.rolePermissions) {
        setPolicyFeedback({
          type: 'error',
          message:
            data.error || 'Não foi possível salvar as permissões deste cargo.',
        });
        return;
      }
      setRolePermissions(data.rolePermissions);
      const updated = data.rolePermissions[selectedConfigRole];
      setDraftPolicy({
        ...updated,
        allowedModules: [...updated.allowedModules],
      });
      setPolicyFeedback({
        type: 'ok',
        message: `Permissões de ${ROLE_DEFINITIONS[selectedConfigRole].label} atualizadas. As novas telas já valem no próximo acesso ou atualização.`,
      });
    } catch {
      setPolicyFeedback({
        type: 'error',
        message: 'Falha de conexão ao salvar permissões do cargo.',
      });
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleResetRolePolicy = async () => {
    if (selectedConfigRole === 'admin') return;
    setSavingPolicy(true);
    setPolicyFeedback(null);
    try {
      const res = await authFetch('/api/auth/roles', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reset_role',
          role: selectedConfigRole,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        rolePermissions?: RolePermissionsMap;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.rolePermissions) {
        setPolicyFeedback({
          type: 'error',
          message:
            data.error || 'Não foi possível restaurar o padrão deste cargo.',
        });
        return;
      }
      setRolePermissions(data.rolePermissions);
      const restored = data.rolePermissions[selectedConfigRole];
      setDraftPolicy({
        ...restored,
        allowedModules: [...restored.allowedModules],
      });
      setPolicyFeedback({
        type: 'ok',
        message: `Permissões padrão de ${ROLE_DEFINITIONS[selectedConfigRole].label} restauradas.`,
      });
    } catch {
      setPolicyFeedback({
        type: 'error',
        message: 'Falha de conexão ao restaurar permissões do cargo.',
      });
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleSelectEmployee = (employeeId: string) => {
    setSelectedEmployeeId(employeeId);
    if (!employeeId) return;
    const emp = employees.find((item) => item.id === employeeId);
    if (!emp) return;
    setName(emp.name);
    setPhone(emp.phone);
    const slug = emp.name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '.')
      .replace(/^\.+|\.+$/g, '');
    setEmail(`${slug || 'equipe'}@bellabistro.com.br`);
    setRole(suggestSystemRoleFromEmployeeRole(emp.role));
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);

    if (name.trim().length < 2 || email.trim().length < 3 || password.length < 6) {
      setError('Preencha nome, e-mail/login e senha com pelo menos 6 caracteres.');
      return;
    }

    setCreating(true);
    try {
      const res = await authFetch('/api/auth/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          phone: phone.trim() || undefined,
          role,
          password,
          linkedEmployeeId: selectedEmployeeId || undefined,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        users?: AuthUserPublic[];
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setError(data.error || 'Não foi possível criar o acesso.');
        return;
      }
      if (Array.isArray(data.users)) {
        setUsers(data.users);
      } else {
        await loadData();
      }
      setSelectedEmployeeId('');
      setName('');
      setEmail('');
      setPhone('');
      setPassword('');
      setFeedback(
        `Acesso criado com perfil ${ROLE_DEFINITIONS[role].label}. O colaborador já pode entrar no painel.`,
      );
    } catch {
      setError('Falha ao enviar cadastro de usuário.');
    } finally {
      setCreating(false);
    }
  };

  const handleUpdateUser = async (
    userId: string,
    updates: { role?: SystemRole; active?: boolean; newPassword?: string },
    successMsg: string,
  ) => {
    setBusyId(userId);
    setError(null);
    setFeedback(null);
    try {
      const res = await authFetch('/api/auth/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: userId, ...updates }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        users?: AuthUserPublic[];
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setError(data.error || 'Erro ao atualizar acesso.');
        return;
      }
      if (Array.isArray(data.users)) {
        setUsers(data.users);
      }
      setResetUserId(null);
      setResetPasswordValue('');
      setFeedback(successMsg);
    } catch {
      setError('Falha de conexão ao atualizar usuário.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteUser = async (userId: string) => {
    setBusyId(userId);
    setError(null);
    setFeedback(null);
    try {
      const res = await authFetch('/api/auth/users', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: userId }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        users?: AuthUserPublic[];
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setError(data.error || 'Não foi possível excluir este usuário.');
        return;
      }
      if (Array.isArray(data.users)) {
        setUsers(data.users);
      }
      setConfirmDeleteId(null);
      setFeedback('Acesso removido permanentemente.');
    } catch {
      setError('Falha de conexão ao excluir usuário.');
    } finally {
      setBusyId(null);
    }
  };

  const filteredUsers = useMemo(() => {
    if (roleFilter === 'todos') return users;
    return users.filter((u) => u.role === roleFilter);
  }, [users, roleFilter]);

  const kpis = useMemo(() => {
    const total = users.length;
    const active = users.filter((u) => u.active).length;
    const leadership = users.filter(
      (u) => u.role === 'admin' || u.role === 'gerente',
    ).length;
    const operation = total - leadership;
    return { total, active, leadership, operation };
  }, [users]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
            Acessos e Cargos do Painel
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Cadastre logins individuais para cada membro da equipe com permissões restritas ao respectivo cargo.
          </p>
        </div>

        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Atualizar Lista</span>
        </button>
      </div>

      {feedback && (
        <div className="px-4 py-3 rounded-xl border bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-3">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="font-semibold hover:underline whitespace-nowrap"
          >
            Fechar
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="px-4 py-3 rounded-xl border bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-xs font-medium text-red-900 dark:text-red-200 flex items-center justify-between gap-3"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="font-semibold hover:underline whitespace-nowrap"
          >
            Fechar
          </button>
        </div>
      )}

      {/* 4-KPI Summary Strip */}
      <section
        aria-label="Resumo de acessos"
        className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800"
      >
        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Total de Acessos
          </p>
          <p className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
            {kpis.total}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Contas registradas no painel
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Usuários Ativos
          </p>
          <p className="mt-1 text-2xl font-bold font-mono-tabular text-emerald-700 dark:text-emerald-400">
            {kpis.active}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Liberados para fazer login
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Administração e Gerência
          </p>
          <p className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
            {kpis.leadership}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Admin Total e Gerentes
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Equipe Operacional
          </p>
          <p className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
            {kpis.operation}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Cozinha, ajudantes, balcão e entregas
          </p>
        </div>
      </section>

      {/* Formulário: Novo Usuário */}
      <section className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Cadastrar novo acesso por cargo
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Preencha manualmente ou selecione um funcionário já cadastrado para importar os dados.
            </p>
          </div>
          {employees.length > 0 && (
            <div className="w-full sm:w-72">
              <label
                htmlFor="pick-employee-preset"
                className="sr-only"
              >
                Puxar funcionário cadastrado
              </label>
              <select
                id="pick-employee-preset"
                value={selectedEmployeeId}
                onChange={(e) => handleSelectEmployee(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200"
              >
                <option value="">Puxar de Funcionários cadastrados...</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} ({emp.role})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <form onSubmit={handleCreateUser} className="mt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-4">
          <div className="lg:col-span-2">
            <label
              htmlFor="new-user-name"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
            >
              Nome Completo
            </label>
            <input
              id="new-user-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Dona Maria Silva"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
            />
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="new-user-email"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
            >
              E-mail ou Usuário de Login
            </label>
            <input
              id="new-user-email"
              type="text"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="cozinha@bellabistro.com.br"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
            />
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="new-user-role"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
            >
              Cargo (Role)
            </label>
            <select
              id="new-user-role"
              value={role}
              onChange={(e) => setRole(e.target.value as SystemRole)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
            >
              {SYSTEM_ROLES.map((roleId) => (
                <option key={roleId} value={roleId}>
                  {ROLE_DEFINITIONS[roleId].label}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="new-user-phone"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
            >
              Celular / WhatsApp (opcional)
            </label>
            <input
              id="new-user-phone"
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="(11) 99999-9999"
              className="w-full px-3 py-2 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
            />
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="new-user-password"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
            >
              Senha Inicial (mín. 6 caracteres)
            </label>
            <input
              id="new-user-password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Defina a senha de acesso"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
            />
          </div>

          <div className="lg:col-span-2 flex items-end">
            <button
              type="submit"
              disabled={creating}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>{creating ? 'Salvando...' : 'Criar Acesso'}</span>
            </button>
          </div>
        </form>

        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          Permissões ativas do cargo selecionado ({ROLE_DEFINITIONS[role].label}):{' '}
          <span className="text-slate-700 dark:text-slate-300 font-medium">
            {rolePermissions[role].allowedModules
              .map((m) => MODULE_LABELS[m])
              .join(' · ')}
          </span>
        </p>
      </section>

      {/* Tabela de Usuários */}
      <section className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Usuários com acesso ao painel
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Alterar cargo, senha ou desativar um usuário revoga imediatamente sessões antigas.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto max-w-full">
            <button
              type="button"
              onClick={() => setRoleFilter('todos')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                roleFilter === 'todos'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Todos
            </button>
            {SYSTEM_ROLES.map((roleId) => (
              <button
                key={roleId}
                type="button"
                onClick={() => setRoleFilter(roleId)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                  roleFilter === roleId
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {ROLE_DEFINITIONS[roleId].shortLabel}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                <th className="py-3 px-5">Colaborador</th>
                <th className="py-3 px-4">Cargo (Role)</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Último Acesso</th>
                <th className="py-3 px-5 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
              {loading ? (
                <tr>
                  <td
                    colSpan={5}
                    className="py-8 px-5 text-center text-xs text-slate-500 dark:text-slate-400"
                  >
                    Carregando lista de acessos...
                  </td>
                </tr>
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="py-8 px-5 text-center text-xs text-slate-500 dark:text-slate-400"
                  >
                    Nenhum usuário encontrado para o filtro selecionado.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((user) => {
                  const isSelf = user.id === currentUser.id;
                  const isLockedEnv = Boolean(user.isEnvAdmin);
                  const isBusy = busyId === user.id;

                  return (
                    <tr
                      key={user.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="py-3.5 px-5">
                        <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                          <span>{user.name}</span>
                          {isSelf && (
                            <span className="text-[11px] font-medium text-brand-700 dark:text-brand-400">
                              · Você
                            </span>
                          )}
                          {isLockedEnv && (
                            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              · Via .env
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular mt-0.5">
                          {user.email}
                          {user.phone ? ` · ${user.phone}` : ''}
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        {isLockedEnv || isSelf ? (
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            {ROLE_DEFINITIONS[user.role].label}
                          </span>
                        ) : (
                          <select
                            aria-label={`Cargo de ${user.name}`}
                            disabled={isBusy}
                            value={user.role}
                            onChange={(e) =>
                              handleUpdateUser(
                                user.id,
                                { role: e.target.value as SystemRole },
                                `Cargo de ${user.name} atualizado para ${ROLE_DEFINITIONS[e.target.value as SystemRole].label}.`,
                              )
                            }
                            className="px-2.5 py-1.5 text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200"
                          >
                            {SYSTEM_ROLES.map((roleId) => (
                              <option key={roleId} value={roleId}>
                                {ROLE_DEFINITIONS[roleId].label}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        <span
                          className={`text-xs font-semibold ${
                            user.active
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {user.active ? 'Ativo' : 'Bloqueado'}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                        {user.lastLoginAt
                          ? formatDateTimeBR(user.lastLoginAt)
                          : 'Nunca acessou'}
                      </td>

                      <td className="py-3.5 px-5 text-right">
                        {isLockedEnv ? (
                          <span className="text-xs text-slate-400 dark:text-slate-500">
                            Gerenciado no servidor
                          </span>
                        ) : (
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {resetUserId === user.id ? (
                              <div className="inline-flex items-center gap-1.5">
                                <input
                                  type="password"
                                  value={resetPasswordValue}
                                  onChange={(e) =>
                                    setResetPasswordValue(e.target.value)
                                  }
                                  placeholder="Nova senha (6+)"
                                  className="w-32 px-2 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-white"
                                />
                                <button
                                  type="button"
                                  disabled={isBusy || resetPasswordValue.length < 6}
                                  onClick={() =>
                                    handleUpdateUser(
                                      user.id,
                                      { newPassword: resetPasswordValue },
                                      `Senha de ${user.name} redefinida com sucesso.`,
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-50 rounded-md whitespace-nowrap"
                                >
                                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Salvar</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResetUserId(null);
                                    setResetPasswordValue('');
                                  }}
                                  className="px-2 py-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
                                >
                                  Cancelar
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setResetUserId(user.id);
                                  setResetPasswordValue('');
                                  setConfirmDeleteId(null);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md whitespace-nowrap"
                              >
                                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Senha</span>
                              </button>
                            )}

                            {!isSelf && (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleUpdateUser(
                                      user.id,
                                      { active: !user.active },
                                      user.active
                                        ? `Acesso de ${user.name} bloqueado.`
                                        : `Acesso de ${user.name} reativado.`,
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md whitespace-nowrap"
                                >
                                  {user.active ? (
                                    <>
                                      <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>Bloquear</span>
                                    </>
                                  ) : (
                                    <>
                                      <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>Ativar</span>
                                    </>
                                  )}
                                </button>

                                {confirmDeleteId === user.id ? (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleDeleteUser(user.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md whitespace-nowrap"
                                  >
                                    <span>Confirmar</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => setConfirmDeleteId(user.id)}
                                    aria-label={`Excluir ${user.name}`}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-950/70 rounded-md whitespace-nowrap"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>Excluir</span>
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Configurador de Módulos e Permissões por Cargo */}
      <section className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-start gap-2.5">
            <ShieldCheck
              className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Configurar módulos por cargo
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Escolha exatamente quais telas e permissões operacionais cada cargo pode acessar no painel e no Portal da Cozinha.
              </p>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Selecionar cargo para configurar permissões"
            className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto max-w-full"
          >
            {SYSTEM_ROLES.map((roleId) => {
              const active = selectedConfigRole === roleId;
              const count = rolePermissions[roleId].allowedModules.length;
              return (
                <button
                  key={roleId}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSelectConfigRole(roleId)}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 transition-colors inline-flex items-center gap-1.5 ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>{ROLE_DEFINITIONS[roleId].shortLabel}</span>
                  <span className="font-mono-tabular text-[11px] text-slate-400 dark:text-slate-500">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {policyFeedback && (
          <div
            role={policyFeedback.type === 'error' ? 'alert' : 'status'}
            className={`px-4 py-3 rounded-lg border text-xs font-medium flex items-center justify-between gap-3 ${
              policyFeedback.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-900 dark:text-red-200'
            }`}
          >
            <span>{policyFeedback.message}</span>
            <button
              type="button"
              onClick={() => setPolicyFeedback(null)}
              className="font-semibold hover:underline whitespace-nowrap"
            >
              Fechar
            </button>
          </div>
        )}

        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <span>{ROLE_DEFINITIONS[selectedConfigRole].label}</span>
                <span className="text-xs font-mono-tabular font-semibold text-brand-700 dark:text-brand-400">
                  {draftPolicy.allowedModules.length} de{' '}
                  {selectedConfigRole === 'admin'
                    ? ALL_DELIVERY_MODULES.length
                    : ALL_DELIVERY_MODULES.length - 1}{' '}
                  módulos
                </span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {ROLE_DEFINITIONS[selectedConfigRole].description}
              </p>
            </div>

            {selectedConfigRole !== 'admin' && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleSelectAllModulesForRole}
                  disabled={savingPolicy}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
                >
                  Marcar todos
                </button>
                <button
                  type="button"
                  onClick={handleResetRolePolicy}
                  disabled={savingPolicy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Restaurar padrão</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveRolePolicy}
                  disabled={
                    savingPolicy ||
                    !isDraftDirty ||
                    draftPolicy.allowedModules.length === 0
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-50 rounded-lg whitespace-nowrap transition-colors"
                >
                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {savingPolicy ? 'Salvando...' : 'Salvar Permissões'}
                  </span>
                </button>
              </div>
            )}
          </div>

          {selectedConfigRole === 'admin' ? (
            <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 flex items-start gap-3">
              <Lock
                className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                O perfil <strong>Administrador Total</strong> mantém acesso permanente a todos os {ALL_DELIVERY_MODULES.length} módulos, abertura da loja, Portal da Cozinha e gestão de acessos, garantindo que o painel nunca fique sem administrador. Selecione outro cargo nas abas acima para personalizar os módulos liberados.
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {MODULE_GROUPS_FOR_PERMISSIONS.map((group) => (
                  <div
                    key={group.groupLabel}
                    className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 space-y-2.5"
                  >
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-200 pb-2 border-b border-slate-200/80 dark:border-slate-800">
                      {group.groupLabel}
                    </p>
                    <div className="space-y-1.5">
                      {group.modules.map((moduleId) => {
                        const isAdminOnly = moduleId === 'usuarios';
                        const checked =
                          !isAdminOnly &&
                          draftPolicy.allowedModules.includes(moduleId);

                        return (
                          <label
                            key={moduleId}
                            className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-md border text-xs transition-colors ${
                              isAdminOnly
                                ? 'border-slate-200/70 dark:border-slate-800/70 bg-slate-100/60 dark:bg-slate-900/60 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                                : checked
                                  ? 'border-brand-200 dark:border-brand-900 bg-white dark:bg-slate-900 text-slate-900 dark:text-white cursor-pointer'
                                  : 'border-transparent hover:bg-white dark:hover:bg-slate-900/60 text-slate-600 dark:text-slate-400 cursor-pointer'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={isAdminOnly || savingPolicy}
                                onChange={() =>
                                  handleToggleModuleInDraft(moduleId)
                                }
                                className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-brand-600 focus:ring-brand-500 shrink-0"
                              />
                              <span className="font-medium truncate">
                                {MODULE_LABELS[moduleId]}
                              </span>
                            </span>
                            {isAdminOnly && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400 dark:text-slate-500 shrink-0">
                                <Lock className="w-3 h-3" aria-hidden="true" />
                                <span>Só Admin</span>
                              </span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {/* Extra operational capabilities */}
              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="flex items-start gap-3 p-2.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftPolicy.canToggleStoreOpen}
                    disabled={savingPolicy}
                    onChange={(e) => {
                      setPolicyFeedback(null);
                      setDraftPolicy((prev) => ({
                        ...prev,
                        canToggleStoreOpen: e.target.checked,
                      }));
                    }}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-brand-600 focus:ring-brand-500 shrink-0"
                  />
                  <span className="text-xs">
                    <strong className="block font-semibold text-slate-900 dark:text-white">
                      Permitir abrir e fechar a loja manualmente
                    </strong>
                    <span className="text-slate-500 dark:text-slate-400">
                      Libera o botão de status da loja no cabeçalho para pausar ou retomar pedidos.
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-3 p-2.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftPolicy.canAccessKitchenPortal}
                    disabled={savingPolicy}
                    onChange={(e) => {
                      setPolicyFeedback(null);
                      setDraftPolicy((prev) => ({
                        ...prev,
                        canAccessKitchenPortal: e.target.checked,
                      }));
                    }}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-brand-600 focus:ring-brand-500 shrink-0"
                  />
                  <span className="text-xs">
                    <strong className="block font-semibold text-slate-900 dark:text-white">
                      Permitir acesso ao Portal da Cozinha (/cozinha)
                    </strong>
                    <span className="text-slate-500 dark:text-slate-400">
                      Autoriza o cargo a acessar a tela dedicada de desperdícios e checklists da cozinha.
                    </span>
                  </span>
                </label>
              </div>
            </>
          )}
        </div>

        {/* Resumo compacto de todos os cargos */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-3">
            Resumo ativo de todos os cargos
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {SYSTEM_ROLES.map((roleId) => {
              const def = ROLE_DEFINITIONS[roleId];
              const policy = rolePermissions[roleId];
              const isSelected = selectedConfigRole === roleId;
              return (
                <div
                  key={def.id}
                  className={`p-3.5 rounded-lg border space-y-2 transition-colors ${
                    isSelected
                      ? 'border-brand-300 dark:border-brand-800 bg-brand-50/30 dark:bg-brand-950/20'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                      {def.label}
                    </h3>
                    <span className="text-[11px] font-mono-tabular font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {policy.allowedModules.length} telas
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                    {policy.allowedModules
                      .map((m) => MODULE_LABELS[m])
                      .join(' · ')}
                  </p>
                  <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-500 dark:text-slate-400">
                      {policy.canAccessKitchenPortal
                        ? 'Cozinha: Sim'
                        : 'Cozinha: Não'}{' '}
                      ·{' '}
                      {policy.canToggleStoreOpen ? 'Abre loja' : 'Só consulta'}
                    </span>
                    {roleId !== 'admin' && (
                      <button
                        type="button"
                        onClick={() => handleSelectConfigRole(roleId)}
                        className="font-semibold text-brand-700 dark:text-brand-400 hover:underline whitespace-nowrap"
                      >
                        {isSelected ? 'Editando' : 'Editar'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}

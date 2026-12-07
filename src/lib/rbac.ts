import type {
  RoleDefinition,
  RoleHomeRoute,
  RolePermissionPolicy,
  RolePermissionsMap,
  SystemRole,
} from '@/types/auth';
import type { ChecklistRole, DeliveryModuleId } from '@/types/delivery';

export const SYSTEM_ROLES: SystemRole[] = [
  'admin',
  'gerente',
  'cozinheira',
  'ajudante',
  'atendente',
  'motoboy',
];

export const ALL_DELIVERY_MODULES: DeliveryModuleId[] = [
  'pedidos',
  'comandas',
  'atendimento',
  'clientes',
  'entregadores',
  'funcionarios',
  'checklists',
  'desperdicios',
  'cardapio',
  'promocoes',
  'estoque',
  'vitrine',
  'desempenho',
  'relatorios_financeiros',
  'custos',
  'usuarios',
  'configuracoes',
];

export const MODULE_GROUPS_FOR_PERMISSIONS: Array<{
  groupLabel: string;
  modules: DeliveryModuleId[];
}> = [
  {
    groupLabel: 'Operação',
    modules: [
      'pedidos',
      'comandas',
      'atendimento',
      'clientes',
      'entregadores',
      'funcionarios',
      'checklists',
      'desperdicios',
    ],
  },
  {
    groupLabel: 'Cardápio e Loja',
    modules: ['cardapio', 'promocoes', 'estoque', 'vitrine'],
  },
  {
    groupLabel: 'Análise e Ajustes',
    modules: [
      'desempenho',
      'relatorios_financeiros',
      'custos',
      'usuarios',
      'configuracoes',
    ],
  },
];

export const MODULE_LABELS: Record<DeliveryModuleId, string> = {
  pedidos: 'Pedidos',
  comandas: 'Comandas & Histórico',
  atendimento: 'Atendimento IA',
  clientes: 'CRM & Fidelidade',
  entregadores: 'Entregadores',
  funcionarios: 'Funcionários',
  checklists: 'Checklists Equipe',
  desperdicios: 'Desperdícios',
  cardapio: 'Cardápio',
  promocoes: 'Promoções e Cupons',
  estoque: 'Estoque e Fichas',
  vitrine: 'Cardápio Online',
  desempenho: 'Desempenho',
  relatorios_financeiros: 'Relatórios Financeiros',
  custos: 'Custos e Fluxo',
  usuarios: 'Acessos e Cargos',
  configuracoes: 'Configurações',
};

export const ROLE_DEFINITIONS: Record<SystemRole, RoleDefinition> = {
  admin: {
    id: 'admin',
    label: 'Administrador Total',
    shortLabel: 'Admin Total',
    description:
      'Painel administrativo completo: pedidos, cadastros, financeiro, estoque, equipe, configurações e acessos.',
    homeRoute: '/',
    defaultModule: 'pedidos',
    allowedModules: ALL_DELIVERY_MODULES,
    canToggleStoreOpen: true,
    canAccessKitchenPortal: true,
    canManageUsers: true,
    canEditSettings: true,
    canManageFinance: true,
  },
  gerente: {
    id: 'gerente',
    label: 'Gerente de Operação',
    shortLabel: 'Gerente',
    description:
      'Painel administrativo operacional: gerencia pedidos, equipe, cardápio, estoque, desperdícios e entregadores.',
    homeRoute: '/',
    defaultModule: 'pedidos',
    allowedModules: [
      'pedidos',
      'comandas',
      'atendimento',
      'clientes',
      'entregadores',
      'funcionarios',
      'checklists',
      'desperdicios',
      'cardapio',
      'promocoes',
      'estoque',
      'vitrine',
      'desempenho',
      'relatorios_financeiros',
    ],
    canToggleStoreOpen: true,
    canAccessKitchenPortal: true,
    canManageUsers: false,
    canEditSettings: false,
    canManageFinance: false,
  },
  cozinheira: {
    id: 'cozinheira',
    label: 'Cozinheira',
    shortLabel: 'Cozinheira',
    description:
      'Painel exclusivo da cozinha: pedidos (sem valores) com botão finalizar para motoboy, checklists, descarte, conferência de estoque/compras e salário/vales.',
    homeRoute: '/cozinha',
    defaultModule: 'pedidos',
    allowedModules: [
      'pedidos',
      'estoque',
      'desperdicios',
      'checklists',
    ],
    canToggleStoreOpen: false,
    canAccessKitchenPortal: true,
    canManageUsers: false,
    canEditSettings: false,
    canManageFinance: false,
  },
  ajudante: {
    id: 'ajudante',
    label: 'Ajudante de Cozinha',
    shortLabel: 'Ajudante',
    description:
      'Portal da equipe: executa checklists de abertura, mise en place e fechamento, acompanha tarefas, lança descartes e consulta salário/vales.',
    homeRoute: '/equipe',
    defaultModule: 'checklists',
    allowedModules: ['checklists', 'desperdicios'],
    canToggleStoreOpen: false,
    canAccessKitchenPortal: false,
    canManageUsers: false,
    canEditSettings: false,
    canManageFinance: false,
  },
  atendente: {
    id: 'atendente',
    label: 'Garçom / Atendimento',
    shortLabel: 'Garçom / Atend.',
    description:
      'Portal da equipe: acompanha checklists de abertura e salão/balcão, tarefas do turno e vales/pagamentos.',
    homeRoute: '/equipe',
    defaultModule: 'checklists',
    allowedModules: ['checklists'],
    canToggleStoreOpen: false,
    canAccessKitchenPortal: false,
    canManageUsers: false,
    canEditSettings: false,
    canManageFinance: false,
  },
  motoboy: {
    id: 'motoboy',
    label: 'Entregador / Motoboy',
    shortLabel: 'Motoboy',
    description:
      'Painel exclusivo do motoboy: recebe pedidos prontos da cozinha, acompanha rota/GPS, conclui entregas e consulta ganhos.',
    homeRoute: '/motoboy',
    defaultModule: 'entregadores',
    allowedModules: ['entregadores'],
    canToggleStoreOpen: false,
    canAccessKitchenPortal: false,
    canManageUsers: false,
    canEditSettings: false,
    canManageFinance: false,
  },
};

export function isValidSystemRole(value: unknown): value is SystemRole {
  return (
    typeof value === 'string' &&
    (SYSTEM_ROLES as readonly string[]).includes(value)
  );
}

export function isValidDeliveryModuleId(
  value: unknown,
): value is DeliveryModuleId {
  return (
    typeof value === 'string' &&
    (ALL_DELIVERY_MODULES as readonly string[]).includes(value)
  );
}

export function getRoleDefinition(role: SystemRole): RoleDefinition {
  return ROLE_DEFINITIONS[role] ?? ROLE_DEFINITIONS.ajudante;
}

export function getDefaultRolePermissionsMap(): RolePermissionsMap {
  return {
    admin: {
      allowedModules: [...ALL_DELIVERY_MODULES],
      canToggleStoreOpen: true,
      canAccessKitchenPortal: true,
    },
    gerente: {
      allowedModules: [...ROLE_DEFINITIONS.gerente.allowedModules],
      canToggleStoreOpen: ROLE_DEFINITIONS.gerente.canToggleStoreOpen,
      canAccessKitchenPortal: ROLE_DEFINITIONS.gerente.canAccessKitchenPortal,
    },
    cozinheira: {
      allowedModules: [...ROLE_DEFINITIONS.cozinheira.allowedModules],
      canToggleStoreOpen: ROLE_DEFINITIONS.cozinheira.canToggleStoreOpen,
      canAccessKitchenPortal: ROLE_DEFINITIONS.cozinheira.canAccessKitchenPortal,
    },
    ajudante: {
      allowedModules: [...ROLE_DEFINITIONS.ajudante.allowedModules],
      canToggleStoreOpen: ROLE_DEFINITIONS.ajudante.canToggleStoreOpen,
      canAccessKitchenPortal: ROLE_DEFINITIONS.ajudante.canAccessKitchenPortal,
    },
    atendente: {
      allowedModules: [...ROLE_DEFINITIONS.atendente.allowedModules],
      canToggleStoreOpen: ROLE_DEFINITIONS.atendente.canToggleStoreOpen,
      canAccessKitchenPortal: ROLE_DEFINITIONS.atendente.canAccessKitchenPortal,
    },
    motoboy: {
      allowedModules: [...ROLE_DEFINITIONS.motoboy.allowedModules],
      canToggleStoreOpen: ROLE_DEFINITIONS.motoboy.canToggleStoreOpen,
      canAccessKitchenPortal: ROLE_DEFINITIONS.motoboy.canAccessKitchenPortal,
    },
  };
}

export function sanitizeRolePolicy(
  role: SystemRole,
  input: Partial<RolePermissionPolicy>,
): RolePermissionPolicy {
  if (role === 'admin') {
    return {
      allowedModules: [...ALL_DELIVERY_MODULES],
      canToggleStoreOpen: true,
      canAccessKitchenPortal: true,
    };
  }

  const fallback = ROLE_DEFINITIONS[role];
  const rawSet = new Set<DeliveryModuleId>(
    Array.isArray(input.allowedModules)
      ? input.allowedModules.filter(isValidDeliveryModuleId)
      : fallback.allowedModules,
  );
  // Only Administrador Total can manage Acessos e Cargos
  rawSet.delete('usuarios');

  const ordered = ALL_DELIVERY_MODULES.filter((m) => rawSet.has(m));
  return {
    allowedModules: ordered,
    canToggleStoreOpen:
      typeof input.canToggleStoreOpen === 'boolean'
        ? input.canToggleStoreOpen
        : fallback.canToggleStoreOpen,
    canAccessKitchenPortal:
      typeof input.canAccessKitchenPortal === 'boolean'
        ? input.canAccessKitchenPortal
        : fallback.canAccessKitchenPortal,
  };
}

export function sanitizeCustomAllowedModules(
  role: SystemRole,
  modules: unknown,
): DeliveryModuleId[] | undefined {
  if (role === 'admin') return undefined;
  if (!Array.isArray(modules)) return undefined;
  const rawSet = new Set<DeliveryModuleId>(
    modules.filter(isValidDeliveryModuleId),
  );
  rawSet.delete('usuarios');
  const ordered = ALL_DELIVERY_MODULES.filter((m) => rawSet.has(m));
  return ordered.length > 0 ? ordered : undefined;
}

export function getAllowedModulesForRole(role: SystemRole): DeliveryModuleId[] {
  return getRoleDefinition(role).allowedModules;
}

export function canRoleAccessModule(
  role: SystemRole,
  moduleId: DeliveryModuleId,
  customAllowedModules?: DeliveryModuleId[],
): boolean {
  if (role === 'admin') return true;
  const list =
    customAllowedModules && customAllowedModules.length > 0
      ? customAllowedModules
      : getRoleDefinition(role).allowedModules;
  return list.includes(moduleId);
}

export function getDefaultModuleForRole(
  role: SystemRole,
  customAllowedModules?: DeliveryModuleId[],
): DeliveryModuleId {
  const def = getRoleDefinition(role);
  const list =
    customAllowedModules && customAllowedModules.length > 0
      ? customAllowedModules
      : def.allowedModules;
  if (list.includes(def.defaultModule)) return def.defaultModule;
  return list[0] ?? 'pedidos';
}

export function canRoleAccessKitchenPortal(role: SystemRole): boolean {
  return getRoleDefinition(role).canAccessKitchenPortal;
}

export function getHomeRouteForRole(role: SystemRole): RoleHomeRoute {
  return getRoleDefinition(role).homeRoute;
}

export function getHomeRouteLabel(route: RoleHomeRoute): string {
  switch (route) {
    case '/':
      return 'Painel Admin';
    case '/cozinha':
      return 'Painel Cozinha';
    case '/equipe':
      return 'Portal Equipe';
    case '/motoboy':
      return 'Painel Motoboy';
  }
}

export function suggestSystemRoleFromEmployeeRole(
  employeeRole: ChecklistRole,
): SystemRole {
  switch (employeeRole) {
    case 'gerencia':
      return 'gerente';
    case 'cozinha':
      return 'cozinheira';
    case 'limpeza':
      return 'ajudante';
    case 'atendimento':
      return 'atendente';
    case 'entregadores':
      return 'motoboy';
    default:
      return 'ajudante';
  }
}

import type {
  RoleDefinition,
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
      'Acesso irrestrito a todos os módulos, financeiro completo, configurações da loja e gestão de usuários e cargos.',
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
      'Gerencia pedidos, equipe, cardápio, estoque, desperdícios, entregadores e acompanha relatórios de faturamento.',
    defaultModule: 'pedidos',
    allowedModules: [
      'pedidos',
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
      'Painel simplificado da cozinha: prepara pedidos (sem valores) e envia ao motoboy em 1 clique, confere estoque p/ compras, lança descartes, executa checklists e acompanha seu salário.',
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
      'Painel simplificado da cozinha: acompanha fila de preparo (sem valores), executa checklists, confere estoque, lança descartes e consulta seu salário.',
    defaultModule: 'pedidos',
    allowedModules: ['pedidos', 'checklists', 'desperdicios', 'estoque'],
    canToggleStoreOpen: false,
    canAccessKitchenPortal: true,
    canManageUsers: false,
    canEditSettings: false,
    canManageFinance: false,
  },
  atendente: {
    id: 'atendente',
    label: 'Atendente / Balcão',
    shortLabel: 'Atendente',
    description:
      'Lança pedidos manuais, opera atendimento WhatsApp, CRM de clientes, despacho de entregadores e checklists de balcão.',
    defaultModule: 'pedidos',
    allowedModules: [
      'pedidos',
      'atendimento',
      'clientes',
      'entregadores',
      'vitrine',
      'checklists',
    ],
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
      'Visualiza pedidos prontos para saída, despacho de entregas e histórico do módulo de entregadores.',
    defaultModule: 'entregadores',
    allowedModules: ['entregadores', 'pedidos'],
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

export function getAllowedModulesForRole(role: SystemRole): DeliveryModuleId[] {
  return getRoleDefinition(role).allowedModules;
}

export function canRoleAccessModule(
  role: SystemRole,
  moduleId: DeliveryModuleId,
  customAllowedModules?: DeliveryModuleId[],
): boolean {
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

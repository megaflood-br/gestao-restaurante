import type { RoleDefinition, SystemRole } from '@/types/auth';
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
      'Acompanha pedidos e alertas prioritários, dá baixa em desperdícios, executa checklists e consulta estoque e cardápio.',
    defaultModule: 'pedidos',
    allowedModules: [
      'pedidos',
      'desperdicios',
      'checklists',
      'estoque',
      'cardapio',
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
      'Executa checklists de apoio, higienização e fechamento, registra desperdícios e acompanha a fila de preparo.',
    defaultModule: 'checklists',
    allowedModules: ['checklists', 'desperdicios', 'pedidos'],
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

export function getRoleDefinition(role: SystemRole): RoleDefinition {
  return ROLE_DEFINITIONS[role] ?? ROLE_DEFINITIONS.ajudante;
}

export function getAllowedModulesForRole(role: SystemRole): DeliveryModuleId[] {
  return getRoleDefinition(role).allowedModules;
}

export function canRoleAccessModule(
  role: SystemRole,
  moduleId: DeliveryModuleId,
): boolean {
  return getRoleDefinition(role).allowedModules.includes(moduleId);
}

export function getDefaultModuleForRole(role: SystemRole): DeliveryModuleId {
  return getRoleDefinition(role).defaultModule;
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

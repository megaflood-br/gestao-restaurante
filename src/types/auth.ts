import type { DeliveryModuleId } from '@/types/delivery';

export type SystemRole =
  | 'admin'
  | 'gerente'
  | 'cozinheira'
  | 'ajudante'
  | 'atendente'
  | 'motoboy';

export interface AuthUserPublic {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: SystemRole;
  active: boolean;
  isEnvAdmin?: boolean;
  linkedEmployeeId?: string;
  createdAt: string;
  lastLoginAt?: string;
}

export interface RolePermissionPolicy {
  allowedModules: DeliveryModuleId[];
  canToggleStoreOpen: boolean;
  canAccessKitchenPortal: boolean;
}

export type RolePermissionsMap = Record<SystemRole, RolePermissionPolicy>;

export interface AuthSessionResponse {
  authenticated: boolean;
  setupRequired: boolean;
  envAdminConfigured: boolean;
  user: AuthUserPublic | null;
  allowedModules: DeliveryModuleId[];
  canToggleStoreOpen?: boolean;
  canAccessKitchenPortal?: boolean;
  token?: string;
}

export interface RoleDefinition {
  id: SystemRole;
  label: string;
  shortLabel: string;
  description: string;
  defaultModule: DeliveryModuleId;
  allowedModules: DeliveryModuleId[];
  canToggleStoreOpen: boolean;
  canAccessKitchenPortal: boolean;
  canManageUsers: boolean;
  canEditSettings: boolean;
  canManageFinance: boolean;
}

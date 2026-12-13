import type { DeliveryModuleId } from '@/types/delivery';
import type { TenantRuntimeContextInfo } from '@/types/saas';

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
  customAllowedModules?: DeliveryModuleId[];
  createdAt: string;
  lastLoginAt?: string;
}

export interface RolePermissionPolicy {
  allowedModules: DeliveryModuleId[];
  canToggleStoreOpen: boolean;
  canAccessKitchenPortal: boolean;
}

export type RolePermissionsMap = Record<SystemRole, RolePermissionPolicy>;

export type RoleHomeRoute = '/' | '/cozinha' | '/equipe' | '/motoboy';

export interface AuthSessionResponse {
  authenticated: boolean;
  setupRequired: boolean;
  envAdminConfigured: boolean;
  user: AuthUserPublic | null;
  allowedModules: DeliveryModuleId[];
  canToggleStoreOpen?: boolean;
  canAccessKitchenPortal?: boolean;
  homeRoute?: RoleHomeRoute;
  token?: string;
  tenant?: TenantRuntimeContextInfo;
}

export interface RoleDefinition {
  id: SystemRole;
  label: string;
  shortLabel: string;
  description: string;
  homeRoute: RoleHomeRoute;
  defaultModule: DeliveryModuleId;
  allowedModules: DeliveryModuleId[];
  canToggleStoreOpen: boolean;
  canAccessKitchenPortal: boolean;
  canManageUsers: boolean;
  canEditSettings: boolean;
  canManageFinance: boolean;
}

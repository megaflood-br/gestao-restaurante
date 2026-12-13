import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import type {
  AuthUserPublic,
  RolePermissionPolicy,
  RolePermissionsMap,
  SystemRole,
} from '@/types/auth';
import type { ChecklistRole, DeliveryModuleId } from '@/types/delivery';
import {
  getDefaultRolePermissionsMap,
  getHomeRouteForRole,
  isValidSystemRole,
  sanitizeCustomAllowedModules,
  sanitizeRolePolicy,
  suggestSystemRoleFromEmployeeRole,
} from '@/lib/rbac';
import {
  DEFAULT_TENANT_SLUG,
  getCurrentTenantSlug,
  normalizeTenantSlug,
  runWithTenant,
} from '@/lib/tenant-context';
import { getTenantRuntimeContext } from '@/lib/saas-store';

export const SESSION_COOKIE_NAME = 'pf_panel_session';
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours
const MAX_LOGIN_ATTEMPTS = 12;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;

interface AuthUserRecord {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: SystemRole;
  active: boolean;
  passwordHash: string;
  tokenVersion: number;
  linkedEmployeeId?: string;
  customAllowedModules?: DeliveryModuleId[];
  createdAt: string;
  lastLoginAt?: string;
}

interface AuthServerState {
  users: AuthUserRecord[];
  claimedAdminId: string | null;
  loginAttempts: Map<string, { count: number; resetAt: number }>;
  rolePermissions: RolePermissionsMap;
}

interface SessionPayload {
  sub: string;
  role: SystemRole;
  ver: number;
  exp: number;
  tid?: string;
}

declare global {
  var __deliveryAuthStore: AuthServerState | undefined;
  var __deliveryTenantAuthStores: Map<string, AuthServerState> | undefined;
  var __deliveryAuthSigningSecret: string | undefined;
  var __deliveryEnvAdminHashCache:
    | { rawKey: string; hash: string }
    | undefined;
}

function getSigningSecret(): string {
  const fromEnv = (process.env.AUTH_SESSION_SECRET ?? '').trim();
  if (fromEnv.length >= 16) return fromEnv;
  if (!globalThis.__deliveryAuthSigningSecret) {
    globalThis.__deliveryAuthSigningSecret = crypto
      .randomBytes(32)
      .toString('hex');
  }
  return globalThis.__deliveryAuthSigningSecret;
}

const AUTH_DATA_DIR = path.resolve(process.cwd(), '.data');
const AUTH_TENANTS_DIR = path.resolve(AUTH_DATA_DIR, 'tenants');
const DEFAULT_AUTH_PERSIST_PATH = path.resolve(AUTH_DATA_DIR, 'auth-store.json');

function resolveTenantAuthPath(tenantSlug: string): string {
  const safeSlug = normalizeTenantSlug(tenantSlug);
  if (safeSlug === DEFAULT_TENANT_SLUG) {
    return DEFAULT_AUTH_PERSIST_PATH;
  }
  const tenantDir = path.resolve(AUTH_TENANTS_DIR, safeSlug);
  if (!tenantDir.startsWith(AUTH_TENANTS_DIR + path.sep)) {
    return DEFAULT_AUTH_PERSIST_PATH;
  }
  return path.resolve(tenantDir, 'auth-store.json');
}

interface PersistedAuthPayload {
  users: AuthUserRecord[];
  claimedAdminId: string | null;
  rolePermissions: RolePermissionsMap;
  migratedModules?: DeliveryModuleId[];
}

function loadAuthStoreFromDisk(tenantSlug: string): PersistedAuthPayload | null {
  try {
    const filePath = resolveTenantAuthPath(tenantSlug);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedAuthPayload>;
    if (!Array.isArray(parsed.users)) return null;
    const defaults = getDefaultRolePermissionsMap();
    const mergedPermissions: RolePermissionsMap = parsed.rolePermissions
      ? {
          ...defaults,
          ...parsed.rolePermissions,
          // Administrador Total always gets every module (including newly added ones)
          admin: defaults.admin,
        }
      : defaults;

    const migrated = Array.isArray(parsed.migratedModules)
      ? [...parsed.migratedModules]
      : [];

    // One-time migration: grant newly introduced 'comandas' module to 'gerente'
    // if they already have 'pedidos' and haven't been migrated yet.
    if (!migrated.includes('comandas')) {
      const gerentePolicy = mergedPermissions.gerente;
      if (
        gerentePolicy &&
        Array.isArray(gerentePolicy.allowedModules) &&
        gerentePolicy.allowedModules.includes('pedidos') &&
        !gerentePolicy.allowedModules.includes('comandas')
      ) {
        mergedPermissions.gerente = sanitizeRolePolicy('gerente', {
          ...gerentePolicy,
          allowedModules: [...gerentePolicy.allowedModules, 'comandas'],
        });
      }
      migrated.push('comandas');
    }

    return {
      users: parsed.users,
      claimedAdminId:
        typeof parsed.claimedAdminId === 'string' ? parsed.claimedAdminId : null,
      rolePermissions: mergedPermissions,
      migratedModules: migrated,
    };
  } catch {
    return null;
  }
}

function getTenantAuthStoresMap(): Map<string, AuthServerState> {
  if (!globalThis.__deliveryTenantAuthStores) {
    globalThis.__deliveryTenantAuthStores = new Map();
    if (globalThis.__deliveryAuthStore) {
      globalThis.__deliveryTenantAuthStores.set(
        DEFAULT_TENANT_SLUG,
        globalThis.__deliveryAuthStore,
      );
    }
  }
  return globalThis.__deliveryTenantAuthStores;
}

function persistAuthStore(
  store: AuthServerState,
  explicitTenantSlug?: string,
): void {
  const slug = normalizeTenantSlug(explicitTenantSlug ?? getCurrentTenantSlug());
  try {
    const filePath = resolveTenantAuthPath(slug);
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const payload: PersistedAuthPayload = {
      users: store.users,
      claimedAdminId: store.claimedAdminId,
      rolePermissions: {
        ...store.rolePermissions,
        admin: getDefaultRolePermissionsMap().admin,
      },
      migratedModules: ['comandas'],
    };
    fs.writeFileSync(filePath, JSON.stringify(payload), 'utf8');
  } catch {
    // Ignore read-only filesystem errors
  }
}

function getAuthStore(explicitTenantSlug?: string): AuthServerState {
  const slug = normalizeTenantSlug(explicitTenantSlug ?? getCurrentTenantSlug());
  const stores = getTenantAuthStoresMap();
  let store = stores.get(slug);
  if (!store) {
    const fromDisk = loadAuthStoreFromDisk(slug);
    store = {
      users: fromDisk ? fromDisk.users : [],
      claimedAdminId: fromDisk ? fromDisk.claimedAdminId : null,
      loginAttempts: new Map(),
      rolePermissions: fromDisk
        ? fromDisk.rolePermissions
        : getDefaultRolePermissionsMap(),
    };
    stores.set(slug, store);
    if (slug === DEFAULT_TENANT_SLUG) {
      globalThis.__deliveryAuthStore = store;
    }
  } else if (!store.rolePermissions) {
    store.rolePermissions = getDefaultRolePermissionsMap();
  } else {
    store.rolePermissions.admin = getDefaultRolePermissionsMap().admin;
  }
  return store;
}

export function provisionTenantInitialAdmin(
  tenantSlug: string,
  input: { name: string; email: string; password: string; phone?: string },
): void {
  const slug = normalizeTenantSlug(tenantSlug);
  runWithTenant(slug, () => {
    const store = getAuthStore(slug);
    if (store.users.some((u) => u.role === 'admin' && u.active)) {
      return;
    }
    const now = new Date().toISOString();
    const record: AuthUserRecord = {
      id: `usr-admin-${Date.now()}`,
      name: input.name.trim().slice(0, 80) || 'Administrador',
      email: input.email.trim().toLowerCase().slice(0, 120),
      phone: input.phone?.trim() || undefined,
      role: 'admin',
      active: true,
      passwordHash: hashPassword(input.password),
      tokenVersion: 1,
      createdAt: now,
    };
    store.users = [record, ...store.users];
    store.claimedAdminId = record.id;
    persistAuthStore(store, slug);
  });
}

export function getRolePermissionsMap(): RolePermissionsMap {
  const map = structuredClone(getAuthStore().rolePermissions);
  map.admin = getDefaultRolePermissionsMap().admin;
  return map;
}

export function getRolePolicy(role: SystemRole): RolePermissionPolicy {
  const tenantCtx = getTenantRuntimeContext(getCurrentTenantSlug());
  const planAllowed = new Set<DeliveryModuleId>(tenantCtx.allowedModules);
  const raw =
    role === 'admin'
      ? getDefaultRolePermissionsMap().admin
      : structuredClone(
          getAuthStore().rolePermissions[role] ??
            getDefaultRolePermissionsMap()[role],
        );
  return {
    ...raw,
    allowedModules: raw.allowedModules.filter((m) => planAllowed.has(m)),
  };
}

export function getEffectivePolicyForUser(
  user: Pick<AuthUserPublic, 'role' | 'customAllowedModules'>,
): RolePermissionPolicy {
  const tenantCtx = getTenantRuntimeContext(getCurrentTenantSlug());
  const planAllowed = new Set<DeliveryModuleId>(tenantCtx.allowedModules);

  if (user.role === 'admin') {
    const adminBase = getDefaultRolePermissionsMap().admin;
    return {
      ...adminBase,
      allowedModules: adminBase.allowedModules.filter((m) =>
        planAllowed.has(m),
      ),
    };
  }
  const base = getRolePolicy(user.role);
  const custom = sanitizeCustomAllowedModules(
    user.role,
    user.customAllowedModules,
  );
  if (custom && custom.length > 0) {
    return {
      ...base,
      allowedModules: custom.filter((m) => planAllowed.has(m)),
    };
  }
  return base;
}

export function getEffectivePolicyForEmployee(employee: {
  id: string;
  phone?: string;
  role: ChecklistRole;
}): { role: SystemRole; policy: RolePermissionPolicy; authUser: AuthUserPublic | null } {
  const matchedAuth = findAuthUserByEmployeeOrPhone(employee.id, employee.phone);
  if (matchedAuth) {
    return {
      role: matchedAuth.role,
      policy: getEffectivePolicyForUser(matchedAuth),
      authUser: matchedAuth,
    };
  }
  const suggestedRole = suggestSystemRoleFromEmployeeRole(employee.role);
  return {
    role: suggestedRole,
    policy: getRolePolicy(suggestedRole),
    authUser: null,
  };
}

export function updateRolePolicy(
  role: SystemRole,
  input: Partial<RolePermissionPolicy>,
):
  | { ok: true; rolePermissions: RolePermissionsMap }
  | { ok: false; error: string; status: number } {
  if (!isValidSystemRole(role)) {
    return { ok: false, error: 'Cargo inválido.', status: 400 };
  }
  if (role === 'admin') {
    return {
      ok: false,
      error:
        'O Administrador Total sempre mantém acesso completo para evitar bloqueio do painel.',
      status: 400,
    };
  }

  const sanitized = sanitizeRolePolicy(role, input);
  if (sanitized.allowedModules.length === 0) {
    return {
      ok: false,
      error: 'Selecione pelo menos 1 módulo para este cargo.',
      status: 400,
    };
  }

  const store = getAuthStore();
  store.rolePermissions = {
    ...store.rolePermissions,
    [role]: sanitized,
  };
  persistAuthStore(store);
  return { ok: true, rolePermissions: getRolePermissionsMap() };
}

export function resetRolePermissions(role?: SystemRole): RolePermissionsMap {
  const defaults = getDefaultRolePermissionsMap();
  const store = getAuthStore();
  if (role && isValidSystemRole(role)) {
    store.rolePermissions = {
      ...store.rolePermissions,
      [role]: defaults[role],
    };
  } else {
    store.rolePermissions = defaults;
  }
  persistAuthStore(store);
  return getRolePermissionsMap();
}

function sanitizeEnvSecret(val: string | undefined, placeholders: string[]): string {
  const trimmed = (val ?? '').trim();
  if (!trimmed) return '';
  if (placeholders.some((p) => trimmed.includes(p))) return '';
  return trimmed;
}

export function getEnvAdminConfig(): {
  configured: boolean;
  email: string;
  password: string;
  name: string;
} {
  const password = sanitizeEnvSecret(process.env.ADMIN_PASSWORD, [
    'DEFINA_UMA_SENHA',
    'MY_ADMIN_PASSWORD',
    'SUA_SENHA',
  ]);
  const rawEmail = sanitizeEnvSecret(process.env.ADMIN_EMAIL, [
    'SEU_EMAIL_ADMIN',
  ]);
  const email = (rawEmail || 'admin@bellabistro.com.br').toLowerCase();
  const name = (process.env.ADMIN_NAME ?? '').trim() || 'Administrador';
  return {
    configured: password.length > 0,
    email,
    password,
    name,
  };
}

export function hashPassword(plainPassword: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plainPassword: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(plainPassword, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function verifyEnvAdminPassword(plainPassword: string, envPassword: string): boolean {
  if (!globalThis.__deliveryEnvAdminHashCache || globalThis.__deliveryEnvAdminHashCache.rawKey !== envPassword) {
    globalThis.__deliveryEnvAdminHashCache = {
      rawKey: envPassword,
      hash: hashPassword(envPassword),
    };
  }
  return verifyPassword(plainPassword, globalThis.__deliveryEnvAdminHashCache.hash);
}

export function normalizeLoginIdentifier(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isSetupRequired(): boolean {
  const currentTenant = getCurrentTenantSlug();
  if (currentTenant === DEFAULT_TENANT_SLUG) {
    const envAdmin = getEnvAdminConfig();
    if (envAdmin.configured) return false;
  }
  const store = getAuthStore();
  if (store.claimedAdminId) return false;
  return !store.users.some((u) => u.role === 'admin' && u.active);
}

function toPublicUser(user: AuthUserRecord, isEnvAdmin = false): AuthUserPublic {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    active: user.active,
    isEnvAdmin,
    linkedEmployeeId: user.linkedEmployeeId,
    customAllowedModules:
      user.role !== 'admin' &&
      Array.isArray(user.customAllowedModules) &&
      user.customAllowedModules.length > 0
        ? [...user.customAllowedModules]
        : undefined,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

function buildEnvAdminPublic(): AuthUserPublic {
  const envAdmin = getEnvAdminConfig();
  return {
    id: 'env-admin',
    name: envAdmin.name,
    email: envAdmin.email,
    role: 'admin',
    active: true,
    isEnvAdmin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

export function createSessionToken(user: {
  id: string;
  role: SystemRole;
  tokenVersion: number;
}): string {
  const payload: SessionPayload = {
    sub: user.id,
    role: user.role,
    ver: user.tokenVersion,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    tid: getCurrentTenantSlug(),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url',
  );
  const signature = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(token: string): AuthUserPublic | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, signature] = parts;
  if (!encodedPayload || !signature) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest('base64url');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  let payload: SessionPayload;
  try {
    payload = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8'),
    ) as SessionPayload;
  } catch {
    return null;
  }

  const currentTenant = getCurrentTenantSlug();
  const tokenTenant = normalizeTenantSlug(payload.tid ?? DEFAULT_TENANT_SLUG);

  if (
    !payload ||
    typeof payload.sub !== 'string' ||
    typeof payload.exp !== 'number' ||
    payload.exp < Math.floor(Date.now() / 1000) ||
    !isValidSystemRole(payload.role) ||
    tokenTenant !== currentTenant
  ) {
    return null;
  }

  if (payload.sub === 'env-admin') {
    if (currentTenant !== DEFAULT_TENANT_SLUG) return null;
    const envAdmin = getEnvAdminConfig();
    if (!envAdmin.configured) return null;
    return buildEnvAdminPublic();
  }

  const store = getAuthStore();
  const user = store.users.find((u) => u.id === payload.sub);
  if (!user || !user.active || user.tokenVersion !== payload.ver) {
    return null;
  }
  return toPublicUser(user);
}

export function extractAuthToken(req: NextRequest): {
  token: string | null;
  source: 'bearer' | 'cookie' | null;
} {
  const authHeader = req.headers.get('authorization') ?? '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return { token: bearer, source: 'bearer' };
  }
  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value?.trim();
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }
  return { token: null, source: null };
}

export function isSameOriginOrCustomHeader(req: NextRequest): boolean {
  const xrw = req.headers.get('x-requested-with');
  if (xrw && xrw.trim().length > 0) return true;

  const origin = req.headers.get('origin');
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const forwardedHost = (req.headers.get('x-forwarded-host') ?? '')
      .split(',')[0]
      ?.trim()
      .toLowerCase();
    const directHost = (req.headers.get('host') ?? '').trim().toLowerCase();
    return (
      (forwardedHost.length > 0 && originHost === forwardedHost) ||
      (directHost.length > 0 && originHost === directHost)
    );
  } catch {
    return false;
  }
}

export function authenticateRequest(req: NextRequest): {
  user: AuthUserPublic | null;
  source: 'bearer' | 'cookie' | null;
  freshToken?: string;
} {
  const { token, source } = extractAuthToken(req);
  if (!token || !source) return { user: null, source: null };
  const user = verifySessionToken(token);
  if (!user) return { user: null, source: null };
  return { user, source, freshToken: token };
}

export function requireAuth(
  req: NextRequest,
  allowedRoles?: SystemRole[],
):
  | { ok: true; user: AuthUserPublic }
  | { ok: false; response: NextResponse } {
  const method = req.method.toUpperCase();
  const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
  const { user, source } = authenticateRequest(req);

  if (!user) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: 'Autenticação necessária. Faça login para continuar.' },
        { status: 401 },
      ),
    };
  }

  if (isMutation && source === 'cookie' && !isSameOriginOrCustomHeader(req)) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: 'Origem da requisição não autorizada.' },
        { status: 403 },
      ),
    };
  }

  if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          ok: false,
          error: 'Seu cargo não tem permissão para realizar esta ação.',
        },
        { status: 403 },
      ),
    };
  }

  return { ok: true, user };
}

export function setSessionCookieOnResponse(
  response: NextResponse,
  token: string,
): void {
  const cookieValue = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${SESSION_TTL_SECONDS}`,
    'HttpOnly',
    'Secure',
    'SameSite=None',
    'Partitioned',
  ].join('; ');
  response.headers.append('Set-Cookie', cookieValue);
}

export function clearSessionCookieOnResponse(response: NextResponse): void {
  const cookieValue = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    'Secure',
    'SameSite=None',
    'Partitioned',
  ].join('; ');
  response.headers.append('Set-Cookie', cookieValue);
}

export function checkLoginRateLimit(key: string): {
  allowed: boolean;
  retryAfterSeconds?: number;
} {
  const store = getAuthStore();
  const now = Date.now();
  const current = store.loginAttempts.get(key);
  if (!current || current.resetAt <= now) {
    return { allowed: true };
  }
  if (current.count >= MAX_LOGIN_ATTEMPTS) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    };
  }
  return { allowed: true };
}

export function recordFailedLogin(key: string): void {
  const store = getAuthStore();
  const now = Date.now();
  const current = store.loginAttempts.get(key);
  if (!current || current.resetAt <= now) {
    store.loginAttempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    store.loginAttempts.set(key, {
      count: current.count + 1,
      resetAt: current.resetAt,
    });
  }
}

export function clearLoginAttempts(key: string): void {
  getAuthStore().loginAttempts.delete(key);
}

export function claimInitialAdmin(input: {
  name: string;
  email: string;
  password: string;
}):
  | { ok: true; user: AuthUserPublic; token: string }
  | { ok: false; error: string; status: number } {
  const envAdmin = getEnvAdminConfig();
  if (envAdmin.configured) {
    return {
      ok: false,
      error: 'O administrador principal já está configurado no servidor.',
      status: 403,
    };
  }

  const store = getAuthStore();
  if (store.claimedAdminId || store.users.some((u) => u.role === 'admin' && u.active)) {
    return {
      ok: false,
      error: 'A configuração inicial do administrador já foi concluída.',
      status: 403,
    };
  }

  const name = input.name.trim();
  const email = normalizeLoginIdentifier(input.email);
  const password = input.password;

  if (name.length < 2 || name.length > 80) {
    return { ok: false, error: 'Informe um nome válido (mínimo 2 caracteres).', status: 400 };
  }
  if (email.length < 3 || email.length > 120) {
    return { ok: false, error: 'Informe um e-mail ou usuário válido.', status: 400 };
  }
  if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
    return {
      ok: false,
      error: 'A senha deve ter entre 6 e 128 caracteres.',
      status: 400,
    };
  }

  const now = new Date().toISOString();
  const adminRecord: AuthUserRecord = {
    id: `usr-admin-${Date.now()}`,
    name,
    email,
    role: 'admin',
    active: true,
    passwordHash: hashPassword(password),
    tokenVersion: 1,
    createdAt: now,
    lastLoginAt: now,
  };

  store.users = [adminRecord, ...store.users];
  store.claimedAdminId = adminRecord.id;
  persistAuthStore(store);

  const token = createSessionToken(adminRecord);
  return {
    ok: true,
    user: toPublicUser(adminRecord),
    token,
  };
}

export function loginWithCredentials(input: {
  identifier: string;
  password: string;
}):
  | { ok: true; user: AuthUserPublic; token: string }
  | { ok: false; error: string; status: number } {
  const identifier = normalizeLoginIdentifier(input.identifier);
  const password = input.password;

  if (!identifier || !password) {
    return {
      ok: false,
      error: 'Informe seu e-mail/usuário e senha.',
      status: 400,
    };
  }

  const currentTenant = getCurrentTenantSlug();
  const envAdmin = getEnvAdminConfig();
  if (
    currentTenant === DEFAULT_TENANT_SLUG &&
    envAdmin.configured &&
    (identifier === envAdmin.email || identifier === 'admin')
  ) {
    if (verifyEnvAdminPassword(password, envAdmin.password)) {
      const envPublic = buildEnvAdminPublic();
      const token = createSessionToken({
        id: 'env-admin',
        role: 'admin',
        tokenVersion: 1,
      });
      return { ok: true, user: envPublic, token };
    }
    return { ok: false, error: 'Usuário ou senha incorretos.', status: 401 };
  }

  const store = getAuthStore();
  const cleanDigits = identifier.replace(/\D/g, '');
  const matched = store.users.find((u) => {
    if (u.email.toLowerCase() === identifier) return true;
    if (cleanDigits.length >= 8 && u.phone) {
      const userDigits = u.phone.replace(/\D/g, '');
      return (
        userDigits === cleanDigits ||
        userDigits.slice(-9) === cleanDigits.slice(-9)
      );
    }
    return false;
  });

  if (!matched) {
    return { ok: false, error: 'Usuário ou senha incorretos.', status: 401 };
  }

  if (!matched.active) {
    return {
      ok: false,
      error: 'Este acesso está desativado. Fale com o administrador.',
      status: 403,
    };
  }

  if (!verifyPassword(password, matched.passwordHash)) {
    return { ok: false, error: 'Usuário ou senha incorretos.', status: 401 };
  }

  matched.lastLoginAt = new Date().toISOString();
  persistAuthStore(store);
  const token = createSessionToken(matched);
  return { ok: true, user: toPublicUser(matched), token };
}

export function listAllUsersPublic(): AuthUserPublic[] {
  const envAdmin = getEnvAdminConfig();
  const store = getAuthStore();
  const list: AuthUserPublic[] = store.users.map((u) => toPublicUser(u));
  if (envAdmin.configured) {
    return [buildEnvAdminPublic(), ...list];
  }
  return list;
}

export function findAuthUserByEmployeeOrPhone(
  employeeId?: string,
  phone?: string,
): AuthUserPublic | null {
  const store = getAuthStore();
  const cleanDigits = (phone ?? '').replace(/\D/g, '');
  const matched = store.users.find((u) => {
    if (!u.active) return false;
    if (employeeId && u.linkedEmployeeId && u.linkedEmployeeId === employeeId) {
      return true;
    }
    if (cleanDigits.length >= 8 && u.phone) {
      const userDigits = u.phone.replace(/\D/g, '');
      return (
        userDigits === cleanDigits ||
        (userDigits.length >= 8 &&
          userDigits.slice(-9) === cleanDigits.slice(-9))
      );
    }
    return false;
  });
  return matched ? toPublicUser(matched) : null;
}

export function createPanelUser(input: {
  name: string;
  email: string;
  phone?: string;
  role: SystemRole;
  password: string;
  linkedEmployeeId?: string;
  customAllowedModules?: DeliveryModuleId[];
}):
  | { ok: true; user: AuthUserPublic }
  | { ok: false; error: string; status: number } {
  const name = input.name.trim();
  const email = normalizeLoginIdentifier(input.email);
  const phone = input.phone?.trim() || undefined;
  const password = input.password;

  if (name.length < 2 || name.length > 80) {
    return { ok: false, error: 'Informe um nome válido.', status: 400 };
  }
  if (email.length < 3 || email.length > 120) {
    return { ok: false, error: 'Informe um e-mail ou login válido.', status: 400 };
  }
  if (!isValidSystemRole(input.role)) {
    return { ok: false, error: 'Cargo (role) inválido.', status: 400 };
  }
  if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
    return {
      ok: false,
      error: 'A senha deve ter no mínimo 6 caracteres.',
      status: 400,
    };
  }

  const envAdmin = getEnvAdminConfig();
  if (envAdmin.configured && email === envAdmin.email) {
    return {
      ok: false,
      error: 'Este e-mail já pertence ao administrador configurado no servidor.',
      status: 409,
    };
  }

  const store = getAuthStore();
  if (store.users.some((u) => u.email.toLowerCase() === email)) {
    return {
      ok: false,
      error: 'Já existe um usuário cadastrado com este e-mail/login.',
      status: 409,
    };
  }

  const sanitizedCustom = sanitizeCustomAllowedModules(
    input.role,
    input.customAllowedModules,
  );

  const record: AuthUserRecord = {
    id: `usr-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    name,
    email,
    phone,
    role: input.role,
    active: true,
    passwordHash: hashPassword(password),
    tokenVersion: 1,
    linkedEmployeeId: input.linkedEmployeeId?.trim() || undefined,
    customAllowedModules: sanitizedCustom,
    createdAt: new Date().toISOString(),
  };

  store.users = [...store.users, record];
  persistAuthStore(store);
  return { ok: true, user: toPublicUser(record) };
}

export function updatePanelUser(
  userId: string,
  actorId: string,
  updates: {
    name?: string;
    phone?: string;
    role?: SystemRole;
    active?: boolean;
    newPassword?: string;
    customAllowedModules?: DeliveryModuleId[] | null;
  },
):
  | { ok: true; user: AuthUserPublic }
  | { ok: false; error: string; status: number } {
  if (userId === 'env-admin') {
    return {
      ok: false,
      error:
        'O administrador configurado por variáveis de ambiente (.env) deve ser alterado no servidor.',
      status: 400,
    };
  }

  const store = getAuthStore();
  const target = store.users.find((u) => u.id === userId);
  if (!target) {
    return { ok: false, error: 'Usuário não encontrado.', status: 404 };
  }

  if (updates.role !== undefined) {
    if (!isValidSystemRole(updates.role)) {
      return { ok: false, error: 'Cargo inválido.', status: 400 };
    }
    if (userId === actorId && updates.role !== 'admin') {
      return {
        ok: false,
        error: 'Você não pode remover sua própria permissão de Administrador Total.',
        status: 400,
      };
    }
  }

  if (updates.active === false && userId === actorId) {
    return {
      ok: false,
      error: 'Você não pode desativar o próprio acesso enquanto está conectado.',
      status: 400,
    };
  }

  const envAdmin = getEnvAdminConfig();
  if (
    target.role === 'admin' &&
    (updates.active === false || (updates.role && updates.role !== 'admin')) &&
    !envAdmin.configured
  ) {
    const otherActiveAdmins = store.users.filter(
      (u) => u.id !== userId && u.role === 'admin' && u.active,
    );
    if (otherActiveAdmins.length === 0) {
      return {
        ok: false,
        error: 'Mantenha pelo menos um Administrador Total ativo no sistema.',
        status: 400,
      };
    }
  }

  if (typeof updates.name === 'string' && updates.name.trim().length >= 2) {
    target.name = updates.name.trim().slice(0, 80);
  }
  if (typeof updates.phone === 'string') {
    target.phone = updates.phone.trim() || undefined;
  }
  if (updates.role !== undefined && updates.role !== target.role) {
    target.role = updates.role;
    if (updates.role === 'admin') {
      target.customAllowedModules = undefined;
    }
    target.tokenVersion += 1;
  }
  if (updates.customAllowedModules === null) {
    target.customAllowedModules = undefined;
  } else if (Array.isArray(updates.customAllowedModules)) {
    if (target.role === 'admin') {
      target.customAllowedModules = undefined;
    } else {
      const sanitized = sanitizeCustomAllowedModules(
        target.role,
        updates.customAllowedModules,
      );
      if (!sanitized || sanitized.length === 0) {
        return {
          ok: false,
          error: 'Selecione pelo menos 1 módulo para este usuário.',
          status: 400,
        };
      }
      target.customAllowedModules = sanitized;
    }
  }
  if (typeof updates.active === 'boolean' && updates.active !== target.active) {
    target.active = updates.active;
    target.tokenVersion += 1;
  }
  if (typeof updates.newPassword === 'string' && updates.newPassword.length > 0) {
    if (updates.newPassword.length < 6 || updates.newPassword.length > 128) {
      return {
        ok: false,
        error: 'A nova senha deve ter entre 6 e 128 caracteres.',
        status: 400,
      };
    }
    target.passwordHash = hashPassword(updates.newPassword);
    target.tokenVersion += 1;
  }

  persistAuthStore(store);
  return { ok: true, user: toPublicUser(target) };
}

export function deletePanelUser(
  userId: string,
  actorId: string,
): { ok: true } | { ok: false; error: string; status: number } {
  if (userId === 'env-admin') {
    return {
      ok: false,
      error: 'Não é possível excluir o administrador definido no .env.',
      status: 400,
    };
  }
  if (userId === actorId) {
    return {
      ok: false,
      error: 'Você não pode excluir o próprio usuário conectado.',
      status: 400,
    };
  }

  const store = getAuthStore();
  const target = store.users.find((u) => u.id === userId);
  if (!target) {
    return { ok: false, error: 'Usuário não encontrado.', status: 404 };
  }

  const envAdmin = getEnvAdminConfig();
  if (target.role === 'admin' && !envAdmin.configured) {
    const otherActiveAdmins = store.users.filter(
      (u) => u.id !== userId && u.role === 'admin' && u.active,
    );
    if (otherActiveAdmins.length === 0) {
      return {
        ok: false,
        error: 'É necessário manter ao menos um Administrador Total ativo.',
        status: 400,
      };
    }
  }

  store.users = store.users.filter((u) => u.id !== userId);
  persistAuthStore(store);
  return { ok: true };
}

export function requireModuleAccess(
  req: NextRequest,
  requiredModules: DeliveryModuleId[],
):
  | { ok: true; user: AuthUserPublic }
  | { ok: false; response: NextResponse } {
  const auth = requireAuth(req);
  if (!auth.ok) return auth;
  const policy = getEffectivePolicyForUser(auth.user);
  const hasAccess = requiredModules.some((m) =>
    policy.allowedModules.includes(m),
  );
  if (!hasAccess) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          ok: false,
          error: 'Seu cargo não tem permissão para acessar este módulo.',
        },
        { status: 403 },
      ),
    };
  }
  return auth;
}

export function buildSessionPayloadResponse(
  user: AuthUserPublic | null,
  token?: string,
) {
  const currentTenant = getCurrentTenantSlug();
  const envAdmin = getEnvAdminConfig();
  const policy = user ? getEffectivePolicyForUser(user) : null;
  const tenant = getTenantRuntimeContext(currentTenant);
  return {
    authenticated: Boolean(user),
    setupRequired: isSetupRequired(),
    envAdminConfigured:
      currentTenant === DEFAULT_TENANT_SLUG && envAdmin.configured,
    user,
    allowedModules: policy ? policy.allowedModules : [],
    canToggleStoreOpen: policy ? policy.canToggleStoreOpen : false,
    canAccessKitchenPortal: policy ? policy.canAccessKitchenPortal : false,
    homeRoute: user ? getHomeRouteForRole(user.role) : '/',
    tenant,
    ...(user && token ? { token } : {}),
  };
}

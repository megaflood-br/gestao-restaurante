import { NextRequest, NextResponse } from 'next/server';
import {
  getRolePermissionsMap,
  requireAuth,
  resetRolePermissions,
  updateRolePolicy,
} from '@/lib/auth-server';
import { withTenantRequest } from '@/lib/tenant-request';
import type { RolePermissionPolicy, SystemRole } from '@/types/auth';

export async function GET(request: NextRequest) {
  return withTenantRequest(request, () => {
    const auth = requireAuth(request, ['admin']);
    if (!auth.ok) return auth.response;

    return NextResponse.json({
      ok: true,
      rolePermissions: getRolePermissionsMap(),
    });
  });
}

export async function PATCH(request: NextRequest) {
  return withTenantRequest(request, async () => {
    const auth = requireAuth(request, ['admin']);
    if (!auth.ok) return auth.response;

    try {
      const body = (await request.json()) as {
        action?: 'update_role' | 'reset_role' | 'reset_all';
        role?: SystemRole;
        policy?: Partial<RolePermissionPolicy>;
      };

      if (body.action === 'reset_all') {
        return NextResponse.json({
          ok: true,
          rolePermissions: resetRolePermissions(),
        });
      }

      if (body.action === 'reset_role') {
        if (!body.role) {
          return NextResponse.json(
            { ok: false, error: 'Informe o cargo a restaurar.' },
            { status: 400 },
          );
        }
        return NextResponse.json({
          ok: true,
          rolePermissions: resetRolePermissions(body.role),
        });
      }

      if (!body.role || !body.policy) {
        return NextResponse.json(
          { ok: false, error: 'Informe o cargo e os módulos permitidos.' },
          { status: 400 },
        );
      }

      const result = updateRolePolicy(body.role, body.policy);
      if (!result.ok) {
        return NextResponse.json(
          { ok: false, error: result.error },
          { status: result.status },
        );
      }

      return NextResponse.json({
        ok: true,
        rolePermissions: result.rolePermissions,
      });
    } catch {
      return NextResponse.json(
        { ok: false, error: 'Erro ao atualizar permissões do cargo.' },
        { status: 400 },
      );
    }
  });
}

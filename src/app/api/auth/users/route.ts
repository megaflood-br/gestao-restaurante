import { NextRequest, NextResponse } from 'next/server';
import {
  createPanelUser,
  deletePanelUser,
  listAllUsersPublic,
  requireAuth,
  updatePanelUser,
} from '@/lib/auth-server';
import { getTenantRuntimeContext } from '@/lib/saas-store';
import { withTenantRequest } from '@/lib/tenant-request';
import type { SystemRole } from '@/types/auth';
import type { DeliveryModuleId } from '@/types/delivery';

export async function GET(request: NextRequest) {
  return withTenantRequest(request, () => {
    const auth = requireAuth(request, ['admin']);
    if (!auth.ok) return auth.response;

    return NextResponse.json({
      ok: true,
      users: listAllUsersPublic(),
    });
  });
}

export async function POST(request: NextRequest) {
  return withTenantRequest(request, async (tenantSlug) => {
    const auth = requireAuth(request, ['admin']);
    if (!auth.ok) return auth.response;

    const tenantCtx = getTenantRuntimeContext(tenantSlug);
    if (tenantCtx.limits.maxUsers !== null) {
      const activeUsers = listAllUsersPublic().filter((u) => u.active).length;
      if (activeUsers >= tenantCtx.limits.maxUsers) {
        return NextResponse.json(
          {
            ok: false,
            error: `Limite do pacote ${tenantCtx.planName} atingido (${tenantCtx.limits.maxUsers} usuários ativos). Faça upgrade no Admin Geral para adicionar mais acessos.`,
          },
          { status: 403 },
        );
      }
    }

    try {
      const body = (await request.json()) as {
        name?: string;
        email?: string;
        phone?: string;
        role?: SystemRole;
        password?: string;
        linkedEmployeeId?: string;
        customAllowedModules?: DeliveryModuleId[];
      };

      const result = createPanelUser({
        name: typeof body.name === 'string' ? body.name : '',
        email: typeof body.email === 'string' ? body.email : '',
        phone: typeof body.phone === 'string' ? body.phone : undefined,
        role: body.role as SystemRole,
        password: typeof body.password === 'string' ? body.password : '',
        linkedEmployeeId:
          typeof body.linkedEmployeeId === 'string'
            ? body.linkedEmployeeId
            : undefined,
        customAllowedModules: Array.isArray(body.customAllowedModules)
          ? body.customAllowedModules
          : undefined,
      });

      if (!result.ok) {
        return NextResponse.json(
          { ok: false, error: result.error },
          { status: result.status },
        );
      }

      return NextResponse.json(
        { ok: true, user: result.user, users: listAllUsersPublic() },
        { status: 201 },
      );
    } catch {
      return NextResponse.json(
        { ok: false, error: 'Erro ao criar usuário de acesso.' },
        { status: 400 },
      );
    }
  });
}

export async function PATCH(request: NextRequest) {
  return withTenantRequest(request, async () => {
    const auth = requireAuth(request, ['admin']);
    if (!auth.ok) return auth.response;

    try {
      const body = (await request.json()) as {
        id?: string;
        name?: string;
        phone?: string;
        role?: SystemRole;
        active?: boolean;
        newPassword?: string;
        customAllowedModules?: DeliveryModuleId[] | null;
      };

      if (!body.id || typeof body.id !== 'string') {
        return NextResponse.json(
          { ok: false, error: 'Informe o ID do usuário.' },
          { status: 400 },
        );
      }

      const result = updatePanelUser(body.id, auth.user.id, {
        name: body.name,
        phone: body.phone,
        role: body.role,
        active: body.active,
        newPassword: body.newPassword,
        customAllowedModules:
          body.customAllowedModules === null ||
          Array.isArray(body.customAllowedModules)
            ? body.customAllowedModules
            : undefined,
      });

      if (!result.ok) {
        return NextResponse.json(
          { ok: false, error: result.error },
          { status: result.status },
        );
      }

      return NextResponse.json({
        ok: true,
        user: result.user,
        users: listAllUsersPublic(),
      });
    } catch {
      return NextResponse.json(
        { ok: false, error: 'Erro ao atualizar usuário.' },
        { status: 400 },
      );
    }
  });
}

export async function DELETE(request: NextRequest) {
  return withTenantRequest(request, async () => {
    const auth = requireAuth(request, ['admin']);
    if (!auth.ok) return auth.response;

    try {
      const body = (await request.json()) as { id?: string };
      if (!body.id || typeof body.id !== 'string') {
        return NextResponse.json(
          { ok: false, error: 'Informe o ID do usuário.' },
          { status: 400 },
        );
      }

      const result = deletePanelUser(body.id, auth.user.id);
      if (!result.ok) {
        return NextResponse.json(
          { ok: false, error: result.error },
          { status: result.status },
        );
      }

      return NextResponse.json({ ok: true, users: listAllUsersPublic() });
    } catch {
      return NextResponse.json(
        { ok: false, error: 'Erro ao remover usuário.' },
        { status: 400 },
      );
    }
  });
}

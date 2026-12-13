import { NextRequest, NextResponse } from 'next/server';
import {
  buildSessionPayloadResponse,
  claimInitialAdmin,
  setSessionCookieOnResponse,
} from '@/lib/auth-server';
import { withTenantRequest } from '@/lib/tenant-request';

export async function POST(request: NextRequest) {
  return withTenantRequest(request, async () => {
    try {
      const body = (await request.json()) as {
        name?: string;
        email?: string;
        password?: string;
      };

      const result = claimInitialAdmin({
        name: typeof body.name === 'string' ? body.name : '',
        email: typeof body.email === 'string' ? body.email : '',
        password: typeof body.password === 'string' ? body.password : '',
      });

      if (!result.ok) {
        return NextResponse.json(
          { ok: false, error: result.error },
          { status: result.status },
        );
      }

      const response = NextResponse.json(
        {
          ok: true,
          ...buildSessionPayloadResponse(result.user, result.token),
        },
        { status: 201 },
      );
      setSessionCookieOnResponse(response, result.token);
      return response;
    } catch {
      return NextResponse.json(
        { ok: false, error: 'Erro ao concluir a configuração inicial do administrador.' },
        { status: 400 },
      );
    }
  });
}

import { NextRequest, NextResponse } from 'next/server';
import {
  buildSessionPayloadResponse,
  checkLoginRateLimit,
  clearLoginAttempts,
  isSetupRequired,
  loginWithCredentials,
  normalizeLoginIdentifier,
  recordFailedLogin,
  setSessionCookieOnResponse,
} from '@/lib/auth-server';
import { withTenantRequest } from '@/lib/tenant-request';

function getClientKey(req: NextRequest, identifier: string): string {
  const forwarded = (req.headers.get('x-forwarded-for') ?? '')
    .split(',')[0]
    ?.trim();
  const ip = forwarded || 'local';
  return `${ip}:${normalizeLoginIdentifier(identifier)}`;
}

export async function POST(request: NextRequest) {
  return withTenantRequest(request, async () => {
    try {
      if (isSetupRequired()) {
        return NextResponse.json(
          {
            ok: false,
            setupRequired: true,
            error:
              'Nenhum administrador configurado ainda. Conclua o primeiro acesso antes de entrar.',
          },
          { status: 409 },
        );
      }

      const body = (await request.json()) as {
        identifier?: string;
        email?: string;
        password?: string;
      };

      const identifier =
        typeof body.identifier === 'string'
          ? body.identifier
          : typeof body.email === 'string'
            ? body.email
            : '';
      const password = typeof body.password === 'string' ? body.password : '';

      const rateKey = getClientKey(request, identifier);
      const rate = checkLoginRateLimit(rateKey);
      if (!rate.allowed) {
        return NextResponse.json(
          {
            ok: false,
            error: `Muitas tentativas de login. Aguarde ${rate.retryAfterSeconds ?? 60}s e tente novamente.`,
          },
          { status: 429 },
        );
      }

      const result = loginWithCredentials({ identifier, password });
      if (!result.ok) {
        recordFailedLogin(rateKey);
        return NextResponse.json(
          { ok: false, error: result.error },
          { status: result.status },
        );
      }

      clearLoginAttempts(rateKey);
      const response = NextResponse.json({
        ok: true,
        ...buildSessionPayloadResponse(result.user, result.token),
      });
      setSessionCookieOnResponse(response, result.token);
      return response;
    } catch {
      return NextResponse.json(
        { ok: false, error: 'Erro ao processar login.' },
        { status: 400 },
      );
    }
  });
}

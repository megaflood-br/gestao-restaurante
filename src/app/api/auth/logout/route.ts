import { NextRequest, NextResponse } from 'next/server';
import {
  authenticateRequest,
  clearSessionCookieOnResponse,
  isSameOriginOrCustomHeader,
} from '@/lib/auth-server';
import { withTenantRequest } from '@/lib/tenant-request';

export async function POST(request: NextRequest) {
  return withTenantRequest(request, () => {
    const { source } = authenticateRequest(request);
    if (source === 'cookie' && !isSameOriginOrCustomHeader(request)) {
      return NextResponse.json(
        { ok: false, error: 'Origem da requisição não autorizada.' },
        { status: 403 },
      );
    }

    const response = NextResponse.json({ ok: true });
    clearSessionCookieOnResponse(response);
    return response;
  });
}

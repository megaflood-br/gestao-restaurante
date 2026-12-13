import { NextRequest, NextResponse } from 'next/server';
import {
  authenticateSuperAdminRequest,
  claimInitialSuperAdmin,
  clearSuperAdminCookie,
  getPlatformBranding,
  isSuperAdminSetupRequired,
  loginSuperAdmin,
  setSuperAdminCookie,
} from '@/lib/saas-store';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { user, token } = authenticateSuperAdminRequest(req);
  const setupRequired = isSuperAdminSetupRequired();
  return NextResponse.json({
    ok: true,
    authenticated: Boolean(user),
    setupRequired,
    user: user ?? undefined,
    token: user ? token : undefined,
    branding: getPlatformBranding(),
  });
}

export async function POST(req: NextRequest) {
  let body: {
    action?: string;
    name?: string;
    email?: string;
    identifier?: string;
    password?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Requisição inválida.' },
      { status: 400 },
    );
  }

  const action = (body.action ?? 'login').trim().toLowerCase();

  if (action === 'logout') {
    const res = NextResponse.json({ ok: true });
    clearSuperAdminCookie(res);
    return res;
  }

  if (action === 'setup') {
    const result = claimInitialSuperAdmin({
      name: String(body.name ?? ''),
      email: String(body.email ?? ''),
      password: String(body.password ?? ''),
    });
    if (!result.ok) {
      return NextResponse.json(
        { ok: false, error: result.error },
        { status: result.status },
      );
    }
    const res = NextResponse.json({
      ok: true,
      authenticated: true,
      user: result.user,
      token: result.token,
    });
    setSuperAdminCookie(res, result.token);
    return res;
  }

  const result = loginSuperAdmin({
    identifier: String(body.identifier ?? body.email ?? ''),
    password: String(body.password ?? ''),
  });
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: result.status },
    );
  }
  const res = NextResponse.json({
    ok: true,
    authenticated: true,
    user: result.user,
    token: result.token,
  });
  setSuperAdminCookie(res, result.token);
  return res;
}

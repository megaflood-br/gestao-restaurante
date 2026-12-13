import { NextRequest, NextResponse } from 'next/server';
import {
  deleteSaasPlan,
  getSaasPlatformSummary,
  requireSuperAdmin,
  upsertSaasPlan,
} from '@/lib/saas-store';
import type { SaasPlan } from '@/types/saas';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const guard = requireSuperAdmin(req);
  if (!guard.ok) return guard.response;
  return NextResponse.json({
    ok: true,
    plans: getSaasPlatformSummary().plans,
  });
}

export async function POST(req: NextRequest) {
  const guard = requireSuperAdmin(req);
  if (!guard.ok) return guard.response;

  let body: Partial<SaasPlan> & { name?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Payload inválido.' },
      { status: 400 },
    );
  }

  const result = upsertSaasPlan({
    ...body,
    name: String(body.name ?? ''),
  });
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: 400 },
    );
  }
  return NextResponse.json({ ok: true, plan: result.plan }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const guard = requireSuperAdmin(req);
  if (!guard.ok) return guard.response;

  let body: Partial<SaasPlan> & { id?: string; name?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Payload inválido.' },
      { status: 400 },
    );
  }

  if (!body.id) {
    return NextResponse.json(
      { ok: false, error: 'Informe o ID do pacote para atualizar.' },
      { status: 400 },
    );
  }

  const result = upsertSaasPlan({
    ...body,
    id: body.id,
    name: String(body.name ?? ''),
  });
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: 400 },
    );
  }
  return NextResponse.json({ ok: true, plan: result.plan });
}

export async function DELETE(req: NextRequest) {
  const guard = requireSuperAdmin(req);
  if (!guard.ok) return guard.response;

  const planId = req.nextUrl.searchParams.get('id')?.trim() ?? '';
  if (!planId) {
    return NextResponse.json(
      { ok: false, error: 'Informe o ID do pacote.' },
      { status: 400 },
    );
  }

  const result = deleteSaasPlan(planId);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: 400 },
    );
  }
  return NextResponse.json({ ok: true });
}

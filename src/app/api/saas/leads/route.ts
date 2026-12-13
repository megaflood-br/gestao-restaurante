import { NextRequest, NextResponse } from 'next/server';
import {
  createSaasLead,
  deleteSaasLead,
  listSaasLeads,
  requireSuperAdmin,
  updateSaasLeadStatus,
} from '@/lib/saas-store';
import type { SaasLeadStatus } from '@/types/saas';

export const dynamic = 'force-dynamic';

const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_REQUESTS = 5;

declare global {
  var __gastrooLeadRateMap: Map<string, number[]> | undefined;
}

function isRateLimited(ip: string): boolean {
  if (!globalThis.__gastrooLeadRateMap) {
    globalThis.__gastrooLeadRateMap = new Map();
  }
  const now = Date.now();
  const history = (globalThis.__gastrooLeadRateMap.get(ip) ?? []).filter(
    (ts) => now - ts < RATE_WINDOW_MS,
  );
  if (history.length >= RATE_MAX_REQUESTS) {
    globalThis.__gastrooLeadRateMap.set(ip, history);
    return true;
  }
  history.push(now);
  globalThis.__gastrooLeadRateMap.set(ip, history);
  return false;
}

function getClientIp(req: NextRequest): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0]?.trim() || 'unknown';
  return req.headers.get('x-real-ip') || 'unknown';
}

export async function GET(req: NextRequest) {
  const guard = requireSuperAdmin(req);
  if (!guard.ok) return guard.response;
  return NextResponse.json({ ok: true, leads: listSaasLeads() });
}

export async function POST(req: NextRequest) {
  let body: {
    name?: string;
    restaurantName?: string;
    email?: string;
    whatsapp?: string;
    interestedPlan?: string;
    monthlyOrdersRange?: string;
    message?: string;
    sourcePath?: string;
    website?: string; // honeypot
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Dados inválidos.' },
      { status: 400 },
    );
  }

  // Silent honeypot drop for bots
  if (typeof body.website === 'string' && body.website.trim().length > 0) {
    return NextResponse.json({ ok: true });
  }

  if (isRateLimited(getClientIp(req))) {
    return NextResponse.json(
      {
        ok: false,
        error:
          'Muitas solicitações enviadas em sequência. Aguarde alguns minutos e tente novamente.',
      },
      { status: 429 },
    );
  }

  const result = createSaasLead({
    name: body.name ?? '',
    restaurantName: body.restaurantName ?? '',
    email: body.email ?? '',
    whatsapp: body.whatsapp ?? '',
    interestedPlan: body.interestedPlan,
    monthlyOrdersRange: body.monthlyOrdersRange,
    message: body.message,
    sourcePath: body.sourcePath,
  });

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: 400 },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      lead: result.lead,
      message:
        'Solicitação recebida com sucesso! Nossa equipe entrará em contato pelo WhatsApp em breve.',
    },
    { status: 201 },
  );
}

export async function PATCH(req: NextRequest) {
  const guard = requireSuperAdmin(req);
  if (!guard.ok) return guard.response;

  let body: { id?: string; status?: SaasLeadStatus };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Payload inválido.' },
      { status: 400 },
    );
  }

  if (!body.id || !body.status) {
    return NextResponse.json(
      { ok: false, error: 'Informe o ID do lead e o novo status.' },
      { status: 400 },
    );
  }

  const result = updateSaasLeadStatus(body.id, body.status);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: 400 },
    );
  }
  return NextResponse.json({ ok: true, lead: result.lead });
}

export async function DELETE(req: NextRequest) {
  const guard = requireSuperAdmin(req);
  if (!guard.ok) return guard.response;

  const id = req.nextUrl.searchParams.get('id') ?? '';
  if (!id) {
    return NextResponse.json(
      { ok: false, error: 'Informe o ID do lead.' },
      { status: 400 },
    );
  }
  const result = deleteSaasLead(id);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: 404 },
    );
  }
  return NextResponse.json({ ok: true });
}

import { NextRequest, NextResponse } from 'next/server';
import { getDeliveryStore, persistDeliveryStore } from '@/lib/server-store';
import { normalizePhoneDigits, phonesMatch } from '@/lib/crm-engine';
import { withTenantHandler } from '@/lib/tenant-request';
import type { Courier, CourierFeeMode, CourierStatus } from '@/types/delivery';

async function handleGET() {
  const db = getDeliveryStore();
  return NextResponse.json({ ok: true, couriers: db.couriers });
}

async function handlePOST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      action?: 'login_by_phone';
      name?: string;
      phone?: string;
      vehicle?: string;
      plate?: string;
      pixKey?: string;
      feeMode?: CourierFeeMode;
      feePerDelivery?: number;
      fixedDailyPay?: number;
    };
    const db = getDeliveryStore();

    if (body.action === 'login_by_phone') {
      const digits = normalizePhoneDigits(body.phone);
      if (digits.length < 8) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Informe um número de WhatsApp válido com DDD (mínimo 8 dígitos).',
          },
          { status: 400 },
        );
      }

      const activeMatch = db.couriers.find(
        (c) => c.active !== false && phonesMatch(c.phone, digits),
      );
      const anyMatch =
        activeMatch ?? db.couriers.find((c) => phonesMatch(c.phone, digits));

      if (!anyMatch) {
        return NextResponse.json(
          {
            ok: false,
            error: 'Nenhum entregador encontrado com este WhatsApp.',
          },
          { status: 404 },
        );
      }

      if (anyMatch.active === false) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Cadastro de entregador inativo. Fale com a gerência para reativar.',
          },
          { status: 403 },
        );
      }

      return NextResponse.json({
        ok: true,
        courier: anyMatch,
        couriers: db.couriers,
        orders: db.orders,
        courierSettlements: db.courierSettlements.filter(
          (s) => s.courierId === anyMatch.id,
        ),
      });
    }

    if (!body.name?.trim() || !body.phone?.trim()) {
      return NextResponse.json(
        { ok: false, error: 'Informe nome e telefone do entregador.' },
        { status: 400 },
      );
    }

    const feeMode: CourierFeeMode =
      body.feeMode === 'valor_fixo' ? 'valor_fixo' : 'taxa_entrega';

    const courier: Courier = {
      id: `cour-${Date.now()}`,
      name: body.name.trim(),
      phone: body.phone.trim(),
      vehicle: body.vehicle?.trim() || 'Moto 160cc',
      plate: body.plate?.trim().toUpperCase() || 'SEM-PLACA',
      status: 'disponivel',
      active: true,
      deliveriesToday: 0,
      pixKey: body.pixKey?.trim() || undefined,
      feeMode,
      feePerDelivery:
        typeof body.feePerDelivery === 'number' && body.feePerDelivery >= 0
          ? body.feePerDelivery
          : undefined,
      fixedDailyPay:
        typeof body.fixedDailyPay === 'number' && body.fixedDailyPay >= 0
          ? body.fixedDailyPay
          : undefined,
    };

    db.couriers = [courier, ...db.couriers];
    persistDeliveryStore();
    return NextResponse.json({ ok: true, courier }, { status: 201 });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Falha ao cadastrar entregador.' },
      { status: 400 },
    );
  }
}

async function handlePATCH(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      id: string;
      updates: {
        name?: string;
        phone?: string;
        vehicle?: string;
        plate?: string;
        status?: CourierStatus;
        active?: boolean;
        pixKey?: string;
        feeMode?: CourierFeeMode;
        feePerDelivery?: number;
        fixedDailyPay?: number;
      };
    };
    const db = getDeliveryStore();
    db.couriers = db.couriers.map((c) =>
      c.id === body.id ? { ...c, ...body.updates } : c,
    );
    persistDeliveryStore();
    return NextResponse.json({ ok: true, couriers: db.couriers });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Erro ao atualizar entregador.' },
      { status: 400 },
    );
  }
}

async function handleDELETE(request: NextRequest) {
  try {
    const url = new URL(request.url);
    let id = url.searchParams.get('id') ?? '';
    if (!id) {
      const body = (await request.json().catch(() => ({}))) as { id?: string };
      id = body.id ?? '';
    }

    if (!id.trim()) {
      return NextResponse.json(
        { ok: false, error: 'Informe o identificador do entregador.' },
        { status: 400 },
      );
    }

    const db = getDeliveryStore();
    const exists = db.couriers.some((c) => c.id === id);
    if (!exists) {
      return NextResponse.json(
        { ok: false, error: 'Entregador não encontrado.' },
        { status: 404 },
      );
    }

    db.couriers = db.couriers.filter((c) => c.id !== id);
    db.orders = db.orders.map((order) =>
      order.courierId === id ? { ...order, courierId: undefined } : order,
    );
    persistDeliveryStore();

    return NextResponse.json({ ok: true, couriers: db.couriers });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Erro ao excluir entregador.' },
      { status: 400 },
    );
  }
}

export const GET = withTenantHandler(handleGET);
export const POST = withTenantHandler(handlePOST);
export const PATCH = withTenantHandler(handlePATCH);
export const DELETE = withTenantHandler(handleDELETE);



import { NextRequest, NextResponse } from 'next/server';
import { geocodeAddressFree } from '@/lib/osm-routing';

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      address?: string;
      neighborhood?: string;
      city?: string;
      state?: string;
      cep?: string;
    };

    const cityLabel =
      body.city && body.state
        ? `${body.city.trim()} - ${body.state.trim().toUpperCase()}`
        : body.city?.trim() || '';

    const full = [
      body.address?.trim(),
      body.neighborhood?.trim(),
      cityLabel,
      'Brasil',
    ]
      .filter(Boolean)
      .join(', ');

    const latLng = await geocodeAddressFree(full, {
      street: body.address?.trim(),
      neighborhood: body.neighborhood?.trim(),
      city: body.city?.trim(),
      state: body.state?.trim().toUpperCase(),
      cep: body.cep?.trim(),
      allowCityCenterFallback: true,
    });

    if (!latLng) {
      return NextResponse.json(
        { ok: false, error: 'Não foi possível localizar o endereço no mapa.' },
        { status: 404 },
      );
    }

    return NextResponse.json({ ok: true, latLng });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Erro ao geocodificar endereço.' },
      { status: 400 },
    );
  }
}

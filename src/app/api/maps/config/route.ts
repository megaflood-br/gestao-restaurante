import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json({
    ok: true,
    provider: 'openstreetmap',
    free: true,
    hasKey: true,
    apiKey: '',
  });
}

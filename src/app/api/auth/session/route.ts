import { NextRequest, NextResponse } from 'next/server';
import {
  authenticateRequest,
  buildSessionPayloadResponse,
} from '@/lib/auth-server';

export async function GET(request: NextRequest) {
  const { user, freshToken } = authenticateRequest(request);
  return NextResponse.json(buildSessionPayloadResponse(user, freshToken), {
    headers: { 'Cache-Control': 'no-store' },
  });
}

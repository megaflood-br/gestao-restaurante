import { NextRequest, NextResponse } from 'next/server';
import {
  authenticateRequest,
  buildSessionPayloadResponse,
} from '@/lib/auth-server';
import { withTenantRequest } from '@/lib/tenant-request';

export async function GET(request: NextRequest) {
  return withTenantRequest(request, () => {
    const { user, freshToken } = authenticateRequest(request);
    return NextResponse.json(buildSessionPayloadResponse(user, freshToken), {
      headers: { 'Cache-Control': 'no-store' },
    });
  });
}

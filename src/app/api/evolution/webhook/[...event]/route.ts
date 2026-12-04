import { NextRequest } from 'next/server';
import {
  GET as baseGet,
  handleEvolutionWebhookPost,
} from '../route';

export async function GET() {
  return baseGet();
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ event?: string[] }> },
) {
  const { event } = await context.params;
  const forcedEvent = Array.isArray(event) ? event.join('_') : undefined;
  return handleEvolutionWebhookPost(request, forcedEvent);
}

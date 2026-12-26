import { NextRequest, NextResponse } from 'next/server';
import { verifySyncKey } from '@/lib/auth';
import { activeLogins } from '@/lib/db';
import { subscriptionLines } from '@/lib/voucher-rules';

/* The router fetches this to connect subscribers as soon as they join. */
export async function GET(request: NextRequest) {
  if (!verifySyncKey(request.headers.get('x-api-key'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return new NextResponse('#hotzone\n' + subscriptionLines(await activeLogins()), {
    headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' },
  });
}

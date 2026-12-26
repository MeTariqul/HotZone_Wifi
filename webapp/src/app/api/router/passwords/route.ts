import { NextRequest, NextResponse } from 'next/server';
import { verifySyncKey } from '@/lib/auth';
import { activeLogins } from '@/lib/db';
import { passwordLines } from '@/lib/voucher-rules';

/* The router fetches this to let each voucher holder join the Wi-Fi with their own password. */
export async function GET(request: NextRequest) {
  if (!verifySyncKey(request.headers.get('x-api-key'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  // the first line lets the router tell a real, empty list from an error page
  return new NextResponse('#hotzone\n' + passwordLines(await activeLogins()), {
    headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' },
  });
}

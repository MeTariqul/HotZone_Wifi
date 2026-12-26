import { NextRequest, NextResponse } from 'next/server';
import { getVoucher, tooManyTries, wrongTry } from '@/lib/db';
import { normalizeCode } from '@/lib/voucher-code';
import { planState } from '@/lib/voucher-rules';

/* A customer checks their own plan from anywhere. Read only: it uses nothing. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const code = normalizeCode(String(body.code || ''));
  const who = (request.headers.get('x-real-ip') || request.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();
  if (await tooManyTries(who)) {
    return NextResponse.json({ error: 'Too many wrong tries. Wait ten minutes.' }, { status: 429 });
  }
  const voucher = code ? await getVoucher(code) : undefined;
  if (!voucher) {
    await wrongTry(who);
    return NextResponse.json({ error: 'Code not found' }, { status: 404 });
  }
  return NextResponse.json(
    {
      plan: voucher.plan_id,
      download: voucher.download_kbps,
      upload: voucher.upload_kbps,
      ...planState(voucher, Math.floor(Date.now() / 1000)),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

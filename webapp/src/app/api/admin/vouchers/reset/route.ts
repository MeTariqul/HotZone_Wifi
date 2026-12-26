import { NextRequest, NextResponse } from 'next/server';
import { resetDevice, writeAudit } from '@/lib/db';

export async function POST(request: NextRequest) {
  const { code } = await request.json().catch(() => ({ code: '' }));
  if (!code || !(await resetDevice(String(code)))) {
    return NextResponse.json({ error: 'Voucher not found' }, { status: 404 });
  }
  await writeAudit('voucher.reset_device', `id=${String(code).split('@')[0]}`);
  return NextResponse.json({ success: true });
}

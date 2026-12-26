import { NextRequest, NextResponse } from 'next/server';
import { completePayment, listPendingPayments, rejectPayment, writeAudit } from '@/lib/db';

export async function GET() {
  try {
    return NextResponse.json({ payments: await listPendingPayments() });
  } catch {
    return NextResponse.json({ error: 'Failed to list payments' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { paymentId, action } = await request.json();
    if (!paymentId || (action !== 'approve' && action !== 'reject')) {
      return NextResponse.json({ error: 'paymentId and action are required' }, { status: 400 });
    }
    if (action === 'reject') {
      if (!(await rejectPayment(String(paymentId)))) return NextResponse.json({ error: 'Not waiting any more' }, { status: 409 });
      await writeAudit('payment.reject', `id=${paymentId}`);
      return NextResponse.json({ success: true });
    }
    const { voucher } = await completePayment(String(paymentId));
    await writeAudit('payment.approve', `id=${paymentId}`);
    return NextResponse.json({ success: true, code: voucher.code });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Failed';
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

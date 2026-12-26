import { NextRequest, NextResponse } from 'next/server';
import { completePayment, getPayment } from '@/lib/db';

export async function POST(request: NextRequest) {
  try {
    const { paymentId } = await request.json();

    if (!paymentId) {
      return NextResponse.json({ error: 'paymentId is required' }, { status: 400 });
    }

    // Anyone can reach this address, so it only issues what costs nothing. Paid orders wait for the owner.
    const payment = await getPayment(String(paymentId));
    if (!payment) {
      return NextResponse.json({ error: 'Payment not found' }, { status: 404 });
    }
    if (payment.amount_bdt > 0) {
      return NextResponse.json({ error: 'This order is waiting for approval' }, { status: 403 });
    }

    const result = await completePayment(payment.id);

    return NextResponse.json({
      success: true,
      voucher: {
        code: result.voucher.code,
        plan: result.voucher.plan_id,
        duration: result.voucher.duration_seconds,
        download: result.voucher.download_kbps,
        upload: result.voucher.upload_kbps,
      },
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Failed to generate voucher';
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

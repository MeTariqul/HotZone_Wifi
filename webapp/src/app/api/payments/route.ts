import { NextRequest, NextResponse } from 'next/server';
import { createPayment, getPayment, getPlan, trxUsed, validateDiscountCode } from '@/lib/db';

/* The buyer's page asks this until the owner has approved the order. The id is unguessable. */
export async function GET(request: NextRequest) {
  const payment = await getPayment(request.nextUrl.searchParams.get('id') || '');
  if (!payment) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
  return NextResponse.json(
    { status: payment.status, code: payment.status === 'completed' ? payment.voucher_code : null },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(request: NextRequest) {
  try {
    const { planId, discountCode, trx: rawTrx, phone: rawPhone, mac } = await request.json();
    const trx = String(rawTrx || '').replace(/\s/g, '').toUpperCase();
    const phone = String(rawPhone || '').replace(/\s/g, '');

    if (!planId) {
      return NextResponse.json({ error: 'planId is required' }, { status: 400 });
    }

    const plan = await getPlan(planId);
    if (!plan) {
      return NextResponse.json({ error: 'Plan not found' }, { status: 404 });
    }

    // checked before the discount code is counted as used
    const check = discountCode ? await validateDiscountCode(String(discountCode), planId) : null;
    if (check && !check.valid) {
      return NextResponse.json({ error: check.error || 'Invalid discount code' }, { status: 400 });
    }
    const due = check?.finalAmount ?? plan.price_bdt;
    if (due > 0) {
      if (!/^[A-Z0-9]{6,30}$/.test(trx) || !/^\+?[0-9]{7,15}$/.test(phone)) {
        return NextResponse.json({ error: 'Enter your phone number and the transaction ID of your payment' }, { status: 400 });
      }
      if (await trxUsed(trx)) {
        return NextResponse.json({ error: 'That transaction ID was already used' }, { status: 409 });
      }
    }

    const payment = await createPayment(planId, discountCode, due > 0 ? { trx, phone, mac } : { mac });

    return NextResponse.json({
      paymentId: payment.id,
      plan: plan.name,
      amount: payment.amount_bdt,
      originalAmount: payment.original_amount_bdt ?? plan.price_bdt,
      discountCode: payment.discount_code,
      status: 'pending',
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Internal server error';
    if (msg.includes('discount code')) {
      return NextResponse.json({ error: msg }, { status: 400 });
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

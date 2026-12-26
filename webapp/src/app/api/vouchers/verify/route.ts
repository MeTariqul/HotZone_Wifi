import { NextRequest, NextResponse } from 'next/server';
import { claimVoucher, getVoucher, tooManyTries, wrongTry } from '@/lib/db';
import { verifySyncKey } from '@/lib/auth';
import { decide, normalizeMac } from '@/lib/voucher-rules';
import { normalizeCode } from '@/lib/voucher-code';
import { DEVICE_COOKIE, deviceCookieOptions, issueDeviceId, isValidDeviceId } from '@/lib/device';

function devicePayload(voucher: {
  code: string;
  plan_id: string;
  duration_seconds: number;
  download_kbps: number;
  upload_kbps: number;
  used: number;
}) {
  return {
    valid: true,
    code: voucher.code,
    plan: voucher.plan_id,
    duration: voucher.duration_seconds,
    download: voucher.download_kbps,
    upload: voucher.upload_kbps,
    reused: voucher.used === 1,
  };
}

/*
 * The router sends its key and the device's MAC: that uses the voucher and ties it to the device.
 * A browser has no key: that just checks, without using anything.
 */
async function answer(request: NextRequest, raw: string, rawMac: unknown) {
  const code = normalizeCode(raw);
  if (!code) {
    return NextResponse.json({ valid: false, error: 'Invalid code format' }, { status: 400 });
  }
  const router = verifySyncKey(request.headers.get('x-api-key'));
  // all customers reach us through the router's one address, so count its tries per device
  const who = router && normalizeMac(rawMac) ? `mac:${normalizeMac(rawMac)}` : (request.headers.get('x-real-ip') || request.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();
  if (await tooManyTries(who)) {
    return NextResponse.json({ valid: false, error: 'Too many wrong tries. Wait ten minutes.' }, { status: 429 });
  }
  const voucher = await getVoucher(code);
  if (!voucher) {
    await wrongTry(who);
    return NextResponse.json({ valid: false, error: 'Voucher not found' }, { status: 404 });
  }

  const cookie = request.cookies.get(DEVICE_COOKIE)?.value;
  // only the router, which holds the sync key, can tie a voucher to a device
  const mac = router ? normalizeMac(rawMac) : null;
  const deviceId = isValidDeviceId(cookie) ? cookie : issueDeviceId();
  const result = mac
    ? await claimVoucher(code, { mac })
    : decide(voucher, { deviceId }, Math.floor(Date.now() / 1000));
  if (!result.ok) {
    return NextResponse.json({ valid: false, error: result.error }, { status: 403 });
  }

  const response = NextResponse.json(devicePayload({ ...voucher, duration_seconds: result.remaining }));
  response.cookies.set(DEVICE_COOKIE, deviceId, deviceCookieOptions());
  return response;
}

export async function GET(request: NextRequest) {
  return answer(request, request.nextUrl.searchParams.get('code') || '', null);
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  return answer(request, String(body.code || ''), body.mac);
}

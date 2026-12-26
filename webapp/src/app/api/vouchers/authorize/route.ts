import { normalizeMac } from '@/lib/voucher-rules';
import { NextRequest, NextResponse } from 'next/server';
import { authorizeClient } from '@/lib/router';
import { enqueueRouterCommand, claimVoucher, resolveRouterId, upsertDevice } from '@/lib/db';
import { DEVICE_COOKIE, deviceCookieOptions, issueDeviceId, isValidDeviceId } from '@/lib/device';
import { normalizeCode } from '@/lib/voucher-code';

export async function POST(request: NextRequest) {
  try {
    const { code, ip, mac } = await request.json();

    const normalized = normalizeCode(String(code || ''));
    if (!normalized || !ip) {
      return NextResponse.json({ error: 'code and ip are required' }, { status: 400 });
    }

    if (!normalizeMac(mac)) {
      return NextResponse.json({ error: 'Connect to the hotspot Wi-Fi and use its login page' }, { status: 400 });
    }

    const cookieId = request.cookies.get(DEVICE_COOKIE)?.value;
    const deviceId = isValidDeviceId(cookieId) ? cookieId : issueDeviceId();

    // Plan limits and remaining time come from the voucher row; the client cannot choose them.
    await upsertDevice(deviceId, { mac: mac || null, ip: String(ip) });
    const claim = await claimVoucher(normalized, { mac: mac || null, deviceId });
    if (!claim.ok) {
      return NextResponse.json({ error: claim.error }, { status: 403 });
    }
    const duration = claim.remaining;
    const download = claim.voucher.download_kbps;
    const upload = claim.voucher.upload_kbps;

    // Prefer direct call when ROUTER_URL is configured (LAN deployments).
    // Otherwise queue for the router daemon to execute on next poll.
    if (process.env.ROUTER_URL) {
      const result = await authorizeClient({
        code: normalized,
        ip,
        mac: mac || '',
        duration,
        download,
        upload,
      });
      const response = NextResponse.json(result);
      response.cookies.set(DEVICE_COOKIE, deviceId, deviceCookieOptions());
      return response;
    }

    const payload = JSON.stringify({
      code: normalized,
      ip,
      mac: mac || '',
      duration,
      download,
      upload,
    });
    const cmd = await enqueueRouterCommand('authorize', {
      code: normalized,
      ip,
      payload,
      routerId: await resolveRouterId(),
    });
    const response = NextResponse.json({
      success: true,
      queued: true,
      id: cmd.id,
      plan: claim.voucher.plan_id,
      duration,
      download,
      upload,
      message: 'Authorization queued for router',
    });
    response.cookies.set(DEVICE_COOKIE, deviceId, deviceCookieOptions());
    return response;
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Authorization failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

// One voucher, one device, and its time runs from the first use. No database here, so it can be tested.
export interface Usage {
  used: number;
  used_at: number | null;
  expires_at?: number | null;
  duration_seconds: number;
  used_by_mac: string | null;
  device_id: string | null;
}

export interface Device {
  mac?: string | null;
  deviceId?: string | null;
}

export type Decision = { ok: true; remaining: number; expiresAt: number } | { ok: false; error: string };

export function normalizeMac(mac: unknown): string | null {
  const m = String(mac || '').trim().toLowerCase();
  return /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(m) ? m : null;
}

export function decide(v: Usage, device: Device, now: number): Decision {
  const expiresAt = v.expires_at || (v.used && v.used_at ? v.used_at + v.duration_seconds : now + v.duration_seconds);
  if (expiresAt <= now) return { ok: false, error: 'This voucher has ended' };

  const mac = normalizeMac(device.mac);
  const bound = normalizeMac(v.used_by_mac);
  // the browser cookie recognises a phone again after its MAC address changed
  const sameBrowser = !!device.deviceId && device.deviceId === v.device_id;
  const other =
    !sameBrowser &&
    (mac
      ? !!bound && bound !== mac
      : device.deviceId
        ? !!v.device_id
        : !!(bound || v.device_id));
  if (other) return { ok: false, error: 'This voucher is in use on another device. Ask the owner to reset it.' };

  return { ok: true, remaining: expiresAt - now, expiresAt };
}

/* hostapd's password file: one line per voucher, tied to its device once used. */
export function passwordLines(rows: Array<{ code: string; used_by_mac: string | null }>): string {
  return rows
    .filter(r => /^[1-9][0-9]{5}@[0-9]{4}$/.test(r.code))
    .map(r => `keyid=${r.code.slice(0, 6)} ${normalizeMac(r.used_by_mac) || '00:00:00:00:00:00'} ${r.code}\n`)
    .join('');
}

/* "mac code" for devices that may be connected without typing; a running plan comes first. */
export function subscriptionLines(rows: Array<{ code: string; used_by_mac: string | null }>): string {
  return rows
    .filter(r => normalizeMac(r.used_by_mac) && /^[1-9][0-9]{5}@[0-9]{4}$/.test(r.code))
    .map(r => `${normalizeMac(r.used_by_mac)} ${r.code}\n`)
    .join('');
}

export function planState(v: Usage, now: number): { state: 'not started' | 'active' | 'ended'; remaining: number } {
  if (!v.used) return { state: 'not started', remaining: v.duration_seconds };
  const left = (v.expires_at || (v.used_at || 0) + v.duration_seconds) - now;
  return left > 0 ? { state: 'active', remaining: left } : { state: 'ended', remaining: 0 };
}

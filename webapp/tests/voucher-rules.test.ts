import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decide, passwordLines, planState, subscriptionLines } from '../src/lib/voucher-rules.ts';
import { generateLogin, normalizeCode } from '../src/lib/voucher-code.ts';

const A = 'aa:aa:aa:aa:aa:01', B = 'aa:aa:aa:aa:aa:02';
const fresh = { used: 0, used_at: null, expires_at: null, duration_seconds: 3600, used_by_mac: null, device_id: null };
const used = { ...fresh, used: 1, used_at: 1000, expires_at: 4600, used_by_mac: A, device_id: 'cookie-a' };

describe('decide', () => {
  it('starts the time at first use', () => {
    assert.deepEqual(decide(fresh, { mac: A }, 1000), { ok: true, remaining: 3600, expiresAt: 4600 });
  });
  it('gives only the time that is left, and nothing afterwards', () => {
    assert.equal((decide(used, { mac: A.toUpperCase() }, 2000) as { remaining: number }).remaining, 2600);
    assert.equal(decide(used, { mac: A }, 4600).ok, false);
  });
  it('refuses a second device, or an unnamed one', () => {
    assert.equal(decide(used, { mac: B }, 2000).ok, false);
    assert.equal(decide(used, { deviceId: 'cookie-b' }, 2000).ok, false);
    assert.equal(decide(used, {}, 2000).ok, false);
  });
  it('knows the same browser after its MAC changed', () => {
    assert.equal(decide(used, { mac: B, deviceId: 'cookie-a' }, 2000).ok, true);
  });
  it('counts old used vouchers from when they were used', () => {
    assert.equal(decide({ ...used, expires_at: null }, { mac: A }, 5000).ok, false);
  });
});

describe('ID@token', () => {
  it('has a 6-digit ID and a 4-digit token', () => {
    for (let i = 0; i < 100; i++) {
      const code = generateLogin();
      assert.match(code, /^[1-9]\d{5}@\d{4}$/);
      assert.equal(normalizeCode(code), code);
    }
  });
  it('becomes a Wi-Fi password, tied to its device once used', () => {
    assert.equal(
      passwordLines([{ code: '200001@3244', used_by_mac: null }, { code: '200002@1111', used_by_mac: A }, { code: 'T-ABCD-EFGH', used_by_mac: null }]),
      `keyid=200001 00:00:00:00:00:00 200001@3244\nkeyid=200002 ${A} 200002@1111\n`
    );
  });
});

describe('subscribers', () => {
  it('lists only vouchers tied to a device', () => {
    assert.equal(
      subscriptionLines([{ code: '200001@3244', used_by_mac: null }, { code: '200002@1111', used_by_mac: A.toUpperCase() }]),
      `${A} 200002@1111\n`
    );
  });
  it('reports the state of a plan', () => {
    assert.deepEqual(planState(fresh, 1000), { state: 'not started', remaining: 3600 });
    assert.deepEqual(planState(used, 2000), { state: 'active', remaining: 2600 });
    assert.deepEqual(planState(used, 9000), { state: 'ended', remaining: 0 });
  });
});

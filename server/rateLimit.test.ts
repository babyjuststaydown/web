import test from 'node:test';
import assert from 'node:assert/strict';
import type { Request } from 'express';
import { extractClientIp, SlidingWindowRateLimiter } from './rateLimit';

test('SlidingWindowRateLimiter enforces max attempts per window and resets after expiry', () => {
  const limiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxAttempts: 5 });
  const t0 = 1_700_000_000_000;

  for (let i = 0; i < 5; i++) {
    const res = limiter.check('203.0.113.10', t0 + i * 100);
    assert.equal(res.allowed, true);
    assert.equal(res.remaining, 4 - i);
  }

  const blocked = limiter.check('203.0.113.10', t0 + 1000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterSeconds >= 58 && blocked.retryAfterSeconds <= 60);

  // Separate IP stays independent
  const otherIp = limiter.check('198.51.100.7', t0 + 1000);
  assert.equal(otherIp.allowed, true);
  assert.equal(otherIp.remaining, 4);

  // After window elapses, attempts succeed again
  const afterWindow = limiter.check('203.0.113.10', t0 + 60_001);
  assert.equal(afterWindow.allowed, true);
});

test('extractClientIp prefers first X-Forwarded-For address and falls back to socket/req.ip', () => {
  const reqXff = {
    headers: { 'x-forwarded-for': '198.51.100.22, 10.0.0.5' },
    ip: '127.0.0.1',
  } as unknown as Request;
  assert.equal(extractClientIp(reqXff), '198.51.100.22');

  const reqFallback = {
    headers: {},
    ip: '192.0.2.44',
  } as unknown as Request;
  assert.equal(extractClientIp(reqFallback), '192.0.2.44');
});

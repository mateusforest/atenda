import {isIP} from 'node:net';

export function signupAddress(req, onVercel = process.env.VERCEL === '1') {
  const value = onVercel ? req.headers?.['x-vercel-forwarded-for'] : req.socket?.remoteAddress;
  return typeof value === 'string' && value.length <= 45 && isIP(value) ? value : '';
}

// Backstop for a single function instance. Regional enforcement lives at the edge.
export function createSignupLimit({limit = 24, capacity = 4096, now = Date.now} = {}) {
  const counts = new Map();
  const windowMs = 60_000;
  let window;
  return function retryAfter(address) {
    if (!address) return 0;
    const time = now();
    const current = Math.floor(time / windowMs);
    if (current !== window) {
      counts.clear();
      window = current;
    }
    const count = counts.get(address) || 0;
    if (count >= limit) return Math.ceil(((current + 1) * windowMs - time) / 1000);
    // Keep tracking known bursts; exhaustion must not lock out new customers.
    if (count || counts.size < capacity) counts.set(address, count + 1);
    return 0;
  };
}

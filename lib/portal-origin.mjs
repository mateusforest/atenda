// Browsers serialize Origin without a path. Non-browser clients may omit it.
export function samePortalOrigin(headers, required = false) {
  if (headers['sec-fetch-site'] === 'cross-site') return false;
  const origin = headers.origin;
  if (origin === undefined) return !required;
  const host = headers.host;
  if (typeof host !== 'string' || typeof origin !== 'string') return false;
  if (origin === 'https://' + host) return true;
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host) && origin === 'http://' + host;
}

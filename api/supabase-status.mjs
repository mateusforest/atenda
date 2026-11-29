import {list} from '@vercel/blob';

async function checkAuth(signal) {
  const {SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY} = process.env;
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) return 'unconfigured';
  const response = await fetch(new URL('/auth/v1/settings', SUPABASE_URL), {
    headers: {apikey: SUPABASE_PUBLISHABLE_KEY}, redirect: 'error', signal
  });
  return response.ok ? 'available' : 'unavailable';
}

async function checkStorage(signal) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return 'unconfigured';
  await list({prefix: 'empresas/', limit: 1, abortSignal: signal});
  return 'available';
}

async function probe(authCheck, storageCheck) {
  const signal = AbortSignal.timeout(7000);
  const [auth, storage] = await Promise.all([
    authCheck(signal).catch(() => 'unavailable'),
    storageCheck(signal).catch(() => 'unavailable')
  ]);
  return {
    connected: auth === 'available' && storage === 'available',
    auth: {provider: 'supabase', status: auth},
    storage: {provider: 'vercel-blob', status: storage}
  };
}

export function createStatusHandler({authCheck = checkAuth, storageCheck = checkStorage, now = Date.now} = {}) {
  let report, expires = 0, pending;
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return res.status(405).end();
    }
    if (!report || now() >= expires) {
      pending ??= probe(authCheck, storageCheck).then(result => {
        report = result;
        expires = now() + (result.connected ? 20_000 : 3_000);
      }).finally(() => { pending = undefined });
      await pending;
    }
    if (report.connected) {
      const seconds = Math.max(0, Math.floor((expires - now()) / 1000));
      res.setHeader('Vercel-CDN-Cache-Control', 'public, s-maxage=' + seconds);
    }
    return res.status(report.connected ? 200 : 503).json(report);
  };
}

export default createStatusHandler();

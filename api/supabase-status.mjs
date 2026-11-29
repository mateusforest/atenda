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

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).end();
  }

  const signal = AbortSignal.timeout(7000);
  const [auth, storage] = await Promise.all([
    checkAuth(signal).catch(() => 'unavailable'),
    checkStorage(signal).catch(() => 'unavailable')
  ]);
  const connected = auth === 'available' && storage === 'available';
  return res.status(connected ? 200 : 503).json({
    connected, auth: {provider: 'supabase', status: auth},
    storage: {provider: 'vercel-blob', status: storage}
  });
}

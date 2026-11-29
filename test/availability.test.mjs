import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import admin from '../api/admin.mjs';
import {createStatusHandler} from '../api/supabase-status.mjs';
import {createSignupLimit, signupAddress} from '../lib/signup-limit.mjs';

function response() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    status(code) { this.statusCode = code; return this },
    end(value) { if (value) this.body = JSON.parse(value) },
    json(value) { this.body = value }
  };
}

test('cadastro limita a origem por janela e preserva outras origens sob saturação', () => {
  let time = 1000;
  const check = createSignupLimit({limit: 1, capacity: 1, now: () => time});
  assert.equal(check('a'), 0);
  assert.equal(check('a'), 59);
  assert.equal(check('b'), 0);
  assert.equal(check('a'), 59);
  assert.equal(check(''), 0);
  time = 60000;
  assert.equal(check('b'), 0);
  assert.equal(check('b'), 60);
});

test('a origem vem do ambiente de execução e tem de conter um único IP válido', () => {
  const req = {headers: {'x-forwarded-for': '192.0.2.9', 'x-vercel-forwarded-for': '2001:db8::7'}, socket: {remoteAddress: '127.0.0.1'}};
  assert.equal(signupAddress(req, true), '2001:db8::7');
  assert.equal(signupAddress(req, false), '127.0.0.1');
  delete req.headers['x-vercel-forwarded-for'];
  assert.equal(signupAddress(req, true), '');
  req.headers['x-vercel-forwarded-for'] = '192.0.2.1, 192.0.2.2';
  assert.equal(signupAddress(req, true), '');
});

test('limite e regra de borda atingem apenas o POST de cadastro', async (t) => {
  const previousSecret = process.env.WA_BRIDGE_SECRET;
  process.env.WA_BRIDGE_SECRET = 'a'.repeat(64);
  t.after(() => {
    if (previousSecret === undefined) delete process.env.WA_BRIDGE_SECRET;
    else process.env.WA_BRIDGE_SECRET = previousSecret;
  });
  const rule = JSON.parse(await readFile(new URL('../ops/signup-firewall.json', import.meta.url)));
  assert.deepEqual(rule.conditionGroup, [{conditions: [
    {type: 'path', op: 'eq', value: '/api/admin'},
    {type: 'method', op: 'eq', value: 'POST'},
    {type: 'query', key: 'action', op: 'eq', value: 'signup'}
  ]}]);
  assert.equal(rule.action.mitigate.rateLimit.action, 'log');
  let attempts = 0;
  const options = {signupLimit: () => { attempts++; return 12 }};
  for (const [method, action, expected] of [['POST', 'signup', 429], ['GET', 'signup', 401], ['POST', 'delivery', 401], ['POST', 'visit', 401]]) {
    const res = response();
    await admin({url: '/api/admin?action=' + action, method, headers: {}}, res, options);
    assert.equal(res.statusCode, expected);
    assert.equal(res.headers['Retry-After'], expected === 429 ? '12' : undefined);
  }
  assert.equal(attempts, 1);
});

test('saúde agrupa sondagens concorrentes, limita o cache e detecta falha e recuperação', async () => {
  let time = 0, calls = 0, available = true;
  const handler = createStatusHandler({
    now: () => time,
    authCheck: async () => { calls++; return 'available' },
    storageCheck: async () => {
      calls++;
      if (!available) throw Error('offline');
      return 'available';
    }
  });
  async function request(method = 'GET') {
    const res = response();
    await handler({method}, res);
    return res;
  }
  const unsupported = await request('POST');
  assert.equal(unsupported.statusCode, 405);
  assert.equal(calls, 0);
  const [first, second] = await Promise.all([request(), request()]);
  assert.deepEqual(first.body, second.body);
  assert.equal(first.statusCode, 200);
  assert.equal(calls, 2);
  time = 18000;
  assert.equal((await request()).headers['Vercel-CDN-Cache-Control'], 'public, s-maxage=2');
  assert.equal(calls, 2);
  time = 20000;
  available = false;
  const down = await request();
  assert.equal(down.statusCode, 503);
  assert.equal(down.body.storage.status, 'unavailable');
  assert.equal(down.headers['Vercel-CDN-Cache-Control'], undefined);
  assert.equal(calls, 4);
  available = true;
  time = 22000;
  assert.equal((await request()).statusCode, 503);
  assert.equal(calls, 4);
  time = 23000;
  assert.equal((await request()).statusCode, 200);
  assert.equal(calls, 6);
});

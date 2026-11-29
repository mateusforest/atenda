// Run inside a disposable patched WA-AKG checkout with its runtime dependencies installed:
// node node_modules/tsx/dist/cli.mjs --test /path/to/gateway/verify-runtime.cjs
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const path = require('node:path');
const { test } = require('node:test');

const load = createRequire(path.resolve('package.json'));
assert.equal(load('./package.json').name, 'wa-akg', 'Run from the WA-AKG checkout');
process.env.DATABASE_URL = 'mysql://fixture:fixture@127.0.0.1:9/fixture';
process.env.AUTH_SECRET = 'disposable-test-secret-for-an-isolated-gateway';

const session = { id: 'db-session', sessionId: 'fixture-room', userId: 'fixture-owner' };
const events = [];
const rows = new Map();
const rooms = { to: room => ({ emit: (type, data) => events.push({ room, type, data }) }) };
const listeners = new Map();
const sent = [];
const jid = '000000000000@s.whatsapp.net';
const socket = {
  ev: { on: (type, fn) => listeners.set(type, fn) },
  sendMessage: async (to, payload) => {
    sent.push({ to, payload });
    return { key: { id: 'sent-' + sent.length, remoteJid: to, fromMe: true } };
  }
};

// Replace only storage, transport and delivery destinations. The QR route, access check,
// inbound store, outbound service, sharp and sticker encoders are the gateway's modules.
global.prisma = {
  user: { findUnique: async ({ where }) => ({ id: where.apiKey, role: 'USER' }), findMany: async () => [] },
  session: {
    findUnique: async ({ where }) => where.sessionId === session.sessionId ? session : null,
    findFirst: async ({ where }) => where.OR.some(key =>
      (key.sessionId === session.sessionId || key.id === session.id) &&
      (!key.userId || key.userId === session.userId)) ? session : null,
    update: async ({ where, data }) => {
      assert.equal(where.sessionId, session.sessionId);
      return Object.assign(session, data);
    }
  },
  botConfig: { findUnique: async () => null },
  sessionAccess: { findUnique: async () => null, findMany: async () => [] },
  webhook: { findMany: async () => [] },
  contact: { upsert: async ({ create }) => create },
  message: {
    findUnique: async ({ where }) => rows.get(where.sessionId_keyId.keyId),
    create: async ({ data }) => {
      assert.equal(data.sessionId, session.id);
      assert.ok(!rows.has(data.keyId));
      rows.set(data.keyId, data);
      return data;
    }
  }
};
let instance;
global.waManager = { getInstance: id => id === session.sessionId ? instance : undefined };
const { WhatsAppInstance } = load('./src/modules/whatsapp/instance.ts');
const { ChatService } = load('./src/modules/whatsapp/chat.service.ts');
const { bindSessionStore } = load('./src/modules/whatsapp/store/index.ts');
const { GET } = load('./src/app/api/sessions/[sessionId]/qr/route.ts');
const sharp = load('sharp');
instance = new WhatsAppInstance(session.sessionId, session.userId, rooms);
instance.socket = socket;

test('pairing event reaches only its room and QR route renders the expected matrix', async () => {
  const token = 'fixture-only,not-a-pairing-key';
  const requestQr = owner => GET(new Request('http://localhost/api/qr', { headers: { 'x-api-key': owner } }),
    { params: Promise.resolve({ sessionId: session.sessionId }) });
  assert.equal((await requestQr(session.userId)).status, 404);
  await instance.handleConnectionUpdate({ qr: token });
  assert.equal(session.status, 'SCAN_QR');
  assert.equal(session.qr, token);
  assert.deepEqual(events.at(-1), { room: session.sessionId, type: 'connection.update', data: { status: 'SCAN_QR', qr: token } });
  assert.equal((await requestQr('other-fixture-owner')).status, 403);
  const response = await requestQr(session.userId);
  assert.equal(response.status, 200);
  const { qr, base64 } = await response.json();
  assert.equal(qr, token);
  assert.match(base64, /^data:image\/png;base64,/);
  const image = Buffer.from(base64.split(',')[1], 'base64');
  const { data, info } = await sharp(image).greyscale().raw().toBuffer({ resolveWithObject: true });
  const matrix = load('qrcode').create(token).modules;
  const cell = info.width / (matrix.size + 8);
  assert.equal(info.width, info.height);
  assert.ok(Number.isInteger(cell));
  for (let y = 0; y < matrix.size; y++) {
    for (let x = 0; x < matrix.size; x++) {
      const pixel = Math.floor((y + 4.5) * cell) * info.width + Math.floor((x + 4.5) * cell);
      assert.equal(data[pixel * info.channels] < 128, Boolean(matrix.get(y, x)));
    }
  }
});

test('inbound text persists once on replay and outbound text goes to the session socket', async () => {
  bindSessionStore(socket, session.sessionId, rooms, null);
  const batch = { type: 'append', messages: [{
    key: { remoteJid: jid, id: 'incoming-fixture', fromMe: false },
    messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: 'Qual o preço?' }
  }] };
  await listeners.get('messages.upsert')(batch);
  await listeners.get('messages.upsert')(batch);
  assert.equal(rows.size, 1);
  assert.equal(rows.get('incoming-fixture').content, 'Qual o preço?');
  assert.ok(events.some(e => e.room === session.sessionId && e.type === 'message.update'));
  await ChatService.sendTextMessage(session.sessionId, jid, { text: 'Qual modelo?' });
  assert.deepEqual(sent.at(-1), { to: jid, payload: { text: 'Qual modelo?' } });
  await assert.rejects(ChatService.sendTextMessage('missing-session', jid, { text: 'fixture' }), /disconnected|not found/);
});

test('PNG, document and static and animated stickers reach the transport with valid bytes', async () => {
  const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#623b96' } }).png().toBuffer();
  async function send(buffer, type, mime, name) {
    await ChatService.sendMediaMessage(session.sessionId, jid, buffer, type, mime, name, 'Teste');
    assert.equal(sent.at(-1).to, jid);
    return sent.at(-1).payload;
  }
  const image = await send(png, 'image', 'image/png', 'fixture.png');
  assert.deepEqual(image.image, png);
  assert.equal(image.caption, 'Teste');
  const document = await send(Buffer.from('fixture'), 'document', 'text/plain', 'fixture.txt');
  assert.equal(document.document.toString(), 'fixture');
  assert.equal(document.fileName, 'fixture.txt');
  const still = await send(png, 'sticker', 'image/png', 'fixture.png');
  const stillInfo = await sharp(still.sticker).metadata();
  assert.equal(stillInfo.format, 'webp');
  assert.equal(stillInfo.width, 512);
  const clip = execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','testsrc2=size=64x48:rate=6',
    '-t','1','-c:v','mpeg4','-f','mp4','-movflags','frag_keyframe+empty_moov','pipe:1']);
  const video = await send(clip, 'video', 'video/mp4', 'fixture.mp4');
  assert.deepEqual(video.video, clip);
  const animated = await send(clip, 'sticker', 'video/mp4', 'fixture.mp4');
  const motionInfo = await sharp(animated.sticker, { animated: true }).metadata();
  assert.equal(motionInfo.format, 'webp');
  assert.ok(motionInfo.pages > 1);
});

test('inbound encrypted image is decrypted and linked to the conversation', async t => {
  const fs = require('node:fs/promises');
  const id = require('node:crypto').randomUUID();
  const png = await sharp({ create: { width: 37, height: 23, channels: 3, background: 'orange' } }).png().toBuffer();
  const { encryptedStream } = load('@whiskeysockets/baileys');
  const fixture = await encryptedStream(png, 'image');
  t.after(() => fs.rm(fixture.encFilePath, { force: true }));
  const ciphertext = await fs.readFile(fixture.encFilePath);
  const url = 'https://media.invalid/fixture';
  t.mock.method(globalThis, 'fetch', async target => {
    assert.equal(String(target), url);
    return new Response(ciphertext);
  });
  const filename = session.sessionId + '-' + id + '.png';
  const savedPath = path.resolve('data/media', filename);
  t.after(() => fs.rm(savedPath, { force: true }));
  bindSessionStore(socket, session.sessionId, rooms, null);
  await listeners.get('messages.upsert')({ type: 'append', messages: [{
    key: { remoteJid: jid, id, fromMe: false }, messageTimestamp: Math.floor(Date.now() / 1000),
    message: { imageMessage: { url, mediaKey: fixture.mediaKey, fileLength: png.length,
      mimetype: 'image/png', caption: 'Foto do modelo' } }
  }] });
  const saved = rows.get(id);
  assert.equal(saved.sessionId, session.id);
  assert.equal(saved.content, 'Foto do modelo');
  assert.equal(saved.mediaUrl, '/api/media/' + filename);
  assert.deepEqual(await fs.readFile(savedPath), png);
});

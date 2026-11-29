import {createHash} from 'node:crypto';
import {fault} from './wa-transport.mjs';

const leaked = 'Essa senha já apareceu em um vazamento. Escolha uma senha diferente e exclusiva para a Atenda.';
const unavailable = () => fault(503, 'Não foi possível verificar a segurança da nova senha agora. Tente novamente em instantes.');

export async function checkNewPassword(password, request = fetch) {
  if (typeof password !== 'string') throw fault(400, 'Informe a nova senha.');
  if (Buffer.byteLength(password, 'utf8') > 72)
    throw fault(400, 'A senha ultrapassou o limite de 72 bytes. Acentos e emojis podem ocupar mais de um byte.');
  if (Array.from(password).length < 8) throw fault(400, 'Use pelo menos 8 caracteres.');
  // SHA-1 is the range lookup format. Only the prefix leaves the server.
  const digest = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
  const prefix = digest.slice(0, 5);
  let found = false, hasEntries = false;
  try {
    const response = await request('https://api.pwnedpasswords.com/range/' + prefix, {
      headers: {'Add-Padding': 'true', 'User-Agent': 'Atenda-Password-Check'},
      redirect: 'error', signal: AbortSignal.timeout(4500)
    });
    if (!response.ok || !response.body) throw unavailable();
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > 512 * 1024) throw unavailable();
      chunks.push(chunk);
    }
    for (const line of Buffer.concat(chunks).toString('ascii').trimEnd().split(/\r?\n/)) {
      const match = /^([\dA-F]{35}):(\d{1,15})$/i.exec(line);
      if (!match) throw unavailable();
      const real = Number(match[2]) > 0;
      if (real) hasEntries = true;
      if (real && match[1].toUpperCase() === digest.slice(5)) found = true;
    }
  } catch {
    throw unavailable();
  }
  if (!hasEntries) throw unavailable();
  if (found) throw fault(422, leaked);
}

export function passwordError(result, fallback) {
  const code = result?.error_code || result?.code;
  const reasons = result?.weak_password?.reasons;
  if (code === 'weak_password' || Array.isArray(reasons))
    return fault(422, Array.isArray(reasons) && reasons.includes('pwned') ? leaked : 'Escolha uma senha mais forte.');
  if (code === 'same_password') return fault(422, 'Escolha uma senha diferente da atual.');
  return fallback;
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {checkNewPassword} from '../lib/password-safety.mjs';
import admin from '../api/admin.mjs';

const password = 'somente no teste de unidade';
const digest = createHash('sha1').update(password).digest('hex').toUpperCase();
const otherSuffix = '0'.repeat(35);
const range = count => new Response(otherSuffix + ':3\r\n' + digest.slice(5) + ':' + count + '\r\n');

test('consulta envia apenas cinco caracteres e ignora entradas de preenchimento', async () => {
  await checkNewPassword(password, async (url, options) => {
    assert.equal(url, 'https://api.pwnedpasswords.com/range/' + digest.slice(0, 5));
    assert.equal(options.headers['Add-Padding'], 'true');
    assert.equal(options.body, undefined);
    return range(0);
  });
  await assert.rejects(checkNewPassword(password, async () => range(1)), {status:422});
});

test('impede alteração quando a consulta está indisponível ou a resposta é inválida', async () => {
  for (const result of [new Response(null,{status:503}), new Response(''), new Response('HTML'), new Response(otherSuffix+':0'), new Response('X'.repeat(524289))]) {
    await assert.rejects(checkNewPassword(password, async()=>result), {status:503});
  }
  await assert.rejects(checkNewPassword('curta', async()=>assert.fail('consulta inesperada')), {status:400});
});

test('aceita até 72 bytes e exige oito caracteres completos antes de consultar', async () => {
  await checkNewPassword('é'.repeat(36), async()=>range(0));
  for (const value of ['é'.repeat(36)+'a','🌻'.repeat(7)])
    await assert.rejects(checkNewPassword(value, async()=>assert.fail('consulta inesperada')), {status:400});
});

test('cadastro e troca autenticada validam antes de gravar e preservam a identidade da sessão', async t => {
  const original=process.env.SUPABASE_URL, originalUrl=process.env.ATENDA_PUBLIC_URL;
  process.env.SUPABASE_URL='https://auth.example.test';
  process.env.ATENDA_PUBLIC_URL='https://portal.example.test';
  t.after(()=>{
    for (const [key,value] of [['SUPABASE_URL',original],['ATENDA_PUBLIC_URL',originalUrl]])
      if(value===undefined)delete process.env[key];else process.env[key]=value;
  });
  let count=1, updates=0, signups=0, consultations=0, validSession=true;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    if(String(url).startsWith('https://api.pwnedpasswords.com/range/')){consultations++;return range(count)}
    const path=new URL(url).pathname;
    if(path==='/auth/v1/signup'){
      signups++;
      return Response.json({accepted:true});
    }
    assert.equal(path,'/auth/v1/user');
    assert.equal(options.headers.Authorization,'Bearer sessao-do-formulario');
    if(options.method==='PUT'){
      assert.deepEqual(JSON.parse(options.body),{password});updates++;
      return Response.json({id:'123'});
    }
    return validSession?Response.json({id:'11111111-1111-1111-1111-111111111111',email_confirmed_at:'2026-01-01'}):new Response(null,{status:401});
  });
  async function run(action,authenticated=false){
    const res={setHeader(){},end(body){this.body=JSON.parse(body)}};
    await admin({url:'/api/admin?action='+action,method:'POST',headers:authenticated?{authorization:'Bearer sessao-do-formulario'}:{},body:{email:'exemplo@example.test',password}},res);
    return res;
  }
  assert.equal((await run('change-password')).statusCode,401);
  validSession=false;
  assert.equal((await run('change-password',true)).statusCode,401);
  assert.equal(consultations,0);
  validSession=true;
  for(const action of ['change-password','signup'])assert.equal((await run(action,true)).statusCode,422);
  assert.deepEqual([signups,updates],[0,0]);
  count=0;
  for(const action of ['change-password','signup'])assert.equal((await run(action,true)).statusCode,200);
  assert.deepEqual([signups,updates],[1,1]);
});

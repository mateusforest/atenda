import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {deviceSession} from '../lib/device-session.mjs';

function deviceTest(){
  const secret=randomBytes(32),tickets=new Map(),host='portal.example',origin='https://'+host;
  const issue=id=>{const t=randomUUID();tickets.set(t,id);return t};
  let jar='';
  const auth=async(path,body)=>{
    if(path.startsWith('logout'))return {};
    const id=tickets.get(body.refresh_token);
    if(!id)throw Object.assign(Error('Expirado'),{status:401});
    tickets.delete(body.refresh_token);
    return {access_token:'access-'+id,refresh_token:issue(id),user:{id,email:id+'@example.test',email_confirmed_at:'now'}};
  };
  async function call(body,overrides={}){
    return deviceSession({method:'POST',headers:{host,origin,'content-type':'application/json','x-atenda-device':'1',cookie:jar,...overrides}},
      {setHeader:(name,value)=>{assert.equal(name,'Set-Cookie');assert.match(value,/HttpOnly; Secure; SameSite=Lax/);jar=value.split(';')[0]}},body,{secret:()=>secret,auth});
  }
  return {issue,call,get jar(){return jar}};
}
test('o cookie restaura a conta ativa, alterna duas identidades e Sair elimina as duas',async()=>{
  const d=deviceTest(),a=randomUUID(),b=randomUUID(),token=d.issue(a);
  const start=await d.call({op:'start',id:a,refresh:token});
  assert.equal(start.refresh_token,undefined);assert.ok(!d.jar.includes(token));
  await d.call({op:'add',id:b,refresh:d.issue(b),group:start.group});
  assert.equal((await d.call({op:'restore',group:start.group})).id,b);
  assert.equal((await d.call({op:'restore',group:start.group,id:a})).id,a);
  await d.call({op:'restore',id:b,group:start.group,activate:false});
  assert.equal((await d.call({op:'restore',group:start.group})).id,a);
  await d.call({op:'forget',group:start.group});
  await assert.rejects(d.call({op:'restore',group:start.group}),{status:401});
});
test('outro navegador, uma conta fora do grupo e pedidos de outra origem não usam a sessão',async()=>{
  const d=deviceTest(),a=randomUUID(),b=randomUUID(),{group}=await d.call({op:'start',id:a,refresh:d.issue(a)});
  await assert.rejects(d.call({op:'restore',group},{cookie:''}),{status:401});
  await assert.rejects(d.call({op:'restore',group,id:b}),{status:401});
  await assert.rejects(d.call({op:'restore',group},{origin:'https://other.example'}),{status:403});
  await assert.rejects(d.call({op:'restore',group},{'x-atenda-device':''}),{status:403});
  await assert.rejects(d.call({op:'add',group,id:b,refresh:d.issue(a)}),{status:401});
  assert.equal((await d.call({op:'restore',group})).ids.length,1);
});

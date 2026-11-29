import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {financialNotices} from '../gateway/finance-notices.mjs';
import {financeResource,issuerEvent,dispatchCheck} from '../lib/finance-notices.mjs';
import {models} from '../dist/agent-models.mjs';
const A={id:'01234567-abcd-4321-9999-0123456789ab',email:'a@example.test',email_confirmed_at:'now'};
const B={...A,id:'11234567-abcd-4321-9999-0123456789ab',email:'b@example.test'};
const dot='21234567-abcd-4321-9999-0123456789ab';
const due=Date.parse('2027-01-15T12:00:00Z');
const bill={tipo:'boleto.emitido',referencia:'B42',telefone:'+5511999990000',vencimento:'2027-01-15',url:'https://issuer.example/b/42'};
const paid={tipo:'pagamento.confirmado',referencia:'B42'};
function rig(opts={}){
  let now=due-86400000;
  const db=opts.db||new DatabaseSync(':memory:'),sent=[];
  const queue=financialNotices({db,clock:()=>now,check:async()=>({allowed:true}),
    resolve:async(owner,channel)=>owner.id+'/'+(channel||'principal'),
    gateway:async(path,body)=>{sent.push([decodeURIComponent(path),body.message.text]);return {key:{id:'receipt'}}},...opts});
  const event=(e,owner=A)=>queue.receive(owner,e,'emissor');
  return {db,queue,sent,event,advance:()=>{now=due},retry:()=>{now+=60001}};
}
test('dois remetentes, duas empresas e referência repetida; a baixa cancela só o lembrete da empresa que recebeu',async()=>{
  const r=rig();
  assert.equal(r.event(bill).result,'desativado');
  r.queue.configure(A,{enabled:true,channel:dot});r.queue.configure(B,{enabled:true,channel:''});
  r.event(bill);r.event(bill,B);assert.equal(r.event(bill).result,'ja_registrado');
  assert.throws(()=>r.event({...bill,telefone:'+5511999990011'}),{status:409});
  r.event({...bill,tipo:'cobranca.vencimento'});await r.queue.tick();
  assert.equal(r.sent.length,2);assert.ok(r.sent[0][0].includes(A.id+'/'+dot));assert.ok(r.sent[1][0].includes(B.id+'/principal'));
  r.event(paid);r.advance();await Promise.all([r.queue.tick(),r.queue.tick()]);
  assert.equal(r.sent.length,3);assert.ok(r.sent[2][0].includes(B.id));assert.match(r.sent[2][1],/15\/01\/2027/);
  assert.equal(r.queue.settings(A).counts.cancelled,1);
});
test('baixa antes de emitir e nota posterior ao pagamento',async()=>{
  const r=rig();r.queue.configure(A,{enabled:true,channel:''});r.event(paid);assert.equal(r.event(bill).result,'encerrada');
  const nota={...bill,tipo:'nota.emitida',documento:'NF01'};
  r.event(nota);r.event(nota);await r.queue.tick();assert.equal(r.sent.length,1);assert.match(r.sent[0][1],/nota fiscal/);
});
test('baixa recebida enquanto a consulta pré-envio aguarda cancela o lembrete',async()=>{
  let onCheck=()=>{};const r=rig({check:async()=>{onCheck();return {allowed:true}}});
  r.queue.configure(A,{enabled:true,channel:''});r.event(bill);await r.queue.tick();
  onCheck=()=>r.event(paid);r.advance();await r.queue.tick();assert.equal(r.sent.length,1);
});
test('Financeiro offline aguarda reconexão; resposta perdida após envio não duplica após reinício',async()=>{
  let online=false,calls=0;const r=rig({resolve:async(_,id)=>{assert.equal(id,dot);return online?'financeiro':null},gateway:async()=>{calls++;throw Error('lost ack')}});
  r.queue.configure(A,{enabled:true,channel:dot});r.event(bill);await r.queue.tick();assert.equal(calls,0);
  online=true;r.retry();await r.queue.tick();assert.equal(calls,1);
  const again=rig({db:r.db});await again.queue.tick();assert.equal(again.sent.length,0);assert.equal(again.queue.settings(A).counts.unconfirmed,1);
});
test('configuração, chave rotativa e origem do emissor estão isoladas por empresa',async()=>{
  const docs=new Map(),calls=[];
  const deps={read:async p=>docs.get(p),store:async(p,state)=>docs.set(p,{state,rev:'v'}),
    relay:async cmd=>{calls.push(cmd);return {state:'connected'}},terms:async()=>({state:{team:[]}})};
  await assert.rejects(financeResource(B,'POST',{op:'settings',enabled:true,channel:dot},deps),{status:409});
  const {token}=await financeResource(A,'POST',{op:'key'},deps);
  await issuerEvent('Bearer '+token,{...bill,owner:B},deps);
  assert.equal(calls.at(-1).owner.id,A.id);assert.equal(calls.at(-1).source,'emissor');
  assert.ok(!JSON.stringify([...docs.values()]).includes(token.split('.')[1]));
  await assert.rejects(issuerEvent('Bearer '+token.replace(A.id,B.id),bill,deps),{status:401});
  await financeResource(A,'POST',{op:'key'},deps);await assert.rejects(issuerEvent('Bearer '+token,bill,deps),{status:401});
});
test('pagamento do painel marcado Pago bloqueia o lembrete do trabalhador e ainda permite a nota',async()=>{
  const row={section:'payments',id:dot,date:'2027-01-15',related:'client',status:'Pendente'};
  const deps={read:async path=>{assert.ok(path.startsWith('empresas/'+A.id+'/'));return {state:{records:[row,{id:'client',section:'clients',contact:bill.telefone}]}}},
    terms:async()=>({state:{team:[{model:models.findIndex(m=>m.key==='financeiro'),id:dot,licensed:true}]}})};
  const r=rig({check:v=>dispatchCheck(v,deps)});r.queue.configure(A,{enabled:true,channel:dot});
  deps.relay=async cmd=>r.queue.receive(cmd.owner,cmd.event,cmd.source);
  const form={op:'document',ref:dot,tipo:bill.tipo,url:bill.url};
  await financeResource(A,'POST',form,deps);await r.queue.tick();row.status='Pago';
  r.advance();await r.queue.tick();assert.equal(r.sent.length,1);assert.equal(r.queue.settings(A).counts.cancelled,1);
  await financeResource(A,'POST',{...form,tipo:'nota.emitida',documento:'NF01'},deps);await r.queue.tick();assert.equal(r.sent.length,2);
});

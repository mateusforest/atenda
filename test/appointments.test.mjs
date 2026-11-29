import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {appointments} from '../gateway/appointments.mjs';
import {automaticAgent} from '../gateway/automatic.mjs';
import {receiver} from '../gateway/receiver.mjs';
import {agendaResource,agendaAllowed} from '../lib/appointments.mjs';
import {models} from '../dist/agent-models.mjs';
const day=86400000,t0=Date.parse('2027-01-10T15:00:00Z');
const owner={id:randomUUID(),email:'a@example.test',email_confirmed_at:'now'};
const other={...owner,id:randomUUID(),email:'b@example.test'};
const jid='5511999990000@s.whatsapp.net',otherJid='5511999990001@s.whatsapp.net',dot=randomUUID();
function rig(options={}){
  const db=options.db||new DatabaseSync(':memory:'),sent=[];
  let time=t0;
  const gateway=async(path,body)=>{sent.push([decodeURIComponent(path),body.message.text]);return {key:{id:'ack'}}};
  const a=appointments({db,now:()=>time,resolve:async(o,c)=>o.id+'/'+(c||'principal'),gateway,allowed:async()=>true,...options});
  a.configure(owner,{enabled:true,channel:dot});
  const change=(op,code,extra={})=>a.mutate(owner,{op,code,request:randomUUID(),...extra},op==='book'?jid:'','');
  const offer=(days,title='Consulta')=>change('offer',undefined,{title,start:t0+days*day}).code;
  const incoming=(text,extra={})=>a.reception({owner,channel:'',session:'recepcao',request:randomUUID(),jid,text,...extra});
  return {a,db,sent,change,offer,incoming,time:n=>time=n};
}
test('recepção reserva no principal; confirmação e um único lembrete da remarcação pelo Dot escolhido',async()=>{
  const r=rig(),first=r.offer(3),second=r.offer(5);
  assert.match((await r.incoming('Quero fazer uma reserva')).text,new RegExp(first));
  const input={request:randomUUID()};
  await r.incoming('AGENDAR '+first,input);await r.incoming('AGENDAR '+first,input);await r.a.tick();
  assert.equal(r.sent.length,1);assert.ok(r.sent[0][0].includes(dot));assert.match(r.sent[0][1],/confirmada/);
  await r.incoming('REMARCAR '+first+' '+second);await r.a.tick();assert.match(r.sent[1][1],new RegExp('remarcada.*'+second));
  r.time(t0+2*day);await r.a.tick();assert.equal(r.sent.length,2);
  r.time(t0+4*day);await Promise.all([r.a.tick(),r.a.tick()]);assert.equal(r.sent.length,3);assert.match(r.sent[2][1],new RegExp('Lembrete.*'+second));
});
test('cancelamento durante a verificação final da fila bloqueia o lembrete; menos de 24h gera apenas confirmação',async()=>{
  let before=()=>{};const r=rig({allowed:async()=>{before();return true}});r.a.configure(owner,{enabled:true,channel:''});
  const ref=r.offer(2);r.change('book',ref);await r.a.tick();r.time(t0+day);
  before=()=>{r.change('cancel',ref);before=()=>{}};await r.a.tick();await r.a.tick();
  assert.equal(r.sent.length,2);assert.match(r.sent[1][1],/cancelada/);assert.ok(r.sent[1][0].includes('principal'));
  const soon=r.offer(1.2);r.change('book',soon);await r.a.tick();await r.a.tick();
  assert.equal(r.sent.filter(x=>x[1].includes('Lembrete')).length,0);
});
test('horário e revisão pertencem à empresa e apenas o titular pode mudar sua reserva pelo WhatsApp',async()=>{
  const r=rig(),ref=r.offer(4);await Promise.all([r.incoming('RESERVAR '+ref),r.incoming('RESERVAR '+ref,{jid:otherJid})]);
  assert.deepEqual(r.a.list(other).slots,[]);
  assert.match((await r.incoming('CANCELAR '+ref,{jid:otherJid})).text,/Nenhuma reserva sua/);
  assert.throws(()=>r.a.mutate(other,{op:'cancel',code:ref,request:randomUUID()}),{status:409});
  assert.throws(()=>r.change('cancel',ref,{rev:1}),{status:409});
  assert.equal(r.a.list(owner).slots[0].booked,true);
});
test('indisponibilidade não troca remetente e perda de confirmação não duplica depois de reiniciar',async()=>{
  let online=false,attempts=0;
  const r=rig({resolve:async(_,c)=>{assert.equal(c,dot);return online?'agenda':null},gateway:async()=>{attempts++;throw Error('timeout')}});
  const s=r.offer(3);r.change('book',s);await r.a.tick();assert.equal(attempts,0);
  online=true;r.time(t0+60001);await r.a.tick();assert.equal(attempts,1);
  const next=rig({db:r.db});next.time(t0+120000);await next.a.tick();assert.equal(next.sent.length,0);
});
test('API valida o modelo dedicado e obtém a empresa da sessão',async()=>{
  const calls=[],deps={terms:async id=>({state:{team:id===owner.id?[{id:dot,model:models.findIndex(m=>m.key==='reservas'),licensed:true}]:[]}}),
    relay:async cmd=>{calls.push(cmd);return {state:'connected'}}};
  await assert.rejects(agendaResource(other,'POST',{op:'settings',channel:dot,enabled:true,owner},deps),{status:409});
  await agendaResource(owner,'POST',{op:'settings',enabled:true,channel:dot},deps);
  assert.equal(calls.at(-1).owner.id,owner.id);assert.equal(await agendaAllowed(other.id,dot,deps.terms),false);
});
test('entrada normal do atendimento respeita Com equipe e faz uma única reserva após retomar o Luna',async()=>{
  const r=rig(),ref=r.offer(3),rows=[],sessionId='recepcao';
  const gateway=async(path)=>path==='sessions'?[{sessionId,status:'CONNECTED'}]:path.includes('inbox=waiting')?{chats:[{jid,time:Date.now()+2000}]}:rows;
  const auto=automaticAgent({db:r.db,sessionId,gateway,execute:c=>exec(c),reception:c=>r.a.reception({...c,session:sessionId,channel:''}),draft:async()=>{throw Error('draft inesperado')}});
  const exec=receiver({db:r.db,sessionId,session:sessionId,ownerEmail:owner.email,automatic:auto,gateway});
  auto.configure({owner,agent:randomUUID(),mode:'enable',revision:'',profile:{name:'Luna',goal:'Agendar',greeting:'Olá'}});
  function receive(content){rows.push({keyId:randomUUID(),fromMe:false,type:'TEXT',content,timestamp:Date.now()+2000})}
  receive('Quero falar com a equipe');await auto.tick();receive('AGENDAR '+ref);await auto.tick();assert.equal(r.a.list(owner).slots[0].booked,false);
  await exec({op:'release',owner,jid,messageId:rows.at(-1).keyId});await auto.tick();
  receive('AGENDAR '+ref);await auto.tick();await auto.tick();await r.a.tick();
  assert.equal(r.sent.length,1);assert.equal(r.a.list(owner).slots[0].booked,true);
});

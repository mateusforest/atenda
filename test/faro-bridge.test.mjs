import assert from 'node:assert/strict';
import {test} from 'node:test';
import {faroDesk,reportToFaro} from '../lib/faro.mjs';
import {persistService} from '../lib/whatsapp-crm.mjs';

const id='11111111-2222-4333-8444-555555555555',other='99999999-2222-4333-8444-555555555555';
const env={FARO_INTAKE_KEY:'k'.repeat(48),FARO_DESKS:JSON.stringify({[id.toUpperCase()]:'Atenda'})};
const owner={id,email:'dono@example.com'};
const event=(extra={})=>({session:'empresa-'+id,jid:'5554999990000@s.whatsapp.net',day:'2026-12-04',time:Date.parse('2026-12-04T12:00:00Z'),
  contactName:'Maria',summary:'Quero um orçamento para 3 atendentes',withTeam:true,...extra});
const panel=()=>{const state={records:[]};return {state,update:async(_,change)=>{change(state)}}};

test('só a empresa listada tem mesa no Faro, e só com chave configurada',()=>{
  assert.equal(faroDesk(id,env),'Atenda');
  assert.equal(faroDesk(other,env),null);
  assert.equal(faroDesk(id,{...env,FARO_INTAKE_KEY:'curta'}),null);
  assert.equal(faroDesk(id,{FARO_INTAKE_KEY:env.FARO_INTAKE_KEY,FARO_DESKS:'x'}),null);
});

test('o envio leva nome, telefone e pedido, e não segue redirecionamento',async()=>{
  let sent;
  const ok=await reportToFaro('Atenda',{name:'Maria',contact:'+5554999990000',signal:'Quero um orçamento'},env,async(url,init)=>{sent={url,init};return new Response('{}',{status:201})});
  assert.equal(ok,true);
  assert.equal(sent.url,'https://www.groupmf.com.br/api/faro/intake');
  assert.equal(sent.init.redirect,'error');
  const body=JSON.parse(sent.init.body);
  assert.equal(body.company,'Atenda');
  assert.deepEqual(body.leads.map(l=>[l.name,l.contact,l.signal]),[['Maria','+5554999990000','Quero um orçamento']]);
  assert.equal(await reportToFaro('Atenda',{name:'Maria',contact:'+55'},env,async()=>{throw Error('fora do ar')}),false);
  assert.equal(await reportToFaro('Atenda',{name:'Maria',contact:''},env,()=>assert.fail('enviou sem contato')),false);
});

test('conversa passada para a equipe vai ao Faro uma vez só',async()=>{
  const {state,update}=panel();const calls=[];
  const report=async(desk,lead)=>{calls.push([desk,lead.name,lead.contact,lead.signal]);return true};
  await persistService(owner,event(),{update,report,env});
  await persistService(owner,event({time:event().time+60000}),{update,report,env});
  assert.deepEqual(calls,[['Atenda','Maria','+5554999990000','Quero um orçamento para 3 atendentes']]);
  assert.ok(state.records.find(r=>r.section==='leads').faroSentAt);
});

test('conversa ainda com o Dot, ou de outra empresa, não sai do Atenda',async()=>{
  const report=()=>assert.fail('enviou');
  await persistService(owner,event({withTeam:false}),{...panel(),report,env});
  await persistService({id:other,email:'x@example.com'},event({session:'empresa-'+other}),{...panel(),report,env});
  await persistService(owner,event(),{...panel(),report,env:{}});
});

test('se o Faro não responder, tenta de novo no próximo evento',async()=>{
  const {state,update}=panel();let tries=0;
  const report=async()=>++tries>1;
  await persistService(owner,event(),{update,report,env});
  assert.equal(state.records.find(r=>r.section==='leads').faroSentAt,undefined);
  await persistService(owner,event({time:event().time+60000}),{update,report,env});
  assert.equal(tries,2);
  assert.ok(state.records.find(r=>r.section==='leads').faroSentAt);
});

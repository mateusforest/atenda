import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {spaceResource} from '../lib/portal-spaces.mjs';
import {officeResource,officeReply} from '../lib/office-publication.mjs';
import {automaticAgent} from '../gateway/automatic.mjs';
import {receiver} from '../gateway/receiver.mjs';
import {models} from '../dist/agent-models.mjs';

function storage(){
  const data=new Map();
  return {read:async path=>structuredClone(data.get(path)),store:async(path,state,revision)=>{
    if((data.get(path)?.rev||'')!==revision)throw Object.assign(Error('Conflito'),{status:409});
    const rev=randomUUID();data.set(path,{state:structuredClone(state),rev});return rev;
  }};
}
const user=name=>({id:randomUUID(),email:name+'@example.test',email_confirmed_at:'confirmed'});
test('espaços isolam duas contas, migram sem duplicar e revogam a escrita compartilhada',async()=>{
  const db=storage(),alice=user('alice'),bob=user('bob');
  const resource=(who,scope,body,owner=who.id)=>spaceResource(who,scope,body?'POST':'GET',body,owner,db);
  const row={id:randomUUID(),kind:'expense',title:'Mercado',amount:10,created:100};
  const saved=await resource(alice,'personal',{op:'append',rev:'',rows:[row]});
  const twice=await resource(alice,'personal',{op:'append',rev:saved.rev,rows:[row]});
  assert.equal(twice.state.records.length,1);
  assert.deepEqual((await resource(bob,'personal')).state.records,[]);
  await assert.rejects(resource(bob,'personal',null,alice.id),{status:403});
  await assert.rejects(resource(bob,'internal',null,alice.id),{status:403});
  const grant=await resource(alice,'members',{rev:'',op:'allow',email:bob.email});
  await resource(bob,'directory',{},alice.id);
  assert.deepEqual((await resource(bob,'directory')).companies.map(c=>c.id),[alice.id]);
  const shared=await resource(bob,'internal',{rev:'',op:'append',rows:[{...row,kind:'accounting'}]},alice.id);
  assert.equal((await resource(alice,'internal')).state.records[0].title,'Mercado');
  await assert.rejects(resource(bob,'personal',null,alice.id),{status:403});
  await assert.rejects(resource(alice,'internal',{rev:'',op:'complete',id:row.id}),{status:409});
  await resource(alice,'members',{rev:grant.rev,op:'remove',email:bob.email});
  assert.deepEqual((await resource(bob,'directory')).companies,[]);
  await assert.rejects(resource(bob,'internal',{rev:shared.rev,op:'complete',id:row.id},alice.id),{status:403});
});
test('mesa publicada roteia no mesmo número, conserva o assunto e pausa para a equipe',async()=>{
  const company=user('empresa'),other=user('outra'),db=new DatabaseSync(':memory:'),store=storage();
  const steps=['atendimento','orcamento','financeiro'];
  const team=steps.map(role=>{const model=models.findIndex(m=>m.key===role);return {id:randomUUID(),model,licensed:true,name:models[model].name,goal:models[model].goal,greeting:'Olá',handoff:'ouvidoria'}});
  const data={flow:'recepcao',orders:{recepcao:steps.map((role,i)=>({role,id:team[i].id}))}};
  const jid='123456789@lid',rows=[],sent=[];
  const gateway=async(path,body)=>{
    if(path==='sessions')return [{sessionId:'mesa',status:'CONNECTED'}];
    if(path.includes('inbox='))return {chats:[{jid,time:Date.now()+100}]};
    if(path.endsWith('/send')){sent.push(body.message.text);return {key:{id:randomUUID()}}}
    return rows;
  };
  const terms=async id=>({state:{team:id===company.id?team:[]}});
  const draft=(profile,history,owner)=>officeReply(owner,profile,history,async p=>({text:p.name}),{...store,terms});
  const automatic=automaticAgent({db,sessionId:'mesa',gateway,draft,execute:cmd=>execute(cmd)});
  const execute=receiver({db,sessionId:'mesa',session:'mesa',ownerEmail:company.email,automatic,gateway});
  const deps={...store,terms,key:async()=>true,relay:execute};
  const saved=await officeResource(company,'POST',{op:'save',rev:'',value:data},deps);
  assert.equal(automatic.status().enabled,false);
  assert.equal((await officeResource(other,'GET',{},deps)).draft,null);
  const publish={op:'publish',rev:saved.rev,channelRev:''};
  const live=await officeResource(company,'POST',publish,deps);
  assert.equal(live.officeDraft,saved.rev);
  assert.equal((await officeResource(company,'POST',publish,deps)).revision,live.revision);
  const incoming=async content=>{rows.push({keyId:randomUUID(),fromMe:false,content,timestamp:Date.now()+1000,type:'TEXT'});await automatic.tick()};
  await incoming('Preciso de um orçamento para a Itália');await incoming('Saída de Vacaria');
  await incoming('Posso pagar com Pix?');await automatic.tick();
  assert.deepEqual(sent,[team[1].name,team[1].name,team[2].name]);assert.equal(automatic.responsible(jid),team[2].name);
  await incoming('Quero falar com a equipe');await incoming('Oi');assert.equal(sent.length,3);
  assert.equal((await execute({op:'history',owner:company,jid})).withTeam,true);
  await execute({op:'release',owner:company,jid,messageId:rows.at(-1).keyId});
  team[2].licensed=false;await incoming('Como pago com Pix?');assert.equal(sent.at(-1),team[0].name);
  const invalid={...data,orders:{recepcao:[{role:'atendimento',id:other.id}]}};
  const changed=await officeResource(company,'POST',{op:'save',rev:saved.rev,value:invalid},deps);
  await assert.rejects(officeResource(company,'POST',{...publish,rev:changed.rev},deps),{status:409});
  assert.equal(automatic.status().officeVersion,live.officeVersion);
  db.close();
});

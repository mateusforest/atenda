import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {personalDot} from '../gateway/personal-dot.mjs';
import {personalMessage} from '../lib/personal-dot.mjs';
import {spaceResource} from '../lib/portal-spaces.mjs';

test('pedido composto, vínculo pessoal, repetição e lembrete antes da hora',async()=>{
  let time=Date.parse('2026-11-29T14:00:00-03:00');
  const owner='baabbaba-abba-4000-8000-aaaabbbbcccc',other='abbbbaaa-bbaa-4000-8000-ccccaaaabbbb';
  const uid=id=>({id,email:'test@example.test',email_confirmed_at:'ok'});
  const jid='11111111@lid',docs=new Map(),sent=[],db=new DatabaseSync(':memory:');
  const options={now:()=>time,read:async p=>docs.get(p),store:async(p,state,rev)=>{
    assert.equal(rev,docs.get(p)?.rev||'');docs.set(p,{state,rev:'next'});return 'next';
  },parse:async()=>({rows:[{kind:'expense',title:'Mercado',amount:42.90},
    {kind:'event',title:'Consulta',date:'2026-11-29T14:10:00-03:00',minutes:5}]})};
  docs.set('pessoas/'+owner+'/tipo.json',{state:{type:'personal'}});
  docs.set('pessoas/'+other+'/tipo.json',{state:{type:'company'}});
  const wa=personalDot({db,now:options.now,request:b=>personalMessage(b,options),send:async(...args)=>{sent.push(args);return 'sent'}});
  const key='a'.repeat(64),code=wa.manage(owner,'pair').command;
  assert.match(await wa.handle(jid,code,key,time),/vinculado/);
  assert.match(await wa.handle('222@lid',code,key,time),/Não foi possível/);
  assert.equal(await wa.handle('222@lid','gastei 10',key,time),null);
  for(let i=0;i<2;i++)assert.match(await wa.handle(jid,'Anote minha despesa e marque a consulta',key,time),/Mercado/);
  const portal=await spaceResource(uid(owner),'personal','GET',{},owner,options);
  assert.equal(portal.state.records.length,2);assert.equal(portal.state.records[0].amount,42.9);
  await assert.rejects(spaceResource(uid(other),'personal','GET',{},owner,options),/privada/);
  await assert.rejects(personalMessage({owner:other,key},options),/pessoal/);
  await wa.tick();assert.equal(sent.length,0);time+=5*60000;
  await wa.tick();await wa.tick();assert.equal(sent.length,1);assert.equal(sent[0][1],jid);
  assert.match(sent[0][2],/Consulta/);assert.ok(time<Date.parse(portal.state.records[1].date));
  wa.manage(owner,'unlink');assert.equal(wa.binding(jid),undefined);
  db.close();
});

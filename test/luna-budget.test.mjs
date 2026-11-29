import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {models} from '../dist/agent-models.mjs';
import {officeAnswer} from '../lib/office-publication.mjs';
import {localCompanyConnector} from './fixtures/local-wa-company.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {lunaBudget,meteredReply,automaticMeteredReply} from '../lib/luna-budget.mjs';
import {lunaReply} from '../lib/luna.mjs';

function store(){
  const rows=new Map();
  return {read:async path=>structuredClone(rows.get(path)),write:async(path,state,rev)=>{
    if((rows.get(path)?.rev||'')!==rev)throw Object.assign(Error('conflito'),{status:409});
    rows.set(path,{state,rev:randomUUID()});
  }};
}
test('reserva concorrente entre Dots, isolamento entre contas e virada do mês',async()=>{
  let time=Date.parse('2026-12-01T02:59:00Z');
  const deps={...store(),now:()=>time},owner=randomUUID(),id=randomUUID(),a=lunaBudget(owner,id,deps),b=lunaBudget(owner,randomUUID(),deps);
  await a.limits({dotLimit:80,accountLimit:100,previousDot:10000,previousAccount:50000});
  const [r,s]=await Promise.all([a.reserve(78,'msg'),b.reserve(78,'other')]);
  assert.equal(r.grant+s.grant,100);
  assert.equal((await a.reserve(64,'none')).answer.handoff,true);
  assert.equal((await lunaBudget(randomUUID(),id,deps).status()).accountUsed,0);
  await a.finish(r.key,10,{text:'Resposta'});await a.finish(r.key,10,{text:'Resposta'});
  assert.equal((await a.reserve(78,'msg')).answer.text,'Resposta');
  const remaining=await a.reserve(2048,'next');
  assert.equal(remaining.grant,Math.min(70,100-s.grant-10));
  await assert.rejects(a.limits({dotLimit:1,accountLimit:1,previousDot:10000,previousAccount:50000}),{status:409});
  time+=120000;
  await a.finish(remaining.key,1,{text:'OK'});
  assert.deepEqual(await a.status(),{month:'2026-12',dotLimit:80,accountLimit:100,dotUsed:0,accountUsed:0});
});
test('Luna recebe o esforço e o saldo real, contabiliza raciocínio e encaminha sem nova geração no teto',async()=>{
  const member={id:randomUUID(),boost:{level:'boost',limit:512}},owner=randomUUID(),budget=lunaBudget(owner,member.id,store());
  await budget.limits({dotLimit:64,accountLimit:200,previousDot:10000,previousAccount:50000});
  let calls=0;
  const generate=(p,h,opts)=>lunaReply(p,h,{...opts,request:async(url,init)=>{
    const payload=JSON.parse(init.body);assert.equal(payload.reasoning.effort,'medium');assert.equal(payload.max_output_tokens,64);calls++;
    return Response.json({status:'completed',usage:{output_tokens:64,output_tokens_details:{reasoning_tokens:40}},output:[{type:'message',content:[{type:'output_text',text:'Olá!'}]}]});
  }});
  const opts={owner,member,profile:{},history:[{fromMe:false,text:'Preciso de ajuda'}],key:'teste',budget,generate};
  assert.equal((await meteredReply({...opts,event:'a'})).tokens,64);
  assert.equal((await meteredReply({...opts,event:'a'})).text,'Olá!');
  assert.equal((await meteredReply({...opts,event:'b'})).handoff,true);
  assert.equal(calls,1);assert.equal((await budget.status()).dotUsed,64);
  assert.equal((await automaticMeteredReply({...opts,budget:{reserve:async()=>{throw Error('indisponível')}}})).handoff,true);
});

test('Recepção encaminha para o Orçamento e o teto do Luna entrega o mesmo histórico à equipe',async()=>{
  const user={id:randomUUID(),email:'qa@example.test',email_confirmed_at:'ok'},jid='550000010@lid';
  const team=['atendimento','orcamento'].map(role=>{
    const model=models.findIndex(m=>m.key===role);
    return {model,id:randomUUID(),name:models[model].name,goal:models[model].goal,greeting:'Olá!',licensed:true,boost:{level:'boost',limit:64}};
  });
  const steps=team.map(a=>({id:a.id,role:models[a.model].key}));
  const config={flow:'recepcao',orders:{recepcao:steps}};
  const deps=store(),budget=lunaBudget(user.id,team[1].id,deps);
  await budget.limits({dotLimit:64,accountLimit:500,previousDot:10000,previousAccount:50000});
  let calls=0;
  const office=await localCompanyConnector({dir:mkdtempSync(join(tmpdir(),'luna-escala-')),user,team:()=>team,config,contacts:[{jid,name:'Nina'}],
    cloudReply:async(turn,history,owner,ctx)=>{
      assert.equal(turn.station.id,team[1].id);assert.ok(ctx.event);
      const result=await automaticMeteredReply({owner,member:team[1],history,profile:turn.profile,event:ctx.event,budget,
        generate:async()=>{calls++;return {text:'Qual modelo?',model:'gpt-6-luna',outputTokens:64}}});
      return officeAnswer(turn,result);
    }});
  try{
    office.incoming(jid,randomUUID(),'Qual o preço do tênis?');await office.tick();
    office.incoming(jid,randomUUID(),'Modelo azul');await office.tick();await office.tick();
    const queue=await office.execute({op:'chats',scope:'team',owner:user});
    assert.deepEqual(queue.chats.map(c=>c.jid),[jid]);
    const h=await office.execute({op:'history',owner:user,jid});
    assert.equal(h.withTeam,true);assert.equal(calls,1);
    assert.deepEqual(h.messages.filter(m=>!m.fromMe).map(m=>m.text),['Qual o preço do tênis?','Modelo azul']);
    assert.equal(h.messages.length,4);assert.equal(h.messages.at(-1).speaker,team[1].name);
    assert.match(h.messages.at(-1).text,/fila da equipe/);
  }finally{office.close()}
});

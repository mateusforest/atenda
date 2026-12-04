import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {models} from '../dist/agent-models.mjs';
import {officeAnswer} from '../lib/office-publication.mjs';
import {localCompanyConnector} from './fixtures/local-wa-company.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {lunaBudget,meteredReply,automaticMeteredReply,planReplies,maxReplyTokens} from '../lib/luna-budget.mjs';
import {lunaReply} from '../lib/luna.mjs';

function store(){
  const rows=new Map();
  return {read:async path=>structuredClone(rows.get(path)),write:async(path,state,rev)=>{
    if((rows.get(path)?.rev||'')!==rev)throw Object.assign(Error('conflito'),{status:409});
    rows.set(path,{state,rev:randomUUID()});
  }};
}
const standard=models.findIndex(m=>!m.premium),premium=models.findIndex(m=>m.premium);

test('a franquia segue o plano: 3.000 respostas e mais 1.000 por Dot padrão adicional ativo',()=>{
  const dot=(licensed=true,extra={})=>({id:randomUUID(),model:standard,licensed,...extra});
  assert.equal(planReplies(undefined),3000);
  assert.equal(planReplies({team:[dot()]}),3000);
  const paid={seatContract:'atual'};
  assert.equal(planReplies({team:[dot(),dot(true,paid),dot(true,paid)]},'atual'),5000);
  assert.equal(planReplies({team:[dot(),dot(),dot(true,{seatContract:'anterior'}),dot(false,paid),dot(true,{...paid,archived:true}),dot(true,{...paid,model:premium})]},'atual'),3000);
});

test('limites antigos continuam valendo em tokens até a troca explícita para respostas',async()=>{
  const owner=randomUUID(),id=randomUUID(),other=randomUUID(),db=store(),path='empresas/'+owner+'/consumo-luna.json';
  const opts={...db,now:()=>Date.parse('2026-11-19T15:00:00Z'),allowance:async()=>3000};
  await db.write(path,{month:'2026-11',limit:0,dots:{[id]:0,[other]:100},used:{[other]:72}},'');
  const first=lunaBudget(owner,id,opts),second=lunaBudget(owner,other,opts);
  assert.equal((await first.status()).accountLimit,0);
  assert.equal((await first.reserve(512,'blocked')).answer.handoff,true);
  await first.limits({previousAccount:0,previousDot:0,accountLimit:3000,dotLimit:1});
  assert.equal((await second.reserve(512,'legacy')).grant,28);
  assert.equal((await second.reserve(512,'at-limit')).answer.handoff,true);
  assert.equal((await first.reserve(512,'new')).grant,512);
});

test('um Dot bloqueado continua com zero mesmo quando a conta tem saldo',async()=>{
  const owner=randomUUID(),id=randomUUID(),db=store();
  await db.write('empresas/'+owner+'/consumo-luna.json',{limit:50000,dots:{[id]:0}},'');
  const budget=lunaBudget(owner,id,{...db,allowance:async()=>3000});
  assert.equal((await budget.status()).dotLimit,0);
  assert.equal((await budget.reserve(64,'nova')).answer.handoff,true);
  assert.equal((await budget.status()).accountUsed,0);
});

test('o cliente só reduz os tetos; concorrência, isolamento entre contas e virada do mês',async()=>{
  let time=Date.parse('2026-12-01T02:59:00Z');
  const deps={...store(),now:()=>time,allowance:async()=>3},owner=randomUUID(),id=randomUUID();
  const a=lunaBudget(owner,id,deps),b=lunaBudget(owner,randomUUID(),deps);
  assert.deepEqual(await a.status(),{month:'2026-11',plan:3,accountLimit:3,dotLimit:3,accountUsed:0,dotUsed:0,dotTokens:0,accountTokens:0});
  await assert.rejects(a.limits({dotLimit:100000000,accountLimit:100000000,previousDot:3,previousAccount:3}),{status:400});
  await assert.rejects(a.limits({dotLimit:4,accountLimit:3,previousDot:3,previousAccount:3}),{status:400});
  await a.limits({dotLimit:1,accountLimit:2,previousDot:3,previousAccount:3});
  await assert.rejects(a.limits({dotLimit:1,accountLimit:2,previousDot:3,previousAccount:3}),{status:409});
  const [r,s]=await Promise.all([a.reserve(78,'msg'),b.reserve(78,'other')]);
  assert.equal(r.grant,78);assert.equal(s.grant,78);
  assert.equal((await a.reserve(64,'dot-cheio')).answer.handoff,true,'teto do Dot');
  assert.equal((await b.reserve(64,'conta-cheia')).answer.handoff,true,'teto da conta');
  assert.equal((await lunaBudget(randomUUID(),id,deps).status()).accountUsed,0);
  await a.finish(r.key,10,{text:'Resposta'});await a.finish(r.key,10,{text:'Resposta'});
  assert.equal((await a.reserve(78,'msg')).answer.text,'Resposta');
  assert.equal((await a.status()).dotTokens,10);
  time+=120000;
  assert.deepEqual(await a.status(),{month:'2026-12',plan:3,accountLimit:2,dotLimit:1,accountUsed:0,dotUsed:0,dotTokens:0,accountTokens:0});
});

test('cada resposta tem teto de tokens e falha sem geração não consome a franquia',async()=>{
  const deps={...store(),allowance:async()=>2},budget=lunaBudget(randomUUID(),randomUUID(),deps);
  assert.equal((await budget.reserve(100000000,'grande')).grant,maxReplyTokens);
  assert.equal((await budget.reserve(1,'mínimo')).grant,16);
  assert.equal((await budget.status()).dotUsed,2);
  const other=lunaBudget(randomUUID(),randomUUID(),deps);
  const ticket=await other.reserve(512,'falhou');
  await other.finish(ticket.key,0,{handoff:true});
  assert.equal((await other.status()).dotUsed,0,'nenhum token gerado');
  const unknown=await other.reserve(512,'tempo-esgotado');
  await other.finish(unknown.key,undefined,{handoff:true});
  assert.equal((await other.status()).dotUsed,1,'consumo desconhecido permanece cobrado');
});

test('Luna recebe o esforço e o teto por resposta, e encaminha sem nova geração ao esgotar a franquia',async()=>{
  const member={id:randomUUID(),boost:{level:'boost',limit:512}},owner=randomUUID(),budget=lunaBudget(owner,member.id,{...store(),allowance:async()=>3000});
  await budget.limits({dotLimit:1,accountLimit:3000,previousDot:3000,previousAccount:3000});
  let calls=0;
  const generate=(p,h,opts)=>lunaReply(p,h,{...opts,request:async(url,init)=>{
    const payload=JSON.parse(init.body);assert.equal(payload.reasoning.effort,'medium');assert.equal(payload.max_output_tokens,512);calls++;
    return Response.json({status:'completed',usage:{output_tokens:64,output_tokens_details:{reasoning_tokens:40}},output:[{type:'message',content:[{type:'output_text',text:'Olá!'}]}]});
  }});
  const opts={owner,member,profile:{},history:[{fromMe:false,text:'Preciso de ajuda'}],key:'teste',budget,generate};
  assert.equal((await meteredReply({...opts,event:'a'})).tokens,64);
  assert.equal((await meteredReply({...opts,event:'a'})).text,'Olá!');
  assert.equal((await meteredReply({...opts,event:'b'})).handoff,true);
  assert.equal(calls,1);
  const status=await budget.status();assert.equal(status.dotUsed,1);assert.equal(status.dotTokens,64);
  assert.equal((await automaticMeteredReply({...opts,budget:{reserve:async()=>{throw Error('indisponível')}}})).handoff,true);
  const missingKey=lunaBudget(owner,randomUUID(),{...store(),allowance:async()=>3000});
  assert.equal((await meteredReply({...opts,key:'',event:'sem-chave',budget:missingKey,generate:lunaReply})).handoff,true);
  assert.equal((await missingKey.status()).dotUsed,0,'sem chave, nada foi gerado nem cobrado');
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
  await budget.limits({dotLimit:1,accountLimit:500,previousDot:3000,previousAccount:3000});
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

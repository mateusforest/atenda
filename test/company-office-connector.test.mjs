import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {models} from '../dist/agent-models.mjs';
import {localDotBudget} from '../lib/local-dot-budget.mjs';
import {localCompanyConnector} from './fixtures/local-wa-company.mjs';

test('canal da empresa usa os Dots e as regras salvas, conserva autores e retoma após o teto',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'atenda-conector-'));
  const user={id:randomUUID(),email:'empresa@example.test',email_confirmed_at:'ok'};
  const jid='550000010@lid',calls=[],budget=localDotBudget(join(dir,'budget.json'),user.id);
  const team=['atendimento','orcamento','suporte'].map((role,i)=>{
    const model=models.findIndex(m=>m.key===role);
    return {model,id:randomUUID(),name:['Entrada','Cotação','Oficina'][i],goal:models[model].goal,greeting:'Olá',licensed:true,
      boost:{level:i===1?'boost':'standard',limit:128}};
  });
  const steps=team.map(m=>({role:models[m.model].key,id:m.id}));
  const config={flow:'recepcao',orders:{recepcao:steps},graphs:{recepcao:{edges:[[0,1],[1,2]],intents:[{from:0,to:1,intent:'keywords',terms:['catalogo']},{from:1,to:2,intent:'suporte'}]}}};
  const options={dir,user,config,contacts:[{jid,name:'Lia'}],team:()=>team,budgetFor:()=>budget,request:async(url,opts)=>{
    const data=JSON.parse(opts.body);calls.push(data);
    return {ok:true,json:async()=>({message:{content:'Posso ajudar com esse pedido.'},eval_count:5})};
  }};
  let connector=await localCompanyConnector(options);
  const read=()=>connector.execute({owner:user,op:'history',jid});
  try{
    const id=randomUUID();
    connector.incoming(jid,id,'Quero consultar o catálogo.');await connector.tick();
    connector.incoming(jid,id,'Quero consultar o catálogo.');await connector.tick();
    assert.equal(calls.length,1);assert.equal(calls[0].think,true);
    connector.incoming(jid,randomUUID(),'O produto veio com defeito.');await connector.tick();
    assert.equal(calls.length,2);assert.equal(calls[1].think,false);assert.equal(calls[1].messages.length,4);
    assert.deepEqual((await read()).messages.filter(m=>m.fromMe).map(m=>m.speaker),['Cotação','Oficina']);
    connector.close();connector=await localCompanyConnector(options);
    assert.equal((await read()).messages.length,4);
    const v=budget.view(team[2].id);
    budget.limits(team[2].id,{previousAccount:v.accountLimit,previousDot:v.dotLimit,accountLimit:v.accountLimit,dotLimit:v.dotUsed});
    connector.incoming(jid,randomUUID(),'A tecla falha.');await connector.tick();await connector.tick();
    const held=await read();assert.equal(held.withTeam,true);assert.equal(held.messages.length,6);
    assert.equal((await connector.execute({op:'chats',scope:'team',owner:user})).chats[0].jid,jid);
    const foreign={id:randomUUID(),email:'outra@example.test'};
    await assert.rejects(connector.execute({op:'history',jid,owner:foreign}),{status:409});
    await connector.execute({op:'release',jid,owner:user,messageId:held.messages.at(-1).id});
    await connector.tick();assert.equal((await read()).messages.length,6);
    budget.limits(team[2].id,{previousAccount:v.accountLimit,previousDot:v.dotUsed,accountLimit:v.accountLimit,dotLimit:v.dotLimit});
    connector.incoming(jid,randomUUID(),'Preciso continuar o reparo.');await connector.tick();
    assert.equal((await read()).messages.at(-1).speaker,'Oficina');
  }finally{connector.close()}
});

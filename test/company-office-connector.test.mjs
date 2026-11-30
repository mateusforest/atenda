import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {models} from '../dist/agent-models.mjs';
import {localDotBudget} from '../lib/local-dot-budget.mjs';
import {localCompanyConnector} from './fixtures/local-wa-company.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {handoffs} from '../gateway/n8n/handoffs.mjs';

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
  const source=new DatabaseSync(join(dir,'connector.sqlite'),{readOnly:true});
  const notices=new DatabaseSync(':memory:');
  try{
    const queue=handoffs(source,notices,'empresa-'+user.id);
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
    assert.equal(held.messages.at(-2).text,'A tecla falha.');
    assert.equal((await connector.execute({op:'chats',scope:'team',owner:user})).chats[0].jid,jid);
    const [{id:noticeId}]=queue.due();
    const delivered=[];
    const notify=async job=>{delivered.push(job.jid)};
    assert.equal(await queue.deliver(noticeId,notify),'accepted');
    assert.equal(await queue.deliver(noticeId,notify),'skipped');
    assert.deepEqual(delivered,[jid]);
    const foreign={id:randomUUID(),email:'outra@example.test'};
    await assert.rejects(connector.execute({op:'history',jid,owner:foreign}),{status:409});
    connector.incoming(jid,randomUUID(),'É o modelo azul.');await connector.tick();
    const waiting=await read();assert.equal(waiting.withTeam,true);
    assert.equal(waiting.messages.at(-1).text,'É o modelo azul.');
    assert.equal(calls.length,2);
    const reply={op:'send',jid,owner:user,requestId:randomUUID(),text:'Aqui é a Bia. Vou verificar o modelo azul.'};
    const sent=await connector.execute(reply);
    assert.deepEqual(await connector.execute(reply),sent);
    const answered=await read();assert.equal(answered.messages.length,8);
    assert.equal(answered.messages.at(-1).text,reply.text);
    await connector.execute({op:'release',jid,owner:user,messageId:answered.messages.at(-1).id});
    await connector.tick();assert.equal((await read()).messages.length,8);
    budget.limits(team[2].id,{previousAccount:v.accountLimit,previousDot:v.dotUsed,accountLimit:v.accountLimit,dotLimit:v.dotLimit});
    connector.incoming(jid,randomUUID(),'Preciso continuar o reparo.');await connector.tick();
    assert.equal((await read()).messages.at(-1).speaker,'Oficina');
  }finally{notices.close();source.close();connector.close()}
});

test('nota de voz chega ao Orçamento e volta ao histórico com autor e áudio original',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'atenda-voz-mesa-'));
  const user={id:randomUUID(),email:'voz@example.test',email_confirmed_at:'ok'};
  const jid='55000123@lid',messageId=randomUUID(),session='empresa-'+user.id;
  const filename=session+'-'+messageId+'.wav';
  const realFixture=process.env.ATENDA_TEST_PRICE_AUDIO;
  const bytes=realFixture?readFileSync(realFixture):Buffer.from('arquivo de teste');
  const previous={media:process.env.ATENDA_MEDIA_DIR,key:process.env.OPENAI_API_KEY,cloud:process.env.ATENDA_CLOUD_VOICE};
  process.env.ATENDA_MEDIA_DIR=dir;
  delete process.env.ATENDA_CLOUD_VOICE;
  if(realFixture)delete process.env.OPENAI_API_KEY;
  else{
    process.env.OPENAI_API_KEY='chave-de-teste';
    t.mock.method(globalThis,'fetch',async(url,options)=>{
      assert.equal(url,'https://api.openai.com/v1/audio/transcriptions');
      assert.deepEqual(Buffer.from(await options.body.get('file').arrayBuffer()),bytes);
      return Response.json({text:'Qual é o preço do tênis azul?'});
    });
  }
  const steps=['atendimento','orcamento'];
  const team=steps.map((role,i)=>({id:randomUUID(),model:models.findIndex(m=>m.key===role),name:i?'Orçamento':'Recepção',goal:'Orientar a pessoa',greeting:'Olá.',licensed:true}));
  const config={flow:'recepcao',orders:{recepcao:steps.map((role,i)=>({role,id:team[i].id}))}};
  let connector;
  try{
    const request=realFixture?undefined:async()=>Response.json({message:{content:'Qual é o modelo do tênis?'},eval_count:4});
    connector=await localCompanyConnector({dir,user,team:()=>team,contacts:[{jid,name:'Nina'}],config,request});
    writeFileSync(join(dir,filename),bytes);
    connector.incomingVoice(jid,messageId,filename);
    const read=()=>connector.execute({op:'history',owner:user,jid});
    const deadline=Date.now()+(realFixture?120000:2000);
    let history;
    do{
      await connector.tick();
      history=await read();
      assert.equal(history.messages[0]?.voice?.issue??null,null);
      if(history.messages.some(m=>m.fromMe))break;
      await delay(realFixture?500:10);
    }while(Date.now()<deadline);
    assert.match(history.messages[0].voice.transcript,/preço.*tênis/i);
    assert.equal(history.messages[1]?.speaker,'Orçamento');
    assert.equal(history.messages[1]?.fromMe,true);
    assert.match(history.messages[1]?.text,/dot de orçamento/i);
    const audio=await connector.execute({op:'audio',owner:user,jid,messageId,offset:0});
    assert.deepEqual(Buffer.from(audio.bytes,'base64'),bytes.subarray(0,64000));
  }finally{
    connector?.close();
    for(const [key,value] of Object.entries({ATENDA_MEDIA_DIR:previous.media,OPENAI_API_KEY:previous.key,ATENDA_CLOUD_VOICE:previous.cloud})){
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
    rmSync(dir,{recursive:true,force:true});
  }
});

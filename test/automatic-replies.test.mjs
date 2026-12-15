import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {automaticAgent} from '../gateway/automatic.mjs';
import {receiver} from '../gateway/receiver.mjs';
import {workerPortal,portalAction} from '../gateway/worker-portal.mjs';
import {requestsTeam,teamQueueText} from '../dist/agent-rules.mjs';

test('o conector usa o portal de teste configurado para chamadas de Luna e da fila',()=>{
  const previous=process.env.ATENDA_WORKER_PORTAL_URL;
  try{
    process.env.ATENDA_WORKER_PORTAL_URL='https://atenda-qa.example.test/';
    assert.equal(portalAction('auto-reply'),'https://atenda-qa.example.test/api/admin?action=auto-reply');
    assert.equal(portalAction('handoff-mail'),'https://atenda-qa.example.test/api/admin?action=handoff-mail');
    assert.equal(workerPortal('http://127.0.0.1:8140'),'http://127.0.0.1:8140');
    assert.throws(()=>workerPortal('http://atenda-qa.example.test'));
    assert.throws(()=>workerPortal('https://atenda-qa.example.test/api'));
  }finally{
    if(previous===undefined)delete process.env.ATENDA_WORKER_PORTAL_URL;
    else process.env.ATENDA_WORKER_PORTAL_URL=previous;
  }
});

test('o conector atende sem navegador, preserva a fila e cancela rascunhos ultrapassados',async()=>{
  const owner={id:randomUUID(),email:'conta@example.test'},agent=randomUUID(),jid='5511111111111@lid',db=new DatabaseSync(':memory:');
  const sent=[],rows=[];
  let onDraft=()=>{};
  const incoming=(content,age=2000)=>rows.push({keyId:randomUUID(),fromMe:false,content,timestamp:Date.now()+age,type:'TEXT'});
  const gateway=async(path,body)=>{
    if(path==='sessions')return [{sessionId:'s',status:'CONNECTED'}];
    if(path.includes('inbox=waiting'))return {chats:rows.length?[{jid,time:rows.at(-1).timestamp}]:[]};
    if(path.endsWith('/send')){sent.push(body.message.text);return {key:{id:randomUUID()}}}
    return rows;
  };
  const profile={name:'Luna',goal:'Orientar',greeting:'Olá, sou {nome}.',handoff:'devolução'};
  let draftText='Orientação do agente.';
  const automatic=automaticAgent({db,sessionId:'s',gateway,execute:cmd=>execute(cmd),draft:async()=>{onDraft();return {text:draftText}}});
  const execute=receiver({db,sessionId:'s',session:'s',ownerEmail:owner.email,automatic,gateway});
  const command=(mode,revision)=>execute({op:'automatic',mode,revision,owner,agent,profile});
  incoming('Pedido antigo',-60000);await automatic.tick();assert.equal(sent.length,0);
  const active=await command('enable','');await automatic.tick();assert.equal(sent.length,0);
  await assert.rejects(command('pause',''),{status:409});
  rows.length=0;incoming('Oi');await automatic.tick();await automatic.tick();assert.deepEqual(sent,['Olá, sou Luna.']);
  onDraft=()=>assert.deepEqual(automatic.activity(),{id:agent});
  incoming('Tenho uma dúvida');await automatic.tick();assert.equal(sent[1],'Orientação do agente.');
  assert.equal(automatic.activity(),null);onDraft=()=>{};
  incoming('Quero devolução');incoming('Pedido 123');await automatic.tick();
  assert.equal((await execute({op:'history',owner,jid})).withTeam,true);
  // O repasse avisa o cliente uma única vez que a conversa está na fila da equipe.
  assert.equal(sent.length,3);assert.equal(sent.at(-1),teamQueueText);
  incoming('Ainda estou aqui');await automatic.tick();assert.equal(sent.length,3);
  await execute({op:'release',owner,jid,messageId:rows.at(-1).keyId});await automatic.tick();assert.equal(sent.length,3);
  incoming('Outra dúvida');onDraft=()=>incoming('Espere um momento');await automatic.tick();assert.equal(sent.length,3);
  onDraft=()=>{};await automatic.tick();assert.equal(sent.length,4);
  draftText='Vou encaminhar à equipe seu pedido.';
  incoming('Quais são os horários?');await automatic.tick();
  assert.match(sent.at(-1),/^Você quer que eu encaminhe/);
  rows.push({fromMe:true,content:sent.at(-1),keyId:randomUUID(),timestamp:Date.now()+2000});
  incoming('Sim');await automatic.tick();assert.equal((await execute({op:'history',owner,jid})).withTeam,true);
  assert.equal(sent.length,6);assert.equal(sent.at(-1),teamQueueText);
  incoming('Tenho mais uma dúvida');await automatic.tick();assert.equal(sent.length,6);
  await execute({op:'release',owner,jid,messageId:rows.at(-1).keyId});
  incoming('Mais uma dúvida');onDraft=()=>automatic.configure({mode:'pause',revision:active.revision,owner});
  await automatic.tick();await automatic.tick();assert.equal(sent.length,6);assert.equal(automatic.status().enabled,false);
  db.close();
});

test('mensagem parada há mais de um dia vai para a equipe sem resposta automática',async t=>{
  const start=Date.parse('2026-11-27T13:00:00Z'),day=86400000;
  t.mock.timers.enable({apis:['Date'],now:start});
  const owner={id:randomUUID(),email:'conta@example.test'},agent=randomUUID(),db=new DatabaseSync(':memory:'),sent=[];
  const row=(jid,time)=>[jid,[{keyId:randomUUID(),fromMe:false,content:'Tenho uma dúvida',type:'TEXT',timestamp:time}]];
  const now=start+18*day,old='5511911111111@s.whatsapp.net',recent='5511922222222@s.whatsapp.net';
  const chats=new Map([row(old,start+1000),row(recent,now-12*3600000)]);
  const gateway=async(path,body)=>{
    if(path==='sessions')return [{sessionId:'s',status:'CONNECTED'}];
    if(path.includes('inbox=waiting'))return {chats:[...chats].map(([jid,rows])=>({jid,time:rows.at(-1).timestamp}))};
    const jid=decodeURIComponent(path.split('/')[2]);
    if(path.endsWith('/send')){sent.push(jid);return {key:{id:randomUUID()}}}
    return chats.get(jid);
  };
  const automatic=automaticAgent({db,sessionId:'s',gateway,execute:cmd=>execute(cmd),draft:async()=>({text:'Resposta.'})});
  const execute=receiver({db,sessionId:'s',session:'s',ownerEmail:owner.email,automatic,gateway});
  await execute({op:'automatic',mode:'enable',revision:'',owner,agent,profile:{name:'Dot',goal:'Orientar',greeting:'Olá'}});
  t.mock.timers.setTime(now);
  await automatic.tick();await automatic.tick();
  assert.deepEqual([...new Set(sent)],[recent]);
  assert.equal((await execute({op:'history',owner,jid:old})).withTeam,true);
  assert.equal((await execute({op:'history',owner,jid:recent})).withTeam,false);
  db.close();
});

test('pedidos de equipe e termos definidos pela empresa',()=>{
  for(const text of ['Pode me passar para um atendente?', 'Pode me transferir para a equipe?', 'Quero falar com alguém da equipe','Humano, por favor','Quero que a equipe me ajude','Equipe, por favor'])
    assert.equal(requestsTeam(text,''),true,text);
  for(const text of ['O corpo humano','Não preciso de um atendente','Não quero falar com uma pessoa'])
    assert.equal(requestsTeam(text,''),false,text);
  assert.equal(requestsTeam('Sobre o REEMBOLSO','reembolso'),true);
});

test('Luna aguarda áudio pendente, responde com a transcrição e entrega falhas à equipe',async()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const owner={id:randomUUID(),email:'voz@example.test'},sessionId='voice',jid='123@lid';
    const rows=[],notes=new Map(),sent=[],context=[];
    const add=(keyId,type,content,fromMe=false)=>rows.push({keyId,type,content,fromMe,timestamp:Date.now()+1000});
    const gateway=async(path,body)=>{
      if(path==='sessions')return [{sessionId,status:'CONNECTED'}];
      if(path.includes('inbox='))return {chats:[{jid,time:rows.at(-1)?.timestamp}],more:false,counts:{}};
      if(path.endsWith('/send')){
        const id=randomUUID();sent.push(body.message.text);add(id,'TEXT',sent.at(-1),true);return {key:{id}};
      }
      return rows;
    };
    const voice={start(){},state:(_jid,row)=>notes.get(row.keyId)||{pending:true}};
    const automatic=automaticAgent({db,sessionId,gateway,execute:cmd=>run(cmd),draft:async(_profile,history)=>{
      context.push(history.at(-1).text);return {text:'Vou conferir para você.'};
    }});
    const run=receiver({db,gateway,session:sessionId,sessionId,ownerEmail:owner.email,voice,automatic});
    const read=()=>run({op:'history',owner,jid});
    await run({op:'automatic',mode:'enable',owner,agent:randomUUID(),revision:'',profile:{name:'Luna',goal:'Orientar',greeting:'Olá'}});
    add('voice-1','AUDIO');await automatic.tick();
    assert.equal(sent.length,0);assert.equal((await read()).withTeam,false);
    notes.set('voice-1',{transcript:'Tem o tênis azul?'});await automatic.tick();await automatic.tick();
    assert.deepEqual(context,['Tem o tênis azul?']);assert.equal(sent.length,1);
    assert.equal((await read()).messages.at(-2).voice.transcript,'Tem o tênis azul?');

    add('voice-2','AUDIO');notes.set('voice-2',{issue:'Nenhuma fala identificada.'});
    await automatic.tick();await automatic.tick();
    const held=await read();
    assert.equal(held.withTeam,true);assert.equal(held.messages.at(-2).voice.issue,'Nenhuma fala identificada.');
    assert.equal((await run({op:'chats',scope:'team',owner})).chats[0].jid,jid);
    assert.deepEqual(sent,['Vou conferir para você.',teamQueueText]);
    await run({op:'release',owner,jid,messageId:held.messages.at(-1).id});
    add('voice-3','AUDIO');notes.set('voice-3',{issue:'Nenhuma fala identificada.'});
    add('text-1','TEXT','O modelo é tamanho 42.');await automatic.tick();
    assert.equal(context.at(-1),'O modelo é tamanho 42.');assert.equal(sent.length,3);
  }finally{db.close()}
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {automaticAgent,fitMessage} from '../gateway/automatic.mjs';
import {receiver} from '../gateway/receiver.mjs';
import {teamQueueText} from '../dist/agent-rules.mjs';
import {fault} from '../lib/wa-transport.mjs';

// Conector com WhatsApp simulado: registra o que seria enviado ao cliente final.
function connector({draft,send}={}){
  const owner={id:randomUUID(),email:'conta@example.test'},agent=randomUUID(),jid='5511222222222@lid',db=new DatabaseSync(':memory:');
  const sent=[],rows=[];
  const gateway=async(path,body)=>{
    if(path==='sessions')return [{sessionId:'s',status:'CONNECTED'}];
    if(path.includes('inbox=waiting'))return {chats:rows.length?[{jid,time:rows.at(-1).timestamp}]:[]};
    if(path.endsWith('/send')){
      if(send)return send(body.message.text);
      sent.push(body.message.text);return {key:{id:randomUUID()}};
    }
    return rows;
  };
  const automatic=automaticAgent({db,sessionId:'s',gateway,execute:cmd=>execute(cmd),draft:draft||(async()=>({text:'Resposta do Dot.'}))});
  const execute=receiver({db,sessionId:'s',session:'s',ownerEmail:owner.email,automatic,gateway});
  const incoming=(content,type='TEXT')=>rows.push({keyId:randomUUID(),fromMe:false,content,timestamp:Date.now()+2000,type});
  const enable=()=>execute({op:'automatic',mode:'enable',revision:'',owner,agent,profile:{name:'Lia',goal:'Orientar',greeting:'Olá, sou {nome}.'}});
  const withTeam=async()=>(await execute({op:'history',owner,jid})).withTeam;
  return {db,sent,rows,automatic,incoming,enable,withTeam};
}

test('foto sem legenda vai para a equipe com um único aviso ao cliente',async()=>{
  const c=connector();
  await c.enable();c.incoming('Primeira dúvida');await c.automatic.tick();
  assert.deepEqual(c.sent,['Resposta do Dot.']);
  c.incoming('','IMAGE');await c.automatic.tick();
  assert.deepEqual(c.sent,['Resposta do Dot.',teamQueueText]);
  assert.equal(await c.withTeam(),true);
  assert.match(c.automatic.status().issue,/não contém texto/);
  await c.automatic.tick();await c.automatic.tick();
  assert.equal(c.sent.length,2,'o aviso não se repete');
  c.db.close();
});

for(const [status,message] of [[423,'Este Dot está indisponível na equipe.'],[402,'O atendimento do Dot requer uma mensalidade vigente.']]){
  test('Dot que não pode responder ('+status+') repassa a conversa em vez de silenciar',async()=>{
    let calls=0;
    const c=connector({draft:async()=>{calls++;throw fault(status,message)}});
    await c.enable();c.incoming('Tenho uma dúvida sobre o pedido');
    await c.automatic.tick();
    assert.deepEqual(c.sent,[teamQueueText]);
    assert.equal(await c.withTeam(),true);
    assert.equal(c.automatic.status().issue,message);
    await c.automatic.tick();
    assert.equal(calls,1,'o motor não é chamado de novo para a mesma conversa');
    c.db.close();
  });
}

test('pedido de atendente avisa o cliente que entrou na fila',async()=>{
  const c=connector();
  await c.enable();c.incoming('Quero falar com um atendente');await c.automatic.tick();
  assert.deepEqual(c.sent,[teamQueueText]);
  assert.equal(await c.withTeam(),true);
  c.incoming('Ainda estou aguardando');await c.automatic.tick();
  assert.equal(c.sent.length,1);
  c.db.close();
});

test('envio sem confirmação do WhatsApp nunca é repetido e vai para a equipe conferir',async(t)=>{
  let attempts=0;
  const c=connector({send:async()=>{attempts++;return {}}});
  const realNow=Date.now;t.after(()=>{Date.now=realNow});
  await c.enable();c.incoming('Pode me ajudar?');
  await c.automatic.tick();
  assert.equal(attempts,1);
  const later=realNow()+61000;Date.now=()=>later;
  await c.automatic.tick();
  assert.equal(attempts,1,'não reenvia');
  assert.equal(await c.withTeam(),true);
  assert.match(c.automatic.status().issue,/sem confirmação/);
  c.db.close();
});

test('resposta longa é cortada no fim de uma frase dentro do limite do WhatsApp',async()=>{
  const long='Frase completa do Dot. '.repeat(250);
  const c=connector({draft:async()=>({text:long})});
  await c.enable();c.incoming('Explique tudo');await c.automatic.tick();
  assert.equal(c.sent.length,1);
  assert.ok(c.sent[0].length<=4000);
  assert.ok(c.sent[0].endsWith('.'));
  assert.equal(fitMessage('curta'),'curta');
  assert.ok(fitMessage('x'.repeat(5000)).endsWith('…'));
  assert.ok(fitMessage('x'.repeat(5000)).length<=4000);
  c.db.close();
});

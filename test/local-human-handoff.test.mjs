import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {localOfficeService} from '../lib/local-office-service.mjs';
import {models} from '../dist/agent-models.mjs';
import {localHumanThread} from '../lib/local-human-handoff.mjs';

test('retomada local preserva histórico, um único aviso e um único responsável',()=>{
  const file=join(mkdtempSync(join(tmpdir(),'atenda-demo-')),'queue.sqlite');
  const a=localHumanThread(file,'empresa','nina');
  const blocked={blocked:true,reason:'Teto mensal atingido'};
  a.receive('m1','Qual o preço?',blocked);
  const b=localHumanThread(file,'empresa','nina');
  assert.equal(b.receive('m1','Qual o preço?',blocked).messages.length,2);
  a.claim('Bia');
  assert.throws(()=>b.claim('Caio'),e=>e.status===409);
  assert.equal(b.claim('Bia').messages.length,3);
  b.receive('m2','Modelo de corrida',null);
  assert.throws(()=>a.reply('r1','Caio','Vou conferir'),e=>e.status===409);
  b.reply('r1','Bia','Vou conferir');
  assert.equal(a.reply('r1','Bia','Vou conferir').messages.length,5);
  assert.equal(localHumanThread(file,'outra empresa','nina').view().messages.length,0);
});

test('encerramento pela responsável preserva o histórico e exige a versão lida',()=>{
  const file=join(mkdtempSync(join(tmpdir(),'atenda-close-')),'queue.sqlite');
  const thread=localHumanThread(file,'empresa','nina');
  thread.receive('one','Preço do tênis?',{blocked:true,reason:'Teto do Dot'});
  const before=thread.claim('Bia');
  const solved=thread.receive('ok','Deu certo, resolveu!',null);
  assert.throws(()=>thread.finish('Caio',solved.messages.length),{status:409});
  assert.throws(()=>thread.finish('Bia',before.messages.length),{status:409});
  const closed=thread.finish('Bia',solved.messages.length);
  assert.equal(closed.status,'closed');
  assert.deepEqual(closed.messages.slice(0,-1),solved.messages);
  assert.deepEqual(thread.finish('Bia',solved.messages.length),closed);
  assert.throws(()=>thread.reply('two','Bia','Mais uma'),{status:409});
  assert.throws(()=>thread.receive('late','Oi',null),{status:409});
  assert.throws(()=>thread.claim('Bia'),{status:409});
  assert.deepEqual(localHumanThread(file,'empresa','nina').view(),closed);
});

test('o escritório roteia por contato, mantém o especialista e entrega o histórico à equipe',async()=>{
  const file=join(mkdtempSync(join(tmpdir(),'atenda-office-')),'office.sqlite');
  const calls=[];
  const roles=['atendimento','orcamento','suporte'];
  const team=()=>roles.map(role=>({id:role,model:models.findIndex(m=>m.key===role),name:role,licensed:true}));
  const budget={reserve(id){
    if(id==='orcamento')throw Object.assign(Error('Teto do Dot atingido.'),{status:429});
    return {grant:512,finish(){}};
  },view:()=>({})};
  const service=localOfficeService({file,account:'a',team,budget,contacts:[{name:'Sol',jid:'1'},{name:'Lia',jid:'2'}],
    request:async(url,options)=>{
      calls.push(JSON.parse(options.body).messages);
      return {ok:true,json:async()=>({eval_count:4,message:{content:'Vou verificar.'}})};
    }});
  await Promise.all([
    service.receive('1','a','O teclado veio com defeito.'),
    service.receive('1','a','O teclado veio com defeito.'),
    service.receive('1','b','A tecla falha desde ontem.'),
    service.receive('2','a','Quanto custa a cadeira?')
  ]);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1].slice(1).map(m=>m.content),['O teclado veio com defeito.','Vou verificar.','A tecla falha desde ontem.']);
  assert.equal(service.view('1').role,'suporte');
  assert.equal(service.view('2').role,'orcamento');
  assert.equal(service.view('2').status,'waiting');
  await service.receive('1','c','Quero falar com alguém da equipe.');
  service.claim('1','Rita');
  await service.receive('1','d','Obrigado!');
  const state=service.reply('1','r','Rita','Por nada!');
  assert.equal(calls.length,2);
  assert.equal(service.finish('1','Rita',state.messages.length).status,'closed');
  assert.deepEqual(service.view('2').messages.map(m=>m.speaker),['Lia','orcamento']);
});

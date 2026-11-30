import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {companyChannels} from '../gateway/company-channels.mjs';
import {captureAgent} from '../gateway/capture.mjs';
import {captureLeads} from '../lib/capture-access.mjs';
import {companyTeam} from '../lib/company-team.mjs';
import {activateSeat} from '../lib/stripe-seats.mjs';
import {models} from '../dist/agent-models.mjs';
import {pausePublished,settleTerms} from '../lib/seat-term.mjs';

test('redução pausa só o Dot afetado e encerramento retenta a pausa nos números próprios',async()=>{
  const owner={id:randomUUID(),email:'qa@example.test'},a=randomUUID(),b=randomUUID();
  const published=new Map([['',b],[a,a],[b,b]]);
  let fail=true;
  const relay=async cmd=>{
    assert.deepEqual(cmd.owner,owner);
    if(cmd.op==='numbers')return {numbers:[a,b]};
    const key=cmd.channel||'',agent=published.get(key);
    if(cmd.mode==='status')return {agent,enabled:!!agent,revision:'current'};
    assert.equal(cmd.revision,'current');
    if(key===b&&fail){fail=false;throw Error('canal indisponível')}
    published.set(key,null);
  };
  await pausePublished(owner,a,relay);
  assert.deepEqual([...published.values()],[b,null,b]);
  let doc={rev:'rev',state:{team:[{id:a,licensed:true},{id:b,licensed:true}],subscriptionEnd:{until:1,email:owner.email}}};
  const deps={read:async()=>structuredClone(doc),write:async(path,state)=>{doc={rev:'saved',state};return doc.rev},pause:(o,id)=>pausePublished(o,id,relay)};
  await assert.rejects(settleTerms(owner.id,deps),/canal indisponível/);
  assert.ok(!doc.state.subscriptionEnd.closed);
  await settleTerms(owner.id,deps);
  assert.deepEqual([...published.values()],[null,null,null]);
  assert.ok(doc.state.subscriptionEnd.closed&&doc.state.team.every(m=>m.paused&&!m.licensed));
});

test('liberação comercial não reativa captação em assinatura encerrada',async()=>{
  const owner={id:randomUUID(),email_confirmed_at:'yes'},agent=randomUUID(),model=models.findIndex(m=>m.premium);
  const read=async()=>({rev:'v1',state:{team:[{id:agent,model}],subscriptionEnd:{closed:true}}});
  await assert.rejects(companyTeam(owner,'POST',{mode:'activate-capture',agent,rev:'v1'},{read,store:()=>assert.fail()}),{status:409});
});

test('reativar a assinatura restaura apenas um Dot comum na vaga incluída',async()=>{
  const owner=randomUUID(),premium=models.findIndex(model=>model.premium);
  for(const [model,archived,expected] of [[0,false,true],[0,true,false],[premium,false,false]]){
    const member={id:randomUUID(),model,archived,licensed:false,paused:true};
    const read=async()=>({rev:'v1',state:{team:[member],subscriptionEnd:{closed:true}}});
    const result=await settleTerms(owner,{subscription:{active:true},read,write:async()=>'v2'});
    assert.equal(result.state.team[0].licensed,expected);
    assert.equal(result.state.subscriptionEnd,undefined);
  }
});

test('cada número pertence à combinação de empresa e Dot, inclusive após reinício',async()=>{
  const db=new DatabaseSync(':memory:'),sessions=new Set(),id=randomUUID();
  const alice={id:randomUUID(),email:'owner@example.test'},bob={id:randomUUID(),email:'b@example.test'};
  const gateway=async(path,body)=>{
    if(path==='sessions'&&body){sessions.add(body.sessionId);return {}}
    if(path==='sessions')return [...sessions].map(sessionId=>({sessionId,status:'STOPPED'}));
    if(path.endsWith('/start'))return {};
    if(path.endsWith('/qr'))return {base64:'data:image/png;base64,'+Buffer.from(path).toString('base64')};
    assert.fail(path);
  };
  const init=()=>companyChannels({db,gateway,legacySession:'piloto',legacyEmail:alice.email});
  const service=init();
  const a=await service.execute({owner:alice,op:'connect',channel:id});
  assert.deepEqual((await service.execute({owner:bob,op:'numbers'})).numbers,[]);
  assert.deepEqual(await service.execute({owner:bob,op:'pairing',channel:id}),{state:'missing'});
  const b=await service.execute({owner:bob,op:'connect',channel:id});
  assert.notEqual(a.qr,b.qr);
  assert.equal((await init().execute({owner:alice,op:'pairing',channel:id})).qr,a.qr);
  await assert.rejects(service.execute({owner:alice,op:'automatic',mode:'enable',agent:randomUUID(),channel:id}),{status:409});
  db.close();
});

test('captação considera liberação comercial, modelo, telefone autorizado e empresa',async()=>{
  const owner=randomUUID(),agent=randomUUID(),model=models.findIndex(m=>m.premium);
  let access='approved',archived=false,subscriptionEnd,captureContract;
  const lead={section:'leads',name:'Teste',status:'Novo',contact:'+55 11 90000-0000',captureConsent:{phone:'5511900000000'}};
  const read=async path=>{
    assert.ok(path.startsWith('empresas/'+owner+'/'));
    if(path.endsWith('captacao.json'))return {state:{dots:{[agent]:{status:access}}}};
    if(path.endsWith('agentes.json'))return {state:{team:[{id:agent,model,licensed:true,archived,captureContract}],subscriptionEnd}};
    return {state:{records:[lead,{...lead,status:'Perdido'},{...lead,contact:'5511900000001'},{...lead,contact:'5511900000000'},{...lead,captureConsent:null}]}};
  };
  await assert.rejects(captureLeads(owner,agent,read),{status:402},'sem a Captação paga na assinatura');
  captureContract='contrato';
  assert.deepEqual(await captureLeads(owner,agent,read),[{phone:lead.captureConsent.phone,name:'Teste'}]);
  subscriptionEnd={until:Math.floor(Date.now()/1000)-1};
  await assert.rejects(captureLeads(owner,agent,read),{status:409});
  subscriptionEnd=undefined;
  await assert.rejects(captureLeads(owner,randomUUID(),read),{status:403});
  archived=true;await assert.rejects(captureLeads(owner,agent,read),{status:409});
  archived=false;access='requested';await assert.rejects(captureLeads(owner,agent,read),{status:403});
});

test('captação não repete primeiro contato após resultado incerto, reinício ou troca de número',async()=>{
  const db=new DatabaseSync(':memory:'),agent=randomUUID(),owner={id:randomUUID()};
  const leads=async()=>[{phone:'5511900000000',name:'Teste'}];
  let sends=0,fail=true,active=agent;
  const automatic={status:()=>({agent:active})};
  function open(sessionId){
    const gateway=async(path,body)=>{
      if(path==='sessions')return [{sessionId,status:'CONNECTED'}];
      if(path.startsWith('chat/'))return [];
      assert.equal(body.message.text,'Olá, Teste');sends++;
      if(fail)throw Error('timeout');return {key:{id:'ok'}};
    };
    const c=captureAgent({db,sessionId,automatic,gateway,leads});
    c.configure({owner,agent,enabled:true,message:'Olá, {nome}'});return c;
  }
  const first=open('um');await Promise.all([first.tick(),first.tick()]);
  assert.equal(first.status().counts.unconfirmed,1);
  fail=false;const restarted=open('um');await restarted.tick();
  assert.throws(()=>open('dois'),{status:409});
  restarted.configure({owner,agent,enabled:false,message:'Olá, {nome}'});
  await open('dois').tick();assert.equal(sends,1);
  owner.id=randomUUID();const other=open('tres');active=null;await other.tick();assert.equal(sends,1);
  active=agent;await other.tick();assert.equal(sends,2);assert.equal(other.status().counts.sent,1);
  db.close();
});

test('o premium só usa a liberação do próprio Dot e não gera uma vaga Stripe',async()=>{
  const id=randomUUID(),base=randomUUID(),agent=randomUUID(),copy=randomUUID();
  const user={id,email_confirmed_at:'yes'},model=models.findIndex(m=>m.premium);
  const profile={name:'Dot',goal:'Objetivo',greeting:'Oi',question:'',tone:'Direto',pace:'Direto',knowledge:'',handoff:''};
  let team=[{...profile,id:base,model:0,licensed:true},{...profile,id:agent,model},{...profile,id:copy,model}];
  const caps={dots:{[agent]:{status:'approved'}}};
  const read=async path=>({rev:'rev',state:path.endsWith('/captacao.json')?caps:{team}});
  const store=async(path,next)=>{team=next.team;return 'updated'};
  const run=(mode,extra)=>companyTeam(user,'POST',{rev:'rev',mode,...extra},{read,store});
  await assert.rejects(run('save',{team:team.map(a=>a.id===agent?{...a,licensed:true}:a)}),{status:409});
  // A ativação gratuita deixou de existir: a Captação Ativa passa pela cobrança na assinatura.
  await assert.rejects(run('activate-capture',{agent:copy}),{status:409});
  await assert.rejects(run('activate-capture',{agent}),{status:409});
  assert.equal(team[1].licensed,undefined);
  const contract={owner:id,id:'contrato',method:'stripe',providerId:'sub'};
  for(const op of ['seat-preview','seat-confirm']){
    await assert.rejects(activateSeat({},user,contract,{agent,op},'sandbox',{read}),{status:409});
  }
  team[2]={...team[2],archived:true,model:0};
  await assert.rejects(activateSeat({},user,contract,{agent:copy,op:'seat-preview'},'sandbox',{read}),{status:409});
});

test('arquivar preserva o titular do adicional e a suspensão encerra também o vínculo do arquivado',async()=>{
  const user={id:randomUUID(),email_confirmed_at:'yes'},model=models.findIndex(m=>m.premium);
  const profile={name:'Dot',goal:'Captação',greeting:'Oi',question:'',tone:'',pace:'',knowledge:'',handoff:''};
  const base={...profile,id:randomUUID(),model:0,licensed:true};
  const paid={...profile,id:randomUUID(),model,licensed:true,captureContract:'contrato'};
  let doc={rev:'v1',state:{team:[base,paid]}};
  const read=async()=>structuredClone(doc);
  const store=async(path,state,rev)=>{assert.equal(rev,doc.rev);doc={state,rev:randomUUID()};return doc.rev};
  const save=team=>companyTeam(user,'POST',{mode:'save',rev:doc.rev,team},{read,store});
  await save([base,{...paid,archived:true,licensed:false}]);
  assert.equal(doc.state.team[1].captureContract,'contrato');assert.equal(doc.state.team[1].licensed,false);
  await assert.rejects(save([base]),{status:409});
  await settleTerms(user.id,{contract:'contrato',capture:false,read,write:store});
  assert.equal(doc.state.team[1].captureContract,undefined);
  await save([base]);
});

test('perda da liberação pausa o envio e outro Dot não altera uma captação ativa',async()=>{
  const db=new DatabaseSync(':memory:'),agent=randomUUID(),owner={id:randomUUID()};
  const gateway=async path=>{assert.equal(path,'sessions');return [{sessionId:'local',status:'CONNECTED'}]};
  const campaign=captureAgent({db,gateway,sessionId:'local',automatic:{status:()=>({agent})},
    leads:async()=>{throw Object.assign(Error('Liberação suspensa'),{status:403})}});
  campaign.configure({owner,agent,enabled:true,message:'Olá'});
  assert.throws(()=>campaign.configure({owner,agent:randomUUID(),enabled:false,message:''}),{status:409});
  await campaign.tick();
  assert.equal(campaign.status().enabled,false);assert.match(campaign.status().issue,/suspensa/);db.close();
});

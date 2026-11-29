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
  let access='approved',archived=false;
  const lead={section:'leads',name:'Teste',status:'Novo',contact:'+55 11 90000-0000',captureConsent:{phone:'5511900000000'}};
  const read=async path=>{
    assert.ok(path.startsWith('empresas/'+owner+'/'));
    if(path.endsWith('captacao.json'))return {state:{dots:{[agent]:{status:access}}}};
    if(path.endsWith('agentes.json'))return {state:{team:[{id:agent,model,licensed:true,archived}]}};
    return {state:{records:[lead,{...lead,status:'Perdido'},{...lead,contact:'5511900000001'},{...lead,contact:'5511900000000'},{...lead,captureConsent:null}]}};
  };
  assert.deepEqual(await captureLeads(owner,agent,read),[{phone:lead.captureConsent.phone,name:'Teste'}]);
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
  fail=false;await open('um').tick();await open('dois').tick();assert.equal(sends,1);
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
  await assert.rejects(run('activate-capture',{agent:copy}),{status:403});
  const activated=await run('activate-capture',{agent});
  assert.equal(activated.team[1].licensed,true);assert.equal(activated.team[1].seatContract,undefined);
  const contract={owner:id,id:'contrato',method:'stripe',providerId:'sub'};
  for(const op of ['seat-preview','seat-confirm']){
    await assert.rejects(activateSeat({},user,contract,{agent,op},'sandbox',{read}),{status:409});
  }
  team[2]={...team[2],archived:true,model:0};
  await assert.rejects(activateSeat({},user,contract,{agent:copy,op:'seat-preview'},'sandbox',{read}),{status:409});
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

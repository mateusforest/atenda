import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {handoffs} from '../gateway/n8n/handoffs.mjs';

function fixture(){
  const source=new DatabaseSync(':memory:'), state=new DatabaseSync(':memory:');
  source.exec('CREATE TABLE team_handoffs(session,jid,message,active, PRIMARY KEY(session,jid));CREATE TABLE service_chat(session,jid,name,preview);');
  const mark=(message,active=1)=>source.prepare('INSERT OR REPLACE INTO team_handoffs VALUES(?,?,?,?)').run('pilot','100@lid',message,active);
  let time=0;
  const start=()=>handoffs(source,state,'pilot',()=>time);
  return {source,state,start,mark,advance:hours=>time+=hours*3600000};
}
test('only new handoffs get one immediate notice and one reminder after 24h',async()=>{
  const f=fixture(); f.mark('old');
  let queue=f.start();
  assert.deepEqual(queue.due(),[]);
  f.mark('new'); const [{id}]=queue.due();
  const sent=[]; const send=async job=>{sent.push(job.reminder)};
  assert.equal(await queue.deliver(id,send),'accepted');
  assert.equal(await queue.deliver(id,send),'skipped');
  f.advance(23);queue=f.start();assert.deepEqual(queue.due(),[]);
  f.advance(1);assert.deepEqual(queue.due(),[{id}]);
  await queue.deliver(id,send);assert.deepEqual(queue.due(),[]);
  assert.deepEqual(sent,[false,true]);
});
test('release between listing and sending suppresses reminder and subsequent handoffs get a fresh id',async()=>{
  const f=fixture(),q=f.start(); f.mark('first');
  const [{id}]=q.due(); await q.deliver(id,async()=>{});
  f.advance(24);assert.equal(q.due().length,1);f.mark('released',0);
  assert.equal(await q.deliver(id,()=>assert.fail()),'skipped');
  f.mark('another'); const jobs=q.due();assert.equal(jobs.length,1);assert.notEqual(jobs[0].id,id);
});
test('uncertain deliveries are held and explicit rejection can be retried',async()=>{
  const f=fixture(),q=f.start();f.mark('a');const [{id}]=q.due();
  await assert.rejects(q.deliver(id,async()=>{throw Object.assign(Error('unavailable'),{retryable:true})}));
  assert.deepEqual(q.due(),[]);f.advance(1);
  await assert.rejects(q.deliver(id,async()=>{throw Error('connection lost')}));
  f.advance(24);assert.deepEqual(f.start().due(),[]);
});
test('two overlapping executions cannot dispatch the same notice',async()=>{
  const f=fixture(),q=f.start();f.mark('one');const [{id}]=q.due();
  let finish;const sending=q.deliver(id,()=>new Promise(resolve=>{finish=resolve}));
  assert.equal(await q.deliver(id,()=>assert.fail()),'skipped');finish();await sending;
});

for (const reminder of [false,true]) {
  test(`contact lookup failure keeps the ${reminder?'reminder':'initial notice'} queued for the next attempt`,async()=>{
    const f=fixture(), queue=f.start();
    f.mark('new');
    const [{id}]=queue.due();
    if (reminder) {
      await queue.deliver(id,async()=>{});
      f.advance(24);
    }
    const deliveries=[];
    const send=async job=>{deliveries.push([job.id,job.name,job.reminder])};
    f.source.exec('ALTER TABLE service_chat RENAME TO unavailable_chat');
    await assert.rejects(queue.deliver(id,send),/no such table: service_chat/);
    assert.deepEqual(deliveries,[]);
    f.source.exec('ALTER TABLE unavailable_chat RENAME TO service_chat');
    f.source.prepare('INSERT INTO service_chat VALUES(?,?,?,?)').run('pilot','100@lid','Contato fictício','Olá');
    const next=f.start();
    assert.deepEqual(next.due(),[{id}]);
    assert.equal(await next.deliver(id,send),'accepted');
    assert.equal(await next.deliver(id,send),'skipped');
    assert.deepEqual(next.due(),[]);
    assert.deepEqual(deliveries,[[id,'Contato fictício',reminder]]);
  });
}

test('an alert updates the existing CRM entry and each stage is recorded once', async()=>{
  const {recordNotice}=await import('../lib/handoff-email.mjs');
  const {mergeService}=await import('../lib/whatsapp-crm.mjs');
  const state={records:[]},event={session:'pilot',jid:'100@lid',day:'2026-11-27',time:Date.UTC(2026,10,27,12),withTeam:true,task:'Retornar atendimento'};
  mergeService(state,event);
  const job={...event,id:'x',opened:event.time,reminder:false};
  assert.ok(recordNotice(state,job));assert.equal(recordNotice(state,job),false);
  assert.ok(recordNotice(state,{...job,reminder:true}).waNotice.reminder);
  assert.equal(state.records.length,3);
});

test('two sessions using the same state database only list and deliver their own notices',async()=>{
  const f=fixture(),a=f.start(),b=handoffs(f.source,f.state,'other',()=>0);
  f.mark('same marker');
  f.source.prepare('INSERT INTO team_handoffs VALUES(?,?,?,1)').run('other','100@lid','same marker');
  const [{id:aid}]=a.due(),other=b.due();
  assert.equal(other.length,1);
  const [{id:bid}]=other;
  assert.notEqual(aid,bid);
  assert.deepEqual(a.due(),[{id:aid}]);
  assert.equal(await b.deliver(aid,()=>assert.fail()),'skipped');
  assert.equal(await b.deliver(bid,async job=>assert.equal(job.session,'other')),'accepted');
  assert.equal(await a.deliver(aid,async job=>assert.equal(job.session,'pilot')),'accepted');
});

test('migration associates pending legacy notices with the original session regardless of startup order',async()=>{
  const {createHash}=await import('node:crypto');
  const f=fixture(),jid='100@lid',marker='old message';
  const id=createHash('sha256').update(JSON.stringify(['other',jid,marker])).digest('hex');
  const pilotId=createHash('sha256').update(JSON.stringify(['pilot',jid,marker])).digest('hex');
  f.state.exec('CREATE TABLE notices(id TEXT PRIMARY KEY,jid TEXT,marker TEXT,opened INTEGER,stage TEXT,retry INTEGER DEFAULT 0);');
  const legacy=f.state.prepare('INSERT INTO notices(id,jid,marker,opened,stage) VALUES(?,?,?,0,?)');
  legacy.run(id,jid,marker,'new');legacy.run(pilotId,jid,marker,'new');
  f.mark(marker);
  f.source.prepare('INSERT INTO team_handoffs VALUES(?,?,?,1)').run('other',jid,marker);
  assert.deepEqual(f.start().due(),[{id:pilotId}]);
  assert.equal(f.state.prepare('SELECT session FROM notices WHERE id=?').get(id).session,null);
  const migrated=handoffs(f.source,f.state,'other',()=>0);
  assert.deepEqual(migrated.due(),[{id}]);
  assert.equal(await migrated.deliver(id,async job=>assert.equal(job.session,'other')),'accepted');
  assert.deepEqual(migrated.due(),[]);
});

test('missing SMTP retries the same handoff, recovers after configuration and never double sends',async()=>{
  const {handoffEmail}=await import('../lib/handoff-email.mjs');
  const {mergeService}=await import('../lib/whatsapp-crm.mjs');
  const f=fixture(),queue=f.start(),panel={records:[]};
  const ownerId='11111111-1111-4111-8111-111111111111',email='owner@example.test';
  const env={ATENDA_HANDOFF_EMAIL_ENABLED:'true',WA_OWNER_EMAIL:email,WA_AKG_SESSION:'pilot'};
  const sent=[];
  const deps={env,lookup:async()=>({state:{email}}),update:async(owner,change)=>{assert.equal(owner.id,ownerId);return change(panel)},
    createTransport:()=>({sendMail:async mail=>{sent.push(mail.messageId)}})};
  const send=job=>handoffEmail({...job,ownerId},deps);
  f.mark('team');
  const [{id}]=queue.due();
  const event={session:'pilot',jid:'100@lid',day:'1969-12-31',time:0,withTeam:true};
  mergeService(panel,event);
  await assert.rejects(queue.deliver(id,send),e=>e.status===503&&e.retryable===true);
  assert.equal(panel.records.find(r=>r.waNotice).waNotice.mail,'pending');
  assert.deepEqual(sent,[]);
  assert.deepEqual(queue.due(),[]);
  f.advance(1);
  assert.deepEqual(queue.due(),[{id}]);
  env.ATENDA_SMTP_USER='equipe@atendadot.com';env.ATENDA_SMTP_PASSWORD='fixture';
  const workingTransport=deps.createTransport;
  for(const failure of [{code:'EAUTH'},{code:'EDNS'},{code:'ESOCKET',originalCode:'ECONNREFUSED'},{code:'ETIMEDOUT',timeoutType:'GREETING_TIMEOUT'}]){
    deps.createTransport=()=>({sendMail:async()=>{throw Object.assign(Error('SMTP indisponível'),failure)}});
    await assert.rejects(queue.deliver(id,send),e=>e.status===503&&e.retryable===true);
    assert.equal(panel.records.find(r=>r.waNotice).waNotice.mail,'pending');
    f.advance(1);
  }
  deps.createTransport=workingTransport;
  f.advance(1);
  assert.equal(await queue.deliver(id,send),'accepted');
  assert.equal(panel.records.find(r=>r.waNotice).waNotice.mail,'sent');
  // Replayed delivery after a new day must not resend a notice from the previous record.
  mergeService(panel,{...event,time:86400000,day:'1970-01-01'});
  assert.deepEqual(await send({...event,id,opened:0,reminder:false}),{accepted:true});
  assert.equal(sent.length,1);
  await assert.rejects(send({...event,id,session:'other',opened:0,reminder:false}),e=>e.status===400);
  await assert.rejects(handoffEmail({...event,id,ownerId,opened:0,reminder:false},{...deps,lookup:async()=>({state:{email:'different@example.test'}})}),e=>e.status===403);
});

test('diagnóstico privado verifica o mesmo SMTP da entrega sem enviar correio nem expor os valores',async()=>{
  const {teamMailStatus,verifyTeamMail}=await import('../lib/notification-email.mjs');
  const env={ATENDA_HANDOFF_EMAIL_ENABLED:'true',WA_OWNER_EMAIL:'owner@example.test',ATENDA_SMTP_USER:'team@atendadot.com'};
  let checks=0,closed=0,failure;
  const transport=options=>{
    assert.equal(options.host,'smtp.hostinger.com');assert.equal(options.port,465);assert.equal(options.secure,true);
    return {verify:async()=>{checks++;if(failure)throw failure},close:()=>{closed++},sendMail:()=>assert.fail('Enviou e-mail durante o diagnóstico.')};
  };
  assert.deepEqual(await verifyTeamMail(env,transport),{enabled:true,configured:false,missing:['ATENDA_SMTP_PASSWORD'],authentication:'not-tested'});
  env.ATENDA_SMTP_PASSWORD='dummy-test-only';
  assert.equal((await verifyTeamMail(env,transport)).authentication,'verified');
  env.ATENDA_TEAM_EMAIL='inválido, outro@example.test';
  assert.deepEqual(teamMailStatus(env).missing,['ATENDA_TEAM_EMAIL']);assert.equal((await verifyTeamMail(env,transport)).authentication,'not-tested');
  delete env.ATENDA_TEAM_EMAIL;
  failure=Object.assign(Error('dummy-test-only'),{code:'EAUTH'});
  assert.equal((await verifyTeamMail(env,transport)).authentication,'rejected');
  failure.code='ECONNECTION';
  const result=await verifyTeamMail(env,transport);
  assert.equal(result.authentication,'unavailable');assert.doesNotMatch(JSON.stringify(result),/dummy-test-only|@/);
  env.ATENDA_HANDOFF_EMAIL_ENABLED='false';
  assert.equal((await verifyTeamMail(env,transport)).authentication,'not-tested');
  assert.equal(checks,3);assert.equal(closed,3);
});

test('an unconfirmed SMTP submission is held across retries and disabled email acknowledges the panel only',async()=>{
  const {handoffEmail}=await import('../lib/handoff-email.mjs');
  const {mergeService}=await import('../lib/whatsapp-crm.mjs');
  const env={ATENDA_HANDOFF_EMAIL_ENABLED:'true',WA_OWNER_EMAIL:'owner@example.test',ATENDA_SMTP_USER:'team@atendadot.com',ATENDA_SMTP_PASSWORD:'fixture'};
  const event={session:'pilot',jid:'100@lid',day:'2026-11-27',time:Date.UTC(2026,10,27,12),withTeam:true};
  const job={...event,id:'a'.repeat(64),opened:event.time,reminder:false,ownerId:'11111111-1111-4111-8111-111111111111'};
  const panel={records:[]};mergeService(panel,event);
  let sends=0;
  const deps={env,lookup:async()=>({state:{email:env.WA_OWNER_EMAIL}}),update:async(_,change)=>change(panel),
    createTransport:()=>({sendMail:async()=>{sends++;throw Object.assign(Error('uncertain'),{code:'ETIMEDOUT',timeoutType:'SOCKET_TIMEOUT'})}})};
  await assert.rejects(handoffEmail(job,deps),e=>e.status===502&&e.retryable===false);
  await assert.rejects(handoffEmail(job,deps),e=>e.status===409&&e.retryable===false);
  assert.equal(sends,1);
  env.ATENDA_HANDOFF_EMAIL_ENABLED='false';
  assert.deepEqual(await handoffEmail({...job,reminder:true},deps),{accepted:true});
  assert.equal(panel.records.find(r=>r.waNotice).waNotice.mail,'panel');
  assert.equal(sends,1);
});

test('a lead shared by two channels cannot attach another channel’s history to the notice',async()=>{
  const {recordNotice}=await import('../lib/handoff-email.mjs');
  const {mergeService,recordId}=await import('../lib/whatsapp-crm.mjs');
  const state={records:[]},jid='5511987654321@s.whatsapp.net';
  const event={session:'pilot',jid,day:'2026-11-27',time:Date.UTC(2026,10,27,12),withTeam:true};
  mergeService(state,event);
  const first=state.records.find(r=>r.section==='services');
  // The existing captured contact is reused across the company's two channels.
  state.records.find(r=>r.section==='leads').captureConsent={phone:jid.split('@')[0]};
  mergeService(state,{...event,session:'other',time:event.time+60000});
  const other=state.records.find(r=>r.id===recordId('service','other',jid,event.day));
  assert.equal(first.related,other.related);
  first.date=''; // A later manual edit preserves its original identity.
  const row=recordNotice(state,{...event,id:'b'.repeat(64),opened:event.time,reminder:false});
  assert.equal(row.id,first.id);
  assert.equal(other.waNotice,undefined);
});

test('SMTP acknowledgement survives a failed panel confirmation and a simultaneous duplicate',async()=>{
  const {handoffEmail}=await import('../lib/handoff-email.mjs');
  const {mergeService}=await import('../lib/whatsapp-crm.mjs');
  const f=fixture(),queue=f.start(),panel={records:[]};
  const env={WA_OWNER_EMAIL:'test@example.test',ATENDA_HANDOFF_EMAIL_ENABLED:'true',ATENDA_SMTP_USER:'team@atendadot.com',ATENDA_SMTP_PASSWORD:'fixture'};
  const event={session:'pilot',jid:'100@lid',day:'1969-12-31',time:0,withTeam:true};
  mergeService(panel,event);
  const ownerId='11111111-1111-4111-8111-111111111111';
  let writes=0,sends=0,submit,submitted;
  const started=new Promise(resolve=>{submitted=resolve});
  const deps={env,lookup:async()=>({state:{email:env.WA_OWNER_EMAIL}}),update:async(_,change)=>{
    const snapshot=structuredClone(panel);
    if(!change(snapshot))return;
    if(++writes===2)throw Error('checkpoint unavailable');
    Object.assign(panel,snapshot);
  },createTransport:()=>({sendMail:async()=>{sends++;submitted();if(sends===1)await new Promise(resolve=>{submit=resolve})}})};
  const send=job=>handoffEmail({...job,ownerId},deps);
  f.mark('open');const [{id}]=queue.due();
  const first=queue.deliver(id,send);
  await started;
  await assert.rejects(send({...event,id,opened:0,reminder:false}),e=>e.status===409&&!e.retryable);
  submit();
  assert.equal(await first,'accepted');
  assert.equal(panel.records.find(r=>r.waNotice).waNotice.mail,'sending');
  assert.equal(await queue.deliver(id,send),'skipped');
  f.advance(24);
  assert.deepEqual(queue.due(),[{id}]);
  assert.equal(await queue.deliver(id,send),'accepted');
  assert.equal(sends,2);
});

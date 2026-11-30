import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {officialSupport} from '../gateway/official-support.mjs';
import {officialSession} from '../lib/official-channel.mjs';
import {phoneNumber,registerAccount} from '../lib/administration.mjs';
import admin from '../api/admin.mjs';

test('o painel exige autenticação para dados e comando do número',async()=>{
  for(const [method,url] of [['GET','/api/admin'],['POST','/api/admin?action=channel']]){
    const res={setHeader(){},end(value){this.data=JSON.parse(value)}};
    await admin({url,method,headers:{},body:{op:'connect'}},res);assert.equal(res.statusCode,401);
  }
  assert.equal(phoneNumber('(11) 99999-8765'),'5511999998765');
  assert.equal(phoneNumber('não definido'),'');
});
test('apenas contas confirmadas com adesão enfileiram boas-vindas para o contato original',async()=>{
  const records=new Map(),jobs=new Map();
  let failQueue=true,attempts=0;
  const storage={
    load:async key=>structuredClone(records.get(key)),
    store:async(key,state,expected)=>{
      const prior=records.get(key);
      if(expected!==prior?.rev)throw Error('precondition failed');
      const rev=String(Number(expected||0)+1);
      records.set(key,{state:structuredClone(state),rev});return {etag:rev};
    },
    schedule:async(id,phone,kind)=>{
      attempts++;
      if(failQueue){failQueue=false;throw Error('fila indisponível')}
      jobs.set(id,{phone,kind});
    }
  };
  const user={id:'00000000-0000-4000-8000-000000000011',email:'cliente@example.test',user_metadata:{atenda_contact:true,atenda_phone:'(11) 99999-8765'}};
  await registerAccount(user,storage);assert.equal(attempts,0);
  user.email_confirmed_at='confirmed';user.user_metadata.atenda_phone='(41) 91234-5678';
  await assert.rejects(registerAccount(user,storage),/fila indisponível/);
  await Promise.all([registerAccount(user,storage),registerAccount(user,storage)]);
  assert.deepEqual([...jobs],[['welcome:5511999998765',{phone:'5511999998765',kind:'welcome'}]]);
  const queuedAttempts=attempts;
  await registerAccount(user,storage);
  await registerAccount({...user,id:'00000000-0000-4000-8000-000000000012',user_metadata:{atenda_contact:false,atenda_phone:'(11) 99999-2222'}},storage);
  assert.equal(attempts,queuedAttempts);
});
test('um envio sem confirmação não é duplicado após reiniciar o suporte oficial',async()=>{
  const db=new DatabaseSync(':memory:'),job={id:'c'.repeat(64),phone:'5511999998765',kind:'welcome',created:Date.now()};
  let sends=0;const acknowledgments=[];
  const services={db,clientSession:'client',voice:{},delivery:async cmd=>{
    if(cmd.op==='pull')return {jobs:[job]};
    acknowledgments.push(cmd.status);
  },gateway:async(path)=>{
    if(path==='sessions')return [{sessionId:officialSession,status:'CONNECTED'}];
    if(path==='sessions/'+officialSession)return {me:{id:'5511111111111@s.whatsapp.net'}};
    if(path.includes('inbox=waiting'))return {chats:[]};
    assert.equal(path,'messages/'+officialSession+'/'+encodeURIComponent(job.phone+'@s.whatsapp.net')+'/send');
    sends++;throw Error('conexão interrompida após o envio');
  }};
  try{
    const first=officialSupport(services);await first.command('resume');await first.tick();
    await officialSupport(services).tick();
    assert.equal(sends,1);assert.deepEqual(acknowledgments,['uncertain']);
  }finally{db.close()}
});
test('sessão isolada, boas-vindas únicas, suporte, adesão, saída e pausa',async()=>{
  const db=new DatabaseSync(':memory:'),jid='5511999998765@s.whatsapp.net',sent=[],receipts=[];
  let status='missing',history=[],job={id:'a'.repeat(64),phone:jid.split('@')[0],kind:'welcome',created:Date.now()};
  const gateway=async(path,body)=>{
    if(path==='sessions'){if(body){assert.equal(body.sessionId,officialSession);status='STOPPED';return {}}return status==='missing'?[]:[{sessionId:officialSession,status}]}
    assert.ok(path.includes(officialSession));
    if(path.endsWith('/start')){assert.equal(body.importHistory,false);status='SCAN_QR';return {}}
    if(path.endsWith('/qr'))return {base64:'data:image/png;base64,AAA='};
    if(path.startsWith('sessions/'))return {me:{id:'5511000000000:1@s.whatsapp.net'}};
    if(path.includes('inbox=waiting'))return {more:false,chats:history.length?[{jid,time:Date.now()}]:[]};
    if(path.startsWith('chat/'))return history;
    if(path.endsWith('/send')){sent.push(body.message.text);return {key:{id:'ok'}}}
    assert.fail(path);
  };
  let usedProfile;
  const services={db,gateway,clientSession:'atenda-piloto',voice:{},draft:async p=>{usedProfile=p;return {text:'Abra o menu Agentes.'}},
    delivery:async req=>{if(req.op==='pull')return {jobs:[job,job]};receipts.push(req.status);return {}}};
  const agent=officialSupport(services);
  assert.equal((await agent.command('status')).state,'missing');assert.equal((await agent.command('connect')).state,'pairing');status='CONNECTED';
  await agent.tick();assert.equal(sent.length,1);assert.deepEqual(receipts,['sent','sent']);
  const incoming=(key,text,ts=Date.now())=>{history=[{keyId:key,content:text,type:'TEXT',timestamp:ts,fromMe:false}]};
  incoming('old','Oi',Date.now()-900000);await agent.tick();assert.equal(sent.length,1);
  incoming('new','Onde está o agente?');await agent.tick();await agent.tick();assert.equal(sent.at(-1),'Abra o menu Agentes.');assert.equal(sent.length,2);
  incoming('off','PARAR');await agent.tick();incoming('skip','teste');await agent.tick();assert.equal(sent.length,3);
  incoming('on','SIM');await agent.tick();assert.equal(sent.length,4);
  await agent.command('pause');incoming('paused','Oi');await agent.tick();assert.equal(sent.length,4);
  assert.equal((await agent.command('finance-on')).finance,true);
  await agent.command('resume');incoming('finance','Minha fatura está paga?');await agent.tick();
  assert.equal(usedProfile.name,'Assessor financeiro');
  assert.match(usedProfile.goal,/Nunca afirme/);
  const restarted=officialSupport(services);assert.equal((await restarted.command('status')).finance,true);
  await restarted.command('finance-off');incoming('support','Minha mensalidade');await restarted.tick();
  assert.equal(usedProfile.name,'Suporte da Atenda');
  assert.throws(()=>officialSupport({...services,clientSession:officialSession}));db.close();
});

test('a verificação de acesso administrativo distingue titular, colega e visitante antes de buscar dados', async t => {
  const owner = '00000000-0000-4000-8000-000000000001';
  const colleague = '00000000-0000-4000-8000-000000000002';
  const config = {ATENDA_ADMIN_ID:owner, SUPABASE_URL:'https://auth.example.test',ATENDA_HANDOFF_EMAIL_ENABLED:'false'};
  for (const [key,value] of Object.entries(config)) {
    const prior = process.env[key];
    process.env[key] = value;
    t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior });
  }
  let identity;
  t.mock.method(globalThis,'fetch', async url => {
    assert.equal(String(url),'https://auth.example.test/auth/v1/user');
    return Response.json({...identity,email_confirmed_at:'confirmed'});
  });
  for (const [id,email,status] of [
    [null,null,401],
    [colleague,'cliente@example.test',403],
    [owner,'cliente@example.test',403],
    [colleague,'hub@groupmf.com.br',403],
    [owner,'hub@groupmf.com.br',200]
  ]) {
    identity = {id,email};
    const res = {setHeader(){}, end(value){this.data=JSON.parse(value)}};
    const headers = id ? {authorization:'Bearer test-fixture'} : {};
    await admin({url:'/api/admin?action=access',method:'GET',headers},res);
    assert.equal(res.statusCode,status);
    if (status === 200) assert.deepEqual(res.data,{admin:true});
    else assert.deepEqual(Object.keys(res.data),['error']);
    await admin({url:'/api/admin?action=verify-team-mail',method:'POST',headers,body:{}},res);
    assert.equal(res.statusCode,status);
    if(status===200)assert.equal(res.data.authentication,'not-tested');
    else assert.deepEqual(Object.keys(res.data),['error']);
  }
});

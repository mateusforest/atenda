import assert from 'node:assert/strict';
import test from 'node:test';
import admin from '../api/admin.mjs';
import billing,{userOf} from '../api/billing.mjs';
import workspace from '../api/workspace.mjs';
import {samePortalOrigin} from '../lib/portal-origin.mjs';
import {callWindows} from '../lib/wa-transport.mjs';
import {handleWhatsApp} from '../api/whatsapp.mjs';

function response(){
  return {headers:{},setHeader(key,value){this.headers[key]=value},writeHead(code){this.statusCode=code},end(body){this.data=JSON.parse(body)}};
}

test('admin exige simultaneamente o UID e o e-mail do proprietário',async t=>{
  const id='11111111-1111-4111-8111-111111111111';
  const env={ATENDA_ADMIN_ID:id,SUPABASE_URL:'https://auth.example.test',SUPABASE_PUBLISHABLE_KEY:'fixture'};
  for(const [key,value] of Object.entries(env)){
    const previous=process.env[key];
    t.after(()=>{if(previous===undefined)delete process.env[key];else process.env[key]=previous});
    process.env[key]=value;
  }
  let identity;
  t.mock.method(globalThis,'fetch',async()=>Response.json({...identity,email_confirmed_at:'now'}));
  for(const [uid,email,status] of [[id,'cliente@example.test',403],['22222222-2222-4222-8222-222222222222','hub@groupmf.com.br',403],[id,'hub@groupmf.com.br',200]]){
    identity={id:uid,email};
    const res=response();
    await admin({method:'GET',url:'/api/admin?action=access',headers:{authorization:'Bearer fixture'}},res);
    assert.equal(res.statusCode,status);
  }
});

test('o painel do WhatsApp só aceita as operações previstas e o cadastro identifica um corpo inválido',async()=>{
  for(const [url,method,code] of [['/api/whatsapp?operation=outra','POST',404],['/api/whatsapp?operation=reply','GET',405]]){
    const res=response();
    await handleWhatsApp({url,method,headers:{'x-atenda-panel':'1'}},res);
    assert.equal(res.statusCode,code);
  }
  const res=response();
  await admin({url:'/api/admin?action=signup',method:'POST',headers:{},body:'{'},res);
  assert.equal(res.statusCode,400);
});

test('formulários da Atenda e dispositivo lembrado respeitam a origem e o protocolo', async()=>{
  const host='portal.example.test';
  assert.equal(samePortalOrigin({host,origin:'https://'+host},true),true);
  assert.equal(samePortalOrigin({host:'localhost:8140',origin:'http://localhost:8140'},true),true);
  assert.equal(samePortalOrigin({host,origin:'http://'+host},true),false);
  assert.equal(samePortalOrigin({host},true),false);
  assert.equal(samePortalOrigin({host}),true);
  for(const action of ['signup','change-password']){
    const res=response();
    await admin({method:'POST',url:'/api/admin?action='+action,headers:{host,'sec-fetch-site':'cross-site'}},res);
    assert.equal(res.statusCode,403);
  }
});

test('métodos não suportados de cobrança são recusados antes de qualquer consulta',async t=>{
  const consult=t.mock.method(globalThis,'fetch',()=>assert.fail('Consulta inesperada'));
  const res=response();
  await billing({method:'OPTIONS',headers:{},url:'/api/billing'},res);
  assert.equal(res.statusCode,405);
  assert.equal(res.headers.Allow,'GET, POST');
  assert.equal(consult.mock.callCount(),0);
});

test('o painel exige e-mail confirmado e trata ações desconhecidas antes do armazenamento',async t=>{
  const originalUrl=process.env.SUPABASE_URL,originalKey=process.env.SUPABASE_PUBLISHABLE_KEY;
  process.env.SUPABASE_URL='https://auth.example.test';process.env.SUPABASE_PUBLISHABLE_KEY='fixture';
  t.after(()=>{
    for(const [k,v] of [['SUPABASE_URL',originalUrl],['SUPABASE_PUBLISHABLE_KEY',originalKey]])
      if(v===undefined)delete process.env[k];else process.env[k]=v;
  });
  let confirmed=false, limited=false;
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.equal(String(url),'https://auth.example.test/auth/v1/user');assert.equal(opts.redirect,'error');
    if(limited)return new Response(null,{status:429});
    return Response.json({id:'11111111-1111-1111-1111-111111111111',email_confirmed_at:confirmed?'now':null});
  });
  for(const action of ['spaces','office','agents','personal-wa','agenda','finance','']){
    const res=response();
    await workspace({method:'GET',url:'/api/workspace'+(action?'?action='+action:''),headers:{authorization:'Bearer fixture'}},res);
    assert.equal(res.statusCode,403);
  }
  confirmed=true;
  const res=response();
  await workspace({method:'GET',url:'/api/workspace?action=desconhecida',headers:{authorization:'Bearer fixture'}},res);
  assert.equal(res.statusCode,404);
  limited=true;
  await assert.rejects(userOf({headers:{authorization:'Bearer fixture'}}),{status:429});
});

test('reinscrever o canal durante um comando do conector não repete o despacho',async()=>{
  let reply,notify,sent=0,closed=0,id;
  const connect=()=>({
    listen(name,cb){reply=cb},channel:{subscribe(cb){notify=cb}},
    async send(name,message){sent++;id=message.id},async close(){closed++}
  });
  const pending=callWindows({op:'status'},connect);
  notify('SUBSCRIBED');notify('SUBSCRIBED');reply({id,data:{ok:true}});
  assert.deepEqual(await pending,{ok:true});notify('SUBSCRIBED');
  assert.equal(sent,1);assert.equal(closed,1);
  const failed=callWindows({op:'status'},connect);
  notify('TIMED_OUT');notify('SUBSCRIBED');
  await assert.rejects(failed,{status:503});assert.equal(sent,1);
});

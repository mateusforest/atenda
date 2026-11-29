import test from 'node:test';
import assert from 'node:assert/strict';
import admin from '../api/admin.mjs';
import {editorMarketing} from '../lib/editor-mf.mjs';
import {syncEditor} from '../ops/editor-mf-sync.mjs';
import {acceptEditorSnapshot} from '../lib/editor-mf-sync.mjs';

const env={EDITOR_MF_URL:'https://editor.example.test',EDITOR_MF_MARKETING_KEY:'emf_mk_test'};
const state={brands:[{id:'a',name:'Marca A'},{id:'b',name:'Marca B'}],posts:[
  {brandId:'a',title:'Post pronto',status:'due',updatedAt:'2026-11-27T10:00:00Z',notes:'nota privada'},
  {brandId:'b',title:'Outro rascunho',status:'draft'}
],inbox:[{author:'contato privado'}],settings:{postiz:{key:'credencial privada'}}};

test('Marketing consulta somente o estado permitido e devolve o resumo da marca escolhida',async()=>{
  const result=await editorMarketing('a',{env,request:async(url,init)=>{
    assert.equal(url,'https://editor.example.test/api/marketing/state');
    assert.equal(init.headers.Authorization,'Bearer emf_mk_test');
    assert.equal(init.redirect,'error');
    assert.equal(init.method,'GET');
    return Response.json(state);
  }});
  assert.equal(result.counts.due,1);
  assert.equal(result.counts.draft,0);
  assert.deepEqual(result.posts,[{title:'Post pronto',status:'due',brandId:'a',updatedAt:'2026-11-27T10:00:00.000Z'}]);
  assert.doesNotMatch(JSON.stringify(result),/privad|credencial/);
});

test('somente o servidor local usa loopback; produção exige HTTPS e chave de Marketing',async()=>{
  const request=async()=>assert.fail('nenhum destino deve receber a credencial');
  assert.deepEqual(await editorMarketing('',{env:{},request}),{configured:false});
  for(const invalid of [{...env,EDITOR_MF_URL:'http://127.0.0.1:4747'},{...env,EDITOR_MF_MARKETING_KEY:'emf_ed_test'},
    {...env,EDITOR_MF_URL:'https://editor.example.test/?destino=outro'}]){
    await assert.rejects(editorMarketing('',{env:invalid,request}),{status:503});
  }
  await editorMarketing('',{env:{},localEditor:true,request:async(url,opts)=>{
    assert.equal(url,'http://127.0.0.1:4747/api/marketing/state');
    assert.deepEqual(opts.headers,{});
    return Response.json(state);
  }});
  await assert.rejects(editorMarketing('',{env,request:async()=>new Response('detalhe privado',{status:401})}),{status:502});
  await assert.rejects(editorMarketing('inexistente',{env,request:async()=>Response.json(state)}),{status:400});
});

test('o endpoint de Marketing nega visitante e conta comum antes de consultar o Editor',async t=>{
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(String(url),'https://auth.example.test/auth/v1/user');
    return Response.json({id:'11111111-1111-1111-1111-111111111111',email_confirmed_at:'2026-11-29'});
  });
  const saved={SUPABASE_URL:process.env.SUPABASE_URL,ATENDA_ADMIN_ID:process.env.ATENDA_ADMIN_ID};
  Object.assign(process.env,{SUPABASE_URL:'https://auth.example.test',ATENDA_ADMIN_ID:'22222222-2222-2222-2222-222222222222'});
  t.after(()=>{for(const [name,value] of Object.entries(saved)){if(value===undefined)delete process.env[name];else process.env[name]=value}});
  for(const [headers,status] of [[{},401],[{authorization:'Bearer example'},403]]){
    const res={setHeader(){},end(){}};
    await admin({url:'/api/admin?action=editor-mf',method:'GET',headers},res);
    assert.equal(res.statusCode,status);
  }
});

test('o espelho envia somente a marca escolhida e lê do painel privado sem expor a API local',async()=>{
  const access={keys:{marketing:'emf_mk_somente_local'},webhooks:{marketing:{secret:'whsec_'+'x'.repeat(30)}}};
  const clock=()=>Date.parse('2026-11-30T02:00:00Z');
  let entry,posted=0,writes=0,header,payload;
  const read=async path=>{assert.equal(path,'administracao/editor-mf/a.json');return structuredClone(entry)};
  const write=async(path,body,rev)=>{assert.equal(path,'administracao/editor-mf/a.json');assert.equal(rev,entry?.rev);entry={state:structuredClone(body),rev:'r'+(++writes)}};
  const remote={env:{},now:clock,read,write};
  const request=async(url,options)=>{
    if(url==='http://127.0.0.1:4747/api/marketing/state'){
      assert.equal(options.headers.Authorization,'Bearer '+access.keys.marketing);
      return Response.json({...state,posts:[...state.posts,{brandId:'a',status:'draft',text:'legenda exclusiva'}]});
    }
    assert.equal(url,'https://atendadot.com/api/admin?action=editor-mf-sync');
    assert.equal(options.redirect,'error');assert.equal(options.method,'POST');
    header=options.headers.Authorization;payload=options.body;posted++;
    assert.doesNotMatch(header,/emf_|whsec_/);
    assert.doesNotMatch(payload,/legenda exclusiva|Marca B|Outro rascunho|inbox|settings|privad|emf_|whsec_/);
    return Response.json(await acceptEditorSnapshot(header,payload,remote));
  };
  const options={brand:'a',access,request,now:clock};
  const preview=await syncEditor(options);
  assert.equal(posted,0);assert.equal(preview.sent,false);
  await assert.rejects(syncEditor({...options,brand:undefined,send:true}),/Escolha a marca/);
  remote.env.EDITOR_MF_SYNC_PAIRING=preview.pairing;
  assert.deepEqual(await editorMarketing('',remote),{configured:false,source:'mirror'});
  await syncEditor({...options,send:true});
  await syncEditor({...options,send:true});
  assert.equal(writes,1);
  const result=await editorMarketing('',remote);
  assert.equal(result.source,'mirror');assert.equal(result.capturedAt,new Date(clock()).toISOString());
  assert.deepEqual(result.brands,[{id:'a',name:'Marca A'}]);assert.equal(result.counts.draft,1);
  assert.equal(result.posts.find(p=>p.status==='draft').title,'Sem título');
  await assert.rejects(editorMarketing('b',remote),{status:400});
  await assert.rejects(acceptEditorSnapshot('Bearer '+access.keys.marketing,payload,remote),{status:401});
  const orig=JSON.parse(payload);
  for(const other of [{...orig,brand:{id:'b',name:'Marca B'}},{...orig,extra:'campo privado'},
    {...orig,posts:[{...orig.posts[0],notes:'privado'}]},{...orig,counts:{...orig.counts,draft:0}},
    {...orig,capturedAt:'2027-01-01T00:00:00.000Z'}]){
    await assert.rejects(acceptEditorSnapshot(header,other,remote),{status:400});
  }
  await acceptEditorSnapshot(header,{...orig,capturedAt:'2026-11-01T00:00:00.000Z'},remote);
  assert.equal(writes,1);
});

test('endpoint de sincronização rejeita visitantes antes de interpretar ou gravar dados',async()=>{
  const res={setHeader(){},end(){}};
  await admin({url:'/api/admin?action=editor-mf-sync',method:'POST',headers:{},body:'{'},res);
  assert.equal(res.statusCode,401);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import admin from '../api/admin.mjs';
import {editorMarketing} from '../lib/editor-mf.mjs';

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

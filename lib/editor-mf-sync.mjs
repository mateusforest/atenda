import {createHash,timingSafeEqual} from 'node:crypto';
import {put} from '@vercel/blob';
import {readWorkspace} from './workspace-blob.mjs';
import {problem} from './subscriptions.mjs';

export const postStates=['draft','review','approved','due','published','failed','rejected'];
const brandPattern=/^[A-Za-z0-9_-]{1,100}$/;
const pathFor=id=>'administracao/editor-mf/'+id+'.json';
const digest=value=>createHash('sha256').update(value).digest();

function pairing(env){
  const [brand,hash,...rest]=(env.EDITOR_MF_SYNC_PAIRING||'').split(':');
  if(!brandPattern.test(brand)||!hash||!/^[a-f0-9]{64}$/.test(hash)||rest.length)
    throw problem(503,'Confira o pareamento da marca do Editor MF no servidor.');
  return {brand,hash};
}

function only(object,keys){
  return object&&typeof object==='object'&&!Array.isArray(object)&&Object.keys(object).length===keys.length&&keys.every(k=>Object.hasOwn(object,k));
}
const instant=value=>typeof value==='string'&&value.length===24&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;

function validSnapshot(body,brand){
  if(!only(body,['capturedAt','brand','counts','posts'])||!instant(body.capturedAt)||
    !only(body.brand,['id','name'])||body.brand.id!==brand||typeof body.brand.name!=='string'||!body.brand.name.trim()||body.brand.name.length>160||
    !only(body.counts,postStates)||!postStates.every(k=>Number.isSafeInteger(body.counts[k])&&body.counts[k]>=0)||
    !Array.isArray(body.posts)||body.posts.length>15)return false;
  const remaining={...body.counts};
  return body.posts.every(post=>{
    if(!only(post,['title','status','updatedAt'])||typeof post.title!=='string'||!post.title.trim()||post.title.length>120||
      !postStates.includes(post.status)||!(post.updatedAt===null||instant(post.updatedAt)))return false;
    remaining[post.status]--;
    return remaining[post.status]>=0;
  });
}

async function store(path,body,rev){
  try{
    await put(path,JSON.stringify(body),{access:'private',contentType:'application/json',addRandomSuffix:false,
      allowOverwrite:!!rev,...(rev?{ifMatch:rev}:{})});
  }catch(error){
    if(error.name==='BlobPreconditionFailedError'||/already exists|precondition/i.test(error.message))throw problem(409,'Outro resumo foi recebido.');
    throw error;
  }
}

export async function acceptEditorSnapshot(header,raw,{env=process.env,read=readWorkspace,write=store,now=Date.now}={}){
  if(typeof header!=='string'||!/^Bearer [a-f0-9]{64}$/.test(header)||!env.EDITOR_MF_SYNC_PAIRING)throw problem(401,'Acesso restrito.');
  const {brand,hash}=pairing(env);
  if(!timingSafeEqual(digest(header.slice(7)),Buffer.from(hash,'hex')))throw problem(401,'Acesso restrito.');
  let body=raw;
  if(typeof raw==='string'){
    if(Buffer.byteLength(raw)>24000)throw problem(413,'Resumo muito grande.');
    try{body=JSON.parse(raw)}catch{throw problem(400,'Resumo de Marketing inválido.')}
  }
  if(!validSnapshot(body,brand)||Date.parse(body.capturedAt)>now()+60000)throw problem(400,'Resumo de Marketing inválido para esta marca.');
  for(let attempt=0;attempt<3;attempt++){
    const current=await read(pathFor(brand));
    // An older request or a retry can arrive after a more recent successful upload.
    if(current?.state?.capturedAt>=body.capturedAt)return {accepted:true};
    try{await write(pathFor(brand),body,current?.rev);return {accepted:true}}
    catch(error){if(error.status!==409)throw error}
  }
  throw problem(409,'Outro resumo foi recebido. Repita a sincronização.');
}

export async function readEditorSnapshot(brand,{env=process.env,read=readWorkspace}={}){
  const configured=pairing(env).brand;
  if(brand&&brand!==configured)throw problem(400,'Escolha a marca vinculada ao Editor MF.');
  const body=(await read(pathFor(configured)))?.state;
  if(!body)return {configured:false,source:'mirror'};
  if(!validSnapshot(body,configured))throw problem(503,'O resumo sincronizado está indisponível.');
  return {configured:true,source:'mirror',capturedAt:body.capturedAt,brands:[body.brand],counts:body.counts,
    posts:body.posts.map(p=>({...p,brandId:configured}))};
}

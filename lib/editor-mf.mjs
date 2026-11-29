import {problem as fault} from './subscriptions.mjs';
import {postStates,readEditorSnapshot} from './editor-mf-sync.mjs';

const localOrigin='http://127.0.0.1:4747';
const statuses=new Set(postStates);
const maxBytes=4*1024*1024;

function connection(env,localEditor){
  if(!env.EDITOR_MF_URL&&!env.EDITOR_MF_MARKETING_KEY){
    return localEditor?{origin:localOrigin,headers:{}}:null;
  }
  let url;
  try{url=new URL(env.EDITOR_MF_URL)}catch{}
  const loopback=localEditor&&url?.origin===localOrigin;
  if(!url||(!loopback&&url.protocol!=='https:')||url.username||url.password||url.pathname!=='/'||url.search||url.hash){
    throw fault(503,'Confira o endereço do Editor MF na configuração do servidor.');
  }
  const key=env.EDITOR_MF_MARKETING_KEY||'';
  if(!/^emf_mk_[\w-]+$/.test(key))throw fault(503,'Configure a chave da área Marketing do Editor MF no servidor.');
  return {origin:url.origin,headers:{Authorization:'Bearer '+key}};
}

async function readState(response){
  if(!response.ok){
    await response.body?.cancel();
    if([401,403].includes(response.status))throw fault(502,'O Editor MF recusou a chave de Marketing.');
    throw fault(502,'O Editor MF está indisponível. Tente atualizar o painel.');
  }
  const chunks=[];
  let size=0;
  for await(const chunk of response.body){
    size+=chunk.length;
    if(size>maxBytes)throw fault(502,'O resumo de Marketing excedeu o limite de leitura.');
    chunks.push(chunk);
  }
  const state=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!Array.isArray(state.brands)||!Array.isArray(state.posts))throw fault(502,'O Editor MF retornou um resumo de Marketing inválido.');
  return state;
}

export async function editorMarketing(brand,{env=process.env,localEditor=false,request=fetch,titlesOnly=false,read}={}){
  const config=connection(env,localEditor);
  if(!config)return env.EDITOR_MF_SYNC_PAIRING?readEditorSnapshot(brand,{env,read}):{configured:false};
  let state;
  try{
    const response=await request(config.origin+'/api/marketing/state',{
      method:'GET',headers:config.headers,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6500)
    });
    state=await readState(response);
  }catch(error){
    if(error.status)throw error;
    throw fault(502,'Confira se o Editor MF está aberto e acessível e tente novamente.');
  }
  const brands=state.brands.filter(b=>typeof b?.id==='string'&&typeof b.name==='string')
    .map(b=>({id:b.id.slice(0,100),name:b.name.slice(0,160)}));
  const brandIds=new Set(brands.map(b=>b.id));
  if(brand&&!brandIds.has(brand))throw fault(400,'Escolha uma marca disponível no Editor MF.');
  const counts=Object.fromEntries([...statuses].map(status=>[status,0]));
  const posts=[];
  for(const post of state.posts){
    if(!post||!statuses.has(post.status)||(brand&&post.brandId!==brand))continue;
    counts[post.status]++;
    const time=Date.parse(post.updatedAt||post.createdAt);
    posts.push({title:String(post.title||(!titlesOnly&&post.text)||'Sem título').trim().slice(0,120)||'Sem título',status:post.status,
      brandId:brandIds.has(post.brandId)?post.brandId:null,updatedAt:Number.isFinite(time)?new Date(time).toISOString():null});
  }
  posts.sort((a,b)=>(b.updatedAt||'').localeCompare(a.updatedAt||''));
  return {configured:true,brands,counts,posts:posts.slice(0,15)};
}

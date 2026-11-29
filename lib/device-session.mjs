import {createCipheriv,createDecipheriv,hkdfSync,randomBytes,randomUUID} from 'node:crypto';
import {fault,uuid} from './wa-transport.mjs';
import {samePortalOrigin} from './portal-origin.mjs';

const cookie='__Host-atenda-device', lifetime=30*86400;
function key(){
  const secret=process.env.WA_BRIDGE_SECRET;
  if(!/^[\da-f]{64}$/i.test(secret||''))throw fault(503,'Proteção do dispositivo indisponível.');
  return hkdfSync('sha256',Buffer.from(secret,'hex'),'atenda-device','sessions-v1',32);
}
function open(value,k,host){
  if(!value)return null;
  try{
    const bytes=Buffer.from(value,'base64url'),d=createDecipheriv('aes-256-gcm',k,bytes.subarray(0,12));
    d.setAAD(Buffer.from(host));d.setAuthTag(bytes.subarray(12,28));
    const state=JSON.parse(Buffer.concat([d.update(bytes.subarray(28)),d.final()]));
    return state.until>Date.now()?state:null;
  }catch{return null}
}
function seal(s,k,host){
  const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',k,iv);c.setAAD(Buffer.from(host));
  const box=Buffer.concat([c.update(JSON.stringify(s)),c.final()]);
  const text=Buffer.concat([iv,c.getAuthTag(),box]).toString('base64url');
  if(text.length>3700)throw fault(409,'Este dispositivo atingiu o limite de contas.');
  return text;
}
async function provider(path,body,bearer){
  const res=await fetch(new URL('/auth/v1/'+path,process.env.SUPABASE_URL),{method:'POST',redirect:'error',signal:AbortSignal.timeout(9000),
    headers:{'Content-Type':'application/json',apikey:process.env.SUPABASE_PUBLISHABLE_KEY,...(bearer?{Authorization:'Bearer '+bearer}:{})},body:JSON.stringify(body)});
  if(!res.ok)throw fault([400,401,403].includes(res.status)?401:503,'Não foi possível renovar esta sessão.');
  return res.status===204?{}:res.json().catch(()=>({}));
}
export async function deviceSession(req,res,body,{secret=key,auth=provider}={}){
  const host=req.headers.host;
  if(req.method!=='POST'||!samePortalOrigin(req.headers,true)||req.headers['x-atenda-device']!=='1'||!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))throw fault(403,'Origem do pedido inválida.');
  const encoded=(req.headers.cookie||'').split(/;\s*/).find(v=>v.startsWith(cookie+'='))?.slice(cookie.length+1);
  const k=secret(),prior=open(encoded,k,host);
  const write=s=>res.setHeader('Set-Cookie',cookie+'='+(s?seal(s,k,host):'')+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+(s?lifetime:0));
  if(body?.op==='forget'){
    if(body.group&&prior&&prior.group!==body.group)throw fault(409,'O dispositivo mudou.');
    write(null);
    if(prior)await Promise.allSettled(Object.values(prior.tokens).map(async token=>{
      const r=await auth('token?grant_type=refresh_token',{refresh_token:token});await auth('logout?scope=local',{},r.access_token);
    }));
    return {forgotten:true};
  }
  const initialize=body?.op==='start';
  if(!initialize&&(!prior||body.group&&body.group!==prior.group))throw fault(401,'Entre de novo para conectar este dispositivo.');
  const state=initialize?{group:randomUUID(),root:body.id,active:body.id,tokens:{}}:prior;
  const add=initialize||body.op==='add';
  if(!add&&body.op!=='restore')throw fault(400,'Operação de sessão inválida.');
  const id=body.id||state.active;
  if(!uuid.test(id)||(!add&&!Object.hasOwn(state.tokens,id)))throw fault(401,'Conta indisponível neste dispositivo.');
  if(body.op==='add'&&body.group!==state.group)throw fault(403,'Conecte o dispositivo antes de adicionar contas.');
  if(add&&!state.tokens[id]&&Object.keys(state.tokens).length>=12)throw fault(409,'Limite de 12 contas por dispositivo.');
  const token=add?body.refresh:state.tokens[id];
  if(typeof token!=='string'||token.length<5||token.length>256)throw fault(400,'Sessão inválida.');
  let result;
  try{result=await auth('token?grant_type=refresh_token',{refresh_token:token})}
  catch(error){
    if(!add&&error.status===401){
      delete state.tokens[id];if(state.active===id)state.active=Object.keys(state.tokens)[0];
      write(state.active?state:null);
    }
    throw error;
  }
  if(result.user?.id!==id||!result.user.email_confirmed_at||!result.refresh_token||!result.access_token)throw fault(401,'A conta autenticada não corresponde à sessão.');
  state.tokens[id]=result.refresh_token;
  if(body.activate!==false)state.active=id;
  state.until=Date.now()+lifetime*1000;
  write(state);
  return {group:state.group,root:state.root,ids:Object.keys(state.tokens),id,email:result.user.email,access_token:result.access_token,
    expires_at:result.expires_at||Math.floor(Date.now()/1000)+(result.expires_in||3600)};
}

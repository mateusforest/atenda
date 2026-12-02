import {createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes} from 'node:crypto';
import {editorMarketing} from './editor-mf.mjs';
import {fault} from './wa-transport.mjs';

const formats={postiz:/^[!-~]{12,500}$/,openai:/^sk-[A-Za-z0-9_-]{15,500}$/,editor:/^emf_mk_[\w-]{1,500}$/};

function encryptionKey(company,env){
  const secret=env.WA_BRIDGE_SECRET;
  if(!/^[a-f0-9]{64}$/i.test(secret||''))throw fault(503,'A proteção de chaves ainda não foi configurada no servidor.');
  return hkdfSync('sha256',Buffer.from(secret,'hex'),company,'atenda-marketing-v1',32);
}

function decrypt(company,provider,saved,env){
const decipher=createDecipheriv('aes-256-gcm',encryptionKey(company,env),Buffer.from(saved.iv,'base64'));
    decipher.setAAD(Buffer.from(provider));
    decipher.setAuthTag(Buffer.from(saved.tag,'base64'));
    const key=Buffer.concat([decipher.update(Buffer.from(saved.box,'base64')),decipher.final()]).toString('utf8');
  return key;
}
async function postiz(key,path,init={},request=fetch){
  const response=await request('https://api.postiz.com/public/v1/'+path,{...init,headers:{...init.headers,Authorization:key},redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Object.assign(fault(502,'Postiz respondeu HTTP '+response.status+'. Confira a conexão no Marketing.'),{providerStatus:response.status});
  return response.json();
}
async function instagramChannels(key,request){
  const channels=await postiz(key,'integrations',{},request);
  return channels.filter(c=>!c.disabled&&['instagram','instagram-standalone'].includes(c.identifier)).map(({id,name,identifier})=>({id,name,identifier}));
}
export function publicationVersion(campaign,post){
  return createHash('sha256').update(JSON.stringify([
    campaign.id,campaign.title,post.id,post.asset,post.caption,post.format,post.plannedDate,post.plannedTime
  ])).digest('hex');
}
export function publicationPath(company,campaign,id){
  return company+'marketing/postiz/'+campaign+'/'+id+'.json';
}
export async function connectedInstagram(company,{read,env=process.env,request=fetch}){
  const config=await read(company+'marketing-integracoes.json');
  if(!config?.state.postiz)throw fault(409,'Conecte o Postiz nas integrações de Marketing.');
  const key=decrypt(company.split('/')[1],'postiz',config.state.postiz,env);
  return {key,channels:await instagramChannels(key,request)};
}
export async function approvePublication(company,campaign,post,body,actor,io){
  const {read,store,request=fetch}=io;
  const version=publicationVersion(campaign,post);
  if(body.version!==version)throw fault(409,'A postagem mudou. Abra a revisão novamente.');
  const path=publicationPath(company,campaign.id,post.id);
  const prior=await read(path);
  if(prior&&prior.state.status!=='retry'){
    if(prior.state.approval?.version!==version||prior.state.approval.channelId!==body.channel)
      throw fault(409,'Já existe um envio para esta peça. Confira o perfil e o agendamento.');
    return prior.state;
  }
  const date=new Date(post.plannedDate+'T'+post.plannedTime+':00-03:00');
  if(!Number.isFinite(date.getTime())||date<=new Date())throw fault(409,'O horário desta peça já passou.');
  const {key,channels}=await connectedInstagram(company,io);
  const channel=channels.find(c=>c.id===body.channel);
  if(!channel)throw fault(400,'Selecione um Instagram conectado.');
  const media=await read(company+'marketing/pecas/'+post.asset+'.json');
  if(!media)throw fault(404,'Imagem indisponível.');
  const form=new FormData();
  form.append('file',new Blob([Buffer.from(media.state.image,'base64')],{type:'image/jpeg'}),'post.jpg');
  const uploaded=await postiz(key,'upload',{method:'POST',body:form},request);
  if(!uploaded?.id||!uploaded.path)throw fault(502,'Postiz não confirmou o envio da imagem.');
  const approval={by:actor,at:new Date().toISOString(),version,channelId:channel.id,scheduledFor:date.toISOString()};
  const pending={status:'pending',channel:channel.name,approval};
  const rev=await store(path,pending,prior?.rev||'');
  const payload={type:'schedule',date:date.toISOString(),shortLink:false,tags:[],posts:[{integration:{id:channel.id},value:[{content:post.caption,image:[{id:uploaded.id,path:uploaded.path}]}],settings:{__type:channel.identifier,post_type:post.format==='story'?'story':'post'}}]};
  let result;
  try{
    result=await postiz(key,'posts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)},request);
  }catch(error){
    // An uncertain delivery must be reconciled before sending the same post again.
    if(![400,401,403,404,413,422,429].includes(error.providerStatus))return pending;
    await store(path,{...pending,status:'retry'},rev);
    throw error;
  }
  if(!Array.isArray(result)||!result[0]?.postId)return pending;
  const confirmed={...pending,status:'scheduled',externalId:result[0].postId};
  await store(path,confirmed,rev);
  return confirmed;
}
export async function marketingIntegrations(company,method,body,{read,store,env=process.env,request=fetch}){
  const path='empresas/'+company+'/marketing-integracoes.json';
  const doc=await read(path), state=doc?.state||{}, rev=doc?.rev||'';
  const summary=(slots,revision)=>({rev:revision,connections:Object.fromEntries(Object.keys(formats).map(key=>[key,!!slots[key]]))});
  if(method==='GET')return summary(state,rev);
  const {provider,op}=body;
  if(!Object.hasOwn(formats,provider)||!['save','remove','test'].includes(op))throw fault(400,'Escolha uma integração válida.');
  if(body.rev!==rev)throw fault(409,'As integrações mudaram. Reabra o painel.');

  if(op==='test'){
    const saved=state[provider];
    if(!saved)throw fault(409,'Salve a chave antes de testar.');
    if(provider==='editor'&&!env.EDITOR_MF_URL)throw fault(503,'O endereço do Editor MF ainda precisa ser configurado na Atenda.');
    const key=decrypt(company,provider,saved,env);
    if(provider==='postiz'){
      const channels=await instagramChannels(key,request);
      return {...summary(state,rev),verified:true,channels};
    }
    if(provider==='editor'){
      await editorMarketing('',{env:{...env,EDITOR_MF_MARKETING_KEY:key},request});
    }else{
      try{
        const response=await request('https://api.openai.com/v1/models',{headers:{Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(6500)});
        await response.body?.cancel();
        if([401,403].includes(response.status))throw fault(422,'A OpenAI recusou a chave ou a permissão de listar modelos.');
        if(!response.ok)throw fault(502,'A OpenAI está indisponível para verificar a chave.');
      }catch(error){if(error.status)throw error;throw fault(502,'Não foi possível conectar à OpenAI.');}
    }
    return {...summary(state,rev),verified:true};
  }

  const next={...state};
  if(op==='remove')delete next[provider];
  else{
    const key=typeof body.key==='string'?body.key.trim():'';
    if(!formats[provider].test(key))throw fault(400,'Confira a chave da integração selecionada.');
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey(company,env),iv);
    cipher.setAAD(Buffer.from(provider));
    const box=Buffer.concat([cipher.update(key,'utf8'),cipher.final()]);
    next[provider]={iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),box:box.toString('base64')};
  }
  return summary(next,await store(path,next,rev));
}

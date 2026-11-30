import {createCipheriv, createDecipheriv, hkdfSync, randomBytes} from 'node:crypto';
import {editorMarketing} from './editor-mf.mjs';
import {fault} from './wa-transport.mjs';

const formats={openai:/^sk-[A-Za-z0-9_-]{15,500}$/,editor:/^emf_mk_[\w-]{1,500}$/};

function encryptionKey(company,env){
  const secret=env.WA_BRIDGE_SECRET;
  if(!/^[a-f0-9]{64}$/i.test(secret||''))throw fault(503,'A proteção de chaves ainda não foi configurada no servidor.');
  return hkdfSync('sha256',Buffer.from(secret,'hex'),company,'atenda-marketing-v1',32);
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
    const decipher=createDecipheriv('aes-256-gcm',encryptionKey(company,env),Buffer.from(saved.iv,'base64'));
    decipher.setAAD(Buffer.from(provider));
    decipher.setAuthTag(Buffer.from(saved.tag,'base64'));
    const key=Buffer.concat([decipher.update(Buffer.from(saved.box,'base64')),decipher.final()]).toString('utf8');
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

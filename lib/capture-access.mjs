import {put} from '@vercel/blob';
import {fault,uuid} from './wa-transport.mjs';
import {readWorkspace} from './workspace-blob.mjs';
import {models} from '../dist/agent-models.mjs';

export function capturePhone(value) {
  const phone=String(value??'').trim();
  if(!/^\+[\d ()-]+$/.test(phone))return '';
  const digits=phone.replace(/\D/g,'');
  return /^[1-9]\d{7,14}$/.test(digits)?digits:'';
}

export async function captureAccess(id,agent,action,read=readWorkspace,suspensionId) {
  if(!uuid.test(id)||!uuid.test(agent))throw fault(400,'Empresa ou Dot inválido.');
  const path='empresas/'+id+'/captacao.json';
  const doc=await read(path);
  const dots=doc?.state.dots||{};
  const status=dots[agent]?.status||'available';
  if(!action||action==='request'&&status!=='available')return {status};
  const next={request:'requested',grant:'approved',revoke:'available'}[action];
  if(!next)throw fault(400,'Ação de captação inválida.');
  if(action==='grant'&&status==='available')throw fault(409,'Solicite uma proposta para este Dot antes da liberação.');
  if(next!==status){
    const team=(await read('empresas/'+id+'/agentes.json'))?.state;
    if(suspensionId&&team?.activation?.id!==suspensionId)throw fault(409,'A suspensão mudou. Atualize a lista de Dots.');
    const dot=team?.team.find(a=>a.id===agent);
    if(action!=='revoke'&&(!dot||dot.archived||!models[dot.model]?.premium))throw fault(409,'Selecione um Dot de Captação e Leads da equipe.');
    const value={dots:{...dots,[agent]:{name:dot?.name||dots[agent]?.name,status:next,updated:new Date().toISOString()}}};
    try{
      await put(path,JSON.stringify(value),{
        access:'private',contentType:'application/json',addRandomSuffix:false,
        allowOverwrite:!!doc,...(doc?{ifMatch:doc.rev}:{})
      });
    }catch(e){
      if(/already exists|precondition/i.test(e.message)||e.name==='BlobPreconditionFailedError')throw fault(409,'A situação mudou. Consulte novamente.');
      throw e;
    }
  }
  return {status:next};
}

export async function captureContext(id,agent,read=readWorkspace) {
  if(!uuid.test(agent)||(await captureAccess(id,agent,null,read)).status!=='approved')throw fault(403,'A captação aguarda liberação comercial.');
  const state=(await read('empresas/'+id+'/agentes.json'))?.state;
  const end=state?.subscriptionEnd;
  if(end?.closed||(Number.isFinite(end?.until)&&end.until<=Date.now()/1000))throw fault(409,'A assinatura foi encerrada.');
  const team=state?.team||[];
  const dot=team.find(a=>a.id===agent);
  if(!dot||!models[dot.model]?.premium||dot.archived||dot.paused||!dot.licensed)throw fault(409,'Ative o Dot de Captação e Leads.');
  // Só com a Captação Ativa paga na assinatura (ativação por /api/billing).
  if(!dot.captureContract)throw fault(402,'A Captação Ativa aguarda a cobrança na assinatura. Ative pelo Dot de Captação e Leads.');
  return dot;
}

export async function captureLeads(id,agent,read=readWorkspace){
  await captureContext(id,agent,read);
  const records=(await read('empresas/'+id+'/painel.json'))?.state.records||[];
  return records.filter(r=>r.section==='leads'&&r.status==='Novo'&&r.captureConsent?.phone&&r.captureConsent.phone===capturePhone(r.contact))
    .map(r=>({phone:r.captureConsent.phone,name:r.name}));
}

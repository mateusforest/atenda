import {get} from '@vercel/blob';
import {todayBR,dueDate} from './subscriptions.mjs';
import {fault,uuid} from './wa-transport.mjs';
import {benefitPath,currentBenefit} from './account-benefit.mjs';

async function snapshot(path){
  const doc=await get(path,{access:'private',useCache:false});
  return doc?new Response(doc.stream).json():null;
}
// Lê os contratos do ambiente de cobrança configurado: produção cobra de verdade, sandbox usa pagamentos de teste.
export async function hasCurrentPayment(userId,{env=process.env,read=snapshot,now=Date.now,captureContract}={}){
  const environment=env.BILLING_ENV;
  if(!['production','sandbox'].includes(environment)||!uuid.test(userId))return false;
  const root='assinaturas/'+environment+'/',pointer=await read(root+'accounts/'+userId+'.json');
  if(!pointer||!uuid.test(pointer.id))return false;
  const s=await read(root+'contracts/'+pointer.id+'.json');
  if(!s?.enrolled||s.owner!==userId)return false;
  if(captureContract&&(pointer.id!==captureContract||s.capture!==true||s.method!=='stripe'||s.status==='canceled'||s.cancelAt&&s.cancelAt<=now()/1000))return false;
  const today=todayBR(new Date(now()));
  return (s.invoices||[]).some(b=>['CAPTURED','CONCLUIDA'].includes(b.status)&&b.date<=today&&(s.method==='stripe'?b.periodEnd>now()/1000:dueDate(b.date,1)>today));
}
// A conta que opera a Atenda (administração e número oficial) não paga a própria mensalidade.
export function billingExempt(userId,{email,env=process.env}={}){
  if(env.ATENDA_ADMIN_ID&&userId===env.ATENDA_ADMIN_ID)return true;
  return !!(email&&env.WA_OWNER_EMAIL&&email.toLowerCase()===env.WA_OWNER_EMAIL.toLowerCase());
}
// Toda resposta gerada pelo Dot usa a chave da Atenda: exige mensalidade paga e vigente.
export async function requireServiceAccess(userId,options={}){
  if(billingExempt(userId,options)||await hasCurrentPayment(userId,options))return;
  const {env=process.env,read=snapshot,now=Date.now}=options;
  const environment=env.BILLING_ENV;
  if(uuid.test(userId)&&['production','sandbox'].includes(environment)&&
    currentBenefit(await read(benefitPath(environment,userId)),now())?.kind==='exemption')return;
  throw fault(402,'O atendimento do Dot requer uma mensalidade vigente. Conclua a assinatura em Mensalidade.');
}

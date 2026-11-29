import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {fault,uuid,callWindows} from './wa-transport.mjs';
import {readWorkspace} from './workspace-blob.mjs';
import {writeTeam} from './company-team.mjs';
import {settleTerms} from './seat-term.mjs';
import {models} from '../dist/agent-models.mjs';

const keyPath=id=>'empresas/'+id+'/chave-eventos-financeiros.json';
const hash=secret=>createHash('sha256').update(secret).digest();
async function channels(id,terms){
  const team=(await terms(id))?.state;
  return {open:!team?.subscriptionEnd?.closed,agents:(team?.team||[]).filter(a=>a.licensed&&!a.paused&&!a.archived&&models[a.model]?.key==='financeiro').map(({id,name})=>({id,name}))};
}
async function payment(id,ref,read){
  const rows=(await read('empresas/'+id+'/painel.json'))?.state.records||[];
  const row=rows.find(r=>r.id===ref&&r.section==='payments');
  if(!row)return null;
  const contact=rows.find(r=>r.id===row.related&&['clients','leads'].includes(r.section));
  return {due:row.date,phone:String(contact?.contact||'').replace(/[\s().-]/g,''),closed:['Pago','Cancelado'].includes(row.status)};
}
export async function dispatchCheck({owner,channel,ref,kind},{read=readWorkspace,terms=settleTerms}={}){
  if(!uuid.test(owner)||typeof ref!=='string')throw fault(400,'Empresa ou referência inválida.');
  const team=await channels(owner,terms);
  if(!team.open||channel&&!team.agents.some(a=>a.id===channel))return {allowed:false};
  if(ref.startsWith('emissor/'))return {allowed:true};
  if(!ref.startsWith('portal/')||!uuid.test(ref.slice(7)))throw fault(400,'Pagamento inválido.');
  const row=await payment(owner,ref.slice(7),read);
  if(!row)return {allowed:false};
  if(row.closed&&kind!=='nota')return {allowed:true,closed:true};
  if(!/^\+[1-9]\d{7,14}$/.test(row.phone)||kind==='lembrete'&&!/^\d{4}-\d{2}-\d{2}$/.test(row.due))return {allowed:false};
  return {allowed:true,...row};
}
export async function issuerEvent(header,event,{read=readWorkspace,relay=callWindows}={}){
  const [id,secret,...rest]=String(header||'').replace(/^Bearer /,'').split('.');
  if(!String(header||'').startsWith('Bearer ')||!uuid.test(id)||rest.length||!/^[\w-]{43}$/.test(secret||''))throw fault(401,'Chave do emissor inválida.');
  const key=(await read(keyPath(id)))?.state;
  if(!key?.digest||!timingSafeEqual(hash(secret),Buffer.from(key.digest,'hex')))throw fault(401,'Chave do emissor inválida.');
  return relay({op:'finance-event',owner:{id,email:key.email},source:'emissor',event});
}
export async function financeResource(user,method,body,{read=readWorkspace,store=writeTeam,relay=callWindows,terms=settleTerms}={}){
  if(!uuid.test(user?.id)||!user.email_confirmed_at)throw fault(403,'Confirme o e-mail da empresa.');
  const owner={id:user.id,email:user.email.toLowerCase()};
  if(method==='GET'){
    const [config,team,numbers,key]=await Promise.all([relay({op:'finance-settings',owner}),channels(owner.id,terms),relay({op:'numbers',owner}),read(keyPath(owner.id))]);
    return {...config,agents:team.agents.filter(a=>numbers.numbers.includes(a.id)),hasKey:!!key?.state.digest};
  }
  if(body?.op==='settings'){
    const {enabled,channel}=body;
    if(enabled){
      const team=await channels(owner.id,terms);
      if(!team.open||channel&&!team.agents.some(a=>a.id===channel))throw fault(409,'Escolha um Financeiro ativo desta empresa.');
      if((await relay({op:'status',owner,channel})).state!=='connected')throw fault(409,'Conecte o WhatsApp escolhido antes de ativar os avisos.');
    }
    return relay({op:'finance-configure',owner,settings:{enabled,channel}});
  }
  if(body?.op==='key'){
    const prior=await read(keyPath(owner.id)),secret=randomBytes(32).toString('base64url');
    await store(keyPath(owner.id),{digest:hash(secret).toString('hex'),email:owner.email},prior?.rev||'');
    return {token:owner.id+'.'+secret};
  }
  if(body?.op!=='document'||!uuid.test(body.ref)||!['boleto.emitido','nota.emitida'].includes(body.tipo))throw fault(400,'Documento ou pagamento inválido.');
  const row=await payment(owner.id,body.ref,read);
  if(!row||row.closed&&body.tipo==='boleto.emitido')throw fault(409,'Selecione uma cobrança em aberto para enviar um boleto.');
  return relay({op:'finance-event',owner,source:'portal',event:{referencia:body.ref,tipo:body.tipo,url:body.url,documento:body.documento,telefone:row.phone,vencimento:row.due}});
}

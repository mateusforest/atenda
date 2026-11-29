import {models} from '../dist/agent-models.mjs';
import {settleTerms} from './seat-term.mjs';
import {callWindows,fault,uuid} from './wa-transport.mjs';

async function teamFor(id,terms){
  const team=(await terms(id))?.state;
  return {open:!team?.subscriptionEnd?.closed,agents:(team?.team||[]).filter(a=>a.licensed&&!a.archived&&!a.paused&&['agendamento','reservas'].includes(models[a.model]?.key)).map(({id,name})=>({id,name}))};
}
export async function agendaAllowed(id,channel,terms=settleTerms){
  if(!uuid.test(id)||typeof channel!=='string'||channel&&!uuid.test(channel))return false;
  const {open,agents}=await teamFor(id,terms);
  return open&&(!channel||agents.some(a=>a.id===channel));
}
export async function agendaResource(user,method,body,{relay=callWindows,terms=settleTerms}={}){
  if(!uuid.test(user?.id)||!user.email_confirmed_at)throw fault(403,'Confirme seu e-mail para acessar a agenda.');
  const owner={id:user.id,email:user.email.toLowerCase()};
  if(method==='GET'){
    const [state,{agents},numbers]=await Promise.all([relay({op:'agenda-list',owner}),teamFor(owner.id,terms),relay({op:'numbers',owner})]);
    return {...state,agents:agents.filter(a=>numbers.numbers.includes(a.id))};
  }
  if(body?.op==='settings'){
    const {channel,enabled}=body;
    if(enabled&&(!await agendaAllowed(owner.id,channel,terms)||(await relay({op:'status',owner,channel})).state!=='connected'))throw fault(409,'Escolha um número conectado da empresa e um Dot ativo.');
    return relay({op:'agenda-configure',owner,settings:{channel,enabled}});
  }
  const {op,request,code,rev,target,title,start,phone}=body||{};
  if(!['book','move','cancel','offer','retire'].includes(op)||!uuid.test(request)||op!=='offer'&&(!Number.isSafeInteger(rev)||typeof code!=='string'))throw fault(400,'Confira os dados da agenda.');
  const digits=String(phone||'').replace(/[\s().-]/g,'');
  if(op==='book'&&!/^\+[1-9]\d{7,14}$/.test(digits))throw fault(400,'Informe o WhatsApp do cliente com + e código do país.');
  return relay({op:'agenda-change',owner,jid:op==='book'?digits.slice(1)+'@s.whatsapp.net':'',change:{op,request,code,rev,target,title,start}});
}

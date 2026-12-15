import {randomUUID} from 'node:crypto';
import {get,put} from '@vercel/blob';
import {readWorkspace} from './workspace-blob.mjs';
import {writeTeam} from './company-team.mjs';
import {fault,uuid} from './wa-transport.mjs';
import {blockedPath,blockedContacts,captureContext,captureLeads,capturePhone} from './capture-access.mjs';
import {approvalFor,checkPlan} from './capture-plan.mjs';
import {fixedFollowup,fixedMessage,openingMessages} from './capture-ai.mjs';
import {lunaKey} from './luna-key.mjs';
import {budgetMember,lunaBudget,meteredReply} from './luna-budget.mjs';
import {phoneKey,samePhone,temperatures} from '../dist/capture-rules.mjs';

// A resposta estruturada precisa de espaço. O teto de conversas comuns do Dot pode ser menor.
export const captureMember=member=>({...member,boost:{level:member.boost?.level||'standard',limit:Math.max(member.boost?.limit||0,1400)}});
export const companyName=async(owner,read=readWorkspace)=>(await read('empresas/'+owner+'/painel.json'))?.state.profile?.company||'';
const filePath=(owner,agent,id)=>'empresas/'+owner+'/captacao/'+agent+'/'+id+'.pdf';
const maxFile=2*1024*1024;

async function writeMessages({owner,member,event,...details},key){
  const apiKey=await key();
  if(!apiKey)throw fault(503,'O Luna ainda precisa de uma chave na administração.');
  return meteredReply({owner,member:captureMember(member),profile:{},history:[],key:apiKey,event,
    generate:async(_profile,_history,options)=>{
      const {messages,outputTokens}=await openingMessages(details,options);
      return {text:messages[0].text,model:'gpt-6-luna',outputTokens,capture:{messages}};
    }});
}

export async function captureResource(user,agent,body,{read=readWorkspace,save=put,key=lunaKey,write=writeMessages,member=budgetMember}={}){
  if(!uuid.test(agent))throw fault(400,'Dot inválido.');
  await captureContext(user.id,agent,read);
  if(body.op==='presentation'){
    const name=typeof body.name==='string'?body.name.replace(/[\\/"\p{Cc}]/gu,' ').trim().slice(-110):'';
    if(!name||typeof body.data!=='string'||body.data.length>maxFile*1.4)throw fault(400,'Envie um PDF de até 2 MB.');
    const bytes=Buffer.from(body.data,'base64');
    if(!bytes.length||bytes.length>maxFile||bytes.subarray(0,5).toString('latin1')!=='%PDF-')throw fault(400,'Envie um PDF de até 2 MB.');
    const id=randomUUID();
    await save(filePath(user.id,agent,id),bytes,{access:'private',addRandomSuffix:false,contentType:'application/pdf'});
    return {id,name:/\.pdf$/i.test(name)?name:name+'.pdf'};
  }
  if(body.op==='preview'){
    const plan=checkPlan(body.plan),name=await companyName(user.id,read);
    if(!name)throw fault(409,'Cadastre o nome da empresa em Configurações para gerar as mensagens.');
    const real=await captureLeads(user.id,agent,read);
    const contacts=[...real.slice(0,3),{name:'Ana'},{name:'Carlos'},{name:'Marina'}].slice(0,3);
    const answer=await write({owner:user.id,member:await member(user.id,agent),event:randomUUID(),plan,company:name,contacts},key);
    if(!answer.capture)throw fault(503,'Não foi possível gerar os exemplos. Confira a franquia de respostas do Dot e tente novamente.');
    return {examples:answer.capture.messages.map((m,i)=>({name:contacts[i].name,...m})),fallback:fixedMessage(plan.message,contacts[0].name),
      followup:plan.followups.max?fixedFollowup(contacts[0].name):'',approval:approvalFor(user.id,agent,plan)};
  }
  throw fault(400,'Operação de captação inválida.');
}

// Chamada pelo conector logo antes do envio. Confere de novo mensalidade, autorização e bloqueio.
export async function campaignMessage(body,{read=readWorkspace,key=lunaKey,write=writeMessages,member=budgetMember,budget=lunaBudget}={}){
  const {owner,agent,phone,step}=body;
  await captureContext(owner,agent,read);
  if(!/^(?:first|follow-[12])$/.test(step)||!capturePhone('+'+phone))throw fault(400,'Contato da campanha inválido.');
  if((await blockedContacts(owner,read))(phone))throw fault(410,'O contato pediu para sair.');
  const panel=(await read('empresas/'+owner+'/painel.json'))?.state;
  const row=panel?.records?.find(r=>r.section==='leads'&&samePhone(r.captureConsent?.phone,phone)&&samePhone(capturePhone(r.contact),phone));
  if(!row||row.optOut||row.status==='Perdido'||step!=='first'&&row.status==='Qualificado')throw fault(410,'O contato não está mais disponível para a campanha.');
  const plan=checkPlan(body.plan),dot=await member(owner,agent,{active:true});
  const usage=await budget(owner,agent).status();
  if(usage.accountUsed>=usage.accountLimit||usage.dotUsed>=usage.dotLimit)throw fault(429,'A franquia de respostas do mês terminou. A campanha aguarda o próximo mês ou um ajuste do limite.');
  const contact={name:row.name,interest:row.leadInterest,origin:row.leadSource?.title};
  const previous=Array.isArray(body.previous)?body.previous.filter(t=>typeof t==='string').slice(-3):[];
  // Conflito no consumo é passageiro. O conector só pausa por mensalidade, liberação ou estado do Dot.
  const retry=error=>{throw error.status===409?fault(503,error.message):error};
  const answer=await write({owner,member:dot,event:['captacao',phoneKey(phone),step,plan.approval.slice(0,16)].join(':'),plan,company:panel.profile?.company||'',contacts:[contact],step,previous},key).catch(retry);
  // Sem a IA, sai a mensagem que o responsável aprovou.
  return answer.capture?.messages?.[0]||{text:step==='first'?fixedMessage(plan.message,row.name):fixedFollowup(row.name),written:false};
}

export async function presentationFile({owner,agent,id},{read=readWorkspace,load=get}={}){
  if(!uuid.test(id))throw fault(400,'Apresentação inválida.');
  await captureContext(owner,agent,read);
  const stored=await load(filePath(owner,agent,id),{access:'private'});
  if(!stored)throw fault(404,'Apresentação indisponível.');
  return Buffer.from(await new Response(stored.stream).arrayBuffer());
}

async function change(path,blank,edit,read,store){
  for(let i=0;i<5;i++){
    const doc=await read(path),state=doc?.state||blank();
    if(!edit(state))return;
    try{await store(path,state,doc?.rev||'');return}catch(e){if(e.status!==409)throw e}
  }
  throw fault(409,'O painel está sendo atualizado. A captação repetirá o registro.');
}
const clip=(value,max)=>typeof value==='string'?value.slice(0,max):'';
// Os eventos podem chegar repetidos depois de uma falha. Aplicar duas vezes dá o mesmo resultado.
export async function campaignEvents({owner,events},{read=readWorkspace,store=writeTeam}={}){
  if(!uuid.test(owner)||!Array.isArray(events)||!events.length||events.length>50||events.some(e=>!/^\d{8,15}$/.test(e?.phone)||!Number.isSafeInteger(e.at)))throw fault(400,'Registro de captação inválido.');
  const outs=events.filter(e=>e.type==='stop');
  if(outs.length)await change(blockedPath(owner),()=>({phones:{}}),state=>{
    state.phones??={};let changed=false;
    for(const e of outs){
      const key=phoneKey(e.phone);
      if(!Object.hasOwn(state.phones,key)){state.phones[key]={at:new Date(e.at).toISOString()};changed=true}
    }
    return changed;
  },read,store);
  await change('empresas/'+owner+'/painel.json',()=>({records:[],sections:[],profile:{},connections:[]}),state=>{
    let changed=false;
    for(const e of events){
      const lead=state.records.find(r=>r.section==='leads'&&samePhone(capturePhone(r.contact),e.phone));
      if(!lead)continue;
      const before=JSON.stringify(lead);
      if(e.type==='stop'){lead.status='Perdido';lead.optOut??=new Date(e.at).toISOString();delete lead.captureConsent}
      else{
        if(lead.status==='Novo')lead.status='Em contato';
        if(Object.hasOwn(temperatures,e.temperature)&&(lead.captureResult?.at||0)<=e.at){
          lead.captureResult={temperature:e.temperature,reason:clip(e.reason,300),summary:clip(e.summary,500),at:e.at,
            answers:(Array.isArray(e.answers)?e.answers:[]).slice(0,8).map(a=>({question:clip(a?.question,200),answer:clip(a?.answer,300)}))};
          if(e.temperature==='quente'&&lead.status==='Em contato')lead.status='Qualificado';
        }
      }
      if(JSON.stringify(lead)!==before){lead.updatedAt=new Date().toISOString();changed=true}
    }
    return changed;
  },read,store);
  return {saved:events.length};
}

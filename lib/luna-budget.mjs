import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {readWorkspace} from './workspace-blob.mjs';
import {writeTeam} from './company-team.mjs';
import {uuid,fault} from './wa-transport.mjs';
import {settleTerms} from './seat-term.mjs';
import {lunaReply} from './luna.mjs';
import {teamQueueText} from '../dist/agent-rules.mjs';

export const budgetHandoff=()=>({handoff:true,text:teamQueueText});
const monthFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'});
const validLimit=n=>Number.isSafeInteger(n)&&n>=0&&n<=100000000;

export async function budgetMember(owner,id,{active=false}={}){
  if(!uuid.test(owner)||!uuid.test(id))throw fault(400,'Selecione um Dot da equipe.');
  const team=(await settleTerms(owner))?.state;
  const member=team?.team?.find(a=>a.id===id&&!a.archived);
  // 423: estado duradouro do Dot. O conector repassa a conversa à equipe em vez de tentar de novo.
  if(!member||team?.subscriptionEnd?.closed||active&&(!member.licensed||member.paused))throw fault(423,'Este Dot está indisponível na equipe.');
  if(member.needsBriefing)throw fault(423,'Configure a função do Dot antes de testar o atendimento.');
  return member;
}

export function lunaBudget(owner,id,{read=readWorkspace,write=writeTeam,now=Date.now}={}){
  if(!uuid.test(owner)||!uuid.test(id))throw fault(400,'Conta ou Dot inválido.');
  const path='empresas/'+owner+'/consumo-luna.json';
  const month=()=>monthFormat.format(now());
  function view(s){
    const used=s.month===month()?s.used:{};
    return {month:month(),accountLimit:s.limit??50000,dotLimit:s.dots?.[id]??10000,dotUsed:used?.[id]??0,
      accountUsed:Object.values(used||{}).reduce((sum,n)=>sum+n,0)};
  }
  async function change(edit){
    for(let i=0;i<12;i++){
      const doc=await read(path),s=structuredClone(doc?.state||{});
      if(s.month!==month())Object.assign(s,{month:month(),used:{}});
      s.dots??={};s.events??={};
      for(const [key,e] of Object.entries(s.events))if(e.at<now()-600000)delete s.events[key];
      const result=edit(s);
      if(!result.write)return result.value;
      try{await write(path,s,doc?.rev||'');return result.value}
      catch(e){if(e.status!==409)throw e;await delay(Math.random()*Math.min(200,10*(i+1)))}
    }
    throw fault(503,'O consumo está sendo atualizado. Tente novamente.');
  }
  return {
    status:()=>change(s=>({value:view(s)})),
    limits:input=>change(s=>{
      if(!validLimit(input.dotLimit)||!validLimit(input.accountLimit))throw fault(400,'Use limites inteiros entre 0 e 100 milhões de tokens.');
      const v=view(s);
      if(input.previousAccount!==v.accountLimit||input.previousDot!==v.dotLimit)throw fault(409,'Os limites mudaram. Reabra a configuração.');
      s.dots[id]=input.dotLimit;s.limit=input.accountLimit;
      return {write:true,value:view(s)};
    }),
    reserve:(requested,event)=>change(s=>{
      const key=createHash('sha256').update(id+'|'+event).digest('hex'),prior=s.events[key];
      if(prior){
        if(prior.answer)return {value:{answer:prior.answer}};
        if(now()-prior.at<65000)throw fault(409,'Resposta em andamento.');
        return {value:{answer:budgetHandoff()}};
      }
      const v=view(s),grant=Math.min(requested,v.accountLimit-v.accountUsed,v.dotLimit-v.dotUsed);
      // Responses requires at least 16 output tokens. Smaller balances cannot fund a turn.
      if(grant<16)return {value:{answer:budgetHandoff()}};
      s.used[id]=(s.used[id]||0)+grant;
      s.events[key]={at:now(),grant,month:s.month};
      return {write:true,value:{key,grant}};
    }),
    finish:(key,actual,answer)=>change(s=>{
      const e=s.events[key];
      if(!e||e.answer)return {};
      if(e.month===s.month&&Number.isSafeInteger(actual)&&actual>=0&&actual<=e.grant)s.used[id]-=e.grant-actual;
      e.answer=answer;
      return {write:true};
    })
  };
}

export async function meteredReply({owner,member,profile,history,key,event=randomUUID(),budget=lunaBudget(owner,member.id),generate=lunaReply}){
  const settings=member.boost||{level:'standard',limit:512};
  const ticket=await budget.reserve(settings.limit,event);
  if(ticket.answer)return ticket.answer;
  let answer,actual;
  try{
    const result=await generate(profile,history,{key,level:settings.level,maxOutputTokens:ticket.grant});
    actual=result.outputTokens;
    answer={text:result.text,model:result.model,level:settings.level,...(actual!=null?{tokens:actual}:{})};
  }catch(e){
    // If the provider's usage is unknown the reservation remains charged, including on timeout.
    actual=e.outputTokens;
    answer=budgetHandoff();
  }
  await budget.finish(ticket.key,actual,answer);
  return answer;
}

// A storage outage must never turn an unmetered inference into a customer reply.
export async function automaticMeteredReply(options){
  try{return await meteredReply(options)}
  catch(e){if(e.status===409)throw e;return budgetHandoff()}
}

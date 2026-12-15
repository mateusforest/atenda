import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {readWorkspace} from './workspace-blob.mjs';
import {writeTeam} from './company-team.mjs';
import {uuid,fault} from './wa-transport.mjs';
import {settleTerms} from './seat-term.mjs';
import {lunaReply} from './luna.mjs';
import {teamQueueText} from '../dist/agent-rules.mjs';
import {models} from '../dist/agent-models.mjs';

export const budgetHandoff=()=>({handoff:true,text:teamQueueText});
const monthFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'});

// Franquia anunciada no plano Empresa: 3.000 respostas por mês e mais 1.000 por Dot padrão adicional pago.
export const includedReplies=3000,extraDotReplies=1000;
// Teto de tokens de saída de uma única resposta (o mesmo limite máximo do Boost na ficha do Dot).
export const maxReplyTokens=2048;
export function planReplies(state,contract){
  const extras=(state?.team||[]).filter((a,i)=>i>0&&a.licensed&&!a.archived&&!models[a.model]?.premium&&contract&&a.seatContract===contract).length;
  return includedReplies+extraDotReplies*extras;
}
const teamAllowance=(owner,read)=>async()=>{
  const state=(await read('empresas/'+owner+'/agentes.json'))?.state;
  const env=process.env.BILLING_ENV||'sandbox';
  if(!state?.team?.some(a=>a.seatContract)||!['production','sandbox'].includes(env))return includedReplies;
  const current=(await read('assinaturas/'+env+'/accounts/'+owner+'.json'))?.state?.id;
  return planReplies(state,current);
};
const sum=values=>Object.values(values||{}).reduce((total,n)=>total+n,0);

export async function budgetMember(owner,id,{active=false}={}){
  if(!uuid.test(owner)||!uuid.test(id))throw fault(400,'Selecione um Dot da equipe.');
  const team=(await settleTerms(owner))?.state;
  const member=team?.team?.find(a=>a.id===id&&!a.archived);
  // 423: estado duradouro do Dot. O conector repassa a conversa à equipe em vez de tentar de novo.
  if(!member||team?.subscriptionEnd?.closed||active&&(!member.licensed||member.paused))throw fault(423,'Este Dot está indisponível na equipe.');
  if(member.needsBriefing)throw fault(423,'Configure a função do Dot antes de testar o atendimento.');
  return member;
}

// Consumo mensal medido em respostas, com o teto da franquia definido pelo servidor.
// A empresa pode reduzir os tetos da conta e de cada Dot, nunca ultrapassar a franquia.
// Os tokens continuam registrados para acompanhar o custo de cada Dot.
export function lunaBudget(owner,id,{read=readWorkspace,write=writeTeam,now=Date.now,allowance=teamAllowance(owner,read)}={}){
  if(!uuid.test(owner)||!uuid.test(id))throw fault(400,'Conta ou Dot inválido.');
  const path='empresas/'+owner+'/consumo-luna.json';
  const month=()=>monthFormat.format(now());
  function view(s,plan){
    const current=s.month===month(),replies=current?s.replies:{},used=current?s.used:{};
    const accountLimit=Math.min(s.replyLimit??(s.limit===0?0:plan),plan);
    const dotLimit=Math.min(s.replyDots?.[id]??(s.dots?.[id]===0?0:accountLimit),accountLimit);
    const legacyAccount=s.replyLimit==null&&Number.isSafeInteger(s.limit);
    const legacyDot=s.replyDots?.[id]==null&&Number.isSafeInteger(s.dots?.[id]);
    return {month:month(),plan,accountLimit,dotLimit,accountUsed:sum(replies),dotUsed:replies?.[id]??0,
      dotTokens:used?.[id]??0,accountTokens:sum(used),
      ...(legacyAccount?{legacyAccountTokens:s.limit}:{}),...(legacyDot?{legacyDotTokens:s.dots[id]}:{})};
  }
  async function change(edit){
    const plan=await allowance();
    for(let i=0;i<12;i++){
      const doc=await read(path),s=structuredClone(doc?.state||{});
      if(s.month!==month())Object.assign(s,{month:month(),used:{},replies:{}});
      s.used??={};s.replies??={};s.replyDots??={};s.events??={};
      for(const [key,e] of Object.entries(s.events))if(e.at<now()-600000)delete s.events[key];
      const result=edit(s,plan);
      if(!result.write)return result.value;
      try{await write(path,s,doc?.rev||'');return result.value}
      catch(e){if(e.status!==409)throw e;await delay(Math.random()*Math.min(200,10*(i+1)))}
    }
    throw fault(503,'O consumo está sendo atualizado. Tente novamente.');
  }
  return {
    status:()=>change((s,plan)=>({value:view(s,plan)})),
    limits:input=>change((s,plan)=>{
      const valid=n=>Number.isSafeInteger(n)&&n>=0&&n<=plan;
      if(!valid(input.dotLimit)||!valid(input.accountLimit))
        throw fault(400,'Use tetos inteiros entre 0 e '+plan.toLocaleString('pt-BR')+' respostas, a franquia mensal do plano.');
      const v=view(s,plan);
      if(input.previousAccount!==v.accountLimit||input.previousDot!==v.dotLimit)throw fault(409,'Os limites mudaram. Reabra a configuração.');
      s.replyDots[id]=input.dotLimit;s.replyLimit=input.accountLimit;
      return {write:true,value:view(s,plan)};
    }),
    reserve:(requested,event)=>change((s,plan)=>{
      const key=createHash('sha256').update(id+'|'+event).digest('hex'),prior=s.events[key];
      if(prior){
        if(prior.answer)return {value:{answer:prior.answer}};
        if(now()-prior.at<65000)throw fault(409,'Resposta em andamento.');
        return {value:{answer:budgetHandoff()}};
      }
      const v=view(s,plan);
      if(v.accountUsed>=v.accountLimit||v.dotUsed>=v.dotLimit)return {value:{answer:budgetHandoff()}};
      // A Responses API exige ao menos 16 tokens de saída; o teto por resposta limita o custo de cada turno.
      const requestedTokens=Number.isSafeInteger(requested)?Math.min(Math.max(requested,16),maxReplyTokens):512;
      const grant=Math.min(requestedTokens,(v.legacyAccountTokens??Infinity)-v.accountTokens,(v.legacyDotTokens??Infinity)-v.dotTokens);
      if(grant<16)return {value:{answer:budgetHandoff()}};
      s.replies[id]=(s.replies[id]||0)+1;
      s.used[id]=(s.used[id]||0)+grant;
      s.events[key]={at:now(),grant,month:s.month};
      return {write:true,value:{key,grant}};
    }),
    finish:(key,actual,answer)=>change(s=>{
      const e=s.events[key];
      if(!e||e.answer)return {};
      if(e.month===s.month&&Number.isSafeInteger(actual)&&actual>=0&&actual<=e.grant){
        s.used[id]-=e.grant-actual;
        // Sem nenhum token gerado, o provedor não respondeu: a resposta não conta na franquia.
        if(actual===0)s.replies[id]=Math.max(0,(s.replies[id]||0)-1);
      }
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
    answer={text:result.text,model:result.model,level:settings.level,...(result.capture?{capture:result.capture}:{}),...(result.handoff?{handoff:true}:{}),...(actual!=null?{tokens:actual}:{})};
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

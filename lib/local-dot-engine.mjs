import {models} from '../dist/agent-models.mjs';
import {routeStation} from './office-publication.mjs';
import {fault} from './wa-transport.mjs';
import {formatAgentProfile,trialReply} from './agent-profile.mjs';

export async function generateLocal({budget,id,level,limit,profile,messages,request=fetch}){
  const reservation=budget.reserve(id,limit),start=Date.now();
  const response=await request('http://127.0.0.1:11434/api/chat',{
    method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(240000),
    body:JSON.stringify({model:'qwen3:8b',stream:false,think:level==='boost',options:{num_predict:reservation.grant,temperature:0,seed:42,num_ctx:4096},
      messages:[{role:'system',content:'Redija somente a resposta ao cliente em português. Use até três frases. Não invente preços, prazos ou ações já executadas. Siga o perfil deste Dot: '+profile},...messages]})
  });
  if(!response.ok)throw fault(503,'Motor local indisponível.');
  const data=await response.json();reservation.finish(data.eval_count);
  return {answer:data.message?.content?.trim(),level,model:'qwen3:8b',tokens:data.eval_count,seconds:Math.round((Date.now()-start)/100)/10,limited:data.done_reason==='length'};
}

// The caller resolves the member inside the authenticated account's team.
export function localMemberReply(member,history,budget,company={},request=fetch){
  if(!member||member.archived)throw fault(404,'Este Dot não está disponível nesta conta.');
  const profile={...member,companyFacts:company.companyFacts,guidelines:company.guidelines};
  return trialReply(async(p,h)=>{
    const {level,limit}=member.boost||{level:'standard',limit:512};
    const reply=await generateLocal({budget,id:member.id,level,limit,profile:formatAgentProfile(p,h),
      messages:h.map(m=>({role:m.fromMe?'assistant':'user',content:m.text.slice(0,1600)})),request});
    if(!reply.answer||reply.limited)throw fault(422,'O motor atingiu o limite antes de concluir a resposta. Confira os limites deste Dot.');
    return {...reply,text:reply.answer};
  },profile,history);
}

export async function localReceptionReply(team,message,budget,{history=[],previousRole,company={},request=fetch}={}){
  const active=team.filter(member=>member.licensed&&!member.paused&&!member.archived);
  const reception=active.find(member=>models[member.model]?.key==='atendimento');
  if(!reception)return {blocked:true,from:'Recepção',to:'Equipe',reason:'A recepção está indisponível.'};
  const stations=[reception,...active.filter(member=>member!==reception)].map(member=>({role:models[member.model]?.key,member}));
  const {role,member}=routeStation(stations,message.text,previousRole);
  const route={from:reception.name,to:member.name,role,level:member.boost?.level||'standard',id:member.id};
  try{
    const reply=await localMemberReply(member,[...history.slice(-11),message],budget,company,request);
    if(reply.handoff)return {...route,blocked:true,reason:'A conversa precisa de uma pessoa da equipe.'};
    return {...route,text:reply.text,tokens:reply.tokens||0,model:reply.model,usage:budget.view(member.id)};
  }catch(e){
    const unavailable=e.status===503||e instanceof TypeError||e.name==='TimeoutError';
    if(!unavailable&&![422,429].includes(e.status))throw e;
    return {...route,blocked:true,reason:unavailable?'Motor local indisponível.':e.message};
  }
}

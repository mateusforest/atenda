import {put} from '@vercel/blob';
import {readWorkspace} from './workspace-blob.mjs';
import {settleTerms} from './seat-term.mjs';
import {uuid,fault} from './wa-transport.mjs';
import {models,customModel,serviceRoles} from '../dist/agent-models.mjs';

const fields=['name','goal','greeting','question','tone','pace','knowledge','handoff'];
function members(value){
  if(!Array.isArray(value)||!value.length||value.length>150||JSON.stringify(value).length>1500000)
    throw fault(400,'Equipe inválida ou muito grande.');
  const ids=new Set();
  return value.map(a=>{
    if(!a || !uuid.test(a.id)||ids.has(a.id)||!Number.isInteger(a.model)||!models[a.model]||
       !fields.every(k=>typeof a[k]==='string'&&a[k].length<=4000)||!a.name.trim())
      throw fault(400,'Configuração de agente inválida.');
    ids.add(a.id);
    const entry={id:a.id,model:a.model,licensed:a.licensed===true,paused:a.paused===true};
    for(const key of fields)entry[key]=a[key];
    if(a.boost!==undefined){
      if(!['standard','boost'].includes(a.boost?.level)||!Number.isInteger(a.boost.limit)||a.boost.limit<64||a.boost.limit>2048)
        throw fault(400,'Confira o nível e o limite de geração do Dot.');
      entry.boost={level:a.boost.level,limit:a.boost.limit};
    }
    if(a.archived===true){entry.archived=true;entry.paused=true;entry.licensed=false}
    if(Number.isInteger(a.avatarHue)&&a.avatarHue>=0&&a.avatarHue<360)entry.avatarHue=a.avatarHue;
    if(a.legacy===true)entry.legacy=true;
    if(a.model===customModel&&a.functions){
      entry.functions={};
      for(const {key} of serviceRoles){
        if(!Object.hasOwn(a.functions,key))continue;
        if(typeof a.functions[key]!=='string'||a.functions[key].length>240)throw fault(400,'Pergunta de função inválida.');
        entry.functions[key]=a.functions[key];
      }
    }
    return entry;
  });
}
export async function writeTeam(path,state,rev){
  try{
    return (await put(path,JSON.stringify(state),{access:'private',contentType:'application/json',addRandomSuffix:false,
      allowOverwrite:!!rev,...(rev?{ifMatch:rev}:{})})).etag;
  }catch(error){
    if(error.name==='BlobPreconditionFailedError'||/already exists|precondition/i.test(error.message))throw fault(409,'A equipe mudou. Reabra o portal antes de salvar.');
    throw error;
  }
}

export async function companyTeam(user,method,body,{read=readWorkspace,store=writeTeam}={}){
  if(!uuid.test(user?.id)||!user.email_confirmed_at)throw fault(403,'Confirme seu e-mail para acessar sua equipe.');
  const path='empresas/'+user.id+'/agentes.json';
  const doc=await settleTerms(user.id,{read,write:store});
  let placeholder=doc?.state.placeholder;
  const team=doc?.state.team||[],rev=doc?.rev||'';
  if(method==='GET')return {team,rev};
  if(doc?.state.activation?.processing)throw fault(409,'Conclua a ativação em andamento antes de editar a equipe.');
  if(body?.rev!==rev)throw fault(409,'A equipe mudou. Reabra o portal antes de salvar.');
  // A Captação Ativa é cobrada na assinatura: a ativação passa por /api/billing (capture-preview e capture-confirm).
  if(body.mode==='activate-capture')throw fault(409,'Ative a Captação Ativa pela assinatura, com a cobrança de R$ 390 por mês.');
  const input=members(body.team);
  let next;
  if(body.mode==='seed'){
    if(team.length)return {team,rev};
    if(input.length!==1)throw fault(400,'Equipe inicial inválida.');
    next=input;placeholder=true;
  }else if(body.mode==='import'){
    const prior=new Set(team.map(a=>a.id));
    const additions=input.filter(a=>!prior.has(a.id));
    if(!additions.length)return {team,rev};
    next=members([...(placeholder?[]:team),...additions]);placeholder=false;
  }else if(body.mode==='save'){next=input;placeholder=false}
  else throw fault(400,'Operação de equipe inválida.');
  if(team.length&&!placeholder&&next[0].id!==team[0].id)throw fault(409,'Preserve o agente incluído do plano.');
  if(team.some(dot=>dot.captureContract&&!next.some(member=>member.id===dot.id)))
    throw fault(409,'Suspenda a Captação Ativa antes de excluir o Dot da equipe.');
  for(const [index,member] of next.entries()){
    const prior=team.find(a=>a.id===member.id);
    if(doc?.state.subscriptionEnd?.closed){member.licensed=false;member.paused=true}
    if(prior&&!!models[prior.model]?.premium!==!!models[member.model]?.premium)throw fault(409,'Adicione um novo Dot para trocar de categoria comercial.');
    if((index>0||models[member.model]?.premium)&&member.licensed&&!prior?.licensed){
      if(body.mode==='import')member.licensed=false;
      else throw fault(409,'Ative o agente pela assinatura.');
    }
    if(prior?.boost&&!member.boost)member.boost=prior.boost;
    if(prior?.seatContract&&member.licensed)member.seatContract=prior.seatContract;
    if(prior?.captureContract)member.captureContract=prior.captureContract;
  }
  const endingSeats=(doc?.state.endingSeats||[]).map(t=>next.some(a=>a.id===t.agent&&a.licensed&&a.seatContract===t.contract)?t:{...t,agent:null});
  return {team:next,rev:await store(path,{team:next,placeholder,endingSeats,modelSales:doc?.state.modelSales,legacyPaidTerm:doc?.state.legacyPaidTerm,subscriptionEnd:doc?.state.subscriptionEnd},rev)};
}

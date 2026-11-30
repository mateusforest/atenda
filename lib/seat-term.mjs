import {models} from '../dist/agent-models.mjs';
import {readWorkspace} from './workspace-blob.mjs';
import {callWindows} from './wa-transport.mjs';

export function paidTerms(state,contract){
  return (state.endingSeats||[]).filter(row=>row.contract===contract);
}

// Sem o item pago na assinatura (removido na Stripe ou revogado), o Dot de Captação deixa de atender.
export function releaseUnpaidCapture(state,contract){
  let changed=false;
  for(const member of state?.team||[]){
    if(models[member.model]?.premium&&member.captureContract&&(contract===undefined||member.captureContract===contract)){
      member.licensed=false;member.paused=true;delete member.captureContract;changed=true;
    }
  }
  return changed;
}

export function finishPlanChange(state,q){
  state.endingSeats??=[];
  if(q.kind==='undo'){
    state.endingSeats=state.endingSeats.filter(t=>t.contract!==q.contract||t.id!==q.term);
  }else if(!state.endingSeats.some(t=>t.id===q.id))
    state.endingSeats.push({id:q.id,contract:q.contract,until:q.renewal,agent:q.agent||null,email:q.email});
  delete state.activation;
}

export async function pausePublished(owner,agent,relay=callWindows){
  let dispatch=relay;
  if(process.env.ATENDA_META_SEED&&owner.email===process.env.WA_OWNER_EMAIL?.toLowerCase()){
    const config=(await (await import('./meta-store.mjs')).read('config'))?.data;
    if(config?.active)dispatch=async cmd=>(await import('./meta-atendimento.mjs')).metaCommand(config,cmd);
  }
  async function pauseIfActive(send,channel){
    const command={op:'automatic',owner,...(channel?{channel}:{})};
    const current=await send({...command,mode:'status'});
    if(current.enabled&&(agent===undefined||current.agent===agent))
      await send({...command,mode:'pause',revision:current.revision});
  }
  await pauseIfActive(dispatch);
  const numbers=agent?[agent]:(await relay({op:'numbers',owner})).numbers;
  for(const channel of numbers)await pauseIfActive(relay,channel);
}

// Stripe webhooks and portal reads share the same conditional write. A failed
// channel pause leaves the expiry durable so a retry can finish it.
export async function settleTerms(ownerId,{contract,periodStart=0,subscription,applied,undone,legacyUntil,capture,now=Math.floor(Date.now()/1000),
  read=readWorkspace,write,pause=pausePublished}={}){
  const path='empresas/'+ownerId+'/agentes.json';
  let doc=await read(path);
  if(!doc&&!subscription?.until)return doc;
  doc??={state:{team:[]},rev:''};
  const state=doc.state;
  let changed=false;
  const store=write||(await import('./company-team.mjs')).writeTeam;
  if(subscription?.active&&state.subscriptionEnd){
    const included=state.team[0];
    if(state.subscriptionEnd.closed&&included&&!included.archived&&!models[included.model]?.premium)included.licensed=true;
    delete state.subscriptionEnd;
    changed=true;
  }
  if(subscription?.until&&(state.subscriptionEnd?.contract!==contract||state.subscriptionEnd.until!==subscription.until)){
    state.subscriptionEnd={contract,until:subscription.until,email:subscription.email};
    changed=true;
  }
  // capture===false: a assinatura está paga e em dia, mas sem o item da Captação Ativa.
  if(capture===false&&contract&&releaseUnpaidCapture(state,contract))changed=true;
  const end=state.subscriptionEnd;
  if(end&&!end.closed&&(now>=end.until||(subscription?.ended&&end.contract===contract))){
    // Persist the deadline before contacting the channel so a failed pause is retryable.
    if(changed)doc.rev=await store(path,state,doc.rev);
    await pause({id:ownerId,email:end.email});
    for(const member of state.team){
      member.licensed=false;member.paused=true;delete member.seatContract;delete member.captureContract;
    }
    state.endingSeats=[];delete state.activation;end.closed=true;
    return {state,rev:await store(path,state,doc.rev)};
  }
  if(end?.closed)return doc;
  const q=state.activation;
  const recovered=!!(q?.processing&&q.contract===contract&&((q.kind==='reduce'&&q.id===applied)||(q.kind==='undo'&&q.id===undone)));
  if(recovered)finishPlanChange(state,q);
  const missed=!!(!recovered&&q?.kind==='undo'&&q.processing&&q.contract===contract&&periodStart>=q.renewal);
  if(missed)delete state.activation;
  const legacy=!!(applied&&legacyUntil>Math.max(now,periodStart)&&!recovered&&state.legacyPaidTerm!==applied&&!paidTerms(state,contract).some(t=>t.id===applied));
  if(legacy){
    state.legacyPaidTerm=applied;
    state.endingSeats??=[];state.endingSeats.push({id:applied,contract,until:legacyUntil,agent:null});
  }
  const pending=state.activation;
  const expired=(state.endingSeats||[]).filter(t=>t.until<=Math.max(now,t.contract===contract?periodStart:0)&&
    !(pending?.kind==='undo'&&pending.processing&&pending.term===t.id));
  if(!changed&&!expired.length&&!recovered&&!legacy&&!missed)return doc;
  for(const row of expired){
    const agent=state.team.find(a=>a.id===row.agent&&a.seatContract===row.contract);
    if(agent){
      await pause({id:ownerId,email:row.email},agent.id);
      agent.licensed=false;agent.paused=true;delete agent.seatContract;
    }
  }
  if(expired.length)state.endingSeats=state.endingSeats.filter(t=>!expired.includes(t));
  return {state,rev:await store(path,state,doc.rev)};
}

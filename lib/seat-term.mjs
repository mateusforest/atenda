import {readWorkspace} from './workspace-blob.mjs';
import {callWindows} from './wa-transport.mjs';

export function paidTerms(state,contract){
  return (state.endingSeats||[]).filter(row=>row.contract===contract);
}

export function finishPlanChange(state,q){
  state.endingSeats??=[];
  if(q.kind==='undo'){
    state.endingSeats=state.endingSeats.filter(t=>t.contract!==q.contract||t.id!==q.term);
  }else if(!state.endingSeats.some(t=>t.id===q.id))
    state.endingSeats.push({id:q.id,contract:q.contract,until:q.renewal,agent:q.agent||null,email:q.email});
  delete state.activation;
}

async function pausePublished(owner,agent){
  let dispatch=callWindows;
  if(process.env.ATENDA_META_SEED&&owner.email===process.env.WA_OWNER_EMAIL?.toLowerCase()){
    const config=(await (await import('./meta-store.mjs')).read('config'))?.data;
    if(config?.active)dispatch=async cmd=>(await import('./meta-atendimento.mjs')).metaCommand(config,cmd);
  }
  const current=await dispatch({op:'automatic',mode:'status',owner});
  if(current.enabled&&current.agent===agent)
    await dispatch({op:'automatic',mode:'pause',owner,revision:current.revision});
}

// Stripe webhooks and portal reads share the same conditional write. A failed
// channel pause leaves the expiry durable so a retry can finish it.
export async function settleTerms(ownerId,{contract,periodStart=0,applied,undone,legacyUntil,now=Math.floor(Date.now()/1000),
  read=readWorkspace,write,pause=pausePublished}={}){
  const path='empresas/'+ownerId+'/agentes.json';
  const doc=await read(path);
  if(!doc)return doc;
  const state=doc.state,q=state.activation;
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
  if(!expired.length&&!recovered&&!legacy&&!missed)return doc;
  for(const row of expired){
    const agent=state.team.find(a=>a.id===row.agent&&a.seatContract===row.contract);
    if(agent){
      await pause({id:ownerId,email:row.email},agent.id);
      agent.licensed=false;agent.paused=true;delete agent.seatContract;
    }
  }
  state.endingSeats=state.endingSeats.filter(t=>!expired.includes(t));
  const store=write||(await import('./company-team.mjs')).writeTeam;
  return {state,rev:await store(path,state,doc.rev)};
}

import {join} from 'node:path';
import {localMemberReply} from '../lib/local-dot-engine.mjs';
import {localDotBudget} from '../lib/local-dot-budget.mjs';
import {officeAnswer} from '../lib/office-publication.mjs';
import {fault,uuid} from '../lib/wa-transport.mjs';
import {cloudDraft} from './automatic.mjs';

// The account's office snapshot chooses the Dot. The worker owns inference and its monthly ledger.
export function localConnectorDraft({stateDir,resolve=(owner,profile,history)=>cloudDraft(profile,history,owner,'station'),request,budgetFor}){
  const budgets=new Map();
  function accountBudget(owner){
    if(!budgets.has(owner))budgets.set(owner,localDotBudget(join(stateDir,'office-budget-'+owner+'.json'),owner));
    return budgets.get(owner);
  }
  return async (profile,history,owner)=>{
    if(!uuid.test(owner))throw fault(403,'Empresa inválida.');
    const turn=await resolve(owner,profile,history);
    const member={...turn.profile,id:turn.station.id,boost:turn.boost};
    const budget=(budgetFor||accountBudget)(owner);
    try{
      const answer=await localMemberReply(member,history,budget,turn.profile,request);
      if(!answer.handoff)return officeAnswer(turn,answer);
    }catch(e){
      if(![422,429,503].includes(e.status)&&e.name!=='TimeoutError'&&!(e instanceof TypeError))throw e;
    }
    return {station:turn.station,handoff:true,text:'Sua conversa está na fila da equipe. Quem assumir já vai receber o histórico.'};
  };
}

// Single-process ledger for the loopback model preview. Reserve before starting inference.
import {readFileSync,writeFileSync,renameSync} from 'node:fs';
export function localDotBudget(file,account){
  let db={};
  try{db=JSON.parse(readFileSync(file,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
  const persist=next=>{writeFileSync(file+'.tmp',JSON.stringify(next));renameSync(file+'.tmp',file);db=next};
  const month=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).format(new Date());
  const error=(status,message)=>Object.assign(Error(message),{status});
  function view(id){
    const key=month(),owner=db[account]||{},used=owner.months?.[key]||{};
    return {month:key,dotLimit:owner.dots?.[id]??10000,accountLimit:owner.limit??50000,dotUsed:used[id]||0,accountUsed:Object.values(used).reduce((a,b)=>a+b,0)};
  }
  function update(edit){
    const next=structuredClone(db),owner=next[account]??={dots:{},months:{}};
    edit(owner);persist(next);
  }
  function limits(id,input){
    for(const value of [input.dotLimit,input.accountLimit])if(!Number.isSafeInteger(value)||value<0||value>100000000)throw error(400,'Use limites entre 0 e 100 milhões de tokens.');
    const old=view(id);
    if(old.accountLimit!==input.previousAccount||old.dotLimit!==input.previousDot)throw error(409,'Os limites mudaram. Reabra a configuração.');
    update(owner=>{owner.dots[id]=input.dotLimit;owner.limit=input.accountLimit});return view(id);
  }
  function reserve(id,requested){
    const v=view(id),balance=v.accountLimit-v.accountUsed,dotBalance=v.dotLimit-v.dotUsed;
    if(balance<=0)throw error(429,'Teto mensal da conta atingido. A geração está bloqueada para todos os Dots.');
    if(dotBalance<=0)throw error(429,'Teto mensal deste Dot atingido. A geração está bloqueada para este Dot.');
    const grant=Math.min(requested,balance,dotBalance);
    update(owner=>{const m=owner.months[v.month]??={};m[id]=(m[id]||0)+grant});
    let settled=false;
    return {grant,finish(actual){
      if(settled||!Number.isSafeInteger(actual)||actual<0||actual>grant)return;
      update(owner=>{owner.months[v.month][id]-=grant-actual});settled=true;
    }};
  }
  return {view,limits,reserve};
}

import {models} from '../dist/agent-models.mjs';
import {randomUUID} from 'node:crypto';
import {basePrice,capturePrice,extraPrice,problem,quote} from './subscriptions.mjs';
import {readWorkspace} from './workspace-blob.mjs';
import {writeTeam} from './company-team.mjs';
import {paidTerms,settleTerms,finishPlanChange} from './seat-term.mjs';
import {checkRecurringIncrease} from './stripe-pix-limit.mjs';

export function seatPlan(sub){
  const rows=sub.items?.data||[];
  const monthly=item=>item.price?.currency==='brl'&&item.price.recurring?.interval==='month'&&item.price.recurring.interval_count===1;
  const base=rows.find(i=>monthly(i)&&i.price.unit_amount===basePrice&&i.quantity===1);
  const extra=rows.find(i=>monthly(i)&&i.price.unit_amount===extraPrice);
  const capture=rows.find(i=>monthly(i)&&i.price.unit_amount===capturePrice&&i.quantity===1);
  if(!base||rows.length!==1+Number(!!extra)+Number(!!capture)||sub.items.has_more)throw problem(409,'Confira os itens da assinatura na Stripe.');
  const seats=1+(extra?.quantity||0);
  return {base,extra,capture,seats,monthly:quote(seats,!!capture),renewal:base.current_period_end};
}

const teamPath=user=>'empresas/'+user.id+'/agentes.json';
const onPlan=(a,contract)=>a.licensed&&a.seatContract===contract.id&&!models[a.model]?.premium;
const occupied=(team,contract)=>1+team.slice(1).filter(a=>onPlan(a,contract)).length;

export async function seatAvailability(user,contract){
  const doc=await settleTerms(user.id),team=doc?.state.team||[];
  const terms=paidTerms(doc?.state||{},contract.id);
  const candidates=team.slice(1).filter(a=>onPlan(a,contract)&&!terms.some(t=>t.agent===a.id));
  return {free:Math.max(0,contract.seats-1-candidates.length),candidates:candidates.map(({id,name})=>({id,name})),
    ending:terms.map(t=>({id:t.id,name:team.find(a=>a.id===t.agent)?.name||'Vaga livre',until:t.until})),
    reducing:doc?.state.activation?.kind==='reduce'&&doc.state.activation.processing===true};
}

async function activeSubscription(api,contract,environment){
  const sub=await api.subscriptions.retrieve(contract.providerId,{expand:['latest_invoice','default_payment_method','default_source']});
  if(sub.metadata?.contract!==contract.id||sub.metadata?.app!=='atenda'||sub.livemode!==(environment==='production'))
    throw problem(409,'Assinatura ou ambiente divergente.');
  if(sub.status!=='active'||sub.latest_invoice?.status!=='paid'||sub.pending_update||sub.cancel_at_period_end)
    throw problem(409,'A assinatura precisa estar ativa e com a fatura paga.');
  return sub;
}

export async function reduceSeat(api,user,contract,order,environment,{read=readWorkspace,write=writeTeam}={}){
  const undo=order.op==='undo-preview'||order.op==='undo-confirm';
  const kind=undo?'undo':'reduce',marker=undo?'atenda_undo':'atenda_reduction';
  if(!contract||contract.owner!==user.id||contract.method!=='stripe'||contract.id!==order.id||!contract.providerId)
    throw problem(409,'Atualize a assinatura antes de reduzir o plano.');
  const path=teamPath(user),doc=await settleTerms(user.id,{read,write}),state=doc?.state||{team:[]};
  let rev=doc?.rev||'';
  const save=async()=>{rev=await write(path,state,rev)};
  const sub=await activeSubscription(api,contract,environment);
  const plan=seatPlan(sub);
  let q=state.activation;
  if(q?.processing&&(q.kind!==kind||q.contract!==contract.id||q.environment!==environment||(undo&&order.term!==q.term)))
    throw problem(409,'Conclua a alteração em andamento antes de reduzir.');
  if(order.op===kind+'-preview'&&!q?.processing){
    const terms=paidTerms(state,contract.id), candidates=state.team.slice(1).filter(a=>onPlan(a,contract)&&!terms.some(t=>t.agent===a.id));
    const term=undo?terms.find(t=>t.id===order.term):null;
    const member=undo?state.team.find(a=>a.id===term?.agent):candidates.find(a=>a.id===order.agent);
    const target=plan.seats+(undo?1:-1);
    let items;
    if(undo){
      if(!term||term.until!==plan.renewal||Date.now()/1000>=term.until)throw problem(409,'Esta redução já terminou ou foi desfeita.');
      await checkRecurringIncrease(api,sub,quote(target,!!plan.capture),plan.renewal);
      items=[plan.extra?{id:plan.extra.id,quantity:target-1}:{price:await extraPriceId(api),quantity:1}];
    }else{
      if(!plan.extra||(order.agent?!member:candidates.length+1>=plan.seats))throw problem(409,'Selecione uma vaga adicional disponível para redução.');
      items=[plan.extra.quantity===1?{id:plan.extra.id,deleted:true}:{id:plan.extra.id,quantity:target-1}];
    }
    const next=await api.invoices.createPreview({subscription:sub.id,subscription_details:{items,proration_behavior:'none'}});
    if(next.currency!=='brl'||next.amount_due!==quote(target,!!plan.capture))throw problem(409,'A próxima fatura inclui outros ajustes. Confira o valor antes de reduzir.');
    q={kind,term:term?.id,id:randomUUID(),contract:contract.id,environment,from:plan.seats,target,items,due:0,agent:member?.id,name:member?.name,email:user.email,
      monthly:next.amount_due,renewal:plan.renewal,date:Math.floor(Date.now()/1000)};
    state.activation=q;await save();
  }
  if(order.op===kind+'-preview')return {reduction:{...publicQuote(q),kind,term:q.term}};
  if(!q&&order.offer&&order.offer===sub.metadata?.[marker])return {reduced:true,undo};
  if(order.op!==kind+'-confirm'||!q||q.kind!==kind||q.id!==order.offer||q.contract!==contract.id||q.environment!==environment||(undo&&q.term!==order.term))
    throw problem(409,'Consulte novamente a prévia da redução.');
  if(sub.metadata?.[marker]!==q.id){
    if(plan.seats!==q.from||plan.renewal!==q.renewal||(undo&&Date.now()/1000>=q.renewal)||(!q.processing&&Date.now()/1000-q.date>600)){
      delete state.activation;await save();throw problem(409,'A prévia mudou. Consulte novamente antes de confirmar.');
    }
    if(undo)await checkRecurringIncrease(api,sub,quote(q.target,!!plan.capture),plan.renewal);
    if(!q.processing){
      if(undo){
        const next=await api.invoices.createPreview({subscription:sub.id,subscription_details:{items:q.items,proration_behavior:'none'}});
        if(next.currency!=='brl'||next.amount_due!==q.monthly)throw problem(409,'A próxima fatura mudou. Consulte novamente antes de confirmar.');
      }
      q.processing=true;await save();
    }
    let changed;
    try{
      changed=await api.subscriptions.update(sub.id,{items:q.items,proration_behavior:'none',metadata:{[marker]:q.id,atenda_term:'paid-through'}},
        {idempotencyKey:'atenda-'+kind+'-'+q.id});
    }catch(error){
      if([400,402,403,404].includes(error.statusCode)){delete state.activation;await save()}
      throw error;
    }
    if(seatPlan(changed).seats!==q.target)throw problem(409,'Aguardando confirmação da redução pela Stripe.');
  }else if(plan.seats!==q.target)throw problem(409,'Confira a quantidade de vagas da assinatura.');
  const next=await api.invoices.createPreview({subscription:sub.id});
  finishPlanChange(state,q);
  try{await save()}catch(error){
    if(error.status!==409)throw error;
    const latest=(await read(path))?.state;
    if(!latest||(undo?paidTerms(latest,contract.id).some(t=>t.id===q.term):!paidTerms(latest,contract.id).some(t=>t.id===q.id)))throw error;
  }
  return {reduced:true,undo,nextAmount:next.amount_due};
}

async function extraPriceId(api,capture=false){
  const key=capture?'atenda_captacao_brl_390_v1':'atenda_agente_adicional_brl_190_v1';
  const amount=capture?capturePrice:extraPrice;
  const found=await api.prices.list({lookup_keys:[key],active:true,limit:1});
  const price=found.data[0]||await api.prices.create({lookup_key:key,currency:'brl',unit_amount:amount,
    recurring:{interval:'month'},product_data:{name:capture?'Atenda · Captação Ativa':'Atenda · Agente adicional'}},{idempotencyKey:key});
  if(price.unit_amount!==amount||price.currency!=='brl'||price.recurring?.interval!=='month'||price.recurring.interval_count!==1)
    throw problem(409,'O preço do agente adicional diverge do plano.');
  return price.id;
}

async function preview(api,sub,items,date,max=extraPrice){
  const result=await api.invoices.createPreview({subscription:sub.id,subscription_details:{
    items,proration_behavior:'always_invoice',proration_date:date
  }});
  if(result.currency!=='brl'||!Number.isSafeInteger(result.amount_due)||result.amount_due<0||result.amount_due>max)
    throw problem(409,'A prévia inclui ajustes adicionais. Confira a assinatura antes de ativar.');
  return result.amount_due;
}

function publicQuote(q){
  const {id,agent,name,until,environment,due,monthly,renewal,target,upgrade,processing}=q;
  return {id,agent,name,until,environment,due,monthly,renewal,target,upgrade,processing:!!processing};
}

export async function activateSeat(api,user,contract,order,environment,{read=readWorkspace,write=writeTeam}={}){
  if(contract?.owner!==user.id||contract.method!=='stripe'||!contract.providerId)
    throw problem(409,'Contrate uma assinatura Stripe para ativar um agente adicional.');
  const path=teamPath(user);
  const doc=await settleTerms(user.id,{read,write});
  const state=doc?.state,team=state?.team||[],member=team.find(a=>a.id===order.agent);
  if(!member||member===team[0])throw problem(400,'Selecione um agente adicional da sua equipe.');
  if(member.needsBriefing)throw problem(409,'Configure a função do Dot antes de contratar a vaga.');
  if(member.archived)throw problem(409,'Escolha um Dot da equipe ativa.');
  const capture=!!models[member.model]?.premium;
  const captureOrder=['capture-preview','capture-confirm'].includes(order.op);
  if(capture!==captureOrder)throw problem(409,'Escolha a contratação correspondente ao Dot.');
  if(!capture&&member.licensed&&member.seatContract===contract.id)return {activated:true};
  let revision=doc.rev;
  const persist=async()=>{revision=await write(path,state,revision)};
  let q=state.activation;
  if(q?.processing&&(q.kind||q.agent!==member.id||q.contract!==contract.id||q.environment!==environment))
    throw problem(409,'Conclua primeiro a alteração em andamento.');
  const sub=await activeSubscription(api,contract,environment);
  const plan=seatPlan(sub);
  if(capture&&team.some(a=>a!==member&&models[a.model]?.premium&&!a.archived&&a.licensed&&a.seatContract===contract.id))
    throw problem(409,'A assinatura já tem um Dot de Captação Ativa. Use esse Dot ou arquive-o para trocar.');
  if(capture&&plan.capture&&member.licensed&&member.seatContract===contract.id&&!q?.processing)return {activated:true};
  if(['seat-preview','capture-preview'].includes(order.op)){
    if(q?.processing)return {offer:publicQuote(q)};
    const terms=paidTerms(state,contract.id);
    const used=occupied(team,contract)-terms.filter(t=>t.agent).length;
    const term=!capture&&used>=plan.seats?terms.find(t=>!t.agent):null;
    const upgrade=capture?!plan.capture:used>=plan.seats&&!term;
    if(!capture&&used>plan.seats)throw problem(409,'A quantidade de agentes vinculados supera as vagas da Stripe.');
    const target=plan.seats+Number(!capture&&upgrade),monthly=quote(target,capture||!!plan.capture),date=Math.floor(Date.now()/1000);
    let items=[],due=0;
    if(upgrade){
      await checkRecurringIncrease(api,sub,monthly,plan.renewal);
      const price=await extraPriceId(api,capture);
      items=capture?[{price,quantity:1}]:[{...(plan.extra?{id:plan.extra.id}:{}),price,quantity:target-1}];
      due=await preview(api,sub,items,date,capture?capturePrice:extraPrice);
    }
    q={id:randomUUID(),agent:member.id,contract:contract.id,environment,date,items,due,monthly,renewal:plan.renewal,from:plan.seats,target,upgrade,term:term?.id,until:term?.until};
    state.activation=q;await persist();
    return {offer:publicQuote(q)};
  }
  if(!['seat-confirm','capture-confirm'].includes(order.op)||!q||q.kind||order.offer!==q.id||q.agent!==member.id||q.contract!==contract.id||q.environment!==environment)
    throw problem(409,'Reabra a prévia para confirmar os valores.');
  const applied=q.upgrade&&sub.metadata?.atenda_seat_change===q.id;
  if(!applied){
    if(plan.seats!==q.from||plan.renewal!==q.renewal||quote(q.target,!!plan.capture||capture)!==q.monthly||
      capture&&!!plan.capture===q.upgrade||(!q.processing&&Date.now()/1000-q.date>600)){
      delete state.activation;await persist();throw problem(409,'A prévia expirou ou a assinatura mudou. Consulte novamente.');
    }
    if(q.upgrade){
      await checkRecurringIncrease(api,sub,q.monthly,plan.renewal);
      if(!q.processing){
        if(await preview(api,sub,q.items,q.date,capture?capturePrice:extraPrice)!==q.due)throw problem(409,'O valor mudou. Consulte novamente.');
        q.processing=true;q.confirmedAt=Date.now();await persist();
      }
      let updated;
      try{
        updated=await api.subscriptions.update(sub.id,{items:q.items,proration_date:q.date,proration_behavior:'always_invoice',
          payment_behavior:'error_if_incomplete',metadata:{atenda_seat_change:q.id},expand:['latest_invoice']},
          {idempotencyKey:'atenda-seat-'+q.id});
      }catch(error){
        if([400,402,403,404].includes(error.statusCode)){
          delete state.activation;await persist();
          throw problem(error.statusCode===402?402:409,error.statusCode===402?'Pagamento recusado. Confira o meio de pagamento antes de tentar de novo.':'A Stripe recusou a alteração: '+(error.code||error.type||'parâmetros inválidos')+'.');
        }
        throw error;
      }
      const actual=seatPlan(updated);
      if(updated.latest_invoice?.status!=='paid'||actual.seats!==q.target||actual.monthly!==q.monthly)
        throw problem(409,'Aguardando confirmação da vaga pela Stripe. Consulte a ativação novamente.');
    }
  }else if(plan.seats!==q.target||plan.monthly!==q.monthly)throw problem(409,'A assinatura mudou. Confira a mensalidade.');
  if(q.term){
    const term=paidTerms(state,contract.id).find(t=>t.id===q.term&&!t.agent&&t.until>Date.now()/1000);
    if(!term)throw problem(409,'A vaga temporária expirou. Consulte novamente.');
    term.agent=member.id;term.email=user.email;
  }
  if(q.upgrade){
    const month=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).format(q.confirmedAt||q.date*1000);
    const history=state.modelSales??={};
    const counts=(history[environment]??={})[month]??={};
    const model=models[member.model]?.name||'Personalizado';
    counts[model]=(counts[model]||0)+1;
  }
  member.licensed=true;member.paused=false;member.seatContract=contract.id;
  delete state.activation;await persist();
  return {activated:true};
}

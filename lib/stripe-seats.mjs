import {models} from '../dist/agent-models.mjs';
import {randomUUID} from 'node:crypto';
import {basePrice,extraPrice,capturePrice,problem,quote} from './subscriptions.mjs';
import {readWorkspace} from './workspace-blob.mjs';
import {writeTeam} from './company-team.mjs';
import {paidTerms,settleTerms,finishPlanChange} from './seat-term.mjs';
import {checkRecurringIncrease} from './stripe-pix-limit.mjs';
import {captureAccess} from './capture-access.mjs';

// Itens reconhecidos: mensalidade base, vagas de Dot padrão e o adicional Captação Ativa (no máximo um).
export function seatPlan(sub){
  const rows=sub.items?.data||[];
  const monthly=item=>item.price?.currency==='brl'&&item.price.recurring?.interval==='month'&&item.price.recurring.interval_count===1;
  const base=rows.find(i=>monthly(i)&&i.price.unit_amount===basePrice&&i.quantity===1);
  const extra=rows.find(i=>monthly(i)&&i.price.unit_amount===extraPrice);
  const capture=rows.find(i=>monthly(i)&&i.price.unit_amount===capturePrice&&i.quantity===1);
  if(!base||rows.length!==1+(extra?1:0)+(capture?1:0)||sub.items.has_more)throw problem(409,'Confira os itens da assinatura na Stripe.');
  const seats=1+(extra?.quantity||0);
  return {base,extra,capture,seats,monthly:monthlyFor(seats,!!capture),renewal:base.current_period_end};
}
const monthlyFor=(seats,capture)=>quote(seats)+(capture?capturePrice:0);

const teamPath=user=>'empresas/'+user.id+'/agentes.json';
const occupied=(team,contract)=>1+team.slice(1).filter(a=>a.licensed&&a.seatContract===contract.id).length;

export async function seatAvailability(user,contract){
  const doc=await settleTerms(user.id),team=doc?.state.team||[];
  const terms=paidTerms(doc?.state||{},contract.id);
  const candidates=team.slice(1).filter(a=>a.licensed&&a.seatContract===contract.id&&!terms.some(t=>t.agent===a.id));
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
    const terms=paidTerms(state,contract.id), candidates=state.team.slice(1).filter(a=>a.licensed&&a.seatContract===contract.id&&!terms.some(t=>t.agent===a.id));
    const term=undo?terms.find(t=>t.id===order.term):null;
    const member=undo?state.team.find(a=>a.id===term?.agent):candidates.find(a=>a.id===order.agent);
    const target=plan.seats+(undo?1:-1);
    let items;
    if(undo){
      if(!term||term.until!==plan.renewal||Date.now()/1000>=term.until)throw problem(409,'Esta redução já terminou ou foi desfeita.');
      await checkRecurringIncrease(api,sub,monthlyFor(target,!!plan.capture),plan.renewal);
      items=[plan.extra?{id:plan.extra.id,quantity:target-1}:{price:await extraPriceId(api),quantity:1}];
    }else{
      if(!plan.extra||(order.agent?!member:candidates.length+1>=plan.seats))throw problem(409,'Selecione uma vaga adicional disponível para redução.');
      items=[plan.extra.quantity===1?{id:plan.extra.id,deleted:true}:{id:plan.extra.id,quantity:target-1}];
    }
    const next=await api.invoices.createPreview({subscription:sub.id,subscription_details:{items,proration_behavior:'none'}});
    if(next.currency!=='brl'||next.amount_due!==monthlyFor(target,!!plan.capture))throw problem(409,'A próxima fatura inclui outros ajustes. Confira o valor antes de reduzir.');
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
    if(undo)await checkRecurringIncrease(api,sub,monthlyFor(q.target,!!plan.capture),plan.renewal);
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

async function extraPriceId(api){
  const key='atenda_agente_adicional_brl_190_v1';
  const found=await api.prices.list({lookup_keys:[key],active:true,limit:1});
  const price=found.data[0]||await api.prices.create({lookup_key:key,currency:'brl',unit_amount:extraPrice,
    recurring:{interval:'month'},product_data:{name:'Atenda · Agente adicional'}},{idempotencyKey:key});
  if(price.unit_amount!==extraPrice||price.currency!=='brl'||price.recurring?.interval!=='month'||price.recurring.interval_count!==1)
    throw problem(409,'O preço do agente adicional diverge do plano.');
  return price.id;
}

async function capturePriceId(api){
  const key='atenda_captacao_ativa_brl_390_v1';
  const found=await api.prices.list({lookup_keys:[key],active:true,limit:1});
  const price=found.data[0]||await api.prices.create({lookup_key:key,currency:'brl',unit_amount:capturePrice,
    recurring:{interval:'month'},product_data:{name:'Atenda · Captação Ativa'}},{idempotencyKey:key});
  if(price.unit_amount!==capturePrice||price.currency!=='brl'||price.recurring?.interval!=='month'||price.recurring.interval_count!==1)
    throw problem(409,'O preço da Captação Ativa diverge do plano.');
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
  if(member.archived||models[member.model]?.premium)throw problem(409,'Escolha um Dot padrão da equipe ativa para usar uma vaga.');
  if(member.licensed&&member.seatContract===contract.id)return {activated:true};
  let revision=doc.rev;
  const persist=async()=>{revision=await write(path,state,revision)};
  let q=state.activation;
  if(q?.processing&&(q.kind||q.agent!==member.id||q.contract!==contract.id||q.environment!==environment))
    throw problem(409,'Conclua primeiro a alteração em andamento.');
  const sub=await activeSubscription(api,contract,environment);
  const plan=seatPlan(sub);
  if(order.op==='seat-preview'){
    if(q?.processing)return {offer:publicQuote(q)};
    const terms=paidTerms(state,contract.id);
    const used=occupied(team,contract)-terms.filter(t=>t.agent).length;
    const term=used>=plan.seats?terms.find(t=>!t.agent):null;
    const upgrade=used>=plan.seats&&!term;
    if(used>plan.seats)throw problem(409,'A quantidade de agentes vinculados supera as vagas da Stripe.');
    const target=plan.seats+Number(upgrade),monthly=monthlyFor(target,!!plan.capture),date=Math.floor(Date.now()/1000);
    let items=[],due=0;
    if(upgrade){
      await checkRecurringIncrease(api,sub,monthly,plan.renewal);
      const price=await extraPriceId(api);
      items=[{...(plan.extra?{id:plan.extra.id}:{}),price,quantity:target-1}];
      due=await preview(api,sub,items,date);
    }
    q={id:randomUUID(),agent:member.id,contract:contract.id,environment,date,items,due,monthly,renewal:plan.renewal,from:plan.seats,target,upgrade,term:term?.id,until:term?.until};
    state.activation=q;await persist();
    return {offer:publicQuote(q)};
  }
  if(order.op!=='seat-confirm'||!q||q.kind||order.offer!==q.id||q.agent!==member.id||q.contract!==contract.id||q.environment!==environment)
    throw problem(409,'Reabra a prévia para confirmar os valores.');
  const applied=q.upgrade&&sub.metadata?.atenda_seat_change===q.id;
  if(!applied){
    if(plan.seats!==q.from||plan.renewal!==q.renewal||(!q.processing&&Date.now()/1000-q.date>600)){
      delete state.activation;await persist();throw problem(409,'A prévia expirou ou a assinatura mudou. Consulte novamente.');
    }
    if(q.upgrade){
      await checkRecurringIncrease(api,sub,monthlyFor(q.target,!!plan.capture),plan.renewal);
      if(!q.processing){
        if(await preview(api,sub,q.items,q.date)!==q.due)throw problem(409,'O valor mudou. Consulte novamente.');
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
      if(updated.latest_invoice?.status!=='paid'||seatPlan(updated).seats!==q.target)
        throw problem(409,'Aguardando confirmação da vaga pela Stripe. Consulte a ativação novamente.');
    }
  }else if(plan.seats!==q.target)throw problem(409,'A quantidade de vagas mudou. Confira a assinatura.');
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

// Captação Ativa: depois da liberação comercial, entra como item de R$ 390/mês na assinatura Stripe.
// A cobrança proporcional do dia precisa ser paga antes de o Dot de Captação ser ativado.
export async function activateCapture(api,user,contract,order,environment,{read=readWorkspace,write=writeTeam,access=captureAccess,syncBilling}={}){
  if(contract?.owner!==user.id||contract.method!=='stripe'||!contract.providerId)
    throw problem(409,'A Captação Ativa é cobrada na assinatura Empresa. Conclua a assinatura antes de ativar.');
  const path=teamPath(user);
  const doc=await settleTerms(user.id,{read,write});
  const state=doc?.state,team=state?.team||[],member=team.find(a=>a.id===order.agent);
  if(!member||member.archived||!models[member.model]?.premium)throw problem(409,'Selecione um Dot de Captação e Leads da equipe.');
  if(state.subscriptionEnd?.closed)throw problem(409,'A assinatura foi encerrada.');
  if((await access(user.id,member.id,null,read)).status!=='approved')throw problem(403,'A captação aguarda liberação comercial.');
  const holder=team.find(a=>models[a.model]?.premium&&a.captureContract===contract.id);
  if(holder&&holder.id!==member.id)throw problem(409,'A assinatura já inclui a Captação Ativa de outro Dot.');
  let revision=doc.rev;
  const persist=async()=>{revision=await write(path,state,revision)};
  let q=state.activation;
  if(q?.processing&&(q.kind!=='capture'||q.agent!==member.id||q.contract!==contract.id||q.environment!==environment))
    throw problem(409,'Conclua primeiro a alteração em andamento.');
  const sub=await activeSubscription(api,contract,environment);
  const plan=seatPlan(sub);
  if(holder&&member.licensed&&plan.capture&&!member.paused&&!q)return {activated:true};
  if(order.op==='capture-preview'){
    if(q?.processing)return {offer:publicQuote(q)};
    const date=Math.floor(Date.now()/1000),monthly=monthlyFor(plan.seats,true);
    let items=[],due=0;
    if(!plan.capture){
      await checkRecurringIncrease(api,sub,monthly,plan.renewal);
      items=[{price:await capturePriceId(api),quantity:1}];
      due=await preview(api,sub,items,date,capturePrice);
    }
    q={kind:'capture',id:randomUUID(),agent:member.id,name:member.name,contract:contract.id,environment,date,items,due,monthly,
      renewal:plan.renewal,from:plan.monthly,target:plan.seats,upgrade:!plan.capture};
    state.activation=q;await persist();
    return {offer:publicQuote(q)};
  }
  if(order.op!=='capture-confirm'||!q||q.kind!=='capture'||order.offer!==q.id||q.agent!==member.id||q.contract!==contract.id||q.environment!==environment)
    throw problem(409,'Reabra a prévia para confirmar os valores.');
  const applied=sub.metadata?.atenda_capture_change===q.id;
  if(q.upgrade&&!applied){
    if(plan.capture||plan.monthly!==q.from||plan.renewal!==q.renewal||(!q.processing&&Date.now()/1000-q.date>600)){
      delete state.activation;await persist();throw problem(409,'A prévia expirou ou a assinatura mudou. Consulte novamente.');
    }
    await checkRecurringIncrease(api,sub,q.monthly,plan.renewal);
    if(!q.processing){
      if(await preview(api,sub,q.items,q.date,capturePrice)!==q.due)throw problem(409,'O valor mudou. Consulte novamente.');
      q.processing=true;q.confirmedAt=Date.now();await persist();
    }
    let updated;
    try{
      updated=await api.subscriptions.update(sub.id,{items:q.items,proration_date:q.date,proration_behavior:'always_invoice',
        payment_behavior:'error_if_incomplete',metadata:{atenda_capture_change:q.id},expand:['latest_invoice']},
        {idempotencyKey:'atenda-capture-'+q.id});
    }catch(error){
      if([400,402,403,404].includes(error.statusCode)){
        delete state.activation;await persist();
        throw problem(error.statusCode===402?402:409,error.statusCode===402?'Pagamento recusado. Confira o meio de pagamento antes de tentar de novo.':'A Stripe recusou a alteração: '+(error.code||error.type||'parâmetros inválidos')+'.');
      }
      throw error;
    }
    if(updated.latest_invoice?.status!=='paid'||!seatPlan(updated).capture)
      throw problem(409,'Aguardando confirmação da Captação pela Stripe. Consulte a ativação novamente.');
  }else if(!plan.capture)throw problem(409,'A assinatura não inclui a Captação Ativa. Consulte novamente.');
  if(syncBilling)await syncBilling(api,user.id,contract.id,environment);
  if(q.upgrade){
    const month=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).format(q.confirmedAt||q.date*1000);
    const counts=((state.modelSales??={})[environment]??={})[month]??={};
    const model=models[member.model].name;
    counts[model]=(counts[model]||0)+1;
  }
  member.licensed=true;member.paused=false;member.captureContract=contract.id;
  delete state.activation;await persist();
  return {activated:true};
}

async function captureSubscription(api,account,contractId,environment,contractOf){
  const contract=await contractOf(contractId);
  if(contract?.id!==contractId||contract.owner!==account||contract.method!=='stripe'||!contract.providerId)
    throw problem(409,'Confira a assinatura vinculada a este Dot antes de suspender a cobrança.');
  if(!api)throw problem(503,'A Stripe está indisponível. Retome a suspensão quando a conexão voltar.');
  const sub=await api.subscriptions.retrieve(contract.providerId);
  if(sub.metadata?.contract!==contractId||sub.metadata?.app!=='atenda'||sub.livemode!==(environment==='production'))
    throw problem(409,'Assinatura ou ambiente divergente.');
  return sub;
}

export async function revokeCapture(api,account,agent,environment,{read=readWorkspace,write=writeTeam,access=captureAccess,contractOf,syncBilling}={}){
  const approval=await access(account,agent,null,read);
  const path='empresas/'+account+'/agentes.json',doc=await read(path);
  const member=doc?.state.team?.find(a=>a.id===agent);
  if(!member||!models[member.model]?.premium)return access(account,agent,'revoke',read);

  const state=doc.state,previous=state.activation;
  const resuming=previous?.kind==='capture-revoke'&&previous.agent===agent&&previous.environment===environment;
  if(previous?.processing&&!resuming)throw problem(409,'Conclua primeiro a alteração da assinatura em andamento.');
  if(!resuming&&!member.captureContract&&!member.licensed&&approval.status==='available')return approval;

  let revision=doc.rev,sub;
  if(!resuming){
    const contract=member.captureContract||null;
    if(contract&&state.team.some(a=>a.id!==agent&&a.captureContract===contract))
      throw problem(409,'Mais de um Dot está vinculado ao mesmo adicional. Confira a equipe antes de suspender.');
    // A mesma revisão que identifica o titular reserva a operação antes de alterar a assinatura.
    if(contract)sub=await captureSubscription(api,account,contract,environment,contractOf);
    const item=sub&&!['canceled','incomplete_expired'].includes(sub.status)?seatPlan(sub).capture?.id:null;
    state.activation={id:randomUUID(),kind:'capture-revoke',processing:true,agent,environment,contract,item:item||null};
    if(!contract&&previous&&previous.agent!==agent)state.activation.previousOffer=previous;
    member.paused=true;
    revision=await write(path,state,revision);
  }
  const pending=state.activation;
  if(pending.item){
    sub??=await captureSubscription(api,account,pending.contract,environment,contractOf);
    const current=['canceled','incomplete_expired'].includes(sub.status)?null:seatPlan(sub).capture;
    if(current&&current.id!==pending.item)throw problem(409,'O adicional mudou na Stripe. Confira a assinatura antes de retomar.');
    if(current){
      const updated=await api.subscriptions.update(sub.id,{items:[{id:pending.item,deleted:true}],proration_behavior:'none',
        metadata:{atenda_capture_change:'revogada'}},{idempotencyKey:'atenda-capture-revoke-'+pending.item});
      if(seatPlan(updated).capture?.id===pending.item)throw problem(409,'Aguardando confirmação da suspensão pela Stripe.');
    }
  }
  if(pending.contract&&syncBilling)await syncBilling(api,account,pending.contract,environment);
  const result=await access(account,agent,'revoke',read,pending.id);
  member.licensed=false;member.paused=true;delete member.captureContract;
  if(pending.previousOffer)state.activation=pending.previousOffer;
  else delete state.activation;
  await write(path,state,revision);
  return result;
}

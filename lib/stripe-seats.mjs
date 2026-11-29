import {models} from '../dist/agent-models.mjs';
import {randomUUID} from 'node:crypto';
import {basePrice,extraPrice,problem,quote} from './subscriptions.mjs';
import {readWorkspace} from './workspace-blob.mjs';
import {writeTeam} from './company-team.mjs';

export function seatPlan(sub){
  const rows=sub.items?.data||[];
  const monthly=item=>item.price?.currency==='brl'&&item.price.recurring?.interval==='month'&&item.price.recurring.interval_count===1;
  const base=rows.find(i=>monthly(i)&&i.price.unit_amount===basePrice&&i.quantity===1);
  const extra=rows.find(i=>monthly(i)&&i.price.unit_amount===extraPrice);
  if(!base||rows.length!==(extra?2:1)||sub.items.has_more)throw problem(409,'Confira os itens da assinatura na Stripe.');
  const seats=1+(extra?.quantity||0);
  return {base,extra,seats,monthly:quote(seats),renewal:base.current_period_end};
}

const teamPath=user=>'empresas/'+user.id+'/agentes.json';
const occupied=(team,contract)=>1+team.slice(1).filter(a=>a.licensed&&a.seatContract===contract.id).length;

export async function seatAvailability(user,contract){
  const doc=await readWorkspace(teamPath(user));
  return {free:Math.max(0,contract.seats-occupied(doc?.state.team||[],contract)),
    reducing:doc?.state.activation?.kind==='reduce'&&doc.state.activation.processing===true};
}

async function activeSubscription(api,contract,environment){
  const sub=await api.subscriptions.retrieve(contract.providerId,{expand:['latest_invoice']});
  if(sub.metadata?.contract!==contract.id||sub.metadata?.app!=='atenda'||sub.livemode!==(environment==='production'))
    throw problem(409,'Assinatura ou ambiente divergente.');
  if(sub.status!=='active'||sub.latest_invoice?.status!=='paid'||sub.pending_update||sub.cancel_at_period_end)
    throw problem(409,'A assinatura precisa estar ativa e com a fatura paga.');
  return sub;
}

export async function reduceSeat(api,user,contract,order,environment,{read=readWorkspace,write=writeTeam}={}){
  if(!contract||contract.owner!==user.id||contract.method!=='stripe'||contract.id!==order.id||!contract.providerId)
    throw problem(409,'Atualize a assinatura antes de reduzir o plano.');
  const path=teamPath(user),doc=await read(path),state=doc?.state||{team:[]};
  let rev=doc?.rev||'';
  const save=async()=>{rev=await write(path,state,rev)};
  const sub=await activeSubscription(api,contract,environment);
  const plan=seatPlan(sub);
  let q=state.activation;
  if(q?.processing&&(q.kind!=='reduce'||q.contract!==contract.id||q.environment!==environment))
    throw problem(409,'Conclua a alteração em andamento antes de reduzir.');
  if(order.op==='reduce-preview'&&!q?.processing){
    if(!plan.extra||plan.seats<=occupied(state.team,contract))throw problem(409,'Libere primeiro a vaga do agente na equipe.');
    const target=plan.seats-1;
    const items=[plan.extra.quantity===1?{id:plan.extra.id,deleted:true}:{id:plan.extra.id,quantity:plan.extra.quantity-1}];
    const next=await api.invoices.createPreview({subscription:sub.id,subscription_details:{items,proration_behavior:'none'}});
    if(next.currency!=='brl'||next.amount_due!==quote(target))throw problem(409,'A próxima fatura inclui outros ajustes. Confira o valor antes de reduzir.');
    q={kind:'reduce',id:randomUUID(),contract:contract.id,environment,from:plan.seats,target,items,due:0,
      monthly:next.amount_due,renewal:plan.renewal,date:Math.floor(Date.now()/1000)};
    state.activation=q;await save();
  }
  if(order.op==='reduce-preview')return {reduction:publicQuote(q)};
  if(!q&&order.offer&&order.offer===sub.metadata?.atenda_reduction)return {reduced:true};
  if(order.op!=='reduce-confirm'||!q||q.kind!=='reduce'||q.id!==order.offer||q.contract!==contract.id||q.environment!==environment)
    throw problem(409,'Consulte novamente a prévia da redução.');
  if(sub.metadata?.atenda_reduction!==q.id){
    if(plan.seats!==q.from||plan.renewal!==q.renewal||occupied(state.team,contract)>q.target||(!q.processing&&Date.now()/1000-q.date>600)){
      delete state.activation;await save();throw problem(409,'A prévia mudou. Consulte novamente antes de confirmar.');
    }
    if(!q.processing){q.processing=true;await save()}
    let changed;
    try{
      changed=await api.subscriptions.update(sub.id,{items:q.items,proration_behavior:'none',metadata:{atenda_reduction:q.id}},
        {idempotencyKey:'atenda-reduce-'+q.id});
    }catch(error){
      if([400,402,403,404].includes(error.statusCode)){delete state.activation;await save()}
      throw error;
    }
    if(seatPlan(changed).seats!==q.target)throw problem(409,'Aguardando confirmação da redução pela Stripe.');
  }else if(plan.seats!==q.target)throw problem(409,'Confira a quantidade de vagas da assinatura.');
  const next=await api.invoices.createPreview({subscription:sub.id});
  delete state.activation;await save();
  return {reduced:true,nextAmount:next.amount_due};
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

async function preview(api,sub,items,date){
  const result=await api.invoices.createPreview({subscription:sub.id,subscription_details:{
    items,proration_behavior:'always_invoice',proration_date:date
  }});
  if(result.currency!=='brl'||!Number.isSafeInteger(result.amount_due)||result.amount_due<0||result.amount_due>extraPrice)
    throw problem(409,'A prévia inclui ajustes adicionais. Confira a assinatura antes de ativar.');
  return result.amount_due;
}

function publicQuote(q){
  const {id,agent,environment,due,monthly,renewal,target,upgrade,processing}=q;
  return {id,agent,environment,due,monthly,renewal,target,upgrade,processing:!!processing};
}

export async function activateSeat(api,user,contract,order,environment,{read=readWorkspace,write=writeTeam}={}){
  if(contract?.owner!==user.id||contract.method!=='stripe'||!contract.providerId)
    throw problem(409,'Contrate uma assinatura Stripe para ativar um agente adicional.');
  const path=teamPath(user);
  const doc=await read(path);
  const state=doc?.state,team=state?.team||[],member=team.find(a=>a.id===order.agent);
  if(!member||member===team[0])throw problem(400,'Selecione um agente adicional da sua equipe.');
  if(member.archived||models[member.model]?.premium)throw problem(409,'Escolha um Dot padrão da equipe ativa para usar uma vaga.');
  if(member.licensed&&member.seatContract===contract.id)return {activated:true};
  let revision=doc.rev;
  const persist=async()=>{revision=await write(path,state,revision)};
  let q=state.activation;
  if(q?.processing&&(q.agent!==member.id||q.contract!==contract.id))throw problem(409,'Conclua primeiro a ativação em andamento.');
  const sub=await activeSubscription(api,contract,environment);
  const plan=seatPlan(sub);
  if(order.op==='seat-preview'){
    if(q?.processing)return {offer:publicQuote(q)};
    const used=occupied(team,contract);
    const upgrade=used>=plan.seats;
    if(used>plan.seats)throw problem(409,'A quantidade de agentes vinculados supera as vagas da Stripe.');
    const target=plan.seats+Number(upgrade),monthly=quote(target),date=Math.floor(Date.now()/1000);
    let items=[],due=0;
    if(upgrade){
      const price=await extraPriceId(api);
      items=[{...(plan.extra?{id:plan.extra.id}:{}),price,quantity:target-1}];
      due=await preview(api,sub,items,date);
    }
    q={id:randomUUID(),agent:member.id,contract:contract.id,environment,date,items,due,monthly,renewal:plan.renewal,from:plan.seats,target,upgrade};
    state.activation=q;await persist();
    return {offer:publicQuote(q)};
  }
  if(order.op!=='seat-confirm'||!q||order.offer!==q.id||q.agent!==member.id||q.contract!==contract.id||q.environment!==environment)
    throw problem(409,'Reabra a prévia para confirmar os valores.');
  const applied=q.upgrade&&sub.metadata?.atenda_seat_change===q.id;
  if(!applied){
    if(plan.seats!==q.from||plan.renewal!==q.renewal||(!q.processing&&Date.now()/1000-q.date>600)){
      delete state.activation;await persist();throw problem(409,'A prévia expirou ou a assinatura mudou. Consulte novamente.');
    }
    if(q.upgrade){
      if(!q.processing){
        if(await preview(api,sub,q.items,q.date)!==q.due)throw problem(409,'O valor mudou. Consulte novamente.');
        q.processing=true;await persist();
      }
      let updated;
      try{
        updated=await api.subscriptions.update(sub.id,{items:q.items,proration_date:q.date,proration_behavior:'always_invoice',
          payment_behavior:'error_if_incomplete',metadata:{atenda_seat_change:q.id},expand:['latest_invoice']},
          {idempotencyKey:'atenda-seat-'+q.id});
      }catch(error){
        if([400,402,403,404].includes(error.statusCode)){
          delete state.activation;await persist();
          throw problem(error.statusCode===402?402:409,error.statusCode===402?'Pagamento recusado. Confira o cartão antes de tentar de novo.':'A Stripe recusou a alteração: '+(error.code||error.type||'parâmetros inválidos')+'.');
        }
        throw error;
      }
      if(updated.latest_invoice?.status!=='paid'||seatPlan(updated).seats!==q.target)
        throw problem(409,'Aguardando confirmação da vaga pela Stripe. Consulte a ativação novamente.');
    }
  }else if(plan.seats!==q.target)throw problem(409,'A quantidade de vagas mudou. Confira a assinatura.');
  member.licensed=true;member.paused=false;member.seatContract=contract.id;
  delete state.activation;await persist();
  return {activated:true};
}

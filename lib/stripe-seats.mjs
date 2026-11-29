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
  const path='empresas/'+user.id+'/agentes.json';
  const doc=await read(path);
  const state=doc?.state,team=state?.team||[],member=team.find(a=>a.id===order.agent);
  if(!member||member===team[0])throw problem(400,'Selecione um agente adicional da sua equipe.');
  if(member.licensed&&member.seatContract===contract.id)return {activated:true};
  let revision=doc.rev;
  const persist=async()=>{revision=await write(path,state,revision)};
  let q=state.activation;
  if(q?.processing&&(q.agent!==member.id||q.contract!==contract.id))throw problem(409,'Conclua primeiro a ativação em andamento.');
  const sub=await api.subscriptions.retrieve(contract.providerId,{expand:['latest_invoice']});
  if(sub.metadata?.contract!==contract.id||sub.metadata?.app!=='atenda'||sub.livemode!==(environment==='production'))
    throw problem(409,'Assinatura ou ambiente divergente.');
  if(sub.status!=='active'||sub.latest_invoice?.status!=='paid'||sub.pending_update||sub.cancel_at_period_end)
    throw problem(409,'A assinatura precisa estar ativa e com a fatura paga.');
  const plan=seatPlan(sub);
  if(order.op==='seat-preview'){
    if(q?.processing)return {offer:publicQuote(q)};
    const used=1+team.slice(1).filter(a=>a.licensed&&a.seatContract===contract.id).length;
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

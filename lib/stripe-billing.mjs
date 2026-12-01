import Stripe from 'stripe';
import {createHash} from 'node:crypto';
import {billingConfig,capturePrice,personalPrice,problem,quote,todayBR} from './subscriptions.mjs';
import {read,write} from './billing-store.mjs';
import {seatPlan} from './stripe-seats.mjs';
import {settleTerms} from './seat-term.mjs';

export function stripeClient(){
  if(!billingConfig().stripe)throw problem(503,'O checkout Stripe aguarda configuração.');
  return new Stripe(process.env.STRIPE_SECRET_KEY,{maxNetworkRetries:1,timeout:14000});
}
const objectId=o=>typeof o==='string'?o:o?.id;
const refPattern=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function checkoutParams(s,email,origin){
  const personal=s.plan==='personal';
  if(s.amount!==(personal?personalPrice:quote(s.seats,s.capture))||personal&&(s.seats!==1||s.capture))throw problem(409,'Total da assinatura inconsistente.');
  const metadata={app:'atenda',contract:s.id};
  function line(name,unit_amount,quantity){
    return {quantity,price_data:{currency:'brl',unit_amount,recurring:{interval:'month'},product_data:{name}}};
  }
  const lines=[personal?line('Atenda · Pessoal',personalPrice,1):line('Atenda · Mensalidade',quote(1),1)];
  if(s.seats>1)lines.push(line('Agente adicional',quote(2)-quote(1),s.seats-1));
  if(s.capture)lines.push(line('Atenda · Captação Ativa',capturePrice,1));
  const officialOrigin='https://atendadot.com';
  const returnOrigin=origin===officialOrigin?officialOrigin:(process.env.ATENDA_PUBLIC_URL||officialOrigin);
  const params={mode:'subscription',ui_mode:'embedded_page',locale:'pt-BR',line_items:lines,
    integration_identifier:'atenda_checkout_zjqvpmrk',allowed_payment_method_types:['card','pix'],
    customer_email:email,client_reference_id:s.id,metadata,subscription_data:{metadata},
    expires_at:Math.floor(Date.parse(s.acceptedAt)/1000)+7200,
    return_url:new URL('/checkout?retorno=stripe',returnOrigin).href};
  // Stripe expects identical parameters if a session creation is retried after a deployment.
  if([2,3].includes(s.stripeCheckoutVersion)){
    if(s.stripeCheckoutVersion===2)params.branding_settings={logo:{type:'url',url:officialOrigin+'/assets/grupo-mf.png'},button_color:'#39243f'};
    const mandate={amount:s.amount};
    if(s.stripeCheckoutVersion===2)Object.assign(mandate,{amount_type:'maximum',currency:'brl',payment_schedule:'monthly'});
    params.payment_method_options={pix:{mandate_options:mandate}};
  }
  return params;
}

export async function openStripeCheckout(api,s,email,origin){
  if(!s.checkoutId&&Date.now()>=Date.parse(s.acceptedAt)+7200000){s.status='expired';return}
  let session;
  if(s.checkoutId){
    session=await api.checkout.sessions.retrieve(s.checkoutId);
  }else{
    const benefit=s.benefit;
    const coupon=benefit?await api.coupons.create({
      name:benefit.kind==='bonus'?'Bônus Atenda':'Desconto Atenda',
      duration:benefit.cycles===1?'once':'repeating',
      ...(benefit.cycles>1?{duration_in_months:benefit.cycles}:{}),
      ...(benefit.unit==='percent'?{percent_off:benefit.value}:{amount_off:benefit.value,currency:'brl'}),
      max_redemptions:1,
      metadata:{app:'atenda',contract:s.id,benefit:benefit.id}
    },{idempotencyKey:'atenda-benefit-'+s.id}):null;
    const create=version=>{
      const params=checkoutParams({...s,stripeCheckoutVersion:version},email,origin);
      if(coupon)params.discounts=[{coupon:coupon.id}];
      return api.checkout.sessions.create(params,{idempotencyKey:'atenda-checkout-'+s.id+(version===3?'-v3':'')});
    };
    try{session=await create(s.stripeCheckoutVersion)}
    catch(error){
      // Replay an older attempt first: a session may already exist after a lost response.
      const legacyOption=/payment_method_options\[pix\]\[mandate_options\]\[(amount_type|currency|payment_schedule)\]|branding_settings\[logo\]/.test(error.param||error.message)||
        /cannot set .?logo.? when .?ui_mode.? is .?embedded_page/i.test(error.message);
      if(s.stripeCheckoutVersion!==2||error.type!=='StripeInvalidRequestError'||error.statusCode!==400||!legacyOption)throw error;
      if(Date.now()>=Date.parse(s.acceptedAt)+90*60_000){s.status='expired';return}
      session=await create(3);
      s.stripeCheckoutVersion=3;
    }
  }
  if(session.client_reference_id!==s.id||session.mode!=='subscription')throw problem(409,'Sessão de pagamento divergente.');
  s.checkoutId=session.id;
  if(session.status==='open'){s.status='pending';return session.client_secret}
  await syncStripeContract(api,s,session);
}

function subscriptionPlan(sub,contract){
  if(contract.plan!=='personal')return seatPlan(sub);
  const items=sub.items?.data||[],item=items[0],price=item?.price;
  if(items.length!==1||sub.items.has_more||item.quantity!==1||price?.unit_amount!==personalPrice||price.currency!=='brl'||price.recurring?.interval!=='month'||price.recurring.interval_count!==1)
    throw problem(409,'Confira os itens da assinatura Pessoal na Stripe.');
  return {seats:1,monthly:personalPrice,renewal:item.current_period_end};
}

export async function syncStripeContract(api,s,session,invoiceId,{syncTeam=true,settle=settleTerms}={}){
  session??=await api.checkout.sessions.retrieve(s.checkoutId);
  if(session.client_reference_id!==s.id||session.metadata?.app!=='atenda')throw problem(409,'Sessão de pagamento divergente.');
  if(session.status==='expired'){s.status='expired';return}
  if(session.status==='open'){s.status='pending';return}
  const subId=objectId(session.subscription);
  if(!subId){s.status='pending';return}
  const sub=await api.subscriptions.retrieve(subId,{expand:['latest_invoice']});
  if(sub.metadata?.contract!==s.id||sub.metadata?.app!=='atenda')throw problem(409,'Assinatura divergente.');
  const recent=sub.latest_invoice;
  const base=sub.items?.data?.find(i=>i.price?.unit_amount===(s.plan==='personal'?personalPrice:quote(1)));
  const until=sub.cancel_at || (sub.cancel_at_period_end && base?.current_period_end);
  s.cancelAt=sub.status==='canceled'?null:until||null;
  if(sub.status==='canceled')s.endedAt=sub.ended_at||s.endedAt;
  if(s.owner&&syncTeam&&s.plan!=='personal'){
    // The former release-first flow removed the final extra immediately. Restore
    // its remaining time only with a paid invoice line for that removed item.
    const paidExtra=!s.capture&&!sub.metadata.atenda_term&&sub.items?.data.length===1&&sub.latest_invoice?.status==='paid'&&
      sub.latest_invoice.lines?.data.some(l=>l.amount>0&&l.period?.end===base?.current_period_end&&
        l.parent?.subscription_item_details?.subscription_item&&l.parent.subscription_item_details.subscription_item!==base.id);
    await settle(s.owner,{contract:s.id,periodStart:base?.current_period_start,applied:sub.metadata.atenda_reduction,undone:sub.metadata.atenda_undo,
      legacyUntil:paidExtra?base.current_period_end:0,
      subscription:subscriptionTerm(sub,s,s.ownerEmail||session.customer_email)});
  }
  s.providerId=sub.id;
  s.status=({active:'authorized',trialing:'pending',incomplete:'pending',incomplete_expired:'expired',
    past_due:'review',unpaid:'review',paused:'review',canceled:'canceled'})[sub.status]||'review';
  if(sub.status==='active'&&recent?.billing_reason==='subscription_create'&&recent.status!=='paid'){
    s.status=['void','uncollectible'].includes(recent.status)?'review':'pending';
  }
  delete s.resumeOffer;
  s.overdue=recoverableRenewal(sub);
  if(sub.items?.data&&recent?.status==='paid'&&sub.status==='active'){
    const plan=subscriptionPlan(sub,s);
    s.seats=plan.seats;s.amount=plan.monthly;s.renewal=plan.renewal;
    if(plan.capture)s.capture=true;else delete s.capture;
    if(sub.cancel_at_period_end&&s.cancelAt===plan.renewal&&!sub.pending_update)s.resumeOffer=resumeOffer(sub,plan);
  }
  const invoices=[];
  if(invoiceId&&invoiceId!==objectId(recent))invoices.push(await api.invoices.retrieve(invoiceId));
  if(recent&&typeof recent==='object')invoices.push(recent);
  // Older contracts recorded the payment status without the invoice amount.
  for(const row of s.invoices.slice(-6)){
    if(row.amount===undefined&&row.id&&!invoices.some(i=>i.id===row.id))
      invoices.push(await api.invoices.retrieve(row.id));
  }
  for(const i of invoices){
    if(objectId(i.parent?.subscription_details?.subscription)!==sub.id||i.currency!=='brl')continue;
    const line=i.lines?.data?.find(l=>l.parent?.type==='subscription_item_details');
    if(!line)continue;
    const paid=i.status==='paid';
    const status=paid?'CAPTURED':i.status==='void'?'CANCELLED':i.status==='uncollectible'||(i.status==='open'&&i.attempt_count>0&&['past_due','unpaid'].includes(sub.status))?'REFUSED':'ATIVA';
    const row={id:i.id,status,amount:paid?i.amount_paid:i.amount_due,date:todayBR(new Date((i.created||line.period.start)*1000)),periodEnd:line.period.end};
    const idx=s.invoices.findIndex(b=>b.id===i.id);
    if(idx===-1)s.invoices.push(row);else s.invoices[idx]=row;
  }
  s.invoices.sort((a,b)=>a.date.localeCompare(b.date));
}

function recoverableRenewal(sub){
  const invoice=sub.latest_invoice;
  if(!['past_due','unpaid'].includes(sub.status)||invoice?.status!=='open'||invoice.billing_reason!=='subscription_cycle'||
    invoice.currency!=='brl'||!(invoice.amount_remaining>0)||objectId(invoice.parent?.subscription_details?.subscription)!==sub.id)return null;
  return {invoice:invoice.id,amount:invoice.amount_remaining,nextAttempt:invoice.next_payment_attempt||null};
}

export async function openRenewalInvoice(api,s,invoiceId){
  if(s.method!=='stripe'||!s.providerId||!invoiceId)throw problem(409,'Atualize a situação da assinatura.');
  const sub=await api.subscriptions.retrieve(s.providerId,{expand:['latest_invoice']});
  verifySubscription(sub,s,billingConfig().environment);
  const debt=recoverableRenewal(sub);
  if(!debt||debt.invoice!==invoiceId)throw problem(409,'Esta fatura mudou. Clique em Atualizar situação.');
  const url=sub.latest_invoice.hosted_invoice_url;
  if(typeof url!=='string'||!url.startsWith('https://invoice.stripe.com/'))throw problem(503,'A Stripe ainda não disponibilizou a página da fatura.');
  if(sub.payment_settings?.save_default_payment_method!=='on_subscription'){
    await api.subscriptions.update(sub.id,{payment_settings:{save_default_payment_method:'on_subscription'},proration_behavior:'none'});
  }
  return {invoiceUrl:url};
}

function subscriptionTerm(sub,s,email){
  if(sub.status==='canceled'&&sub.ended_at)return {until:sub.ended_at,ended:true,email};
  if(s.cancelAt)return {until:s.cancelAt,email};
  if(sub.status==='active'&&sub.latest_invoice?.status==='paid')return {active:true};
}

function resumeOffer(sub,plan){
  return createHash('sha256').update([sub.id,plan.renewal,plan.monthly,sub.metadata.atenda_resume||''].join('|')).digest('hex');
}

function verifySubscription(sub,contract,environment){
  if(sub.metadata?.app!=='atenda'||sub.metadata.contract!==contract.id||sub.livemode!==(environment==='production'))
    throw problem(409,'Assinatura ou ambiente divergente.');
}

export async function resumeStripeContract(api,s,offer,options){
  if(s.method!=='stripe'||!s.providerId||typeof offer!=='string'||!/^[a-f0-9]{64}$/.test(offer))
    throw problem(409,'Reabra a assinatura para conferir a renovação.');
  const sub=await api.subscriptions.retrieve(s.providerId,{expand:['latest_invoice']});
  verifySubscription(sub,s,billingConfig().environment);
  if(sub.status!=='active')throw problem(409,'Esta assinatura já não está ativa.');
  if(sub.cancel_at_period_end){
    const plan=subscriptionPlan(sub,s);
    if(sub.latest_invoice?.status!=='paid'||sub.pending_update||plan.renewal<=Date.now()/1000||
      (sub.cancel_at&&sub.cancel_at!==plan.renewal)||resumeOffer(sub,plan)!==offer)
      throw problem(409,'A assinatura mudou. Confira a data e o valor antes de continuar.');
    await api.subscriptions.update(sub.id,{cancel_at_period_end:false,proration_behavior:'none',metadata:{atenda_resume:offer}},
      {idempotencyKey:'atenda-resume-'+offer});
  }else if(sub.cancel_at||sub.metadata.atenda_resume!==offer)throw problem(409,'Não há este cancelamento agendado.');
  await syncStripeContract(api,s,undefined,undefined,options);
  if(s.cancelAt||s.status!=='authorized')throw problem(409,'Confira a situação atual da assinatura.');
}

async function scheduleStripeEnd(api,contract,subId,environment){
  const sub=await api.subscriptions.retrieve(subId);
  verifySubscription(sub,contract,environment);
  if(sub.status==='canceled'||sub.cancel_at_period_end)return sub;
  return api.subscriptions.update(sub.id,{cancel_at_period_end:true,proration_behavior:'none'},
    {idempotencyKey:'atenda-cancel-'+contract.id+'-'+sub.items.data[0].current_period_end+'-'+(sub.metadata.atenda_resume||'initial')});
}

export async function cancelStripeContract(api,s,options){
  const session=await api.checkout.sessions.retrieve(s.checkoutId);
  if(session.client_reference_id!==s.id||session.metadata?.app!=='atenda')throw problem(409,'Sessão de pagamento divergente.');
  if(session.status==='open')await api.checkout.sessions.expire(s.checkoutId);
  else if(objectId(session.subscription))await scheduleStripeEnd(api,s,objectId(session.subscription),billingConfig().environment);
  await syncStripeContract(api,s,undefined,undefined,options);
}

export async function stripeEvent(event,api,{load=read,save=write}={}){
  const o=event.data.object;
  const isInvoice=['invoice.paid','invoice.payment_failed','invoice.voided','invoice.marked_uncollectible'].includes(event.type);
  if(!isInvoice&&!['checkout.session.completed','checkout.session.expired','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','customer.subscription.updated','customer.subscription.deleted'].includes(event.type))return;
  const meta=isInvoice?o.parent?.subscription_details?.metadata:o.metadata;
  if(meta?.app!=='atenda'||!refPattern.test(meta.contract))return;
  const cfg=billingConfig();
  if(event.livemode!==(cfg.environment==='production'))throw problem(400,'Ambiente do evento divergente.');
  const path='assinaturas/'+cfg.environment+'/contracts/'+meta.contract+'.json';
  const doc=await load(path);
  if(!doc||!doc.data.enrolled)throw problem(503,'Aguardando vínculo do checkout.');
  const s=doc.data;
  if(s.method!=='stripe'||s.id!==meta.contract)throw problem(409,'Vínculo inválido.');
  const before=JSON.stringify(s);
  if(!s.checkoutId){
    // A session can reach Stripe before the portal persists its ID.
    if(!event.type.startsWith('checkout.session.'))throw problem(503,'Aguardando vínculo do checkout.');
    if(o.client_reference_id!==s.id||o.mode!=='subscription'||!o.id?.startsWith('cs_'))throw problem(409,'Sessão de pagamento divergente.');
    s.checkoutId=o.id;
  }
  const pointer=s.owner?await load('assinaturas/'+cfg.environment+'/accounts/'+s.owner+'.json'):null;
  await syncStripeContract(api,s,undefined,isInvoice?o.id:undefined,{syncTeam:pointer?.data.id===s.id});
  if(before!==JSON.stringify(s))await save(path,s,doc.etag);
}

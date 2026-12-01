import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import Stripe from 'stripe';
import webhook from '../api/stripe-webhook.mjs';
import {awaitingFirstPayment,billingConfig,prepare,stripePublishableKey} from '../lib/subscriptions.mjs';
import {settleTerms} from '../lib/seat-term.mjs';
import {cancelStripeContract,resumeStripeContract,checkoutParams,openStripeCheckout,openRenewalInvoice,stripeEvent,syncStripeContract} from '../lib/stripe-billing.mjs';

const email='qa@example.invalid';
test('preço e itens da assinatura pessoal dependem do tipo de conta validado',()=>{
  const order={method:'stripe',seats:1,amount:8990,accepted:true};
  assert.throws(()=>prepare(order,email),{status:400});
  assert.throws(()=>prepare({...order,capture:true},email,undefined,'personal'),{status:400});
  const s=prepare(order,email,undefined,'personal').subscription;
  const params=checkoutParams(s,email);
  assert.equal(s.plan,'personal');assert.equal(params.line_items.length,1);
  assert.equal(params.line_items[0].price_data.product_data.name,'Atenda · Pessoal');
  assert.equal(params.line_items[0].price_data.unit_amount,8990);
  assert.equal(params.payment_method_options.pix.mandate_options.amount,8990);
});
function contract(){
  return {...prepare({method:'stripe',seats:3,amount:87000,accepted:true},email).subscription,enrolled:true};
}
test('checkout separa o Dot dedicado das vagas padrão e autoriza o valor completo',()=>{
  const order={method:'stripe',seats:1,amount:88000,accepted:true,capture:true};
  const {subscription}=prepare(order,email);
  const params=checkoutParams(subscription,email);
  assert.equal(subscription.seats,1);
  assert.deepEqual(params.line_items.map(l=>[l.price_data.unit_amount,l.quantity]),[[49000,1],[39000,1]]);
  assert.equal(params.payment_method_options.pix.mandate_options.amount,88000);
  assert.throws(()=>prepare({...order,amount:49000},email),{status:400});
});
test('checkout embutido calcula os itens em BRL e preserva a sessão ao retomar',async()=>{
  const s=contract(),params=checkoutParams(s,email);
  assert.equal(params.ui_mode,'embedded_page');assert.equal(params.mode,'subscription');
  assert.deepEqual(params.allowed_payment_method_types,['card','pix']);
  assert.equal(params.branding_settings,undefined);
  const legacy={...s};delete legacy.stripeCheckoutVersion;
  assert.equal(checkoutParams(legacy,email).branding_settings,undefined);
  assert.equal(checkoutParams(legacy,email).payment_method_options,undefined);
  assert.equal(params.line_items.reduce((sum,l)=>sum+l.price_data.unit_amount*l.quantity,0),87000);
  assert.ok(params.line_items.every(l=>l.price_data.currency==='brl'&&l.price_data.recurring.interval==='month'));
  let created=0;
  const session={id:'cs_test_stub',status:'open',mode:'subscription',client_reference_id:s.id,client_secret:'test'};
  const api={checkout:{sessions:{create:async(body,opts)=>{created++;assert.equal(opts.idempotencyKey,'atenda-checkout-'+s.id+'-v3');return session},retrieve:async()=>session}}};
  assert.equal(await openStripeCheckout(api,s,email),'test');
  assert.equal(await openStripeCheckout(api,s,email),'test');assert.equal(created,1);
  assert.throws(()=>checkoutParams({...s,amount:1},email),{status:409});
  await assert.rejects(openStripeCheckout(api,{...s,id:'another'},email),{status:409});
});
test('retoma a tentativa antiga com o contrato aceito após rejeição dos parâmetros Pix',async()=>{
  const s={...contract(),stripeCheckoutVersion:2},keys=[];
  const session={id:'cs_test_retry',status:'open',mode:'subscription',client_reference_id:s.id,client_secret:'test'};
  const api={checkout:{sessions:{create:async(params,options)=>{
    keys.push(options.idempotencyKey);
    if(params.payment_method_options.pix.mandate_options.amount_type)throw Object.assign(
      Error('You can not pass payment_method_options[pix][mandate_options][amount_type] in subscription mode.'),
      {type:'StripeInvalidRequestError',statusCode:400});
    return session;
  },retrieve:async()=>session}}};
  assert.equal(await openStripeCheckout(api,s,email),'test');
  assert.equal(await openStripeCheckout(api,s,email),'test');
  assert.deepEqual(keys,['atenda-checkout-'+s.id,'atenda-checkout-'+s.id+'-v3']);
  assert.equal(s.stripeCheckoutVersion,3);
});
test('o teto mensal do Pix é o total aceito para o plano e os agentes adicionais',()=>{
  for(const [seats,amount] of [[1,49000],[2,68000],[3,87000]]){
    const {subscription}=prepare({method:'stripe',seats,amount,accepted:true},email);
    const params=checkoutParams(subscription,email);
    assert.deepEqual(params.payment_method_options.pix.mandate_options,{
      amount
    });
  }
});
test('checkout do domínio oficial retorna à sessão da Atenda mesmo com o endereço antigo configurado',()=>{
  const previous=process.env.ATENDA_PUBLIC_URL;
  process.env.ATENDA_PUBLIC_URL='https://atenda-amber.vercel.app';
  try{
    assert.equal(checkoutParams(contract(),email,'https://atendadot.com').return_url,'https://atendadot.com/checkout?retorno=stripe');
    assert.equal(checkoutParams(contract(),email,'https://example.invalid').return_url,'https://atenda-amber.vercel.app/checkout?retorno=stripe');
  }finally{
    if(previous===undefined)delete process.env.ATENDA_PUBLIC_URL;
    else process.env.ATENDA_PUBLIC_URL=previous;
  }
});
test('a fatura paga confirma o período e o reenvio não duplica o registro',async()=>{
  const s=contract();s.checkoutId='cs_test_stub';
  const metadata={app:'atenda',contract:s.id},subId='sub_test';
  const session={id:s.checkoutId,status:'complete',metadata,client_reference_id:s.id,subscription:subId};
  const invoice={id:'in_test',status:'paid',amount_paid:s.amount,currency:'brl',parent:{subscription_details:{subscription:subId,metadata}},
    lines:{data:[{parent:{type:'subscription_item_details'},period:{start:1800000000,end:1802600000}}]}};
  const sub={id:subId,status:'active',metadata,latest_invoice:invoice};
  const api={checkout:{sessions:{retrieve:async()=>session}},subscriptions:{retrieve:async()=>sub}};
  let writes=0;
  const storage={load:async()=>({data:s,etag:'etag'}),save:async()=>{writes++}};
  const event={livemode:false,type:'invoice.paid',data:{object:invoice}};
  await stripeEvent(event,api,storage);await stripeEvent(event,api,storage);
  assert.equal(s.status,'authorized');assert.equal(writes,1);assert.equal(s.invoices.length,1);
  assert.equal(s.invoices[0].periodEnd,1802600000);assert.equal(s.invoices[0].status,'CAPTURED');
  sub.status='canceled';await syncStripeContract(api,s,session);assert.equal(s.status,'canceled');
});
test('checkout assíncrono só ativa o primeiro mês depois da fatura paga',async()=>{
  const s=contract(), metadata={app:'atenda',contract:s.id};
  assert.equal(awaitingFirstPayment({...s,status:'pending'}),false);
  const session={status:'complete',payment_status:'unpaid',client_reference_id:s.id,metadata,subscription:'sub'};
  const invoice={id:'in_first',billing_reason:'subscription_create',status:'open'};
  const sub={id:'sub',status:'active',metadata,latest_invoice:invoice};
  const api={subscriptions:{retrieve:async()=>sub}};
  await syncStripeContract(api,s,session);
  assert.equal(s.status,'pending');assert.equal(awaitingFirstPayment(s),true);
  assert.equal(awaitingFirstPayment({...s,method:'pix'}),false);
  invoice.status='uncollectible';await syncStripeContract(api,s,session);assert.equal(s.status,'review');assert.equal(awaitingFirstPayment(s),false);
  invoice.status='paid';await syncStripeContract(api,s,session);assert.equal(s.status,'authorized');assert.equal(awaitingFirstPayment(s),false);
  sub.status='past_due';invoice.status='open';invoice.billing_reason='subscription_cycle';
  await syncStripeContract(api,s,session);assert.equal(s.status,'review');
});
test('webhook recupera sessão vinculada após perda da gravação, com repetição segura',async()=>{
  let s=contract(),writes=0;
  const metadata={app:'atenda',contract:s.id};
  const session={id:'cs_test_recovered',status:'complete',mode:'subscription',client_reference_id:s.id,metadata,subscription:'sub'};
  const api={checkout:{sessions:{retrieve:async id=>{assert.equal(id,session.id);return session}}},
    subscriptions:{retrieve:async()=>({id:'sub',status:'active',metadata,latest_invoice:{status:'paid'}})}};
  const storage={load:async()=>({data:structuredClone(s),etag:'v'}),save:async(path,data)=>{s=structuredClone(data);writes++}};
  const event={type:'checkout.session.completed',livemode:false,data:{object:session}};
  await assert.rejects(stripeEvent({...event,data:{object:{...session,client_reference_id:'outra'}}},api,storage),{status:409});
  assert.equal(writes,0);assert.equal(s.checkoutId,undefined);
  await stripeEvent(event,api,storage);await stripeEvent(event,api,storage);
  assert.equal(writes,1);assert.equal(s.checkoutId,session.id);assert.equal(s.status,'authorized');
});
test('o fim do ciclo pausa a equipe vinculada e uma falha no canal pode ser repetida',async()=>{
  const s=contract();s.owner='empresa';s.checkoutId='cs_test';
  const session={status:'complete',subscription:'sub',metadata:{app:'atenda'},client_reference_id:s.id,customer_email:email};
  const sub={id:'sub',status:'active',livemode:false,metadata:{app:'atenda',contract:s.id},
    items:{data:[{price:{unit_amount:49000},current_period_end:100}]}};
  let now=50,updates=0,attempts=0;
  let state={team:[{id:'base',licensed:true},{id:'extra',licensed:true,seatContract:s.id}]};
  const read=async path=>{assert.equal(path,'empresas/empresa/agentes.json');return {state:structuredClone(state),rev:'v'}};
  const write=async(path,data)=>{state=structuredClone(data);return 'v'};
  const pause=async owner=>{assert.deepEqual(owner,{id:s.owner,email});if(++attempts===1)throw Error('Canal indisponível')};
  const options={settle:(id,args)=>settleTerms(id,{...args,now,read,write,pause})};
  const api={checkout:{sessions:{retrieve:async()=>session}},subscriptions:{retrieve:async()=>sub,
    update:async(id,params)=>{assert.deepEqual(params,{cancel_at_period_end:true,proration_behavior:'none'});updates++;sub.cancel_at_period_end=true;return sub}}};
  await cancelStripeContract(api,s,options);
  await cancelStripeContract(api,s,options);
  assert.equal(updates,1);assert.equal(s.cancelAt,100);assert(state.team.every(a=>a.licensed));
  now=100;sub.status='canceled';sub.ended_at=100;
  await assert.rejects(syncStripeContract(api,s,session,undefined,options),/Canal indisponível/);
  await syncStripeContract(api,s,session,undefined,options);
  await syncStripeContract(api,s,session,undefined,options);
  assert.equal(attempts,2);assert.equal(s.status,'canceled');assert(state.team.every(a=>!a.licensed&&a.paused));
});
test('desfazer respeita a confirmação, o contrato e o prazo mesmo após novo cancelamento no mesmo ciclo',async()=>{
  const s=contract(),end=Math.floor(Date.now()/1000)+86400;
  s.checkoutId='cs';s.providerId='sub';
  const session={client_reference_id:s.id,metadata:{app:'atenda'},status:'complete',subscription:'sub'};
  const item={current_period_end:end,quantity:1,price:{currency:'brl',unit_amount:49000,recurring:{interval:'month',interval_count:1}}};
  const sub={id:'sub',livemode:false,metadata:{app:'atenda',contract:s.id},status:'active',items:{data:[item]},latest_invoice:{status:'paid'}};
  const writes=[];
  const api={checkout:{sessions:{retrieve:async()=>session}},subscriptions:{retrieve:async()=>sub,update:async(id,params,opts)=>{
    assert.equal(params.proration_behavior,'none');writes.push(opts.idempotencyKey);
    sub.cancel_at_period_end=params.cancel_at_period_end;Object.assign(sub.metadata,params.metadata);return sub;
  }}};
  await cancelStripeContract(api,s);
  const first=s.resumeOffer;
  await assert.rejects(resumeStripeContract(api,{...s,id:'another'},first),{status:409});
  await resumeStripeContract(api,s,first);await resumeStripeContract(api,s,first);
  assert.equal(writes.length,2);assert.equal(s.cancelAt,null);
  await cancelStripeContract(api,s);
  const second=s.resumeOffer;assert.notEqual(second,first);
  await assert.rejects(resumeStripeContract(api,s,first),{status:409});
  await resumeStripeContract(api,s,second);assert.equal(new Set(writes).size,4);
  item.current_period_end-=172800;
  await cancelStripeContract(api,s);
  await assert.rejects(resumeStripeContract(api,s,s.resumeOffer),{status:409});
  sub.status='canceled';
  await assert.rejects(resumeStripeContract(api,s,s.resumeOffer),{status:409});
  assert.equal(writes.length,5);
});
test('a regularização usa somente a fatura aberta de renovação da empresa e do ambiente corretos',async()=>{
  const s=contract();s.providerId='sub';
  const url='https://invoice.stripe.com/i/test-only';
  const invoice={id:'in_due',status:'open',billing_reason:'subscription_cycle',amount_remaining:68000,
    currency:'brl',parent:{subscription_details:{subscription:'sub'}},hosted_invoice_url:url};
  const sub={id:'sub',metadata:{app:'atenda',contract:s.id},livemode:false,status:'past_due',latest_invoice:invoice};
  let updates=0;
  const api={subscriptions:{retrieve:async()=>sub,update:async(id,p)=>{
    assert.equal(id,'sub');assert.equal(p.proration_behavior,'none');sub.payment_settings=p.payment_settings;updates++;
  }}};
  await assert.rejects(openRenewalInvoice(api,{...s,id:'outro'},invoice.id),{status:409});
  await assert.rejects(openRenewalInvoice(api,s,'outra'),{status:409});
  sub.livemode=true;await assert.rejects(openRenewalInvoice(api,s,invoice.id),{status:409});sub.livemode=false;
  invoice.status='paid';await assert.rejects(openRenewalInvoice(api,s,invoice.id),{status:409});invoice.status='open';
  assert.equal(updates,0);
  assert.deepEqual(await openRenewalInvoice(api,s,invoice.id),{invoiceUrl:url});
  await openRenewalInvoice(api,s,invoice.id);assert.equal(updates,1);
});
test('apenas o identificador público do ambiente pode chegar ao checkout',()=>{
  for(const separator of [' ','\n','\r\n']){
    assert.equal(stripePublishableKey({STRIPE_PUBLISHABLE_KEY:'pk_test_fixture'+separator+'STRIPE_SECRET_KEY: sk_test_fixture'}),'pk_test_fixture');
  }
  for(const value of ['pk_live_fixture','sk_test_fixture','pk_test_fixturesk_test_fixture','pk_test_fixture%20sk_test_fixture']){
    assert.equal(stripePublishableKey({STRIPE_PUBLISHABLE_KEY:value}),null);
  }
});
test('ambientes separados e webhook exige assinatura do corpo original',async()=>{
  const env={BILLING_ENV:'sandbox',STRIPE_SECRET_KEY:'sk_test_fixture',STRIPE_PUBLISHABLE_KEY:'pk_test_fixture',STRIPE_WEBHOOK_SECRET:'whsec_fixture'};
  assert.equal(billingConfig(env).stripe,true);
  assert.equal(billingConfig({...env,BILLING_ENV:'production'}).stripe,false);
  const prior=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);
  try{
    const payload=JSON.stringify({type:'product.created',data:{object:{}},livemode:false});
    const header=new Stripe(env.STRIPE_SECRET_KEY).webhooks.generateTestHeaderString({payload,secret:env.STRIPE_WEBHOOK_SECRET});
    async function send(signature){
      const req=Readable.from([Buffer.from(payload)]);req.method='POST';req.headers={'stripe-signature':signature};
      const res={setHeader(){},end(){}};await webhook(req,res);return res.statusCode;
    }
    assert.equal(await send(header),200);assert.equal(await send('invalid'),400);
  }finally{for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v}}
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {activateSeat,reduceSeat} from '../lib/stripe-seats.mjs';
import {settleTerms} from '../lib/seat-term.mjs';
import {models} from '../dist/agent-models.mjs';

function scenario({prepaid=false,declined=false,capture=false}={}){
  const user={id:'owner'},contract={id:'contract',method:'stripe',providerId:'sub',owner:user.id};
  const item=(unit_amount,quantity)=>({id:'item'+unit_amount,quantity,current_period_end:1900000000,
    price:{currency:'brl',unit_amount,product:'product',recurring:{interval:'month',interval_count:1}}});
  const sub={id:'sub',metadata:{contract:'contract',app:'atenda'},status:'active',livemode:false,
    customer:'cus_owner',default_payment_method:{type:'card',id:'pm_card'},latest_invoice:{id:'in_current',status:'paid'},items:{data:[item(49000,1)]}};
  const amount=capture?39000:19000;
  if(prepaid)sub.items.data.push(item(amount,1));
  const member=capture?{id:'extra',model:models.findIndex(m=>m.premium)}:{id:'extra'};
  let state={team:[{id:'base',licensed:true},member,{id:'third'}]},rev=1,charges=0,loseResponse=false;
  const api={prices:{list:async()=>({data:[{id:'price_extra',...item(amount,1).price}]})},
    invoices:{createPreview:async()=>({currency:'brl',amount_due:9400})},subscriptions:{
    retrieve:async()=>structuredClone(sub),
    update:async(id,params,options)=>{
      assert.equal(id,sub.id);assert.equal(params.payment_behavior,'error_if_incomplete');
      assert.equal(params.proration_behavior,'always_invoice');assert.ok(options.idempotencyKey);
      if(declined)throw Object.assign(Error('declined'),{statusCode:402});
      sub.items.data.push(item(amount,1));Object.assign(sub.metadata,params.metadata);charges++;
      if(loseResponse)throw Error('timeout');
      return structuredClone(sub);
    }
  }};
  const storage={read:async()=>({state:structuredClone(state),rev}),write:async(path,next,expected)=>{
    assert.equal(path,'empresas/owner/agentes.json');
    if(expected!==rev)throw Object.assign(Error('revision'),{status:409});
    state=structuredClone(next);return ++rev;
  }};
  const run=(op,offer,agent='extra',owner=user)=>activateSeat(api,owner,contract,{op,agent,offer},'sandbox',storage);
  return {run,api,sub,state:()=>state,charges:()=>charges,timeout:()=>{loseResponse=true}};
}

test('Captação usa item próprio, cobra apenas na confirmação e mantém uma vaga padrão',async()=>{
  for(const prepaid of [false,true]){
    const s=scenario({prepaid,capture:true});
    const {offer}=await s.run('capture-preview');
    assert.equal(offer.monthly,88000);assert.equal(offer.target,1);
    assert.equal(offer.due,prepaid?0:9400);assert.equal(s.charges(),0);
    await s.run('capture-confirm',offer.id);
    await s.run('capture-confirm',offer.id);
    assert.equal(s.charges(),prepaid?0:1);
    assert.equal(s.state().team[1].seatContract,'contract');
    assert.deepEqual(s.sub.items.data.map(i=>i.price.unit_amount),[49000,39000]);
  }
  const s=scenario({capture:true,declined:true});
  const {offer}=await s.run('capture-preview');
  await assert.rejects(s.run('capture-confirm',offer.id),{status:402});
  assert.equal(s.state().team[1].licensed,undefined);
});

function pixFixture(api,sub,amount){
  sub.customer='cus_owner';
  sub.default_payment_method={id:'pm_pix',type:'pix',customer:sub.customer};
  const mandate={id:'mandate_pix',status:'active',livemode:sub.livemode,type:'multi_use',payment_method:'pm_pix',
    multi_use:{currency:'brl',amount},payment_method_details:{type:'pix',pix:{payment_schedule:'monthly',amount_type:'maximum'}}};
  api.setupIntents={list:async params=>{
    assert.equal(params.customer,sub.customer);assert.equal(params.payment_method,'pm_pix');
    return {data:[{customer:sub.customer,payment_method:'pm_pix',status:'succeeded',livemode:sub.livemode,mandate}]};
  }};
  api.invoicePayments={list:async()=>({data:[]})};
  return mandate;
}

test('aumento Pix compara com a mensalidade inteira em centavos e revalida ao confirmar',async()=>{
  const s=scenario(),mandate=pixFixture(s.api,s.sub,49000);
  await assert.rejects(s.run('seat-preview'),/490,00.*680,00.*autorizar no aplicativo do banco/);
  assert.equal(s.state().activation,undefined);
  mandate.multi_use.amount=68000;
  const {offer}=await s.run('seat-preview');
  assert.equal(offer.due,9400);
  mandate.multi_use.amount=67999;
  await assert.rejects(s.run('seat-confirm',offer.id),/679,99.*680,00/);
  assert.equal(s.charges(),0);assert.equal(s.state().team[1].licensed,undefined);assert.equal(s.state().activation.processing,undefined);
  mandate.multi_use.amount=68000;
  await s.run('seat-confirm',offer.id);await s.run('seat-confirm',offer.id);
  assert.equal(s.charges(),1);assert.equal(s.state().team[1].licensed,true);
});

test('mandato da fatura paga é lido da Stripe e vinculado ao cliente, método e ambiente',async()=>{
  const s=scenario(),mandate=pixFixture(s.api,s.sub,68000);
  const method=s.sub.default_payment_method;
  delete s.sub.default_payment_method;
  s.api.customers={retrieve:async id=>{assert.equal(id,'cus_owner');return {invoice_settings:{default_payment_method:method}}}};
  s.api.setupIntents={list:async()=>({data:[]})};
  s.api.invoicePayments={list:async args=>{
    assert.equal(args.invoice,'in_current');assert.equal(args.status,'paid');
    return {data:[{payment:{payment_intent:{latest_charge:{customer:'cus_owner',payment_method:method.id,
      payment_method_details:{type:'pix',pix:{mandate:'mandate_pix'}}}}}}]};
  }};
  s.api.mandates={retrieve:async id=>{assert.equal(id,'mandate_pix');return mandate}};
  for(const patch of [{payment_method:'outro'},{status:'inactive'},{livemode:true},{multi_use:{amount:68000,currency:'usd'}},{multi_use:{currency:'brl'}}]){
    const previous={...mandate};Object.assign(mandate,patch);
    await assert.rejects(s.run('seat-preview'),/não confirmou uma autorização/);
    Object.assign(mandate,previous);
  }
  const {offer}=await s.run('seat-preview');assert.equal(offer.monthly,68000);
});

test('dois mandatos ativos divergentes no mesmo Pix exigem regularização antes de aumentar',async()=>{
  const s=scenario();pixFixture(s.api,s.sub,68000);
  s.api.invoicePayments={list:async()=>({data:[{payment:{payment_intent:{latest_charge:{customer:'cus_owner',
    payment_method:'pm_pix',payment_method_details:{type:'pix',pix:{mandate:'mandate_antigo'}}}}}}]})};
  let status='active';
  s.api.mandates={retrieve:async id=>{assert.equal(id,'mandate_antigo');return {status}}};
  await assert.rejects(s.run('seat-preview'),/não confirmou uma autorização/);
  assert.equal(s.charges(),0);status='inactive';
  assert.equal((await s.run('seat-preview')).offer.monthly,68000);
});

test('assinatura legada restrita a cartão mantém o aumento e um meio indefinido com Pix pede conferência',async()=>{
  const s=scenario();
  delete s.sub.default_payment_method;
  s.api.customers={retrieve:async()=>({invoice_settings:{}})};
  s.sub.payment_settings={payment_method_types:['card','pix']};
  await assert.rejects(s.run('seat-preview'),/meio de pagamento padrão/);
  s.sub.payment_settings.payment_method_types=['card'];
  assert.equal((await s.run('seat-preview')).offer.monthly,68000);
});
test('vaga paga é reutilizada sem fatura, inclusive em confirmação repetida',async()=>{
  const s=scenario({prepaid:true});pixFixture(s.api,s.sub,49000);
  const {offer}=await s.run('seat-preview');
  assert.equal(offer.due,0);assert.equal(offer.monthly,68000);
  await s.run('seat-confirm',offer.id);await s.run('seat-confirm',offer.id);
  assert.equal(s.state().modelSales,undefined);
  assert.equal(s.charges(),0);assert.equal(s.state().team[1].seatContract,'contract');
});
test('prévia vinculada ao agente e à conta, com proporcional confirmado uma vez',async()=>{
  const s=scenario(),{offer}=await s.run('seat-preview');
  assert.equal(offer.due,9400);assert.equal(offer.monthly,68000);assert.equal(s.charges(),0);
  await assert.rejects(s.run('seat-confirm',offer.id,'third'),{status:409});
  await assert.rejects(s.run('seat-confirm',offer.id,'extra',{id:'other'}),{status:409});
  await s.run('seat-confirm',offer.id);await s.run('seat-confirm',offer.id);
  assert.deepEqual(Object.values(s.state().modelSales.sandbox).flatMap(Object.values),[1]);
  assert.equal(s.charges(),1);
});
test('recusa conserva o agente em rascunho e libera nova prévia',async()=>{
  const s=scenario({declined:true}),{offer}=await s.run('seat-preview');
  await assert.rejects(s.run('seat-confirm',offer.id),{status:402});
  assert.equal(s.state().team[1].licensed,undefined);assert.equal(s.state().activation,undefined);
});

test('desfazer a redução é isolado por vaga e conta e sobrevive à resposta perdida na virada',async()=>{
  const user={id:'empresa'},contract={id:'contrato',owner:user.id,providerId:'sub',method:'stripe'};
  const until=Math.floor(Date.now()/1000)+900;
  const item=(unit_amount,quantity)=>({id:'item'+unit_amount,quantity,current_period_end:until,
    price:{unit_amount,currency:'brl',recurring:{interval:'month',interval_count:1}}});
  const sub={id:'sub',status:'active',livemode:false,latest_invoice:{status:'paid'},metadata:{app:'atenda',contract:contract.id},
    items:{data:[item(49000,1),item(19000,1)]}};
  let changes=0,rev=1,state={team:[{id:'base'},{id:'a',licensed:true,seatContract:contract.id},{id:'b',licensed:true,seatContract:contract.id}],
    endingSeats:['a','b'].map(id=>({id,agent:id,contract:contract.id,until}))};
  const api={subscriptions:{retrieve:async()=>structuredClone(sub),update:async(id,params)=>{
    assert.equal(params.proration_behavior,'none');assert.deepEqual(params.items,[{id:'item19000',quantity:2}]);
    changes++;Object.assign(sub.metadata,params.metadata);sub.items.data[1].quantity=2;throw Error('resposta perdida');
  }},invoices:{createPreview:async()=>({currency:'brl',amount_due:87000})}};
  const storage={read:async()=>({state:structuredClone(state),rev}),write:async(path,next,expected)=>{
    assert.equal(rev,expected);state=structuredClone(next);return ++rev;
  }};
  const run=(op,term,offer,who=user)=>reduceSeat(api,who,contract,{id:contract.id,op,term,offer},'sandbox',storage);
  await assert.rejects(run('undo-preview','a',null,{id:'outra'}),{status:409});
  await assert.rejects(run('undo-preview','inexistente'),{status:409});
  const mandate=pixFixture(api,sub,68000);
  await assert.rejects(run('undo-preview','a'),/680,00.*870,00/);
  mandate.multi_use.amount=87000;
  const {reduction}=await run('undo-preview','a');
  await assert.rejects(run('undo-confirm','b',reduction.id),{status:409});
  mandate.multi_use.amount=86999;
  await assert.rejects(run('undo-confirm','a',reduction.id),/869,99.*870,00/);
  assert.equal(changes,0);assert.equal(state.endingSeats.length,2);
  mandate.multi_use.amount=87000;
  await assert.rejects(run('undo-confirm','a',reduction.id),/resposta perdida/);
  const paused=[];await settleTerms(user.id,{...storage,contract:contract.id,periodStart:until,undone:sub.metadata.atenda_undo,pause:async(_,id)=>paused.push(id)});
  assert.deepEqual(paused,['b']);assert.equal(state.team[1].licensed,true);assert.equal(state.team[2].licensed,false);
  assert.equal((await run('undo-confirm','a',reduction.id)).undo,true);assert.equal(changes,1);
  await assert.rejects(run('undo-preview','b'),{status:409});
});
test('retoma uma resposta perdida após a Stripe atualizar sem repetir a cobrança',async()=>{
  const s=scenario(),{offer}=await s.run('seat-preview');s.timeout();
  await assert.rejects(s.run('seat-confirm',offer.id),/timeout/);
  await assert.rejects(s.run('seat-preview',undefined,'third'),{status:409});
  assert.equal((await s.run('seat-preview')).offer.processing,true);
  await s.run('seat-confirm',offer.id);assert.equal(s.charges(),1);
});

test('redução retira apenas vaga livre, preserva a base e repete confirmação sem alterar a próxima fatura',async()=>{
  const user={id:'empresa'},contract={id:'contrato',owner:user.id,method:'stripe',providerId:'sub'};
  const item=(amount,n)=>({id:'item'+amount,quantity:n,current_period_end:1900000000,
    price:{currency:'brl',unit_amount:amount,recurring:{interval:'month',interval_count:1}}});
  const sub={id:'sub',metadata:{contract:contract.id,app:'atenda'},livemode:false,status:'active',latest_invoice:{status:'paid'},
    items:{data:[item(49000,1),item(19000,2)]}};
  let updates=0,rev=1,state={team:[{id:'a'},{id:'b',licensed:true,seatContract:contract.id}]};
  const storage={read:async()=>({state:structuredClone(state),rev}),write:async(path,next,expected)=>{
    assert.equal(path,'empresas/empresa/agentes.json');assert.equal(expected,rev);state=structuredClone(next);return ++rev;
  }};
  const api={subscriptions:{retrieve:async()=>structuredClone(sub),update:async(id,params,options)=>{
    assert.equal(id,'sub');assert.equal(params.proration_behavior,'none');assert.ok(options.idempotencyKey);
    assert.equal(params.items[0].id,'item19000');assert.equal(params.billing_cycle_anchor,undefined);
    if(params.items[0].deleted)sub.items.data.pop();else sub.items.data[1].quantity=params.items[0].quantity;
    updates++;Object.assign(sub.metadata,params.metadata);
    if(updates===1)throw Error('resposta perdida');
    return structuredClone(sub);
  }},invoices:{createPreview:async({subscription_details:details})=>{
    if(details)assert.equal(details.proration_behavior,'none');
    const n=details?(details.items[0].deleted?0:details.items[0].quantity):sub.items.data[1]?.quantity||0;
    return {currency:'brl',amount_due:49000+n*19000};
  }}};
  const run=(op,offer,owner=user,agent)=>reduceSeat(api,owner,contract,{op,offer,id:contract.id,agent},'sandbox',storage);
  await assert.rejects(run('reduce-preview',null,{id:'outra'}),{status:409});
  const first=(await run('reduce-preview')).reduction;assert.equal(first.monthly,68000);assert.equal(first.due,0);
  await assert.rejects(run('reduce-confirm',first.id),/resposta perdida/);
  assert.equal((await run('reduce-confirm',first.id)).nextAmount,68000);
  await run('reduce-confirm',first.id);assert.equal(updates,1);
  await assert.rejects(run('reduce-preview'),{status:409});
  const last=(await run('reduce-preview',null,user,'b')).reduction;assert.equal(last.monthly,49000);
  await assert.rejects(run('reduce-confirm','outra-previa'),{status:409});
  assert.equal((await run('reduce-confirm',last.id)).nextAmount,49000);
  assert.equal(updates,2);await assert.rejects(run('reduce-preview'),{status:409});
  assert.equal(state.team[1].licensed,true);
  const calls=[];
  const settle=now=>settleTerms(user.id,{...storage,now,pause:async(owner,id)=>calls.push(id)});
  await settle(last.renewal-1);assert.deepEqual(calls,[]);assert.equal(state.team[1].licensed,true);
  await settle(last.renewal);await settle(last.renewal+1);
  assert.deepEqual(calls,['b']);assert.equal(state.team[1].licensed,false);assert.equal(state.team[1].paused,true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {activateSeat} from '../lib/stripe-seats.mjs';

function scenario({prepaid=false,declined=false}={}){
  const user={id:'owner'},contract={id:'contract',method:'stripe',providerId:'sub',owner:user.id};
  const item=(unit_amount,quantity)=>({id:'item'+unit_amount,quantity,current_period_end:1900000000,
    price:{currency:'brl',unit_amount,product:'product',recurring:{interval:'month',interval_count:1}}});
  const sub={id:'sub',metadata:{contract:'contract',app:'atenda'},status:'active',livemode:false,
    latest_invoice:{status:'paid'},items:{data:[item(49000,1)]}};
  if(prepaid)sub.items.data.push(item(19000,1));
  let state={team:[{id:'base',licensed:true},{id:'extra'},{id:'third'}]},rev=1,charges=0,loseResponse=false;
  const api={prices:{list:async()=>({data:[{id:'price_extra',...item(19000,1).price}]})},
    invoices:{createPreview:async()=>({currency:'brl',amount_due:9400})},subscriptions:{
    retrieve:async()=>structuredClone(sub),
    update:async(id,params,options)=>{
      assert.equal(id,sub.id);assert.equal(params.payment_behavior,'error_if_incomplete');
      assert.equal(params.proration_behavior,'always_invoice');assert.ok(options.idempotencyKey);
      if(declined)throw Object.assign(Error('declined'),{statusCode:402});
      sub.items.data.push(item(19000,1));Object.assign(sub.metadata,params.metadata);charges++;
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
  return {run,state:()=>state,charges:()=>charges,timeout:()=>{loseResponse=true}};
}
test('vaga paga é reutilizada sem fatura, inclusive em confirmação repetida',async()=>{
  const s=scenario({prepaid:true}),{offer}=await s.run('seat-preview');
  assert.equal(offer.due,0);assert.equal(offer.monthly,68000);
  await s.run('seat-confirm',offer.id);await s.run('seat-confirm',offer.id);
  assert.equal(s.charges(),0);assert.equal(s.state().team[1].seatContract,'contract');
});
test('prévia vinculada ao agente e à conta, com proporcional confirmado uma vez',async()=>{
  const s=scenario(),{offer}=await s.run('seat-preview');
  assert.equal(offer.due,9400);assert.equal(offer.monthly,68000);assert.equal(s.charges(),0);
  await assert.rejects(s.run('seat-confirm',offer.id,'third'),{status:409});
  await assert.rejects(s.run('seat-confirm',offer.id,'extra',{id:'other'}),{status:409});
  await s.run('seat-confirm',offer.id);await s.run('seat-confirm',offer.id);
  assert.equal(s.charges(),1);
});
test('recusa conserva o agente em rascunho e libera nova prévia',async()=>{
  const s=scenario({declined:true}),{offer}=await s.run('seat-preview');
  await assert.rejects(s.run('seat-confirm',offer.id),{status:402});
  assert.equal(s.state().team[1].licensed,undefined);assert.equal(s.state().activation,undefined);
});
test('retoma uma resposta perdida após a Stripe atualizar sem repetir a cobrança',async()=>{
  const s=scenario(),{offer}=await s.run('seat-preview');s.timeout();
  await assert.rejects(s.run('seat-confirm',offer.id),/timeout/);
  await assert.rejects(s.run('seat-preview',undefined,'third'),{status:409});
  assert.equal((await s.run('seat-preview')).offer.processing,true);
  await s.run('seat-confirm',offer.id);assert.equal(s.charges(),1);
});

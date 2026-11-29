import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {activateCapture,revokeCapture,seatPlan,activateSeat} from '../lib/stripe-seats.mjs';
import {settleTerms} from '../lib/seat-term.mjs';
import {models} from '../dist/agent-models.mjs';

const premium=models.findIndex(m=>m.premium),standard=models.findIndex(m=>!m.premium);
const item=(unit_amount,quantity=1)=>({id:'item'+unit_amount,quantity,current_period_end:1900000000,
  price:{currency:'brl',unit_amount,product:'product',recurring:{interval:'month',interval_count:1}}});

function scenario({access='approved',declined=false,pix=0}={}){
  const user={id:'owner'},contract={id:'contract',method:'stripe',providerId:'sub',owner:user.id};
  const sub={id:'sub',metadata:{contract:'contract',app:'atenda'},status:'active',livemode:false,customer:'cus_owner',
    default_payment_method:{type:'card',id:'pm_card'},latest_invoice:{id:'in_current',status:'paid'},items:{data:[item(49000)]}};
  if(pix){
    sub.default_payment_method={id:'pm_pix',type:'pix',customer:'cus_owner'};
  }
  let state={team:[{id:'base',model:standard,licensed:true},{id:'leads',model:premium},{id:'outro',model:premium}]},rev=1;
  const calls={update:[],created:[]};
  const api={
    prices:{list:async({lookup_keys})=>{assert.deepEqual(lookup_keys,['atenda_captacao_ativa_brl_390_v1']);return {data:[]}},
      create:async params=>{calls.created.push(params);return {id:'price_captacao',...item(params.unit_amount).price}}},
    invoices:{createPreview:async({subscription_details})=>{
      assert.equal(subscription_details.proration_behavior,'always_invoice');
      assert.deepEqual(subscription_details.items,[{price:'price_captacao',quantity:1}]);
      return {currency:'brl',amount_due:21000};
    }},
    subscriptions:{retrieve:async()=>structuredClone(sub),update:async(id,params,options)=>{
      calls.update.push({params,options});
      if(params.items?.[0]?.deleted){sub.items.data=sub.items.data.filter(i=>i.id!==params.items[0].id);return structuredClone(sub)}
      assert.equal(params.payment_behavior,'error_if_incomplete');assert.ok(options.idempotencyKey);
      if(declined)throw Object.assign(Error('declined'),{statusCode:402});
      sub.items.data.push(item(39000));Object.assign(sub.metadata,params.metadata);
      return structuredClone(sub);
    }}
  };
  if(pix){
    const mandate={id:'mandate_pix',status:'active',livemode:false,type:'multi_use',payment_method:'pm_pix',
      multi_use:{currency:'brl',amount:pix},payment_method_details:{type:'pix',pix:{payment_schedule:'monthly',amount_type:'maximum'}}};
    api.setupIntents={list:async()=>({data:[{customer:'cus_owner',payment_method:'pm_pix',status:'succeeded',livemode:false,mandate}]})};
    api.invoicePayments={list:async()=>({data:[]})};
  }
  const storage={read:async()=>({state:structuredClone(state),rev}),write:async(path,next,expected)=>{
    assert.equal(path,'empresas/owner/agentes.json');
    if(expected!==rev)throw Object.assign(Error('revision'),{status:409});
    state=structuredClone(next);return ++rev;
  },access:async(id,agent)=>({status:agent==='leads'?access:'available'})};
  const run=(op,offer,agent='leads')=>activateCapture(api,user,contract,{op,agent,offer},'sandbox',storage);
  return {run,api,sub,calls,contract,storage,state:()=>state};
}

test('a assinatura reconhece o item de Captação Ativa e soma R$ 390 à mensalidade',()=>{
  assert.equal(seatPlan({items:{data:[item(49000)]}}).monthly,49000);
  const plan=seatPlan({items:{data:[item(49000),item(19000,2),item(39000)]}});
  assert.equal(plan.seats,3);assert.equal(plan.monthly,49000+2*19000+39000);assert.ok(plan.capture);
  assert.throws(()=>seatPlan({items:{data:[item(49000),item(39000,2)]}}),{status:409},'quantidade diferente de 1');
  assert.throws(()=>seatPlan({items:{data:[item(49000),item(12345)]}}),{status:409},'item desconhecido');
});

test('Captação só é ativada com a cobrança paga na assinatura, uma única vez',async()=>{
  const s=scenario();
  const {offer}=await s.run('capture-preview');
  assert.equal(offer.due,21000);assert.equal(offer.monthly,49000+39000);assert.equal(offer.upgrade,true);
  assert.equal(s.calls.created[0].unit_amount,39000);assert.equal(s.calls.created[0].product_data.name,'Atenda · Captação Ativa');
  assert.equal(s.state().team[1].licensed,undefined,'a prévia não ativa nada');
  await s.run('capture-confirm',offer.id);
  assert.equal(s.calls.update.length,1);
  const leads=s.state().team[1];
  assert.equal(leads.licensed,true);assert.equal(leads.captureContract,'contract');assert.equal(s.state().activation,undefined);
  assert.deepEqual(await s.run('capture-preview'),{activated:true});
  await assert.rejects(s.run('capture-preview',undefined,'outro'),/já inclui a Captação Ativa de outro Dot|liberação comercial/);
  assert.equal(s.calls.update.length,1,'nenhuma cobrança repetida');
});

test('sem liberação comercial, sem assinatura ou com pagamento recusado, o Dot continua desativado',async()=>{
  await assert.rejects(scenario({access:'requested'}).run('capture-preview'),{status:403});
  const s=scenario();
  await assert.rejects(activateCapture(s.api,{id:'owner'},null,{op:'capture-preview',agent:'leads'},'sandbox',s.storage),{status:409});
  const declined=scenario({declined:true});
  const {offer}=await declined.run('capture-preview');
  await assert.rejects(declined.run('capture-confirm',offer.id),{status:402});
  assert.equal(declined.state().team[1].licensed,undefined);assert.equal(declined.state().activation,undefined);
  await assert.rejects(declined.run('capture-confirm','oferta-falsa'),{status:409});
});

test('o teto do Pix Automático precisa cobrir a mensalidade com a Captação',async()=>{
  const low=scenario({pix:49000});
  await assert.rejects(low.run('capture-preview'),/490,00.*880,00/);
  const ok=scenario({pix:88000});
  assert.equal((await ok.run('capture-preview')).offer.monthly,88000);
});

test('vagas de Dot continuam funcionando com a Captação na assinatura',async()=>{
  const s=scenario();s.sub.items.data.push(item(39000));
  s.api.prices.list=async()=>({data:[{id:'price_extra',...item(19000).price}]});
  s.api.invoices.createPreview=async()=>({currency:'brl',amount_due:9400});
  const state=s.state();state.team.push({id:'extra',model:standard});
  const store={read:async()=>({state:structuredClone(state),rev:1}),write:async()=>2};
  const {offer}=await activateSeat(s.api,{id:'owner'},s.contract,{op:'seat-preview',agent:'extra'},'sandbox',store);
  assert.equal(offer.monthly,49000+19000+39000);
});

test('sem o item pago, o Dot de Captação para de responder e a revogação tira a cobrança',async()=>{
  const owner=randomUUID(),leads={id:randomUUID(),model:premium,licensed:true,captureContract:'contract'};
  let doc={rev:'v1',state:{team:[{id:randomUUID(),model:standard,licensed:true},leads]}};
  const read=async()=>structuredClone(doc),write=async(path,state)=>{doc={rev:'v2',state};return 'v2'};
  const settled=await settleTerms(owner,{contract:'contract',capture:false,read,write});
  assert.equal(settled.state.team[1].licensed,false);assert.equal(settled.state.team[1].captureContract,undefined);
  const s=scenario();s.sub.items.data.push(item(39000));
  let team={rev:'r1',state:{team:[{id:'base',model:standard,licensed:true},{id:'leads',model:premium,licensed:true,captureContract:'contract'}]}};
  const result=await revokeCapture(s.api,'owner','leads','sandbox',{contractOf:async()=>s.contract,
    read:async()=>structuredClone(team),write:async(path,state)=>{team={rev:'r2',state};return 'r2'}});
  assert.deepEqual(result,{status:'available'});
  assert.equal(s.calls.update.length,1);assert.equal(s.calls.update[0].params.proration_behavior,'none');
  assert.equal(seatPlan(s.sub).capture,undefined);
  assert.equal(team.state.team[1].licensed,false);assert.equal(team.state.team[1].captureContract,undefined);
});

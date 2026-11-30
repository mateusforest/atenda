import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {activateCapture,revokeCapture,seatPlan,activateSeat} from '../lib/stripe-seats.mjs';
import {settleTerms} from '../lib/seat-term.mjs';
import {refreshCaptureBilling} from '../lib/stripe-billing.mjs';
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
  const approvals={leads:access,outro:'available'};
  const storage={read:async()=>({state:structuredClone(state),rev}),write:async(path,next,expected)=>{
    assert.equal(path,'empresas/owner/agentes.json');
    if(expected!==rev)throw Object.assign(Error('revision'),{status:409});
    state=structuredClone(next);return ++rev;
  },access:async(id,agent,action)=>{
    if(action==='revoke')approvals[agent]='available';
    return {status:approvals[agent]};
  },contractOf:async id=>{assert.equal(id,contract.id);return contract}};
  const run=(op,offer,agent='leads')=>activateCapture(api,user,contract,{op,agent,offer},'sandbox',storage);
  const suspend=(agent,overrides)=>revokeCapture(api,user.id,agent,'sandbox',{...storage,...overrides});
  return {run,suspend,api,sub,calls,contract,storage,approvals,state:()=>state};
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
  const s=scenario();
  const {offer}=await s.run('capture-preview');
  await s.run('capture-confirm',offer.id);
  await s.suspend('leads');await s.suspend('leads');
  assert.equal(s.calls.update.length,2);
  assert.equal(s.calls.update[1].params.proration_behavior,'none');
  assert.equal(seatPlan(s.sub).monthly,49000);
  assert.equal(s.state().team[1].licensed,false);assert.equal(s.state().team[1].captureContract,undefined);
  assert.equal(s.approvals.leads,'available');
});

test('suspender o outro Dot aprovado mantém o adicional e a licença do titular',async()=>{
  const s=scenario();
  const {offer}=await s.run('capture-preview');await s.run('capture-confirm',offer.id);
  s.approvals.outro='approved';
  const before=structuredClone(s.state().team[1]);
  const noLookup={contractOf:()=>assert.fail('Dot sem adicional não consulta contrato')};
  await s.suspend('outro',noLookup);await s.suspend('outro',noLookup);
  assert.deepEqual(s.state().team[1],before);
  assert.equal(s.state().team[2].licensed,false);
  assert.equal(s.approvals.outro,'available');assert.equal(s.approvals.leads,'approved');
  assert.equal(s.calls.update.length,1);assert.equal(seatPlan(s.sub).monthly,88000);
});

test('suspensão retoma após a Stripe remover o item e perder a resposta',async()=>{
  const s=scenario();
  const {offer}=await s.run('capture-preview');await s.run('capture-confirm',offer.id);
  const update=s.api.subscriptions.update;
  s.api.subscriptions.update=async(...args)=>{await update(...args);throw Error('Resposta perdida')};
  await assert.rejects(s.suspend('leads'),/Resposta perdida/);
  assert.equal(s.approvals.leads,'approved');assert.equal(s.state().activation.kind,'capture-revoke');
  assert.equal(seatPlan(s.sub).monthly,49000);
  await s.suspend('leads');
  assert.equal(s.calls.update.length,2);
  assert.equal(s.state().activation,undefined);assert.equal(s.state().team[1].licensed,false);
  assert.equal(s.approvals.leads,'available');
});

test('retentar uma suspensão nunca remove um item novo que substituiu o original',async()=>{
  const s=scenario(),{offer}=await s.run('capture-preview');
  await s.run('capture-confirm',offer.id);
  const update=s.api.subscriptions.update;
  s.api.subscriptions.update=async(...args)=>{await update(...args);throw Error('Resposta perdida')};
  await assert.rejects(s.suspend('leads'),/Resposta perdida/);
  s.sub.items.data.push({...item(39000),id:'outro-item'});
  await assert.rejects(s.suspend('leads'),{status:409});
  assert.equal(seatPlan(s.sub).capture.id,'outro-item');assert.equal(s.calls.update.length,2);
});

test('suspensão só usa o contrato do Dot na conta e no ambiente corretos',async()=>{
  const s=scenario();
  const {offer}=await s.run('capture-preview');await s.run('capture-confirm',offer.id);
  for(const contract of [null,{...s.contract,id:'antigo'},{...s.contract,owner:'outra-empresa'}]){
    await assert.rejects(s.suspend('leads',{contractOf:async()=>contract}),{status:409});
  }
  s.sub.livemode=true;
  await assert.rejects(s.suspend('leads'),{status:409});
  assert.equal(s.calls.update.length,1);assert.equal(s.approvals.leads,'approved');
  assert.equal(s.state().team[1].licensed,true);assert.equal(s.state().activation,undefined);
});

test('suspensão durante a confirmação aguarda e mantém a autorização do Dot',async()=>{
  const s=scenario();
  const {offer}=await s.run('capture-preview');
  const update=s.api.subscriptions.update;
  s.api.subscriptions.update=async(...args)=>{
    await assert.rejects(s.suspend('leads'),{status:409});
    assert.equal(s.approvals.leads,'approved');
    return update(...args);
  };
  await s.run('capture-confirm',offer.id);
  assert.equal(s.state().team[1].captureContract,s.contract.id);
});

test('suspender um Dot não cancela a oferta aberta de outro Dot sem alterar a mensalidade',async()=>{
  const s=scenario();s.approvals.outro='approved';
  const {offer}=await s.run('capture-preview');
  await s.suspend('outro');
  await s.run('capture-confirm',offer.id);
  assert.equal(s.state().team[1].licensed,true);assert.equal(s.approvals.outro,'available');
});

test('a mensalidade salva acompanha ativação e suspensão mesmo sem webhook e após falha de gravação',async()=>{
  const s=scenario(),id=s.contract.id,account=s.contract.owner;
  let stored={...s.contract,enrolled:true,checkoutId:'cs_teste',amount:49000,invoices:[]};
  let writes=0,conflict=true,unavailable=false;
  const storage={
    load:async path=>{
      assert.equal(path,'assinaturas/sandbox/contracts/'+id+'.json');
      return {data:structuredClone(stored),etag:'v'+writes};
    },
    save:async(path,data,etag)=>{
      assert.equal(etag,'v'+writes);
      if(unavailable)throw Error('Gravação indisponível');
      if(conflict){
        conflict=false;writes++;
        stored.invoices.push({id:'fatura-anterior',date:'2026-08-01',amount:49000});
        throw Object.assign(Error('Mudança concorrente'),{status:409});
      }
      stored=structuredClone(data);writes++;
    }
  };
  s.api.checkout={sessions:{retrieve:async checkout=>{
    assert.equal(checkout,stored.checkoutId);
    return {status:'complete',metadata:{app:'atenda'},client_reference_id:id,subscription:s.sub.id};
  }}};
  const syncBilling=(api,owner,contract,environment)=>refreshCaptureBilling(api,owner,contract,environment,storage);
  const confirm=offer=>activateCapture(s.api,{id:account},s.contract,{op:'capture-confirm',agent:'leads',offer},'sandbox',{...s.storage,syncBilling});
  const {offer}=await s.run('capture-preview');
  unavailable=true;
  await assert.rejects(confirm(offer.id),/Gravação indisponível/);
  assert.equal(s.state().activation.processing,true);
  unavailable=false;
  await confirm(offer.id);
  assert.equal(stored.amount,88000);assert.equal(stored.captureAmount,39000);
  assert.equal(stored.invoices[0].id,'fatura-anterior');
  assert.equal(s.calls.update.length,1);
  await s.suspend('outro',{syncBilling:()=>assert.fail('Dot sem cobrança')});
  unavailable=true;
  await assert.rejects(s.suspend('leads',{syncBilling}),/Gravação indisponível/);
  assert.equal(s.state().activation.kind,'capture-revoke');
  unavailable=false;
  await s.suspend('leads',{syncBilling});await s.suspend('leads',{syncBilling});
  assert.equal(stored.amount,49000);assert.equal(stored.captureAmount,0);
  assert.equal(s.calls.update.length,2);
  await assert.rejects(syncBilling(s.api,'outra-conta',id,'sandbox'),{status:409});
  s.sub.livemode=true;
  await assert.rejects(syncBilling(s.api,account,id,'sandbox'),{status:409});
});

test('a suspensão durante uma renovação em atraso atualiza o próximo valor e preserva a dívida da fatura',async()=>{
  const s=scenario();
  const doc={...s.contract,enrolled:true,checkoutId:'cs_teste',amount:88000,seats:1,captureAmount:39000,invoices:[]};
  const metadata={app:'atenda',contract:doc.id};
  s.api.checkout={sessions:{retrieve:async()=>({status:'complete',client_reference_id:doc.id,metadata,subscription:s.sub.id})}};
  s.sub.status='past_due';
  s.sub.latest_invoice={id:'fatura-em-aberto',status:'open',currency:'brl',billing_reason:'subscription_cycle',
    amount_remaining:88000,parent:{subscription_details:{subscription:s.sub.id}}};
  let updated;
  await refreshCaptureBilling(s.api,doc.owner,doc.id,'sandbox',{
    load:async()=>({data:structuredClone(doc),etag:'v1'}),save:async(path,data)=>{updated=data}
  });
  assert.equal(updated.overdue.amount,88000);
  assert.equal(updated.amount,49000);assert.equal(updated.captureAmount,0);
  assert.equal(updated.status,'review');assert.equal(updated.seats,1);
});

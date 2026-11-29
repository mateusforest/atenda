import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import Stripe from 'stripe';
import {checkoutParams,cancelStripeContract,resumeStripeContract,openRenewalInvoice,syncStripeContract} from '../lib/stripe-billing.mjs';
import {reduceSeat} from '../lib/stripe-seats.mjs';
import {settleTerms} from '../lib/seat-term.mjs';

async function verify(){
  const exhaust=process.argv.includes('--exhaust');
  const recover=exhaust||process.argv.includes('--recover-card');
  const resume=process.argv.includes('--resume');
  const cancelAll=resume||process.argv.includes('--cancel');
  const keepSeat=process.argv.includes('--undo');
  const key=process.env.STRIPE_SECRET_KEY;
  if(!/^(?:sk|rk)_test_[A-Za-z0-9]+$/.test(key||'')||process.env.BILLING_ENV==='production')throw Error('Requer chave de teste.');
  const api=new Stripe(key,{timeout:20000,maxNetworkRetries:1});
  const start=Math.floor(Date.now()/1000);
  const clock=await api.testHelpers.testClocks.create({frozen_time:start,name:cancelAll?'Atenda · cancelamento da assinatura':'Atenda · redução na renovação'});
  assert.equal(clock.livemode,false);
  let product;
  try{
    if(exhaust){
      try{
        const configs=await api.paymentMethodConfigurations.list({limit:100});
        const cfg=configs.data.find(c=>c.is_default&&c.active);
        console.log('ATENDA_PIX_CONFIG',JSON.stringify({livemode:cfg?.livemode,available:cfg?.pix?.available,preference:cfg?.pix?.display_preference?.value}));
      }catch(e){console.log('ATENDA_PIX_CONFIG_ERROR',e.code||e.type)}
      const p=checkoutParams({id:'qa-'+randomUUID(),seats:2,amount:68000,acceptedAt:new Date().toISOString()},'qa@example.invalid');
      let probe;
      try{
        probe=await api.checkout.sessions.create({...p,allowed_payment_method_types:['pix']});
        console.log('ATENDA_PIX_CHECKOUT',JSON.stringify({livemode:probe.livemode,methods:probe.payment_method_types,mode:probe.mode}));
      }catch(e){console.log('ATENDA_PIX_CHECKOUT_ERROR',e.code||e.type,String(e.message).slice(0,300))}
      finally{if(probe)await api.checkout.sessions.expire(probe.id)}
    }
    const user={id:randomUUID(),email:'qa@example.invalid'};
    const contract={id:'qa-'+randomUUID(),owner:user.id,method:'stripe'};
    const customer=await api.customers.create({test_clock:clock.id,name:'Teste de renovação Atenda'});
    const card=await api.paymentMethods.attach('pm_card_visa',{customer:customer.id});
    product=await api.products.create({name:'Teste de ciclo Atenda'});
    const items=[49000,19000].map(unit_amount=>({price_data:{product:product.id,currency:'brl',unit_amount,recurring:{interval:'month'}}}));
    const subscription=await api.subscriptions.create({customer:customer.id,default_payment_method:card.id,items,metadata:{app:'atenda',contract:contract.id},expand:['latest_invoice']});
    contract.providerId=subscription.id;
    assert.equal(subscription.livemode,false);assert.equal(subscription.latest_invoice.amount_paid,68000);
    const agent=randomUUID();
    let state={team:[{id:'base',licensed:true},{id:agent,name:'Orçamento',licensed:true,seatContract:contract.id}]},rev=1;
    const store={read:async()=>({state:structuredClone(state),rev}),write:async(path,next,expected)=>{
      assert.equal(expected,rev);state=structuredClone(next);return ++rev;
    }};
    const invoices=()=>api.invoices.list({subscription:subscription.id,limit:10});
    if(cancelAll||recover){
      contract.checkoutId='isolated-clock';contract.invoices=[];
      const session={status:'complete',client_reference_id:contract.id,customer_email:user.email,metadata:{app:'atenda'},subscription:subscription.id};
      // The clock supplies the real subscription, invoice and payment. Checkout itself does not create the clock.
      const clockApi={subscriptions:api.subscriptions,checkout:{sessions:{retrieve:async()=>session}}};
      let now=start,pauses=0;
      const pause=async owner=>{assert.deepEqual(owner,user);pauses++};
      const sync={settle:(owner,params)=>settleTerms(owner,{...params,...store,pause,now})};
      const end=subscription.items.data[0].current_period_end;
      if(recover){
        const declined=await api.paymentMethods.attach('pm_card_chargeCustomerFail',{customer:customer.id});
        await api.subscriptions.update(subscription.id,{default_payment_method:declined.id,proration_behavior:'none'});
        await syncStripeContract(clockApi,contract,session,undefined,sync);
        assert.equal(contract.status,'authorized');assert.equal(contract.seats,2);
        now=await advance(end+86400);
        await syncStripeContract(clockApi,contract,session,undefined,sync);
        assert.equal(contract.status,'review');
        const debt=contract.overdue;
        assert.equal(debt?.amount,68000);assert.equal(contract.invoices.find(i=>i.id===debt.invoice)?.status,'REFUSED');
        const active=()=>state.team.filter(a=>a.licensed&&!a.paused).length;
        assert.equal(active(),2);assert.equal(pauses,0);
        if(exhaust){
          const {DatabaseSync}=await import('node:sqlite');
          const {automaticAgent}=await import('../gateway/automatic.mjs');
          const db=new DatabaseSync(':memory:');
          let polls=0;
          const channel=automaticAgent({db,sessionId:'qa',ownerId:user.id,gateway:async()=>{
            polls++;return [];
          }});
          channel.configure({mode:'enable',revision:'',owner:user,agent,profile:{name:'Luna',goal:'Orientar',greeting:'Olá'}});
          const verifySync={settle:(owner,params)=>settleTerms(owner,{...params,...store,now,pause:async company=>{
            await pause(company);
            const current=channel.status();
            if(current.enabled)channel.configure({owner:company,mode:'pause',revision:current.revision});
          }})};
          let bill=await api.invoices.retrieve(debt.invoice);
          for(let i=0;i<15;i++){
            const sub=await api.subscriptions.retrieve(subscription.id);
            console.log('ATENDA_RETRY',JSON.stringify({hours:(now-end)/3600,attempts:bill.attempt_count,nextHours:bill.next_payment_attempt?(bill.next_payment_attempt-end)/3600:null,status:sub.status,endedHours:sub.ended_at?(sub.ended_at-end)/3600:null,active:active(),pauses}));
            if(sub.status==='canceled')break;
            assert.equal(sub.status,'past_due');assert.equal(active(),2);assert(channel.status().enabled);
            assert(bill.next_payment_attempt&&now<=end+45*86400,'A Stripe não encerrou nem agendou nova tentativa.');
            now=await advance(Math.max(now+60,bill.next_payment_attempt+60));
            await syncStripeContract(clockApi,contract,session,undefined,verifySync);
            bill=await api.invoices.retrieve(debt.invoice);
          }
          assert.equal(contract.status,'canceled');assert.equal(bill.amount_paid,0);
          assert.equal(active(),0);assert.equal(channel.status().enabled,false);
          await syncStripeContract(clockApi,contract,session,undefined,verifySync);
          await channel.tick();
          assert.equal(pauses,1);assert.equal(polls,0);
          const gatewayEnabled=channel.status().enabled;db.close();
          console.log('ATENDA_EXHAUST_OK',JSON.stringify({livemode:bill.livemode,attempts:bill.attempt_count,activeAgents:active(),gatewayEnabled,postExpiryPolls:polls,paid:bill.amount_paid}));
          return;
        }
        const link=await openRenewalInvoice(api,contract,debt.invoice);
        assert.equal(new URL(link.invoiceUrl).hostname,'invoice.stripe.com');
        const replacement=await api.paymentMethods.attach('pm_card_mastercard',{customer:customer.id});
        const paid=await api.invoices.pay(debt.invoice,{payment_method:replacement.id},{idempotencyKey:'atenda-qa-'+debt.invoice});
        assert.equal(paid.status,'paid');assert.equal(paid.amount_paid,68000);
        await syncStripeContract(clockApi,contract,session,undefined,sync);
        await syncStripeContract(clockApi,contract,session,undefined,sync);
        assert.equal(contract.status,'authorized');assert.equal(contract.overdue,null);assert.equal(active(),2);
        assert.equal(contract.invoices.find(i=>i.id===paid.id)?.status,'CAPTURED');
        await assert.rejects(openRenewalInvoice(api,contract,paid.id),{status:409});
        assert.equal((await invoices()).data.length,2);
        const restored=await api.subscriptions.retrieve(subscription.id);
        assert.ok(restored.default_payment_method===replacement.id,'O cartão novo não ficou como padrão.');
        now=await advance(restored.items.data[0].current_period_end+86400);
        await syncStripeContract(clockApi,contract,session,undefined,sync);
        const bills=(await invoices()).data;
        assert.equal(bills.length,3);assert(bills.every(i=>i.status==='paid'&&i.amount_paid===68000));
        assert.equal(active(),2);assert.equal(pauses,0);assert.equal(contract.status,'authorized');
        console.log('ATENDA_RECOVERY_OK',JSON.stringify({livemode:restored.livemode,failedAmount:debt.amount,activeAgents:active(),pauses,sameInvoicePaid:paid.amount_paid,cardUpdated:true,nextRenewalPaid:68000}));
        return;
      }
      await cancelStripeContract(clockApi,contract,sync);
      await cancelStripeContract(clockApi,contract,sync);
      assert.equal(contract.cancelAt,end);assert.equal(contract.status,'authorized');
      assert.equal((await invoices()).data.length,1);
      if(resume){
        now=await advance(start+86400);
        const offer=contract.resumeOffer;
        await resumeStripeContract(clockApi,contract,offer,sync);
        await resumeStripeContract(clockApi,contract,offer,sync);
        const renewedSub=await api.subscriptions.retrieve(subscription.id);
        assert.equal(renewedSub.cancel_at_period_end,false);
        assert.equal(renewedSub.items.data[0].current_period_end,end);
        assert.equal(contract.cancelAt,null);assert.equal(state.subscriptionEnd,undefined);
        assert.equal((await invoices()).data.length,1);
        const preview=await api.invoices.createPreview({subscription:subscription.id});
        assert.equal(preview.amount_due,68000);assert.equal(preview.currency,'brl');
        now=await advance(end-1);
        assert.equal((await invoices()).data.length,1);
        await syncStripeContract(clockApi,contract,session,undefined,sync);
        assert(state.team.every(a=>a.licensed&&!a.paused));
        now=await advance(end+86400);
        await syncStripeContract(clockApi,contract,session,undefined,sync);
        const bills=(await invoices()).data;
        assert.equal(bills.length,2);
        const renewal=bills.find(i=>i.id!==subscription.latest_invoice.id);
        assert.equal(renewal.billing_reason,'subscription_cycle');assert(renewal.created>=end);
        assert.equal(renewal.status,'paid');assert.equal(renewal.currency,'brl');assert.equal(renewal.amount_paid,68000);
        assert.equal(contract.status,'authorized');assert.equal(contract.seats,2);
        assert.equal(contract.invoices.find(i=>i.id===renewal.id)?.status,'CAPTURED');
        assert.equal(pauses,0);assert.equal(state.team.length,2);assert(state.team.every(a=>a.licensed&&!a.paused));
        console.log('ATENDA_RESUME_OK',JSON.stringify({livemode:renewedSub.livemode,immediateInvoices:0,activeAgents:state.team.length,pauses,nextInvoice:renewal.amount_paid,status:renewal.status,reason:renewal.billing_reason}));
        return;
      }
      now=await advance(end-1);
      await syncStripeContract(clockApi,contract,session,undefined,sync);
      assert.equal(contract.status,'authorized');assert(state.team.every(a=>a.licensed));assert.equal(pauses,0);
      now=await advance(end+60);
      await syncStripeContract(clockApi,contract,session,undefined,sync);
      assert.equal(contract.status,'canceled');assert.equal(contract.endedAt,end);
      assert(state.team.every(a=>!a.licensed&&a.paused));
      now=await advance(end+86400);
      await syncStripeContract(clockApi,contract,session,undefined,sync);
      assert.equal(pauses,1);
      const bills=(await invoices()).data;
      assert.equal(bills.length,1);assert.equal(bills[0].id,subscription.latest_invoice.id);assert.equal(bills[0].amount_paid,68000);
      console.log('ATENDA_CANCEL_OK',JSON.stringify({livemode:false,activeAgentsBeforeEnd:2,activeAgentsAfterEnd:0,status:contract.status,originalPaid:bills[0].amount_paid,newInvoices:0,nextCharge:0}));
      return;
    }
    const run=(op,offer)=>reduceSeat(api,user,contract,{op,id:contract.id,agent,offer},'sandbox',store);
    const {reduction}=await run('reduce-preview');assert.equal(reduction.monthly,49000);
    await run('reduce-confirm',reduction.id);
    if(keepSeat){
      const term=state.endingSeats[0].id;
      const undo=(op,offer)=>reduceSeat(api,user,contract,{op,id:contract.id,term,offer},'sandbox',store);
      const result=await undo('undo-preview');
      assert.equal(result.reduction.due,0);assert.equal(result.reduction.monthly,68000);
      assert.equal((await undo('undo-confirm',result.reduction.id)).nextAmount,68000);
      await undo('undo-confirm',result.reduction.id);
      assert.equal(state.endingSeats.length,0);assert.equal(state.team[1].licensed,true);
    }
    assert.equal((await invoices()).data.length,1);
    const pause=async(owner,id)=>{assert.equal(owner.id,user.id);assert.equal(id,agent)};
    async function advance(time){
      await api.testHelpers.testClocks.advance(clock.id,{frozen_time:time});
      for(let i=0;i<80;i++){
        const current=await api.testHelpers.testClocks.retrieve(clock.id);
        if(current.status==='ready')return current.frozen_time;
        assert.notEqual(current.status,'internal_failure');await delay(1500);
      }
      throw Error('Tempo esgotado ao avançar o relógio.');
    }
    await settleTerms(user.id,{...store,pause,now:await advance(reduction.renewal-1)});
    assert.equal(state.team[1].licensed,true);assert.equal((await invoices()).data.length,1);
    const renewedAt=await advance(reduction.renewal+60);
    const renewed=await api.subscriptions.retrieve(subscription.id);
    await settleTerms(user.id,{...store,pause,contract:contract.id,now:renewedAt,periodStart:renewed.items.data[0].current_period_start});
    assert.equal(state.team[1].licensed,keepSeat);assert.equal(state.team[0].licensed,true);
    await advance(reduction.renewal+86400);
    const bills=(await invoices()).data;
    assert.equal(bills.length,2);
    const bill=bills.find(row=>row.id!==subscription.latest_invoice.id);
    assert.equal(bill.status,'paid');assert.equal(bill.amount_paid,keepSeat?68000:49000);
    console.log('ATENDA_RENEWAL_OK', {undo:keepSeat,immediateInvoices:0,activeAfter:state.team[1].licensed,renewalPaid:bill.amount_paid,invoices:bills.length});
  }finally{
    await api.testHelpers.testClocks.del(clock.id);
    if(product)await api.products.update(product.id,{active:false});
  }
}
verify().catch(error=>{
  console.error('ATENDA_RENEWAL_ERROR',String(error.code||error.name),String(error.message).replace(/(?:sk|rk|pk)_(?:test|live)_\S+/g,'[omitido]').slice(0,320));
  process.exitCode=1;
});

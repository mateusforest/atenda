import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {benefitPath,checkoutBenefit,currentBenefit,manageBenefit} from '../lib/account-benefit.mjs';
import {requireServiceAccess} from '../lib/subscriber-access.mjs';
import {openStripeCheckout} from '../lib/stripe-billing.mjs';

const account=randomUUID(),owner=randomUUID();
const now=()=>Date.parse('2026-12-01T15:00:00Z');
const env={BILLING_ENV:'production'};

test('isenção vale somente para a conta, ambiente e período autorizados e pode ser revogada',async()=>{
  const path=benefitPath('production',account);
  const records=new Map([['administracao/contas/'+account+'.json',{data:{id:account}}]]);
  const load=async key=>records.get(key),save=async(key,data,etag)=>{
    assert.equal(etag,records.get(key)?.etag);
    const rev=randomUUID();records.set(key,{data,etag:rev});return rev;
  };
  const deps={env,now,load,save};
  const grant=await manageBenefit(owner,{op:'save',revision:'',account,kind:'exemption',until:'2026-12-01'},deps);
  assert.equal(grant.benefit.updatedBy,owner);
  assert.equal(currentBenefit(grant.benefit,Date.parse('2026-12-02T02:59:59Z'))?.kind,'exemption');
  assert.equal(currentBenefit(grant.benefit,Date.parse('2026-12-02T03:00:00Z')),null);
  const access={env,now,read:async key=>(await load(key))?.data};
  await requireServiceAccess(account,access);
  await assert.rejects(requireServiceAccess(randomUUID(),access),{status:402});
  await assert.rejects(requireServiceAccess(account,{...access,env:{BILLING_ENV:'sandbox'}}),{status:402});
  await assert.rejects(manageBenefit(owner,{op:'revoke',revision:'',account},deps),{status:409});
  await manageBenefit(owner,{op:'revoke',revision:grant.revision,account},deps);
  assert.equal(records.get(path).data.kind,null);
  await assert.rejects(requireServiceAccess(account,access),{status:402});
});

test('desconto e bônus produzem o valor exibido e são aplicados pelo Stripe Checkout',async()=>{
  const amount=49000;
  const offer={id:randomUUID(),kind:'discount',unit:'percent',value:20,cycles:3,until:'2026-12-30',updatedBy:owner};
  const benefit=checkoutBenefit(offer,amount);
  assert.equal(benefit.total,39200);
  assert.equal('updatedBy' in benefit,false);
  assert.equal(checkoutBenefit({...offer,kind:'bonus',unit:'amount',value:5000,cycles:1},amount).total,44000);
  const s={id:randomUUID(),seats:1,amount,benefit,acceptedAt:new Date().toISOString(),stripeCheckoutVersion:3};
  const api={coupons:{create:async(params,options)=>{
    assert.equal(params.percent_off,20);
    assert.equal(params.duration,'repeating');
    assert.equal(params.duration_in_months,3);
    assert.equal(params.max_redemptions,1);
    assert.equal(options.idempotencyKey,'atenda-benefit-'+s.id);
    return {id:'coupon_fixture'};
  }},checkout:{sessions:{create:async params=>{
    assert.deepEqual(params.discounts,[{coupon:'coupon_fixture'}]);
    assert.equal(params.line_items[0].price_data.unit_amount,amount);
    return {status:'open',mode:'subscription',client_reference_id:s.id,id:'cs_fixture',client_secret:'fixture'};
  }}}};
  assert.equal(await openStripeCheckout(api,s,'teste@example.test','https://atendadot.com'),'fixture');
  assert.equal(s.status,'pending');
});

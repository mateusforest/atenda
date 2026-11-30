import test from 'node:test';
import assert from 'node:assert/strict';
import {atendaRecurring} from '../lib/mf-recurring.mjs';
const p=(unit_amount,quantity=1)=>({quantity,price:{currency:'brl',unit_amount,recurring:{interval:'month',interval_count:1,usage_type:'licensed'}}});
const sub=(contract,options={})=>({status:'active',livemode:true,customer:'cus_1',metadata:{app:'atenda',contract},items:{has_more:false,data:[p(49000),p(19000,2)]},...options});
const fixture=rows=>({subscriptions:{list:async function* (options){assert.deepEqual(options,{status:'active',limit:100});yield*rows}}});
test('recurring totals use only renewing live Atenda subscriptions and count each customer once',async()=>{
  const out=await atendaRecurring(fixture([sub('a'),sub('b'),sub('test',{livemode:false}),sub('cancel',{cancel_at_period_end:true}),sub('foreign',{metadata:{app:'other'}})]));
  assert.equal(out.mrrCents,174000);assert.equal(out.arrCents,2088000);assert.equal(out.activeCustomers,1);assert.ok(Date.parse(out.capturedAt));
  assert.equal((await atendaRecurring(fixture([]))).mrrCents,0);
});
test('rejects partial results and repeated subscription contracts instead of overstating MRR',async()=>{
  await assert.rejects(atendaRecurring(fixture([sub('a'),sub('a')])));
  await assert.rejects(atendaRecurring(fixture([sub('a',{items:{has_more:true,data:[p(49000)]}})])));
});

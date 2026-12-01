import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {hasCurrentPayment,billingExempt,requireServiceAccess} from '../lib/subscriber-access.mjs';
import {workerToken} from '../lib/official-channel.mjs';
import admin from '../api/admin.mjs';

const user=randomUUID(),contract=randomUUID(),now=()=>Date.parse('2026-11-29T15:00:00Z');
function store(environment,invoice,extra={}){
  const files={
    ['assinaturas/'+environment+'/accounts/'+user+'.json']:{id:contract},
    ['assinaturas/'+environment+'/contracts/'+contract+'.json']:{enrolled:true,owner:user,method:'stripe',invoices:[invoice],...extra}
  };
  return async path=>files[path]??null;
}
const paid={status:'CAPTURED',date:'2026-11-10',periodEnd:now()/1000+86400};

test('mensalidade vigente é lida no ambiente de cobrança configurado',async()=>{
  assert.equal(await hasCurrentPayment(user,{env:{},read:store('production',paid),now}),false,'cobrança desligada');
  assert.equal(await hasCurrentPayment(user,{env:{BILLING_ENV:'production'},read:store('production',paid),now}),true);
  assert.equal(await hasCurrentPayment(user,{env:{BILLING_ENV:'sandbox'},read:store('sandbox',paid),now}),true);
  assert.equal(await hasCurrentPayment(user,{env:{BILLING_ENV:'sandbox'},read:store('production',paid),now}),false,'não mistura ambientes');
  assert.equal(await hasCurrentPayment(user,{env:{BILLING_ENV:'production'},read:store('production',{...paid,periodEnd:now()/1000-1}),now}),false,'período vencido');
  assert.equal(await hasCurrentPayment(user,{env:{BILLING_ENV:'production'},read:store('production',{...paid,status:'OPEN'}),now}),false,'fatura pendente');
  assert.equal(await hasCurrentPayment(user,{env:{BILLING_ENV:'production'},read:store('production',paid,{owner:randomUUID()}),now}),false,'contrato de outra conta');
  assert.equal(await hasCurrentPayment('../x',{env:{BILLING_ENV:'production'},read:store('production',paid),now}),false);
});

test('somente a conta que opera a Atenda dispensa a mensalidade',async()=>{
  const env={ATENDA_ADMIN_ID:user,WA_OWNER_EMAIL:'Dono@Atenda.test'};
  assert.equal(billingExempt(user,{env}),true);
  assert.equal(billingExempt(randomUUID(),{env,email:'dono@atenda.test'}),true);
  assert.equal(billingExempt(randomUUID(),{env,email:'cliente@example.test'}),false);
  assert.equal(billingExempt(randomUUID(),{env:{}}),false);
  await requireServiceAccess(user,{env});
  await requireServiceAccess(user,{env:{BILLING_ENV:'production'},read:store('production',paid),now});
  await assert.rejects(requireServiceAccess(user,{env:{BILLING_ENV:'production'},read:async()=>null,now}),{status:402});
});

test('Captação exige adicional pago no contrato vinculado e respeita o encerramento',async()=>{
  const options={env:{BILLING_ENV:'production'},now,captureContract:contract};
  assert.equal(await hasCurrentPayment(user,{...options,read:store('production',paid)}),false);
  assert.equal(await hasCurrentPayment(user,{...options,read:store('production',paid,{capture:true})}),true);
  assert.equal(await hasCurrentPayment(user,{...options,read:store('production',paid,{capture:true,cancelAt:now()/1000})}),false);
  assert.equal(await hasCurrentPayment(user,{...options,captureContract:randomUUID(),read:store('production',paid,{capture:true})}),false);
});

test('o conector não obtém resposta do Dot para conta sem mensalidade',async(t)=>{
  const saved={secret:process.env.WA_BRIDGE_SECRET,billing:process.env.BILLING_ENV,admin:process.env.ATENDA_ADMIN_ID};
  t.after(()=>{for(const [name,value] of [['WA_BRIDGE_SECRET',saved.secret],['BILLING_ENV',saved.billing],['ATENDA_ADMIN_ID',saved.admin]]){if(value===undefined)delete process.env[name];else process.env[name]=value}});
  process.env.WA_BRIDGE_SECRET='c'.repeat(64);delete process.env.BILLING_ENV;delete process.env.ATENDA_ADMIN_ID;
  const call=async body=>{
    const res={headers:{},setHeader(k,v){this.headers[k]=v},end(value){this.data=JSON.parse(value)}};
    await admin({url:'/api/admin?action=auto-reply',method:'POST',headers:{authorization:'Bearer '+workerToken('atenda-luna-autoreply-v1')},body},res);
    return res;
  };
  const turn={agent:randomUUID(),event:randomUUID()},profile={name:'Lia'},history=[{fromMe:false,text:'Oi'}];
  for(const body of [{owner:user,turn,profile,history},{owner:user,op:'station',profile:{office:{version:'a'.repeat(64)}},history},{owner:user,profile:{office:{version:'a'.repeat(64)}},history,turn}]){
    const res=await call(body);
    assert.equal(res.statusCode,402);
    assert.match(res.data.error,/mensalidade vigente/);
  }
  assert.equal((await call({owner:'../outra',turn,profile,history})).statusCode,400);
});

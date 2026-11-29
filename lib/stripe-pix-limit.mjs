import {problem,todayBR} from './subscriptions.mjs';

const objectId=value=>typeof value==='string'?value:value?.id;
const currency=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const money=cents=>currency.format(cents/100);

async function paymentMethod(api,sub){
  let method=sub.default_payment_method||sub.default_source;
  if(!method&&sub.customer){
    const customer=await api.customers.retrieve(objectId(sub.customer),{expand:['invoice_settings.default_payment_method','default_source']});
    if(!customer.deleted)method=customer.invoice_settings?.default_payment_method||customer.default_source;
  }
  if(typeof method==='string'&&method.startsWith('pm_'))method=await api.paymentMethods.retrieve(method);
  return method;
}

async function pixMandate(api,sub,method){
  const customer=objectId(sub.customer);
  if(!customer||objectId(method.customer)!==customer)return;
  const setup=await api.setupIntents.list({customer,payment_method:method.id,limit:1,expand:['data.mandate']});
  const intent=setup.data[0];
  let candidate;
  if(intent?.status==='succeeded'&&intent.livemode===sub.livemode&&objectId(intent.customer)===customer&&
      objectId(intent.payment_method)===method.id)candidate=intent.mandate;
  const invoice=objectId(sub.latest_invoice);
  if(invoice){
    const paid=await api.invoicePayments.list({invoice,status:'paid',limit:10,expand:['data.payment.payment_intent.latest_charge']});
    if(paid.has_more)return;
    for(const row of paid.data){
      const charge=row.payment?.payment_intent?.latest_charge;
      if(objectId(charge?.customer)!==customer||objectId(charge?.payment_method)!==method.id||charge.payment_method_details?.type!=='pix')continue;
      const reference=charge.payment_method_details.pix?.mandate;
      // Do not assume which of two different mandates Stripe will use on renewal.
      if(candidate&&reference&&objectId(candidate)!==reference){
        const previous=await api.mandates.retrieve(reference);
        if(previous.status!=='inactive')return;
      }
      candidate||=reference;
    }
  }
  return typeof candidate==='string'?api.mandates.retrieve(candidate):candidate;
}

export async function checkRecurringIncrease(api,sub,monthly,renewal){
  const method=await paymentMethod(api,sub);
  const type=method?.type||(method?.object==='card'?'card':null);
  if(!type){
    const allowed=sub.payment_settings?.payment_method_types;
    if(allowed?.length&&allowed.every(t=>t==='card'||t==='link'))return;
    throw problem(409,'Confira com a equipe da Atenda o meio de pagamento padrão desta assinatura e consulte a prévia novamente.');
  }
  if(type!=='pix')return;
  const mandate=await pixMandate(api,sub,method);
  const pix=mandate?.payment_method_details?.pix;
  const amount=mandate?.multi_use?.amount;
  const next=todayBR(new Date(renewal*1000));
  const nextStep='Peça à equipe da Atenda a regularização do Pix para essa mensalidade. Após autorizar no aplicativo do banco, consulte a prévia novamente.';
  if(!pix||mandate.payment_method_details.type!=='pix'||mandate.status!=='active'||mandate.type!=='multi_use'||
      mandate.livemode!==sub.livemode||objectId(mandate.payment_method)!==method.id||mandate.multi_use?.currency!=='brl'||
      !Number.isSafeInteger(amount)||amount<=0||!['fixed','maximum'].includes(pix.amount_type)||pix.payment_schedule!=='monthly'||
      (pix.start_date&&pix.start_date>next)||(pix.end_date&&pix.end_date<=next)){
    throw problem(409,'A Stripe ainda não confirmou uma autorização Pix mensal válida para '+money(monthly)+'. '+nextStep);
  }
  if(pix.amount_type==='fixed'?monthly!==amount:monthly>amount){
    const authorized=pix.amount_type==='fixed'?'o valor fixo de ':'até ';
    throw problem(409,'O Pix Automático autoriza '+authorized+money(amount)+'. A nova mensalidade é '+money(monthly)+'. '+nextStep);
  }
}

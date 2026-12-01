import {read,write} from '../lib/billing-store.mjs';
import {openStripeCheckout,syncStripeContract,cancelStripeContract,resumeStripeContract,openRenewalInvoice,stripeClient} from '../lib/stripe-billing.mjs';
import {reduceSeat,seatAvailability} from '../lib/stripe-seats.mjs';
import {list} from '@vercel/blob';
import {createHash,timingSafeEqual} from 'node:crypto';
import QRCode from 'qrcode';
import {basePrice,extraPrice,capturePrice,personalPrice,awaitingFirstPayment,billingConfig,stripePublishableKey,prepare,reconcilePix,problem,todayBR,configuredTeamSeats} from '../lib/subscriptions.mjs';
import {sicredi} from '../lib/sicredi.mjs';
import {verifyNotice,cardNotice,cancelCard} from '../lib/lyra.mjs';
import {readWorkspace} from '../lib/workspace-blob.mjs';
import {benefitPath,currentBenefit,checkoutBenefit} from '../lib/account-benefit.mjs';

const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export async function userOf(req){
  const auth=req.headers.authorization||'';
  if(!/^Bearer \S+$/.test(auth))throw problem(401,'Entre na sua conta Atenda.');
  const r=await fetch(new URL('/auth/v1/user',process.env.SUPABASE_URL),{headers:{Authorization:auth,apikey:process.env.SUPABASE_PUBLISHABLE_KEY},signal:AbortSignal.timeout(6000),redirect:'error'});
  if(r.status===429)throw problem(429,'Muitas consultas de acesso. Aguarde um instante e tente novamente.');
  if(!r.ok)throw problem([401,403].includes(r.status)?401:503,'Não foi possível validar a conta.');
  const user=await r.json();
  if(!uuid.test(user.id)||!user.email_confirmed_at)throw problem(403,'Confirme o e-mail da conta.');
  return user;
}
function jsonBody(req){try{return typeof req.body==='string'?JSON.parse(req.body):req.body}catch{throw problem(400,'JSON inválido.')}}
function cardIndex(root,id){return root+'card/'+createHash('sha256').update(id).digest('hex')+'.json'}
async function notice(root,req){
  const fields=typeof req.body==='string'?Object.fromEntries(new URLSearchParams(req.body)):req.body;
  verifyNotice(fields);
  const order=fields.vads_order_id||'';
  let id;
  if(fields.vads_subscription)id=(await read(cardIndex(root,fields.vads_subscription)))?.data.id;
  if(!id&&/^[a-f0-9]{32}$/i.test(order))id=order.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
  if(!uuid.test(id))throw problem(404,'Contrato de cartão não encontrado.');
  const path=root+'contracts/'+id+'.json', current=await read(path);
  if(!current||!current.data.enrolled)throw problem(404,'Contrato inexistente.');
  cardNotice(current.data,fields);
  if(current.data.providerId){
    const lookup=cardIndex(root,current.data.providerId), linked=await read(lookup);
    if(!linked)await write(lookup,{id});
    else if(linked.data.id!==id)throw problem(409,'Referência do processador divergente.');
  }
  await write(path,current.data,current.etag);
}
async function publicInfo(s){
  if(!s)return null;
  if(s.method==='stripe'&&s.status==='expired'&&!s.invoices?.some(i=>i.status==='CAPTURED'))return null;
  const {id,amount,seats,method,status,first,invoices,code}=s;
  return {id,amount,seats,method,status,first,capture:s.capture===true,awaitingFirstPayment:awaitingFirstPayment(s),
    renewal:s.renewal,cancelAt:s.cancelAt,overdue:s.overdue,resumeOffer:s.resumeOffer,endedAt:s.endedAt,invoices:invoices.slice(-24),benefit:s.benefit,code,
    qr:code?await QRCode.toDataURL(code,{margin:3,width:280}):undefined,cardForm:method==='card'&&status==='pending'?s.cardForm:undefined};
}
function cronAuthorized(req){
  const expected=process.env.CRON_SECRET;
  if(!expected)return false;
  const a=Buffer.from(req.headers.authorization||''),b=Buffer.from('Bearer '+expected);
  return a.length===b.length&&timingSafeEqual(a,b);
}
async function scan(root){
  let cursor,failures=0;
  const api=sicredi();
  do{
    const result=await list({prefix:root+'contracts/',limit:100,cursor});
    for(const blob of result.blobs){
      try{
        const record=await read(blob.pathname),s=record?.data;
        if(!s?.enrolled||s.method!=='pix'||s.status==='creating'&&Date.now()-Date.parse(s.acceptedAt)<120000)continue;
        const before=JSON.stringify(s);
        await reconcilePix(api,s,todayBR(),true);
        if(JSON.stringify(s)!==before)await write(blob.pathname,s,record.etag);
      }catch{failures++}
    }
    cursor=result.hasMore?result.cursor:null;
  }while(cursor);
  if(failures)throw problem(503,'Conciliação pendente em '+failures+' contrato(s).');
}
export default async function billing(req,res){
  res.setHeader('Cache-Control','private, no-store');res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options','nosniff');
  const send=(code,body)=>{res.statusCode=code;res.end(JSON.stringify(body))};
  try{
    if(!['GET','POST'].includes(req.method)){
      res.setHeader('Allow','GET, POST');
      return send(405,{error:'Método inválido.'});
    }
    const cfg=billingConfig(),root='assinaturas/'+cfg.environment+'/',action=new URL(req.url,'https://atenda.local').searchParams.get('action');
    if(action==='options'&&req.method==='GET')return send(200,{config:cfg,basePrice,extraPrice,capturePrice});
    if(action==='card-notification'){
      if(req.method!=='POST')throw problem(405,'Método inválido.');
      await notice(root,req);return send(200,{received:true});
    }
    if(action==='reconcile'){
      if(req.method!=='GET'||!cronAuthorized(req))throw problem(401,'Acesso restrito.');
      if(cfg.pix)await scan(root);
      const {subscriptionNotifications}=await import('../lib/administration.mjs');
      await subscriptionNotifications();return send(200,{ok:true});
    }
    const user=await userOf(req);
    const {accountType}=await import('../lib/account-type.mjs');
    const type=await accountType(user),personal=type==='personal';
    const account=root+'accounts/'+user.id+'.json',pointer=await read(account);
    let path=pointer?root+'contracts/'+pointer.data.id+'.json':null, current=path?await read(path):null;
    if(pointer&&(!current||current.data.owner!==user.id))throw problem(409,'Vínculo da assinatura inconsistente.');
    let s=current?.data,etag=current?.etag;
    if(s&&(s.plan==='personal')!==personal)throw problem(409,'A assinatura vinculada pertence a outro tipo de conta.');
    const configuredSeats=personal?1:configuredTeamSeats((await readWorkspace('empresas/'+user.id+'/agentes.json'))?.state.team);
    const syncingPending=req.method==='GET'&&s?.method==='stripe'&&cfg.stripe&&['creating','pending'].includes(s.status);
    if(syncingPending){
      const before=JSON.stringify(s);
      if(s.checkoutId)await syncStripeContract(stripeClient(),s);
      else if(Date.now()>=Date.parse(s.acceptedAt)+7200000)s.status='expired';
      if(before!==JSON.stringify(s))etag=await write(path,s,etag);
    }
    const canStart=!s||['canceled','expired','rejected'].includes(s.status);
    const offer=canStart?currentBenefit((await read(benefitPath(cfg.environment,user.id)))?.data):null;
    const configuredTotal=personal?personalPrice:basePrice+(configuredSeats-1)*extraPrice;
    const benefit=offer?.kind==='exemption'?{kind:offer.kind,until:offer.until}:checkoutBenefit(offer,configuredTotal);
    const captureBenefit=checkoutBenefit(offer,configuredTotal+capturePrice);
    let stripeCheckout;
    const save=async()=>{etag=await write(path,s,etag)};
    if(s&&!s.enrolled){s.enrolled=true;await save()}
    if(s?.status==='creating'&&s.method!=='stripe'&&!s.location&&!s.providerId&&Date.now()-Date.parse(s.acceptedAt)>120000){
      s.status='rejected';await save();
    }
    if(req.method==='POST'){
      const order=jsonBody(req);
      if(personal&&!['start','open','cancel','resume','recover-card'].includes(order?.op))throw problem(403,'Esta alteração pertence ao plano Empresa.');
      if(['reduce-preview','reduce-confirm','undo-preview','undo-confirm'].includes(order?.op))
        return send(200,await reduceSeat(stripeClient(),user,s,order,cfg.environment));
      if(['seat-preview','seat-confirm','capture-preview','capture-confirm'].includes(order?.op)){
        const {activateSeat}=await import('../lib/stripe-seats.mjs');
        const api=stripeClient();
        const result=await activateSeat(api,user,s,order,cfg.environment);
        if(result.activated&&order.op.startsWith('capture-')){
          const before=JSON.stringify(s);
          await syncStripeContract(api,s,undefined,undefined,{syncTeam:false});
          if(before!==JSON.stringify(s))await save();
        }
        return send(200,result);
      }
      if(order?.op==='start'){
        if(order.method!=='stripe'||!cfg.stripe)throw problem(503,'Este meio de pagamento aguarda habilitação.');
        if(s&&!['canceled','expired','rejected'].includes(s.status))throw problem(409,'Já existe uma contratação em andamento nesta conta.');
        if(order.seats!==configuredSeats)throw problem(409,'Sua equipe mudou. Atualize o checkout para conferir o novo total.');
        if(benefit?.kind==='exemption')throw problem(409,'Sua isenção está vigente. A contratação estará disponível após o término.');
        const selectedBenefit=order.capture===true?captureBenefit:benefit;
        if((order.benefitId??null)!==(selectedBenefit?.id??null))throw problem(409,'O benefício mudou. Confira o total antes de autorizar.');
        if(selectedBenefit&&selectedBenefit.total<50)throw problem(409,'O benefício excede o total disponível para cobrança. Solicite um ajuste à equipe.');
        const request=prepare(order,user.email,undefined,type);
        s={...request.subscription,owner:user.id,ownerEmail:user.email,enrolled:false,...(selectedBenefit?{benefit:selectedBenefit}:{})};
        path=root+'contracts/'+s.id+'.json';etag=undefined;
        await save();
        await write(account,{id:s.id},pointer?.etag);
        s.enrolled=true;await save();
      }else if(!s||order?.id!==s.id)throw problem(409,'Atualize a assinatura antes de continuar.');
      else if(order.op==='recover-card')return send(200,await openRenewalInvoice(stripeClient(),s,order.invoice));
      else if(order.op==='open'&&s.method==='stripe'&&['creating','pending'].includes(s.status)){
        // The owner already accepted this contract. Reuse the same Stripe session below.
      }else if(order.op==='refresh'&&s.method==='pix'){
        if(!cfg.pix)throw problem(503,'Pix indisponível.');
        await reconcilePix(sicredi(),s);await save();
      }else if(order.op==='cancel'||order.op==='resume'){
        if(order.confirmed!==true)throw problem(400,'Confirme a alteração da assinatura.');
        if(order.op==='resume'){await resumeStripeContract(stripeClient(),s,order.offer)}
        else if(s.method==='stripe'){s.ownerEmail=user.email;await cancelStripeContract(stripeClient(),s)}
        else if(s.method==='card'){await cancelCard(s)}
        else{
          if(!cfg.pix||!s.providerId)throw problem(409,'Aguarde a identificação da autorização no Sicredi.');
          await sicredi()('PATCH','rec/'+encodeURIComponent(s.providerId),{status:'CANCELADA'});
          await reconcilePix(sicredi(),s);
        }
        try{await save()}catch(error){
          if(error.status!==409)throw error;
          const latest=await read(path);
          if(s.method==='stripe'&&latest?.data.owner===user.id){
            s=latest.data;etag=latest.etag;
            const before=JSON.stringify(s);
            await syncStripeContract(stripeClient(),s);
            if(before!==JSON.stringify(s))await save();
          }else if(s.method==='card'&&s.status==='canceled'){
            s=latest.data;etag=latest.etag;s.status='canceled';await save();
          }else throw error;
        }
      }else throw problem(400,'Operação desconhecida.');
    }
    if(!syncingPending&&s?.method==='stripe'&&cfg.stripe&&!['canceled','expired'].includes(s.status)){
      const before=JSON.stringify(s);
      if(req.method==='POST'&&['start','open'].includes(jsonBody(req)?.op)){
        const secret=await openStripeCheckout(stripeClient(),s,user.email,req.headers.origin);
        if(secret)stripeCheckout={clientSecret:secret,publishableKey:stripePublishableKey()};
      }else if(s.checkoutId)await syncStripeContract(stripeClient(),s);
      else if(Date.now()>=Date.parse(s.acceptedAt)+7200000)s.status='expired';
      if(before!==JSON.stringify(s))await save();
    }
    const capacity=!personal&&s?.method==='stripe'&&s.status==='authorized'?await seatAvailability(user,s):undefined;
    send(200,{accountType:type,config:cfg,basePrice:personal?personalPrice:basePrice,...(!personal?{extraPrice,capturePrice,captureBenefit,capacity}:{}),subscription:await publicInfo(s),configuredSeats,benefit,stripeCheckout});
  }catch(e){
    if(e.type==='StripeInvalidRequestError'||e.type==='StripePermissionError'){
      const requestId=/^req_[a-zA-Z0-9]+$/.test(e.requestId)?e.requestId:'';
      const detail=String(e.message||'').replace(/(?:sk|rk|pk)_(?:test|live)_\S+|whsec_\S+|Bearer\s+\S+/gi,'[omitido]').slice(0,320);
      console.warn('Stripe Billing',requestId,e.statusCode,detail);
      return send(409,{error:'A Stripe não aceitou a operação. '+(requestId?'Referência '+requestId+'.':'Confira as permissões e os parâmetros da assinatura.')});
    }
    if(!e.status)console.warn('Billing indisponível',String(e.name),String(e.code||''),String(e.stack||'').split('\n').slice(1,3).map(line=>line.trim().replace(/\?.*/,'')).join(' '));
    const safe=Number.isInteger(e.status)&&e.status>=400&&e.status<=599;
    send(safe?e.status:503,{error:safe?e.message:'O serviço de assinaturas está indisponível. Consulte o estado da assinatura antes de repetir.'});
  }
}

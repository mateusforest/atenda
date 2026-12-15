import {callWindows,fault,uuid} from '../lib/wa-transport.mjs';
import {userOf} from './billing.mjs';
import {dashboard,jobs,acknowledge,registerAccount,phoneNumber} from '../lib/administration.mjs';
import {isWorker} from '../lib/official-channel.mjs';
import {saveLunaKey,lunaKey} from '../lib/luna-key.mjs';
import {lunaReply} from '../lib/luna.mjs';
import {persistService} from '../lib/whatsapp-crm.mjs';
import {createSignupLimit,signupAddress} from '../lib/signup-limit.mjs';
import {checkNewPassword,passwordError} from '../lib/password-safety.mjs';
import {samePortalOrigin} from '../lib/portal-origin.mjs';

const signupRetryAfter=createSignupLimit();

async function signup(body){
  const email=typeof body.email==='string'?body.email.trim():'',password=body.password;
  const name=typeof body.name==='string'?body.name.trim().slice(0,120):'';
  const phone=body.consent===true?phoneNumber(body.phone):'';
  if(!email||email.length>254||body.consent===true&&!phone)
    throw fault(400,'Confira o e-mail e o número com DDD.');
  await checkNewPassword(password);
  const {preferences}=await import('../lib/portal-spaces.mjs');
  const spaces=preferences(body.spaces);
  const target=new URL('/auth/v1/signup',process.env.SUPABASE_URL);
  target.searchParams.set('redirect_to',new URL('/login',process.env.ATENDA_PUBLIC_URL).href);
  const r=await fetch(target,{method:'POST',redirect:'error',signal:AbortSignal.timeout(14000),headers:{apikey:process.env.SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({email,password,data:{atenda_contact:!!phone,atenda_phone:phone,atenda_spaces:spaces,...(name?{atenda_quick_start:true,full_name:name}:{})}})});
  const result=await r.json();
  if(!r.ok)throw passwordError(result,fault(r.status===429?429:400,r.status===429?'Aguarde antes de tentar outro cadastro.':'O serviço de contas recusou o cadastro. Confira o e-mail e a senha.'));
  const user=result.user||result;
  if(uuid.test(user.id)&&(result.access_token||user.identities?.length)){
    const {setSignupType}=await import('../lib/account-type.mjs');
    // Auth already created the account. The portal can recover both records on first access.
    try{
      await setSignupType(user.id,spaces.space);
      await registerAccount(user);
    }catch{
      console.warn('Atenda: registro complementar pendente após cadastro.');
    }
  }
  return result.access_token?{access_token:result.access_token,refresh_token:result.refresh_token,expires_at:result.expires_at,expires_in:result.expires_in}:{accepted:true};
}
export default async function admin(req,res,{localEditor=false,signupLimit=signupRetryAfter}={}){
  res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Type','application/json; charset=utf-8');
  const send=(code,data)=>{res.statusCode=code;res.end(JSON.stringify(data))};
  try{
    const params=new URL(req.url,'https://atenda.local').searchParams,action=params.get('action')||'overview';
    if(req.method==='POST'&&['signup','change-password'].includes(action)&&!samePortalOrigin(req.headers))
      throw fault(403,'Abra a página de acesso da Atenda e tente novamente.');
    if(action==='signup'&&req.method==='POST'){
      const wait=signupLimit(signupAddress(req));
      if(wait){
        res.setHeader('Retry-After',String(wait));
        return send(429,{error:'Muitas tentativas de cadastro. Aguarde um minuto e tente de novo.'});
      }
    }
    if(action==='editor-mf-sync'&&req.method==='POST'){
      const {acceptEditorSnapshot}=await import('../lib/editor-mf-sync.mjs');
      return send(200,await acceptEditorSnapshot(req.headers.authorization,req.body));
    }
    let body=req.body??{};
    if(typeof body==='string'){
      try{body=JSON.parse(body)}catch{throw fault(400,'JSON inválido.')}
    }
    if(!body||typeof body!=='object'||Array.isArray(body))throw fault(400,'Envie os dados da solicitação como objeto.');
    if(action==='signup'&&req.method==='POST')return send(200,await signup(body));
    if(action==='change-password'&&req.method==='POST'){
      await userOf(req);
      await checkNewPassword(body.password);
      const update=await fetch(new URL('/auth/v1/user',process.env.SUPABASE_URL),{
        method:'PUT',redirect:'error',signal:AbortSignal.timeout(8000),
        headers:{Authorization:req.headers.authorization,apikey:process.env.SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'},
        body:JSON.stringify({password:body.password})
      });
      if(!update.ok){
        const result=await update.json().catch(()=>({}));
        throw passwordError(result,fault(update.status>=500?503:update.status,'Não foi possível alterar a senha. Entre novamente ou solicite outro link.'));
      }
      return send(200,{updated:true});
    }
    if(action==='personal-message'&&req.method==='POST'){
      if(!isWorker(req.headers.authorization,'atenda-personal-v1'))throw fault(401,'Acesso restrito.');
      const {personalMessage}=await import('../lib/personal-dot.mjs');
      return send(200,await personalMessage(body));
    }
    if(action==='agenda-check'&&req.method==='POST'){
      if(!isWorker(req.headers.authorization,'atenda-agenda-v1'))throw fault(401,'Acesso restrito.');
      const {agendaAllowed}=await import('../lib/appointments.mjs');
      return send(200,{allowed:await agendaAllowed(body.owner,body.channel)});
    }
    if(action==='finance-check'&&req.method==='POST'){
      if(!isWorker(req.headers.authorization,'atenda-finance-v1'))throw fault(401,'Acesso restrito.');
      const {dispatchCheck}=await import('../lib/finance-notices.mjs');
      return send(200,await dispatchCheck(body));
    }
    if(action==='service-record'&&req.method==='POST'){
      if(!isWorker(req.headers.authorization,'atenda-crm-v1'))throw fault(401,'Acesso restrito.');
      await persistService(body.owner,body.event);return send(200,{saved:true});
    }
    if(action==='handoff-mail'&&req.method==='POST'){
      if(!isWorker(req.headers.authorization,'atenda-handoff-mail-v1'))throw fault(401,'Acesso restrito.');
      if(body.op==='status'){
        const {teamMailStatus}=await import('../lib/notification-email.mjs');
        return send(200,teamMailStatus());
      }
      const {handoffEmail}=await import('../lib/handoff-email.mjs');
      try{return send(200,await handoffEmail(body))}
      catch(e){return send(e.status||503,{error:e.status?e.message:'Falha ao consultar o atendimento.',retryable:e.retryable===true||!e.status})}
    }
    if(action==='auto-reply'&&req.method==='POST'){
      if(!isWorker(req.headers.authorization,'atenda-luna-autoreply-v1'))throw fault(401,'Acesso restrito.');
      if(body.owner!=null){
        // Resposta de empresa: só com mensalidade vigente. Sem dono, é o suporte do número oficial da Atenda.
        if(!uuid.test(body.owner))throw fault(400,'Conta inválida.');
        const {requireServiceAccess}=await import('../lib/subscriber-access.mjs');
        await requireServiceAccess(body.owner);
        if(body.profile?.contactJid){
          const {salesContext}=await import('../lib/lead-intake.mjs');
          body.profile.leadContext=await salesContext(body.owner,body.profile.contactJid);
        }
      }
      if(body.profile?.office&&body.op==='station'){
        const {resolveOfficeTurn}=await import('../lib/office-publication.mjs');
        return send(200,await resolveOfficeTurn(body.owner,body.profile,body.history));
      }
      const key=await lunaKey();
      const {automaticMeteredReply,budgetMember,budgetHandoff}=await import('../lib/luna-budget.mjs');
      if(body.profile?.office){
        const {officeReply}=await import('../lib/office-publication.mjs');
        return send(200,await officeReply(body.owner,body.profile,body.history,(p,h,t)=>automaticMeteredReply({owner:body.owner,member:{id:t.station.id,boost:t.boost},profile:p,history:h,key,event:body.turn?.event})));
      }
      if(body.owner){
        if(!body.turn?.agent)return send(200,budgetHandoff());
        const member=await budgetMember(body.owner,body.turn.agent,{active:true});
        if(body.profile?.capture){
          const [{captureReply},{captureMember,companyName}]=await Promise.all([import('../lib/capture-ai.mjs'),import('../lib/capture-campaign.mjs')]);
          body.profile.capture.company=await companyName(body.owner);
          return send(200,await automaticMeteredReply({owner:body.owner,member:captureMember(member),profile:body.profile,history:body.history,key,event:body.turn.event,generate:captureReply}));
        }
        return send(200,await automaticMeteredReply({owner:body.owner,member,profile:body.profile,history:body.history,key,event:body.turn.event}));
      }
      return send(200,await lunaReply(body.profile,body.history,{key}));
    }
    if(action==='auto-voice'&&req.method==='POST'){
      if(!isWorker(req.headers.authorization,'atenda-luna-autoreply-v1'))throw fault(401,'Acesso restrito.');
      if(typeof body.audio!=='string'||!body.audio.length||body.audio.length>3800000)throw fault(413,'Tamanho do áudio inválido.');
      const key=await lunaKey();if(!key)throw fault(503,'Configure a chave da OpenAI.');
      const audio=new FormData();audio.set('model','gpt-transcribe');audio.set('file',new Blob([Buffer.from(body.audio,'base64')],{type:'audio/mpeg'}),'mensagem.mp3');
      const r=await fetch('https://api.openai.com/v1/audio/transcriptions',{method:'POST',redirect:'error',signal:AbortSignal.timeout(75000),headers:{Authorization:'Bearer '+key},body:audio});
      if(!r.ok)throw fault(502,'OpenAI respondeu HTTP '+r.status+' na transcrição.');
      return send(200,{text:String((await r.json()).text||'').slice(0,12000)});
    }
    if(action==='capture-leads'&&req.method==='POST'){
      if(!isWorker(req.headers.authorization,'atenda-capture-v1'))throw fault(401,'Acesso restrito.');
      const {captureLeads}=await import('../lib/capture-access.mjs');
      return send(200,{leads:await captureLeads(body.owner,body.agent)});
    }
    if(['capture-message','capture-events','capture-file'].includes(action)&&req.method==='POST'){
      if(!isWorker(req.headers.authorization,'atenda-capture-v1'))throw fault(401,'Acesso restrito.');
      const {campaignMessage,campaignEvents,presentationFile}=await import('../lib/capture-campaign.mjs');
      if(action==='capture-message')return send(200,await campaignMessage(body));
      if(action==='capture-events')return send(200,await campaignEvents(body));
      const file=await presentationFile(body);
      res.statusCode=200;res.setHeader('Content-Type','application/pdf');return res.end(file);
    }
    if(action==='delivery'&&req.method==='POST'){
      if(!isWorker(req.headers.authorization))throw fault(401,'Acesso restrito.');
      if(body.op==='pull')return send(200,{jobs:await jobs()});
      if(body.op==='ack'){await acknowledge(body.id,body.status);return send(200,{ok:true})}
      throw fault(400,'Operação de entrega inválida.');
    }
    const user=await userOf(req);
    const allowed=!!process.env.ATENDA_ADMIN_ID&&user.id===process.env.ATENDA_ADMIN_ID&&
      user.email?.trim().toLowerCase()==='hub@groupmf.com.br';
    if(action==='visit'&&req.method==='POST'){await registerAccount(user);return send(200,{admin:allowed})}
    if(!allowed)throw fault(403,'Esta área é exclusiva do proprietário da Atenda.');
    if(action==='access'&&req.method==='GET')return send(200,{admin:true});
    if(action==='benefit'&&['GET','POST'].includes(req.method)){
      const {manageBenefit}=await import('../lib/account-benefit.mjs');
      return send(200,await manageBenefit(user.id,req.method==='GET'?{account:params.get('account'),op:'read'}:body));
    }
    if(action==='verify-team-mail'&&req.method==='POST'){
      const {verifyTeamMail}=await import('../lib/notification-email.mjs');
      return send(200,await verifyTeamMail());
    }
    if(action==='editor-mf'&&req.method==='GET'){
      const {editorMarketing}=await import('../lib/editor-mf.mjs');
      return send(200,await editorMarketing(params.get('brand'),{localEditor}));
    }
    if(action==='capture'&&req.method==='POST'&&['grant','revoke'].includes(body.mode)){
      const {captureAccess}=await import('../lib/capture-access.mjs');
      return send(200,await captureAccess(body.account,body.agent,body.mode));
    }
    if(action==='luna'&&req.method==='POST'){await saveLunaKey(body.key);return send(200,{configured:true})}
    if(action==='luna'&&req.method==='GET')return send(200,{configured:!!await lunaKey()});
    if(action==='overview'&&req.method==='GET'){
      const offset=Number(params.get('offset')||0);
      if(!Number.isSafeInteger(offset)||offset<0)throw fault(400,'Página inválida.');
      await registerAccount(user);return send(200,await dashboard(offset,user.id,params.get("finance")==="1"));
    }
    if(action==='channel'&&(req.method==='GET'||req.method==='POST'&&['connect','pause','resume','finance-on','finance-off'].includes(body.op))){
      return send(200,await callWindows({op:'official',action:req.method==='GET'?'status':body.op,owner:{id:user.id,email:user.email}}));
    }
    throw fault(405,'Operação indisponível.');
  }catch(error){const known=Number.isInteger(error.status)&&error.status>=400&&error.status<=599;
    send(known?error.status:503,{error:known?error.message:'A administração está temporariamente indisponível.'})}
}

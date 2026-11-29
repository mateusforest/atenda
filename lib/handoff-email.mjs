import nodemailer from 'nodemailer';
import {readWorkspace} from './workspace-blob.mjs';
import {recordId,updateServiceRecords} from './whatsapp-crm.mjs';
import {fault,privateJid,uuid} from './wa-transport.mjs';
import {requestSummary} from './request-summary.mjs';
import {smtpOptions,teamMailStatus} from './notification-email.mjs';

const serviceDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'});

function prepareNotice(state,job){
  const day=serviceDay.format(job.opened);
  const idsByDate=new Map();
  function serviceId(date){
    if(!idsByDate.has(date))idsByDate.set(date,recordId('service',job.session,job.jid,date));
    return idsByDate.get(date);
  }
  const rows=state.records.filter(r=>{
    if(r.section!=='services')return false;
    // One captured lead may belong to several channels. The service id includes its session.
    if(serviceId(r.date)===r.id)return true;
    const created=Date.parse(r.createdAt);
    return Number.isFinite(created)&&serviceId(serviceDay.format(created))===r.id;
  });
  rows.sort((a,b)=>(b.waTime||0)-(a.waTime||0));
  // A new day can move an open handoff into a newer service record.
  const row=rows.find(r=>r.date>=day)||rows[0];
  if(!row)throw Object.assign(fault(409,'Aguardando a sincronização do atendimento.'),{retryable:true});
  const key=job.id+(job.reminder?'-24h':'-new');
  if(row.status==='Concluído'||rows.some(r=>r.waNotice?.opened>job.opened||(!job.reminder&&r.waNotice?.key===job.id+'-24h')))return {};
  const prior=rows.find(r=>r.waNotice?.key===key);
  if(prior&&prior.waNotice.mail!=='pending')return {row:prior,fresh:false};
  if(row.status!=='Com equipe')throw Object.assign(fault(409,'Aguardando a atualização da fila.'),{retryable:true});
  if(prior)return {row:prior,fresh:false};
  row.waNotice={key,jid:job.jid,opened:job.opened,reminder:job.reminder};
  return {row,fresh:true};
}

export function recordNotice(state,job){
  const {row,fresh}=prepareNotice(state,job);
  return fresh?row:false;
}

export async function handoffEmail(job,{lookup=readWorkspace,update=updateServiceRecords,createTransport=nodemailer.createTransport,env=process.env}={}){
  if(!/^[a-f0-9]{64}$/.test(job.id) || !privateJid.test(job.jid) || !uuid.test(job.ownerId) ||
     typeof job.session!=='string' || !job.session || job.session.length>160 ||
     (env.WA_AKG_SESSION && job.session!==env.WA_AKG_SESSION) ||
     typeof job.reminder!=='boolean'||!Number.isSafeInteger(job.opened)) throw fault(400,'Encaminhamento inválido.');
  const account=await lookup('administracao/contas/'+job.ownerId+'.json');
  if(!account?.state?.email || account.state.email.toLowerCase()!==env.WA_OWNER_EMAIL?.toLowerCase())
    throw fault(403,'Conta sem acesso ao canal.');
  let summary='';
  const owner={id:job.ownerId,email:account.state.email};
  const key=job.id+(job.reminder?'-24h':'-new');
  const {enabled,configured:ready}=teamMailStatus(env);
  let delivery;
  await update(owner,state=>{
    delivery='done';
    const {fresh,row}=prepareNotice(state,job);
    if(!row)return false;
    const previous=row.waNotice.mail;
    if(!fresh&&previous==='sending')throw Object.assign(fault(409,'O envio anterior aguarda confirmação.'),{retryable:false});
    if(!fresh&&previous!=='pending')return false;
    delivery=enabled?(ready?'sending':'pending'):'panel';
    row.waNotice.mail=delivery;
    summary=row.waSummary||job.preview;
    return !!fresh||previous!==delivery;
  });
  if(delivery==='pending')throw Object.assign(fault(503,'Aviso registrado no painel. Configure o e-mail da equipe para concluir o envio.'),{retryable:true});
  if(delivery!=='sending')return {accepted:true};
  const recipient=env.ATENDA_TEAM_EMAIL||env.ATENDA_SMTP_USER;
  const contact=String(job.name||'Contato no WhatsApp').replace(/[\r\n]/g,' ').slice(0,100);
  const details=requestSummary(summary,contact).slice(0,900);
  const user=env.ATENDA_SMTP_USER;
  const smtp=createTransport(smtpOptions(env));
  try{
    await smtp.sendMail({from:{name:'Atenda',address:user},to:{address:recipient,name:''},
      messageId:'<handoff-'+job.id+'-'+(job.reminder?'24h':'new')+'@atendadot.com>',
      subject:job.reminder?'Lembrete de atendimento com a equipe':'Novo atendimento com a equipe',
      text:[job.reminder?contact+' continua com a equipe após 24 horas.':contact+' passou para a equipe.',details,
        'Abrir conversa: https://atendadot.com/portal#conversa='+encodeURIComponent(job.jid)].filter(Boolean).join('\n\n')});
  }catch(e){
    // Only retry failures known to precede the SMTP envelope. A generic socket timeout can follow acceptance.
    const setupTimeout=e.code==='ETIMEDOUT'&&['CONNECT_TIMEOUT','GREETING_TIMEOUT','UPGRADE_TIMEOUT'].includes(e.timeoutType);
    if(e.code==='EAUTH'||e.code==='EDNS'||e.originalCode==='ECONNREFUSED'||setupTimeout){
      await update(owner,state=>{
        const notice=state.records.find(row=>row.section==='services'&&row.waNotice?.key===key)?.waNotice;
        if(notice?.mail!=='sending')return false;
        notice.mail='pending';return true;
      });
      const message=e.code==='EAUTH'?'A autenticação do remetente foi recusada. Corrija a senha SMTP da caixa da Atenda.':'O serviço de e-mail está inacessível. O aviso permanece na fila.';
      throw Object.assign(fault(503,message),{retryable:true});
    }
    throw Object.assign(fault(502,'O servidor de e-mail não confirmou o envio.'),{retryable:false});
  }
  try{
    await update(owner,state=>{
      const notice=state.records.find(row=>row.section==='services'&&row.waNotice?.key===key)?.waNotice;
      if(notice?.mail!=='sending')return false;
      notice.mail='sent';return true;
    });
  }catch{
    // The SMTP relay already accepted it and the pre-send claim is durable. The queue
    // must record that acknowledgement even when the optional panel update is unavailable.
    console.error('Aviso aceito pelo servidor de e-mail. Confirmação no painel pendente.');
  }
  return {accepted:true};
}

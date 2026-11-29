import nodemailer from 'nodemailer';

const senderPattern=/^[a-z0-9._+-]+@atendadot\.com$/i;
const emailPattern=/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/;
export function mailConfigured(env=process.env){
  return senderPattern.test(env.ATENDA_SMTP_USER||'')&&!!env.ATENDA_SMTP_PASSWORD?.trim();
}

export function teamMailStatus(env=process.env){
  const missing=[];
  if(!senderPattern.test(env.ATENDA_SMTP_USER||''))missing.push('ATENDA_SMTP_USER');
  if(!env.ATENDA_SMTP_PASSWORD?.trim())missing.push('ATENDA_SMTP_PASSWORD');
  if(!emailPattern.test(env.WA_OWNER_EMAIL||''))missing.push('WA_OWNER_EMAIL');
  if(env.ATENDA_TEAM_EMAIL&&!emailPattern.test(env.ATENDA_TEAM_EMAIL))missing.push('ATENDA_TEAM_EMAIL');
  return {enabled:env.ATENDA_HANDOFF_EMAIL_ENABLED==='true',configured:missing.length===0,missing};
}

export function smtpOptions(env=process.env){
  return {host:'smtp.hostinger.com',port:465,secure:true,
    auth:{user:env.ATENDA_SMTP_USER,pass:env.ATENDA_SMTP_PASSWORD},connectionTimeout:8000,greetingTimeout:8000,socketTimeout:12000};
}

export async function verifyTeamMail(env=process.env,createTransport=nodemailer.createTransport){
  const status=teamMailStatus(env);
  if(!status.enabled||!status.configured)return {...status,authentication:'not-tested'};
  const smtp=createTransport(smtpOptions(env));
  try{
    await smtp.verify();
    return {...status,authentication:'verified'};
  }catch(error){
    return {...status,authentication:error.code==='EAUTH'?'rejected':'unavailable'};
  }finally{
    smtp.close();
  }
}

export async function invoiceEmail(email,status,eventId){
  const user=process.env.ATENDA_SMTP_USER;
  const smtp=nodemailer.createTransport(smtpOptions());
  const paid=['CAPTURED','CONCLUIDA'].includes(status);
  const subject=paid?'Pagamento da mensalidade confirmado':'Confira o pagamento da sua mensalidade';
  const message=paid?'O pagamento da mensalidade foi confirmado.':'O pagamento da mensalidade foi recusado.';
  return smtp.sendMail({from:{name:'Atenda',address:user},to:{address:email,name:''},subject,
    messageId:'<'+eventId+'@atendadot.com>',text:message+' Consulte o histórico em https://atendadot.com/portal#assinatura.'});
}

import {createHmac,timingSafeEqual} from 'node:crypto';
import {fault,uuid} from './wa-transport.mjs';
import {toneGuide,paceGuide,questions as lines} from '../dist/agent-rules.mjs';
import {captureMaximum,captureStyles,normalizePhone} from '../dist/capture-rules.mjs';

const dayMs=86400000;
// São Paulo está em UTC-3 o ano todo desde 2019.
const offset=3*3600000;
export function localTime(time){
  const at=new Date(time-offset);
  return {date:at.toISOString().slice(0,10),month:at.toISOString().slice(0,7),weekday:at.getUTCDay(),minutes:at.getUTCHours()*60+at.getUTCMinutes()};
}
export const startOfDay=date=>Date.parse(date+'T00:00:00Z')+offset;
const minutesOf=value=>Number(value.slice(0,2))*60+Number(value.slice(3));

function text(value,max,label,required=false){
  if(typeof value!=='string'||value.length>max||required&&!value.trim())throw fault(400,label);
  return value.trim();
}
function whole(value,min,max,label){
  if(!Number.isInteger(value)||value<min||value>max)throw fault(400,label);
  return value;
}
// A mesma validação roda no portal e no conector. A tela não é a fonte dos limites.
export function checkPlan(value){
  if(!value||typeof value!=='object'||JSON.stringify(value).length>16000)throw fault(400,'Configuração de captação inválida.');
  const a=value.approach||{},s=value.schedule||{},f=value.followups||{};
  if(!Object.hasOwn(toneGuide,a.tone)||!Object.hasOwn(paceGuide,a.pace)||!Object.hasOwn(captureStyles,a.style))throw fault(400,'Escolha o tom, o ritmo e o estilo da abordagem.');
  const approach={
    goal:text(a.goal,400,'Informe o objetivo da campanha em até 400 caracteres.',true),
    offer:text(a.offer,3000,'Descreva o produto ou a oferta em até 3.000 caracteres.',true),
    tone:a.tone,pace:a.pace,style:a.style,
    never:text(a.never??'',1500,'Confira o campo do que nunca dizer.')
  };
  const message=text(value.message,700,'Escreva a mensagem de reserva em até 700 caracteres.',true);
  const list=Array.isArray(value.questions)?value.questions:[];
  if(list.length>8||list.some(q=>typeof q!=='string'||q.length>200))throw fault(400,'Use até 8 perguntas de qualificação, com 200 caracteres cada.');
  const questions=lines(list.join('\n'));
  const validDate=typeof s.start==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s.start)&&Number.isFinite(Date.parse(s.start))&&new Date(s.start).toISOString().slice(0,10)===s.start;
  if(!validDate)throw fault(400,'Informe a data de início da campanha.');
  const days=[...new Set(Array.isArray(s.days)?s.days:[])].sort();
  if(!days.length||days.some(d=>!Number.isInteger(d)||d<0||d>6))throw fault(400,'Escolha pelo menos um dia da semana.');
  const clock=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if(!clock.test(s.from)||!clock.test(s.to)||minutesOf(s.from)<480||minutesOf(s.to)>1200||minutesOf(s.to)-minutesOf(s.from)<60)
    throw fault(400,'Use um horário entre 8h e 20h, com pelo menos uma hora de duração.');
  const schedule={start:s.start,days,from:s.from,to:s.to,
    perDay:whole(s.perDay,1,captureMaximum.perDay,'O limite por dia vai de 1 a '+captureMaximum.perDay+' mensagens.'),
    perMonth:whole(s.perMonth,1,captureMaximum.perMonth,'O limite por mês vai de 1 a '+captureMaximum.perMonth+' contatos, a franquia da Captação Ativa.'),
    interval:whole(s.interval,3,240,'O intervalo entre envios vai de 3 a 240 minutos.'),
    gradual:s.gradual!==false};
  const followups={max:whole(f.max,0,captureMaximum.followups,'Use no máximo 2 retomadas.'),days:whole(f.days,1,30,'O intervalo das retomadas vai de 1 a 30 dias.')};
  const notify=value.notify?normalizePhone(value.notify):'';
  if(value.notify&&!notify)throw fault(400,'Confira o WhatsApp de quem recebe o aviso de lead quente.');
  let presentation=null;
  if(value.presentation){
    if(!uuid.test(value.presentation.id))throw fault(400,'Envie a apresentação novamente.');
    presentation={id:value.presentation.id,name:text(value.presentation.name,120,'Nome da apresentação inválido.',true)};
  }
  return {approach,message,questions,presentation,followups,notify,schedule,approval:typeof value.approval==='string'?value.approval.slice(0,64):''};
}
// O portal só assina depois de gerar os exemplos. Mudou a abordagem, precisa aprovar de novo.
export function approvalFor(owner,agent,plan,secret=process.env.WA_BRIDGE_SECRET){
  if(!/^[a-f0-9]{64}$/i.test(secret||''))throw fault(503,'A conexão com o WhatsApp precisa ser configurada.');
  const a=plan.approach;
  return createHmac('sha256',Buffer.from(secret,'hex')).update(JSON.stringify(['capture-approval-v1',owner,agent,a.goal,a.offer,a.tone,a.pace,a.style,a.never,plan.message])).digest('hex');
}
export function requireApproval(owner,agent,plan,secret){
  const want=Buffer.from(approvalFor(owner,agent,plan,secret)),got=Buffer.from(plan.approval||'');
  if(want.length!==got.length||!timingSafeEqual(want,got))throw fault(409,'Gere os exemplos da primeira mensagem e aprove antes de iniciar.');
}
export function insideWindow(plan,time){
  const s=plan.schedule,now=localTime(time);
  return now.date>=s.start&&s.days.includes(now.weekday)&&now.minutes>=minutesOf(s.from)&&now.minutes<minutesOf(s.to);
}
export function nextOpening(plan,time){
  if(insideWindow(plan,time))return time;
  const s=plan.schedule;
  let day=Math.max(startOfDay(localTime(time).date),startOfDay(s.start));
  for(let i=0;i<9;i++,day+=dayMs){
    const opening=day+minutesOf(s.from)*60000;
    if(opening>=time&&s.days.includes(localTime(opening).weekday))return opening;
  }
  return null;
}
// Número novo começa com 5 mensagens por dia e ganha mais 5 a cada dia com envio, até o limite escolhido.
export const dailyLimit=(plan,activeDays)=>plan.schedule.gradual?Math.min(plan.schedule.perDay,5*(activeDays+1)):plan.schedule.perDay;
export function nextSend(plan,{now,nextAt=0,today=0,activeDays=0,month=0,monthLimit=captureMaximum.perMonth,onlyFollowups=false}){
  let time=Math.max(now,nextAt);
  if(today>=dailyLimit(plan,activeDays))time=Math.max(time,startOfDay(localTime(now).date)+dayMs);
  if(!onlyFollowups&&month>=Math.min(plan.schedule.perMonth,monthLimit)){
    const [y,m]=localTime(now).month.split('-').map(Number);
    time=Math.max(time,Date.UTC(y,m,1)+offset);
  }
  return nextOpening(plan,time);
}
// Variação de até 50% para as mensagens não saírem em bloco.
export const nextGap=(plan,random=Math.random)=>Math.round(plan.schedule.interval*60000*(1+random()*0.5));

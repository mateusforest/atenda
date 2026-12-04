import {portalAction} from './worker-portal.mjs';
import {randomBytes} from 'node:crypto';
import {fault,privateJid,uuid} from '../lib/wa-transport.mjs';
import {workerToken} from '../lib/official-channel.mjs';

const day=86400000;
const codePattern='[A-F0-9]{8}';
const one=new RegExp('^(agendar|reservar|cancelar) ('+codePattern+')$','i');
const move=new RegExp('^remarcar ('+codePattern+') (?:para )?('+codePattern+')$','i');
const formatter=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});
export const displayTime=ms=>formatter.format(ms)+' (Brasília)';
async function checkSender(owner,channel){
  const r=await fetch(portalAction('agenda-check'),{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+workerToken('atenda-agenda-v1')},body:JSON.stringify({owner,channel})});
  if(!r.ok)throw Error('Agenda indisponível.');
  return (await r.json()).allowed===true;
}
export function appointments({db,resolve,gateway,allowed=checkSender,now=Date.now}){
  db.exec(`CREATE TABLE IF NOT EXISTS agenda_config(owner TEXT PRIMARY KEY,email TEXT NOT NULL,channel TEXT NOT NULL,enabled INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS agenda_slots(owner TEXT,code TEXT,title TEXT,start INTEGER,jid TEXT DEFAULT '',origin TEXT DEFAULT '',rev INTEGER DEFAULT 1,withdrawn INTEGER DEFAULT 0,PRIMARY KEY(owner,code));
    CREATE UNIQUE INDEX IF NOT EXISTS agenda_one_slot ON agenda_slots(owner,title,start) WHERE withdrawn=0;
    CREATE TABLE IF NOT EXISTS agenda_jobs(owner TEXT,code TEXT,rev INTEGER,kind TEXT,jid TEXT,origin TEXT,attempt INTEGER,state TEXT,PRIMARY KEY(owner,code,rev,kind));
    CREATE INDEX IF NOT EXISTS agenda_ready ON agenda_jobs(state,attempt);
    CREATE TABLE IF NOT EXISTS agenda_commands(owner TEXT,request TEXT,result TEXT,PRIMARY KEY(owner,request));`);
  const config=id=>db.prepare('SELECT * FROM agenda_config WHERE owner=?').get(id);
  const slot=(id,code)=>db.prepare('SELECT * FROM agenda_slots WHERE owner=? AND code=? AND withdrawn=0').get(id,code);
  function atomic(fn){db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}}
  function list(owner){
    const c=config(owner.id);
    const slots=db.prepare('SELECT code,title,start,jid,rev FROM agenda_slots WHERE owner=? AND withdrawn=0 AND start>? ORDER BY start,title').all(owner.id,now());
    return {enabled:!!c?.enabled,channel:c?.channel||'',slots:slots.map(({jid,...s})=>({...s,booked:!!jid,contact:jid.endsWith('@s.whatsapp.net')?'+'+jid.split('@')[0]:'',when:displayTime(s.start)}))};
  }
  function configure(owner,{enabled,channel}){
    if(typeof enabled!=='boolean'||typeof channel!=='string'||channel&&!uuid.test(channel))throw fault(400,'Escolha o número da agenda.');
    return atomic(()=>{
      db.prepare('INSERT OR REPLACE INTO agenda_config VALUES(?,?,?,?)').run(owner.id,owner.email,channel,+enabled);
      if(!enabled)db.prepare("UPDATE agenda_jobs SET state='cancelled' WHERE owner=? AND state='pending'").run(owner.id);
      return {saved:true};
    });
  }
  function apply(owner,input,jid,origin){
    const {op,code,target,rev}=input;
    if(op==='offer'){
      const {title,start}=input;
      if(typeof title!=='string'||!title.trim()||title.trim().length>80||/[\r\n]/.test(title)||!Number.isSafeInteger(start)||start<=now()||start>now()+730*day)throw fault(400,'Informe serviço e horário futuro nos próximos dois anos.');
      if(list(owner).slots.length>=100)throw fault(409,'A agenda comporta até 100 horários futuros por empresa.');
      if(db.prepare('SELECT 1 FROM agenda_slots WHERE owner=? AND title=? AND start=? AND withdrawn=0').get(owner.id,title.trim(),start))throw fault(409,'Este horário já está na agenda.');
      const id=randomBytes(4).toString('hex').toUpperCase();
      db.prepare('INSERT INTO agenda_slots(owner,code,title,start) VALUES(?,?,?,?)').run(owner.id,id,title.trim(),start);
      return {code:id};
    }
    const row=slot(owner.id,code);
    if(!row||row.start<=now())throw fault(409,'Este horário já passou ou está indisponível.');
    if(rev!=null&&row.rev!==rev)throw fault(409,'O horário mudou. Reabra a agenda.');
    function change(s,who,src){
      db.prepare("UPDATE agenda_jobs SET state='cancelled' WHERE owner=? AND code=? AND state='pending' AND kind!='cancelado'").run(owner.id,s.code);
      db.prepare('UPDATE agenda_slots SET jid=?,origin=?,rev=rev+1 WHERE owner=? AND code=?').run(who,src,owner.id,s.code);
    }
    function notice(s,kind,to,src,at){
      if(config(owner.id)?.enabled)db.prepare("INSERT INTO agenda_jobs VALUES(?,?,?,?,?,?,?,'pending')").run(owner.id,s.code,s.rev+1,kind,to,src,at);
    }
    if(op==='retire'){
      if(row.jid)throw fault(409,'Cancele a reserva antes de retirar o horário.');
      db.prepare('UPDATE agenda_slots SET withdrawn=1 WHERE owner=? AND code=?').run(owner.id,code);
      return {saved:true};
    }
    let dest=row,who=jid,src=origin;
    if(op==='move'||op==='cancel'){
      if(!row.jid||jid&&row.jid!==jid)throw fault(409,'Nenhuma reserva sua corresponde a esse código.');
      who=row.jid;src=row.origin;
      if(op==='move'){
        dest=slot(owner.id,target);
        if(!dest||dest.jid||dest.start<=now())throw fault(409,'Escolha um novo horário disponível.');
      }
      change(row,'','');
      if(op==='cancel'){notice(row,'cancelado',who,src,now());return {saved:true}}
    }else if(op!=='book')throw fault(400,'Operação de agenda inválida.');
    if(!privateJid.test(who)||dest.jid)throw fault(409,'Contato inválido ou horário ocupado.');
    change(dest,who,src);
    notice(dest,op==='move'?'remarcado':'confirmado',who,src,now());
    if(dest.start-day>=now())notice(dest,'lembrete',who,src,dest.start-day);
    return {saved:true};
  }
  function mutate(owner,input,jid='',origin=''){
    if(!uuid.test(input?.request))throw fault(400,'Operação sem identificador.');
    return atomic(()=>{
      const prior=db.prepare('SELECT result FROM agenda_commands WHERE owner=? AND request=?').get(owner.id,input.request);
      if(prior)return JSON.parse(prior.result);
      const result=apply(owner,input,jid,origin);
      db.prepare('INSERT INTO agenda_commands VALUES(?,?,?)').run(owner.id,input.request,JSON.stringify(result));
      return result;
    });
  }
  async function phoneFor(session,jid){
    const contacts=await gateway('contacts/'+encodeURIComponent(session)+'?limit=10&search='+encodeURIComponent(jid));
    const match=contacts.find(r=>[r.jid,r.lid,r.remoteJidAlt].includes(jid));
    return [match?.jid,match?.remoteJidAlt].find(id=>/^[1-9]\d{7,14}@s\.whatsapp\.net$/.test(id))||jid;
  }
  async function reception({owner,channel,jid,phoneJid,session,request,text,isCurrent}){
    const c=config(owner.id);
    if(!c?.enabled||channel&&channel!==c.channel||!privateJid.test(jid))return null;
    const msg=String(text||'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[.!?]+$/,'').replace(/\s+/g,' ');
    const matched=one.exec(msg),remarcar=move.exec(msg);
    if(!matched&&!remarcar){
      if(!/\b(agendar|marcar horario|reservar|remarcar|cancelar (?:minha |meu |a |o )?(?:reserva|agendamento)|agendamentos?|reservas?|horarios)\b/i.test(msg))return null;
      if(/horarios? (?:de |do )?(?:funcionamento|expediente|atendimento)/i.test(msg)&&!/(agendar|reservar|remarcar)/i.test(msg))return null;
      const date=msg.match(/\b\d{2}\/\d{2}\/\d{4}\b/)?.[0];
      const available=list(owner).slots.filter(s=>!s.booked&&(!date||s.when.startsWith(date)));
      const slots=available.slice(0,8);
      return {text:(slots.length?'Horários disponíveis:\n'+slots.map(s=>s.code+' · '+s.title+' · '+s.when).join('\n')+'\nPara reservar, envie AGENDAR seguido do código.':'Não encontrei horários disponíveis para essa consulta.')+(available.length>slots.length?' Para buscar por data, envie HORÁRIOS DD/MM/AAAA.':'')+
        '\nPara remarcar, envie REMARCAR seguido do código atual e do novo. Para cancelar, envie CANCELAR seguido do código da reserva.'};
    }
    let who=/^[1-9]\d{7,14}@s\.whatsapp\.net$/.test(phoneJid)?phoneJid:jid;
    if(who.endsWith('@lid')){
      who=await phoneFor(session,jid);
      if(who.endsWith('@lid')&&(channel||'')!==c.channel)return {text:'Para confirmar por outro número, a equipe precisa verificar seu telefone. Peça atendimento da equipe.'};
    }
    if(isCurrent&&!await isCurrent())return {handled:true};
    const latest=config(owner.id);
    if(!latest?.enabled||latest.channel!==c.channel)return {handled:true};
    const op=remarcar?'move':matched[1].toLowerCase()==='cancelar'?'cancel':'book';
    try{
      mutate(owner,{op,code:(remarcar||matched)[remarcar?1:2].toUpperCase(),target:remarcar?.[2].toUpperCase(),request},who,session);
      return {handled:true};
    }catch(e){if(e.status===409)return {text:e.message};throw e}
  }
  let busy=false;
  async function tick(){
    if(busy)return;busy=true;
    try{
      const jobs=db.prepare(`SELECT j.rowid AS id,j.*,s.start,s.title,c.channel,c.email FROM agenda_jobs j JOIN agenda_slots s ON s.owner=j.owner AND s.code=j.code
        JOIN agenda_config c ON c.owner=j.owner WHERE c.enabled=1 AND j.state='pending' AND j.attempt<=? ORDER BY j.attempt,j.rowid LIMIT 16`).all(now());
      for(const j of jobs){
        if(j.start<=now()){db.prepare("UPDATE agenda_jobs SET state='expired' WHERE rowid=? AND state='pending'").run(j.id);continue}
        let session,recipient=j.jid;
        try{
          session=await resolve({id:j.owner,email:j.email},j.channel);
          if(!session||!await allowed(j.owner,j.channel))throw Error('Canal indisponível.');
          if(recipient.endsWith('@lid')&&session!==j.origin){
            recipient=await phoneFor(j.origin,recipient);
            if(recipient.endsWith('@lid'))throw Error('Contato ainda sem telefone verificado.');
          }
        }catch{db.prepare("UPDATE agenda_jobs SET attempt=? WHERE rowid=? AND state='pending'").run(now()+60000,j.id);continue}
        if(j.start<=now()){db.prepare("UPDATE agenda_jobs SET state='expired' WHERE rowid=? AND state='pending'").run(j.id);continue}
        const claimed=db.prepare(`UPDATE agenda_jobs SET state='unconfirmed' WHERE rowid=? AND state='pending'
          AND EXISTS(SELECT 1 FROM agenda_config WHERE owner=? AND channel=? AND enabled=1)`).run(j.id,j.owner,j.channel);
        if(!claimed.changes)continue;
        const intro={confirmado:'Reserva confirmada',remarcado:'Reserva remarcada',cancelado:'Reserva cancelada',lembrete:'Lembrete da sua reserva'}[j.kind];
        const text=intro+' · '+j.title+' · '+displayTime(j.start)+'. Código '+j.code+'.';
        try{
          const receipt=await gateway('messages/'+encodeURIComponent(session)+'/'+encodeURIComponent(recipient)+'/send',{message:{text}});
          if(receipt?.key?.id)db.prepare("UPDATE agenda_jobs SET state='sent' WHERE rowid=?").run(j.id);
        }catch{/* O pedido pode ter sido aceito pelo WhatsApp. */}
      }
    }finally{busy=false}
  }
  function processed(owner,request){
    return !!db.prepare('SELECT 1 FROM agenda_commands WHERE owner=? AND request=?').get(owner,request);
  }
  return {list,configure,mutate,reception,tick,processed};
}

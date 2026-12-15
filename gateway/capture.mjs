import {portalAction} from './worker-portal.mjs';
import {fault,privateJid,uuid} from '../lib/wa-transport.mjs';
import {workerToken} from '../lib/official-channel.mjs';
import {checkPlan,dailyLimit,localTime,nextGap,nextSend,requireApproval} from '../lib/capture-plan.mjs';
import {asksToStop,phoneKey,phoneVariants,samePhone,stopNotice} from '../dist/capture-rules.mjs';

const monthlyLimit=300;
const day=86400000;
const offlineLimit=5*60000;
const fileDeadline=30*60000;
const period=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'});
const timeOf=value=>{const n=Number(value);return value!=null&&Number.isFinite(n)?(n<1e11?n*1000:n):Date.parse(value)};

async function post(action,body,timeout=15000){
  const response=await fetch(portalAction(action),{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout),
    headers:{Authorization:'Bearer '+workerToken('atenda-capture-v1'),'Content-Type':'application/json'},
    body:JSON.stringify(body)
  });
  if(response.ok)return response;
  const data=await response.json().catch(()=>({}));
  throw fault(response.status,data.error||'O portal não concluiu a captação.');
}
const portal={
  leads:async(owner,agent)=>(await (await post('capture-leads',{owner,agent})).json()).leads,
  compose:async body=>(await post('capture-message',body,55000)).json(),
  publish:async body=>{await post('capture-events',body,18000)},
  file:async body=>Buffer.from(await (await post('capture-file',body,30000)).arrayBuffer())
};

export function captureAgent({db,sessionId,gateway,automatic,leads=portal.leads,compose=portal.compose,publish=portal.publish,file=portal.file,now=Date.now,random=Math.random}){
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS capture_settings(session TEXT PRIMARY KEY,owner TEXT,agent TEXT,message TEXT,enabled INTEGER);
    CREATE TABLE IF NOT EXISTS capture_delivery(owner TEXT,phone TEXT,session TEXT,agent TEXT,state TEXT,created INTEGER,PRIMARY KEY(owner,phone));
    CREATE INDEX IF NOT EXISTS capture_usage ON capture_delivery(owner,agent,created) WHERE state IN ('sent','unconfirmed');
    CREATE TABLE IF NOT EXISTS capture_message(owner TEXT,phone TEXT,step TEXT,session TEXT,agent TEXT,text TEXT,key_id TEXT,state TEXT,created INTEGER,PRIMARY KEY(owner,phone,step));
    CREATE INDEX IF NOT EXISTS capture_message_day ON capture_message(session,created);
    CREATE TABLE IF NOT EXISTS capture_stop(owner TEXT,phone TEXT,at INTEGER,PRIMARY KEY(owner,phone));
    CREATE TABLE IF NOT EXISTS capture_outbox(id INTEGER PRIMARY KEY AUTOINCREMENT,session TEXT,owner TEXT,event TEXT);
    CREATE TABLE IF NOT EXISTS team_handoffs(session TEXT,jid TEXT,message TEXT,active INTEGER,PRIMARY KEY(session,jid));
    CREATE TABLE IF NOT EXISTS system_messages(key_id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS sends(id TEXT PRIMARY KEY,digest TEXT NOT NULL,key_id TEXT);`);
  const columns=(table,names)=>{
    const present=new Set(db.prepare('PRAGMA table_info('+table+')').all().map(c=>c.name));
    for(const [name,type] of names)if(!present.has(name))db.exec('ALTER TABLE '+table+' ADD COLUMN '+name+' '+type);
  };
  columns('capture_settings',[['plan','TEXT'],['next_at','INTEGER'],['resumed','INTEGER'],['reason','TEXT'],['offline','INTEGER']]);
  columns('capture_delivery',[['name','TEXT'],['jid','TEXT'],['replied','INTEGER'],['stopped','INTEGER'],['closed','INTEGER'],
    ['temperature','TEXT'],['reason','TEXT'],['summary','TEXT'],['answers','TEXT'],['result_at','INTEGER']]);
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='capture_active_dot'").get()){
    db.exec('BEGIN IMMEDIATE');
    try{
      // Earlier versions replaced the whole settings row on save. Its rowid gives the latest configured channel.
      db.exec(`UPDATE capture_settings SET enabled=0 WHERE enabled=1 AND rowid NOT IN
        (SELECT MAX(rowid) FROM capture_settings WHERE enabled=1 GROUP BY owner,agent);
        CREATE UNIQUE INDEX IF NOT EXISTS capture_active_dot ON capture_settings(owner,agent) WHERE enabled=1;
        COMMIT`);
    }catch(error){db.exec('ROLLBACK');throw error}
  }
  db.function('capture_period',{deterministic:true},time=>period.format(time));
  db.function('capture_day',{deterministic:true},time=>localTime(Number(time)).date);
  const channel=encodeURIComponent(sessionId);
  const config=()=>db.prepare('SELECT * FROM capture_settings WHERE session=?').get(sessionId);
  const planOf=cfg=>cfg?.plan?JSON.parse(cfg.plan):null;
  const transaction=work=>{
    db.exec('BEGIN IMMEDIATE');
    try{const result=work();db.exec('COMMIT');return result}catch(error){db.exec('ROLLBACK');throw error}
  };
  const usage=db.prepare(`SELECT COUNT(*) AS used FROM capture_delivery WHERE owner=? AND agent=?
    AND state IN ('sent','unconfirmed') AND created BETWEEN ? AND ? AND capture_period(created)=?`);
  function allowance(owner,agent,time){
    const month=period.format(time),utc=Date.parse(month+'-01T00:00:00Z');
    // Narrow the index scan first, then apply the exact São Paulo month to legacy and new records.
    return {month,limit:monthlyLimit,used:usage.get(owner,agent,utc-day,utc+32*day,month).used};
  }
  // O limite do dia vale para o Dot e para o número. Trocar um dos dois não libera mais envios.
  function usedToday(owner,agent,time){
    const date=localTime(time).date,campaign="state IN ('sent','unconfirmed') AND created>? AND capture_day(created)=?";
    const count=(table,where,...args)=>db.prepare('SELECT COUNT(*) AS n FROM '+table+' WHERE '+where+' AND '+campaign+(table==='capture_message'?" AND step IN ('first','follow-1','follow-2')":'')).get(...args,time-2*day,date).n;
    return Math.max(...['capture_message','capture_delivery'].flatMap(table=>[count(table,'owner=? AND agent=?',owner,agent),count(table,'session=?',sessionId)]));
  }
  const activeDays=time=>db.prepare("SELECT COUNT(DISTINCT capture_day(created)) AS n FROM capture_delivery WHERE session=? AND state IN ('sent','unconfirmed') AND capture_day(created)<>?").get(sessionId,localTime(time).date).n;
  // Um único instante por decisão: duas leituras do relógio poderiam discordar sobre o mesmo envio.
  const timing=(cfg,plan,onlyFollowups=false,time=now())=>nextSend(plan,{now:time,nextAt:cfg.next_at||0,today:usedToday(cfg.owner,cfg.agent,time),
    activeDays:activeDays(time),month:allowance(cfg.owner,cfg.agent,time).used,monthLimit:monthlyLimit,onlyFollowups});
  const isStopped=(owner,phone)=>!!db.prepare('SELECT 1 FROM capture_stop WHERE owner=? AND phone=?').get(owner,phoneKey(phone));
  const delivered=(owner,phone)=>phoneVariants(phone).some(p=>db.prepare('SELECT 1 FROM capture_delivery WHERE owner=? AND phone=?').get(owner,p));
  const pending=(owner,phone)=>!isStopped(owner,phone)&&!delivered(owner,phone);

  let busy=false,poll=0,holdUntil=0,flushAt=0,issue='';
  function status(owner,agent,phones){
    const cfg=config();
    const account=owner||cfg?.owner,dot=agent||cfg?.agent,time=now();
    const mine=!!cfg&&cfg.owner===account&&cfg.agent===dot,plan=mine?planOf(cfg):null;
    const monthly=account&&dot?allowance(account,dot,time):null;
    const counts=account&&dot?db.prepare('SELECT state,count(*) AS total FROM capture_delivery WHERE session=? AND owner=? AND agent=? GROUP BY state').all(sessionId,account,dot):[];
    const total=where=>account&&dot?db.prepare("SELECT COUNT(*) AS n FROM capture_delivery WHERE session=? AND owner=? AND agent=? AND state IN ('sent','unconfirmed') AND "+where).get(sessionId,account,dot).n:0;
    const queue=Array.isArray(phones)&&account?phones.filter(phone=>pending(account,phone)).length:null;
    const enabled=!!cfg?.enabled;
    const results=account&&dot?db.prepare(`SELECT name,phone,jid,temperature,reason,summary,answers,result_at FROM capture_delivery WHERE session=? AND owner=? AND agent=?
      AND temperature IN ('quente','morno') AND stopped IS NULL ORDER BY temperature='quente' DESC,result_at DESC LIMIT 30`).all(sessionId,account,dot):[];
    return {enabled,agent:cfg?.agent||null,message:plan?.message||cfg?.message||'',issue,reason:cfg?.reason||'',monthly,
      counts:Object.fromEntries(counts.map(row=>[row.state,row.total])),
      ...(plan?{plan}:{}),
      progress:{queue,sent:total('1'),replied:total('replied IS NOT NULL'),hot:total("temperature='quente'"),stopped:total('stopped IS NOT NULL'),
        followups:account&&dot?db.prepare("SELECT COUNT(*) AS n FROM capture_message WHERE session=? AND owner=? AND agent=? AND step LIKE 'follow-%'").get(sessionId,account,dot).n:0,
        today:account&&dot?usedToday(account,dot,time):0,todayLimit:plan?dailyLimit(plan,activeDays(time)):null,
        next:enabled&&mine&&plan&&(queue!==0||followup(cfg,plan,Infinity))?timing(cfg,plan,queue===0):null},
      results:results.map(row=>({...row,answers:JSON.parse(row.answers||'[]'),jid:row.jid||row.phone+'@s.whatsapp.net'}))};
  }
  function configure(cmd){
    if(!uuid.test(cmd.agent)||!uuid.test(cmd.owner?.id))throw fault(400,'Empresa ou Dot inválido.');
    const sent=cmd.plan?checkPlan(cmd.plan):null;
    transaction(()=>{
      const previous=config();
      if(previous?.enabled&&previous.agent!==cmd.agent)throw fault(409,'Este número já está em captação com outro Dot.');
      const same=previous?.agent===cmd.agent&&previous?.owner===cmd.owner.id;
      const plan=sent||(same?planOf(previous):null);
      if(cmd.enabled){
        if(!plan)throw fault(409,'Revise a abordagem e a programação antes de iniciar a captação.');
        requireApproval(cmd.owner.id,cmd.agent,plan);
        if(automatic.status().agent!==cmd.agent)throw fault(409,'Publique este Dot no número antes de iniciar a captação.');
        if(db.prepare('SELECT 1 FROM capture_settings WHERE enabled=1 AND owner=? AND agent=? AND session<>?').get(cmd.owner.id,cmd.agent,sessionId))
          throw fault(409,'Este Dot já tem uma campanha ativa em outro número. Pause a campanha antes de mudar de número.');
      }
      // next_at fica como está: pausar e retomar não encurta o intervalo.
      db.prepare(`INSERT INTO capture_settings(session,owner,agent,message,enabled,plan,resumed) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(session) DO UPDATE SET owner=excluded.owner,agent=excluded.agent,message=excluded.message,plan=excluded.plan,
        resumed=CASE WHEN excluded.enabled=1 AND capture_settings.enabled=0 THEN excluded.resumed ELSE capture_settings.resumed END,
        enabled=excluded.enabled,reason=NULL,offline=NULL`)
        .run(sessionId,cmd.owner.id,cmd.agent,plan?.message||(same?previous.message:'')||'',Number(cmd.enabled),plan?JSON.stringify(plan):null,now());
    });
    issue='';poll=0;holdUntil=0;return status();
  }
  function pause(cfg,reason){
    db.prepare('UPDATE capture_settings SET enabled=0,reason=? WHERE session=? AND owner=? AND agent=? AND enabled=1').run(reason,sessionId,cfg.owner,cfg.agent);
  }
  const emit=(owner,event)=>db.prepare('INSERT INTO capture_outbox(session,owner,event) VALUES(?,?,?)').run(sessionId,owner,JSON.stringify(event));

  // --- Respostas dos contatos da campanha ---
  function find(jids){
    const list=[...new Set(jids.filter(Boolean))];
    const phones=list.map(jid=>/^(\d{8,15})@s\.whatsapp\.net$/.exec(jid)?.[1]).filter(Boolean).flatMap(phoneVariants);
    const marks=values=>values.map(()=>'?').join(',')||'NULL';
    return db.prepare("SELECT * FROM capture_delivery WHERE session=? AND state IN ('sent','unconfirmed') AND (jid IN ("+marks(list)+') OR phone IN ('+marks(phones)+')) ORDER BY created DESC LIMIT 1').get(sessionId,...list,...phones);
  }
  const fresh=lead=>db.prepare('SELECT * FROM capture_delivery WHERE owner=? AND phone=?').get(lead.owner,lead.phone);
  const messagesOf=lead=>db.prepare('SELECT * FROM capture_message WHERE owner=? AND phone=?').all(lead.owner,lead.phone);
  function stop(lead){
    const time=now();
    transaction(()=>{
      if(!db.prepare('INSERT OR IGNORE INTO capture_stop(owner,phone,at) VALUES(?,?,?)').run(lead.owner,phoneKey(lead.phone),time).changes)return;
      db.prepare('UPDATE capture_delivery SET stopped=?,replied=COALESCE(replied,?) WHERE owner=? AND phone=?').run(time,time,lead.owner,lead.phone);
      db.prepare("UPDATE capture_message SET state='canceled' WHERE owner=? AND phone=? AND state='pending'").run(lead.owner,lead.phone);
      emit(lead.owner,{type:'stop',phone:lead.phone,at:time});
      const cfg=config();
      if(!cfg?.enabled||cfg.owner!==lead.owner)return;
      const since=cfg.resumed||0;
      const outs=db.prepare('SELECT COUNT(*) AS n FROM capture_delivery WHERE session=? AND stopped>=?').get(sessionId,since).n;
      const base=db.prepare("SELECT COUNT(*) AS n FROM capture_delivery WHERE session=? AND state IN ('sent','unconfirmed') AND (created>=? OR stopped>=?)").get(sessionId,since,since).n;
      if(outs>=3&&outs/base>=.1)pause(cfg,outs+' de '+base+' contatos pediram para sair. Revise a lista e a abordagem antes de retomar.');
    });
  }
  function toTeam(lead,jid,message){
    db.prepare('INSERT OR REPLACE INTO team_handoffs VALUES(?,?,?,1)').run(sessionId,jid,message);
    db.prepare('UPDATE capture_delivery SET closed=COALESCE(closed,?) WHERE owner=? AND phone=?').run(now(),lead.owner,lead.phone);
    db.prepare("UPDATE capture_message SET state='canceled' WHERE owner=? AND phone=? AND step='file' AND state='pending'").run(lead.owner,lead.phone);
  }
  // Lê o histórico: confirma envios, registra a resposta, o pedido de saída e quando uma pessoa da empresa assume.
  function observe(jid,rows,{settled=false}={}){
    const last=rows.at(-1),ids=[jid,last?.remoteJid,last?.senderJid];
    const notify=planOf(config())?.notify;
    if(notify&&ids.some(id=>samePhone(/^(\d+)@s\.whatsapp\.net$/.exec(id||'')?.[1],notify)))return {silent:true};
    const lead=find(ids);
    if(!lead)return null;
    const sent=messagesOf(lead);
    for(const m of sent.filter(m=>m.state==='unconfirmed'&&m.step!=='notice')){
      const row=rows.find(r=>r.fromMe&&r.keyId&&timeOf(r.timestamp)>=m.created-60000&&(m.step==='file'?r.type==='DOCUMENT':r.content===m.text));
      if(!row)continue;
      db.prepare("UPDATE capture_message SET state='sent',key_id=? WHERE owner=? AND phone=? AND step=?").run(row.keyId,m.owner,m.phone,m.step);
      if(m.step==='first'){
        db.prepare("UPDATE capture_delivery SET state='sent' WHERE owner=? AND phone=?").run(m.owner,m.phone);
        emit(m.owner,{type:'sent',phone:m.phone,at:now()});
      }
      m.key_id=row.keyId;
    }
    const after=rows.filter(r=>timeOf(r.timestamp)>=lead.created-60000),inbound=after.filter(r=>!r.fromMe);
    if(lead.stopped){
      // Voltou a escrever depois de sair: uma pessoa da empresa decide. O Dot não responde.
      if(inbound.some(r=>timeOf(r.timestamp)>lead.stopped)&&!last.fromMe&&!db.prepare('SELECT 1 FROM team_handoffs WHERE session=? AND jid=? AND (active=1 OR message=?)').get(sessionId,jid,last.keyId))
        db.prepare('INSERT OR REPLACE INTO team_handoffs VALUES(?,?,?,1)').run(sessionId,jid,last.keyId);
      return {...lead,silent:true};
    }
    if(inbound.length&&!lead.replied){
      db.prepare('UPDATE capture_delivery SET replied=? WHERE owner=? AND phone=?').run(now(),lead.owner,lead.phone);
      emit(lead.owner,{type:'reply',phone:lead.phone,at:now()});
    }
    if(inbound.some(r=>asksToStop(r.content))){stop(lead);return {...fresh(lead),silent:true}}
    const mark=db.prepare('SELECT active,message FROM team_handoffs WHERE session=? AND jid=?').get(sessionId,jid);
    if(!mark?.active){
      const known=new Set(sent.map(m=>m.key_id).filter(Boolean));
      const human=rows.slice(mark?rows.findIndex(r=>r.keyId===mark.message)+1:0).find(r=>r.fromMe&&r.keyId&&!known.has(r.keyId)
        &&timeOf(r.timestamp)>=lead.created-60000&&(settled||now()-timeOf(r.timestamp)>60000)
        &&!db.prepare('SELECT 1 FROM sends WHERE key_id=? UNION ALL SELECT 1 FROM system_messages WHERE key_id=?').get(r.keyId,r.keyId));
      if(human){toTeam(lead,jid,last.keyId);return {...fresh(lead),silent:true}}
    }
    return fresh(lead);
  }
  // Áudio transcrito chega pelo contexto, depois da leitura do histórico.
  function heard(lead,context){
    const answers=[];
    for(let i=(context?.length||0)-1;i>=0&&!context[i].fromMe;i--)answers.push(context[i].text);
    if(!answers.some(asksToStop))return false;
    stop(lead);return true;
  }
  function takeover(jid,message,rows=[]){
    const lead=find([jid,rows.at(-1)?.remoteJid,rows.at(-1)?.senderJid]);
    if(lead)toTeam(lead,jid,message);
  }
  function conversation(lead){
    const cfg=config(),plan=planOf(cfg);
    if(!plan||cfg.owner!==lead.owner||cfg.agent!==lead.agent)return null;
    return {approach:plan.approach,message:plan.message,questions:plan.questions,answers:JSON.parse(lead.answers||'[]'),name:lead.name||'',
      presentation:!!plan.presentation&&!messagesOf(lead).some(m=>m.step==='file')};
  }
  const queueMessage=(lead,step,text)=>db.prepare("INSERT OR IGNORE INTO capture_message(owner,phone,step,session,agent,text,state,created) VALUES(?,?,?,?,?,?,'pending',?)")
    .run(lead.owner,lead.phone,step,sessionId,lead.agent,text,now());
  function result(lead,value){
    const time=now(),hot=value.temperature==='quente';
    transaction(()=>{
      const current=fresh(lead),answers=new Map([...JSON.parse(current.answers||'[]'),...value.answers].map(a=>[a.question,a.answer]));
      const merged=Array.from(answers,([question,answer])=>({question,answer})).slice(0,8);
      db.prepare('UPDATE capture_delivery SET temperature=?,reason=?,summary=?,answers=?,result_at=?,replied=COALESCE(replied,?),closed=CASE WHEN ? THEN COALESCE(closed,?) ELSE closed END WHERE owner=? AND phone=?')
        .run(value.temperature,value.reason,value.summary,JSON.stringify(merged),time,time,Number(hot),time,lead.owner,lead.phone);
      emit(lead.owner,{type:'reply',phone:lead.phone,at:time,temperature:value.temperature,reason:value.reason,summary:value.summary,answers:merged});
      const cfg=config(),plan=planOf(cfg);
      if(hot&&plan?.notify&&cfg.owner===lead.owner)queueMessage(lead,'notice',['Lead quente na captação: '+(lead.name||'contato')+' (+'+lead.phone+').','Motivo: '+value.reason,value.summary&&'O que procura: '+value.summary,'A conversa está em Conversas, no filtro da equipe.'].filter(Boolean).join('\n'));
    });
  }
  function queuePresentation(lead){
    const cfg=config(),plan=planOf(cfg);
    if(plan?.presentation&&cfg.owner===lead.owner&&cfg.agent===lead.agent)queueMessage(lead,'file',JSON.stringify(plan.presentation));
  }

  // --- Envios ---
  async function resolve(phone){
    const found=(await gateway('chat/'+channel+'/check',{numbers:[phone]}))?.results?.[0];
    if(!found||found.error)throw fault(502,'Não foi possível conferir o número no WhatsApp.');
    return found.exists?(privateJid.test(found.jid)?found.jid:phone+'@s.whatsapp.net'):null;
  }
  async function history(jid){
    const rows=await gateway('chat/'+channel+'/'+encodeURIComponent(jid));
    if(!Array.isArray(rows))throw fault(502,'Histórico de contato indisponível.');
    return rows;
  }
  const known=async jids=>{for(const jid of new Set(jids))if((await history(jid)).length)return true;return false};
  const mark=(cfg,lead,state)=>transaction(()=>{
    if(!delivered(cfg.owner,lead.phone))db.prepare('INSERT INTO capture_delivery(owner,phone,session,agent,state,created,name) VALUES(?,?,?,?,?,?,?)').run(cfg.owner,lead.phone,sessionId,cfg.agent,state,now(),lead.name||'');
  });
  // Reserve before contacting WhatsApp. Even an ambiguous send must not be repeated.
  function reserve(cfg,{phone,name,jid,step,text}){
    return transaction(()=>{
      const current=config(),time=now();
      if(!current?.enabled||current.owner!==cfg.owner||current.agent!==cfg.agent||current.plan!==cfg.plan||automatic.status().agent!==cfg.agent||isStopped(cfg.owner,phone))return false;
      const plan=planOf(current),at=timing(current,plan,step!=='first',time);
      if(at===null||at>time)return false;
      if(step==='first'){
        if(delivered(cfg.owner,phone))return false;
        db.prepare("INSERT INTO capture_delivery(owner,phone,session,agent,state,created,name,jid) VALUES(?,?,?,?,'unconfirmed',?,?,?)").run(cfg.owner,phone,sessionId,cfg.agent,time,name,jid);
      }else{
        const lead=db.prepare('SELECT replied,stopped,closed FROM capture_delivery WHERE owner=? AND phone=?').get(cfg.owner,phone);
        if(!lead||lead.replied||lead.stopped||lead.closed)return false;
      }
      if(!db.prepare("INSERT OR IGNORE INTO capture_message(owner,phone,step,session,agent,text,state,created) VALUES(?,?,?,?,?,?,'unconfirmed',?)").run(cfg.owner,phone,step,sessionId,cfg.agent,text,time).changes)return false;
      db.prepare('UPDATE capture_settings SET next_at=? WHERE session=?').run(time+nextGap(plan,random),sessionId);
      return true;
    });
  }
  function confirm(owner,phone,step,key){
    db.prepare("UPDATE capture_message SET state='sent',key_id=? WHERE owner=? AND phone=? AND step=?").run(key,owner,phone,step);
    if(step==='first'){
      db.prepare("UPDATE capture_delivery SET state='sent' WHERE owner=? AND phone=?").run(owner,phone);
      emit(owner,{type:'sent',phone,at:now()});
    }
  }
  async function deliver(cfg,item){
    if(!reserve(cfg,item))return;
    let sent;
    try{sent=await gateway('messages/'+channel+'/'+encodeURIComponent(item.jid)+'/send',{message:{text:item.text}})}catch{/* Sem confirmação: a reserva impede o reenvio. */}
    if(sent?.key?.id)return confirm(cfg.owner,item.phone,item.step,sent.key.id);
    issue='O WhatsApp não confirmou o último envio. Ele não será repetido.';
    const recent=db.prepare("SELECT state FROM capture_message WHERE session=? AND step IN ('first','follow-1','follow-2') AND created>=? ORDER BY created DESC,rowid DESC LIMIT 3").all(sessionId,config()?.resumed||0);
    if(recent.length===3&&recent.every(r=>r.state==='unconfirmed'))pause(cfg,'Três envios seguidos ficaram sem confirmação do WhatsApp. Confira o número antes de retomar.');
  }
  function followup(cfg,plan,until=now()){
    if(!plan.followups.max)return null;
    return db.prepare(`SELECT * FROM (SELECT d.*,
        (SELECT COUNT(*) FROM capture_message m WHERE m.owner=d.owner AND m.phone=d.phone AND m.step LIKE 'follow-%') AS follows,
        (SELECT MAX(created) FROM capture_message m WHERE m.owner=d.owner AND m.phone=d.phone AND (m.step='first' OR m.step LIKE 'follow-%')) AS latest
      FROM capture_delivery d WHERE d.session=? AND d.owner=? AND d.agent=? AND d.state='sent' AND d.replied IS NULL AND d.stopped IS NULL AND d.closed IS NULL
        AND NOT EXISTS(SELECT 1 FROM capture_message m WHERE m.owner=d.owner AND m.phone=d.phone AND m.state='unconfirmed'))
      WHERE latest IS NOT NULL AND follows<? AND latest<=? ORDER BY latest LIMIT 1`).get(sessionId,cfg.owner,cfg.agent,plan.followups.max,until===Infinity?Number.MAX_SAFE_INTEGER:until-plan.followups.days*day)||null;
  }
  async function write(cfg,plan,phone,step,previous=[]){
    const {text}=await compose({owner:cfg.owner,agent:cfg.agent,phone,step,plan,previous});
    if(typeof text!=='string'||!text.trim()||text.length>1500||!text.includes(stopNotice))throw fault(502,'O portal devolveu uma mensagem inválida.');
    return text;
  }
  const close=(owner,phone)=>db.prepare('UPDATE capture_delivery SET closed=? WHERE owner=? AND phone=?').run(now(),owner,phone);
  async function sendNext(cfg,plan){
    if((timing(cfg,plan,true)??Infinity)>now())return;
    for(let lead,tries=0;tries<10&&(lead=followup(cfg,plan));tries++){
      const jid=lead.jid||lead.phone+'@s.whatsapp.net',eligible=async()=>{
        const seen=observe(jid,await history(jid),{settled:true});
        return seen&&!seen.silent&&!seen.replied&&!seen.closed;
      };
      if(!await eligible()){if(!fresh(lead).replied&&!fresh(lead).stopped)close(lead.owner,lead.phone);continue}
      const step='follow-'+(lead.follows+1);
      let text;
      try{text=await write(cfg,plan,lead.phone,step,messagesOf(lead).filter(m=>m.step!=='file'&&m.step!=='notice').map(m=>m.text))}
      catch(error){if(error.status!==410)throw error;close(lead.owner,lead.phone);continue}
      if(await eligible())await deliver(cfg,{phone:lead.phone,name:lead.name,jid,step,text});
      return;
    }
    if((timing(cfg,plan)??Infinity)>now())return;
    const contacts=await leads(cfg.owner,cfg.agent);
    let tries=0;
    for(const lead of contacts){
      if(!/^[1-9]\d{7,14}$/.test(lead.phone)||!pending(cfg.owner,lead.phone))continue;
      if(++tries>10)return;
      const own=phoneVariants(lead.phone).map(phone=>phone+'@s.whatsapp.net');
      if(await known(own)){mark(cfg,lead,'existing');continue}
      const jid=await resolve(lead.phone);
      if(!jid){mark(cfg,lead,'invalid');continue}
      if(!own.includes(jid)&&await known([jid])){mark(cfg,lead,'existing');continue}
      let text;
      try{text=await write(cfg,plan,lead.phone,'first')}
      catch(error){if(error.status!==410)throw error;mark(cfg,lead,'skipped');continue}
      // A pessoa pode ter escrito enquanto a mensagem era preparada.
      if(await known([...own,jid])){mark(cfg,lead,'existing');continue}
      await deliver(cfg,{phone:lead.phone,name:lead.name||'',jid,step:'first',text});
      return;
    }
  }
  async function sendPending(){
    for(const m of db.prepare("SELECT * FROM capture_message WHERE session=? AND state='pending' ORDER BY created LIMIT 5").all(sessionId)){
      const lead=fresh(m),set=state=>db.prepare("UPDATE capture_message SET state=? WHERE owner=? AND phone=? AND step=? AND state='pending'").run(state,m.owner,m.phone,m.step).changes===1;
      if(!lead||m.step==='file'&&lead.stopped){set('canceled');continue}
      try{
        let target,body,path='/send';
        if(m.step==='file'){
          const info=JSON.parse(m.text),bytes=await file({owner:m.owner,agent:m.agent,id:info.id});
          target=lead.jid||lead.phone+'@s.whatsapp.net';path='/media';
          body=new FormData();body.set('type','document');body.set('file',new File([bytes],info.name,{type:'application/pdf'}));
        }else{
          const notify=planOf(config())?.notify;
          target=notify&&await resolve(notify);
          if(!target){set('failed');issue='O WhatsApp de aviso de lead quente não foi encontrado. Confira o número na campanha.';continue}
          body={message:{text:m.text}};
        }
        if(!set('unconfirmed'))continue;
        let sent;
        try{sent=await gateway('messages/'+channel+'/'+encodeURIComponent(target)+path,body)}catch{/* Sem confirmação: não repete. */}
        if(sent?.key?.id)confirm(m.owner,m.phone,m.step,sent.key.id);
        else issue=m.step==='file'?'O envio da apresentação ficou sem confirmação. Confira a conversa.':'O aviso de lead quente ficou sem confirmação.';
      }catch(error){
        issue=m.step==='file'?'A apresentação ainda não foi enviada. Nova tentativa em instantes.':'O aviso de lead quente ainda não foi enviado.';
        if(now()-m.created>fileDeadline&&set('failed')&&m.step==='file'){
          issue='A apresentação não foi enviada. A conversa foi para a equipe.';
          const jid=lead.jid||lead.phone+'@s.whatsapp.net';
          toTeam(lead,jid,(await history(jid).catch(()=>[])).at(-1)?.keyId||'');
        }
      }
    }
  }
  async function flush(){
    if(now()<flushAt)return;
    const rows=db.prepare('SELECT id,owner,event FROM capture_outbox WHERE session=? ORDER BY id LIMIT 50').all(sessionId);
    if(!rows.length)return;
    const owner=rows[0].owner,batch=rows.filter(r=>r.owner===owner);
    flushAt=now()+60000;
    await publish({owner,events:batch.map(r=>JSON.parse(r.event))});
    flushAt=0;
    for(const row of batch)db.prepare('DELETE FROM capture_outbox WHERE id=?').run(row.id);
  }
  async function connected(){
    try{return (await gateway('sessions')).some(r=>r.sessionId===sessionId&&r.status==='CONNECTED')}catch{return false}
  }
  async function tick(){
    if(busy||now()<poll)return;
    busy=true;poll=now()+15000;
    let cfg;
    try{
      await flush().catch(()=>{});
      cfg=config();
      const waiting=!!db.prepare("SELECT 1 FROM capture_message WHERE session=? AND state='pending'").get(sessionId);
      if(!cfg?.enabled&&!waiting)return;
      const online=await connected();
      if(cfg?.enabled&&!online){
        issue='Aguardando conexão do número.';
        if(!cfg.offline)db.prepare('UPDATE capture_settings SET offline=? WHERE session=?').run(now(),sessionId);
        else if(now()-cfg.offline>=offlineLimit)pause(cfg,'O número ficou desconectado. Reconecte o WhatsApp antes de retomar.');
      }
      if(!online)return;
      if(cfg?.offline){db.prepare('UPDATE capture_settings SET offline=NULL WHERE session=?').run(sessionId)}
      issue='';
      if(waiting)await sendPending();
      if(!cfg?.enabled||automatic.status().agent!==cfg.agent)return;
      const plan=planOf(cfg);
      if(!plan){pause(cfg,'A captação ganhou novas regras. Revise a abordagem e a programação para continuar.');return}
      if(now()<holdUntil)return;
      await sendNext(cfg,plan);
    }catch(error){
      if([402,403,409,423].includes(error.status)&&cfg)pause(cfg,error.message);
      else if(error.status===429){issue=error.message;holdUntil=now()+1800000}
      else{issue='Não foi possível concluir a captação. Confira o número e o histórico.';holdUntil=now()+60000}
    }finally{busy=false}
  }
  return {status,configure,tick,observe,heard,stop,takeover,conversation,result,queuePresentation};
}

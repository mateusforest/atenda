import {portalAction} from './worker-portal.mjs';
import {fault,uuid} from '../lib/wa-transport.mjs';
import {workerToken} from '../lib/official-channel.mjs';

const monthlyLimit=300;
const day=86400000;
const period=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'});

async function fetchLeads(owner,agent){
  const response=await fetch(portalAction('capture-leads'),{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Bearer '+workerToken('atenda-capture-v1'),'Content-Type':'application/json'},
    body:JSON.stringify({owner,agent})
  });
  if(!response.ok)throw fault(response.status,'Confira a liberação comercial e o estado do Dot de captação.');
  return (await response.json()).leads;
}

export function captureAgent({db,sessionId,gateway,automatic,leads=fetchLeads,now=Date.now}){
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS capture_settings(session TEXT PRIMARY KEY,owner TEXT,agent TEXT,message TEXT,enabled INTEGER);
    CREATE TABLE IF NOT EXISTS capture_delivery(owner TEXT,phone TEXT,session TEXT,agent TEXT,state TEXT,created INTEGER,PRIMARY KEY(owner,phone));
    CREATE INDEX IF NOT EXISTS capture_usage ON capture_delivery(owner,agent,created) WHERE state IN ('sent','unconfirmed');`);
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
  const config=()=>db.prepare('SELECT * FROM capture_settings WHERE session=?').get(sessionId);
  const usage=db.prepare(`SELECT COUNT(*) AS used FROM capture_delivery WHERE owner=? AND agent=?
    AND state IN ('sent','unconfirmed') AND created BETWEEN ? AND ? AND capture_period(created)=?`);
  function allowance(owner,agent,time){
    const month=period.format(time),utc=Date.parse(month+'-01T00:00:00Z');
    // Narrow the index scan first, then apply the exact São Paulo month to legacy and new records.
    return {month,limit:monthlyLimit,used:usage.get(owner,agent,utc-day,utc+32*day,month).used};
  }
  let busy=false,next=0,issue='';
  function status(owner,agent){
    const cfg=config();
    const account=owner||cfg?.owner,dot=agent||cfg?.agent;
    const monthly=account&&dot?allowance(account,dot,now()):null;
    const counts=account&&dot?db.prepare('SELECT state,count(*) AS total FROM capture_delivery WHERE session=? AND owner=? AND agent=? GROUP BY state').all(sessionId,account,dot):[];
    return {enabled:!!cfg?.enabled,agent:cfg?.agent||null,message:cfg?.message||'',issue,
      monthly,counts:Object.fromEntries(counts.map(row=>[row.state,row.total]))};
  }
  function configure(cmd){
    if(!uuid.test(cmd.agent)||!uuid.test(cmd.owner?.id))throw fault(400,'Empresa ou Dot inválido.');
    db.exec('BEGIN IMMEDIATE');
    try{
      const previous=config();
      if(previous?.enabled&&previous.agent!==cmd.agent)throw fault(409,'Este número já está em captação com outro Dot.');
      if(cmd.enabled){
        if(!cmd.message.trim()||automatic.status().agent!==cmd.agent)throw fault(409,'Publique este Dot no número antes de iniciar a captação.');
        if(db.prepare('SELECT 1 FROM capture_settings WHERE enabled=1 AND owner=? AND agent=? AND session<>?').get(cmd.owner.id,cmd.agent,sessionId))
          throw fault(409,'Este Dot já tem uma campanha ativa em outro número. Pause a campanha antes de mudar de número.');
      }
      db.prepare(`INSERT INTO capture_settings(session,owner,agent,message,enabled) VALUES(?,?,?,?,?)
        ON CONFLICT(session) DO UPDATE SET owner=excluded.owner,agent=excluded.agent,message=excluded.message,enabled=excluded.enabled`)
        .run(sessionId,cmd.owner.id,cmd.agent,cmd.message.trim(),Number(cmd.enabled));
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}
    issue='';next=0;return status();
  }
  function reserve(cfg,phone,hasHistory){
    db.exec('BEGIN IMMEDIATE');
    try{
      const current=config(),time=now();
      let claimed=false;
      if(current?.enabled&&current.owner===cfg.owner&&current.agent===cfg.agent&&current.message===cfg.message&&automatic.status().agent===cfg.agent
        &&(hasHistory||allowance(cfg.owner,cfg.agent,time).used<monthlyLimit)){
        const state=hasHistory?'existing':'unconfirmed';
        claimed=!!db.prepare('INSERT OR IGNORE INTO capture_delivery(owner,phone,session,agent,state,created) VALUES(?,?,?,?,?,?)')
          .run(cfg.owner,phone,sessionId,cfg.agent,state,time).changes;
      }
      db.exec('COMMIT');return claimed&&!hasHistory;
    }catch(error){db.exec('ROLLBACK');throw error}
  }
  async function tick(){
    if(busy||now()<next)return;
    const cfg=config();
    if(!cfg?.enabled||automatic.status().agent!==cfg.agent)return;
    busy=true;next=now()+60000;
    const channel=encodeURIComponent(sessionId);
    try{
      const rows=await gateway('sessions');
      if(!rows.some(r=>r.sessionId===sessionId&&r.status==='CONNECTED')){issue='Aguardando conexão do número.';return}
      let contacts;
      try{contacts=await leads(cfg.owner,cfg.agent)}
      catch(error){
        if(error.status===403||error.status===409)
          db.prepare('UPDATE capture_settings SET enabled=0 WHERE session=? AND agent=? AND owner=?').run(sessionId,cfg.agent,cfg.owner);
        throw error;
      }
      issue='';
      if(allowance(cfg.owner,cfg.agent,now()).used>=monthlyLimit)return;
      const seen=db.prepare('SELECT 1 FROM capture_delivery WHERE owner=? AND phone=?');
      const lead=contacts.find(c=>/^[1-9]\d{7,14}$/.test(c.phone)&&!seen.get(cfg.owner,c.phone));
      if(!lead)return;
      const jid=lead.phone+'@s.whatsapp.net';
      const history=await gateway('chat/'+channel+'/'+encodeURIComponent(jid));
      if(!Array.isArray(history))throw fault(502,'Histórico de contato indisponível.');
      // Reserve before contacting WhatsApp. Even an ambiguous send must not be repeated.
      if(!reserve(cfg,lead.phone,history.length>0))return;
      const text=cfg.message.replaceAll('{nome}',()=>lead.name);
      const sent=await gateway('messages/'+channel+'/'+encodeURIComponent(jid)+'/send',{message:{text}});
      if(sent?.key?.id)db.prepare("UPDATE capture_delivery SET state='sent' WHERE owner=? AND phone=?").run(cfg.owner,lead.phone);
    }catch(e){issue=e.status===403||e.status===409?e.message:'Não foi possível concluir a captação. Confira o número e o histórico.'}
    finally{busy=false}
  }
  return {status,configure,tick};
}

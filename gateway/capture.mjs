import {fault,uuid} from '../lib/wa-transport.mjs';
import {workerToken} from '../lib/official-channel.mjs';

async function fetchLeads(owner,agent){
  const response=await fetch('https://atendadot.com/api/admin?action=capture-leads',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Bearer '+workerToken('atenda-capture-v1'),'Content-Type':'application/json'},
    body:JSON.stringify({owner,agent})
  });
  if(!response.ok)throw fault(response.status,'Confira a liberação comercial e o estado do Dot de captação.');
  return (await response.json()).leads;
}

export function captureAgent({db,sessionId,gateway,automatic,leads=fetchLeads}){
  db.exec(`CREATE TABLE IF NOT EXISTS capture_settings(session TEXT PRIMARY KEY,owner TEXT,agent TEXT,message TEXT,enabled INTEGER);
    CREATE TABLE IF NOT EXISTS capture_delivery(owner TEXT,phone TEXT,session TEXT,agent TEXT,state TEXT,created INTEGER,PRIMARY KEY(owner,phone));`);
  const config=()=>db.prepare('SELECT * FROM capture_settings WHERE session=?').get(sessionId);
  let busy=false,next=0,issue='';
  function status(){
    const cfg=config();
    const counts=db.prepare('SELECT state,count(*) AS total FROM capture_delivery WHERE session=? GROUP BY state').all(sessionId);
    return {enabled:!!cfg?.enabled,agent:cfg?.agent||null,message:cfg?.message||'',issue,
      counts:Object.fromEntries(counts.map(row=>[row.state,row.total]))};
  }
  function configure(cmd){
    if(!uuid.test(cmd.agent))throw fault(400,'Dot inválido.');
    if(config()?.enabled&&config().agent!==cmd.agent)throw fault(409,'Este número já está em captação com outro Dot.');
    if(cmd.enabled && (!cmd.message.trim()||automatic.status().agent!==cmd.agent))throw fault(409,'Publique este Dot no número antes de iniciar a captação.');
    db.prepare('INSERT OR REPLACE INTO capture_settings VALUES(?,?,?,?,?)').run(sessionId,cmd.owner.id,cmd.agent,cmd.message.trim(),Number(cmd.enabled));
    issue='';next=0;return status();
  }
  async function tick(){
    if(busy||Date.now()<next)return;
    const cfg=config();
    if(!cfg?.enabled||automatic.status().agent!==cfg.agent)return;
    busy=true;next=Date.now()+60000;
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
      const seen=db.prepare('SELECT 1 FROM capture_delivery WHERE owner=? AND phone=?');
      const lead=contacts.find(c=>/^[1-9]\d{7,14}$/.test(c.phone)&&!seen.get(cfg.owner,c.phone));
      issue='';
      if(!lead)return;
      const jid=lead.phone+'@s.whatsapp.net';
      const history=await gateway('chat/'+channel+'/'+encodeURIComponent(jid));
      if(!Array.isArray(history))throw fault(502,'Histórico de contato indisponível.');
      const current=config();
      if(!current?.enabled||current.agent!==cfg.agent||current.message!==cfg.message||automatic.status().agent!==cfg.agent)return;
      // Reserve before contacting WhatsApp. Even an ambiguous send must not be repeated.
      const state=history.length?'existing':'unconfirmed';
      const claim=db.prepare('INSERT OR IGNORE INTO capture_delivery VALUES(?,?,?,?,?,?)').run(cfg.owner,lead.phone,sessionId,cfg.agent,state,Date.now());
      if(!claim.changes||history.length)return;
      const text=cfg.message.replaceAll('{nome}',()=>lead.name);
      const sent=await gateway('messages/'+channel+'/'+encodeURIComponent(jid)+'/send',{message:{text}});
      if(sent?.key?.id)db.prepare("UPDATE capture_delivery SET state='sent' WHERE owner=? AND phone=?").run(cfg.owner,lead.phone);
    }catch(e){issue=e.status===403||e.status===409?e.message:'Não foi possível concluir a captação. Confira o número e o histórico.'}
    finally{busy=false}
  }
  return {status,configure,tick};
}

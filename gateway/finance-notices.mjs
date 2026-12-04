import {portalAction} from './worker-portal.mjs';
import {fault,uuid} from '../lib/wa-transport.mjs';
import {workerToken} from '../lib/official-channel.mjs';

async function portalCheck(body){
  const response=await fetch(portalAction('finance-check'),{method:'POST',redirect:'error',
    headers:{authorization:'Bearer '+workerToken('atenda-finance-v1'),'content-type':'application/json'},
    body:JSON.stringify(body),signal:AbortSignal.timeout(11000)});
  if(!response.ok)throw Error('Painel indisponível.');
  return response.json();
}
const reference=/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/;
function dueTime(date){
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw fault(400,'Informe o vencimento no formato AAAA-MM-DD.');
  const instant=Date.parse(date+'T09:00:00-03:00');
  if(!Number.isFinite(instant)||new Date(instant).toISOString().slice(0,10)!==date)throw fault(400,'Vencimento inválido.');
  return instant;
}
export function financialNotices({db,gateway,resolve,check=portalCheck,clock=Date.now}){
  db.exec(`CREATE TABLE IF NOT EXISTS fin_settings(owner TEXT PRIMARY KEY,email TEXT NOT NULL,channel TEXT NOT NULL,enabled INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS fin_closed(owner TEXT,ref TEXT,PRIMARY KEY(owner,ref));
    CREATE TABLE IF NOT EXISTS fin_notice(owner TEXT,ref TEXT,kind TEXT,doc TEXT,phone TEXT,link TEXT,due TEXT,scheduled INTEGER,attempt INTEGER,state TEXT,PRIMARY KEY(owner,ref,kind,doc));
    CREATE INDEX IF NOT EXISTS fin_ready ON fin_notice(state,attempt);`);
  const config=owner=>db.prepare('SELECT * FROM fin_settings WHERE owner=?').get(owner);
  function settings(owner){
    const row=config(owner.id);
    const counts=db.prepare('SELECT state,count(*) n FROM fin_notice WHERE owner=? GROUP BY state').all(owner.id);
    return {enabled:!!row?.enabled,channel:row?.channel||'',counts:Object.fromEntries(counts.map(r=>[r.state,r.n]))};
  }
  function transaction(fn){db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}}
  function configure(owner,{enabled,channel}){
    if(typeof enabled!=='boolean'||typeof channel!=='string'||channel&&!uuid.test(channel))throw fault(400,'Escolha o remetente.');
    return transaction(()=>{
      db.prepare('INSERT INTO fin_settings VALUES(?,?,?,?) ON CONFLICT(owner) DO UPDATE SET email=excluded.email,channel=excluded.channel,enabled=excluded.enabled').run(owner.id,owner.email,channel,Number(enabled));
      if(!enabled)db.prepare("UPDATE fin_notice SET state='cancelled' WHERE owner=? AND state='pending'").run(owner.id);
      return settings(owner);
    });
  }
  function close(owner,ref){
    db.prepare('INSERT OR IGNORE INTO fin_closed VALUES(?,?)').run(owner,ref);
    db.prepare("UPDATE fin_notice SET state='cancelled' WHERE owner=? AND ref=? AND kind!='nota' AND state='pending'").run(owner,ref);
  }
  function receive(owner,e,source){
    if(!reference.test(String(e?.referencia||''))||typeof e.referencia!=='string'||!['portal','emissor'].includes(source))throw fault(400,'Informe a referência única da cobrança.');
    const ref=source+'/'+e.referencia;
    return transaction(()=>{
      if(['pagamento.confirmado','cobranca.cancelada'].includes(e.tipo)){close(owner.id,ref);return {result:'encerrada'}}
      const kind={'boleto.emitido':'boleto','nota.emitida':'nota','cobranca.vencimento':'lembrete'}[e.tipo];
      if(!['boleto','nota','lembrete'].includes(kind))throw fault(400,'Tipo de evento inválido.');
      if(!config(owner.id)?.enabled)return {result:'desativado'};
      if(kind!=='nota'&&db.prepare('SELECT 1 FROM fin_closed WHERE owner=? AND ref=?').get(owner.id,ref))return {result:'encerrada'};
      if(typeof e.telefone!=='string'||!/^\+[1-9]\d{7,14}$/.test(e.telefone))throw fault(400,'Informe o WhatsApp do cliente com + e código do país.');
      const due=kind==='nota'?'':e.vencimento;
      const scheduled=kind==='nota'?0:dueTime(due);
      let link='';
      if(kind!=='lembrete'){
        let url;try{url=new URL(e.url)}catch{}
        if(typeof e.url!=='string'||e.url.length>1900||url?.protocol!=='https:'||url.username||url.password)throw fault(400,'Informe um link HTTPS para o documento.');
        link=url.href;
      }
      if(kind==='nota'&&(typeof e.documento!=='string'||!reference.test(e.documento)))throw fault(400,'Informe o identificador da nota.');
      let added=0;
      const insert=(type,doc,url,when)=>{
        const key=[owner.id,ref,type,doc];
        const prior=db.prepare('SELECT phone,link,due FROM fin_notice WHERE owner=? AND ref=? AND kind=? AND doc=?').get(...key);
        if(prior){
          if(prior.phone!==e.telefone||prior.link!==url||prior.due!==due)throw fault(409,'Referência já registrada com outros dados.');
          return;
        }
        db.prepare("INSERT INTO fin_notice VALUES(?,?,?,?,?,?,?,?,?,'pending')").run(...key,e.telefone,url,due,when,when);
        added++;
      };
      if(kind!=='lembrete')insert(kind,kind==='nota'?e.documento:'',link,clock());
      if(kind!=='nota')insert('lembrete','','',scheduled);
      return {result:added?'agendado':'ja_registrado'};
    });
  }
  let busy=false;
  async function tick(){
    if(busy)return;
    busy=true;
    try{
      const rows=db.prepare("SELECT rowid AS id,* FROM fin_notice WHERE state='pending' AND attempt<=? ORDER BY attempt,rowid LIMIT 16").all(clock());
      for(const j of rows){
        const c=config(j.owner);
        if(!c?.enabled)continue;
        let session,decision;
        try{
          session=await resolve({id:j.owner,email:c.email},c.channel);
          decision=await check({owner:j.owner,channel:c.channel,ref:j.ref,kind:j.kind});
          if(!session||!decision?.allowed||decision.phone&&decision.phone!==j.phone)throw Error('Remetente indisponível.');
        }catch{
          db.prepare("UPDATE fin_notice SET attempt=? WHERE rowid=? AND state='pending'").run(clock()+60000,j.id);
          continue;
        }
        if(decision.closed&&j.kind!=='nota'){transaction(()=>close(j.owner,j.ref));continue}
        if(j.kind==='lembrete'&&decision.due&&decision.due!==j.due){
          const when=dueTime(decision.due);
          db.prepare("UPDATE fin_notice SET due=?,scheduled=?,attempt=? WHERE rowid=? AND state='pending'").run(decision.due,when,when,j.id);continue;
        }
        const deliveredTo=decision.phone||j.phone;
        if(!/^\+[1-9]\d{7,14}$/.test(deliveredTo))continue;
        const text=j.kind==='nota'?'Sua nota fiscal está disponível. '+j.link:j.kind==='boleto'?'Seu boleto está disponível. '+j.link:
          'Lembrete de pagamento. O vencimento da sua cobrança é '+j.due.split('-').reverse().join('/')+'.';
        // Reserve before handing the POST to WhatsApp. Ambiguous deliveries require reconciliation.
        const reserved=db.prepare(`UPDATE fin_notice SET state='unconfirmed' WHERE rowid=? AND state='pending'
          AND EXISTS(SELECT 1 FROM fin_settings WHERE owner=? AND channel=? AND enabled=1)`).run(j.id,j.owner,c.channel);
        if(!reserved.changes)continue;
        try{
          const receipt=await gateway('messages/'+encodeURIComponent(session)+'/'+encodeURIComponent(deliveredTo.slice(1)+'@s.whatsapp.net')+'/send',{message:{text}});
          if(receipt?.key?.id)db.prepare("UPDATE fin_notice SET state='sent' WHERE rowid=?").run(j.id);
        }catch{/* WA-AKG may have accepted the message before the response was lost. */}
      }
    }finally{busy=false}
  }
  return {settings,configure,receive,tick};
}

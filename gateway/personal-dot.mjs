import {portalAction} from './worker-portal.mjs';
import {randomBytes,createHash} from 'node:crypto';
import {workerToken} from '../lib/official-channel.mjs';
import {fault,privateJid} from '../lib/wa-transport.mjs';

const hash=s=>createHash('sha256').update(s).digest('hex');
async function cloud(body){
  const r=await fetch(portalAction('personal-message'),{method:'POST',redirect:'error',signal:AbortSignal.timeout(48000),
    headers:{Authorization:'Bearer '+workerToken('atenda-personal-v1'),'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!r.ok)throw fault(503,'Sincronização pessoal pendente.');
  return r.json();
}
export function personalDot({db,send,request=cloud,now=Date.now}){
  db.exec(`CREATE TABLE IF NOT EXISTS personal_link(owner TEXT PRIMARY KEY,jid TEXT UNIQUE,code TEXT UNIQUE,expires INTEGER,since INTEGER);
    CREATE TABLE IF NOT EXISTS personal_reminder(id TEXT PRIMARY KEY,owner TEXT,jid TEXT,source TEXT,title TEXT,due INTEGER,end INTEGER,state TEXT);
    CREATE INDEX IF NOT EXISTS personal_due ON personal_reminder(state,due)`);
  const binding=jid=>db.prepare('select owner,since from personal_link where jid=?').get(jid);
  function remove(owner){
    db.exec('BEGIN IMMEDIATE');
    try{db.prepare('delete from personal_link where owner=?').run(owner);db.prepare('delete from personal_reminder where owner=?').run(owner);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}
  }
  function manage(owner,action){
    const linked=!!db.prepare('select jid from personal_link where owner=?').get(owner)?.jid;
    if(action==='status')return {linked};
    if(action==='unlink'){remove(owner);return {linked:false}}
    if(action!=='pair'||linked)throw fault(409,'Confira o vínculo do WhatsApp.');
    const code=randomBytes(12).toString('hex');
    db.prepare('insert into personal_link(owner,code,expires) values(?,?,?) on conflict(owner) do update set code=excluded.code,expires=excluded.expires').run(owner,hash(code),now()+600000);
    return {linked:false,command:'ATENDA PESSOAL '+code};
  }
  async function handle(jid,text,key,time){
    if(!privateJid.test(jid))return null;
    const pair=/^ATENDA PESSOAL ([a-f0-9]{24})$/i.exec(text.trim());
    if(pair){
      const row=db.prepare('select owner from personal_link where code=? and expires>?').get(hash(pair[1].toLowerCase()),now());
      if(!row||binding(jid))return 'Não foi possível vincular. Confira o vínculo no seu portal Pessoal.';
      db.prepare('update personal_link set jid=?,since=?,code=NULL,expires=NULL where owner=?').run(jid,time,row.owner);
      return 'WhatsApp vinculado. Você pode enviar despesas e compromissos por texto ou áudio. Uso pessoal em horário de Brasília.';
    }
    const link=binding(jid);
    if(!link)return null;
    if(time<link.since)return '';
    if(/^(parar|desvincular|sair)$/i.test(text.trim())){remove(link.owner);return 'WhatsApp pessoal desvinculado. Lembretes pendentes cancelados.'}
    if(!text.trim())return 'Não consegui ler a mensagem. Envie um texto ou áudio com seu pedido.';
    const res=await request({owner:link.owner,key,time,text});
    if(binding(jid)?.owner!==link.owner)return '';
    for(const r of res.reminders)db.prepare("insert or ignore into personal_reminder values(?,?,?,?,?,?,?,'pending')").run(r.id,link.owner,jid,key,r.title,r.at,r.end);
    return res.text;
  }
  async function tick(){
    const time=now();
    db.prepare("update personal_reminder set state='expired' where state='pending' and end<=?").run(time);
    for(const r of db.prepare("select * from personal_reminder where state='pending' and due<=? order by due limit 20").all(time)){
      if(binding(r.jid)?.owner!==r.owner)continue;
      const {active}=await request({op:'due',owner:r.owner,key:r.source,id:r.id});
      if(binding(r.jid)?.owner!==r.owner)continue;
      const state=active?await send('pessoal:'+r.id,r.jid,'Lembrete: '+r.title+' às '+new Date(r.end).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit'})+' (Brasília).','personal-reminder'):'canceled';
      if(state!=='paused')db.prepare('update personal_reminder set state=? where id=?').run(state,r.id);
    }
  }
  function contacts(after){
    const page=db.prepare('select jid from personal_link where jid>? order by jid limit 8').all(after);
    return page.map(row=>row.jid);
  }
  return {manage,handle,tick,binding,contacts};
}

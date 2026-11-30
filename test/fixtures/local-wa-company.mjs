// Local WA-AKG boundary for exercising the company worker without contacting WhatsApp.
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {companyChannels} from '../../gateway/company-channels.mjs';
import {localConnectorDraft} from '../../gateway/office-engine.mjs';
import {officeResource,resolveOfficeTurn} from '../../lib/office-publication.mjs';
import {fault} from '../../lib/wa-transport.mjs';

export async function localCompanyConnector({dir,user,team,contacts,config,notify=()=>{},request,budgetFor,cloudReply}){
  const db=new DatabaseSync(join(dir,'connector.sqlite'));
  const session='empresa-'+user.id.toLowerCase(),owner={id:user.id,email:user.email};
  const names=new Map(contacts.map(c=>[c.jid,c.name]));
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS wire(session TEXT,jid TEXT,keyId TEXT,content TEXT,fromMe INTEGER,timestamp INTEGER,type TEXT,mediaUrl TEXT,PRIMARY KEY(session,jid,keyId));
    CREATE TABLE IF NOT EXISTS office_docs(path TEXT PRIMARY KEY,data TEXT,rev TEXT);`);
  function insert(jid,keyId,content,fromMe,type='TEXT',mediaUrl=null){
    if(!names.has(jid))throw fault(404,'Contato indisponível no teste.');
    const added=db.prepare('INSERT OR IGNORE INTO wire VALUES(?,?,?,?,?,?,?,?)').run(session,jid,keyId,content,Number(fromMe),Date.now(),type,mediaUrl);
    if(added.changes)setImmediate(()=>notify(jid));
  }
  async function gateway(path,body){
    if(path==='sessions')return [{sessionId:session,status:'CONNECTED'}];
    const u=new URL('http://localhost/'+path),[kind,s,raw,action]=u.pathname.slice(1).split('/');
    if(s!==session)throw fault(404,'Canal fora do teste.');
    const jid=decodeURIComponent(raw||'');
    if(kind==='messages'&&action==='send'){
      const id=randomUUID();insert(jid,id,body.message.text,true);return {key:{id}};
    }
    if(kind==='chat'&&action==='profile-picture')return {};
    if(kind==='chat'&&jid)return db.prepare('SELECT * FROM wire WHERE session=? AND jid=? ORDER BY rowid').all(session,jid)
      .map(row=>({...row,fromMe:!!row.fromMe,pushName:row.fromMe?undefined:names.get(jid)}));
    if(kind==='chat'&&u.searchParams.has('inbox')){
      const all=db.prepare('SELECT w.* FROM wire w JOIN (SELECT MAX(rowid) AS last FROM wire WHERE session=? GROUP BY jid) ON w.rowid=last ORDER BY w.timestamp DESC').all(session)
        .map(row=>({jid:row.jid,fromMe:!!row.fromMe,time:row.timestamp,preview:row.content,name:names.get(row.jid)}));
      const scope=u.searchParams.get('inbox'),waiting=all.filter(c=>!c.fromMe).length;
      return {more:false,counts:{total:all.length,waiting,answered:all.length-waiting},chats:all.filter(c=>scope==='all'||(scope==='waiting')===!c.fromMe)};
    }
    throw fault(400,'Operação de transporte fora do teste.');
  }
  const read=async path=>{
    const row=db.prepare('SELECT * FROM office_docs WHERE path=?').get(path);
    return row&&{state:JSON.parse(row.data),rev:row.rev};
  };
  const store=async(path,state,rev)=>{
    const prior=await read(path);if((prior?.rev||'')!==rev)throw fault(409,'Mesa alterada.');
    const next=randomUUID();db.prepare('INSERT OR REPLACE INTO office_docs VALUES(?,?,?)').run(path,JSON.stringify(state),next);return next;
  };
  const terms=async id=>id===owner.id?{state:{team:team()}}:null;
  const resolve=(id,p,h)=>resolveOfficeTurn(id,p,h,{read,terms});
  const officeDraft=cloudReply?async(p,h,id,op,event)=>cloudReply(await resolve(id,p,h),h,id,event):localConnectorDraft({stateDir:dir,request,budgetFor,resolve});
  const channels=companyChannels({db,gateway,officeDraft,legacySession:'isolated',legacyEmail:'legacy@atenda.invalid'});
  const execute=cmd=>channels.execute(cmd);
  await execute({op:'connect',owner});
  async function activate(value){
    const deps={read,store,terms,relay:execute},doc=await officeResource(user,'GET',{},deps);
    const saved=await officeResource(user,'POST',{op:'save',rev:doc.rev,value},deps);
    const status=await execute({op:'automatic',mode:'status',owner});
    return officeResource(user,'POST',{op:'publish',rev:saved.rev,channelRev:status.revision},deps);
  }
  await activate(config);
  return {activate,execute,tick:()=>channels.tick(),incoming:(jid,id,text)=>insert(jid,id,text,false),
    incomingVoice:(jid,id,filename)=>insert(jid,id,null,false,'AUDIO','/api/media/'+filename),close:()=>db.close()};
}

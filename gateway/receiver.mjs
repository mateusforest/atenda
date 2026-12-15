import {createHash} from 'node:crypto';
import {fault,privateJid,uuid} from '../lib/wa-transport.mjs';
import {contactPhotos,whatsappPhoto} from './contact-photos.mjs';
import {acceptedHandoff,needsContactName} from './service-records.mjs';
import {voiceService} from './voice.mjs';
import {agentEngine} from './agents.mjs';
import {trialReply} from '../lib/agent-profile.mjs';
import {openingForGreeting,requestsTeam} from '../dist/agent-rules.mjs';
import {incomingTime} from './automatic.mjs';

export function receiver({capture,db,gateway,session,sessionId,ownerEmail,ownerId,official,automatic,localPostSaleJid,crmIssue=()=>'',draft=agentEngine(),voice=voiceService(db,sessionId)}){
  const photo=contactPhotos(gateway,session);
  db.exec(`pragma busy_timeout=3000;
  create table if not exists owner(session text primary key,user_id text not null);
  create table if not exists sends(id text primary key, digest text not null, key_id text);
  create table if not exists team_handoffs(session text,jid text,message text,active integer,primary key(session,jid));
  create table if not exists service_chat(session text,jid text,name text,preview text,time integer,fromMe integer,primary key(session,jid));`);
  db.exec('CREATE TABLE IF NOT EXISTS office_speakers(session TEXT,jid TEXT,key_id TEXT,name TEXT NOT NULL,PRIMARY KEY(session,jid,key_id))');
  const speaker=db.prepare('SELECT name FROM office_speakers WHERE session=? AND jid=? AND key_id=?');
  const teamState=jid=>db.prepare('select message,active from team_handoffs where session=? and jid=?').get(sessionId,jid);
  function verifyOwner(owner){
    if(!uuid.test(owner?.id)||(ownerId ? owner.id!==ownerId : owner.email!==ownerEmail.toLowerCase()))throw fault(403,'Conta sem acesso a este canal.');
    db.prepare('insert or ignore into owner values (?,?)').run(session,owner.id);
    if(db.prepare('select user_id from owner where session=?').get(session).user_id!==owner.id)throw fault(403,'O canal já possui outro vínculo de conta.');
  }
  function excerpt(text,max){
    const value=String(text||'');
    return value.length>max?value.slice(0,max-1)+'…':value;
  }
  let starting, lastStart = 0, lastPhoneRequest = 0;
  const channelPath = 'sessions/'+session;
  async function pairing(start) {
    const sessions = await gateway('sessions');
    let row = sessions.find(item=>item.sessionId===sessionId);
    if (!row) {
      if (!start) return {state:'missing'};
      await gateway('sessions',{sessionId,name:'Atenda'});
      row={status:'STOPPED'};
    }
    if (row.status==='CONNECTED') return {state:'connected'};
    const idle = ['STOPPED','LOGGED_OUT'].includes(row.status);
    if (start && idle && Date.now()-lastStart>20000) {
      await gateway(channelPath+'/start',{importHistory:false});
      lastStart=Date.now();
    }
    try {
      const qr=await gateway(channelPath+'/qr');
      if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(qr.base64)) throw fault(502,'O gateway retornou um QR inválido.');
      return {state:'pairing',qr:qr.base64,canPairByPhone:true};
    } catch(error) {
      if(error.gatewayStatus===404) return {state:idle && Date.now()-lastStart>20000?'stopped':'waiting'};
      if(error.gatewayStatus===400 && (await gateway('sessions')).some(item=>item.sessionId===sessionId && item.status==='CONNECTED'))return {state:'connected'};
      throw error;
    }
  }
  return async function execute(cmd){
    if(cmd.op==='health'||cmd.op==='status'){
      if(cmd.op==='status')verifyOwner(cmd.owner);
      const rows=await gateway('sessions'), row=rows.find(s=>s.sessionId===sessionId);
      return {state:row?.status==='CONNECTED'?'connected':'offline',...(cmd.op==='status'?{canPair:true}:{})};
    }
    verifyOwner(cmd.owner);
    if(cmd.op==='pairPhone'){
      if(typeof cmd.phone!=='string'||!/^\+?[1-9]\d{7,14}$/.test(cmd.phone))throw fault(400,'Informe o número com código do país e DDD.');
      if(Date.now()-lastPhoneRequest<60000)throw fault(429,'Aguarde um minuto antes de solicitar outro código.');
      lastPhoneRequest=Date.now();
      const state=await pairing(false);
      if(state.state==='connected')return state;
      if(state.state!=='pairing')throw fault(409,'A sessão ainda está iniciando. Aguarde e tente novamente.');
      const reply=await gateway(channelPath+'/pair',{phoneNumber:cmd.phone.replace(/^\+/,'')});
      const code=String(reply?.pairingCode||'').replace(/-/g,'').toUpperCase();
      if(!/^[A-Z0-9]{8}$/.test(code))throw fault(502,'O conector não retornou um código válido.');
      return {state:'code',code};
    }
    if(cmd.op==='pairing')return pairing(false);
    if(cmd.op==='connect'){
      starting??=pairing(true).finally(()=>{starting=null});
      return starting;
    }
    if(cmd.op==='profile'){
      const s=await gateway(channelPath);
      if(s.status && s.status!=='CONNECTED')throw fault(409,'Reconecte o número para consultar o perfil.');
      const p=await gateway('profile/'+session);
      const phone=String(s.me?.id||'').match(/^(\d+)(?::\d+)?@s\.whatsapp\.net$/)?.[1];
      return {name:p.name||s.me?.name||'',number:phone?'+'+phone:'',about:typeof p.status==='string'?p.status:p.status?.status||'',photo:whatsappPhoto(p.pictureUrl),crmIssue:crmIssue()};
    }
    if(cmd.op==='editProfile'){
      if(cmd.field==='picture'){
        if(typeof cmd.value!=='string'||cmd.value.length>190000||!/^\/9j\/[A-Za-z0-9+/=]+$/.test(cmd.value))throw fault(400,'Envie uma foto JPEG válida.');
        const form=new FormData();form.set('image',new Blob([Buffer.from(cmd.value,'base64')],{type:'image/jpeg'}),'perfil.jpg');
        await gateway('profile/'+session+'/picture',form,'PUT');
      }else{
        const max={name:25,status:139}[cmd.field];
        if(!['name','status'].includes(cmd.field)||typeof cmd.value!=='string'||!cmd.value.trim()||cmd.value.length>max)throw fault(400,'Confira o campo do perfil.');
        await gateway('profile/'+session+'/'+cmd.field,{[cmd.field]:cmd.value.trim()},'PUT');
      }
      return {saved:true};
    }
    if(cmd.op==='metaSnapshot'&&automatic){
      const since=db.prepare('select since from service_start where session=?').get(sessionId)?.since||Date.now();
      const chats=db.prepare('select jid,name from service_chat where session=? order by jid limit 40 offset ?').all(sessionId,cmd.offset||0);
      return {chats,since,automatic:automatic.status(),profile:automatic.activeProfile()};
    }
    if(cmd.op==='captureStatus'&&capture)return capture.status(cmd.owner.id,cmd.agent,cmd.phones);
    if(cmd.op==='captureConfigure'&&capture)return capture.configure(cmd);
    if(cmd.op==='automatic'&&automatic){
      const state=automatic.configure(cmd);
      if(cmd.mode!=='status'&&capture){
        const campaign=capture.status();
        if(campaign.enabled&&campaign.agent!==state.agent)capture.configure({...campaign,enabled:false,owner:cmd.owner});
      }
      return state;
    }
    if(cmd.op==='official'&&official)return official.command(cmd.action);
    if(cmd.op==='trial') {
      return trialReply(draft,cmd.profile,cmd.history);
    }
    if(cmd.op==='chats'){
      const scope=cmd.scope??'all', page=cmd.page??1;
      if(!['all','waiting','answered','team'].includes(scope)||!Number.isSafeInteger(page)||page<1||page>100000)throw fault(400,'Filtro de conversas inválido.');
      if(scope==='team'){
        const active=db.prepare('select h.jid,c.name,c.preview,c.time,c.fromMe from team_handoffs h left join service_chat c on c.session=h.session and c.jid=h.jid where h.session=? and h.active=1 order by c.time desc,h.rowid desc limit 51 offset ?').all(sessionId,(page-1)*50);
        const chats=active.slice(0,50).map(item=>({...item,name:item.name||item.jid.split('@')[0],preview:item.preview||'Aguardando a equipe',fromMe:!!item.fromMe,photo:photo(item),withTeam:true}));
        return {chats,more:active.length>50};
      }
      const result=await gateway('chat/'+session+'?inbox='+scope+'&page='+page);
      const chats=result.chats.filter(r=>privateJid.test(r.jid)).map(r=>({
        jid:r.jid,name:excerpt(r.name||r.notify||r.jid.split('@')[0],120),photo:photo(r),
        responsible:automatic?.responsible?.(r.jid),preview:excerpt(r.preview||'[Mensagem de mídia]',160),time:r.time,fromMe:r.fromMe,withTeam:!!teamState(r.jid)?.active
      }));
      const activity=automatic?.activity?.();
      return {chats,counts:result.counts,more:result.more,...(activity?{activity}:{})};
    }
    if(!privateJid.test(cmd.jid))throw fault(400,'Contato inválido.');
    const contact=encodeURIComponent(cmd.jid);
    if(['history','review','suggest','suggestContext','release','voice','audio'].includes(cmd.op)){
      const rows=await gateway('chat/'+session+'/'+contact);
      if(cmd.op==='voice'||cmd.op==='audio'){
        const row=rows.find(m=>m.keyId===cmd.messageId && m.type==='AUDIO');
        if(!row)throw fault(404,'Áudio não encontrado nesta conversa.');
        return cmd.op==='audio'?voice.chunk(row,cmd.offset):voice.start(cmd.jid,row,true);
      }
      const latest=rows.at(-1);
      if(cmd.op==='release'){
        if(latest?.keyId!==cmd.messageId)throw fault(409,'A conversa mudou. Confira antes de retomar.');
        db.prepare('update team_handoffs set active=0,message=? where session=? and jid=? and active=1').run(cmd.messageId,sessionId,cmd.jid);
        return {withTeam:false};
      }
      if(latest?.type==='AUDIO'&&!latest.fromMe){
        try{voice.start(cmd.jid,latest)}catch(e){if(e.status!==429)throw e}
      }
      const suggesting=cmd.op==='suggest'||cmd.op==='suggestContext';
      if(suggesting&&(!latest||latest.fromMe||latest.keyId!==cmd.messageId))throw fault(409,'A conversa mudou. Confira a última mensagem.');
      let team=teamState(cmd.jid);
      if((cmd.op==='review'||suggesting)&&!team?.active){
        const terms=(automatic?.activeProfile()||cmd.profile)?.handoff;
        for(let i=rows.length-1;i>=0;i--){
          const row=rows[i];
          if(row.fromMe||row.keyId===team?.message||cmd.autoSince&&incomingTime(row.timestamp)<cmd.autoSince)break;
          const note=row.type==='AUDIO'?voice.state(cmd.jid,row):null;
          if(cmd.autoSince&&note&&!note.transcript){
            if(note.issue){
              if(row===latest)throw fault(422,note.issue);
              continue;
            }
            voice.start(cmd.jid,row);
            throw fault(409,'Aguarde a transcrição antes da resposta automática.');
          }
          const incoming=note?note.transcript:row.content;
          if(!requestsTeam(incoming,terms)&&!acceptedHandoff(incoming,rows.slice(0,i).findLast(r=>r.fromMe)?.content))continue;
          db.prepare('insert or replace into team_handoffs values(?,?,?,1)').run(sessionId,cmd.jid,row.keyId);
          team=teamState(cmd.jid);
          break;
        }
      }
      if(suggesting){
        if(team?.active)return {handoff:true};
        if(latest.type==='AUDIO'&&!voice.state(cmd.jid,latest).transcript)throw fault(409,'Aguarde a transcrição ou confira o áudio.');
        if(latest.type!=='AUDIO'&&!latest.content?.trim())throw fault(422,'A última mensagem não contém texto para o agente.');
        const history=rows.map(row=>({fromMe:row.fromMe,text:(row.type==='AUDIO'?voice.state(cmd.jid,row).transcript:row.content)||'[Mídia]'}));
        const context=history.slice(-12).map(row=>({...row,text:excerpt(row.text,1600)}));
        const greeting=!rows.some(row=>row.fromMe)&&openingForGreeting(cmd.profile,context);
        if(greeting&&!(cmd.op==='suggestContext'&&cmd.profile?.office))return {text:greeting,model:'roteiro'};
        const needsName=needsContactName(history);
        return cmd.op==='suggestContext'?{context,...(needsName?{needsName:true}:{})}:draft({...cmd.profile,needsName},context);
      }
      // Mantém a resposta dentro do limite de um broadcast mesmo com textos extensos.
      let size=0;const messages=[];
      for(const row of rows.toReversed()){
        const message={id:row.keyId,fromMe:row.fromMe===true,text:excerpt(row.content||'[Mensagem de mídia]',12000),time:row.timestamp};
        if(message.fromMe&&row.keyId){const author=speaker.get(sessionId,cmd.jid,row.keyId);if(author)message.speaker=author.name}
        if(row.type==='AUDIO'){
          message.voice=voice.state(cmd.jid,row);
          message.text=message.voice.transcript||'Mensagem de voz';
        }
        size+=Buffer.byteLength(JSON.stringify(message));if(size>115000)break;
        messages.unshift(message);
      }
      const contactName=db.prepare('SELECT name FROM service_chat WHERE session=? AND jid=?').get(sessionId,cmd.jid)?.name
        ||rows.findLast(row=>!row.fromMe&&row.pushName)?.pushName;
      return {messages,withTeam:!!team?.active,photo:photo({jid:cmd.jid}),...(contactName?{name:excerpt(contactName,120)}:{})};
    }
    const postSale=cmd.op==='localPostSale'&&cmd.jid===localPostSaleJid;
    if((cmd.op!=='send'&&!postSale)||!uuid.test(cmd.requestId)||typeof cmd.text!=='string'||!cmd.text.trim()||cmd.text.length>4000)throw fault(400,'Resposta inválida.');
    const digest=createHash('sha256').update(JSON.stringify([session,cmd.owner.id,cmd.jid,cmd.text])).digest('hex');
    const history=postSale?[]:await gateway('chat/'+session+'/'+contact);
    if(!postSale&&!history.length)throw fault(409,'A conversa ainda não possui mensagens.');
    if(cmd.autoRevision){
      const last=history.at(-1),mark=teamState(cmd.jid);
      // O aviso de fila (toTeam) é a única mensagem automática permitida numa conversa já marcada para a equipe.
      const blocked=mark?.active?!cmd.toTeam:mark?.message===last.keyId;
      if(!automatic||automatic.status().revision!==cmd.autoRevision||last.fromMe||last.keyId!==cmd.expectedMessageId||blocked)
        throw fault(409,'O atendimento mudou antes do envio automático.');
    }
    const requestKey=ownerId?sessionId+'/'+cmd.requestId:cmd.requestId;
    const toTeam=Boolean(cmd.autoRevision&&cmd.toTeam);
    let inserted;
    db.exec('BEGIN IMMEDIATE');
    try{
      inserted=db.prepare('insert or ignore into sends(id,digest) values (?,?)').run(requestKey,digest);
      if(inserted.changes&&toTeam)db.prepare('insert or replace into team_handoffs values(?,?,?,1)').run(sessionId,cmd.jid,cmd.expectedMessageId);
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}
    if(!inserted.changes){
      const previous=db.prepare('select digest,key_id from sends where id=?').get(requestKey);
      if(previous.digest!==digest)throw fault(409,'Identificador de envio já utilizado.');
      if(previous.key_id)return {keyId:previous.key_id};
      throw fault(409,'Envio sem confirmação. Confira o histórico antes de enviar outra resposta.');
    }
    // O gateway não aceita chave de idempotência. Uma resposta ambígua nunca é reenviada automaticamente.
    let sent;
    try{sent=await gateway('messages/'+session+'/'+contact+'/send',{message:{text:cmd.text}})}
    catch{throw fault(502,'Envio sem confirmação do WhatsApp. Confira o histórico antes de repetir.')}
    if(!sent?.key?.id)throw fault(502,'O WhatsApp ainda não confirmou o envio.');
    db.exec('BEGIN IMMEDIATE');
    try{
      db.prepare('update sends set key_id=? where id=?').run(sent.key.id,requestKey);
      if(postSale)db.prepare('INSERT OR REPLACE INTO office_speakers VALUES(?,?,?,?)').run(sessionId,cmd.jid,sent.key.id,'Dot de Pós-venda');
      if(cmd.autoRevision&&cmd.station){
        db.prepare('INSERT OR REPLACE INTO office_speakers VALUES(?,?,?,?)').run(sessionId,cmd.jid,sent.key.id,cmd.station.name);
        db.prepare('INSERT OR REPLACE INTO office_route(session,jid,revision,role,name,station_index) VALUES(?,?,?,?,?,?)').run(sessionId,cmd.jid,cmd.autoRevision,cmd.station.role,cmd.station.name,cmd.station.index??null);
      }
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}
    // Quem respondeu pelo portal assumiu a conversa com o lead da campanha.
    if(!cmd.autoRevision&&!postSale)capture?.takeover?.(cmd.jid,sent.key.id,history);
    return {keyId:sent.key.id};
  }
}

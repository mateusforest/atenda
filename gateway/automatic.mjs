import {portalAction} from './worker-portal.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {privateJid,uuid,fault} from '../lib/wa-transport.mjs';
import {workerToken} from '../lib/official-channel.mjs';
import {promisesHandoff,teamQueueText} from '../dist/agent-rules.mjs';

// Estados duradouros em que o Dot não pode responder esta conversa: a equipe assume.
// 402 assinatura sem pagamento, 422 mensagem que o Dot não consegue ler, 423 Dot ou mesa indisponível.
const teamStatuses=new Set([402,422,423]);
// Depois de um dia sem resposta, a conversa perdeu o momento: uma pessoa decide como retomar.
const staleAfter=24*3600000;
const messageLimit=4000;
export function fitMessage(text){
  if(text.length<=messageLimit)return text;
  const cut=text.slice(0,messageLimit-1),end=Math.max(cut.lastIndexOf('. '),cut.lastIndexOf('\n'),cut.lastIndexOf('! '),cut.lastIndexOf('? '));
  return end>messageLimit/2?cut.slice(0,end+1).trimEnd():cut.trimEnd()+'…';
}

export async function cloudDraft(profile,history,owner,op,turn){
  const r=await fetch(portalAction('auto-reply'),{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(55000),
    headers:{Authorization:'Bearer '+workerToken('atenda-luna-autoreply-v1'),'Content-Type':'application/json'},
    body:JSON.stringify({profile,history,owner,op,turn})
  });
  const data=await r.json();
  if(!r.ok)throw fault(r.status,data.error||'Luna indisponível.');
  return data;
}
export function incomingTime(time){
  const n=Number(time);
  return time!=null&&Number.isFinite(n)?(n<1e11?n*1000:n):Date.parse(time);
}
export function automaticAgent({db,sessionId,ownerId,gateway,execute,reception,bookingProcessed,officeDraft,campaign=()=>null,draft=cloudDraft}){
  const session=encodeURIComponent(sessionId);
  db.exec('create table if not exists automatic_agent(session text primary key,owner text,agent text,profile text,since integer,revision text)');
  db.exec('CREATE TABLE IF NOT EXISTS office_route(session TEXT,jid TEXT,revision TEXT,role TEXT,name TEXT,PRIMARY KEY(session,jid))');
  if(!db.prepare('PRAGMA table_info(office_route)').all().some(c=>c.name==='station_index'))db.exec('ALTER TABLE office_route ADD COLUMN station_index INTEGER');
  const routeFor=(jid,revision)=>db.prepare('SELECT role,name,station_index FROM office_route WHERE session=? AND jid=? AND revision=?').get(sessionId,jid,revision||'');
  const current=()=>db.prepare('select * from automatic_agent where session=?').get(sessionId);
  let busy=false,page=1,issue='',retryAt=0,working=null;
  function activity(){return working&&current()?.revision===working.revision?working.station:null}
  function status(){
    const row=current();
    const office=row?.agent?JSON.parse(row.profile).office:null;
    return {activity:working?.revision===row?.revision?working?.station||null:null,officeSupported:true,...(officeDraft?{officeEngine:'local'}:{}),officeVersion:office?.version||null,officeDraft:office?.draft||null,enabled:!!row?.agent,agent:row?.agent||null,name:row?.agent?JSON.parse(row.profile).name:'',revision:row?.revision||'',issue,host:process.platform==='win32'?'Windows':'Servidor'};
  }
  function activeProfile(){const row=current();return row?.agent?JSON.parse(row.profile):null}
  function configure(cmd){
    if(cmd.mode==='status')return status();
    const prior=current();
    if(cmd.revision!==(prior?.revision||''))throw fault(409,'A configuração mudou. Reabra o WhatsApp no portal.');
    const enabled=cmd.mode==='enable';
    if(!enabled&&cmd.mode!=='pause')throw fault(400,'Comando automático inválido.');
    const p=cmd.profile;
    if(enabled&&(!uuid.test(cmd.agent)||!p||!['name','goal','greeting'].every(k=>typeof p[k]==='string'&&p[k].trim())||JSON.stringify(p).length>20000))throw fault(400,'Selecione e configure um agente ativo.');
    const since=prior?.agent?prior.since:Date.now();
    db.prepare('insert or replace into automatic_agent values(?,?,?,?,?,?)').run(sessionId,JSON.stringify(cmd.owner),enabled?cmd.agent:null,enabled?JSON.stringify(p):null,since,randomUUID());
    page=1;issue='';retryAt=0;return status();
  }
  async function tick(){
    const row=current();if(!row?.agent||busy||Date.now()<retryAt)return;
    busy=true;
    try{
      const sessions=await gateway('sessions');
      if(!sessions.some(s=>s.sessionId===sessionId&&s.status==='CONNECTED')){issue='WhatsApp desconectado. Confira a sessão do número.';retryAt=Date.now()+15000;return}
      const batch=await gateway('chat/'+session+'?inbox=waiting&page='+page);
      page=batch.more?page+1:1;
      const profile=JSON.parse(row.profile),owner=JSON.parse(row.owner);
      let failure='';
      for(const chat of batch.chats){
        if(current()?.revision!==row.revision)break;
        if(!privateJid.test(chat.jid)||!(incomingTime(chat.time)>=row.since))continue;
        const args={owner,jid:chat.jid,profile,autoSince:row.since};
        let last,requestId;
        // Avisa o cliente uma única vez (idempotente pelo requestId) e deixa a conversa marcada para a equipe.
        const toTeam=()=>execute({...args,op:'send',requestId,text:teamQueueText,expectedMessageId:last.keyId,autoRevision:row.revision,toTeam:true});
        try{
          const rows=await gateway('chat/'+session+'/'+encodeURIComponent(chat.jid));last=rows.at(-1);
          if(!last?.keyId||last.fromMe||!(incomingTime(last.timestamp)>=row.since))continue;
          // Contato da captação: saída, conversa assumida por uma pessoa e número de aviso vêm antes de qualquer resposta.
          const capture=campaign(),lead=capture?.observe(chat.jid,rows,{settled:true});
          if(lead?.silent)continue;
          const mark=db.prepare('select active,message from team_handoffs where session=? and jid=?').get(sessionId,chat.jid);
          if(mark?.active||mark?.message===last.keyId)continue;
          const h=createHash('sha256').update(JSON.stringify([sessionId,chat.jid,last.keyId])).digest('hex');
          requestId=[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20,32)].join('-');
          if(bookingProcessed?.(owner.id,requestId))continue;
          const previous=db.prepare('select key_id from sends where id=?').get(ownerId?sessionId+'/'+requestId:requestId);
          if(previous){
            // Sem confirmação do WhatsApp não há como saber se o cliente recebeu: nunca reenvia, a equipe confere.
            if(!previous.key_id){
              failure='Envio sem confirmação do WhatsApp. A conversa foi para a equipe conferir o histórico.';
              db.prepare('insert or replace into team_handoffs values(?,?,?,1)').run(sessionId,chat.jid,last.keyId);
            }
            continue;
          }
          if(Date.now()-incomingTime(last.timestamp)>staleAfter){
            db.prepare('insert or replace into team_handoffs values(?,?,?,1)').run(sessionId,chat.jid,last.keyId);
            continue;
          }
          const context=await execute({...args,op:'suggestContext',messageId:last.keyId});
          // A conversa já está marcada para a equipe: uma falha no aviso não pausa o canal.
          if(context.handoff){
            if(lead)capture.result(lead,{temperature:'quente',reason:'Pediu para falar com uma pessoa da equipe.',summary:String(last.content||'').slice(0,400),answers:[]});
            await toTeam().catch(e=>{if(e.status!==409)failure='O aviso de fila não foi confirmado pelo WhatsApp.'});continue;
          }
          if(lead&&capture.heard(lead,context.context))continue;
          const booking=await reception?.({isCurrent:async()=>{
            const latest=(await gateway('chat/'+session+'/'+encodeURIComponent(chat.jid))).at(-1);
            return latest?.keyId===last.keyId&&!latest.fromMe&&current()?.revision===row.revision&&!db.prepare('SELECT active FROM team_handoffs WHERE session=? AND jid=?').get(sessionId,chat.jid)?.active;
          },owner,jid:chat.jid,phoneJid:[last.remoteJid,last.senderJid].find(id=>/^\d+@s\.whatsapp\.net$/.test(id)),request:requestId,text:context.context?.at(-1)?.text||last.content});
          if(booking?.handled)continue;
          if(!profile.office)working={revision:row.revision,station:{id:row.agent}};
          const prior=profile.office&&routeFor(chat.jid,row.revision);
          const engine=profile.office&&officeDraft?officeDraft:draft;
          const contactJid=[chat.jid,last.remoteJid,last.senderJid].find(id=>/^\d{8,15}@s\.whatsapp\.net$/.test(id));
          const turnProfile={...profile,needsName:!!context.needsName,...(contactJid?{contactJid}:{})};
          const plan=lead?.agent===row.agent?capture.conversation(lead):null;
          if(plan)turnProfile.capture=plan;
          if(prior){turnProfile.previousRole=prior.role;turnProfile.previousIndex=prior.station_index}
          const answer=booking||(context.text?context:await (plan?draft:engine)(turnProfile,context.context,owner.id,undefined,{agent:row.agent,event:requestId}));
          if(answer.station?.id)working={revision:row.revision,station:{id:answer.station.id,role:answer.station.role}};
          if(plan&&answer.capture){
            if(answer.capture.stop){capture.stop(lead);continue}
            // O resultado é gravado antes do envio. Uma queda depois daqui não perde o lead quente.
            capture.result(lead,answer.capture);
          }
          const text=!answer.handoff&&promisesHandoff(answer.text)?'Você quer que eu encaminhe seu atendimento para a equipe?':fitMessage(answer.text);
          await execute({...args,op:'send',requestId,text,expectedMessageId:last.keyId,autoRevision:row.revision,station:answer.station,toTeam:answer.handoff===true});
          if(plan&&answer.capture?.presentation)capture.queuePresentation(lead);
        }catch(e){
          if(e.status===409)continue;
          if(teamStatuses.has(e.status)&&requestId){
            failure=e.message;
            try{await toTeam()}catch(sendError){if(sendError.status!==409)failure+=' O aviso de fila não foi confirmado.'}
            continue;
          }
          failure=e.status?e.message:'Não foi possível preparar a resposta automática.';
          if([401,403,429,502,503,504].includes(e.status)){retryAt=Date.now()+60000;break}
        }finally{working=null}
      }
      issue=failure;
    }catch(e){issue=e.status?e.message:'O gateway está indisponível.';retryAt=Date.now()+30000}
    finally{busy=false}
  }
  return {configure,status,tick,activeProfile,activity,responsible:jid=>routeFor(jid,current()?.revision)?.name};
}

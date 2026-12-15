import {fault,uuid} from '../lib/wa-transport.mjs';
import {captureAgent} from './capture.mjs';
import {appointments} from './appointments.mjs';
import {financialNotices} from './finance-notices.mjs';
import {receiver} from './receiver.mjs';
import {automaticAgent} from './automatic.mjs';
import {serviceRecords} from './service-records.mjs';
import {voiceService} from './voice.mjs';

export function companyChannels({db,gateway,legacySession,legacyEmail,official,officeDraft}){
  db.exec('CREATE TABLE IF NOT EXISTS company_channels (owner_id TEXT PRIMARY KEY, session TEXT UNIQUE NOT NULL, email TEXT NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS agent_channels (owner_id TEXT NOT NULL, agent TEXT NOT NULL, session TEXT UNIQUE NOT NULL, email TEXT NOT NULL, PRIMARY KEY(owner_id,agent))');
  const channels=new Map();
  function open(sessionId,email,ownerId,agent=''){
    const session=encodeURIComponent(sessionId);
    const voice=voiceService(db,sessionId);
    const automatic=automaticAgent({db,gateway,sessionId,ownerId,officeDraft,bookingProcessed:(owner,id)=>agenda.processed(owner,id),reception:args=>agenda.reception({...args,session:sessionId,channel:agent}),execute:cmd=>execute(cmd),campaign:()=>capture});
    const capture=captureAgent({db,sessionId,gateway,automatic});
    const execute=receiver({capture,db,gateway,session,sessionId,ownerEmail:email,ownerId,automatic,voice,
      official:sessionId===legacySession?official:undefined,crmIssue:()=>crm.issue()});
    const crm=serviceRecords({db,gateway,sessionId,ownerId,ownerEmail:email,voice,campaign:capture});
    const channel={execute,automatic,crm,capture};
    channels.set(sessionId,channel);
    return channel;
  }
  const legacy=open(legacySession,legacyEmail);
  for(const row of db.prepare('SELECT * FROM company_channels').all())
    open(row.session,row.email,row.owner_id);
  for(const row of db.prepare('SELECT * FROM agent_channels').all())
    open(row.session,row.email,row.owner_id,row.agent);
  async function resolve(owner,channel){
    const status=await execute({op:'status',owner,channel});
    if(status.state!=='connected')return null;
    if(channel)return db.prepare('SELECT session FROM agent_channels WHERE owner_id=? AND agent=?').get(owner.id,channel)?.session;
    if(owner.email.toLowerCase()===legacyEmail.toLowerCase())return legacySession;
    return db.prepare('SELECT session FROM company_channels WHERE owner_id=?').get(owner.id)?.session;
  }
  // Lembretes e cobranças são automáticos: a captação não pode confundi-los com uma pessoa assumindo a conversa.
  db.exec('CREATE TABLE IF NOT EXISTS system_messages(key_id TEXT PRIMARY KEY)');
  const recorded=async(...args)=>{
    const reply=await gateway(...args);
    if(reply?.key?.id)db.prepare('INSERT OR IGNORE INTO system_messages VALUES(?)').run(reply.key.id);
    return reply;
  };
  const finance=financialNotices({db,gateway:recorded,resolve});
  const agenda=appointments({db,gateway:recorded,resolve});
  async function execute(cmd){
    if(cmd.op==='health')return legacy.execute(cmd);
    const owner=cmd.owner;
    if(!uuid.test(owner?.id)||typeof owner.email!=='string'||!owner.email)throw fault(403,'Empresa inválida.');
    if(cmd.op==='personal-wa')return official.personalCommand(owner.id,cmd.action);
    if(cmd.op==='agenda-list')return agenda.list(owner);
    if(cmd.op==='agenda-configure')return agenda.configure(owner,cmd.settings);
    if(cmd.op==='agenda-change')return agenda.mutate(owner,cmd.change,cmd.jid);
    if(cmd.op==='finance-settings')return finance.settings(owner);
    if(cmd.op==='finance-configure')return finance.configure(owner,cmd.settings);
    if(cmd.op==='finance-event')return finance.receive(owner,cmd.event,cmd.source);
    if(cmd.op==='numbers'){
      return {numbers:db.prepare('SELECT agent FROM agent_channels WHERE owner_id=? ORDER BY rowid').all(owner.id).map(row=>row.agent)};
    }
    if(cmd.channel){
      if(!uuid.test(cmd.channel)||['official','metaSnapshot'].includes(cmd.op))throw fault(403,'Canal inválido.');
      if(cmd.op==='automatic'&&cmd.mode==='enable'&&cmd.agent!==cmd.channel)throw fault(409,'Este número pertence a outro Dot.');
      const session='empresa-'+owner.id.toLowerCase()+'-'+cmd.channel.toLowerCase();
      let channel=channels.get(session);
      if(!channel){
        if(cmd.op==='status')return {state:'offline',canPair:true};
        if(cmd.op==='pairing')return {state:'missing'};
        if(cmd.op==='automatic'&&cmd.mode==='status')return {enabled:false,agent:null,revision:'',host:'Servidor'};
        if(cmd.op!=='connect')throw fault(409,'Conecte o número deste Dot.');
        db.prepare('INSERT INTO agent_channels VALUES(?,?,?,?)').run(owner.id,cmd.channel,session,owner.email);
        channel=open(session,owner.email,owner.id,cmd.channel);
      }
      return channel.execute(cmd);
    }
    if(owner.email.toLowerCase()===legacyEmail.toLowerCase())return legacy.execute(cmd);
    if(['official','metaSnapshot'].includes(cmd.op))throw fault(403,'Canal administrativo restrito.');
    const sessionId='empresa-'+owner.id.toLowerCase();
    if(sessionId===legacySession)throw fault(409,'Conflito de sessão.');
    let channel=channels.get(sessionId);
    if(!channel){
      if(cmd.op==='status')return {state:'offline',canPair:true};
      if(cmd.op==='pairing')return {state:'missing'};
      if(cmd.op==='chats')return {chats:[],more:false,counts:{total:0,waiting:0,answered:0}};
      if(cmd.op==='automatic'&&cmd.mode==='status')return {enabled:false,agent:null,revision:'',host:'Servidor'};
      if(cmd.op!=='connect')throw fault(409,'Conecte o WhatsApp desta empresa.');
      db.prepare('INSERT INTO company_channels(owner_id,session,email) VALUES(?,?,?)').run(owner.id,sessionId,owner.email);
      channel=open(sessionId,owner.email,owner.id);
    }
    return channel.execute(cmd);
  }
  return {execute,agendaTick:agenda.tick,financeTick:finance.tick,tick(){return Promise.all(Array.from(channels.values(),c=>c.automatic.tick()))},
    captureTick(){return Promise.all(Array.from(channels.values(),c=>c.capture.tick()))},
    sync(){return Promise.all(Array.from(channels.values(),c=>c.crm.sync()))}};
}

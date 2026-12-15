import {DatabaseSync} from 'node:sqlite';
import {companyChannels} from './company-channels.mjs';
import {officialSupport} from './official-support.mjs';
import {supervise} from './supervision.mjs';
import {dirname,join} from 'node:path';
import {mkdirSync} from 'node:fs';
import {fault, transport} from '../lib/wa-transport.mjs';

const {WA_AKG_URL,WA_AKG_API_KEY,WA_AKG_SESSION,WA_OWNER_EMAIL,LOCALAPPDATA}=process.env;
const stateDir=process.env.ATENDA_STATE_DIR||(LOCALAPPDATA&&join(LOCALAPPDATA,'Atenda','WhatsApp-1'));
if(!WA_AKG_API_KEY||!WA_AKG_SESSION||!WA_OWNER_EMAIL||!stateDir)throw Error('Configuração do atendimento incompleta.');
const origin=new URL(WA_AKG_URL);
if(!['http://127.0.0.1:38741','http://gateway:3000'].includes(origin.origin))throw Error('O atendimento requer a rede privada do gateway da Atenda.');
const filename=join(stateDir,'atendimento.sqlite');
mkdirSync(dirname(filename),{recursive:true});
const db=new DatabaseSync(filename);
async function gateway(path,body,method=body?'POST':'GET'){
  const multipart=body instanceof FormData;
  const res=await fetch(new URL('/api/'+path,origin),{method,redirect:'error',
    headers:{'X-API-Key':WA_AKG_API_KEY,...(multipart?{}:{'Content-Type':'application/json'})},
    body:multipart?body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(multipart?60000:11000)});
  if(!res.ok)throw Object.assign(fault(502,'O WA-AKG respondeu HTTP '+res.status+'.'),{gatewayStatus:res.status});
  const payload=await res.json();
  if(payload.status===false)throw fault(502,'O WA-AKG recusou a operação.');
  return payload.data ?? payload;
}
const official=officialSupport({db,gateway,clientSession:WA_AKG_SESSION});
const officeDraft=process.env.ATENDA_OFFICE_ENGINE==='local'
  ?(await import('./office-engine.mjs')).localConnectorDraft({stateDir})
  :undefined;
const channels=companyChannels({db,gateway,legacySession:WA_AKG_SESSION,legacyEmail:WA_OWNER_EMAIL,official,officeDraft});
supervise(channels.sync,12000,'Falha ao sincronizar o atendimento.');
supervise(channels.tick,5000,'Falha ao processar os agentes de atendimento.');
supervise(channels.captureTick,5000,'Falha ao processar a captação.');
supervise(official.tick,12000,'Falha ao processar o suporte oficial.');
supervise(official.tickReminders,1000,'Falha ao processar os lembretes.');
supervise(channels.financeTick,5000,'Falha no processamento dos avisos financeiros.');
supervise(channels.agendaTick,5000,'Falha ao processar a agenda.');

const bus=transport();
bus.listen('request',async ({id,command})=>{
  let answer;
  try{answer={data:await channels.execute(command)}}catch(e){answer={status:e.status||503,error:e.status?e.message:'Gateway local indisponível.'}}
  try{await bus.send('answer',{id,...answer})}catch{/* O solicitante pode já ter expirado. */}
});
bus.channel.subscribe(status=>{if(['SUBSCRIBED','CHANNEL_ERROR','TIMED_OUT','CLOSED'].includes(status))console.log('Canal de atendimento:',status)});


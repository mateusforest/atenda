import {createHash} from 'node:crypto';
import {models,serviceRoles,customModel} from '../dist/agent-models.mjs';
import {receptionIntent} from '../dist/office-reception.mjs';
import {uuid,fault,callWindows} from './wa-transport.mjs';
import {readWorkspace} from './workspace-blob.mjs';
import {writeTeam} from './company-team.mjs';
import {settleTerms} from './seat-term.mjs';
import {lunaKey} from './luna-key.mjs';

const flows=['recepcao','venda','consultoria','suporte','equipe'];
const roles=new Set(models.map(m=>m.key));
const base='empresas/';
const active=a=>a?.licensed&&!a.paused&&!a.archived&&!models[a.model]?.premium;
const pathFor=(id,file)=>base+id+'/mesa/'+file+'.json';
function checkDraft(value){
  if(!flows.includes(value?.flow)||!value.orders||typeof value.orders!=='object'||Array.isArray(value.orders))throw fault(400,'Fluxo inválido.');
  const orders={};
  for(const [key,steps] of Object.entries(value.orders)){
    if(!flows.includes(key)||!Array.isArray(steps)||steps.length>30||!steps.length)throw fault(400,'Confira as estações da mesa.');
    orders[key]=steps.map(({role,id})=>{
      if(!roles.has(role)||(id!==''&&!uuid.test(id)))throw fault(400,'Responsável inválido.');
      return {role,id};
    });
  }
  if(!orders[value.flow])throw fault(400,'Escolha as estações do fluxo.');
  const identities={};
  for(const [key,item] of Object.entries(value.identities||{})){
    if(!(key.startsWith('agent.')&&uuid.test(key.slice(6))||key.startsWith('model.')&&roles.has(key.slice(6)))||
      typeof item?.name!=='string'||item.name.length>80||typeof item.intro!=='string'||item.intro.length>500)throw fault(400,'Apresentação inválida.');
    identities[key]={name:item.name,intro:item.intro};
  }
  if(Object.keys(identities).length>180)throw fault(400,'Limite de apresentações atingido.');
  return {flow:value.flow,orders,receptionVersion:1,identities};
}
export function prepareOffice(config,team,company={}){
  const steps=config.orders[config.flow], stations=[];
  for(const [index,step] of steps.entries()){
    const member=step.id?team.find(a=>a.id===step.id):team.find(a=>active(a)&&models[a.model]?.key===step.role);
    if(!member&&!step.id&&index>0)continue;
    if(!active(member))throw fault(409,'Escolha um Dot ativo para '+(models.find(m=>m.key===step.role)?.name||'a estação')+'.');
    const {name,goal,question,knowledge,tone,pace,handoff,greeting}=member;
    const functions=member.model===customModel?serviceRoles.filter(r=>Object.hasOwn(member.functions||{},r.key)).map(r=>({name:r.label,goal:models[r.model].goal,question:member.functions[r.key]||models[r.model].questions[0]})):[];
    const identity=config.identities?.['agent.'+member.id];
    const publicName=identity?.name||name,intro=identity?.intro?.replaceAll('{nome}',()=>publicName)||'';
    stations.push({role:step.role,id:member.id,intro,profile:{name:publicName,goal,question,knowledge,tone,pace,handoff,greeting:intro||greeting,functions}});
  }
  if(!stations.length)throw fault(409,'Escolha um Dot para a entrada da mesa.');
  return {stations,companyFacts:[company.company,company.sector,company.about,company.phone,company.website].filter(Boolean).join('\n').slice(0,2000),guidelines:(company.guidelines||'').slice(0,2000)};
}
export async function officeResource(user,method,body={},deps={}){
  const {read=readWorkspace,store=writeTeam,relay=callWindows,terms=settleTerms,key=lunaKey}=deps;
  if(!uuid.test(user.id)||!user.email_confirmed_at)throw fault(403,'Confirme o e-mail da conta.');
  const owner={id:user.id,email:user.email.toLowerCase()},path=pathFor(user.id,'rascunho');
  const doc=await read(path),rev=doc?.rev||'';
  if(method==='GET')return {draft:doc?.state||null,rev};
  if(body.rev!==rev)throw fault(409,'A mesa mudou. Reabra o escritório antes de salvar.');
  if(body.op==='save'){
    const draft=checkDraft(body.value);
    if(JSON.stringify(doc?.state)===JSON.stringify(draft))return {draft,rev};
    return {draft,rev:await store(path,draft,rev)};
  }
  if(body.op!=='publish'||!doc)throw fault(400,'Salve o rascunho antes de publicar.');
  const team=(await terms(user.id))?.state;
  if(!team||team.subscriptionEnd?.closed)throw fault(409,'A equipe precisa de uma assinatura disponível.');
  const snapshot=prepareOffice(doc.state,team.team,(await read(base+user.id+'/painel.json'))?.state.profile);
  if(!await key())throw fault(409,'Configure o Luna antes de publicar.');
  const version=createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  const immutable=pathFor(user.id,version);
  if(!await read(immutable)){
    try{await store(immutable,snapshot,'')}catch(e){if(e.status!==409||!await read(immutable))throw e;}
  }
  const status=await relay({owner,op:'automatic',mode:'status'});
  if(user.email.toLowerCase()===process.env.WA_OWNER_EMAIL?.toLowerCase()&&process.env.ATENDA_META_SEED&&(await (await import('./meta-store.mjs')).read('config'))?.data.active)throw fault(409,'A publicação da mesa requer o número principal no conector do VPS.');
  if(!status.officeSupported)throw fault(503,'Atualize o conector da empresa antes de publicar a mesa.');
  if(status.officeVersion===version&&status.officeDraft===rev)return status;
  if(body.channelRev!==status.revision)throw fault(409,'O WhatsApp mudou. Reabra o escritório.');
  if((await relay({owner,op:'status'})).state!=='connected')throw fault(409,'Conecte o WhatsApp principal antes de publicar.');
  const first=snapshot.stations[0];
  const profile={name:first.profile.name,goal:first.profile.goal,greeting:first.profile.greeting,
    handoff:[...new Set(snapshot.stations.map(s=>s.profile.handoff).filter(Boolean))].join('\n'),
    office:{version,draft:rev}};
  return relay({op:'automatic',mode:'enable',owner,revision:status.revision,agent:first.id,profile});
}
const topics=[
  ['financeiro',/\b(pix|pagamento|cartao|parcelas?|parcelar|pagar|boleto)\b/],
  ['cobranca',/\b(cobranca|vencid[oa]|segunda via|inadimplencia)\b/],
  ['pos-venda',/\b(pos venda|pos-venda|feedback|avaliacao)\b/],
  ['agendamento',/\b(agendar|agendamento|horario|marcar)\b/],
  ['reservas',/\b(reservar|reserva)\b/],['matriculas',/\b(matricula|inscricao)\b/],
  ['consultoria',/\b(consultoria|consultor|orientacao)\b/],['vendas',/\b(comprar|compra|fechar)\b/],
  ['comercial',/\b(comercial|parceria)\b/],['duvidas',/\b(duvida|pergunta)\b/]
];
export function routeStation(stations,text,previous){
  const normalized=String(text||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
  const role=topics.find(([,p])=>p.test(normalized))?.[0]||receptionIntent(normalized);
  if(role!=='unclear'&&role!=='both')return stations.find(s=>s.role===role)||stations[0];
  return stations.find(s=>s.role===previous)||stations[0];
}
export async function officeReply(owner,profile,history,reply,{read=readWorkspace,terms=settleTerms}={}){
  if(!uuid.test(owner)||!/^[a-f0-9]{64}$/.test(profile.office.version))throw fault(403,'Mesa sem empresa válida.');
  const snapshot=(await read(pathFor(owner,profile.office.version)))?.state;
  const team=(await terms(owner))?.state;
  if(!snapshot||!team||team.subscriptionEnd?.closed)throw fault(403,'Mesa indisponível.');
  const eligible=snapshot.stations.filter(s=>team.team.some(a=>a.id===s.id&&active(a)));
  if(!eligible.length||eligible[0].id!==snapshot.stations[0].id)throw fault(403,'A recepção está indisponível.');
  const station=routeStation(eligible,history?.at(-1)?.text,profile.previousRole);
  const answer=await reply({...station.profile,companyFacts:snapshot.companyFacts,guidelines:snapshot.guidelines,needsName:profile.needsName},history);
  const text=station.intro&&profile.previousRole!==station.role&&!answer.text.startsWith(station.intro)?station.intro+' '+answer.text:answer.text;
  return {...answer,text,station:{role:station.role,name:station.profile.name}};
}

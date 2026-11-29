import {readWorkspace} from './workspace-blob.mjs';
import {writeTeam} from './company-team.mjs';
import {fault,uuid} from './wa-transport.mjs';

export async function setSignupType(id,type){
  if(!uuid.test(id)||!['personal','company'].includes(type))throw fault(400,'Tipo de conta inválido.');
  try{await writeTeam('pessoas/'+id+'/tipo.json',{type},'')}catch(e){if(e.status!==409)throw e}
}
const knownTypes=new Map();
export async function accountType(user,{read=readWorkspace,store=writeTeam}={}){
  const shared=read===readWorkspace&&store===writeTeam;
  if(!uuid.test(user?.id)||!user.email_confirmed_at)throw fault(403,'Confirme o e-mail da conta.');
  if(shared&&knownTypes.has(user.id))return knownTypes.get(user.id);
  const path='pessoas/'+user.id+'/tipo.json';
  const existing=await read(path);
  if(existing){
    if(!['company','personal'].includes(existing.state.type))throw fault(503,'Tipo de conta indisponível.');
    if(shared){
      if(knownTypes.size>=1000)knownTypes.delete(knownTypes.keys().next().value);
      knownTypes.set(user.id,existing.state.type);
    }
    return existing.state.type;
  }
  const signup=user.user_metadata?.atenda_spaces;
  let type=signup?.space==='personal'?'personal':'company';
  // An old preference selected the landing page. Preserve an established company's access.
  const prefix='empresas/'+user.id+'/';
  const pref=(await read('pessoas/'+user.id+'/espacos.json'))?.state;
  if(!signup&&pref?.space==='personal')type='personal';
  if(type==='personal'){
    const docs=await Promise.all(['painel.json','agentes.json','rotinas.json','acesso-interno.json'].map(file=>read(prefix+file)));
    if(docs.some(doc=>doc?.state&&(doc.state.team?.length||doc.state.records?.length||doc.state.emails?.length||doc.state.profile?.company)))type='company';
  }
  try{await store(path,{type},'')}catch(e){if(e.status!==409)throw e;const winner=await read(path);if(!winner)throw e;return winner.state.type}
  return type;
}
export async function requireCompany(user,deps){
  if(await accountType(user,deps)!=='company')throw fault(403,'Esta função pertence a uma conta Empresa.');
}

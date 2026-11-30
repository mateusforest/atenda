import {readWorkspace} from './workspace-blob.mjs';
import {writeTeam} from './company-team.mjs';
import {uuid,fault} from './wa-transport.mjs';

import {accountType} from './account-type.mjs';

const kinds={personal:['event','expense'],internal:['meeting','marketing','accounting']};
export function preferences(value={}){
  const space=value?.space==='personal'?'personal':'company';
  const customer=value?.customer!==false,internal=value?.internal!==false;
  if(!customer&&!internal)throw fault(400,'Selecione ao menos uma área da empresa.');
  return {space,customer,internal};
}
function record(value,scope){
  if(!uuid.test(value?.id)||!kinds[scope].includes(value.kind)||typeof value.title!=='string'||!value.title.trim()||value.title.length>180||!Number.isSafeInteger(value.created)||value.created<0)
    throw fault(400,'Registro inválido para este espaço.');
  const row={id:value.id,kind:value.kind,title:value.title.trim(),created:value.created,done:value.done===true};
  if(value.kind==='expense'){
    if(!Number.isFinite(value.amount)||value.amount<=0||!Number.isSafeInteger(Math.round(value.amount*100)))throw fault(400,'Valor inválido.');
    row.amount=value.amount;
  }
  if(['event','meeting'].includes(value.kind)){
    if(typeof value.date!=='string'||value.date.length>40||!Number.isFinite(Date.parse(value.date)))throw fault(400,'Data inválida.');
    row.date=value.date;
  }
  if(value.kind==='marketing'){
    for(const [key,max] of Object.entries({responsible:120,channel:80,nextAction:500})){
      const field=value[key]??'';
      if(typeof field!=='string'||field.length>max)throw fault(400,'Confira os detalhes da campanha.');
      row[key]=field.trim();
    }
    const date=value.plannedDate||'';
    if(date&&(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date))throw fault(400,'Data da campanha inválida.');
    row.plannedDate=date;
    if(value.publicTitle!==undefined){
      if(typeof value.publicTitle!=='string'||value.publicTitle.length>120)throw fault(400,'Confira o título público.');
      if(value.publicTitle.trim())row.publicTitle=value.publicTitle.trim();
    }
  }
  return row;
}
export async function spaceResource(user,scope,method,body={},companyId=user.id,{read=readWorkspace,store=writeTeam}={}){
  if(!uuid.test(user.id)||!user.email_confirmed_at)throw fault(403,'Confirme o e-mail da conta.');
  if(!uuid.test(companyId)||!['preferences','members','internal','personal','directory','legacy-personal','marketing-integrations'].includes(scope))throw fault(400,'Espaço inválido.');
  if(!['GET','POST'].includes(method))throw fault(405,'Método inválido.');
  const own=companyId===user.id;
  const company='empresas/'+companyId+'/';
  const directory='pessoas/'+user.id+'/empresas-internas.json';
  if(scope==='directory'){
    const saved=await read(directory),ids=saved?.state.ids||[];
    const canVisit=async id=>{
      const grant=await read('empresas/'+id+'/acesso-interno.json');
      return !!grant?.state.emails.includes(user.email.toLowerCase())&&(await read('pessoas/'+id+'/espacos.json'))?.state.internal!==false;
    };
    if(method==='GET'){
      const companies=await Promise.all(ids.map(async id=>{
        if(!await canVisit(id))return null;
        const profile=(await read('empresas/'+id+'/painel.json'))?.state.profile;
        return {id,name:profile?.company||'Empresa convidante'};
      }));
      return {companies:companies.filter(Boolean)};
    }
    if(own||!await canVisit(companyId))throw fault(403,'Acesso indisponível.');
    if(!ids.includes(companyId)){
      if(ids.length>=50)throw fault(400,'Limite de empresas vinculadas atingido.');
      await store(directory,{ids:[...ids,companyId]},saved?.rev||'');
    }
    return {accepted:true};
  }
  let allowed=kinds[scope],canEdit=true,type;
  if(own){
    type=await accountType(user,{read,store});
    if(scope==='legacy-personal'){
      if(method!=='GET'||type!=='company')throw fault(403,'Arquivo indisponível.');
      return {records:(await read('pessoas/'+user.id+'/registros.json'))?.state.records||[]};
    }
    if(scope==='personal'&&type!=='personal'||['internal','members','marketing-integrations'].includes(scope)&&type!=='company')throw fault(403,'Área indisponível para este tipo de conta.');
    if(['internal','marketing-integrations'].includes(scope)&&(await read('pessoas/'+user.id+'/espacos.json'))?.state.internal===false)throw fault(403,'Rotinas da equipe desativadas.');
  }else{
    if(scope!=='internal')throw fault(403,'Esta área é privada.');
    const grants=(await read(company+'acesso-interno.json'))?.state;
    const members=grants?.emails||[];
    const limits=grants?.permissions?.[user.email.toLowerCase()];
    allowed=limits?limits.kinds:kinds.internal;
    canEdit=limits?limits.edit===true:true;
    if(!members.includes(user.email.toLowerCase()))throw fault(403,'Seu e-mail não tem acesso às rotinas desta empresa.');
    const prefs=(await read('pessoas/'+companyId+'/espacos.json'))?.state;
    if(prefs?.internal===false)throw fault(403,'Rotinas internas desativadas.');
  }
  if(scope==='marketing-integrations'){
    const {marketingIntegrations}=await import('./marketing-integrations.mjs');
    return marketingIntegrations(companyId,method,body,{read,store});
  }
  const path=scope==='members'?company+'acesso-interno.json':scope==='internal'?company+'rotinas.json':
    'pessoas/'+user.id+'/'+(scope==='personal'?'registros':'espacos')+'.json';
  const empty=scope==='preferences'?preferences(user.user_metadata?.atenda_spaces):scope==='members'?{emails:[]}:{records:[]};
  const doc=await read(path),state=doc?.state||empty,rev=doc?.rev||'';
  function visible(value,revision){
    if(scope==='preferences')return {state:{...value,space:type},rev:revision};
    if(scope==='internal')return {state:{records:value.records.filter(r=>allowed.includes(r.kind))},rev:revision,allowed,canEdit};
    return {state:value,rev:revision};
  }
  if(method==='GET'){
    const result=visible(state,rev);
    if(scope==='preferences'&&type==='company')result.hasArchive=!!(await read('pessoas/'+user.id+'/registros.json'))?.state.records?.length;
    return result;
  }
  if(!canEdit)throw fault(403,'Seu acesso permite apenas consultar esta área.');
  if(method!=='POST')throw fault(405,'Método inválido.');
  if(body.rev!==rev)throw fault(409,'O espaço mudou. Atualize para continuar.');
  let next;
  if(scope==='preferences'){
    if(body.value?.space!==type)throw fault(409,'Cada conta tem um único tipo. Conecte outra conta para mudar.');
    next=preferences({...body.value,space:type});
  }
  else if(scope==='members'){
    const email=String(body.email||'').trim().toLowerCase();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!['allow','remove'].includes(body.op))throw fault(400,'Confira o e-mail.');
    const emails=new Set(state.emails);
    if(body.op==='allow')emails.add(email);else emails.delete(email);
    if(emails.size>150)throw fault(400,'Limite de membros atingido.');
    const permissions={...state.permissions};
    if(body.op==='allow'){
      const list=body.kinds;
      if(!Array.isArray(list)||!list.length||list.some(k=>!kinds.internal.includes(k))||typeof body.edit!=='boolean')throw fault(400,'Selecione as áreas e o nível de acesso.');
      permissions[email]={kinds:[...new Set(list)],edit:body.edit};
    }else delete permissions[email];
    next={emails:[...emails],permissions};
  }else{
    const items=new Map(state.records.map(r=>[r.id,r]));
    const permit=kind=>{if(!allowed.includes(kind))throw fault(403,'Você não tem acesso a esta área.')};
    if(body.op==='edit'){
      const prior=items.get(body.id);
      if(!prior||prior.kind!=='marketing')throw fault(404,'Campanha indisponível.');
      permit(prior.kind);
      items.set(prior.id,record({publicTitle:prior.publicTitle,...body.value,id:prior.id,kind:prior.kind,created:prior.created,done:prior.done},scope));
    }else if(body.op==='complete'){
      if(!items.has(body.id))throw fault(404,'Registro indisponível.');
      permit(items.get(body.id).kind);
      items.set(body.id,{...items.get(body.id),done:true});
    }else if(body.op==='append'&&Array.isArray(body.rows)&&body.rows.length<=100){
      for(const value of body.rows){const row=record(value,scope);permit(row.kind);if(!items.has(row.id))items.set(row.id,row);}
    }else throw fault(400,'Operação inválida.');
    if(items.size>5000)throw fault(400,'O espaço atingiu o limite de registros.');
    next={records:[...items.values()]};
  }
  return visible(next,await store(path,next,rev));
}

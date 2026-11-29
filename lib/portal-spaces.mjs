import {readWorkspace} from './workspace-blob.mjs';
import {writeTeam} from './company-team.mjs';
import {uuid,fault} from './wa-transport.mjs';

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
  return row;
}
export async function spaceResource(user,scope,method,body={},companyId=user.id,{read=readWorkspace,store=writeTeam}={}){
  if(!uuid.test(user.id)||!user.email_confirmed_at)throw fault(403,'Confirme o e-mail da conta.');
  if(!uuid.test(companyId)||!['preferences','members','internal','personal','directory'].includes(scope))throw fault(400,'Espaço inválido.');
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
  if(!own){
    if(scope!=='internal')throw fault(403,'Esta área é privada.');
    const members=(await read(company+'acesso-interno.json'))?.state.emails||[];
    if(!members.includes(user.email.toLowerCase()))throw fault(403,'Seu e-mail não tem acesso às rotinas desta empresa.');
    const prefs=(await read('pessoas/'+companyId+'/espacos.json'))?.state;
    if(prefs?.internal===false)throw fault(403,'Rotinas internas desativadas.');
  }
  const path=scope==='members'?company+'acesso-interno.json':scope==='internal'?company+'rotinas.json':
    'pessoas/'+user.id+'/'+(scope==='personal'?'registros':'espacos')+'.json';
  const empty=scope==='preferences'?preferences(user.user_metadata?.atenda_spaces):scope==='members'?{emails:[]}:{records:[]};
  const doc=await read(path),state=doc?.state||empty,rev=doc?.rev||'';
  if(method==='GET')return {state,rev};
  if(method!=='POST')throw fault(405,'Método inválido.');
  if(body.rev!==rev)throw fault(409,'O espaço mudou. Atualize para continuar.');
  let next;
  if(scope==='preferences')next=preferences(body.value);
  else if(scope==='members'){
    const email=String(body.email||'').trim().toLowerCase();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!['allow','remove'].includes(body.op))throw fault(400,'Confira o e-mail.');
    const emails=new Set(state.emails);
    if(body.op==='allow')emails.add(email);else emails.delete(email);
    if(emails.size>150)throw fault(400,'Limite de membros atingido.');
    next={emails:[...emails]};
  }else{
    const items=new Map(state.records.map(r=>[r.id,r]));
    if(body.op==='complete'){
      if(!items.has(body.id))throw fault(404,'Registro indisponível.');
      items.set(body.id,{...items.get(body.id),done:true});
    }else if(body.op==='append'&&Array.isArray(body.rows)&&body.rows.length<=100){
      for(const value of body.rows){const row=record(value,scope);if(!items.has(row.id))items.set(row.id,row);}
    }else throw fault(400,'Operação inválida.');
    if(items.size>5000)throw fault(400,'O espaço atingiu o limite de registros.');
    next={records:[...items.values()]};
  }
  return {state:next,rev:await store(path,next,rev)};
}

import {randomUUID} from 'node:crypto';
import {capturePhone} from './capture-access.mjs';
import {readWorkspace} from './workspace-blob.mjs';
import {writeTeam} from './company-team.mjs';
import {fault,uuid} from './wa-transport.mjs';

const clean=(value,max)=>typeof value==='string'&&value.length<=max?value.trim():'';
const consentText=company=>'Autorizo '+company+' a enviar mensagens comerciais para o WhatsApp informado.';

export async function receiveLeads(owner,rows,source,{read=readWorkspace,store=writeTeam}={}){
  if(!uuid.test(owner)||!Array.isArray(rows)||!rows.length||rows.length>100)throw fault(400,'Envie de 1 a 100 contatos por vez.');
  const contacts=rows.map((row,i)=>{
    const name=clean(row?.name,160),phone=capturePhone(row?.phone);
    if(!name||!phone||typeof row.consent!=='boolean')throw fault(400,'Confira o nome, telefone com código do país e autorização da linha '+(i+1)+'.');
    return {name,phone,consent:row.consent,interest:clean(row.interest,400)};
  });
  const path='empresas/'+owner+'/painel.json',at=new Date().toISOString(),date=at.slice(0,10);
  for(let attempt=0;attempt<4;attempt++){
    const doc=await read(path),state=doc?.state||{records:[],sections:[],profile:{},connections:[]};
    const existing=new Map(state.records.filter(r=>['clients','leads'].includes(r.section)).map(r=>[capturePhone(r.contact),r]));
    let added=0,updated=0;
    for(const contact of contacts){
      const prior=existing.get(contact.phone);
      if(prior){
        // A form can supply the permission missing from a previously imported lead.
        const newInterest=source.campaign&&(prior.captureConsent?.statement!==source.statement||
          prior.leadSource?.campaign!==source.campaign||prior.leadInterest!==contact.interest);
        if(contact.consent&&prior.section==='leads'&&(prior.captureConsent?.phone!==contact.phone||newInterest)){
          prior.captureConsent={phone:contact.phone,at,source:source.kind,...(source.statement?{statement:source.statement}:{})};
          if(source.campaign){prior.leadSource=source;prior.leadInterest=contact.interest}
          prior.updatedAt=at;updated++;
        }
        continue;
      }
      if(state.records.length>=2000)throw fault(409,'O painel atingiu o limite de registros.');
      if(source.campaign&&state.records.filter(r=>r.leadSource?.campaign===source.campaign&&r.createdAt?.startsWith(date)).length>=100)
        throw fault(429,'O formulário atingiu o limite diário. Tente novamente amanhã.');
      const row={id:randomUUID(),section:'leads',status:'Novo',name:contact.name,contact:'+'+contact.phone,date,createdAt:at,updatedAt:at,
        leadSource:source,leadInterest:contact.interest};
      if(contact.consent)row.captureConsent={phone:contact.phone,at,source:source.kind,...(source.statement?{statement:source.statement}:{})};
      state.records.unshift(row);existing.set(contact.phone,row);added++;
    }
    if(added||updated){
      try{await store(path,state,doc?.rev||'')}
      catch(e){if(e.status===409&&attempt<3)continue;throw e}
    }
    return {added,updated,existing:contacts.length-added-updated};
  }
}

export async function salesContext(owner,jid,read=readWorkspace){
  if(!uuid.test(owner)||typeof jid!=='string'||!/^\d{8,15}@s\.whatsapp\.net$/.test(jid))return;
  const phone=jid.split('@')[0];
  const doc=await read('empresas/'+owner+'/painel.json');
  const lead=doc?.state.records?.find(r=>r.section==='leads'&&r.captureConsent?.phone===phone&&capturePhone(r.contact)===phone);
  if(lead?.leadSource?.campaign)return {campanha:clean(lead.leadSource.title,120),interesse:clean(lead.leadInterest,400)};
}

export async function campaignForm(owner,id,method,body,{read=readWorkspace,store=writeTeam}={}){
  if(!uuid.test(owner)||!uuid.test(id))throw fault(404,'Formulário indisponível.');
  const campaign=(await read('empresas/'+owner+'/rotinas.json'))?.state.records?.find(r=>r.kind==='marketing'&&r.id===id&&!r.done&&r.publicTitle);
  if(!campaign)throw fault(404,'Esta campanha encerrou ou o formulário está fechado.');
  const company=(await read('empresas/'+owner+'/painel.json'))?.state.profile?.company;
  if(!company)throw fault(409,'Cadastre o nome da empresa no painel para abrir o formulário.');
  const statement=consentText(company);
  if(method==='GET')return {title:campaign.publicTitle,company,statement};
  if(method!=='POST')throw fault(405,'Método inválido.');
  if(body?.consent!==true||body.statement!==statement)throw fault(400,'Confira a autorização para contato pelo WhatsApp.');
  await receiveLeads(owner,[body],{kind:'formulario',campaign:id,title:campaign.publicTitle,statement},{read,store});
  return {received:true};
}

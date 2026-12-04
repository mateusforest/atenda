import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {campaignForm,receiveLeads,salesContext} from '../lib/lead-intake.mjs';
import {parseContacts} from '../dist/lead-import.mjs';
import {conversationInput,formatAgentProfile} from '../lib/agent-profile.mjs';

test('formulário de campanha e lista convergem no painel da empresa com autorização por número',async()=>{
  const owner=randomUUID(),campaign=randomUUID(),other=randomUUID(),campaignRow={id:campaign,kind:'marketing',publicTitle:'Imóveis em Vacaria',title:'Título interno'};
  const path='empresas/'+owner+'/painel.json',data=new Map([[path,{profile:{company:'Empresa A'},records:[],connections:[{secret:'segredo-de-teste'}]}],
    ['empresas/'+owner+'/rotinas.json',{records:[campaignRow]}]]);
  let writes=0,conflict=true;
  const storage={read:async p=>data.has(p)?{state:structuredClone(data.get(p)),rev:writes}:null,
    store:async(p,state)=>{assert.equal(p,path);if(conflict){conflict=false;throw Object.assign(Error(),{status:409})}data.set(p,state);writes++}};
  const info=await campaignForm(owner,campaign,'GET',null,storage);
  assert.deepEqual(Object.keys(info).sort(),['company','statement','title']);
  await assert.rejects(campaignForm(other,campaign,'GET',null,storage),{status:404});
  const lead={name:'Ana',phone:'+55 (11) 91234-5678',interest:'Duas suítes',consent:false};
  const form=(body)=>campaignForm(owner,campaign,'POST',body,storage);
  await assert.rejects(form(lead),{status:400});
  assert.deepEqual(await receiveLeads(owner,[lead,lead],{kind:'importacao'},storage),{added:1,updated:0,existing:1});
  assert.equal(data.get(path).records[0].captureConsent,undefined);
  const body={...lead,consent:true,statement:info.statement};
  await form(body);const count=writes;await form(body);assert.equal(writes,count);
  assert.equal(data.get(path).records.length,1);const saved=data.get(path).records[0];
  assert.equal(saved.status,'Novo');assert.equal(saved.captureConsent.phone,'5511912345678');
  assert.equal(saved.captureConsent.statement,info.statement);assert.equal(saved.leadSource.campaign,campaign);
  const jid=saved.captureConsent.phone+'@s.whatsapp.net';
  assert.equal(await salesContext(other,jid,storage.read),undefined);
  const context=await salesContext(owner,jid,storage.read);
  const [submitted]=conversationInput({leadContext:context},[]);
  assert.equal(submitted.role,'user');assert.match(submitted.content,/Duas suítes/);
  assert.doesNotMatch(formatAgentProfile({leadContext:context}),/Duas suítes/);
  assert.equal(await salesContext(owner,'123@lid',storage.read),undefined);
  campaignRow.done=true;
  await assert.rejects(form(body),{status:404});
});

test('CSV e vCard preservam os números sem inferir consentimento',()=>{
  assert.deepEqual(parseContacts('nome,telefone\r\n"Ana, Maria",+5511912345678'),[{name:'Ana, Maria',phone:'+5511912345678'}]);
  assert.deepEqual(parseContacts('nome;telefone\nAna;+5511912345678'),[{name:'Ana',phone:'+5511912345678'}]);
  assert.deepEqual(parseContacts('BEGIN:VCARD\r\nFN:Ana\r\nTEL;TYPE=CELL:tel:+5511912345678\r\nEND:VCARD',true),[{name:'Ana',phone:'+5511912345678'}]);
  assert.throws(()=>parseContacts('nome,telefone\n"Ana,123'),/aspas/);
});

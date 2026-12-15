import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {campaignForm,receiveLeads,salesContext} from '../lib/lead-intake.mjs';
import {deflateRawSync} from 'node:zlib';
import {decodeText,detectColumns,parseCsv,parseVcard,pickContacts,readContactFile,reviewContacts} from '../dist/lead-import.mjs';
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
  assert.deepEqual(await receiveLeads(owner,[lead,lead],{kind:'importacao'},storage),{added:1,updated:0,existing:1,blocked:0});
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

const contacts=rows=>reviewContacts(pickContacts(rows,detectColumns(rows)));
test('planilhas reais: outras colunas, separadores, acentos do Excel e lista sem título',()=>{
  const real=contacts(parseCsv('Data;Cliente;E-mail;Celular;Interesse;Corretor\r\n01/12;"Souza; Ana";ana@example.test;(11) 99876-5432;Casa;Beto\r\n02/12;Bia;;11 98765-4321 / 11 3333-4444;;Beto\r\n03/12;Ana de novo;;+55 11 99876-5432;;\r\n04/12;Caio;;123;;\r\n05/12;;;11 97777-6666;;'));
  assert.deepEqual(real.valid,[{name:'Souza; Ana',phone:'+5511998765432',interest:'Casa'},{name:'Bia',phone:'+5511987654321'}]);
  assert.equal(real.repeated.length,1);
  assert.deepEqual(real.invalid.map(r=>[r.line,r.reason]),[[5,'telefone inválido'],[6,'sem nome']]);
  assert.equal(contacts(parseCsv('11998765432\tJoão')).valid[0].name,'João');
  assert.equal(contacts(parseCsv('nome,telefone\n"Ana, Maria",+5511912345678')).valid[0].name,'Ana, Maria');
  assert.equal(decodeText(Uint8Array.from([0x4a,0x6f,0xe3,0x6f])),'João');
  assert.deepEqual(parseVcard('BEGIN:VCARD\r\nFN:Ana\r\nTEL;TYPE=CELL:tel:+5511912345678\r\nEND:VCARD'),[{name:'Ana',phone:'+5511912345678'}]);
  assert.throws(()=>parseCsv('nome,telefone\n"Ana,123'),/aspas/);
});

function zip(files){
  const parts=[],central=[];let at=0;
  for(const [name,text] of Object.entries(files)){
    const data=deflateRawSync(text),title=Buffer.from(name),local=Buffer.alloc(30),entry=Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(8,8);local.writeUInt16LE(title.length,26);
    entry.writeUInt32LE(0x02014b50,0);entry.writeUInt16LE(8,10);entry.writeUInt32LE(data.length,20);entry.writeUInt16LE(title.length,28);entry.writeUInt32LE(at,42);
    parts.push(local,title,data);central.push(entry,title);at+=30+title.length+data.length;
  }
  const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(Object.keys(files).length,10);end.writeUInt32LE(at,16);
  return Buffer.concat([...parts,...central,end]);
}
test('XLSX é lido sem biblioteca, com textos compartilhados, células vazias e telefone gravado como número',async()=>{
  const file=new File([zip({
    'xl/workbook.xml':'<workbook><sheets><sheet name="Leads" sheetId="1" r:id="rId7"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="rId7" Type="t" Target="worksheets/sheet3.xml"/></Relationships>',
    'xl/sharedStrings.xml':'<sst><si><t>Nome</t></si><si><t>WhatsApp</t></si><si><r><t>Ana &amp; </t></r><r><t>Beto</t></r></si></sst>',
    'xl/worksheets/sheet3.xml':'<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" s="1"/><c r="C2"><v>5.511998765432E12</v></c></row></sheetData></worksheet>'
  })],'leads.xlsx');
  const {rows}=await readContactFile(file);
  assert.deepEqual(contacts(rows).valid,[{name:'Ana & Beto',phone:'+5511998765432'}]);
  await assert.rejects(readContactFile(new File([Buffer.from([0x50,0x4b,3,4,0,0])],'x.xlsx')),/danificada/);
  await assert.rejects(readContactFile(new File([Buffer.from([0xd0,0xcf,0x11,0xe0])],'x.xls')),/antigo/);
});

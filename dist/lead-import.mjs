import {captureMaximum,fold,importStatement,normalizePhone,phoneKey} from './capture-rules.mjs';

const maxFile=5*1024*1024,maxSheet=40*1024*1024;

export function parseCsv(text){
  const data=text.replace(/^﻿/,'').replace(/\r\n?/g,'\n').replace(/\n+$/,'');
  const first=data.split('\n')[0].replace(/"[^"]*"/g,'');
  const delimiter=[';','\t',','].map(mark=>[mark,first.split(mark).length]).sort((a,b)=>b[1]-a[1])[0][0];
  const lines=[];let row=[],field='',quoted=false;
  for(let i=0;i<data.length;i++){
    const c=data[i];
    if(c==='"'&&(quoted||!field.trim())){
      if(quoted&&data[i+1]==='"'){field+='"';i++}else quoted=!quoted;
    }else if(!quoted&&c===delimiter){row.push(field.trim());field=''}
    else if(!quoted&&c==='\n'){row.push(field.trim());lines.push(row);row=[];field=''}
    else field+=c;
  }
  if(quoted)throw Error('Há aspas abertas no CSV.');
  row.push(field.trim());lines.push(row);
  return lines.filter(r=>r.some(Boolean));
}
export function parseVcard(text){
  const cards=text.replace(/\r?\n[ \t]/g,'').match(/BEGIN:VCARD[\s\S]*?END:VCARD/gi)||[];
  return cards.flatMap(card=>{
    const lines=card.split(/\r?\n/);
    const name=(lines.find(l=>/^(?:item\d+\.)?FN[;:]/i.test(l))||'').replace(/^[^:]*:/,'').replace(/\\([,;\\])/g,'$1');
    return lines.filter(l=>/^(?:item\d+\.)?TEL[;:]/i.test(l)).map(l=>({name,phone:l.replace(/^[^:]*:(?:tel:)?/i,'')}));
  });
}
// Planilhas brasileiras do Excel costumam sair em Windows-1252.
export function decodeText(bytes){
  if(bytes[0]===0xff&&bytes[1]===0xfe)return new TextDecoder('utf-16le').decode(bytes);
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{return new TextDecoder('windows-1252').decode(bytes)}
}

// Um .xlsx é um zip com XML. O navegador já descompacta, então a leitura não precisa de biblioteca.
async function unzip(bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),broken=()=>Error('A planilha está danificada ou protegida por senha. Salve como CSV e tente novamente.');
  let end=bytes.length-22;
  while(end>=0&&view.getUint32(end,true)!==0x06054b50)end--;
  if(end<0)throw broken();
  const files=new Map();let at=view.getUint32(end+16,true);
  for(let i=view.getUint16(end+10,true);i>0;i--){
    if(at+46>bytes.length||view.getUint32(at,true)!==0x02014b50)throw broken();
    const nameSize=view.getUint16(at+28,true),name=new TextDecoder().decode(bytes.subarray(at+46,at+46+nameSize));
    files.set(name,{method:view.getUint16(at+10,true),size:view.getUint32(at+20,true),start:view.getUint32(at+42,true)});
    at+=46+nameSize+view.getUint16(at+30,true)+view.getUint16(at+32,true);
  }
  return async name=>{
    const entry=files.get(name);if(!entry)return '';
    if(entry.start+30>bytes.length)throw broken();
    const start=entry.start+30+view.getUint16(entry.start+26,true)+view.getUint16(entry.start+28,true),data=bytes.subarray(start,start+entry.size);
    if(entry.method===0)return new TextDecoder().decode(data);
    if(entry.method!==8)throw broken();
    const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(),decoder=new TextDecoder();
    let text='',total=0;
    for(;;){
      const {done,value}=await reader.read().catch(()=>{throw broken()});
      if(done)return text+decoder.decode();
      total+=value.length;
      if(total>maxSheet){await reader.cancel();throw Error('A planilha é grande demais. Deixe só as colunas de nome e telefone.')}
      text+=decoder.decode(value,{stream:true});
    }
  };
}
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
const decodeXml=text=>text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi,(all,hex,dec,name)=>hex?String.fromCodePoint(parseInt(hex,16)):dec?String.fromCodePoint(Number(dec)):entities[name]??all);
const texts=xml=>decodeXml([...xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g,'').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(m=>m[1]).join(''));
const columnOf=ref=>[...ref].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1;
export async function parseXlsx(bytes){
  const read=await unzip(bytes);
  const shared=[...(await read('xl/sharedStrings.xml')).matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g)].map(m=>texts(m[1]));
  const links=new Map([...(await read('xl/_rels/workbook.xml.rels')).matchAll(/<(?:\w+:)?Relationship\b[^>]*>/g)].map(m=>[/\bId="([^"]+)"/.exec(m[0])?.[1],/\bTarget="([^"]+)"/.exec(m[0])?.[1]]));
  const sheets=[...(await read('xl/workbook.xml')).matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)].map(m=>links.get(/\br:id="([^"]+)"/.exec(m[0])?.[1])).filter(Boolean);
  for(const target of sheets.length?sheets:['worksheets/sheet1.xml']){
    const xml=await read(target.startsWith('/')?target.slice(1):'xl/'+target),rows=[];
    for(const row of xml.matchAll(/<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g)){
      const cells=[];let next=0;
      for(const cell of row[1].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)){
        const ref=/\br="([A-Z]+)\d+"/.exec(cell[1])?.[1],type=/\bt="(\w+)"/.exec(cell[1])?.[1],body=cell[2]||'';
        const index=ref?columnOf(ref):next;next=index+1;
        if(index>200)continue;
        const raw=/<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1]??'';
        // O valor gravado tem todos os dígitos, mesmo quando a tela do Excel mostra 5,51E+12.
        cells[index]=(type==='s'?shared[Number(raw)]??'':type==='inlineStr'?texts(body):type==='str'||type==='e'?decodeXml(raw):raw&&Number.isFinite(Number(raw))?String(Number(raw)):raw).trim();
      }
      const line=Array.from(cells,cell=>cell||'');
      if(line.some(Boolean))rows.push(line);
    }
    if(rows.length)return rows;
  }
  return [];
}

const phonesIn=cell=>{
  const whole=normalizePhone(cell);
  if(whole)return whole;
  return String(cell||'').split(/[/;,|]| ou | e /).map(normalizePhone).find(Boolean)||'';
};
const headers={
  name:/^(?:nome(?: completo)?|nome do (?:cliente|lead|contato)|cliente|lead|contato|name|full name|first name|primeiro nome)$/,
  phone:/whats|celular|telefone|\bfone\b|\btel\b|phone|movel|mobile|numero/,
  interest:/interesse|observac|produto|imovel|procura|interest/
};
// Sugere as colunas pelo título e pelo conteúdo. A pessoa confirma ou troca na tela.
export function detectColumns(rows){
  const width=Math.max(0,...rows.slice(0,200).map(r=>r.length)),sample=rows.slice(0,200),titles=Array.from({length:width},(_,i)=>fold(rows[0]?.[i]));
  const hasHeader=!rows[0]?.some(cell=>phonesIn(cell))&&titles.some(t=>headers.name.test(t)||headers.phone.test(t));
  const body=hasHeader?sample.slice(1):sample;
  const score=(i,test)=>body.filter(r=>test(r[i]||'')).length;
  const numbers=titles.map((title,i)=>({i,score:score(i,phonesIn)+(hasHeader&&headers.phone.test(title)?.5:0)})).sort((a,b)=>b.score-a.score)[0];
  const phone=numbers?.score>0?numbers.i:-1;
  const letters=titles.map((_,i)=>({i,score:i===phone?-1:score(i,c=>/\p{L}{2}/u.test(c)&&!/@|https?:/.test(c))})).sort((a,b)=>b.score-a.score)[0];
  const titled=hasHeader?titles.findIndex((t,i)=>i!==phone&&headers.name.test(t)):-1;
  const name=titled>=0?titled:letters?.score>0?letters.i:-1;
  return {hasHeader,phone,name,interest:hasHeader?titles.findIndex((t,i)=>i!==phone&&i!==name&&headers.interest.test(t)):-1,width};
}
export function pickContacts(rows,columns){
  return rows.slice(columns.hasHeader?1:0).map((r,i)=>({line:i+(columns.hasHeader?2:1),name:r[columns.name]||'',phone:r[columns.phone]||'',interest:r[columns.interest]||''}));
}
export function reviewContacts(list){
  const valid=[],repeated=[],invalid=[],seen=new Set();
  for(const item of list){
    const name=String(item.name||'').replace(/\p{Cc}/gu,' ').trim().slice(0,160),phone=phonesIn(item.phone);
    if(!phone){invalid.push({...item,reason:String(item.phone||'').trim()?'telefone inválido':'sem telefone'});continue}
    if(!/\p{L}/u.test(name)){invalid.push({...item,reason:'sem nome'});continue}
    const key=phoneKey(phone);
    if(seen.has(key)){repeated.push(item);continue}
    seen.add(key);valid.push({name,phone:'+'+phone,...(item.interest?{interest:String(item.interest).trim().slice(0,400)}:{})});
  }
  return {valid,repeated,invalid};
}
export async function readContactFile(file){
  if(file.size>maxFile)throw Error('O arquivo deve ter até 5 MB.');
  const bytes=new Uint8Array(await file.arrayBuffer()),name=file.name.toLowerCase();
  if(/\.v(card|cf)$/.test(name))return {contacts:parseVcard(decodeText(bytes))};
  if(bytes[0]===0xd0&&bytes[1]===0xcf)throw Error('Este é um arquivo antigo do Excel (.xls). Salve como .xlsx ou CSV e envie de novo.');
  const rows=bytes[0]===0x50&&bytes[1]===0x4b?await parseXlsx(bytes):parseCsv(decodeText(bytes));
  if(!rows.length)throw Error('A lista está vazia.');
  return {rows};
}

const el=(tag,props={},...children)=>{const node=Object.assign(document.createElement(tag),props);node.append(...children.filter(Boolean));return node};
export function openLeadImport(modal,save,back){
  modal('Importar lista de contatos',`<div id="lead-import" class="capture-form stack">
    <label class="field">Arquivo da lista<input type="file" accept=".csv,.txt,.xlsx,.vcf,.vcard"></label>
    <small>Excel (.xlsx), CSV ou contatos do celular (.vcf), com até ${captureMaximum.list.toLocaleString('pt-BR')} contatos. O número pode vir sem +55.</small>
    <details data-manual><summary>Adicionar um contato</summary><form class="stack"><label class="field">Nome<input name="name" required maxlength="160" autocomplete="off"></label><label class="field">WhatsApp com DDD<input name="phone" required type="tel" autocomplete="off"></label><button class="btn light">Adicionar à lista</button></form></details>
    <button type="button" class="btn light" data-phone hidden>Escolher no telefone</button>
    <div class="capture-columns" data-columns hidden></div>
    <section class="stack" data-review hidden aria-live="polite"></section>
    <form class="stack" data-save hidden>
      <fieldset class="stack"><legend>Autorização da lista</legend>
        <label class="field">De onde veio a autorização<input name="origin" maxlength="200" placeholder="Ex.: formulário do site, plantão de vendas"></label>
        <label class="capture-consent"><input type="checkbox" name="accepted"><span data-statement></span></label>
        <small>Sem esta declaração, os contatos ficam no painel e não recebem mensagens.</small></fieldset>
      <button class="btn" data-submit></button></form>
    <output role="status"></output><button type="button" class="link" data-back>Voltar à captação</button></div>`);
  const box=document.querySelector('#lead-import'),q=s=>box.querySelector(s),out=q('output'),form=q('[data-save]'),file=q('[type=file]');
  let table=null,columns=null,fromFile=[],manual=[],review={valid:[]};
  q('[data-statement]').textContent=importStatement;
  q('[data-back]').onclick=back;
  // Lista nova exige declaração nova.
  const resetDeclaration=()=>{form.elements.accepted.checked=false};
  function draw(){
    if(table)fromFile=columns.phone<0?[]:pickContacts(table,columns);
    review=reviewContacts([...manual,...fromFile]);
    const total=review.valid.length+review.repeated.length+review.invalid.length,area=q('[data-review]');
    area.hidden=!total&&!table;form.hidden=!review.valid.length;
    const count=(n,label)=>el('div',{},el('strong',{textContent:n.toLocaleString('pt-BR')}),el('span',{textContent:label}));
    area.replaceChildren(el('div',{className:'capture-numbers'},count(review.valid.length,'válidos'),count(review.repeated.length,'repetidos'),count(review.invalid.length,'inválidos')));
    if(table&&columns.phone<0)area.append(el('p',{textContent:'Escolha a coluna do telefone para ver os contatos.'}));
    if(review.valid.length)area.append(el('ul',{className:'capture-sample'},...review.valid.slice(0,5).map(c=>el('li',{},el('span',{textContent:c.name}),el('span',{textContent:c.phone})))));
    if(review.valid.length>5)area.append(el('small',{textContent:'e mais '+(review.valid.length-5).toLocaleString('pt-BR')+' contatos'}));
    if(review.invalid.length)area.append(el('details',{},el('summary',{textContent:'Ver inválidos'}),el('ul',{className:'capture-sample'},...review.invalid.slice(0,50).map(c=>
      el('li',{},el('span',{textContent:(c.line?'Linha '+c.line+': ':'')+(c.name||'sem nome')}),el('span',{textContent:c.reason}))))));
    const over=review.valid.length>captureMaximum.list;
    q('[data-submit]').textContent='Salvar '+review.valid.length.toLocaleString('pt-BR')+(review.valid.length===1?' contato':' contatos');
    q('[data-submit]').disabled=over;
    if(over)out.textContent='Separe a lista em partes de até '+captureMaximum.list.toLocaleString('pt-BR')+' contatos.';
  }
  function drawColumns(){
    const area=q('[data-columns]');area.hidden=!table;area.replaceChildren();
    if(!table)return;
    for(const [key,label] of [['name','Coluna do nome'],['phone','Coluna do telefone'],['interest','Coluna do interesse (opcional)']]){
      const select=el('select');select.add(new Option('Nenhuma','-1'));
      for(let i=0;i<columns.width;i++)select.add(new Option(((columns.hasHeader&&table[0][i])||'Coluna '+(i+1)).slice(0,60),String(i)));
      select.value=String(columns[key]);select.onchange=()=>{columns[key]=Number(select.value);draw()};
      area.append(el('label',{className:'field'},label,select));
    }
    const header=el('input',{type:'checkbox',checked:columns.hasHeader});header.onchange=()=>{columns.hasHeader=header.checked;drawColumns();draw()};
    area.append(el('label',{className:'capture-consent'},header,'A primeira linha tem os títulos'));
  }
  file.onchange=async()=>{
    const chosen=file.files[0];if(!chosen)return;
    out.textContent='Lendo a lista…';
    try{
      const read=await readContactFile(chosen);
      table=read.rows||null;fromFile=read.contacts||[];columns=table&&detectColumns(table);
      if(!table&&!fromFile.length)throw Error('Nenhum telefone encontrado no arquivo.');
      resetDeclaration();out.textContent='Confira a lista antes de salvar.';drawColumns();draw();
    }catch(e){out.textContent=e.message}finally{file.value=''}
  };
  const add=rows=>{manual.push(...rows);resetDeclaration();draw()};
  q('[data-manual] form').onsubmit=event=>{
    event.preventDefault();const f=event.currentTarget,row={name:f.elements.name.value,phone:f.elements.phone.value};
    if(!reviewContacts([row]).valid.length){out.textContent='Confira o nome e o telefone com DDD.';return}
    add([row]);f.reset();f.elements.name.focus();out.textContent='Contato adicionado à lista.';
  };
  if(navigator.contacts?.select){
    q('[data-phone]').hidden=false;
    q('[data-phone]').onclick=async()=>{try{add((await navigator.contacts.select(['name','tel'],{multiple:true})).flatMap(c=>(c.tel||[]).map(phone=>({phone,name:c.name?.[0]}))))}
      catch(e){if(e.name!=='AbortError')out.textContent='Use um arquivo para importar os contatos.'}};
  }
  form.onsubmit=async event=>{
    event.preventDefault();const button=q('[data-submit]'),accepted=form.elements.accepted.checked,origin=form.elements.origin.value.trim();
    if(button.disabled)return;
    if(accepted&&origin.length<3){out.textContent='Informe de onde veio a autorização desta lista.';form.elements.origin.focus();return}
    button.disabled=true;out.textContent='Salvando…';
    try{
      const result=await save({rows:review.valid,...(accepted?{declaration:{accepted,origin,statement:importStatement}}:{})});
      const line=[result.added+' adicionado(s)',result.updated+' atualizado(s)',result.existing+' já no painel',result.blocked?result.blocked+' bloqueado(s) porque pediram para sair':''].filter(Boolean).join(', ')+'.';
      table=null;columns=null;fromFile=[];manual=[];form.reset();drawColumns();draw();
      out.textContent=line+(accepted?'':' Sem a declaração, eles não entram na campanha.');
    }catch(e){out.textContent=e.message}finally{button.disabled=false}
  };
}

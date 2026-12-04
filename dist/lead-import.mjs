export function parseContacts(text,vcard=false){
  const data=text.replace(/^\uFEFF/,'').trim();
  if(vcard){
    const cards=data.replace(/\r?\n[ \t]/g,'').match(/BEGIN:VCARD[\s\S]*?END:VCARD/gi)||[];
    return cards.flatMap(card=>{
      const lines=card.split(/\r?\n/);
      const name=(lines.find(l=>/^(?:item\d+\.)?FN[;:]/i.test(l))||'').replace(/^[^:]*:/,'').replace(/\\([,;\\])/g,'$1');
      return lines.filter(l=>/^(?:item\d+\.)?TEL[;:]/i.test(l)).map(l=>({name,phone:l.replace(/^[^:]*:(?:tel:)?/i,'')}));
    });
  }
  const delimiter=data.split(/\r?\n/)[0].includes(';')?';':',';
  const lines=[];let row=[],field='',quoted=false;
  for(let i=0;i<data.length;i++){
    const c=data[i];
    if(c==='"'){
      if(quoted&&data[i+1]==='"'){field+='"';i++}else quoted=!quoted;
    }else if(!quoted&&c===delimiter){row.push(field.trim());field=''}
    else if(!quoted&&c==='\n'){row.push(field.trim());lines.push(row);row=[];field=''}
    else field+=c;
  }
  if(quoted)throw Error('Há aspas abertas no CSV.');
  row.push(field.trim());lines.push(row);
  if(lines[0].map(v=>v.toLowerCase()).join(',')!=='nome,telefone')throw Error('Use as colunas nome e telefone no CSV.');
  return lines.slice(1).filter(r=>r.some(Boolean)).map(r=>{
    if(r.length!==2)throw Error('Cada linha precisa de nome e telefone.');
    return {name:r[0],phone:r[1]};
  });
}

export function openLeadImport(modal,save,back){
  modal('Adicionar leads','<div id="lead-import" class="stack"><label class="field">Importar contatos<input type="file" accept=".csv,.vcf,.vcard"></label><small>CSV com as colunas nome e telefone ou contatos vCard (.vcf). Até 100 números por vez.</small><div class="actions"><button class="btn light" data-manual>Adicionar uma linha</button><button class="btn light" data-phone hidden>Escolher no telefone</button></div><form class="stack"><div class="stack" data-list></div><button class="btn">Salvar no painel</button></form><output role="status"></output><button class="link" data-back>Voltar à captação</button></div>');
  const box=document.querySelector('#lead-import'),list=box.querySelector('[data-list]'),out=box.querySelector('output'),form=box.querySelector('form');
  const picker=box.querySelector('[data-phone]'),file=box.querySelector('[type=file]');
  function append(rows){
    if(!rows.length)throw Error('Nenhum telefone encontrado.');
    const empty=list.children.length===1&&[...list.firstChild.querySelectorAll('input:not([type=checkbox])')].every(input=>!input.value);
    if(list.children.length-Number(empty)+rows.length>100)throw Error('Separe a lista em lotes de até 100 números.');
    if(empty)list.replaceChildren();
    for(const row of rows){
      const item=document.createElement('fieldset');item.className='stack';
      item.innerHTML='<label class="field">Nome<input required maxlength="160" name="name"></label><label class="field">WhatsApp com código do país<input required type="tel" name="phone" placeholder="+55 11 99999-0000"></label><label><input type="checkbox"> Tenho autorização deste contato para mensagens comerciais neste WhatsApp.</label><button type="button" class="link">Remover</button>';
      item.querySelector('[name=name]').value=row.name||'';item.querySelector('[name=phone]').value=row.phone||'';
      item.querySelector('button').onclick=()=>item.remove();list.append(item);
    }
  }
  append([{}]);
  box.querySelector('[data-manual]').onclick=()=>{try{append([{}])}catch(e){out.textContent=e.message}};
  box.querySelector('[data-back]').onclick=back;
  file.onchange=async()=>{try{const f=file.files[0];if(!f)return;if(f.size>512000)throw Error('O arquivo deve ter até 500 KB.');
    append(parseContacts(await f.text(),/\.v(card|cf)$/i.test(f.name)));out.textContent='Confira os contatos antes de salvar.';
  }catch(e){out.textContent=e.message}finally{file.value=''}};
  if(navigator.contacts?.select){picker.hidden=false;picker.onclick=async()=>{try{
    const contacts=await navigator.contacts.select(['name','tel'],{multiple:true});
    if(contacts.length)append(contacts.flatMap(c=>(c.tel||[]).map(phone=>({phone,name:c.name?.[0]}))));
  }catch(e){if(e.name!=='AbortError')out.textContent='Use um arquivo vCard ou CSV para importar os contatos.'}}}
  form.onsubmit=async event=>{
    event.preventDefault();const button=form.querySelector('button[type=submit]')||form.lastElementChild;
    if(button.disabled)return;
    const rows=[...list.children].map(el=>({name:el.querySelector('[name=name]').value,phone:el.querySelector('[name=phone]').value,consent:el.querySelector('[type=checkbox]').checked}));
    button.disabled=true;
    try{const result=await save(rows);list.replaceChildren();append([{}]);out.textContent=result.added+' adicionado(s), '+result.updated+' atualizado(s) e '+result.existing+' já cadastrado(s).'}
    catch(e){out.textContent=e.message}finally{button.disabled=false}
  };
}

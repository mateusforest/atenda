const formats={portrait:1350,square:1080,story:1920};
const defaults={format:'portrait',template:'photo',title:'',subtitle:'',caption:'',position:'bottom',font:'serif',ink:'#ffffff',background:'#382540',look:'natural',zoom:100,x:50,y:50,light:100,contrast:100,shade:35,design:'plain',textSize:76};
const designs={
  plain:{label:'Livre',background:'#382540',ink:'#ffffff',template:'photo',font:'serif',position:'bottom'},
  issue:{label:'Editorial',background:'#f5eada',ink:'#362039',template:'photo',font:'serif',position:'bottom'},
  launch:{label:'Lançamento',background:'#182f2b',ink:'#edffac',template:'photo',font:'sans-serif',position:'bottom'},
  voice:{label:'Depoimento',background:'#ebd9f4',ink:'#492956',template:'quote',font:'serif',position:'middle'}
};
function drawMotif(ctx,design,w,h){
  ctx.save();
  if(design==='issue'){
    ctx.fillStyle='#cd553d';ctx.beginPath();ctx.arc(w*.85,h*.06,w*.37,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#362039';ctx.fillRect(w*.065,h*.38,w*.87,3);
  }else if(design==='launch'){
    ctx.strokeStyle='#9ac681';ctx.lineWidth=5;
    for(let n=0;n<10;n++){
      ctx.beginPath();ctx.ellipse(w*.86,h*.11,w*(.18+n*.045),h*.19,-.65,0,Math.PI*2);ctx.stroke();
    }
  }else if(design==='voice'){
    ctx.fillStyle='#c5a6d4';ctx.font='bold '+Math.round(w*.44)+'px Georgia, serif';ctx.fillText('“',w*.055,h*.27);
  }
  ctx.restore();
}
const range=(key,label,min,max)=>'<label class="art-range">'+label+'<input type="range" name="'+key+'" min="'+min+'" max="'+max+'" value="'+defaults[key]+'"></label>';
function draftStore(key,save){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('atenda-marketing-editor',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('drafts');
    req.onerror=()=>reject(req.error);
    req.onblocked=()=>reject(new Error('O rascunho está aberto em outra aba.'));
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('drafts',save?'readwrite':'readonly'),store=tx.objectStore('drafts');
      const operation=save?store.put(save,key):store.get(key);
      tx.oncomplete=()=>{db.close();resolve(operation.result)};
      tx.onabort=()=>{db.close();reject(tx.error)};
    };
  });
}
async function decode(blob){
  if(!['image/png','image/jpeg','image/webp'].includes(blob.type)||blob.size>16*1024*1024)throw Error('Escolha um JPG, PNG ou WebP de até 16 MB.');
  const img=new Image(),url=URL.createObjectURL(blob);
  try{
    img.src=url;await img.decode();
    if(img.naturalWidth*img.naturalHeight>40000000)throw Error('Reduza a imagem para até 40 megapixels.');
    return img;
  }finally{URL.revokeObjectURL(url)}
}
function lines(ctx,text,width){
  const result=[];
  for(const paragraph of text.replace(/\n{3,}/g,'\n\n').split('\n')){
    let current='';
    for(const word of paragraph.trim().split(/\s+/)){
      if(current&&ctx.measureText(current+' '+word).width>width){result.push(current);current=''}
      if(ctx.measureText(word).width>width){
        for(const c of word){if(current&&ctx.measureText(current+c).width>width){result.push(current);current=''}current+=c}
      }else current=current?current+' '+word:word;
    }
    result.push(current);
  }
  return result;
}
export async function openEditor(user,owner,agenda){
  const key=JSON.stringify([user,owner]),dialog=document.createElement('dialog');
  dialog.className='dialog art-editor';dialog.setAttribute('aria-label','Editor de peças');
  dialog.innerHTML='<header><h2>Editor de peças</h2><button class="btn light" type="button" data-close>Fechar</button></header>'+
    '<div class="art-layout"><div class="art-stage"><canvas aria-label="Prévia da peça"></canvas><span data-empty>Adicione um título ou uma foto</span><small data-size></small></div>'+
    '<form class="art-controls"><fieldset class="art-designs"><legend>Modelo da peça</legend>'+Object.entries(designs).map(([id,d])=>'<label><input type="radio" name="design" value="'+id+'"><span class="art-swatch '+id+'" aria-hidden="true">Aa</span><span>'+d.label+'</span></label>').join('')+'</fieldset>'+
    '<label class="field">Texto da peça<textarea name="title" rows="2" maxlength="180" placeholder="Escreva o título"></textarea></label>'+
    '<label class="field">Formato<select name="format"><option value="portrait">Feed · Retrato</option><option value="square">Feed · Quadrado</option><option value="story">Story · Vertical</option></select></label>'+
    '<label class="field">Composição<select name="template"><option value="photo">Foto de fundo</option><option value="block">Texto em bloco</option><option value="quote">Citação centralizada</option></select></label>'+
    '<label class="field">Foto<input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label><button type="button" class="link" data-remove="photo" hidden>Remover foto</button>'+
    '<details><summary>Enquadramento e luz</summary><label class="field">Tratamento de cor<select name="look"><option value="natural">Natural</option><option value="film">Filme suave</option></select></label>'+range('zoom','Zoom',100,225)+range('x','Posição horizontal',0,100)+range('y','Posição vertical',0,100)+range('light','Brilho',50,150)+range('contrast','Contraste',50,150)+range('shade','Sombra para o texto',0,85)+'</details>'+
    range('textSize','Tamanho do título',42,128)+
    '<label class="field">Linha de apoio ou autoria<input name="subtitle" maxlength="120" placeholder="Opcional"></label>'+
    '<div class="art-pair"><label class="field">Tipografia<select name="font"><option value="serif">Editorial</option><option value="sans-serif">Moderna</option></select></label>'+
    '<label class="field">Posição<select name="position"><option value="bottom">Embaixo</option><option value="middle">No centro</option><option value="top">Em cima</option></select></label></div>'+
    '<div class="art-pair"><label class="field">Cor do texto<input type="color" name="ink"></label><label class="field">Cor de fundo<input type="color" name="background"></label></div>'+
    '<label class="field">Logo<input type="file" name="logo" accept="image/png,image/jpeg,image/webp"></label><button type="button" class="link" data-remove="logo" hidden>Remover logo</button>'+
    '<details><summary>Legenda da publicação</summary><label class="field">Legenda para acompanhar a imagem<textarea name="caption" rows="4" maxlength="2200"></textarea></label><button class="btn light" data-copy type="button" disabled>Copiar legenda</button></details></form></div>'+
    '<footer><output role="status"></output><div class="actions"><button type="button" class="btn light" data-save>Salvar rascunho neste navegador</button><button type="button" class="btn" data-export>Baixar PNG</button></div></footer>';
  const form=dialog.querySelector('form'),f=form.elements,canvas=dialog.querySelector('canvas'),ctx=canvas.getContext('2d');
  if(agenda){
    form.insertAdjacentHTML('beforeend','<details><summary>Planejar postagem na campanha</summary><div class="stack"><label class="field">Campanha de destino<select name="campaign"></select></label><label class="field" data-new-campaign>Nome da nova campanha<input name="campaignTitle" maxlength="180"></label><div class="art-pair"><label class="field">Data da postagem<input name="plannedDate" type="date"></label><label class="field">Horário de Brasília<input name="plannedTime" type="time"></label></div><small>A peça fica no calendário para revisão. O titular aprova o perfil, a legenda e o horário antes do envio.</small><button type="button" class="btn" data-schedule>Salvar para revisão</button></div></details>');
    for(const campaign of agenda.campaigns)f.campaign.add(new Option(campaign.title,campaign.id));
    f.campaign.add(new Option('Criar campanha',''));
    const showName=()=>{form.querySelector('[data-new-campaign]').hidden=Boolean(f.campaign.value)};
    f.campaign.onchange=showName;showName();
  }
  const status=dialog.querySelector('output'),assets={},blobs={},versions={photo:0,logo:0};
  const set=(settings)=>{for(const [name,value] of Object.entries(defaults))f[name].value=settings?.[name]??value};
  set();document.body.append(dialog);dialog.showModal();
  dialog.onclose=()=>dialog.remove();
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();
  form.onsubmit=e=>e.preventDefault();
  let photoCache;
  function treatedPhoto(img){
    const light=Number(f.light.value)/100,contrast=Number(f.contrast.value)/100,film=f.look.value==='film';
    if(light===1&&contrast===1&&!film)return img;
    const style=[light,contrast,film].join('/');
    if(photoCache?.img===img&&photoCache.style===style)return photoCache.layer;
    const layer=document.createElement('canvas'),scale=Math.min(1,2400/Math.max(img.width,img.height));
    layer.width=Math.max(1,Math.round(img.width*scale));layer.height=Math.max(1,Math.round(img.height*scale));
    const c=layer.getContext('2d',{willReadFrequently:true});c.drawImage(img,0,0,layer.width,layer.height);
    const frame=c.getImageData(0,0,layer.width,layer.height),pixels=frame.data;
    const table=Array.from({length:256},(_,i)=>(i*light-128)*contrast+128);
    for(let i=0;i<pixels.length;i+=4){
      pixels[i]=film?table[pixels[i]]*.94+13:table[pixels[i]];
      pixels[i+1]=film?table[pixels[i+1]]*.94+7:table[pixels[i+1]];
      pixels[i+2]=film?table[pixels[i+2]]*.93+3:table[pixels[i+2]];
    }
    c.putImageData(frame,0,0);photoCache={img,style,layer};return layer;
  }
  function draw(){
    const w=1080,h=formats[f.format.value]||1350,pad=70;
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
    ctx.fillStyle=f.background.value;ctx.fillRect(0,0,w,h);
    if(!assets.photo)drawMotif(ctx,f.design.value,w,h);
    if(assets.photo){
      const img=treatedPhoto(assets.photo),s=Math.max(w/img.width,h/img.height)*f.zoom.value/100;
      ctx.drawImage(img,(w-img.width*s)*f.x.value/100,(h-img.height*s)*f.y.value/100,img.width*s,img.height*s);
      const gradient=ctx.createLinearGradient(0,0,0,h),shade='rgba(0,0,0,'+(f.shade.value/100)+')';
      gradient.addColorStop(0,f.position.value==='top'?shade:'transparent');gradient.addColorStop(.5,f.position.value==='middle'?shade:'transparent');gradient.addColorStop(1,f.position.value==='bottom'?shade:'transparent');
      ctx.fillStyle=gradient;ctx.fillRect(0,0,w,h);
    }
    const img=assets.logo;let top=pad;
    if(img){const s=Math.min(240/img.width,110/img.height);ctx.drawImage(img,pad,pad,img.width*s,img.height*s);top+=img.height*s+34}
    if(f.title.value.trim()||f.subtitle.value.trim()){
      const quote=f.template.value==='quote',block=f.template.value==='block';
      const inset=block?32:0,width=w-2*(pad+inset);
      const title=f.title.value.trim(),support=f.subtitle.value.trim();
      const heading=quote&&title?'“'+title+'”':title;
      const family=f.font.value==='serif'?'Georgia, serif':'Arial, sans-serif';
      let size=Number(f.textSize.value),rows,details,step,small,height,gap;
      for(;size>=6;size-=2){
        ctx.font='600 '+size+'px '+family;
        rows=heading?lines(ctx,heading,width):[];
        step=size*1.17;small=Math.round(size*.55);
        ctx.font=small+'px Arial, sans-serif';
        details=support?lines(ctx,support,width):[];
        gap=rows.length&&details.length?small*.55:0;
        height=rows.length*step+gap+details.length*small*1.25;
        if(height<=h-top-pad-2*inset)break;
      }
      const start=top+inset,end=h-pad-inset-height;
      const y=f.position.value==='top'?start:f.position.value==='middle'?(start+end)/2:end;
      if(block){ctx.fillStyle=f.background.value;ctx.fillRect(pad,y-inset,w-2*pad,height+2*inset)}
      ctx.save();ctx.textAlign=quote?'center':'left';ctx.textBaseline='top';ctx.fillStyle=f.ink.value;
      const x=quote?w/2:pad+inset;
      ctx.font='600 '+size+'px '+family;
      rows.forEach((line,i)=>ctx.fillText(line,x,y+i*step));
      ctx.font=small+'px Arial, sans-serif';
      details.forEach((line,i)=>ctx.fillText(line,x,y+rows.length*step+gap+i*small*1.25));
      ctx.restore();
    }
    dialog.querySelector('[data-size]').textContent=w+' × '+h+' px';
    dialog.querySelector('[data-empty]').hidden=Boolean(assets.photo||assets.logo||f.title.value.trim()||f.subtitle.value.trim());
    for(const name of ['photo','logo'])dialog.querySelector('[data-remove="'+name+'"]').hidden=!assets[name];
  }
  const save=dialog.querySelector('[data-save]'),download=dialog.querySelector('[data-export]');
  let busy=0;
  const schedule=form.querySelector('[data-schedule]');
  function pending(delta){busy+=delta;save.disabled=download.disabled=busy>0;if(schedule)schedule.disabled=busy>0}
  draw();form.inert=true;pending(1);
  try{
    const draft=await draftStore(key);
    if(draft&&dialog.open){
      set(draft.settings);
      for(const name of ['photo','logo']){
        const file=draft[name];
        if(!file)continue;
        const blob=new Blob([file.bytes],{type:file.type});
        assets[name]=await decode(blob);blobs[name]=blob;
      }
      status.textContent='Rascunho deste navegador aberto.';
    }
  }catch{status.textContent='Não foi possível abrir o rascunho local.'}
  finally{form.inert=false;pending(-1);draw()}
  const copy=dialog.querySelector('[data-copy]');
  const updateCopy=()=>{copy.disabled=!f.caption.value.trim()};
  updateCopy();
  if(schedule){
    const id=crypto.randomUUID(),newCampaign=crypto.randomUUID();
    schedule.onclick=async()=>{
      const campaign=f.campaign.value,title=f.campaignTitle.value.trim();
      for(const field of [...(campaign?[]:[f.campaignTitle]),f.plannedDate,f.plannedTime]){
        field.required=true;
        if(!field.value.trim()||!field.reportValidity()){field.focus();field.reportValidity();return}
      }
      if(!assets.photo&&!assets.logo&&!f.title.value.trim()&&!f.subtitle.value.trim()){status.textContent='Adicione texto ou imagem à peça.';return}
      pending(1);form.inert=true;
      try{
        const jpeg=canvas.toDataURL('image/jpeg',.88);
        if(!jpeg.startsWith('data:image/jpeg;base64,'))throw Error('Não foi possível preparar a imagem.');
        await agenda.save({id,campaign:campaign||newCampaign,create:!campaign,title,caption:f.caption.value,
          image:jpeg.split(',')[1],format:f.format.value,plannedDate:f.plannedDate.value,plannedTime:f.plannedTime.value});
        dialog.close();
      }catch(error){status.textContent=error.message}finally{form.inert=false;pending(-1)}
    };
  }
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(f.caption.value);status.textContent='Legenda copiada.'}
    catch{f.caption.focus();f.caption.select();status.textContent='Legenda selecionada. Use a opção Copiar do seu aparelho.'}
  };
  form.oninput=e=>{
    if(e.target.type==='file')return;
    if(e.target.name==='design'){
      const {label,...style}=designs[e.target.value];
      for(const [name,value] of Object.entries(style))f[name].value=value;
    }
    if(e.target===f.caption)updateCopy();else draw();
    status.textContent='';
  };
  form.onchange=async e=>{
    const {name,files}=e.target;if(!files)return;const blob=files[0];if(!blob)return;
    const version=++versions[name];pending(1);
    try{const img=await decode(blob);if(version===versions[name]){assets[name]=img;blobs[name]=blob;draw();status.textContent=''}}
    catch(error){status.textContent=error.message}finally{pending(-1);e.target.value=''}
  };
  form.onclick=e=>{const name=e.target.dataset.remove;if(!name)return;versions[name]++;delete assets[name];delete blobs[name];draw();status.textContent=''};
  save.onclick=async()=>{
    const settings=Object.fromEntries(Object.keys(defaults).map(k=>[k,f[k].value]));
    pending(1);try{
      const draft={settings};
      for(const [name,blob] of Object.entries(blobs))draft[name]={type:blob.type,bytes:await blob.arrayBuffer()};
      await draftStore(key,draft);status.textContent='Rascunho salvo neste navegador.';
    }
    catch{status.textContent='Não foi possível salvar. Você ainda pode baixar o PNG.'}finally{pending(-1)}
  };
  download.onclick=()=>canvas.toBlob(blob=>{
    if(!blob){status.textContent='Não foi possível exportar a peça.';return}
    const a=document.createElement('a'),url=URL.createObjectURL(blob);
    a.href=url;a.download='atenda-'+f.format.value+'.png';dialog.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    status.textContent='PNG pronto para download.';
  },'image/png');
}

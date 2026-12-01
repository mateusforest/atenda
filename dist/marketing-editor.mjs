const formats={portrait:1350,square:1080,story:1920};
const defaults={format:'portrait',title:'',position:'bottom',font:'serif',ink:'#ffffff',background:'#382540',look:'natural',zoom:100,x:50,y:50,light:100,contrast:100,shade:35};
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
  for(const paragraph of text.split('\n')){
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
export async function openEditor(user,owner){
  const key=JSON.stringify([user,owner]),dialog=document.createElement('dialog');
  dialog.className='dialog art-editor';dialog.setAttribute('aria-label','Editor de peças');
  dialog.innerHTML='<header><h2>Editor de peças</h2><button class="btn light" type="button" data-close>Fechar</button></header>'+
    '<div class="art-layout"><div class="art-stage"><canvas aria-label="Prévia da peça"></canvas><small data-size></small></div>'+
    '<form class="art-controls"><label class="field">Formato<select name="format"><option value="portrait">Feed · Retrato</option><option value="square">Feed · Quadrado</option><option value="story">Story · Vertical</option></select></label>'+
    '<label class="field">Foto<input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label><button type="button" class="link" data-remove="photo" hidden>Remover foto</button>'+
    '<details><summary>Enquadramento e luz</summary><label class="field">Tratamento de cor<select name="look"><option value="natural">Natural</option><option value="film">Filme suave</option></select></label>'+range('zoom','Zoom',100,225)+range('x','Posição horizontal',0,100)+range('y','Posição vertical',0,100)+range('light','Brilho',50,150)+range('contrast','Contraste',50,150)+range('shade','Sombra para o texto',0,85)+'</details>'+
    '<label class="field">Texto da peça<textarea name="title" rows="2" maxlength="180" placeholder="Escreva o título"></textarea></label>'+
    '<div class="art-pair"><label class="field">Tipografia<select name="font"><option value="serif">Editorial</option><option value="sans-serif">Moderna</option></select></label>'+
    '<label class="field">Posição<select name="position"><option value="bottom">Embaixo</option><option value="middle">No centro</option><option value="top">Em cima</option></select></label></div>'+
    '<div class="art-pair"><label class="field">Cor do texto<input type="color" name="ink"></label><label class="field">Cor de fundo<input type="color" name="background"></label></div>'+
    '<label class="field">Logo<input type="file" name="logo" accept="image/png,image/jpeg,image/webp"></label><button type="button" class="link" data-remove="logo" hidden>Remover logo</button></form></div>'+
    '<footer><output role="status"></output><div class="actions"><button type="button" class="btn light" data-save>Salvar rascunho neste navegador</button><button type="button" class="btn" data-export>Baixar PNG</button></div></footer>';
  const form=dialog.querySelector('form'),f=form.elements,canvas=dialog.querySelector('canvas'),ctx=canvas.getContext('2d');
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
    if(assets.photo){
      const img=treatedPhoto(assets.photo),s=Math.max(w/img.width,h/img.height)*f.zoom.value/100;
      ctx.drawImage(img,(w-img.width*s)*f.x.value/100,(h-img.height*s)*f.y.value/100,img.width*s,img.height*s);
      const gradient=ctx.createLinearGradient(0,0,0,h),shade='rgba(0,0,0,'+(f.shade.value/100)+')';
      gradient.addColorStop(0,f.position.value==='top'?shade:'transparent');gradient.addColorStop(.5,f.position.value==='middle'?shade:'transparent');gradient.addColorStop(1,f.position.value==='bottom'?shade:'transparent');
      ctx.fillStyle=gradient;ctx.fillRect(0,0,w,h);
    }
    const img=assets.logo;let top=pad;
    if(img){const s=Math.min(240/img.width,110/img.height);ctx.drawImage(img,pad,pad,img.width*s,img.height*s);top+=img.height*s+34}
    if(f.title.value.trim()){
      let size=76,rows,step;
      do{ctx.font='600 '+size+'px '+(f.font.value==='serif'?'Georgia, serif':'Arial, sans-serif');rows=lines(ctx,f.title.value.trim(),w-pad*2);step=size*1.17;if(rows.length*step<=h-top-pad)break;size-=2}while(size>=12);
      const height=rows.length*step;
      const y=f.position.value==='top'?top:f.position.value==='middle'?Math.max(top,(h-height)/2):h-pad-height;
      ctx.fillStyle=f.ink.value;ctx.textBaseline='top';rows.forEach((line,i)=>ctx.fillText(line,pad,y+i*step));
    }
    dialog.querySelector('[data-size]').textContent=w+' × '+h+' px';
    for(const name of ['photo','logo'])dialog.querySelector('[data-remove="'+name+'"]').hidden=!assets[name];
  }
  const save=dialog.querySelector('[data-save]'),download=dialog.querySelector('[data-export]');
  let busy=0;
  function pending(delta){busy+=delta;save.disabled=download.disabled=busy>0}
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
  form.oninput=e=>{if(e.target.type!=='file'){draw();status.textContent=''}};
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

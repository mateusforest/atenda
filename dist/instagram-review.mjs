// A review covers only the listed posts and the selected Instagram profile.
export async function reviewInstagram(panel, campaign, singleId, request){
  try{
    const review=await request({op:'review-instagram',campaign});
    if(!panel.isConnected)return;
    const posts=review.posts.filter(post=>!singleId||post.id===singleId)
      .sort((a,b)=>(a.plannedDate+a.plannedTime).localeCompare(b.plannedDate+b.plannedTime));
    panel.innerHTML='<h3></h3><label class="field">Período<select name="period"></select></label>'+
      '<label class="field">Publicar no perfil<select name="channel"></select></label>'+
      '<small>Horários de Brasília. Confira as peças antes de autorizar o Dot a publicá-las.</small>'+
      '<div class="stack" data-list></div><button type="button" class="btn" data-approve></button><output role="status"></output>';
    panel.querySelector('h3').textContent=review.title;
    const period=panel.querySelector('[name=period]'),channel=panel.querySelector('[name=channel]');
    const list=panel.querySelector('[data-list]'),action=panel.querySelector('[data-approve]'),notice=panel.querySelector('output');
    channel.add(new Option('Escolha o Instagram',''));
    for(const item of review.channels)channel.add(new Option(item.name,item.id));
    if(review.channels.length===1)channel.selectedIndex=1;
    if(!review.channels.length)notice.textContent='Conecte um perfil do Instagram no Postiz.';
    const monday=date=>{
      const d=new Date(date+'T12:00:00Z');
      d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);
      return d.toISOString().slice(0,10);
    };
    const br=date=>date.split('-').reverse().join('/');
    period.add(new Option('Toda a campanha',''));
    for(const start of new Set(posts.map(p=>monday(p.plannedDate))))period.add(new Option('Semana de '+br(start),start));
    period.closest('label').hidden=!!singleId;
    const selected=()=>Array.from(list.querySelectorAll('input:checked:not(:disabled)'),el=>posts.find(p=>p.id===el.value));
    const update=()=>{
      const n=selected().length;
      action.disabled=!channel.value||!n;
      action.textContent=n===1?'Aprovar 1 postagem':'Aprovar '+n+' postagens';
    };
    function render(){
      list.replaceChildren();
      for(const post of posts.filter(p=>!period.value||monday(p.plannedDate)===period.value)){
        const item=document.createElement('article');item.className='card pane stack';
        item.innerHTML='<label><input type="checkbox"> <strong></strong></label><small></small><p style="white-space:pre-wrap;overflow-wrap:anywhere"></p>'+
          '<details><summary>Ver imagem</summary></details>';
        const input=item.querySelector('input'),preview=item.querySelector('details');
        input.value=post.id;
        const outdated=Date.parse(post.plannedDate+'T'+post.plannedTime+':00-03:00')<=Date.now();
        input.disabled=outdated||!['draft','retry'].includes(post.status);
        input.checked=!input.disabled;
        item.querySelector('strong').textContent=br(post.plannedDate)+' às '+post.plannedTime;
        item.querySelector('small').textContent=post.status==='scheduled'?'Agendada · '+post.profile:
          post.status==='pending'?'Envio em conferência · '+post.profile:outdated?'Horário encerrado':'Aguardando aprovação';
        item.querySelector('p').textContent=post.caption||'Sem legenda';
        preview.ontoggle=async()=>{
          if(!preview.open||preview.querySelector('img,output'))return;
          const loading=document.createElement('output');loading.textContent='Carregando imagem…';preview.append(loading);
          try{
            const {image}=await request({op:'view-post',campaign,id:post.id});
            const img=document.createElement('img');img.alt='Peça para Instagram';img.style.cssText='max-width:100%;max-height:35vh;object-fit:contain';img.src='data:image/jpeg;base64,'+image;loading.replaceWith(img);
          }catch(error){loading.remove();notice.textContent=error.message}
        };
        list.append(item);
      }
      update();
    }
    period.onchange=render;channel.onchange=update;list.onchange=update;
    action.onclick=async()=>{
      const batch=selected(),profile=channel.value;
      if(!batch.length||!profile)return;
      action.disabled=period.disabled=channel.disabled=true;list.inert=true;
      let confirmed=0,problem='';
      try{
        for(const post of batch){
          notice.textContent='Enviando '+(confirmed+1)+' de '+batch.length+' para agendamento…';
          const result=await request({op:'approve-instagram',campaign,id:post.id,version:post.version,channel:profile});
          post.status=result.status;post.profile=result.channel;
          if(result.status!=='scheduled'){problem='Um envio ficou em conferência. Consulte o Postiz.';break}
          confirmed++;
        }
      }catch(error){problem=error.message}
      finally{
        list.inert=false;channel.disabled=period.disabled=false;render();
        notice.textContent=confirmed+' de '+batch.length+' com agendamento confirmado.'+(problem?' '+problem:'');
      }
    };
    render();
  }catch(error){panel.textContent=error.message}
}


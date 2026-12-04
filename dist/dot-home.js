(() => {
  const work={
    expense:{name:'Financeiro pessoal',action:'Anotar despesa',field:'Descrição',example:'Mercado',model:'financeiro'},
    event:{name:'Meus compromissos',action:'Marcar compromisso',field:'Compromisso',example:'Consulta',model:'agendamento',scheduled:true},
    marketing:{name:'Marketing',action:'Planejar campanha',field:'Campanha',example:'Lançamento de dezembro',model:'comercial'},
    accounting:{name:'Contabilidade',action:'Organizar pendência',field:'Pendência',example:'Conferir as notas do mês',model:'financeiro'},
    meeting:{name:'Reuniões da equipe',action:'Marcar reunião',field:'Reunião',example:'Revisão da campanha',model:'agendamento',scheduled:true}
  };
  const categories={personal:['expense','event'],internal:['marketing','accounting','meeting']};
  const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
  const when=new Intl.DateTimeFormat('pt-BR',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
  const marketingToday=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
  class DotHome extends HTMLElement{
    connectedCallback(){
      this.base='atenda.home.'+encodeURIComponent(AtendaAuth.user.id)+'/';
      this.marketingOnly=this.hasAttribute('marketing-only');
      this.mode=this.marketingOnly?'internal':PortalSpaces.mode;
      this.onclick=async e=>{
        const button=e.target.closest('button');if(!button)return;
        if(button.hasAttribute('data-personal-connect')){this.personalWhatsApp(button);return}
        if(button.dataset.monthStep){
          const [year,month]=this.marketingMonth.split('-').map(Number);
          this.marketingMonth=new Date(Date.UTC(year,month-1+Number(button.dataset.monthStep),1)).toISOString().slice(0,7);
          this.marketingDay='';
          this.draw();
          this.querySelector('[data-month-step="'+button.dataset.monthStep+'"]')?.focus();
        }
        else if(button.dataset.marketingDay){
          this.marketingDay=button.dataset.marketingDay;
          this.draw();
          this.querySelector('[aria-pressed="true"][data-marketing-day]')?.focus();
        }
        else if(button.hasAttribute('data-plan-day'))this.addEntry('marketing',undefined,this.marketingDay);
        else if(button.hasAttribute('data-create-art')){
          button.disabled=true;
          try{
            const {openEditor}=await import('/marketing-editor.mjs');
            if(!this.isConnected)return;
            await openEditor(AtendaAuth.user.id,PortalSpaces.owner||AtendaAuth.user.id,{
              campaigns:this.entries().filter(r=>r.kind==='marketing'&&!r.done),
              save:async post=>{
                if(!this.isConnected)throw Error('Abra o editor novamente nesta empresa.');
                try{this.doc=await this.request({...post,op:'schedule-post',rev:this.doc.rev})}
                catch(error){if(error.status===409)this.doc=await this.request();throw error}
                this.marketingMonth=post.plannedDate.slice(0,7);this.marketingDay=post.plannedDate;
                if(this.isConnected)this.draw();
              }
            });
          }
          catch{this.querySelector('[data-editor-status]').textContent='Não foi possível abrir o editor. Tente novamente.'}
          finally{button.disabled=false}
        }
        else if(button.dataset.reviewCampaign)this.reviewCampaign(button.dataset.reviewCampaign);
        else if(button.dataset.viewPost)this.viewPost(button.dataset.parent,button.dataset.viewPost);
        else if(button.dataset.kind)this.addEntry(button.dataset.kind);
        else if(button.dataset.campaign)this.addEntry('marketing',this.doc.state.records.find(r=>r.id===button.dataset.campaign));
        else if(button.dataset.complete)this.complete(button.dataset.complete);
        else if(button.hasAttribute('data-members'))PortalSpaces.members();
        else if(button.hasAttribute('data-marketing-integrations'))this.marketingIntegrations();
        else if(button.hasAttribute('data-reload'))this.load();
      };
      if(this.mode==='customer')this.draw();else this.load();
    }
    async load(){
      this.innerHTML='<p role="status">Carregando registros…</p>';
      try{
        this.doc=await this.request();
        if(!PortalSpaces.shared){
          const prefix=this.base+this.mode+'/';
          const local=Object.keys(localStorage).filter(k=>k.startsWith(prefix));
          for(let i=0;i<local.length;i+=100){
            const batch=local.slice(i,i+100).map(k=>({k,row:JSON.parse(localStorage.getItem(k))}));
            if(batch.some(({k,row})=>row?.id!==k.slice(prefix.length)))throw Error('Confira os registros antigos deste navegador antes da importação.');
            this.doc=await this.request({op:'append',rows:batch.map(x=>x.row),rev:this.doc.rev});
            for(const {k,row} of batch)if(this.doc.state.records.some(r=>r.id===row.id))localStorage.removeItem(k);
          }
        }
        if(this.isConnected)this.draw();
      }catch(e){this.innerHTML='<p role="alert">'+esc(e.message)+'</p><button class="btn light" data-reload>Tentar novamente</button>'}
    }
    request(body){return PortalSpaces.request('spaces',this.mode,body,PortalSpaces.owner)}
    entries(){return this.doc.state.records.slice().sort((a,b)=>Number(a.done)-Number(b.done)||b.created-a.created)}
    draw(){
      this.innerHTML=this.marketingOnly?this.marketing():this.mode==='customer'?'<header class="dh-title"><h1>Visão geral</h1><button class="link" onclick="showFirstSteps()">Primeiros passos</button></header>'+customerHome():

        this.organizer()+(PortalSpaces.shared?'':'<details class="card pane"><summary>Planos e adicionais</summary><atenda-plans></atenda-plans><a href="/checkout">Abrir checkout</a></details>');
    }
    async marketingIntegrations(){
      modal('Integrações de Marketing','<div class="stack" data-marketing-panel><output role="status">Consultando integrações…</output></div>');
      const panel=dc.querySelector('[data-marketing-panel]');
      const active=()=>panel.isConnected&&dialog.open;
      const request=body=>PortalSpaces.request('spaces','marketing-integrations',body,PortalSpaces.owner);
      let current,busy=false;
      const fields=[['postiz','Postiz','Chave do Postiz Cloud da empresa. Conecte seu Instagram no Postiz.'],['openai','OpenAI','Chave de um projeto de IA.'],['editor','Editor MF','Chave da área de Marketing do Editor MF.']];
      try{current=await request()}catch(error){if(active())panel.querySelector('output').textContent=error.message;return}
      if(!active())return;
      panel.innerHTML=fields.map(([id,name,detail])=>`<form class="stack marketing-connection" data-provider="${id}">
        <header><h3>${name}</h3><span data-state></span></header><p>${detail}</p>
        <label class="field">Chave ${name}<input name="key" type="password" autocomplete="off" spellcheck="false" maxlength="520"></label>
        <div class="actions"><button class="btn" type="submit">Salvar chave</button><button class="btn light" type="button" data-op="test">Testar conexão</button><button class="link" type="button" data-op="remove">Remover chave</button></div>
        <output role="status"></output></form>`).join('');
      const paint=()=>{
        for(const form of panel.querySelectorAll('form')){
          const saved=current.connections[form.dataset.provider];
          form.querySelector('[data-state]').textContent=saved?'Chave salva':'Sem chave';
          for(const button of form.querySelectorAll('[data-op]'))button.disabled=!saved;
        }
      };
      async function update(form,op){
        if(busy)return;
        busy=true;
        panel.setAttribute('aria-busy','true');
        const out=form.querySelector('output');out.textContent='Aguarde…';
        try{
          current=await request({op,provider:form.dataset.provider,rev:current.rev,...(op==='save'?{key:form.elements.key.value}:{})});
          form.reset();
          out.textContent={save:'Chave salva com segurança.',test:'Conexão verificada.',remove:'Chave removida.'}[op];
        }catch(error){
          out.textContent=error.message;
          if(error.status===409)try{current=await request()}catch{}
        }finally{if(active()){busy=false;panel.removeAttribute('aria-busy');paint()}}
      }
      for(const form of panel.querySelectorAll('form')){
        form.onsubmit=event=>{event.preventDefault();update(form,'save')};
        form.onclick=event=>{const button=event.target.closest('[data-op]');if(button)update(form,button.dataset.op)};
      }
      paint();
    }
    async personalWhatsApp(button){
      const modal=document.createElement('dialog');
      modal.className='dialog personal-channel';
      modal.setAttribute('aria-labelledby','personal-channel-title');
      modal.innerHTML='<div class="cardhead"><h2 id="personal-channel-title">Dot pessoal no WhatsApp</h2><button type="button" class="btn light" data-close>Fechar</button></div>'+
        '<p role="status"></p><div class="personal-channel-actions"></div>';
      const status=modal.querySelector('[role=status]'),actions=modal.querySelector('.personal-channel-actions');
      const controller=new AbortController();
      const request=async op=>{
        const token=await AtendaAuth.access();
        const res=await fetch('/api/workspace?action=personal-wa',{method:op?'POST':'GET',cache:'no-store',signal:controller.signal,
          headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(op?{body:JSON.stringify({op})}:{})});
        const data=await res.json();
        if(!res.ok)throw Error(data.error||'Não foi possível consultar o canal pessoal.');
        return data;
      };
      const addButton=(label,click,style='btn light')=>{
        const item=document.createElement('button');
        item.type='button';item.className=style;item.textContent=label;item.onclick=click;actions.append(item);
      };
      const addLink=(label,href)=>{
        const link=document.createElement('a');
        link.href=href;link.target='_blank';link.rel='noopener noreferrer';link.className='btn';link.textContent=label;actions.append(link);
      };
      const run=async op=>{
        actions.replaceChildren();status.textContent=op==='pair'?'Preparando vínculo…':'Consultando seu WhatsApp…';
        try{
          let data=await request(op);
          if(op==='unlink')data=await request();
          if(!modal.open)return;
          const address=/^\d{7,15}$/.test(data.number)?'https://wa.me/'+data.number:'';
          if(data.command&&address){
            status.textContent='Envie a mensagem pronta ao Dot em até dez minutos. Depois volte aqui para conferir o vínculo.';
            addLink('Enviar vínculo pelo WhatsApp',address+'?text='+encodeURIComponent(data.command));
            addButton('Já enviei · verificar vínculo',()=>run());
          }else if(data.linked){
            status.textContent=data.available&&address?'WhatsApp vinculado. Abra a conversa para enviar uma despesa ou um compromisso por texto ou áudio.':'Seu vínculo está salvo. O número oficial está indisponível no momento.';
            if(data.available&&address)addLink('Conversar com o Dot',address);
            else addButton('Consultar novamente',()=>run());
            addButton('Desvincular WhatsApp',()=>{if(confirm('Desvincular este WhatsApp e cancelar os lembretes pendentes?'))run('unlink')},'link');
          }else if(data.available){
            status.textContent='Conecte seu WhatsApp para registrar despesas e compromissos neste espaço.';
            addButton('Gerar vínculo',()=>run('pair'),'btn');
          }else{
            status.textContent='O WhatsApp oficial está indisponível no momento.';
            addButton('Consultar novamente',()=>run());
          }
        }catch(e){
          if(!modal.open)return;
          status.textContent=e.message;addButton('Consultar novamente',()=>run());
        }
      };
      modal.querySelector('[data-close]').onclick=()=>modal.close();
      modal.onclose=()=>{controller.abort();modal.remove();button.focus()};
      document.body.append(modal);modal.showModal();await run();
    }
    organizer(){
      const personal=this.mode==='personal',rows=this.entries(),now=new Date();
      const upcoming=rows.filter(row=>!row.done&&work[row.kind]?.scheduled&&Date.parse(row.date)>=now.getTime())
        .sort((a,b)=>Date.parse(a.date)-Date.parse(b.date))[0];
      const monthly=rows.filter(row=>row.kind==='expense'&&new Date(row.created).getMonth()===now.getMonth()&&new Date(row.created).getFullYear()===now.getFullYear());
      const primary=personal?money.format(monthly.reduce((sum,row)=>sum+row.amount,0)):rows.filter(row=>!row.done).length;
      const summary='<header class="workspace-hero '+(personal?'personal-hero':'internal-hero')+'"><div class="workspace-intro"><h1>'+(personal?'Meu espaço pessoal':'Rotinas internas')+'</h1><p>'+
        (personal?'Suas despesas e seus compromissos.':'Campanhas, pendências e encontros da equipe.')+'</p><div class="workspace-tools">'+
        (personal?'<button type="button" class="btn" data-personal-connect>Meu WhatsApp</button>':'')+
        '</div></div><div class="workspace-art" aria-hidden="true"></div>'+
        '<dl class="workspace-pulse"><div><dt>'+(personal?'Despesas neste mês':'Atividades em aberto')+'</dt><dd>'+esc(String(primary))+'</dd></div>'+
        '<div><dt>'+(personal?'Próximo compromisso':'Próxima reunião')+'</dt><dd class="pulse-detail">'+(upcoming?esc(upcoming.title)+'<small>'+esc(when.format(new Date(upcoming.date)))+'</small>':(personal?'Nenhum agendado':'Nenhuma agendada'))+'</dd></div></dl></header>';
      const cards=this.doc.canEdit===false?'':(this.doc.allowed||categories[this.mode]).map(kind=>{
        const job=work[kind],model=models.findIndex(m=>m.key===job.model);
        return '<button class="dh-job" type="button" data-kind="'+kind+'">'+dotAvatar({model:Math.max(0,model)})+'<span><b>'+job.action+'</b><small>'+job.name+'</small></span><i aria-hidden="true">↗</i></button>';
      }).join('');
      const actions=cards?'<section class="mini-office"><div class="mini-office-head"><div><h2>'+ (personal?'Despesas e agenda':'Organizar atividades')+'</h2><p>'+
        (personal?'Registre seus gastos e organize seus compromissos.':'Organize campanhas, pendências contábeis e reuniões da equipe.')+'</p></div></div>'+
        '<div class="dh-jobs space-actions">'+cards+'</div></section>':'';
      const management=!personal&&!PortalSpaces.shared?'<section class="card workspace-management" aria-label="Configuração das rotinas"><div><h2>Integrações de Marketing</h2><p>Configure e teste as chaves da IA e do Editor MF.</p><button class="btn light" data-marketing-integrations>Gerenciar integrações</button>'+this.localCampaigns()+'</div><div><h2>Acesso da equipe</h2><p>Veja os acessos e defina quem pode consultar ou editar cada área.</p><button class="btn light" data-members>Gerenciar acessos</button></div></section>':'';
      return summary+actions+'<section class="dh-agenda space-register" id="space-register" tabindex="-1"><h2>'+(personal?'Meus registros':'Atividades da equipe')+'</h2>'+
        '<p>'+(personal?'Visível apenas para você.':this.doc.canEdit===false?'Acesso de consulta · '+this.doc.allowed.map(kind=>work[kind].name).join(', '):'Visível para quem tem acesso às rotinas desta empresa.')+'</p>'+(rows.length?'<ul>'+this.recordList(rows)+'</ul>':'<p class="dh-empty">'+
        (personal?'Sua lista começa com uma despesa ou um compromisso.':this.doc.canEdit===false?'Nenhuma atividade nas suas áreas.':'Escolha um setor para registrar a primeira atividade.')+'</p>')+'<output role="status"></output></section>'+management;
    }
    marketing(){
      const rows=this.entries().filter(row=>row.kind==='marketing');
      const canPlan=this.doc.canEdit!==false&&(!this.doc.allowed||this.doc.allowed.includes('marketing'));
      return `<header class="operation-heading marketing-heading"><div><h1>Marketing</h1><p class="sub">Planeje campanhas e organize suas postagens.</p></div>
        ${canPlan?'<div class="actions"><button type="button" class="btn light" data-create-art>Criar peça</button><button type="button" class="btn" data-kind="marketing">Planejar campanha</button></div>':''}</header>
        <output role="status" data-editor-status></output>
        ${this.marketingCalendar(rows,canPlan)}
        <section class="dh-agenda space-register marketing-register" id="space-register"><h2>Campanhas</h2>
          ${rows.length?'<ul>'+this.recordList(rows)+'</ul>':'<p class="dh-empty">Suas campanhas vão aparecer aqui.</p>'}<output role="status"></output></section>
        <details class="card pane marketing-tools"><summary>Integrações</summary><p>Conecte a IA e o Editor MF para apoiar a criação de campanhas.</p>
          <p><strong>Instagram</strong> · Conecte o perfil pelo Postiz. O Dot publica somente as postagens aprovadas, no horário escolhido.</p>
          <div class="actions"><button class="btn light" data-marketing-integrations>Gerenciar integrações</button>${this.localCampaigns()}</div></details>`;
    }
    marketingCalendar(rows,canPlan){
      const today=marketingToday();
      this.marketingMonth||=today.slice(0,7);
      this.marketingDay||=today.startsWith(this.marketingMonth)?today:this.marketingMonth+'-01';
      const [year,month]=this.marketingMonth.split('-').map(Number);
      const first=new Date(Date.UTC(year,month-1,1));
      const label=new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'}).format(first);
      const posts=new Map();
      const calendarRows=rows.flatMap(campaign=>[campaign,...(campaign.posts||[]).map(post=>({...post,parent:campaign.id,title:campaign.title}))]);
      for(const row of calendarRows){
        if(row.plannedDate?.startsWith(this.marketingMonth)){
          if(!posts.has(row.plannedDate))posts.set(row.plannedDate,[]);
          posts.get(row.plannedDate).push(row);
        }
      }
      const cells=Array.from({length:new Date(Date.UTC(year,month,0)).getUTCDate()},(_,index)=>{
        const day=index+1,date=this.marketingMonth+'-'+String(day).padStart(2,'0'),count=posts.get(date)?.length||0;
        return `<button type="button" data-marketing-day="${date}" aria-pressed="${date===this.marketingDay}" aria-label="${date.split('-').reverse().join('/')}, ${count} publicações">${day}${count?'<small>'+count+'</small>':''}</button>`;
      }).join('');
      const scheduled=(posts.get(this.marketingDay)||[]).slice().sort((a,b)=>(a.plannedTime||'').localeCompare(b.plannedTime||''));
      return `<section class="card pane marketing-calendar"><div class="marketing-calendar-head"><div><h2>Agenda de publicações</h2><p>${esc(label)}</p></div><div class="actions"><button class="btn light" type="button" data-month-step="-1" aria-label="Mês anterior">‹</button><button class="btn light" type="button" data-month-step="1" aria-label="Próximo mês">›</button></div></div>
        <div class="marketing-days">${['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'].map(day=>'<span>'+day+'</span>').join('')}${'<span aria-hidden="true"></span>'.repeat(first.getUTCDay())}${cells}</div>
        <div class="marketing-calendar-head"><h3>${this.marketingDay.split('-').reverse().join('/')}</h3>${canPlan?'<button class="btn light" type="button" data-plan-day>Planejar para este dia</button>':''}</div>
        ${scheduled.length?'<ul class="marketing-scheduled">'+scheduled.map(row=>'<li><strong>'+esc(row.title)+'</strong><small>'+esc([row.plannedTime,row.channel,row.parent?'Ver postagem':row.done?'Concluída':'Programada'].filter(Boolean).join(' · '))+'</small>'+(row.parent?'<button class="link" data-parent="'+esc(row.parent)+'" data-view-post="'+esc(row.id)+'">Ver peça e legenda</button>':'')+'</li>').join('')+'</ul>':'<p class="muted">Nenhuma publicação programada.</p>'}</section>`;
    }
    async reviewCampaign(campaign,id){
      modal('Aprovar publicações','<section class="stack" data-approval><output role="status">Carregando revisão…</output></section>');
      const panel=dc.querySelector('[data-approval]'),owner=PortalSpaces.owner;
      try{
        const {reviewInstagram}=await import('/instagram-review.mjs');
        if(panel.isConnected)await reviewInstagram(panel,campaign,id,body=>PortalSpaces.request('spaces','internal',body,owner));
      }catch(error){panel.textContent=error.message}
    }
    async viewPost(campaign,id){
      modal('Publicação para Instagram','<section class="stack" data-post-detail><output role="status">Carregando peça…</output></section>');
      const detail=dc.querySelector('[data-post-detail]');
      try{
        const {post,image}=await this.request({op:'view-post',campaign,id});
        if(!detail.isConnected)return;
        const url='data:image/jpeg;base64,'+image;
        detail.innerHTML='<img style="max-height:42vh;max-width:100%;object-fit:contain" alt="Peça da campanha"><p style="white-space:pre-wrap"></p><a class="btn light" download="publicacao-instagram.jpg">Baixar imagem</a>';
        detail.querySelector('img').src=url;detail.querySelector('a').href=url;
        detail.querySelector('p').textContent=post.caption||'Peça sem legenda.';
        if(!PortalSpaces.shared&&this.doc.canEdit!==false){
          const review=document.createElement('button');
          review.className='btn';review.textContent='Revisar postagem';
          review.onclick=()=>this.reviewCampaign(campaign,id);
          detail.append(review);
        }
      }catch(error){detail.textContent=error.message}
    }
    localCampaigns(){
      return ['localhost','127.0.0.1','[::1]'].includes(location.hostname)?'<a class="btn light" href="/editor-mf-local">Campanhas com Editor MF</a>':'';
    }
    recordList(rows){
      return rows.map(row=>{
        const job=work[row.kind],detail=row.kind==='expense'?money.format(row.amount):row.date?when.format(new Date(row.date)):'';
        return '<li><div><small>'+job.name+'</small><strong>'+esc(row.title)+'</strong>'+(row.kind==='marketing'?['Responsável','Canal','Data prevista','Próxima ação'].map((label,i)=>{
          const value=[row.responsible,row.channel,[row.plannedDate?.split('-').reverse().join('/'),row.plannedTime].filter(Boolean).join(' às '),row.nextAction][i];
          return value?'<small>'+label+' · '+esc(value)+'</small>':'';
        }).join(''):'')+(row.posts?.length&&!row.done&&!PortalSpaces.shared&&this.doc.canEdit!==false?'<button type="button" class="btn light" data-review-campaign="'+esc(row.id)+'">Revisar campanha</button>':'')+(row.posts||[]).map(post=>'<button type="button" class="link" data-parent="'+esc(row.id)+'" data-view-post="'+esc(post.id)+'">Ver peça · '+esc(post.plannedDate.split('-').reverse().join('/'))+' às '+esc(post.plannedTime)+'</button>').join('')+(row.publicTitle&&!row.done?'<a target="_blank" rel="noopener" href="/interesse.html?empresa='+encodeURIComponent(PortalSpaces.owner)+'&amp;campanha='+encodeURIComponent(row.id)+'">Abrir formulário para compartilhar</a>':'')+'</div>'+(row.kind==='marketing'&&this.doc.canEdit!==false?'<button class="link" data-campaign="'+esc(row.id)+'" aria-label="Editar campanha '+esc(row.title)+'">Editar</button>':'')+
          (detail?'<span>'+esc(detail)+'</span>':'')+(row.remindAt&&!row.done?'<small>Lembrete pelo WhatsApp · '+esc(when.format(new Date(row.remindAt)))+'</small>':'')+(row.kind==='expense'?'':row.done?'<small>Concluído</small>':this.doc.canEdit===false?'':'<button class="link" data-complete="'+esc(row.id)+'" aria-label="Concluir '+esc(row.title)+'">Concluir</button>')+'</li>';
      }).join('');
    }
    addEntry(kind,existing,plannedDate){
      if(!categories[this.mode]?.includes(kind))return;
      const job=work[kind];
      const id=existing?.id||crypto.randomUUID();
      let revision=this.doc.rev;
      const campaignFields=kind==='marketing'?[['Responsável','responsible','text',120],['Canal','channel','text',80],['Data prevista','plannedDate','date',10],['Horário de Brasília','plannedTime','time',5],['Próxima ação','nextAction','text',500],['Título do formulário público (em branco para fechar)','publicTitle','text',120]].map(([label,key,type,max])=>'<label class="field">'+label+'<input name="'+key+'" type="'+type+'" maxlength="'+max+'" value="'+esc(existing?.[key]||(key==='plannedDate'?plannedDate||'':''))+'"'+(key==='channel'?' list="marketing-channels"':'')+'></label>').join('')+'<datalist id="marketing-channels"><option value="Instagram"><option value="WhatsApp"><option value="Facebook"></datalist>':'';
      modal(existing?'Editar campanha':job.action,'<form class="stack dh-form" data-entry-kind="'+kind+'"><label class="field">'+job.field+'<input name="title" required maxlength="180" placeholder="Ex.: '+job.example+'"></label>'+
        campaignFields+(kind==='expense'?'<label class="field">Valor (R$)<input name="amount" inputmode="decimal" required maxlength="17" placeholder="0,00"></label>':'')+
        (job.scheduled?'<label class="field">Data e hora<input name="date" type="datetime-local" required></label>':'')+
        '<div><button class="btn">Salvar</button></div><output role="status"></output></form>');
      const form=dc.querySelector('form');
      const button=form.querySelector('button'),status=form.querySelector('output');
      const active=()=>this.isConnected&&form.isConnected&&dialog.open;
      const refresh=async()=>{
        if(button.disabled)return;
        button.disabled=true;
        try{
          const refreshed=await this.request();
          if(!active())return;
          this.doc=refreshed;this.draw();
          if(refreshed.canEdit===false||refreshed.allowed&&!refreshed.allowed.includes(kind)){
            status.textContent='O acesso de edição a esta atividade foi removido.';return;
          }
          const latest=refreshed.state.records.find(row=>row.id===id);
          if(existing){
            if(!latest){status.textContent='Esta campanha já não está disponível.';return}
            this.addEntry(kind,latest);return;
          }
          if(latest){status.textContent='Este registro já está salvo.';return}
          revision=refreshed.rev;
          button.onclick=null;button.type='submit';button.textContent='Salvar';
          status.textContent='Registros atualizados. Confira os dados e salve.';
        }catch(error){status.textContent=error.message}
        button.disabled=false;
      };
      if(existing)form.elements.title.value=existing.title;
      form.oninput=e=>{e.target.setCustomValidity('');form.elements.plannedDate?.setCustomValidity('')};
      form.onsubmit=async e=>{
        e.preventDefault();
        if(button.disabled||button.type==='button')return;
        const fields=form.elements,title=fields.title.value.trim();
        if(!title){fields.title.setCustomValidity('Informe uma descrição.');fields.title.reportValidity();return}
        const row={id,kind,title,created:Date.now(),done:false};
        if(kind==='marketing'){
          for(const key of ['responsible','channel','plannedDate','plannedTime','nextAction','publicTitle'])row[key]=fields[key].value;
          if(row.plannedTime&&!row.plannedDate){fields.plannedDate.setCustomValidity('Escolha a data da publicação.');fields.plannedDate.reportValidity();return}
        }
        if(fields.amount){
          const raw=fields.amount.value.trim();
          const value=Number(raw.replace(',','.'));
          if(!/^\d+(?:[.,]\d{1,2})?$/.test(raw)||!Number.isSafeInteger(Math.round(value*100))||value<=0){
            fields.amount.setCustomValidity('Use um valor positivo, como 35,90.');fields.amount.reportValidity();return;
          }
          row.amount=value;
        }
        if(fields.date)row.date=new Date(fields.date.value).toISOString();
        button.disabled=true;
        try{this.doc=await this.request(existing?{op:'edit',id,value:row,rev:revision}:{op:'append',rows:[row],rev:revision})}
        catch(error){
          status.textContent=error.message;button.disabled=false;
          if(error.status===409){
            button.type='button';button.textContent=existing?'Abrir versão atual da campanha':'Atualizar registros';
            button.onclick=refresh;
          }
          return;
        }
        if(!this.isConnected)return;
        const stillOpen=active();
        if(stillOpen)dialog.close();
        if(this.marketingOnly&&row.plannedDate){this.marketingMonth=row.plannedDate.slice(0,7);this.marketingDay=row.plannedDate}
        this.draw();
        if(stillOpen)this.querySelector('[data-kind="'+kind+'"]')?.focus();
      };
    }
    async complete(id){
      try{this.doc=await this.request({op:'complete',id,rev:this.doc.rev});this.draw()}
      catch(e){if(e.status===409)return this.load();this.querySelector('output').textContent=e.message}
    }
  }
  customElements.define('dot-home',DotHome);
})();

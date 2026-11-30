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
  class DotHome extends HTMLElement{
    connectedCallback(){
      this.base='atenda.home.'+encodeURIComponent(AtendaAuth.user.id)+'/';
      this.mode=PortalSpaces.mode;
      this.onclick=e=>{
        const button=e.target.closest('button');if(!button)return;
        if(button.hasAttribute('data-personal-connect')){this.personalWhatsApp(button);return}
        if(button.dataset.kind)this.addEntry(button.dataset.kind);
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
      this.innerHTML=this.mode==='customer'?'<header class="dh-title"><h1>Visão geral</h1><button class="btn light" data-open-dot>Conversar com o Dot</button></header>'+customerHome():

        (this.mode==='personal'?'<button class="btn" data-personal-connect>Conectar meu WhatsApp ao Dot</button>':'')+this.organizer()+(PortalSpaces.shared?'':'<details class="card pane"><summary>Planos e adicionais</summary><atenda-plans></atenda-plans><a href="/checkout">Abrir checkout</a></details>');
    }
    async marketingIntegrations(){
      modal('Integrações de Marketing','<div class="stack" data-marketing-panel><output role="status">Consultando integrações…</output></div>');
      const panel=dc.querySelector('[data-marketing-panel]');
      const active=()=>panel.isConnected&&dialog.open;
      const request=body=>PortalSpaces.request('spaces','marketing-integrations',body,PortalSpaces.owner);
      let current,busy=false;
      const fields=[['openai','OpenAI','Chave de um projeto de IA.'],['editor','Editor MF','Chave da área de Marketing do Editor MF.']];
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
      const modal=document.createElement('dialog');modal.className='dialog';
      const panel=document.createElement('div');panel.className='stack';
      const title=document.createElement('h2');title.textContent='Dot pessoal no WhatsApp';
      const message=document.createElement('p');message.setAttribute('role','status');
      const action=document.createElement('button');action.className='btn';action.hidden=true;
      const open=document.createElement('a');open.className='btn';open.hidden=true;open.target='_blank';open.rel='noopener noreferrer';open.textContent='Enviar vínculo pelo WhatsApp';
      const close=document.createElement('button');close.className='btn light';close.textContent='Fechar';close.onclick=()=>modal.close();
      panel.append(title,message,action,open,close);modal.append(panel);document.body.append(modal);
      modal.onclose=()=>{modal.remove();button.focus();this.load()};modal.showModal();
      const run=async op=>{
        action.disabled=true;message.textContent='Consultando o canal pessoal…';
        try{
          const token=await AtendaAuth.access();
          const res=await fetch('/api/workspace?action=personal-wa',{method:op?'POST':'GET',cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(op?{body:JSON.stringify({op})}:{})});
          const data=await res.json();if(!res.ok)throw Error(data.error||'Canal indisponível.');
          open.hidden=true;action.hidden=false;
          if(data.command&&/^\d{7,15}$/.test(data.number)){
            open.href='https://wa.me/'+data.number+'?text='+encodeURIComponent(data.command);
            open.hidden=false;action.hidden=true;message.textContent='Envie a mensagem pronta pelo seu WhatsApp em até dez minutos. Depois peça para anotar uma despesa ou um compromisso com lembrete. Horário de Brasília.';
          }else if(data.linked){
            message.textContent='WhatsApp vinculado. Envie texto ou áudio para o número oficial. Seus registros aparecem neste espaço.';
            action.textContent='Desvincular e cancelar lembretes';action.onclick=()=>{if(confirm('Desvincular este WhatsApp e cancelar os lembretes pendentes?'))run('unlink')};
          }else{
            message.textContent=data.available?'Vincule seu próprio WhatsApp para anotar despesas e compromissos. Piloto sem cobrança.':'O WhatsApp oficial ainda está indisponível.';
            action.hidden=!data.available;action.textContent='Gerar vínculo';action.onclick=()=>run('pair');
          }
        }catch(e){message.textContent=e.message;action.hidden=true}finally{action.disabled=false}
      };await run();
    }
    organizer(){
      const personal=this.mode==='personal',rows=this.entries(),now=new Date();
      const upcoming=rows.filter(row=>!row.done&&work[row.kind]?.scheduled&&Date.parse(row.date)>=now.getTime())
        .sort((a,b)=>Date.parse(a.date)-Date.parse(b.date))[0];
      const monthly=rows.filter(row=>row.kind==='expense'&&new Date(row.created).getMonth()===now.getMonth()&&new Date(row.created).getFullYear()===now.getFullYear());
      const primary=personal?money.format(monthly.reduce((sum,row)=>sum+row.amount,0)):rows.filter(row=>!row.done).length;
      const summary='<header class="workspace-hero '+(personal?'personal-hero':'internal-hero')+'"><div class="workspace-intro"><h1>'+(personal?'Meu espaço pessoal':'Rotinas internas')+'</h1><p>'+
        (personal?'Suas despesas e seus compromissos.':'Campanhas, pendências e encontros da equipe.')+'</p></div><div class="workspace-art" aria-hidden="true"></div>'+
        '<dl class="workspace-pulse"><div><dt>'+(personal?'Despesas neste mês':'Atividades em aberto')+'</dt><dd>'+esc(String(primary))+'</dd></div>'+
        '<div><dt>'+(personal?'Próximo compromisso':'Próxima reunião')+'</dt><dd class="pulse-detail">'+(upcoming?esc(upcoming.title)+'<small>'+esc(when.format(new Date(upcoming.date)))+'</small>':(personal?'Nenhum agendado':'Nenhuma agendada'))+'</dd></div></dl></header>';
      const cards=this.doc.canEdit===false?'':(this.doc.allowed||categories[this.mode]).map(kind=>{
        const job=work[kind],model=models.findIndex(m=>m.key===job.model);
        return '<button class="dh-job" type="button" data-kind="'+kind+'">'+dotAvatar({model:Math.max(0,model)})+'<span><b>'+job.action+'</b><small>'+job.name+'</small></span><i aria-hidden="true">↗</i></button>';
      }).join('');
      const list=rows.map(row=>{
        const job=work[row.kind],detail=row.kind==='expense'?money.format(row.amount):row.date?when.format(new Date(row.date)):'';
        return '<li><div><small>'+job.name+'</small><strong>'+esc(row.title)+'</strong>'+(row.kind==='marketing'?['Responsável','Canal','Data prevista','Próxima ação'].map((label,i)=>{
          const value=[row.responsible,row.channel,row.plannedDate?.split('-').reverse().join('/'),row.nextAction][i];
          return value?'<small>'+label+' · '+esc(value)+'</small>':'';
        }).join(''):'')+'</div>'+(row.kind==='marketing'&&this.doc.canEdit!==false?'<button class="link" data-campaign="'+esc(row.id)+'" aria-label="Editar campanha '+esc(row.title)+'">Editar</button>':'')+
          (detail?'<span>'+esc(detail)+'</span>':'')+(row.remindAt&&!row.done?'<small>Lembrete pelo WhatsApp · '+esc(when.format(new Date(row.remindAt)))+'</small>':'')+(row.kind==='expense'?'':row.done?'<small>Concluído</small>':this.doc.canEdit===false?'':'<button class="link" data-complete="'+esc(row.id)+'" aria-label="Concluir '+esc(row.title)+'">Concluir</button>')+'</li>';
      }).join('');
      const actions=cards?'<section class="mini-office"><div class="mini-office-head"><div><h2>'+(personal?'Despesas e agenda':'Organizar atividades')+'</h2><p>'+
        (personal?'Registre seus gastos e organize seus compromissos.':'Organize campanhas, pendências contábeis e reuniões da equipe.')+'</p></div></div>'+
        '<div class="dh-jobs">'+cards+'</div></section>':'';
      const management=!personal&&!PortalSpaces.shared?'<section class="card workspace-management" aria-label="Configuração das rotinas"><div><h2>Integrações de Marketing</h2><p>Configure e teste as chaves da IA e do Editor MF.</p><button class="btn light" data-marketing-integrations>Gerenciar integrações</button></div><div><h2>Acesso da equipe</h2><p>Veja os acessos e defina quem pode consultar ou editar cada área.</p><button class="btn light" data-members>Gerenciar acessos</button></div></section>':'';
      return summary+actions+'<section class="dh-agenda space-register" id="space-register" tabindex="-1"><h2>'+(personal?'Meus registros':'Atividades da equipe')+'</h2>'+
        '<p>'+(personal?'Visível apenas para você.':this.doc.canEdit===false?'Acesso de consulta · '+this.doc.allowed.map(kind=>work[kind].name).join(', '):'Visível para quem tem acesso às rotinas desta empresa.')+'</p>'+(rows.length?'<ul>'+list+'</ul>':'<p class="dh-empty">'+
        (personal?'Sua lista começa com uma despesa ou um compromisso.':this.doc.canEdit===false?'Nenhuma atividade nas suas áreas.':'Escolha um setor para registrar a primeira atividade.')+'</p>')+'<output role="status"></output></section>'+management;
    }
    addEntry(kind,existing){
      if(!categories[this.mode]?.includes(kind))return;
      const job=work[kind];
      const id=existing?.id||crypto.randomUUID();
      let revision=this.doc.rev;
      const campaignFields=kind==='marketing'?[['Responsável','responsible','text',120],['Canal','channel','text',80],['Data prevista','plannedDate','date',10],['Próxima ação','nextAction','text',500]].map(([label,key,type,max])=>'<label class="field">'+label+'<input name="'+key+'" type="'+type+'" maxlength="'+max+'" value="'+esc(existing?.[key]||'')+'"></label>').join(''):'';
      modal(existing?'Editar campanha':job.action,'<form class="stack dh-form"><label class="field">'+job.field+'<input name="title" required maxlength="180" placeholder="Ex.: '+job.example+'"></label>'+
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
      form.oninput=e=>e.target.setCustomValidity('');
      form.onsubmit=async e=>{
        e.preventDefault();
        if(button.disabled||button.type==='button')return;
        const fields=form.elements,title=fields.title.value.trim();
        if(!title){fields.title.setCustomValidity('Informe uma descrição.');fields.title.reportValidity();return}
        const row={id,kind,title,created:Date.now(),done:false};
        if(kind==='marketing')for(const key of ['responsible','channel','plannedDate','nextAction'])row[key]=fields[key].value;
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

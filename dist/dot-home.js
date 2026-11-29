(() => {
  const modes={customer:'Atendimento',personal:'Uso pessoal',internal:'Uso interno'};
  const work={
    expense:{name:'Financeiro pessoal',action:'Anotar despesa',field:'Descrição',example:'Mercado',model:'financeiro'},
    event:{name:'Agenda pessoal',action:'Marcar compromisso',field:'Compromisso',example:'Consulta',model:'agendamento',scheduled:true},
    marketing:{name:'Marketing',action:'Planejar campanha',field:'Campanha',example:'Lançamento de dezembro',model:'comercial'},
    accounting:{name:'Contabilidade',action:'Organizar pendência',field:'Pendência',example:'Conferir as notas do mês',model:'financeiro'},
    meeting:{name:'Agenda da equipe',action:'Marcar reunião',field:'Reunião',example:'Revisão da campanha',model:'agendamento',scheduled:true}
  };
  const categories={personal:['expense','event'],internal:['marketing','accounting','meeting']};
  const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
  const when=new Intl.DateTimeFormat('pt-BR',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
  class DotHome extends HTMLElement{
    connectedCallback(){
      this.base='atenda.home.'+encodeURIComponent(AtendaAuth.user.id)+'/';
      this.mode='customer';
      try{const saved=sessionStorage.getItem(this.base+'mode');if(Object.hasOwn(modes,saved))this.mode=saved}catch{}
      this.onclick=e=>{
        const button=e.target.closest('button');
        if(!button)return;
        if(button.dataset.mode){
          if(this.mode===button.dataset.mode)return;
          this.mode=button.dataset.mode;
          try{sessionStorage.setItem(this.base+'mode',this.mode)}catch{}
          this.draw();this.querySelector('[aria-pressed="true"]').focus();
        }else if(button.dataset.kind)this.addEntry(button.dataset.kind);
        else if(button.dataset.complete)this.complete(button.dataset.complete);
      };
      this.draw();
    }
    get prefix(){return this.base+this.mode+'/'}
    entries(){
      const entries=[];
      for(const key of Object.keys(localStorage)){
        if(!key.startsWith(this.prefix))continue;
        try{
          const row=JSON.parse(localStorage.getItem(key));
          if(row.id===key.slice(this.prefix.length)&&categories[this.mode].includes(row.kind)&&typeof row.title==='string')entries.push(row);
        }catch{}
      }
      return entries.sort((a,b)=>Number(a.done)-Number(b.done)||b.created-a.created);
    }
    draw(){
      this.innerHTML='<header class="dh-title"><h1>Visão geral</h1><button type="button" class="btn light" data-open-dot aria-controls="dot-body">Conversar com o Dot</button></header>'+
        '<div class="dh-tabs" role="group" aria-label="Uso dos Dots">'+Object.entries(modes).map(([key,label])=>
          '<button type="button" data-mode="'+key+'" aria-pressed="'+(this.mode===key)+'">'+label+'</button>').join('')+'</div>'+
        (this.mode==='customer'?customerHome():this.organizer());
    }
    organizer(){
      const personal=this.mode==='personal',rows=this.entries();
      const cards=categories[this.mode].map(kind=>{
        const job=work[kind],model=models.findIndex(m=>m.key===job.model);
        return '<button class="dh-job" type="button" data-kind="'+kind+'">'+dotAvatar({model:Math.max(0,model)})+'<span><b>'+job.name+'</b><small>'+job.action+' →</small></span></button>';
      }).join('');
      const list=rows.map(row=>{
        const job=work[row.kind],detail=row.kind==='expense'?money.format(row.amount):row.date?when.format(new Date(row.date)):'';
        return '<li><div><small>'+job.name+'</small><strong>'+esc(row.title)+'</strong></div>'+
          (detail?'<span>'+esc(detail)+'</span>':'')+(row.kind==='expense'?'':row.done?'<small>Concluído</small>':'<button class="link" data-complete="'+esc(row.id)+'" aria-label="Concluir '+esc(row.title)+'">Concluir</button>')+'</li>';
      }).join('');
      return '<section class="mini-office"><div class="mini-office-head"><div><h2>'+(personal?'Meu escritório pessoal':'Escritório interno')+'</h2><p>'+
        (personal?'Registre seus gastos e organize seus compromissos.':'Organize campanhas, pendências contábeis e reuniões da equipe.')+'</p></div></div>'+
        '<div class="dh-jobs">'+cards+'</div></section><section class="dh-agenda"><h2>'+(personal?'Meus registros':'Atividades da equipe')+'</h2>'+
        '<p>Os registros ficam nesta conta, neste navegador.</p>'+(rows.length?'<ul>'+list+'</ul>':'<p class="dh-empty">'+
        (personal?'Sua lista começa com uma despesa ou um compromisso.':'Escolha um Dot acima para registrar a primeira atividade.')+'</p>')+'<output role="status"></output></section>';
    }
    addEntry(kind){
      if(!categories[this.mode]?.includes(kind))return;
      const job=work[kind];
      modal(job.action,'<form class="stack dh-form"><label class="field">'+job.field+'<input name="title" required maxlength="180" placeholder="Ex.: '+job.example+'"></label>'+
        (kind==='expense'?'<label class="field">Valor (R$)<input name="amount" inputmode="decimal" required maxlength="17" placeholder="0,00"></label>':'')+
        (job.scheduled?'<label class="field">Data e hora<input name="date" type="datetime-local" required></label>':'')+
        '<div><button class="btn">Salvar</button></div><output role="status"></output></form>');
      const form=dc.querySelector('form');
      form.oninput=e=>e.target.setCustomValidity('');
      form.onsubmit=e=>{
        e.preventDefault();
        const fields=form.elements,title=fields.title.value.trim();
        if(!title){fields.title.setCustomValidity('Informe uma descrição.');fields.title.reportValidity();return}
        const row={id:crypto.randomUUID(),kind,title,created:Date.now(),done:false};
        if(fields.amount){
          const raw=fields.amount.value.trim();
          const value=Number(raw.replace(',','.'));
          if(!/^\d+(?:[.,]\d{1,2})?$/.test(raw)||!Number.isSafeInteger(Math.round(value*100))||value<=0){
            fields.amount.setCustomValidity('Use um valor positivo, como 35,90.');fields.amount.reportValidity();return;
          }
          row.amount=value;
        }
        if(fields.date)row.date=fields.date.value;
        try{localStorage.setItem(this.prefix+row.id,JSON.stringify(row))}catch{form.querySelector('output').textContent='Não foi possível salvar neste navegador.';return}
        dialog.close();this.draw();this.querySelector('[data-kind="'+kind+'"]').focus();
      };
    }
    complete(id){
      const key=this.prefix+id;
      try{
        const row=JSON.parse(localStorage.getItem(key));
        if(row){row.done=true;localStorage.setItem(key,JSON.stringify(row))}
        this.draw();
      }catch{this.querySelector('output').textContent='Não foi possível atualizar a atividade.'}
    }
  }
  customElements.define('dot-home',DotHome);
})();

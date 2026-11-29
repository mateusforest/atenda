customElements.define('atenda-agenda',class extends HTMLElement {
  async api(body){
    const token=await AtendaAuth.access();
    const response=await fetch('/api/workspace?action=agenda',{method:body?'POST':'GET',cache:'no-store',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
    if(AtendaAuth.session?.access_token!==token)throw Error('A sessão mudou. Reabra a agenda.');
    const result=await response.json();
    if(!response.ok)throw Error(result.error||'Não foi possível acessar a agenda.');
    return result;
  }
  connectedCallback(){
    this.onclick=e=>{
      const b=e.target.closest('button[data-action]');if(!b)return;
      if(b.dataset.action==='reload')return this.load();
      if(b.dataset.action==='settings')return this.settings();
      if(b.dataset.action==='offer')return this.offer();
      this.manage(this.state.slots.find(s=>s.code===b.dataset.code));
    };
    this.load();
  }
  async load(){
    this.innerHTML='<section class="card stack" aria-busy="true">Carregando a agenda…</section>';
    try{
      this.state=await this.api();
      if(!this.isConnected)return;
      const rows=this.state.slots.map(s=>'<button type="button" class="ws-row" data-action="manage" data-code="'+esc(s.code)+'"><span><b>'+esc(s.title)+'</b><small>'+esc(s.when)+' · '+esc(s.code)+(s.contact?' · '+esc(s.contact):'')+'</small></span><span class="badge">'+(s.booked?'Reservado':'Disponível')+'</span></button>').join('');
      this.innerHTML='<section class="card stack"><div class="heading"><h2>Agendamento e Reservas</h2><div class="ws-buttons"><button class="btn light" data-action="settings">Avisos por WhatsApp</button><button class="btn" data-action="offer">Abrir horário</button></div></div><p class="muted">WhatsApp '+(this.state.enabled?'ativado':'desativado')+' · Horários de Brasília</p>'+ (rows||'<p>Nenhum horário aberto. Abra um horário para receber reservas.</p>')+'<div><button class="btn light" data-action="reload">Atualizar agenda</button></div></section>';
    }catch(e){this.innerHTML='<section class="card stack"><p role="alert">'+esc(e.message)+'</p><button class="btn light" data-action="reload">Tentar novamente</button></section>'}
  }
  form(title,fields,submit,command){
    modal(title,'<form class="stack" id="agenda-form">'+fields+'<button class="btn" type="submit">'+esc(submit)+'</button><output role="status"></output></form>');
    const f=document.querySelector('#agenda-form');
    let signature='',request='';
    f.onsubmit=async e=>{
      e.preventDefault();const b=f.querySelector('[type=submit]');if(b.disabled)return;
      b.disabled=true;
      try{
        const values=Object.fromEntries(new FormData(f)),body=command(values);
        const current=JSON.stringify(body);if(current!==signature){request=crypto.randomUUID();signature=current}
        await this.api({...body,request});if(f.isConnected&&dialog.open){dialog.close();await this.load()}
      }catch(error){f.querySelector('output').textContent=error.message}
      finally{b.disabled=false}
    };
    return f;
  }
  settings(){
    const {channel,enabled,agents}=this.state;
    const options=[['','WhatsApp principal'],...agents.map(a=>[a.id,a.name])];
    if(channel&&!agents.some(a=>a.id===channel))options.push([channel,'Dot indisponível']);
    this.form('Avisos de Agendamento e Reservas',
      '<label class="field">Enviar pelo número<select name="channel">'+options.map(([id,name])=>'<option value="'+esc(id)+'" '+(id===channel?'selected':'')+'>'+esc(name)+'</option>').join('')+'</select></label>'+
      (!agents.length?'<p>Para usar outro número, conecte-o a um Dot Agendamento ou Reservas ativo.</p>':'')+
      '<label class="field">Reservas e avisos no WhatsApp<select name="enabled"><option value="off">Desativados</option><option value="on" '+(enabled?'selected':'')+'>Ativados</option></select></label>'+
      '<p>O cliente pede horários na recepção. A confirmação e o lembrete saem pelo número escolhido. O lembrete é enviado 24 horas antes para reservas feitas com essa antecedência. Desativar cancela os avisos pendentes.</p>','Salvar remetente',v=>({op:'settings',channel:v.channel,enabled:v.enabled==='on'}));
  }
  offer(){
    this.form('Abrir horário','<label class="field">Serviço ou reserva<input name="title" required maxlength="80"></label>'+
      '<label class="field">Data e hora de Brasília<input type="datetime-local" name="start" required></label>','Disponibilizar horário',
      v=>({op:'offer',title:v.title,start:Date.parse(v.start+':00-03:00')}));
  }
  manage(s){
    if(!s)return;
    const free=this.state.slots.filter(row=>!row.booked);
    const options=s.booked?(free.length?'<option value="move">Remarcar</option>':'')+'<option value="cancel">Cancelar reserva</option>':'<option value="book">Reservar para cliente</option><option value="retire">Retirar horário da agenda</option>';
    const f=this.form(s.title,'<p>'+esc(s.when)+' · '+esc(s.code)+'</p><label class="field">Ação<select name="op">'+options+'</select></label>'+
      '<label class="field" data-field="book">WhatsApp do cliente com código do país<input type="tel" name="phone" placeholder="+55" autocomplete="tel"></label>'+
      '<label class="field" data-field="move">Novo horário<select name="target">'+free.map(r=>'<option value="'+esc(r.code)+'">'+esc(r.title)+' · '+esc(r.when)+'</option>').join('')+'</select></label>',
      'Confirmar alteração',v=>({op:v.op,code:s.code,rev:s.rev,...(v.op==='move'?{target:v.target}:v.op==='book'?{phone:v.phone}:{})}));
    function update(){for(const label of f.querySelectorAll('[data-field]')){const show=label.dataset.field===f.elements.op.value;label.style.display=show?'':'none';label.lastElementChild.disabled=!show;label.lastElementChild.required=show}}
    f.elements.op.onchange=update;update();
  }
});

let selectedWhatsApp='';
const editorTestInbox=document.documentElement?.hasAttribute('data-editor-inbox');
const readOnlyEditorInbox=editorTestInbox||document.documentElement?.hasAttribute('data-editor-portal-preview');
function inboxURL(query='',channel=selectedWhatsApp){
  if(editorTestInbox)return '/editor-mf-local/conversas/data'+query;
  const url=new URL('/api/inbox'+query,location.origin);
  if(channel)url.searchParams.set('channel',channel);
  return url.pathname+url.search;
}
async function whatsappInboxRequest(query, options={}, channel=selectedWhatsApp) {
  const response = await fetch(inboxURL(query,channel), {
    ...options,cache:'no-store',
    headers:editorTestInbox?{}:{'Content-Type':'application/json',Authorization:'Bearer '+await AtendaAuth.access()}
  });
  const result=await response.json().catch(()=>({}));
  if(!response.ok) throw Object.assign(Error(result.error||'Consulta ao WhatsApp indisponível.'),{status:response.status,code:result.code});
  return result;
}
// Número fora do gateway: mostra o motivo e o caminho para gerar um novo QR Code.
function showDisconnected(target,error){
  const button=document.createElement('button');
  button.type='button';button.className='btn wa-reconnect';button.textContent='Conectar o WhatsApp';
  button.onclick=()=>go('channel');
  target.replaceChildren(document.createTextNode(error.message+' '),button);
}

const clockFormat = new Intl.DateTimeFormat('pt-BR', {hour:'2-digit', minute:'2-digit'});
const dateFormat = new Intl.DateTimeFormat('pt-BR', {day:'2-digit', month:'2-digit', year:'2-digit'});
function messageDate(value) {
  if (value == null || value === '') return null;
  const numeric = Number(value);
  const date = new Date(Number.isFinite(numeric) ? numeric * (numeric < 1e11 ? 1000 : 1) : value);
  return Number.isNaN(date.getTime()) ? null : date;
}
function timestamp(date, full = false) {
  const el = document.createElement('time');
  el.dateTime = date.toISOString();
  el.title = date.toLocaleString('pt-BR');
  const today = date.toDateString() === new Date().toDateString();
  el.textContent = full ? dateFormat.format(date)+' · '+clockFormat.format(date)
    : (today ? clockFormat : dateFormat).format(date);
  return el;
}
const foldContact = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
function agentRequest(op,fields,signal) {
  return whatsappInboxRequest('',{method:'POST',body:JSON.stringify({op,...fields}),signal});
}
function agentProfile(agent){
  const keys=['name','goal','greeting','question','tone','pace','knowledge','handoff'];
  return {...Object.fromEntries(keys.map(key=>[key,String(agent[key]||'').slice(0,key==='goal'?4000:2000)])),guidelines:Empresa.guidelines,companyFacts:Empresa.companyFacts,
    functions:memberRoles(agent).map(r=>({name:r.label,goal:models[r.model].goal,question:r.question}))};
}
function contactAvatar(item) {
  const name = item.name || item.jid.split('@')[0];
  const avatar = document.createElement('span');
  avatar.className = 'avatar a'+(name.codePointAt(0) % 3);
  avatar.setAttribute('aria-hidden', 'true');
  avatar.textContent = /^\+?\d+$/.test(name) ? '#' : name.trim().split(/\s+/).slice(0,2).map(w=>Array.from(w)[0]).join('').toLocaleUpperCase('pt-BR');
  if (item.photo) {
    const img = document.createElement('img');
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.loading = 'lazy';
    img.onerror = () => img.remove();
    img.src = item.photo;
    avatar.append(img);
  }
  return avatar;
}
function conversationRow(item, open) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'wa-conversation';
  button.dataset.jid = item.jid;
  const name = item.name || item.jid.split('@')[0];
  const copy = document.createElement('span'), heading = document.createElement('strong'), preview = document.createElement('span');
  copy.className = 'wa-copy';
  heading.textContent = name;
  if(item.handoffStatus==='waiting')heading.append(' · Aguardando equipe');
  else if(item.handoffStatus==='closed')heading.append(' · Encerrado');
  else if(item.handoffStatus==='assigned')heading.append(' · Com '+item.responsible);
  else if(item.withTeam)heading.append(' · Com equipe');else if(item.responsible)heading.append(' · '+item.responsible);
  preview.textContent = item.preview === '[Mensagem de mídia]' ? 'Mensagem de mídia' : item.preview;
  copy.append(heading, preview);
  button.append(contactAvatar(item), copy);
  const date = messageDate(item.time);
  if (date) button.append(timestamp(date));
  button.onclick = open;
  return button;
}

class WhatsAppOverview extends HTMLElement {
  connectedCallback() {
    this.scope='all';
    this.onclick=e=>{
      if(e.target.closest('[data-open-recent]'))return openWhatsAppInbox(this.scope);
      const filter=e.target.closest('[data-scope]');
      if(!filter||filter.dataset.scope===this.scope)return;
      this.scope=filter.dataset.scope;
      for(const button of this.querySelectorAll('[data-scope]'))button.setAttribute('aria-pressed',String(button===filter));
      this.request.abort();clearTimeout(this.timer);
      this.request=new AbortController();this.previous=null;
      this.querySelector('.wa-recent').replaceChildren();
      this.querySelector('.wa-feedback').textContent='Consultando WhatsApp…';this.refresh();
    };
    this.request=new AbortController();
    this.previous=null;
    this.conversationCount=null;
    this.resumeOnStatus=false;
    accountChannel.subscribe(this);
    this.onVisibility=()=>{
      clearTimeout(this.timer);
      this.request.abort();
      this.request=new AbortController();
      if(!document.hidden)this.refresh();
    };
    document.addEventListener('visibilitychange',this.onVisibility);
    if(!document.hidden)this.refresh();
  }
  disconnectedCallback() {
    accountChannel.remove(this);
    document.removeEventListener('visibilitychange',this.onVisibility);
    this.request.abort();
    clearTimeout(this.timer);
  }
  paint(channel=this.channel){
    this.channel=channel;
    if(channel?.state==='connected'&&this.resumeOnStatus&&!document.hidden){
      this.refresh();
    }
    const box=this.querySelector('[data-first-conversation]');
    const pair=channel?.state==='offline'&&channel.canPair;
    const firstMessage=channel?.state==='connected'&&this.conversationCount===0;
    const retry=channel?.state==='unknown'&&!this.conversationCount;
    box.hidden=!(pair||firstMessage||retry);
    if(box.hidden)return;
    const heading=box.querySelector('h2'),detail=box.querySelector('p'),button=box.querySelector('button');
    if(retry){
      heading.textContent='Confira a conexão do WhatsApp';
      detail.textContent='Ainda não conseguimos consultar seu número. Tente novamente para continuar.';
      button.textContent='Consultar conexão';
      button.onclick=()=>accountChannel.refresh();
      return;
    }
    heading.textContent=pair?'Conecte o WhatsApp da empresa':'Receba sua primeira mensagem';
    detail.textContent=pair?'Abra o QR Code da Atenda e escaneie pelo WhatsApp que vai atender seus clientes.':'Seu número está conectado. Envie um oi de outro celular e acompanhe a chegada em Conversas.';
    button.textContent=pair?'Abrir conexão do WhatsApp':'Abrir conversas';
    button.onclick=()=>go(pair?'channel':'chat');
  }
  async refresh() {
    const signal=this.request.signal;
    this.resumeOnStatus=false;
    const output=this.querySelector('.wa-feedback');
    const list=this.querySelector('.wa-recent');
    try {
      const {counts,chats,activity}=await whatsappInboxRequest('?view=chats&scope='+this.scope,{signal});
      if(signal.aborted)return;
      this.conversationCount=counts.total;
      this.paint();
      this.querySelector('office-glimpse')?.setActivity?.(activity);
      for(const number of this.querySelectorAll('[data-count]')) {
        number.textContent=String(counts[number.dataset.count]).padStart(2,'0');
      }
      const recent=chats.slice(0,4), fingerprint=JSON.stringify(recent);
      if(this.previous!==fingerprint){
        list.replaceChildren(...recent.map(chat=>conversationRow(chat,()=>openWhatsAppInbox('all',chat))));
        this.previous=fingerprint;
      }
      output.textContent=recent.length?'':({waiting:'Nenhuma conversa aguardando resposta.',answered:'Nenhuma conversa respondida ainda.',all:'Nenhuma conversa no WhatsApp ainda.'})[this.scope];
    }catch(error){
      if(signal.aborted)return;
      this.querySelector('office-glimpse')?.setActivity?.(null);
      this.previous=null;
      list.replaceChildren();
      for(const number of this.querySelectorAll('[data-count]'))number.textContent='—';
      output.textContent=error.message;
      if(error.code==='disconnected')this.paint({state:'offline',canPair:true});
      if([401,403].includes(error.status)){
        this.resumeOnStatus=true;
        return;
      }
    }
    this.timer=setTimeout(()=>this.refresh(),this.channel?.state==='connected'?6000:30000);
  }
}
customElements.define('whatsapp-overview', WhatsAppOverview);

class WhatsAppInbox extends HTMLElement {
  connectedCallback(){
    this.selected=null;
    this.innerHTML = `
      <div class="wa-toolbar wa-list-tools"><h2>Caixa de entrada</h2><select aria-label="Filtrar conversas do WhatsApp">
        <option value="all">Todas as conversas</option><option value="waiting">Aguardando resposta</option><option value="answered">Respondidas</option><option value="team">Com equipe</option></select><label class="wa-search">
        <svg class="ico" aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
        <input type="search" aria-label="Buscar conversa no WhatsApp" placeholder="Buscar nome ou número">
      </label></div>
      <p class="wa-feedback" role="status"></p><div class="wa-list"></div>
      <div class="wa-paging" hidden><button type="button" class="link">Anterior</button><button type="button" class="link">Próxima</button></div>
      <section class="wa-history" hidden><button type="button" class="link">‹ Voltar às conversas</button>
        <h3 tabindex="-1"></h3><div class="bubbles" aria-label="Histórico" tabindex="0"></div>
        <div class="wa-toolbar wa-agent"><label class="field">Agente da sugestão<select></select></label><button type="button" class="btn light">Sugerir resposta</button></div>
        <div data-assignment hidden><strong></strong><p></p><button type="button" class="btn">Assumir atendimento</button><button type="button" data-finish class="btn light" hidden>Encerrar atendimento</button></div>
        <div data-team hidden><strong>Com equipe</strong> · Responda abaixo ou <button class="link" type="button">retome com o agente</button>.</div>
        <form class="compose"><input aria-label="Sua resposta no WhatsApp" placeholder="Escreva uma resposta…" maxlength="4000" required autocomplete="off"><button class="btn">Enviar</button></form>
        <output role="status"></output></section>`;
    this.search = this.querySelector('[type=search]');
    this.scope = this.querySelector('.wa-toolbar select');
    if(document.documentElement.hasAttribute('data-local-nina-archive'))this.scope.add(new Option('Encerrados','closed'));
    this.page = 1;
    this.scope.onchange = ()=>this.changePage(1);
    this.paging=this.querySelector('.wa-paging');
    const [prev,next]=this.paging.children;
    prev.onclick=()=>this.changePage(this.page-1);
    next.onclick=()=>this.changePage(this.page+1);
    this.search.oninput = () => this.showList();
    this.rows = [];
    this.list=this.querySelector('.wa-list');
    this.pane=this.querySelector('.wa-history');
    this.status=this.querySelector('p');
    this.form=this.querySelector('form');
    this.input=this.form.querySelector('input');
    this.agents=this.querySelector('.wa-agent select');
    this.suggest=this.querySelector('.wa-agent button');
    if(!editorTestInbox)for(const a of data.team.filter(a=>a.licensed&&!a.paused))this.agents.add(new Option(a.name,a.id));
    this.agents.onchange=()=>{
      if(this.selected)sessionStorage.setItem(this.agentChoiceKey(this.selected),this.agents.value);
      this.suggest.disabled=true;this.refresh();
    };
    this.assignment=this.querySelector('[data-assignment]');
    this.assignment.querySelector('button').onclick=async e=>{
      const signal=this.actions.signal,button=e.currentTarget;button.disabled=true;
      try{await agentRequest('claim',{jid:this.selected.jid},signal)}
      catch(error){if(!signal.aborted)this.pane.querySelector('output').textContent=error.message}
      finally{if(!signal.aborted)await this.refresh();button.disabled=false}
    };
    this.finish=this.assignment.querySelector('[data-finish]');
    this.finish.onclick=async()=>{
      const signal=this.actions.signal;
      if(this.finish.disabled||!this.selected)return;
      this.finish.disabled=true;
      const output=this.pane.querySelector('output');
      try{
        await agentRequest('finish',{jid:this.selected.jid,expectedCount:this.messageCount},signal);
        if(!signal.aborted)output.textContent='';
      }catch(error){if(!signal.aborted)output.textContent=error.message}
      finally{if(!signal.aborted){await this.refresh();this.finish.disabled=false}}
    };
    this.team=this.querySelector('[data-team]');
    this.team.querySelector('button').onclick=async()=>{
      const signal=this.actions.signal,button=this.team.querySelector('button');
      if(!this.latest)return;button.disabled=true;
      try{await agentRequest('release',{jid:this.selected.jid,messageId:this.latest.id},signal);if(!signal.aborted)await this.refresh()}
      catch(e){if(!signal.aborted)this.pane.querySelector('output').textContent=e.message}
      finally{button.disabled=false}
    };
    this.suggest.onclick=()=>this.suggestReply();
    this.pane.querySelector('button').onclick=()=>this.select(null);
    this.form.onsubmit=e=>{e.preventDefault();this.reply()};
    this.drafts=new Map();
    this.pending=new Map();
    this.select(null);
  }
  disconnectedCallback(){clearTimeout(this.timer);this.request?.abort();this.releaseChat()}
  agentChoiceKey(chat){return 'atenda.agente.'+AtendaAuth.user.id+'.'+chat.jid}
  releaseChat(){
    this.actions?.abort();
    for(const url of this.mediaUrls||[])URL.revokeObjectURL(url);
    this.mediaUrls=[];
  }
  changePage(page){
    this.page=page;
    this.rows=[];this.list.replaceChildren();this.paging.hidden=true;
    this.previous=null;this.status.textContent='Carregando…';
    this.refresh();
  }
  select(chat){
    this.releaseChat();this.actions=new AbortController();this.latest=null;this.generating=false;
    this.suggest.disabled=true;
    this.restoreJid=this.selected?.jid;
    if(this.selected)this.drafts.set(this.selected.jid,this.input.value);
    this.selected=chat;
    this.search.parentElement.hidden = !!chat;
    this.scope.hidden=!!chat;
    this.paging.hidden=true;
    this.list.hidden=!!chat;
    this.pane.hidden=!chat;
    this.previous=null;
    this.status.textContent='Carregando…';
    if(chat){
      this.assignment.hidden=true;this.form.hidden=true;this.suggest.closest('.wa-agent').hidden=true;
      this.team.hidden=true;
      const saved=editorTestInbox?'':sessionStorage.getItem(this.agentChoiceKey(chat));
      const options=Array.from(this.agents.options);
      this.agents.value=options.find(o=>o.value===saved)?.value||options[0]?.value||'';
      this.agents.disabled=!options.length;
      this.pane.querySelector('h3').replaceChildren(contactAvatar(chat),document.createTextNode(chat.name));
      this.pane.querySelector('h3').focus({preventScroll:true});
      this.pane.querySelector('.bubbles').replaceChildren();
      this.input.value=this.drafts.get(chat.jid)||'';
      this.pane.querySelector('output').textContent='';
      this.form.querySelector('button').disabled=false;
    }
    this.refresh();
  }
  showList() {
    if (this.selected) return;
    const query = foldContact(this.search.value.trim());
    const matches = this.rows.filter(row => foldContact(row.name).includes(query) || row.jid.split('@')[0].includes(query));
    const focusJid = this.restoreJid || document.activeElement?.dataset.jid;
    this.list.replaceChildren(...matches.map(row => conversationRow(row, () => this.select(row))));
    if (focusJid) {
      const button = Array.from(this.list.children).find(row => row.dataset.jid === focusJid);
      (button || this.search).focus({preventScroll:true});
      this.restoreJid = null;
    }
    this.status.textContent = matches.length ? '' : query ? 'Nenhuma conversa encontrada.' : this.scope.value==='closed'?'Nenhum atendimento encerrado.':'Aguardando a primeira conversa no WhatsApp.';
  }
  async refresh(){
    clearTimeout(this.timer);
    this.request?.abort();
    const request=this.request=new AbortController(), chat=this.selected;
    try{
      const query=chat?'?view=history&jid='+encodeURIComponent(chat.jid):'?view=chats&scope='+this.scope.value+'&page='+this.page;
      const agent=chat&&!editorTestInbox&&findMember(this.agents.value);
      let result=agent?await agentRequest('review',{jid:chat.jid,profile:{handoff:agent.handoff}},request.signal):await whatsappInboxRequest(query,{signal:request.signal});
      if(request!==this.request||!this.isConnected)return;
      // The history remains available when the connector cannot supply an agent review.
      const missingReview=agent&&!Array.isArray(result?.messages);
      if(missingReview){
        this.suggest.disabled=true;
        result=await whatsappInboxRequest(query,{signal:request.signal});
        if(request!==this.request||!this.isConnected)return;
      }
      const rows=chat?result?.messages:result?.chats;
      if(!Array.isArray(rows))throw Error(chat?'Não foi possível carregar o histórico desta conversa.':'Não foi possível carregar as conversas.');
      if(!chat){
        this.paging.hidden=this.page===1&&!result.more;
        this.paging.children[0].disabled=this.page<=1;
        this.paging.children[1].disabled=!result.more;
      }else if(result.name&&result.name!==chat.name||result.photo!==undefined&&chat.photo!==result.photo){
        if(result.name)chat.name=result.name;
        if(result.photo!==undefined)chat.photo=result.photo;
        this.pane.querySelector('h3').replaceChildren(contactAvatar(chat),document.createTextNode(chat.name));
      }
      if(chat) this.status.textContent=rows.length?'':'Nenhuma mensagem neste histórico.';
      if(chat){
        this.latest=rows.at(-1);this.messageCount=rows.length;
        const assignment=result.assignment;
        this.assignment.hidden=!assignment;
        this.form.hidden=readOnlyEditorInbox||!!assignment&&!assignment.canReply;
        this.suggest.closest('.wa-agent').hidden=readOnlyEditorInbox||!!assignment;
        this.team.hidden=!result.withTeam||!!assignment;
        if(assignment){
          const closed=assignment.status==='closed';
          this.finish.hidden=!assignment.canFinish;
          const automatic=assignment.status==='auto',newChat=assignment.status==='new';
          this.assignment.querySelector('strong').textContent=newChat?'Aguardando o primeiro contato':automatic?'Em atendimento com '+(assignment.station||'o Dot'):closed?'Encerrado por '+assignment.agent:assignment.status==='waiting'?'Aguardando alguém da equipe':'Em atendimento com '+assignment.agent;
          const path=[assignment.entry||'Recepção',assignment.station,'Equipe'].filter((name,i,a)=>name&&name!==a[i-1]).join(' → ');
          this.assignment.querySelector('p').textContent=newChat?'Envie uma mensagem pela mesa local para iniciar.':closed?'O histórico fica disponível em Conversas › Encerrados.':automatic?'As mensagens aparecem aqui conforme a conversa acontece.':path+' · '+assignment.reason;
          const claim=this.assignment.querySelector('button');claim.hidden=assignment.status!=='waiting';claim.textContent='Assumir como '+assignment.operator;
        }
        this.suggest.disabled=missingReview||result.withTeam||this.generating||!this.agents.value||!this.latest||this.latest.fromMe||!!(this.latest.voice&&!this.latest.voice.transcript);
      }
      const fingerprint=JSON.stringify(rows);
      if(fingerprint!==this.previous){
        this.previous=fingerprint;
        if(chat){
          const bubbles=this.pane.querySelector('.bubbles');
          const atEnd=!bubbles.children.length||bubbles.scrollHeight-bubbles.clientHeight-bubbles.scrollTop<40;
          bubbles.replaceChildren(...rows.map(message=>{
            const line=document.createElement('div');line.className='bubble '+(message.fromMe?'out':'');
            if(message.speaker){const who=document.createElement('strong');who.className='wa-speaker';who.textContent=message.speaker;line.append(who)}
            if(message.voice?.transcript){
              const label=document.createElement('strong');
              label.className='wa-speaker';
              label.textContent='Transcrição do áudio';
              line.append(label);
            }
            line.append(document.createTextNode(message.text));
            if(message.voice)this.decorateVoice(line,message,chat);
            const date = messageDate(message.time);
            if (date) line.append(timestamp(date, true));
            return line;
          }));
          if(atEnd)bubbles.scrollTop=bubbles.scrollHeight;
        }else{
          this.rows = rows;
          this.showList();
        }
      }
    }catch(error){
      if(request.signal.aborted||request!==this.request||!this.isConnected)return;
      this.previous = null;
      if(error.code==='disconnected'){
        this.rows=[];this.list.replaceChildren();
        showDisconnected(this.status,error);
        if(this.isConnected&&request===this.request)this.timer=setTimeout(()=>this.refresh(),30000);
        return;
      }
      this.status.textContent=error.message;
      if([401,403].includes(error.status)){this.rows=[];this.list.replaceChildren();this.pane.hidden=true;this.search.disabled=true;return}
    }
    if(this.isConnected&&request===this.request)this.timer=setTimeout(()=>this.refresh(),6000);
  }
  decorateVoice(line,message,chat){
    const state=message.voice, signal=this.actions.signal;
    const controls=document.createElement('div'), play=document.createElement('button');
    play.type='button';play.className='link';play.textContent='Ouvir áudio';
    controls.append(play);line.append(controls);
    const args={jid:chat.jid,messageId:message.id};
    play.onclick=async()=>{
      play.disabled=true;play.textContent='Carregando áudio…';
      try{
        const parts=[];let offset=0,size;
        do{
          const result=await agentRequest('audio',{...args,offset},signal);
          const bytes=Uint8Array.from(atob(result.bytes),c=>c.charCodeAt(0));
          if(!bytes.length||result.size>16*1024*1024||size!==undefined&&size!==result.size)throw Error('Arquivo de áudio inválido.');
          parts.push(bytes);offset+=bytes.length;size=result.size;
        }while(offset<size);
        if(signal.aborted||!play.isConnected)return;
        const audio=document.createElement('audio');audio.controls=true;
        audio.src=URL.createObjectURL(new Blob(parts));this.mediaUrls.push(audio.src);
        play.replaceWith(audio);audio.play().catch(()=>{});
      }catch(e){if(!signal.aborted){play.disabled=false;play.textContent='Tentar ouvir novamente';this.pane.querySelector('output').textContent=e.message}}
    };
    if(state.transcript)return;
    if(state.pending){controls.append(' · Transcrevendo…');return}
    const transcribe=document.createElement('button');transcribe.type='button';transcribe.className='link';
    transcribe.textContent=state.issue?'Tentar transcrever novamente':'Transcrever';
    if(state.issue)controls.append(document.createTextNode(' · '+state.issue+' '));
    controls.append(transcribe);
    transcribe.onclick=async()=>{
      transcribe.disabled=true;
      try{await agentRequest('voice',args,signal);if(!signal.aborted)this.refresh()}
      catch(e){if(!signal.aborted){transcribe.disabled=false;this.pane.querySelector('output').textContent=e.message}}
    };
  }
  async suggestReply(){
    const a=findMember(this.agents.value),signal=this.actions.signal, latest=this.latest;
    if(!a||!latest||this.suggest.disabled)return;
    const output=this.pane.querySelector('output');
    if(this.input.value.trim()){output.textContent='Guarde ou limpe seu rascunho antes de pedir uma sugestão.';return}
    this.generating=true;this.suggest.disabled=true;this.agents.disabled=true;output.textContent='Preparando sugestão…';
    try{
      const result=await agentRequest('suggest',{agent:a.id,jid:this.selected.jid,messageId:latest.id,profile:agentProfile(a)},signal);
      if(signal.aborted)return;
      if(result.handoff){this.team.hidden=false;output.textContent='Esta conversa aguarda a equipe.';return}
      if(this.input.value||latest.id!==this.latest?.id){output.textContent='A conversa ou o rascunho mudou. Confira antes de pedir outra sugestão.';return}
      this.input.value=result.text;output.textContent=(result.model==='roteiro'?'Abertura configurada':result.model==='gpt-6-luna'?'Luna':result.level==='boost'?'Motor local · Boost':result.level==='standard'?'Motor local · Padrão':'Motor local')+' · Sugestão pronta para revisar e enviar.';this.input.focus();
    }catch(e){if(!signal.aborted)output.textContent=e.message}
    finally{if(!signal.aborted){this.generating=false;this.agents.disabled=false;this.refresh()}}
  }
  async reply(){
    const chat=this.selected,text=this.input.value.trim(),button=this.form.querySelector('button');
    if(!chat||!text||button.disabled)return;
    let attempt=this.pending.get(chat.jid);
    if(attempt?.text!==text){attempt={requestId:crypto.randomUUID(),text};this.pending.set(chat.jid,attempt)}
    button.disabled=true;
    const output=this.pane.querySelector('output');
    output.textContent='Enviando…';
    try{
      const result=await whatsappInboxRequest('',{method:'POST',body:JSON.stringify({jid:chat.jid,...attempt})});
      this.pending.delete(chat.jid);this.drafts.delete(chat.jid);
      if(this.selected!==chat||!this.isConnected)return;
      if(this.input.value.trim()===text)this.input.value='';
      output.textContent=result.simulated?'Resposta enviada na simulação local.':'Resposta enviada pelo WhatsApp.';
      this.refresh();
    }catch(error){
      if(this.selected===chat&&this.isConnected)output.textContent=error.message;
    }finally{if(this.selected===chat&&this.isConnected)button.disabled=false}
  }
}
customElements.define('whatsapp-inbox',WhatsAppInbox);

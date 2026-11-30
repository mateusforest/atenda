const PortalSpaces=(()=>{
  let companies=[],prefs,mode='customer',owner='',shared=false,selectionKey;
  async function request(action,scope,body,company){
    const q=new URLSearchParams({action});
    if(scope)q.set('scope',scope);
    if(company)q.set('company',company);
    const response=await fetch('/api/workspace?'+q,{method:body?'POST':'GET',cache:'no-store',
      signal:body?undefined:AbortSignal.timeout(20000),
      headers:{Authorization:'Bearer '+await AtendaAuth.access(),'Content-Type':'application/json'},
      body:body?JSON.stringify(body):undefined});
    const value=await response.json().catch(()=>null);
    if(!value)throw Object.assign(Error('O servidor não confirmou a operação. Atualize o espaço.'),{status:response.ok?502:response.status});
    if(!response.ok)throw Object.assign(Error(value.error||'Não foi possível acessar o espaço.'),{status:response.status});
    return value;
  }
  async function init(){
    const user=AtendaAuth.user;
    selectionKey='atenda.espaco.'+user.id;
    owner=new URLSearchParams(location.search).get('empresa')||user.id;
    shared=owner!==user.id;
    prefs=await request('spaces','preferences');
    if(shared){
      await request('spaces','directory',{},owner);
      companies=(await request('spaces','directory')).companies;
      if(!companies.some(c=>c.id===owner))throw Error('O acesso a esta empresa está indisponível.');
      mode='internal';
    }
    AtendaAuth.remember(user,prefs.state.space);
    if(!shared){
      const deep=!!location.hash&&location.hash!=='#visao-geral';
      const area=new URLSearchParams(location.search).get('area')||sessionStorage.getItem(selectionKey);
      mode=prefs.state.space==='personal'?'personal':prefs.state.internal&&(!prefs.state.customer||!deep&&area==='internal')?'internal':'customer';
    }
    document.getElementById('space-settings').onclick=shared?()=>location.assign('/portal'):settings;
    const menu=document.querySelector('.workspace-menu');
    menu.addEventListener('click',event=>{if(event.target.closest('a,button'))menu.open=false});
    document.addEventListener('pointerdown',event=>{if(!menu.contains(event.target))menu.open=false});
    menu.onkeydown=event=>{if(event.key==='Escape'){menu.open=false;menu.querySelector('summary').focus()}};
    header();
  }
  function header(){
    if(!prefs)return;
    const badge=document.getElementById('portal-space');
    badge.textContent=shared?'Equipe convidada':prefs.state.space==='personal'?'Pessoal':'Empresa';
    const area=document.getElementById('company-area');
    area.replaceChildren();
    if(!shared&&prefs.state.space==='company'){
      for(const [id,label] of [['customer','Atendimento a clientes'],['internal','Rotinas da equipe']]){
        if(!prefs.state[id])continue;
        const b=document.createElement('button');b.type='button';b.textContent=label;b.setAttribute('aria-pressed',String(mode===id));b.onclick=()=>switchTo(id);area.append(b);
      }
    }
    const account=document.getElementById('space-settings');
    account.textContent=shared?'Voltar à minha conta':'Trocar conta';
    document.body.classList.toggle('organizer-space',mode!=='customer');
  }
  function switchTo(value){
    if(companies.some(c=>c.id===value)){location.assign('/portal?empresa='+encodeURIComponent(value));return}
    if(value===mode||shared||prefs.state.space!=='company'||!['customer','internal'].includes(value)||!prefs.state[value])return;
    const current=new URL(location.href);
    current.searchParams.set('area',mode);
    history.replaceState(null,'',current);
    const next=new URL(current);
    next.searchParams.set('area',value);
    next.hash='visao-geral';
    sessionStorage.setItem(selectionKey,value);
    location.assign(next);
  }
  async function loadDirectory(section){
    section.hidden=false;
    section.textContent='Consultando equipes…';
    try{
      const result=await request('spaces','directory');
      if(!section.isConnected)return;
      const heading=document.createElement('h3');
      heading.textContent='Equipes com acesso';
      const links=result.companies.map(company=>{
        const link=document.createElement('a');
        link.className='btn light';
        link.href='/portal?empresa='+encodeURIComponent(company.id);
        link.textContent=company.name;
        return link;
      });
      companies=result.companies;
      section.hidden=!links.length;
      section.replaceChildren(heading,...links);
    }catch(error){
      if(!section.isConnected)return;
      const message=document.createElement('p'),retry=document.createElement('button');
      message.textContent=error.name==='TimeoutError'?'A consulta de equipes demorou.':error.message;
      retry.type='button';retry.className='btn light';retry.textContent='Consultar equipes novamente';
      retry.onclick=()=>loadDirectory(section);
      section.replaceChildren(message,retry);
    }
  }
  function settings(){
    if(shared)return;
    const names={personal:'Pessoal',company:'Empresa'};
    const list=AtendaAuth.accounts().map(a=>'<button class="ws-row" type="button" data-account="'+esc(a.id)+'" '+(a.id===AtendaAuth.user.id?'disabled':'')+'><span><b>'+esc(a.email)+'</b><small>'+esc(names[a.type]||'Conta Atenda')+'</small></span>'+(a.id===AtendaAuth.user.id?'Conta atual':'Entrar')+'</button>').join('');
    modal('Contas conectadas','<div class="stack" id="account-options">'+list+
      '<a class="btn" href="/login?conectar=1">Conectar outra conta</a>'+
      (AtendaAuth.trusted?'<p>Contas lembradas neste navegador. Use Sair para desconectá-las.</p>':'<button class="btn light" data-trust>Manter contas conectadas neste navegador</button>')+
      '<div data-directory role="status"></div>'+
      (prefs.state.space==='company'?'<details><summary>Áreas desta empresa</summary><form class="stack"><label><input type="checkbox" name="customer"> Atendimento a clientes</label><label><input type="checkbox" name="internal"> Rotinas da equipe</label><button class="btn">Salvar áreas</button></form></details>':'')+
      (prefs.hasArchive?'<button class="btn light" data-archive>Baixar meus registros pessoais anteriores</button>':'')+'<output role="status"></output></div>');
    const box=dc.querySelector('#account-options');
    loadDirectory(box.querySelector('[data-directory]'));
    const trust=box.querySelector('[data-trust]');
    if(trust)trust.onclick=async()=>{trust.disabled=true;try{
      const missing=await AtendaAuth.trust();settings();
      if(missing)dc.querySelector('output').textContent='Reconecte as contas cuja sessão já expirou.';
    }catch(e){box.querySelector('output').textContent=e.message;trust.disabled=false}};
    const archive=box.querySelector('[data-archive]');
    if(archive)archive.onclick=async()=>{try{
      const data=await request('spaces','legacy-personal');
      const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
      a.href=url;a.download='registros-pessoais-atenda.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(e){box.querySelector('output').textContent=e.message}};
    for(const b of box.querySelectorAll('[data-account]'))b.onclick=async()=>{
      if(box.dataset.busy)return;box.dataset.busy='1';
      try{
        if(await AtendaAuth.selectAccount(b.dataset.account)){location.replace('/portal');return}
        const account=AtendaAuth.accounts().find(a=>a.id===b.dataset.account);
        sessionStorage.setItem('atenda.conectar.email',account?.email||'');location.assign('/login?conectar=1');
      }catch(e){box.querySelector('output').textContent=e.message}finally{delete box.dataset.busy}
    };
    const f=box.querySelector('form');
    if(f){
      for(const k of ['customer','internal'])f.elements[k].checked=prefs.state[k];
      f.onsubmit=async e=>{e.preventDefault();try{
        await request('spaces','preferences',{rev:prefs.rev,value:{space:'company',customer:f.elements.customer.checked,internal:f.elements.internal.checked}});location.reload();
      }catch(error){box.querySelector('output').textContent=error.message}};
    }
  }
  async function members(){
    if(shared)return;
    modal('Acesso da equipe','<div class="stack" id="space-members"><output role="status">Consultando acessos…</output></div>');
    const box=dc.querySelector('#space-members');
    const labels={marketing:'Marketing',accounting:'Contabilidade',meeting:'Reuniões da equipe'};
    try{
      let doc=await request('spaces','members');
      function draw(){
        box.innerHTML='<p>O colega precisa entrar com o mesmo e-mail cadastrado abaixo.</p><div class="field"><label for="space-invite-url">Link para a equipe</label><div class="invite-link"><input id="space-invite-url" readonly><button type="button" class="btn light" data-copy>Copiar link</button></div></div><form class="stack"><label class="field">E-mail de acesso do colega<input name="email" type="email" required></label>'+
          '<fieldset class="team-areas"><legend>Áreas permitidas</legend>'+Object.entries(labels).map(([id,label])=>'<label><input type="checkbox" name="kind" value="'+id+'"> '+label+'</label> ').join('')+'</fieldset>'+
          '<label class="field">Permissão<select name="level"><option value="read">Consultar</option><option value="edit">Consultar e editar</option></select></label><button class="btn">Salvar acesso</button></form><h3>Contas com acesso</h3><ul></ul>'+(!doc.state.emails.length?'<p>Nenhum colega tem acesso ainda.</p>':'')+'<output role="status"></output>';
        box.querySelector('input[readonly]').value=location.origin+'/portal?empresa='+encodeURIComponent(owner);
        box.querySelector('[data-copy]').onclick=async()=>{
          const input=box.querySelector('input[readonly]'),status=box.querySelector('output');
          try{await navigator.clipboard.writeText(input.value);status.textContent='Link da equipe copiado.'}
          catch{input.focus();input.select();status.textContent='O link está selecionado para copiar.'}
        };
        const f=box.querySelector('form');
        for(const email of doc.state.emails){
          const g=doc.state.permissions?.[email]||{kinds:Object.keys(labels),edit:true};
          const li=document.createElement('li'),edit=document.createElement('button'),remove=document.createElement('button');
          edit.className=remove.className='link';edit.textContent='Editar acesso';remove.textContent='Remover';
          edit.onclick=()=>{f.elements.email.value=email;f.elements.level.value=g.edit?'edit':'read';for(const input of f.querySelectorAll('[name=kind]'))input.checked=g.kinds.includes(input.value)};
          remove.onclick=()=>change({op:'remove',email});
          li.append(email+' · '+g.kinds.map(k=>labels[k]).join(', ')+' · '+(g.edit?'Edição':'Consulta')+' ',edit,' ',remove);
          box.querySelector('ul').append(li);
        }
        f.onsubmit=e=>{e.preventDefault();change({op:'allow',email:f.elements.email.value,kinds:new FormData(f).getAll('kind'),edit:f.elements.level.value==='edit'})};
      }
      async function change(input){
        if(box.dataset.busy)return;
        box.dataset.busy='1';
        try{doc=await request('spaces','members',{rev:doc.rev,...input});if(box.isConnected){draw();box.querySelector('output').textContent='Acesso atualizado.'}}
        catch(e){
          if(e.status===409)try{doc=await request('spaces','members');if(box.isConnected)draw()}catch{}
          if(box.isConnected)box.querySelector('output').textContent=e.status===409?'A lista foi atualizada. Confira os acessos e tente novamente.':e.message;
        }finally{delete box.dataset.busy}
      }
      draw();
    }catch(e){box.querySelector('output').textContent=e.message}
  }
  return {init,header,settings,members,request,switchTo,get areas(){return prefs?.state||{}},get mode(){return mode},get owner(){return owner},get shared(){return shared},get companyName(){return companies.find(c=>c.id===owner)?.name}};
})();

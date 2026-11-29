const PortalSpaces=(()=>{
  let companies=[],prefs,mode='customer',owner='',shared=false,selectionKey;
  async function request(action,scope,body,company){
    const q=new URLSearchParams({action});
    if(scope)q.set('scope',scope);
    if(company)q.set('company',company);
    const response=await fetch('/api/workspace?'+q,{method:body?'POST':'GET',cache:'no-store',
      headers:{Authorization:'Bearer '+await AtendaAuth.access(),'Content-Type':'application/json'},
      body:body?JSON.stringify(body):undefined});
    const value=await response.json().catch(()=>({error:'O servidor não confirmou a operação. Atualize o espaço.'}));
    if(!response.ok)throw Object.assign(Error(value.error||'Não foi possível acessar o espaço.'),{status:response.status});
    return value;
  }
  async function init(){
    const user=AtendaAuth.user;
    selectionKey='atenda.espaco.'+user.id;
    owner=new URLSearchParams(location.search).get('empresa')||user.id;
    shared=owner!==user.id;
    prefs=await request('spaces','preferences');
    if(shared){await request('spaces','directory',{},owner);mode='internal';}
    companies=(await request('spaces','directory')).companies;
    if(shared&&!companies.some(c=>c.id===owner))throw Error('O acesso a esta empresa está indisponível.');
    if(!shared){
      const businessLink=/^#(?:escritorio|assinatura|agentes|conversa=)/.test(location.hash);
      const preferred=businessLink&&prefs.state.customer?'customer':sessionStorage.getItem(selectionKey)||(prefs.state.space==='personal'?'personal':'customer');
      mode=preferred==='personal'?'personal':preferred==='internal'&&prefs.state.internal?'internal':prefs.state.customer?'customer':'internal';
    }
    const select=document.getElementById('portal-space');
    select.onchange=()=>switchTo(select.value==='company'?(prefs.state.customer?'customer':'internal'):select.value);
    document.getElementById('space-settings').onclick=settings;
    header();
  }
  function header(){
    const select=document.getElementById('portal-space');
    if(!prefs)return;
    const options=[['personal','Meu espaço pessoal']];
    const company=typeof Empresa!=='undefined'&&Empresa.company||'Minha empresa';
    options.push(['company',company]);
    for(const c of companies)options.push([c.id,c.name+' · Equipe']);
    select.replaceChildren(...options.map(([v,t])=>new Option(t,v)));
    select.value=shared?owner:mode==='personal'?'personal':'company';
    document.body.classList.toggle('organizer-space',mode!=='customer');
    document.getElementById('space-settings').hidden=shared;
  }
  function switchTo(value){
    if(companies.some(c=>c.id===value)){location.assign('/portal?empresa='+encodeURIComponent(value));return}
    sessionStorage.setItem(selectionKey,value);
    history.replaceState(null,'','/portal#visao-geral');location.reload();
  }
  async function settings(){
    modal('Meus espaços','<form class="stack" id="scope-settings"><label class="field">Abrir ao entrar<select name="start"><option value="personal">Meu espaço pessoal</option><option value="company">Minha empresa</option></select></label><fieldset><legend>Áreas da minha empresa</legend><label><input type="checkbox" name="customer"> Atendimento a clientes</label><br><label><input type="checkbox" name="internal"> Rotinas internas</label></fieldset><button class="btn">Salvar</button><output role="status"></output></form>');
    const f=dc.querySelector('form');f.elements.start.value=prefs.state.space;
    for(const k of ['customer','internal'])f.elements[k].checked=prefs.state[k];
    f.onsubmit=async e=>{e.preventDefault();const button=f.querySelector('button');button.disabled=true;
      try{const value={space:f.elements.start.value,customer:f.elements.customer.checked,internal:f.elements.internal.checked};
        prefs=await request('spaces','preferences',{rev:prefs.rev,value});
        sessionStorage.removeItem(selectionKey);location.reload();
      }catch(error){f.querySelector('output').textContent=error.message;button.disabled=false}
    };
  }
  async function members(){
    modal('Acesso às rotinas internas','<div class="stack" id="space-members"><output role="status">Consultando acessos…</output></div>');
    const box=dc.querySelector('#space-members');
    try{
      let doc=await request('spaces','members');
      function draw(){
        box.innerHTML='<p>Autorize o e-mail usado na Atenda e compartilhe o link da equipe.</p><label class="field">Link da equipe<input readonly></label><form class="stack"><label class="field">E-mail do colega<input name="email" type="email" required></label><button class="btn">Autorizar acesso</button></form><ul></ul><output role="status"></output>';
        box.querySelector('input[readonly]').value=location.origin+'/portal?empresa='+encodeURIComponent(owner);
        const list=box.querySelector('ul');
        for(const email of doc.state.emails){
          const li=document.createElement('li'),b=document.createElement('button');b.className='link';b.textContent='Remover acesso';b.onclick=()=>change('remove',email);
          li.append(email+' ',b);list.append(li);
        }
        box.querySelector('form').onsubmit=e=>{e.preventDefault();change('allow',e.target.elements.email.value)};
      }
      async function change(op,email){
        try{doc=await request('spaces','members',{rev:doc.rev,op,email});draw()}
        catch(e){box.querySelector('output').textContent=e.message}
      }
      draw();
    }catch(e){box.querySelector('output').textContent=e.message}
  }
  return {init,header,settings,members,request,switchTo,get areas(){return prefs?.state||{}},get mode(){return mode},get owner(){return owner},get shared(){return shared}};
})();

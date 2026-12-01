(async()=>{
  const gate=document.getElementById('account-gate');
  const text=gate.querySelector('p');
  const legacySession=!!AtendaAuth.session && !sessionStorage.getItem('atenda.auth.v2');
  const invited=new URLSearchParams(location.search).get('empresa');
  const login='/login'+(invited?'?empresa='+encodeURIComponent(invited):'')+PortalRoutes.destination(location.hash);
  if(invited){
    const actions=gate.querySelector('div');
    const loginLink=actions.querySelector('a');
    loginLink.removeAttribute('onclick');
    loginLink.href=login;
    loginLink.textContent='Entrar com a conta convidada';
    const back=document.createElement('a');
    back.href='/portal';back.textContent='Voltar à minha conta';actions.append(' · ',back);
  }
  try{
    if(invited?!AtendaAuth.session:!await AtendaAuth.restore()){location.replace(login);return}
    const user=await AtendaAuth.verify();
    if(invited===user.id){location.replace(login);return}
    [window.AgentRules,window.AgentModels]=await Promise.all([import('/agent-rules.mjs'),import('/agent-models.mjs')]);
    AtendaAuth.access().then(token=>fetch('/api/admin?action=visit',{method:'POST',cache:'no-store',headers:{Authorization:'Bearer '+token}}))
      .then(async r=>{if(!r.ok)return;const access=await r.json();if(access.admin&&!invited){const link=document.createElement('a');link.className='dot-home';link.href='/admin';link.textContent='Administração';document.querySelector('.bar .account-exit').before(link)}}).catch(()=>{});
    const key='atenda.v1.'+user.id;
    // Preserve an existing operator's local demo when upgrading an already active session.
    if(legacySession&&!localStorage.getItem(key)&&localStorage.getItem('atenda.legacy.owner')===user.id){
      const old=localStorage.getItem('atenda.v1');
      if(old){localStorage.setItem(key,old);localStorage.setItem('atenda.legacy.owner',user.id)}
    }
    sessionStorage.setItem('atenda.auth.v2','1');
    const script=document.createElement('script');script.src='/central.js';
    script.onerror=()=>{text.textContent='Não foi possível carregar o portal.';gate.querySelector('div').hidden=false};
    script.onload=async ()=>{
      try{await window.startCompanyPortal()}
      catch(error){text.textContent=error.message||'Não foi possível carregar a equipe.';gate.querySelector('div').hidden=false;return}
      document.body.classList.remove('validating');gate.remove();const motion=document.createElement('script');motion.src='/dot-motion.js';document.body.append(motion)};
    document.body.append(script);
  }catch(e){
    if(!AtendaAuth.session||[401,403].includes(e.status)){location.replace(login);return}
    text.textContent='Não foi possível verificar sua sessão. Confira sua conexão e tente novamente.';
    gate.querySelector('div').hidden=false;
  }
  addEventListener('pageshow',event=>{if(event.persisted)location.reload()});
})();

const AtendaAuth = (() => {
  const storageKey = 'atenda.conta';
  let session = null;
  let config, refreshing, user;
  try { session = JSON.parse(sessionStorage.getItem(storageKey)); } catch {}
  const groupKey='atenda.contas.sessoes';
  function readJSON(storage,key,fallback){try{return JSON.parse(storage.getItem(key))||fallback}catch{return fallback}}
  function group(){return readJSON(sessionStorage,groupKey,null)}
  function remember(identity,type){
    if(!session||!identity?.id)return;
    const g=group()||{root:identity.id,sessions:{}};
    g.sessions[identity.id]=session;
    sessionStorage.setItem(groupKey,JSON.stringify(g));
    const key='atenda.contas.nomes.'+g.root;
    const names=readJSON(localStorage,key,{});
    names[identity.id]={id:identity.id,email:identity.email,type:type||names[identity.id]?.type||''};
    localStorage.setItem(key,JSON.stringify(names));
  }
  function accounts(){
    const g=group();
    return g?Object.values(readJSON(localStorage,'atenda.contas.nomes.'+g.root,{})):[];
  }
  async function selectAccount(id){
    const g=group(),other=g?.sessions[id];
    if(!other)return false;
    let candidate=other;
    try{
      if(other.expires_at<Date.now()/1000+60)candidate=await request('token?grant_type=refresh_token','POST',{refresh_token:other.refresh_token});
      const identity=await request('user','GET',undefined,candidate.access_token);
      if(identity.id!==id)throw Error('Confira a conta selecionada.');
      if(user)remember(user);
      user=identity;save(candidate);remember(identity);
      return true;
    }catch(e){
      if(![400,401,403].includes(e.status))throw e;
      delete g.sessions[id];sessionStorage.setItem(groupKey,JSON.stringify(g));return false;
    }
  }
  function clear(){
    session = null;
    user = null;
    sessionStorage.removeItem(storageKey);
    sessionStorage.removeItem(groupKey);
  }
  function save(result){
    if(!result.access_token || !result.refresh_token) throw Error('O serviço de conta não retornou uma sessão válida.');
    session = {access_token:result.access_token, refresh_token:result.refresh_token,
      expires_at:Number(result.expires_at)||Math.floor(Date.now()/1000)+Number(result.expires_in||3600)};
    sessionStorage.setItem(storageKey,JSON.stringify(session));
  }
  const messages={
    invalid_credentials:'E-mail ou senha incorretos.',
    email_not_confirmed:'Confirme seu e-mail antes de entrar.',
    user_already_exists:'Já existe uma conta com este e-mail.',
    signup_disabled:'O cadastro de novas contas está desativado.',
    weak_password:'Escolha uma senha mais forte.',
    over_email_send_rate_limit:'Aguarde um pouco antes de solicitar outro e-mail.',
    over_request_rate_limit:'Muitas tentativas. Aguarde um pouco e tente novamente.',
    same_password:'Escolha uma senha diferente da atual.'
  };
  async function request(path,method,body,token){
    if(!config){
      const response=await fetch('/api/workspace?action=config',{cache:'no-store',signal:AbortSignal.timeout(10000)});
      if(!response.ok)throw Error('O serviço de conta está indisponível. Tente novamente.');
      config=await response.json();
    }
    const res=await fetch(config.url+'/auth/v1/'+path,{method,cache:'no-store',signal:AbortSignal.timeout(12000),
      headers:{apikey:config.key,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
      body:body?JSON.stringify(body):undefined});
    const value=await res.json().catch(()=>({}));
    if(!res.ok)throw Object.assign(Error(messages[value.error_code]||'Não foi possível concluir. Confira seus dados e tente novamente.'),{status:res.status,code:value.error_code});
    return value;
  }
  async function access(){
    if(!session?.access_token)throw Object.assign(Error('Entre para acessar o portal.'),{status:401});
    if(session.expires_at<Date.now()/1000+60){
      const old=session;
      refreshing??=request('token?grant_type=refresh_token','POST',{refresh_token:old.refresh_token}).then(result=>{
        if(session!==old)throw Error('A sessão mudou. Entre novamente.');
        save(result);if(user)remember(user);
      }).catch(e=>{if(session===old&&[400,401,403].includes(e.status))clear();throw e}).finally(()=>refreshing=null);
      await refreshing;
    }
    return session.access_token;
  }
  async function verify(){
    const token=await access();
    try {
      const identity=await request('user','GET',undefined,token);
      if(!identity.id)throw Object.assign(Error('Sessão inválida.'),{status:401});
      if(session?.access_token!==token)throw Error('A conta mudou. Reabra o portal.');
      user=identity;
      remember(identity);
      return identity;
    } catch(e){if([401,403].includes(e.status))clear();throw e}
  }
  async function logout(){
    const tokens=new Set([session?.access_token,...Object.values(group()?.sessions||{}).map(s=>s.access_token)].filter(Boolean));
    clear();
    await Promise.allSettled([...tokens].map(token=>request('logout?scope=local','POST',undefined,token)));
  }
  return {request,access,verify,save,clear,logout,accounts,selectAccount,remember,get session(){return session}, get user(){return user}};
})();

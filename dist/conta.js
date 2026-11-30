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
  const deviceKey='atenda.dispositivo.v1';
  const pendingForgetKey='atenda.dispositivo.saida';
  const deviceGroup=()=>localStorage.getItem(deviceKey)||'';
  async function device(body,stillNeeded){
    const send=async()=>{
      if(stillNeeded&&!stillNeeded())return;
      const response=await fetch('/api/workspace?action=device',{method:'POST',credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json','X-Atenda-Device':'1'},body:JSON.stringify(body),signal:AbortSignal.timeout(24000)});
      const value=await response.json();
      if(!response.ok)throw Object.assign(Error(value.error||'Falha ao acessar este dispositivo.'),{status:response.status});
      return value;
    };
    return globalThis.navigator?.locks?globalThis.navigator.locks.request('atenda-device',send):send();
  }
  function adopt(v){
    const old=group(),g=old?.device===v.group?old:{root:v.root,sessions:{}};
    const priorNames=old?readJSON(localStorage,'atenda.contas.nomes.'+old.root,{}):{};
    const names=readJSON(localStorage,'atenda.contas.nomes.'+v.root,{});
    g.device=v.group;
    for(const id of v.ids){
      if(!g.sessions[id])g.sessions[id]={device:v.group,id};
      if(!names[id]&&priorNames[id])names[id]=priorNames[id];
    }
    for(const id of Object.keys(g.sessions))if(!v.ids.includes(id))delete g.sessions[id];
    session={access_token:v.access_token,expires_at:v.expires_at,id:v.id,device:v.group};
    g.sessions[v.id]=session;
    const prior=names[v.id]||{};
    names[v.id]={...prior,id:v.id,email:v.email};
    localStorage.setItem('atenda.contas.nomes.'+v.root,JSON.stringify(names));
    sessionStorage.setItem(storageKey,JSON.stringify(session));
    sessionStorage.setItem(groupKey,JSON.stringify(g));
    localStorage.setItem(deviceKey,v.group);
    if(user?.id!==v.id)user=null;
  }
  async function restore(){
    if(session?.device&&session.device!==deviceGroup())clear();
    if(session||!deviceGroup()||sessionStorage.getItem('atenda.convite.isolado'))return !!session;
    const expected=deviceGroup();
    try{
      const restored=await device({op:'restore',group:expected});
      if(deviceGroup()!==expected)return false;
      adopt(restored);return true;
    }
    catch(e){if(e.status===401)return false;throw e}
  }
  async function trust(){
    if(sessionStorage.getItem('atenda.convite.isolado'))throw Error('Entre diretamente no portal para lembrar contas neste dispositivo.');
    const active=await verify(),initial=group(),saved=session;
    if(saved.device)return;
    // Reserve the currently selected account first; other sessions were individually authenticated in this tab.
    const first=await device({op:'start',id:active.id,refresh:saved.refresh_token});
    adopt(first);
    let missing=0;
    for(const [id,entry] of Object.entries(initial.sessions)){
      if(id===active.id||!entry.refresh_token)continue;
      try{
        const v=await device({op:'add',id,refresh:entry.refresh_token,group:first.group,activate:false});
        const g=group();g.sessions[id]={device:v.group,id};sessionStorage.setItem(groupKey,JSON.stringify(g));
        const names=readJSON(localStorage,'atenda.contas.nomes.'+initial.root,{});
        const target=readJSON(localStorage,'atenda.contas.nomes.'+first.root,{});
        target[id]={...names[id],id,email:v.email};localStorage.setItem('atenda.contas.nomes.'+first.root,JSON.stringify(target));
      }catch(e){if(e.status!==401)throw e;missing++}
    }
    return missing;
  }
  async function finishLogin(result,{connecting=false,keep=false,invited=false}={}){
    if(!invited)await finishPendingForget();
    const currentDevice=connecting&&session?.device;
    if(!connecting&&!invited)await forgetDevice();
    if(!connecting)clear();
    if(invited)sessionStorage.setItem('atenda.convite.isolado','1');
    else sessionStorage.removeItem('atenda.convite.isolado');
    if(currentDevice||keep){
      const identity=await request('user','GET',undefined,result.access_token);
      if(currentDevice){
        adopt(await device({op:'add',id:identity.id,refresh:result.refresh_token,group:currentDevice}));
      }else{
        save(result);user=identity;remember(identity);await trust();
      }
    }else{save(result);user=null}
  }
  async function selectAccount(id){
    const g=group(),other=g?.sessions[id];
    if(!other)return false;
    if(other.device){
      if(deviceGroup()!==other.device)return false;
      try{adopt(await device({op:'restore',group:other.device,id}));return true}
      catch(e){if(e.status===401)return false;throw e}
    }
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
      body:body?JSON.stringify(body):undefined,keepalive:path==='logout?scope=local'});
    const value=await res.json().catch(()=>({}));
    if(!res.ok)throw Object.assign(Error(messages[value.error_code]||'Não foi possível concluir. Confira seus dados e tente novamente.'),{status:res.status,code:value.error_code});
    return value;
  }
  async function changePassword(password,token){
    const response=await fetch('/api/admin?action=change-password',{
      method:'POST',cache:'no-store',signal:AbortSignal.timeout(22000),
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({password})
    });
    if(!response.ok){
      const result=await response.json().catch(()=>({}));
      throw Object.assign(Error(result.error||'Não foi possível salvar a nova senha. Tente novamente.'),{status:response.status});
    }
  }
  async function access(){
    if(session?.device&&session.device!==deviceGroup())clear();
    if(!session?.access_token)throw Object.assign(Error('Entre para acessar o portal.'),{status:401});
    if(session.expires_at<Date.now()/1000+60){
      const old=session;
      refreshing??=(old.device?device({op:'restore',group:old.device,id:old.id,activate:false}):request('token?grant_type=refresh_token','POST',{refresh_token:old.refresh_token})).then(result=>{
        if(session!==old)throw Error('A sessão mudou. Entre novamente.');
        if(old.device)adopt(result);else save(result);if(user)remember(user);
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
  async function forgetDevice(){
    const gid=deviceGroup();
    if(gid&&!sessionStorage.getItem('atenda.convite.isolado')){
      await device({op:'forget',group:gid});localStorage.removeItem(deviceKey);
    }
  }
  async function finishPendingForget(){
    const gid=localStorage.getItem(pendingForgetKey);
    if(!gid)return;
    try{await device({op:'forget',group:gid},()=>localStorage.getItem(pendingForgetKey)===gid)}
    catch(e){if(e.status!==409)throw e}
    if(localStorage.getItem(pendingForgetKey)===gid)localStorage.removeItem(pendingForgetKey);
  }
  async function logout(){
    const gid=deviceGroup();
    const tokens=new Set([session?.access_token,...Object.values(group()?.sessions||{}).map(s=>s.access_token)].filter(Boolean));
    if(gid&&!sessionStorage.getItem('atenda.convite.isolado')){
      localStorage.setItem(pendingForgetKey,gid);
      localStorage.removeItem(deviceKey);
    }
    clear();
    await Promise.allSettled([finishPendingForget(),...[...tokens].map(token=>request('logout?scope=local','POST',undefined,token))]);
  }
  function exitToLogin(){void logout();location.replace('/login')}
  globalThis.addEventListener?.('storage',event=>{
    if(event.key===deviceKey&&session?.device&&session.device!==deviceGroup()){clear();location.replace('/login')}
  });
  return {request,changePassword,access,verify,save,clear,logout,exitToLogin,finishPendingForget,accounts,selectAccount,remember,trust,restore,finishLogin,forgetDevice,get hasDevice(){return !!deviceGroup()&&!sessionStorage.getItem('atenda.convite.isolado')},get trusted(){return !!session?.device&&session.device===deviceGroup()},get session(){return session}, get user(){return user}};
})();

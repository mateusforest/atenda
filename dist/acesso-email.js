const AtendaEmail=(()=>{
  const pendingKey='atenda.email.pedido',callbackKey='atenda.email.resposta';
  const base64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  function init({form,send,pass,notice,finish,context}){
    const byId=id=>document.getElementById(id);
    const button=byId('method-toggle'),codeLabel=byId('code-label'),codeInput=byId('email-code');
    const resend=byId('resend'),codeToggle=byId('code-toggle'),letter=byId('letter'),intro=byId('intro');
    const heading=byId('heading'),initialTitle=heading.textContent;
    const trust=byId('trust-choice'),showTrust=!trust.hidden;
    button.hidden=false;
    let mode=false,busy=false,enterCode=false,pending;
    try{pending=JSON.parse(sessionStorage.getItem(pendingKey));if(!pending||pending.expires<Date.now())pending=null}catch{}
    const original=form.onsubmit;
    function toggle(on){
      mode=on;
      const waiting=!!(on&&pending);
      heading.textContent=waiting?'Confira seu e-mail':on?'Entrar por e-mail':initialTitle;
      intro.hidden=!on;
      intro.textContent=waiting?'Mantenha esta aba aberta até concluir o acesso.':'Receba um link para acessar sua conta Atenda.';
      pass.disabled=on;pass.closest('label').hidden=on;
      byId('forgot-link').hidden=on;
      button.textContent=on?'Usar senha':'Entrar por e-mail';
      button.className=on?'text-action method-link':'secondary';
      codeLabel.hidden=codeInput.disabled=!waiting||!enterCode;
      codeToggle.hidden=!waiting||enterCode;
      codeToggle.setAttribute('aria-expanded',String(waiting&&enterCode));
      letter.hidden=!waiting;
      trust.hidden=!showTrust||waiting;
      form.elements.email.readOnly=waiting;
      form.elements.email.closest('label').hidden=waiting;
      if(waiting){
        form.elements.email.value=pending.email;
        byId('mail-address').textContent=pending.email;
      }
      send.hidden=waiting&&!enterCode;
      send.textContent=on?(waiting?'Confirmar código':'Enviar e-mail de acesso'):'Entrar';
    }
    codeToggle.onclick=()=>{enterCode=true;toggle(true);codeInput.focus()};
    async function complete(result){
      if(!result.user?.email||result.user.email.toLowerCase()!==pending.email)throw Error('O e-mail confirmado é diferente do solicitado.');
      const options=pending.context;
      pending=null;sessionStorage.removeItem(pendingKey);localStorage.removeItem(callbackKey);
      await finish(result,options);
    }
    async function exchange(code){
      if(busy||!pending||pending.expires<Date.now())return;
      busy=send.disabled=true;
      try{await complete(await AtendaAuth.request('token?grant_type=pkce','POST',{auth_code:code,code_verifier:pending.verifier}))}
      catch(e){notice.textContent=e.message}finally{busy=send.disabled=false}
    }
    const received=new URLSearchParams(location.search).get('code');
    if(received){
      history.replaceState(null,'','/login');
      if(pending){toggle(true);exchange(received)}
      else{
        localStorage.setItem(callbackKey,JSON.stringify({code:received,at:Date.now()}));localStorage.removeItem(callbackKey);
        notice.textContent='Volte à aba em que pediu o acesso. Se ela foi fechada, solicite outro e-mail.';
      }
      return true;
    }
    addEventListener('storage',event=>{
      if(event.key!==callbackKey||!event.newValue||!pending||!mode)return;
      try{const message=JSON.parse(event.newValue);if(Math.abs(Date.now()-message.at)<60000)exchange(message.code)}catch{}
    });
    button.onclick=()=>{if(!busy){if(mode){pending=null;sessionStorage.removeItem(pendingKey)}enterCode=false;codeInput.value='';toggle(!mode);notice.textContent='';(mode?form.elements.email:pass).focus()}};
    async function sendEmail(){
      const repeat=!!pending;
      const email=form.elements.email.value.trim().toLowerCase();
      const verifier=base64(crypto.getRandomValues(new Uint8Array(48)));
      const challenge=base64(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier)));
      await AtendaAuth.request('otp?redirect_to='+encodeURIComponent(location.origin+'/login'),'POST',{email,create_user:false,code_challenge:challenge,code_challenge_method:'s256'});
      pending={email,verifier,context:context(),expires:Date.now()+3600000};
      sessionStorage.setItem(pendingKey,JSON.stringify(pending));enterCode=false;codeInput.value='';toggle(true);
      notice.textContent=repeat?'Reenvio solicitado. Confira a mensagem mais recente.':'';
    }
    async function perform(fn){
      if(busy)return;busy=send.disabled=resend.disabled=true;
      try{await fn()}catch(e){notice.textContent=e.message}
      finally{busy=send.disabled=resend.disabled=false}
    }
    resend.onclick=()=>perform(sendEmail);
    form.onsubmit=e=>{
      if(!mode)return original(e);
      e.preventDefault();return perform(async()=>{
        if(!pending)return sendEmail();
        if(!enterCode)return;
        if(!/^\d{6,10}$/.test(codeInput.value.trim()))throw Error('Digite o código da mensagem ou abra o link recebido.');
        await complete(await AtendaAuth.request('verify','POST',{email:pending.email,token:codeInput.value.trim(),type:'email'}));
      });
    };
    if(pending){toggle(true);return true}
    return false;
  }
  return {init};
})();

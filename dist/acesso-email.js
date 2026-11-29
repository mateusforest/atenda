const AtendaEmail=(()=>{
  const pendingKey='atenda.email.pedido',callbackKey='atenda.email.resposta';
  const base64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  function init({form,send,pass,notice,finish,context}){
    const button=document.createElement('button');button.type='button';button.className='back';button.textContent='Entrar por e-mail';form.after(button);
    const codeLabel=document.createElement('label');codeLabel.className='field';codeLabel.hidden=true;codeLabel.textContent='Código recebido por e-mail';
    const codeInput=document.createElement('input');codeInput.inputMode='numeric';codeInput.autocomplete='one-time-code';codeInput.maxLength=10;codeLabel.append(codeInput);send.before(codeLabel);
    const resend=document.createElement('button');resend.type='button';resend.hidden=true;resend.textContent='Reenviar e-mail';codeLabel.after(resend);
    let mode=false,busy=false,pending;
    try{pending=JSON.parse(sessionStorage.getItem(pendingKey));if(!pending||pending.expires<Date.now())pending=null}catch{}
    const original=form.onsubmit;
    function toggle(on){
      mode=on;pass.disabled=on;pass.closest('label').hidden=on;
      button.textContent=on?'Usar senha':'Entrar por e-mail';codeLabel.hidden=resend.hidden=!on||!pending;
      form.elements.email.readOnly=!!(on&&pending);
      if(on&&pending)form.elements.email.value=pending.email;
      send.textContent=on?(pending?'Confirmar código':'Enviar e-mail de acesso'):'Entrar';
    }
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
    button.onclick=()=>{if(!busy){if(mode){pending=null;sessionStorage.removeItem(pendingKey)}toggle(!mode);notice.textContent=''}};
    async function sendEmail(){
      const email=form.elements.email.value.trim().toLowerCase();
      const verifier=base64(crypto.getRandomValues(new Uint8Array(48)));
      const challenge=base64(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier)));
      await AtendaAuth.request('otp?redirect_to='+encodeURIComponent(location.origin+'/login'),'POST',{email,create_user:false,code_challenge:challenge,code_challenge_method:'s256'});
      pending={email,verifier,context:context(),expires:Date.now()+3600000};
      sessionStorage.setItem(pendingKey,JSON.stringify(pending));toggle(true);
      notice.textContent='Se a conta existir, você receberá um e-mail. Mantenha esta aba aberta. Abra o link da mensagem ou digite o código, se houver.';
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
        if(!/^\d{6,10}$/.test(codeInput.value.trim()))throw Error('Digite o código da mensagem ou abra o link recebido.');
        await complete(await AtendaAuth.request('verify','POST',{email:pending.email,token:codeInput.value.trim(),type:'email'}));
      });
    };
    if(pending){toggle(true);return true}
    return false;
  }
  return {init};
})();

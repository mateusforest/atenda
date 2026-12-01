let showArchivedDots=false;
const OfficeIdentities={
  values:{},edited:false,
  load(saved){
    if(this.edited)return;
    if(saved){this.values=saved;return}
    const prefix='atenda.office.identity.'+encodeURIComponent(AtendaAuth.user.id)+'/';
    for(const key of Object.keys(localStorage)){
      if(!key.startsWith(prefix))continue;
      try{const v=JSON.parse(localStorage.getItem(key));if(v&&typeof v==='object')this.values[key.slice(prefix.length)]={name:String(v.name||'').slice(0,80),intro:String(v.intro||'').slice(0,500)}}catch{}
    }
  }
};
function officeIdentity(dot,role){
  const label=role==='atendimento'?'Recepção':models.find(m=>m.key===role)?.name||role;
  const subject=dot?'agent.'+dot.id:'model.'+role;
  const key=subject,saved=OfficeIdentities.values[key];
  return {key,label,defaultName:dot?.name?.trim()||label,name:typeof saved?.name==='string'?saved.name:'',
    intro:typeof saved?.intro==='string'?saved.intro:''};
}
const officeIntro=profile=>AgentRules.officeIntro(profile);
function officeIdentityFields(profile){
  return '<fieldset><legend>Apresentação na mesa</legend><label class="field">Nome que o cliente vê<input name="officeName" maxlength="80" value="'+esc(profile.name)+'" placeholder="'+esc(profile.defaultName)+'"></label>'+
    '<label class="field">Frase ao assumir a conversa<textarea name="officeIntro" rows="3" maxlength="500" placeholder="Olá! Aqui é {nome}.">'+esc(profile.intro)+'</textarea></label>'+
    '<small>Use {nome} para incluir o nome do Dot. Salve o rascunho no escritório e publique para usar a apresentação no WhatsApp.</small>'+
    '<section class="of-wa-preview" aria-label="Prévia da apresentação"><div class="of-wa-head"><span aria-hidden="true">a</span><div><b>Atenda</b><small>WhatsApp · prévia local</small></div></div>'+
    '<div class="of-wa-log"><p class="of-wa-bubble received" data-intro-preview></p></div></section></fieldset>';
}
function bindOfficeIdentity(form,profile){
  const read=()=>({...profile,defaultName:form.elements.namedItem('name')?.value.trim()||profile.defaultName,
    name:form.elements.officeName.value.trim(),intro:form.elements.officeIntro.value.trim()});
  const preview=()=>{form.querySelector('[data-intro-preview]').textContent=officeIntro(read())};
  form.addEventListener('input',preview);preview();
  return ()=>{
    const {name,intro}=read();
    if(profile.name===name&&profile.intro===intro)return;
    OfficeIdentities.values={...OfficeIdentities.values,[profile.key]:{name,intro}};OfficeIdentities.edited=true;
  };
}
function avatarHue(dot){
  if(Number.isInteger(dot.avatarHue))return dot.avatarHue;
  const index=data.team?.findIndex(a=>a.id===dot.id)??-1;
  return (Math.max(0,index>=0?index:dot.model)*71)%360;
}
function nextDotHue(){
  const hues=(data.team||[]).map(avatarHue).sort((a,b)=>a-b);
  if(!hues.length)return 0;
  let largest=0,chosen=0;
  hues.forEach((h,i)=>{
    const gap=(hues[i+1]??hues[0]+360)-h;
    if(gap>largest){largest=gap;chosen=Math.floor(h+gap/2)%360}
  });
  return chosen;
}
function dotAvatar(dot){
  const hue=avatarHue(dot);
  return '<span class="team-avatar" style="--hue:'+hue+'deg;--tint:'+((285+hue)%360)+'"><img src="/dot-landing.webp" alt="" width="64" height="64"></span>';
}
function modelLabel(model){return models[model].label||models[model].name}
function dotState(a){
  return a.archived?'Arquivado':a.needsBriefing?'A configurar':!a.licensed?'Rascunho':a.paused?'Pausado':models[a.model].premium?'Premium ativo':a.seatContract?'Ativo no plano':'Ativo em teste';
}
function includedDotCard(dot){
  const pending=dot.needsBriefing;
  const goal=pending?'Escolha a função e o jeito de conversar do seu Dot.':dot.goal;
  return '<section class="card pane primary-dot"><div class="primary-dot-portrait">'+dotAvatar(dot)+'</div>'+
    '<div class="stack"><small>Dot incluído no plano</small><h2>'+esc(dot.name)+'</h2><span class="dot-state '+(!pending&&dot.licensed&&!dot.paused?'live':'')+'">'+dotState(dot)+'</span>'+
    '<p>'+esc(goal)+'</p><div class="actions">'+action('Configurar Dot',cmd('configure',dot.id),'')+
    (pending?'':action('Testar atendimento',cmd('tryMember',dot.id))+action('Testar IA',cmd('testAgentAI',dot.id)))+'</div></div></section>';
}
function teamCard(a){
  if(a.needsBriefing&&!a.archived&&a===data.team[0])return includedDotCard(a);
  const status=dotState(a);
  const op=(name,fn,style='light')=>action(name,cmd(fn,a.id),style);
  const extras=a.archived?op('Restaurar','restoreDot'):op('Testar roteiro','tryMember')+op('Testar IA','testAgentAI')+
    op('Duplicar','duplicateDot')+op('Número próprio','openDotNumber')+op('Arquivar','archiveDot');
  return '<article class="team-dot"><header>'+dotAvatar(a)+'<span class="dot-state '+(a.licensed&&!a.paused?'live':'')+'">'+status+'</span></header>'+
    '<small>'+esc(modelLabel(a.model))+(models[a.model].premium?' · Premium':'')+'</small><h2>'+esc(a.name)+'</h2><p>'+esc(a.goal)+'</p>'+
    (memberRoles(a).length?'<small>'+memberRoles(a).map(r=>esc(r.label)).join(' · ')+'</small>':'')+
    '<footer>'+(a.archived?extras:op('Configurar','configure','')+
      (a.licensed?op(a.paused?'Retomar':'Pausar','toggleMember'):op('Ativar','activateDialog'))+
      (a.licensed&&a!==data.team[0]&&!a.seatContract&&!models[a.model].premium?op('Vincular ao plano','activateDialog'):'')+
      (models[a.model].premium?op('Captação','openCapture'):'')+
      '<details class="dot-actions"><summary aria-label="Mais ações para '+esc(a.name)+'">Mais ações</summary><div>'+extras+'</div></details>')+'</footer></article>';
}
function availableDotCount(){
  const extras=data.team.slice(1).filter(dot=>!dot.archived&&!models[dot.model]?.premium);
  return Math.max(0,3-extras.length);
}
function additionalDotSlots(){
  const count=availableDotCount();
  if(!count)return '';
  return '<section class="dot-slots" aria-label="Dots adicionais disponíveis">'+
    Array.from({length:count},(_,i)=>'<button type="button" class="dot-slot" aria-label="Contratar Dot adicional, opção '+(i+1)+'" onclick="chooseModel(true)">'+
      '<span class="dot-slot-icon" aria-hidden="true">+</span><span><strong>Dot adicional disponível</strong><small>Escolher função e ver valores</small></span></button>').join('')+'</section>';
}
function teamPage(){
  if(quickCompany()){
    const [dot,...extras]=data.team;
    const visible=extras.filter(item=>!!item.archived===showArchivedDots);
    return operationHeading('Fábrica de Dots','Personalize como seus Dots atendem no WhatsApp.')+(dot&&!dot.archived?includedDotCard(dot):'')+
      additionalDotSlots()+
      (extras.length?'<section class="dot-extra-team"><h2>Dots adicionais</h2><div class="dot-tabs">'+
        [false,true].map(value=>'<button type="button" aria-pressed="'+(value===showArchivedDots)+'" onclick="filterDots('+value+')">'+(value?'Arquivados':'Equipe')+'</button>').join('')+
        '</div>'+(visible.length?'<div class="team-grid">'+visible.map(teamCard).join('')+'</div>':'<p class="muted">Nenhum Dot nesta lista.</p>')+'</section>':'')+captureLink();

  }
  const dots=data.team.filter(a=>!!a.archived===showArchivedDots);
  return '<div class="team-heading"><div>'+title('Minha equipe','Configure seus Dots e escolha como cada um atende.')+'</div>'+
    '<div class="actions">'+action('Abrir escritório',"go(&quot;office&quot;)")+action('Conectar número','chooseDotNumber()')+action('Adicionar agente','chooseModel()','')+'</div></div>'+
    '<div class="dot-tabs">'+[false,true].map(value=>'<button type="button" aria-pressed="'+(value===showArchivedDots)+'" onclick="filterDots('+value+')">'+(value?'Arquivados':'Equipe')+' <span>'+data.team.filter(a=>!!a.archived===value).length+'</span></button>').join('')+'</div>'+
    (dots.length?'<div class="team-grid">'+dots.map(teamCard).join('')+'</div>':'<p class="muted">'+(showArchivedDots?'Nenhum Dot arquivado.':'Adicione um agente para montar sua equipe.')+'</p>')+
    (showArchivedDots?'':additionalDotSlots())+captureLink();
}
function filterDots(value){showArchivedDots=value;render()}
function configureBriefing(dot,{additional=false,isNew=false}={}){
  const roles=serviceRoles.filter(role=>['atendimento','comercial','suporte','agendamento'].includes(role.key));
  const options=roles.map(role=>'<option value="'+role.key+'">'+(role.key==='atendimento'?'Atendimento':esc(role.label))+'</option>').join('');
  const styleChoices=(name,label,guide,current)=>'<fieldset class="briefing-style"><legend>'+label+'</legend><div>'+
    Object.keys(guide).map(value=>'<label><input type="radio" name="'+name+'" value="'+value+'" '+(value===current?'checked':'')+'><span>'+value+'</span></label>').join('')+'</div></fieldset>';
  modal(additional?'Contratar Dot adicional':'Configurar Dot','<form class="dot-editor dot-briefing">'+
    '<div class="editor-identity">'+dotAvatar(dot)+field('Nome do Dot','name',dot.name)+'</div>'+
    '<fieldset><legend>O que o Dot vai fazer?</legend><div class="dot-columns">'+
    '<label class="field">Função principal<select required name="primary"><option value="">Escolher função</option>'+options+'</select></label>'+
    '<label class="field">Segunda função (opcional)<select name="secondary"><option value="">Apenas a principal</option>'+options+'</select></label></div>'+
    '<label class="field">Qual é o objetivo? (opcional)<textarea rows="2" name="focus" maxlength="1500" placeholder="Ex.: entender qual imóvel o cliente procura e combinar uma visita."></textarea></label></fieldset>'+
    '<fieldset><legend>Como ele deve conversar?</legend>'+styleChoices('tone','Tom de voz',AgentRules.toneGuide,dot.tone)+styleChoices('pace','Ritmo',AgentRules.paceGuide,dot.pace)+
    '<div class="briefing-preview" aria-live="polite"><small>Prévia da abertura</small><p data-opening></p><small data-style></small></div></fieldset>'+
    '<details class="briefing-context"><summary>Informações da empresa e encaminhamento</summary>'+
    (Empresa.company?'<small>Usando o perfil de '+esc(Empresa.company)+'.</small>':'')+
    '<label class="field">Informações para este Dot<textarea name="knowledge" rows="2" maxlength="2000" placeholder="Serviços, horários ou orientações específicas"></textarea></label>'+
    '<label class="field">Encaminhar à equipe ao mencionar<input name="handoff" maxlength="500" placeholder="Ex.: proposta, cancelamento"></label></details>'+
    '<div class="editor-save"><output role="status"></output><button class="btn" type="submit">'+(additional?'Salvar e ver contratação':'Salvar configuração')+'</button></div></form>');
  const form=dc.querySelector('.dot-briefing'),controls=form.elements;
  const primaryRole=()=>roles.find(role=>role.key===controls.primary.value);
  function opening(model){
    const intro={Humanizado:'Oi!',Profissional:'Olá.',Firme:'Vamos começar.'}[controls.tone.value];
    const question=model.greeting.replace(/^(olá|oi)[!,.:]?\s*/i,'');
    return intro+' '+(controls.pace.value==='Calmo'?'Vamos por partes. ':'')+question.charAt(0).toLocaleUpperCase('pt-BR')+question.slice(1);
  }
  function preview(){
    const primary=primaryRole();
    if(controls.secondary.value===controls.primary.value)controls.secondary.value='';
    controls.secondary.disabled=!primary;
    for(const option of controls.secondary.options)option.disabled=!!primary&&option.value===primary.key;
    form.dataset.tone=controls.tone.value;form.dataset.pace=controls.pace.value;
    form.querySelector('[data-opening]').textContent=primary?opening(models[primary.model]):'Escolha a função principal para ver como seu Dot inicia a conversa.';
    form.querySelector('[data-style]').textContent=AgentRules.toneGuide[controls.tone.value]+' '+AgentRules.paceGuide[controls.pace.value];
  }
  form.addEventListener('change',preview);preview();
  form.onsubmit=async event=>{
    event.preventDefault();
    const primary=primaryRole(),secondary=roles.find(role=>role.key===controls.secondary.value);
    const button=form.querySelector('[type="submit"]'),status=form.querySelector('output');
    if(!primary||button.disabled)return;
    const name=controls.namedItem('name').value.trim();
    if(!name){status.textContent='Informe o nome do Dot.';controls.namedItem('name').focus();return}
    const model=models[primary.model],functions=secondary?Object.fromEntries([primary,secondary].map(role=>[role.key,models[role.model].questions[0]])):undefined;
    const profile={...dot,name,model:secondary?customModel:primary.model,functions,needsBriefing:false,
      goal:[model.goal,secondary&&models[secondary.model].goal,controls.focus.value.trim()].filter(Boolean).join('\n'),
      greeting:opening(model),question:model.questions.join('\n'),tone:controls.tone.value,pace:controls.pace.value,
      knowledge:controls.knowledge.value.trim(),handoff:controls.handoff.value.trim()};
    button.disabled=true;
    try{
      await saveTeam(isNew?[...data.team,profile]:data.team.map(member=>member.id===dot.id?profile:member));
      showArchivedDots=false;dialog.close();go('agent');
      if(additional)await activateDialog(dot.id);
    }catch(error){status.textContent=error.message;button.disabled=false}
  };
}
function captureLink(){
  const dot=data.team.find(a=>!a.archived&&models[a.model]?.premium);
  return '<div class="actions">'+action('Captação Ativa',dot?cmd('openCapture',dot.id):'chooseModel(false,true)','link')+'</div>';
}
function chooseModel(additional=false,onlyCapture=false){
  if(!onlyCapture){
    if(additional&&!availableDotCount())return;
    return configureBriefing(makeUnconfiguredDot(),{additional,isNew:true});
  }
  const premium=models.findIndex(m=>m.premium);
  modal('Captação Ativa','<div class="dot-library"><button type="button" class="dot-model premium">'+dotAvatar({model:premium})+
    '<span><small>Captação Ativa · + R$ 390/mês</small><strong>'+esc(modelLabel(premium))+'</strong><span>'+esc(models[premium].description)+'</span></span></button></div>');
  dc.querySelector('.dot-model').onclick=async e=>{
    e.currentTarget.disabled=true;
    showArchivedDots=false;await newDraft(premium);
  };
}
async function duplicateDot(id){
  const original=findMember(id);
  const draft={...structuredClone(original),id:crypto.randomUUID(),name:(original.name+' (cópia)').slice(0,240),avatarHue:nextDotHue(),licensed:false,paused:false,archived:false};
  delete draft.seatContract;
  try{await saveTeam([...data.team,draft]);render();configure(draft.id)}
  catch(e){modal('Duplicar Dot',esc(e.message))}
}
function archiveDot(id){
  const dot=findMember(id);
  modal('Arquivar '+dot.name,'<p class="sub">O Dot sai da equipe ativa e deixa de responder. Você pode restaurar a configuração em Arquivados.'+(dot.seatContract?' A vaga continua paga e disponível para outro Dot.':'')+'</p><div class="actions">'+
    action('Voltar','dialog.close()')+action('Arquivar Dot',cmd('confirmArchiveDot',id),'')+'</div><output role="status"></output>');
}
async function confirmArchiveDot(id){
  const dot={...findMember(id),archived:true,paused:true,licensed:false};
  const button=dc.querySelector('.actions button:last-child');button.disabled=true;
  try{
    await syncPublishedAgent(dot);
    await saveTeam(data.team.map(a=>a.id===id?dot:a));dialog.close();render();
  }catch(e){dc.querySelector('output').textContent=e.message;button.disabled=false}
}
async function restoreDot(id){
  try{await saveTeam(data.team.map(a=>a.id===id?{...a,archived:false,licensed:false,paused:false}:a));filterDots(false);configure(id)}
  catch(e){modal('Restaurar Dot',esc(e.message))}
}
function numberLabel(dot){
  const repeated=data.team.some(a=>a.id!==dot.id&&a.name===dot.name);
  return dot.name+(repeated?' · '+dot.id.slice(0,4):'');
}
function chooseDotNumber(){
  const dots=data.team.filter(a=>!a.archived);
  modal('Conectar número','<p class="sub">Escolha quem vai usar este WhatsApp. Cada Dot pode ter um número próprio.</p><div class="dot-number-list">'+
    dots.map(a=>'<button type="button" class="dot-model" onclick="'+cmd('openDotNumber',a.id)+'">'+dotAvatar(a)+'<strong>'+esc(numberLabel(a))+'</strong></button>').join('')+
    (!dots.length?action('Adicionar agente','chooseModel()',''):'')+'</div>');
}
function selectDotChannel(id,destination){
  selectedWhatsApp=id;
  accountChannel.switchNumber();
  go(destination);
}
function openDotNumber(id){dialog.close();selectDotChannel(id,'channel')}
function numberPicker(add=false){
  return '<div class="number-bar"><label class="field">WhatsApp selecionado<select data-dot-channel onchange="selectDotChannel(this.value,page)">'+
    '<option value="">Número principal da empresa</option>'+data.team.filter(a=>a.id===selectedWhatsApp).map(a=>'<option selected value="'+esc(a.id)+'">Número de '+esc(numberLabel(a))+'</option>').join('')+'</select></label>'+
    (add?action('Conectar outro número','chooseDotNumber()'):'')+'<small role="status"></small></div>';
}
async function loadDotNumbers(){
  const select=document.querySelector('[data-dot-channel]');if(!select)return;
  try{
    const {numbers}=await whatsappInboxRequest('?view=numbers',{},'');
    if(!select.isConnected)return;
    for(const id of numbers){
      if([...select.options].some(o=>o.value===id))continue;
      const a=findMember(id);if(a)select.add(new Option('Número de '+numberLabel(a)+(a.archived?' · arquivado':''),id));
    }
  }catch(e){if(select.isConnected)select.closest('.number-bar').querySelector('small').textContent=e.message}
}
async function captureAccessRequest(agent,request=false){
  const r=await fetch('/api/workspace?action=capture&agent='+encodeURIComponent(agent),{method:request?'POST':'GET',headers:{Authorization:'Bearer '+await AtendaAuth.access()},cache:'no-store'});
  const d=await r.json();if(!r.ok)throw Error(d.error||'Falha ao consultar a ativação comercial.');return d.status;
}
async function activateIncludedDot(id){
  try{await updateMember({...findMember(id),licensed:true,paused:false});dialog.close();go('agent')}
  catch(e){modal('Ativar Dot incluído',esc(e.message))}
}
async function activatePremiumDot(id){
  const button=dc.querySelector('.capture-body button');if(button)button.disabled=true;
  try{data.team=await teamStore.activateCapture(id);save();render();await openCapture(id)}
  catch(e){modal('Ativar Dot premium',esc(e.message))}
}
async function openCapture(id){
  const dot=findMember(id);
  modal('Captação e Leads','<div class="capture-body stack"><p role="status">Consultando acesso…</p></div>');
  const box=dc.querySelector('.capture-body');
  try{
    const status=await captureAccessRequest(id);
    if(!box.isConnected)return;
    if(status!=='approved'){
      box.innerHTML=dotAvatar(dot)+'<h3>Captação Ativa · + R$ 390/mês</h3><p>Dot dedicado incluído. Uma campanha ativa e até 300 contatos únicos por mês. O planejamento de campanhas já faz parte do Empresa.</p><p>O Dot inicia conversas com leads que autorizaram contato e acompanha as respostas no WhatsApp.</p>'+
        (status==='requested'?'<p role="status">Solicitação de ativação enviada à equipe comercial.</p>':'<button type="button" class="btn">Solicitar ativação comercial</button>');
      const button=box.querySelector('button');
      if(button)button.onclick=async()=>{button.disabled=true;try{await captureAccessRequest(id,true);await openCapture(id)}catch(e){button.disabled=false;box.append(document.createTextNode(e.message))}};
      return;
    }
    if(!dot.licensed){
      box.innerHTML='<p>A equipe comercial liberou este Dot para ativação.</p>'+action('Ativar Dot',cmd('activatePremiumDot',id),'');return;
    }
    if(dot.paused){box.innerHTML='<p>Retome este Dot para configurar a captação.</p>';return}
    const scope=selectedWhatsApp===id?id:'';
    box.innerHTML='<label class="field">Número de envio<select><option value="">Principal da empresa</option><option value="'+esc(id)+'">Número próprio do Dot</option></select></label><div class="stack" data-campaign></div>';
    const select=box.querySelector('select');select.value=scope;
    const draw=async()=>{
      const ch=select.value,area=box.querySelector('[data-campaign]');
      area.textContent='Consultando captação…';
      try{
        const state=await whatsappInboxRequest('?view=captureStatus&agent='+encodeURIComponent(id),{},ch);
        if(!box.isConnected||select.value!==ch)return;
        if(state.enabled&&state.agent!==id){area.textContent='Este número já está em captação com outro Dot.';return}
        area.innerHTML='<form class="stack"><label class="field">Primeira mensagem<textarea required maxlength="1200" rows="4"></textarea></label>'+
          '<p>Use {nome} para chamar o lead pelo nome. A captação inicia uma conversa por vez com novos leads autorizados do painel.</p>'+
          '<div class="actions"><button class="btn" type="submit">'+(state.enabled?'Salvar mensagem':'Iniciar captação')+'</button>'+
          (state.enabled?'<button type="button" class="btn light" data-stop>Pausar captação</button>':'')+
          '<button type="button" class="btn light" data-leads>Ver leads</button></div><output role="status"></output></form>';
        const form=area.querySelector('form'),out=form.querySelector('output');
        form.querySelector('textarea').value=(state.agent===id&&state.message)||'Olá, {nome}! Você pediu contato da nossa equipe. Podemos conversar por aqui?';
        const quota=state.monthly;
        out.textContent=[state.issue,state.enabled?'Captação ativa':'Captação pausada',quota?quota.used+' de '+quota.limit+' contatos usados neste mês':'',
          quota&&quota.used>=quota.limit?'Os envios poderão continuar no próximo mês.':'',(state.counts?.sent||0)+' enviado(s) neste número',
          state.counts?.unconfirmed?state.counts.unconfirmed+' envio(s) sem confirmação':''].filter(Boolean).join(' · ');
        const change=async enabled=>{
          for(const b of form.querySelectorAll('button'))b.disabled=true;
          try{await whatsappInboxRequest('',{method:'POST',body:JSON.stringify({op:'captureConfigure',agent:id,enabled,message:form.querySelector('textarea').value})},ch);await draw()}
          catch(e){out.textContent=e.message;for(const b of form.querySelectorAll('button'))b.disabled=false}
        };
        form.onsubmit=e=>{e.preventDefault();change(true)};
        if(form.querySelector('[data-stop]'))form.querySelector('[data-stop]').onclick=()=>change(false);
        form.querySelector('[data-leads]').onclick=()=>{dialog.close();Empresa.openLeads()};
      }catch(e){if(box.isConnected&&select.value===ch)area.textContent=e.message}
    };
    select.onchange=draw;
    const setup=document.createElement('button');setup.className='btn light';setup.textContent='Configurar WhatsApp de envio';
    setup.onclick=()=>{dialog.close();selectDotChannel(select.value,'channel')};box.append(setup);
    await draw();
  }catch(e){if(box.isConnected)box.textContent=e.message}
}

const paths={home:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',chat:'M4 4h16v13H9l-5 4z',agent:'M5 8h14v11H5z M12 4v4 M9 12h.1 M15 12h.1 M9 16h6',channel:'M7 3h10v18H7z M11 17h2',quotes:'M5 3h10l4 4v14H5z M8 11h8 M8 15h6',clock:'M12 3a9 9 0 1 0 .1 0 M12 7v5l3 2'};
const icon=k=>'<svg class="ico" aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[k]+'"/></svg>';
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels={home:'Visão geral',chat:'Conversas',agent:'Dots',office:'Escritório dos Dots',channel:'WhatsApp',marketing:'Marketing',panel:'Meu painel',integrations:'Integrações',settings:'Configurações'}, states=['Na fila','Com agente','Com equipe','Concluída'];
const localDataKey='atenda.v1.'+AtendaAuth.user.id;
const quickCompany=()=>AtendaAuth.user.user_metadata?.atenda_quick_start===true&&!PortalSpaces.shared;
let data;try{data=JSON.parse(localStorage.getItem(localDataKey))}catch{}
const oldWorkspace=!!data&&typeof data==='object'&&!Array.isArray(data)&&(Array.isArray(data.team)||typeof data.name==='string');
if(!oldWorkspace)data={name:AgentModels.models[0].name,greeting:AgentModels.models[0].greeting,enabled:true,threads:[]};
const save=()=>localStorage.setItem(localDataKey,JSON.stringify(data));let page='home',filter=-1,search='',current=0;
const catalog = [
 {id:'embarque',name:'Pré-embarque',type:'Preparação da viagem',description:'Organiza dúvidas sobre documentos, bagagem e horários antes da partida.',icon:'plane',welcome:'Olá! Qual é o destino e a data do seu embarque?',questions:['Sobre qual documento, bagagem ou horário você precisa de orientação?','Qual é a melhor forma de a equipe retornar?']},
 {id:'suporte',name:'Durante a viagem',type:'Suporte ao viajante',description:'Recebe imprevistos com hospedagem, transporte ou serviços e aciona a equipe.',icon:'support',welcome:'Olá! Em qual cidade você está e o que aconteceu?',questions:['Qual serviço ou reserva foi afetado?','Quando você precisa de retorno da equipe?']},
 {id:'retorno',name:'Pós-viagem',type:'Relacionamento',description:'Coleta a avaliação da experiência e encaminha sugestões para a agência.',icon:'heart',welcome:'Que bom ter você de volta! Como foi sua viagem?',questions:['O que mais gostou ou gostaria que fosse diferente?','Deseja que um consultor entre em contato?']}
];
Object.assign(paths,{connection:'M10 13a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-2 2 M14 11a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l2-2',profile:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2',plane:'m3 13 18-9-6 17-3-7-9-1z M12 14l9-10',support:'M4 14v-2a8 8 0 0 1 16 0v5a3 3 0 0 1-3 3h-3 M4 12h4v6H4z M16 12h4v6h-4z',heart:'M12 20 4 12C-1 4 8 1 12 7c4-6 13-3 8 5z'});
data.extras??={};
function activeCount(){return Number(data.enabled)+catalog.filter(a=>data.extras[a.id]?.active).length}
function agentCard(a){
 const item=data.extras[a.id]||{},status=item.active?'Ativo em teste':item.owned?'Pausado':item.requested?'Pedido registrado':'Disponível';
 const action=(label,op,style='light')=>'<button class="btn '+style+'" data-id="'+a.id+'" data-op="'+op+'">'+label+'</button>';
 return '<article class="special"><div class="row"><span class="tile '+a.id+'">'+icon(a.icon)+'</span><span class="tag '+(item.active?'bot':'')+'">'+status+'</span></div><small>'+a.type+'</small><h2>'+a.name+'</h2><p>'+a.description+'</p><div class="actions">'+
 (item.active?action('Testar agente','test','')+action('Pausar','pause'):action(item.owned?'Reativar':'Ativar em teste','activate',''))+
 (!item.requested?action('Contratar','order'):action('Ver pedido','order'))+'</div></article>';
}
function marketplace(){
 return title('Equipe de agentes','Escolha quem atende em cada etapa da viagem.')+'<section class="primaryAgent"><span class="tile">'+icon('agent')+'</span><div><small>Atendimento inicial</small><h2>'+esc(data.name)+'</h2></div><span class="tag">'+(data.enabled?'Ativo em teste':'Pausado')+'</span><button class="btn light" onclick="go(&quot;setup&quot;)">Configurar</button></section><div class="cardhead"><h2>Especialistas da agência</h2></div><div class="catalog">'+catalog.map(agentCard).join('')+'</div>';
}
function specialistAction(id,op){
 const a=catalog.find(a=>a.id===id);if(!a)return;
 const item=data.extras[id]??={};
 if(op==='order'){
  if(item.requested){modal('Pedido de contratação','<p><b>'+a.name+'</b></p><p class="sub">Pedido salvo neste navegador em '+esc(new Date(item.requested).toLocaleDateString('pt-BR'))+'. A contratação comercial depende de confirmação da Atenda.</p>');return}
  modal('Contratar '+a.name,'<div class="stack"><p>'+a.description+'</p><p class="muted">Registre seu interesse nesta demonstração. O pedido fica neste navegador, sem envio comercial ou cobrança.</p><button class="btn" data-id="'+id+'" data-op="confirm">Registrar pedido</button></div>');return;
 }
 if(op==='test'){if(item.active)startTest(id);return}
 if(op==='confirm'){item.requested??=new Date().toISOString();dialog.close()}
 else if(op==='activate'){item.owned=true;item.active=true}
 else if(op==='pause'){item.active=false}
 else return;
 save();render();
}
document.addEventListener('click',event=>{const b=event.target.closest('[data-op]');if(b)specialistAction(b.dataset.id,b.dataset.op)});

const {models,customModel,serviceRoles}=AgentModels;
function memberRoles(agent){
 if(agent.model!==customModel)return [];
 return serviceRoles.filter(role=>Object.hasOwn(agent.functions||{},role.key)).map(role=>({
   ...role,question:agent.functions[role.key]||models[role.model].questions[0]
 }));
}
function roleEditor(agent){
 const current=memberRoles(agent);
 const choices=serviceRoles.map(role=>{
   const saved=current.find(r=>r.key===role.key);
   return '<div class="member-function"><label><input type="checkbox" name="role" value="'+role.key+'" '+(saved?'checked':'')+'> '+role.label+'</label>'+
    '<label class="field" '+(saved?'':'hidden')+'>Pergunta inicial de '+role.label.toLowerCase()+'<input name="role-'+role.key+'" maxlength="240" value="'+esc(saved?.question||models[role.model].questions[0])+'"></label></div>';
 }).join('');
 return '<fieldset class="member-functions"><legend>Funções deste agente</legend><p class="muted">Escolha as funções que ele pode assumir na mesma conversa. Todas contam como um só agente no plano.</p>'+choices+'</fieldset>';
}
const importSavedTeam=oldWorkspace&&!data.teamOnServer;
let teamStore;
function makeAgent(model,first=false){
 const m=models[model];
 return {id:crypto.randomUUID(),model,avatarHue:nextDotHue(),name:m.name,goal:m.goal,greeting:m.greeting,question:m.questions.join('\n'),tone:'Humanizado',pace:'Direto',knowledge:'',handoff:'',licensed:first,paused:false};
}
function makeUnconfiguredDot(first=false){
 const dot=makeAgent(0,first);
 return {...dot,name:first?'Meu Dot':'Dot '+(data.team.filter(item=>!item.archived).length+1),
   avatarHue:first?Math.floor(Math.random()*360):dot.avatarHue,goal:'',greeting:'',question:'',needsBriefing:true};
}
if(!data.team){
 const base=oldWorkspace?makeAgent(0,true):makeUnconfiguredDot(true);
 if(oldWorkspace){Object.assign(base,{name:data.name,greeting:data.greeting,question:models[0].questions[0],paused:!data.enabled,legacy:true})}
 else{data.threads=[]}
 data.team=[base];
 if(oldWorkspace)for(const a of catalog){const state=data.extras[a.id];if(state&&(state.owned||state.requested)){data.team.push({...makeAgent(customModel),name:a.name,goal:a.description,greeting:a.welcome,question:a.questions.join('\n'),paused:!state.active})}}
 data.workspace??='Minha empresa';
}
// Keep previously configured combinations under the model that now owns them.
const previouslyCombined=data.team.filter(a=>a.model!==customModel&&serviceRoles.some(r=>Object.hasOwn(a.functions||{},r.key)));
if(previouslyCombined.length){
 for(const a of previouslyCombined)a.model=customModel;
}
function action(label,fn,variant='light'){return '<button type="button" class="btn '+variant+'" onclick="'+fn+'">'+label+'</button>'}
function cmd(fn,id){return fn+'(&quot;'+esc(id)+'&quot;)'}
async function saveTeam(next){
 data.team=await teamStore.save(next);
 save();
}
async function updateMember(member){
 await saveTeam(data.team.map(a=>a.id===member.id?member:a));
 try{await syncPublishedAgent(member)}
 catch(e){throw Error('Equipe salva. Confira a publicação do agente no WhatsApp. '+e.message)}
}
function findMember(id){return data.team.find(a=>a.id===id)}
function testAgentAI(id){
 const a=findMember(id),history=[];
 modal('Testar IA · '+a.name,'<div class="bubbles" aria-live="polite"></div><form class="compose"><input aria-label="Mensagem de teste para a IA" maxlength="1500" required placeholder="Escreva como cliente"><button class="btn">Testar resposta</button></form><output role="status"></output>');
 let withTeam=false;
 const form=dc.querySelector('form'), messages=dc.querySelector('.bubbles'), output=dc.querySelector('output');
 function add(fromMe,text){
   history.push({fromMe,text});
   const line=document.createElement('div');line.className='bubble '+(fromMe?'out':'');line.textContent=text;messages.append(line);
 }
 form.onsubmit=async e=>{
   e.preventDefault();const input=form.querySelector('input'),button=form.querySelector('button'),question=input.value.trim();
   if(!question||button.disabled||withTeam)return;
   button.disabled=true;input.disabled=true;output.textContent='Consultando o agente…';
   try{
     const result=await agentRequest('trial',{agent:a.id,profile:agentProfile(a),history:[...history,{fromMe:false,text:question}].slice(-12)});
     if(!form.isConnected)return;
     add(false,question);add(true,result.text);input.value='';withTeam=!!result.handoff;
     output.textContent=withTeam?'Com a equipe · teste encerrado.':result.model==='gpt-6-luna'?'Resposta do Luna':result.level==='boost'?'Motor local · Boost':result.level==='standard'?'Motor local · Padrão':'Resposta do motor local';messages.scrollTop=messages.scrollHeight;
   }catch(e){output.textContent=e.message}
   finally{input.disabled=withTeam;button.disabled=withTeam;if(form.isConnected&&!withTeam)input.focus()}
 };
}
async function newDraft(i){const a=makeAgent(i);try{await saveTeam([...data.team,a]);dialog.close();go('agent');await activateDialog(a.id)}catch(e){modal('Não foi possível adicionar o agente',esc(e.message))}}
function field(label,key,value,area=false){return '<label class="field">'+label+(area?'<textarea name="'+key+'" maxlength="2000">'+esc(value)+'</textarea>':'<input name="'+key+'" value="'+esc(value)+'" maxlength="240" required>')+'</label>'}
function select(label,key,values,current){return '<label class="field">'+label+'<select name="'+key+'" aria-label="'+esc(label)+'">'+values.map(v=>'<option '+(v===current?'selected':'')+'>'+v+'</option>').join('')+'</select></label>'}
function configure(id,additional=false){
 const a=findMember(id);
 if(a.needsBriefing)return configureBriefing(a,{additional});
 const identity=officeIdentity(a,models[a.model].key);
 const modelChoice=models[a.model].premium?'<p class="model-name">Captação e Leads · Premium</p>':a.model===customModel?'<div class="field">Modelo <strong>Personalizado</strong></div>':
   select('Modelo','model',[(models[a.model].label||models[a.model].name),models[customModel].name],(models[a.model].label||models[a.model].name));
 const modelSettings='<div data-model-settings '+(a.model===customModel?'':'hidden')+'>'+ (a.model===customModel?roleEditor(a):'')+'</div>';
 const localBoost=document.documentElement.hasAttribute('data-local-dot-boost');
 const boost=a.boost||{level:'standard',limit:512};
 const boostFields='<fieldset class="dot-boost"><legend>Raciocínio e consumo</legend><div class="dot-columns"><label class="field">Nível de raciocínio<select name="boostLevel"><option value="standard">Padrão</option><option value="boost">Boost</option></select></label><label class="field">Tokens por resposta<input type="number" required min="64" max="2048" step="1" name="boostLimit"></label></div><small>De 64 a 2.048 tokens de geração, incluindo raciocínio. A comparação faz duas gerações com o mesmo limite.</small><label class="field">Caso de teste<textarea data-boost-case rows="3" maxlength="1500" placeholder="Descreva o pedido do cliente"></textarea></label><div class="actions"><button type="button" class="btn light" data-run="one">Testar nível escolhido</button><button type="button" class="btn" data-run="both">Comparar Padrão e Boost</button></div><div data-boost-results aria-live="polite"></div></fieldset>';
 modal('Configurar Dot','<form id="memberForm" class="dot-editor">'+
   '<div class="editor-identity">'+dotAvatar(a)+'<div><small>'+esc(models[a.model].name)+'</small><h3>'+esc(a.name)+'</h3></div></div>'+
   '<div class="editor-tabs" role="tablist" aria-label="Configuração do Dot">'+
     [['identity','Identidade e objetivo'],['budget','Raciocínio e consumo'],['conversation','Apresentação na mesa']].map(([key,label])=>
       '<button type="button" role="tab" id="tab-'+key+'" aria-controls="panel-'+key+'">'+label+'</button>').join('')+'</div>'+
   '<section class="editor-panel" role="tabpanel" id="panel-identity" aria-labelledby="tab-identity"><fieldset><legend>Identidade e objetivo</legend>'+modelChoice+
   field('Nome no portal','name',a.name)+
   '<label class="field">Objetivo do Dot<textarea name="goal" maxlength="4000" rows="3" required>'+esc(a.goal)+'</textarea></label>'+
   '<button type="button" data-goal class="link">Usar objetivo do modelo</button>'+modelSettings+'</fieldset>'+
   '</section><section class="editor-panel" role="tabpanel" id="panel-budget" aria-labelledby="tab-budget" hidden>'+boostFields+
   '</section><section class="editor-panel" role="tabpanel" id="panel-conversation" aria-labelledby="tab-conversation" hidden>'+officeIdentityFields(identity)+
   '<fieldset><legend>Roteiro da conversa</legend>'+field('Mensagem de abertura','greeting',a.greeting,true)+
   '<output class="preview" id="sample" aria-label="Prévia da abertura"></output>'+
   field('Próximas perguntas · uma por linha','question',a.question,true)+'</fieldset>'+
   '<fieldset><legend>Estilo de resposta</legend><div class="dot-columns">'+
   select('Tom de voz','tone',['Humanizado','Profissional','Firme'],a.tone)+select('Ritmo','pace',['Direto','Calmo'],a.pace)+'</div><small data-style></small></fieldset>'+
   '<fieldset><legend>Conhecimento e equipe</legend>'+field('Informações da empresa','knowledge',a.knowledge,true)+
   field('Encaminhar para uma pessoa ao mencionar','handoff',a.handoff,true)+'<small>Separe os termos por vírgulas.</small></fieldset></section>'+
   '<div class="editor-save"><output role="status" data-error></output><button class="btn" type="submit">'+(additional?'Salvar e ver contratação':'Salvar configuração')+'</button></div></form>');
 const form=document.querySelector('#memberForm');
 const tabs=[...form.querySelectorAll('[role=tab]')];
 function showPanel(active){
   for(const tab of tabs){
     const selected=tab===active;
     tab.setAttribute('aria-selected',String(selected));
     tab.tabIndex=selected?0:-1;
     document.getElementById(tab.getAttribute('aria-controls')).hidden=!selected;
   }
 }
 for(const [index,tab] of tabs.entries()){
   tab.onclick=()=>showPanel(tab);
   tab.onkeydown=e=>{
     const next={ArrowLeft:(index+tabs.length-1)%tabs.length,ArrowRight:(index+1)%tabs.length,Home:0,End:tabs.length-1}[e.key];
     if(next===undefined)return;
     e.preventDefault();showPanel(tabs[next]);tabs[next].focus();
   };
 }
 showPanel(tabs[0]);
 form.addEventListener('invalid',e=>{
   if(e.target!==form.querySelector(':invalid'))return;
   const panel=e.target.closest('[role=tabpanel]');
   if(panel)showPanel(document.getElementById(panel.getAttribute('aria-labelledby')));
 },true);
 {
   form.elements.boostLevel.value=boost.level;form.elements.boostLimit.value=boost.limit;
   const input=form.querySelector('[data-boost-case]'),results=form.querySelector('[data-boost-results]');
   const buttons=[...form.querySelectorAll('[data-run]')];
   let refreshBudget=async()=>{};
   if(!localBoost||document.documentElement.hasAttribute('data-local-monthly-budget')){
     const panel=document.createElement('div');panel.className='dot-budget';
     panel.innerHTML='<h4>Consumo mensal</h4><div class="dot-columns"><label class="field">Teto do Dot (tokens)<input data-dot-cap type="number" min="0" max="100000000" step="1"></label><label class="field">Teto da conta (tokens)<input data-account-cap type="number" min="0" max="100000000" step="1"></label></div><p data-meter></p><small>O saldo é compartilhado entre Padrão e Boost. Ao zerar, a geração para até o próximo mês ou o aumento do teto.</small><button class="btn light" type="button" data-apply>Aplicar limites mensais</button><output role="status"></output>';
     form.querySelector('[data-boost-case]').closest('label').before(panel);
     const dotCap=panel.querySelector('[data-dot-cap]'),acctCap=panel.querySelector('[data-account-cap]'),status=panel.querySelector('output'),apply=panel.querySelector('button');
     let saved;
     async function loadCaps(body){
       const options=body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'};
       let v;
       if(localBoost){
         const r=await fetch('/api/local-dot-budget?id='+encodeURIComponent(id),options);
         v=await r.json();if(!r.ok)throw Error(v.error);
       }else v=await whatsappInboxRequest('?view=budget&id='+encodeURIComponent(id),options,'');
       panel.querySelector('[data-meter]').textContent=v.month+' · Dot: '+v.dotUsed+' / '+v.dotLimit+' · Conta: '+v.accountUsed+' / '+v.accountLimit+' tokens utilizados ou reservados.';
       if(!saved||body){saved=v;dotCap.value=v.dotLimit;acctCap.value=v.accountLimit}
     }
     refreshBudget=async()=>{
       try{await loadCaps();status.textContent='';apply.textContent='Aplicar limites mensais'}
       catch(e){status.textContent=e.message;if(!saved)apply.textContent='Consultar limites novamente'}
     };
     apply.disabled=true;refreshBudget().finally(()=>apply.disabled=false);
     apply.onclick=async()=>{
       if(!saved){apply.disabled=true;try{await refreshBudget()}finally{apply.disabled=false}return}
       if(!dotCap.value||!acctCap.value||!dotCap.reportValidity()||!acctCap.reportValidity())return;
       apply.disabled=true;
       try{await loadCaps({dotLimit:dotCap.valueAsNumber,accountLimit:acctCap.valueAsNumber,previousDot:saved.dotLimit,previousAccount:saved.accountLimit});status.textContent='Limites aplicados.'}
       catch(e){status.textContent=e.message;if(e.status===409){saved=null;apply.textContent='Consultar limites novamente'}}finally{apply.disabled=false}
     };
   }
   for(const button of buttons)button.onclick=async()=>{
     if(!form.elements.boostLimit.reportValidity())return;
     const prompt=input.value.trim();
     if(!prompt){results.textContent='Escreva o caso que deseja testar.';input.focus();return}
     const limit=Number(form.elements.boostLimit.value),levels=button.dataset.run==='both'?['standard','boost']:[form.elements.boostLevel.value];
     const profile=[form.elements.name.value,form.elements.goal.value,form.elements.knowledge.value,form.elements.tone.value].join(' · ');
     results.replaceChildren();buttons.forEach(b=>b.disabled=true);
     try{
       for(const level of levels){
         if(!form.isConnected||!dialog.open)break;
         const card=document.createElement('article'),title=document.createElement('strong'),reply=document.createElement('p');
         title.textContent=level==='boost'?'Boost':'Padrão';reply.textContent=localBoost?'Gerando no computador…':'Consultando o Luna…';card.append(title,reply);results.append(card);
         try{
           if(!localBoost){
             const replyData=await agentRequest('trial',{agent:id,profile:agentProfile(a),history:[{fromMe:false,text:prompt}],previewLevel:level,previewLimit:limit});
             reply.textContent=replyData.handoff?'Neste caso, a equipe assume com o histórico.':replyData.text;
             if(replyData.tokens!=null){const stats=document.createElement('small');stats.textContent=replyData.tokens+' tokens gerados';card.append(stats)}
             continue;
           }
           const response=await fetch('/api/local-dot-test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,profile,prompt,limit,level})});
           const value=await response.json();if(!response.ok)throw Error(value.error||'Teste indisponível.');
           reply.textContent=value.answer||'Limite atingido durante o raciocínio, antes da resposta.';
           const stats=document.createElement('small');stats.textContent=value.tokens+' tokens gerados · '+value.seconds+' s'+(value.limited?' · limite atingido':'');card.append(stats);
         }catch(e){reply.textContent=e.message}
       }
     }finally{await refreshBudget();buttons.forEach(b=>b.disabled=false)}
   };
 }
 const saveIdentity=bindOfficeIdentity(form,identity);
 const memberValues=()=>JSON.stringify([...new FormData(form)].filter(([key])=>key!=='officeName'&&key!=='officeIntro'));
 const originalValues=memberValues();
 const goal=form.elements.goal;
 const resizeGoal=()=>{goal.style.height='auto';goal.style.height=(goal.scrollHeight+3)+'px'};
 goal.oninput=resizeGoal;
 requestAnimationFrame(resizeGoal);
 form.elements.greeting.required=true;
 const sample=()=>{
   form.querySelector('#sample').textContent=AgentRules.opening({name:form.elements.name.value,greeting:form.elements.greeting.value});
   form.querySelector('[data-style]').textContent=AgentRules.toneGuide[form.elements.tone.value]+' '+AgentRules.paceGuide[form.elements.pace.value];
   form.dataset.pace=form.elements.pace.value;
   form.dataset.tone=form.elements.tone.value;
 };
 sample();form.oninput=sample;
 const modelInput=form.elements.namedItem('model');
 const isCustom=()=>a.model===customModel||modelInput?.value===models[customModel].name;
 form.querySelector('[data-goal]').onclick=()=>{form.elements.goal.value=models[isCustom()?customModel:a.model].goal;resizeGoal()};
 if(modelInput){
   let previous=a.model;
   const settings=form.querySelector('[data-model-settings]');
   modelInput.onchange=()=>{
     const next=isCustom()?customModel:a.model;
     if([models[previous].description,models[previous].goal].includes(form.elements.goal.value))form.elements.goal.value=models[next].goal;
     resizeGoal();previous=next;
     if(isCustom()&&!settings.firstElementChild){
       const role=serviceRoles.find(r=>r.model===a.model);
       settings.innerHTML=roleEditor({...a,model:customModel,functions:{[role.key]:a.question.split('\n')[0].slice(0,240)}});
     }
     settings.hidden=!isCustom();
   };
 }
 form.onchange=e=>{if(e.target.name==='role')e.target.closest('.member-function').querySelector('.field').hidden=!e.target.checked};
 form.onsubmit=async e=>{e.preventDefault();const values=new FormData(form);
 const v=Object.fromEntries(['name','goal','greeting','question','tone','pace','knowledge','handoff'].map(k=>[k,values.get(k)]));
 v.boost={level:values.get('boostLevel'),limit:Number(values.get('boostLimit'))};
 if(['name','goal','greeting'].some(k=>!v[k].trim()))return;
 if(isCustom()){
   v.model=customModel;
   v.functions=Object.fromEntries(values.getAll('role').map(key=>[key,values.get('role-'+key).trim()]));
 }
 const submit=form.querySelector('[type=submit]');if(submit.disabled)return;submit.disabled=true;
 try{if(memberValues()!==originalValues)await updateMember({...a,...v});saveIdentity();dialog.close();go('agent');if(additional)await activateDialog(id)}
 catch(error){let out=form.querySelector('[data-error]');if(!out){out=document.createElement('output');out.dataset.error='';form.append(out)}out.textContent=error.message}
 finally{submit.disabled=false}};
}
async function toggleMember(id){const a=findMember(id);if(a.licensed){try{await updateMember({...a,paused:!a.paused});render()}catch(e){modal('Não foi possível atualizar o agente',esc(e.message))}}}
async function requestSeat(op,agent,offer){
 const res=await fetch('/api/billing',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+await AtendaAuth.access()},body:JSON.stringify({op,agent,offer})});
 const result=await res.json();
 if(!res.ok)throw Error(result.error||'Não foi possível consultar a vaga.');
 return result;
}
const seatMoney=cents=>(cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
async function activateDialog(id){
 const a=findMember(id);if(a.archived)return;
 const capture=models[a.model].premium;
 if(capture&&a.licensed&&a.seatContract)return openCapture(id);
 if(a.needsBriefing)return configureBriefing(a,{additional:a!==data.team[0]});
 if(a===data.team[0])return activateIncludedDot(id);
 modal('Ativar '+a.name,'<p role="status" data-seat-loading>Consultando as vagas da assinatura…</p>');
 const loading=dc.querySelector('[data-seat-loading]');
 const stillOpen=()=>dialog.open&&loading.isConnected;
 try{
   const result=await requestSeat(capture?'capture-preview':'seat-preview',id);
   data.team=await teamStore.refresh();save();
   if(!stillOpen())return;
   if(result.activated){if(capture)return openCapture(id);dialog.close();go('agent');return}
   const q=result.offer;
   const date=new Date(q.renewal*1000).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'});
   modal('Ativar '+a.name,'<div class="stack">'+(q.environment==='sandbox'?'<small>Ambiente de teste · sem cobrança real</small>':'')+
     '<p>'+(capture?(q.upgrade?'Adicionar Captação Ativa com um Dot dedicado.':'Ativar o Dot dedicado já incluído na sua assinatura.'):(q.upgrade?'Adicionar uma vaga para este agente até a próxima renovação.':'Este agente vai usar uma vaga já paga da sua assinatura.'))+'</p>'+
     '<div class="listrow">Cobrança hoje<b>'+seatMoney(q.due)+'</b></div>'+
     '<div class="listrow">Mensalidade a partir de '+date+'<b>'+seatMoney(q.monthly)+'</b></div>'+
     (capture?'':'<p>'+(q.until?'Vaga paga até '+new Date(q.until*1000).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'})+'. O agente volta para rascunho nessa data.':q.target+' agentes no plano.')+'</p>')+'<button class="btn" type="button" id="confirm-seat">'+
     (q.processing?'Concluir ativação':q.upgrade?'Confirmar valor e ativar':capture?'Ativar Dot dedicado':'Usar vaga e ativar')+'</button></div>');
   dc.querySelector('#confirm-seat').onclick=async e=>{
     const button=e.currentTarget;button.disabled=true;
     try{
       await requestSeat(capture?'capture-confirm':'seat-confirm',id,q.id);
       data.team=await teamStore.refresh();save();
       if(!button.isConnected||!dialog.open){if(page==='agent')render();return}
       dialog.close();go('agent');if(capture)await openCapture(id);
     }catch(error){if(button.isConnected&&dialog.open)modal('Confira a ativação',esc(error.message)+'<p>'+action('Consultar novamente',cmd('activateDialog',id))+'</p>')}
   };
 }catch(e){if(stillOpen())modal('Ativação do agente',esc(e.message)+'<p><a href="/checkout'+(capture?'?captacao=1':'')+'">Ver assinatura</a></p>')}
}
function tryMember(id,roleKey){
 const a=findMember(id);
 if(a.needsBriefing)return configureBriefing(a);
 const roles=memberRoles(a),role=roles.find(r=>r.key===roleKey);
 if(roles.length&&!role){
   modal('Testar roteiro · '+a.name,'<p class="sub">Escolha a função que quer testar.</p><div class="options"></div>');
   const options=dc.querySelector('.options');
   for(const r of roles){
     const button=document.createElement('button');button.type='button';button.className='option';button.textContent=r.label;button.onclick=()=>tryMember(id,r.key);options.append(button);
   }
   return;
 }
 specialist={name:a.name,questions:AgentRules.questions(a.question)};
 trial={id:Math.max(0,...data.threads.map(t=>t.id))+1,name:'Contato de teste',status:1,agentName:a.name,messages:[[1,AgentRules.opening(a)]]};step=0;
 function draw(){Empresa.bindTrial(draw);modal(a.name,(Empresa.guidelines?'<details><summary>Orientações internas</summary><p>'+esc(Empresa.guidelines)+'</p></details>':'')+Empresa.agentTools(a)+bubbles(trial)+'<form id="trialForm" class="compose"><input name="message" aria-label="Resposta de teste" maxlength="500" required><button class="btn">Enviar</button></form>');document.querySelector('#trialForm').onsubmit=e=>{e.preventDefault();const msg=e.target.elements.message.value.trim();if(!msg)return;trial.messages.push([0,msg]);const handoff=AgentRules.requestsTeam(msg,a.handoff);
 if(!handoff&&Empresa.allowed(a.id).length&&/^(buscar|consultar|cadastrar)\b/i.test(msg)){Empresa.runForm('',a.id,msg.replace(/^\S+\s*/,''),draw,/^cadastrar/i.test(msg)?'write':'read');return}
 const companyAnswer=Empresa.fact(msg);if(!handoff&&companyAnswer){trial.messages.push([1,companyAnswer]);draw();return}
 const detail=AgentRules.relevantFact(a.knowledge,msg);
 if(!handoff&&detail){trial.messages.push([1,detail]);draw();return}
 if(!handoff&&step<specialist.questions.length){trial.messages.push([1,specialist.questions[step++]]);draw();return}
 trial.messages.push([1,'Vou encaminhar seu atendimento para a equipe.']);trial.status=0;if(a.legacy){trial.trip=trial.messages.filter(m=>!m[0]).map(m=>m[1]).slice(0,5);trial.stage=0}
 data.threads.unshift(trial);save();go('agent');openThread(trial.id)}}
 if(a.legacy&&a.question===models[0].questions[0])specialist.questions=questions;
 if(role)specialist.questions=[role.question,...specialist.questions.filter(q=>q!==role.question)];
 draw();
}
function subscription(){
 return '<section class="card stack pane"><h2>Mensalidade da Atenda</h2><atenda-plans></atenda-plans><a class="btn" href="/checkout">Gerenciar mensalidade</a></section>'+ '<div class="grid pane"><section class="card stack"><h2>Vagas da equipe</h2><p>O primeiro agente está incluído. Cada vaga padrão adicional custa R$ 190 por mês. Captação Ativa é um adicional separado de R$ 390 por mês, com Dot dedicado incluído. Em Gerenciar mensalidade, escolha o agente que sairá na renovação. Para trocar de agente agora, libere a vaga.</p>'+action('Gerenciar agentes',"go(&quot;agent&quot;)")+data.team.filter((a,i)=>i&&a.seatContract).map(a=>action('Liberar vaga de '+esc(a.name)+'',cmd('removeDialog',a.id))).join('')+'</section><section class="card stack"><span class="tile">'+icon('support')+'</span><h2>Projeto personalizado</h2><p>Implantação a partir de <b>R$ 3.900</b> para até dois agentes, além da mensalidade.</p><p class="muted">Inclui configuração, testes, treinamento e 30 dias de acompanhamento. Equipes maiores e integrações recebem orçamento por escopo.</p>'+action(data.project?'Ver solicitação':'Solicitar implantação','projectDialog()','')+'</section></div>'}
function removeDialog(id){const a=findMember(id);if(a===data.team[0]||!a.licensed)return;modal('Liberar vaga','<div class="stack"><p>'+esc(a.name)+' voltará para rascunho. A vaga poderá ser usada por outro agente. Para manter este agente até a renovação, feche e acesse Gerenciar mensalidade.</p>'+action('Liberar vaga',cmd('removeLicense',id),'')+'</div>')}
async function removeLicense(id){const a=findMember(id);if(a!==data.team[0]){try{await updateMember({...a,licensed:false,paused:true})}catch(e){dialog.close();modal('Não foi possível pausar o agente',esc(e.message));return}}dialog.close();go('billing')}
function projectDialog(){const p=data.project||{};modal('Projeto personalizado','<form id="projectForm" class="stack">'+field('Empresa','company',p.company||data.workspace)+field('Quantidade de agentes','size',p.size||'2').replace('maxlength="240"','type="number" min="1" max="999"')+field('O que sua equipe precisa automatizar?','scope',p.scope||'',true)+'<p class="muted">Solicitação de demonstração salva neste navegador. O orçamento depende do escopo.</p><button class="btn">Salvar solicitação</button></form>');document.querySelector('#projectForm').onsubmit=e=>{e.preventDefault();data.project=Object.fromEntries(new FormData(e.target));data.workspace=data.project.company;save();dialog.close();go('billing')}}

const menuButton = document.querySelector('.mobile-menu');
function setMenu(open) {
  menuButton.setAttribute('aria-expanded', String(open));
}
menuButton.onclick = () => setMenu(menuButton.getAttribute('aria-expanded') !== 'true');
function go(p, historyMode='push') {
  if(PortalSpaces.mode!=='customer'||p==='marketing'&&!PortalSpaces.areas.internal)p='home';
  const hash=PortalRoutes.hash(p);
  if (p === 'billing') {
    Empresa.selectSubscription(true);
    p = 'settings';
  }else if(p==='settings')Empresa.selectSubscription(false);
  if(hash!==location.hash&&!(p==='chat'&&PortalRoutes.conversation(location.hash))){
    history[historyMode==='push'?'pushState':'replaceState'](null,'',location.pathname+location.search+hash);
  }
  page = p;
  setMenu(false);
  render();
  if(page==='panel')Empresa.init();
  window.scrollTo(0, 0);
}
Object.assign(paths, {
  office: 'M3 4h7v6H3z M14 14h7v6h-7z M6.5 10v7H14 M14 6h6 M17 3v6',
  channel: 'M20.5 11.7a8.5 8.5 0 0 1-12.6 7.5L3 20.5l1.3-4.7a8.5 8.5 0 1 1 16.2-4.1z M8 8c0 4 3.5 7 7 7l1-2-2-1-1 1a7 7 0 0 1-3-3l1-1-1-2z',
  diagonal: 'M6 18 18 6 M7 6h11v11',
  marketing: 'M3 11v4h4l10 4V5L7 9H3z M7 15l2 5h3 M20 10l2-1 M20 14l2 1',
  panel: 'M3 5h18v14H3z M9 5v14 M9 10h12',
  integrations: 'M3 9h6v6H3z M15 3h6v6h-6z M15 15h6v6h-6z M9 12h3V6h3 M12 12v6h3',
  settings: 'M3 6h18 M3 12h18 M3 18h18 M7 3v6 M16 9v6 M9 15v6'
});
function nav() {
  if (data.threads.some(thread => thread.trip)) labels.quotes = 'Cotações';
  const quick=quickCompany();
  const current = ['setup','office'].includes(page)?'agent':page;
  document.querySelector('#nav').innerHTML = Object.entries(quick?{home:'Visão geral',chat:'Conversas',agent:'Meu Dot',channel:'WhatsApp',marketing:'Marketing',settings:'Configurações'}:labels).filter(([key])=>key!=='office'&&(key!=='marketing'||PortalSpaces.areas.internal)).map(([key, label]) => {
    const indicator = key === 'channel' ? '<wa-session-indicator compact></wa-session-indicator>' : '';
    return `<button type="button" class="sidebtn ${current === key ? 'on' : ''}" ${current === key ? 'aria-current="page"' : ''} onclick="go('${key}')">${icon(key)}<span>${label}</span>${indicator}</button>`;
  }).join('');
}
function operationHeading(h,p){return '<header class="operation-heading">'+title(h,p)+'</header>'}
function title(h,p){return '<h1>'+h+'</h1><p class="sub">'+p+'</p>'}
function badge(s){return '<span class="tag '+(['wait','bot','',''][s])+'">'+states[s]+'</span>'}
function contact(t){return '<button class="contact" onclick="openThread('+t.id+')"><span class="avatar a'+t.id%3+'">'+esc(t.name.split(' ').map(s=>s[0]).slice(0,2).join(''))+'</span><span class="info"><b>'+esc(t.name)+'</b><small>'+esc(t.messages.at(-1)[1])+'</small></span>'+badge(t.status)+'</button>'}
function inbox(s=-1){filter=s;search='';go('chat')}
function openWhatsAppInbox(scope='all',chat=null){
  inbox();
  const panel=document.querySelector('whatsapp-inbox');
  if(chat)panel.select(chat);
  else if(scope!==panel.scope.value){panel.scope.value=scope;panel.changePage(1)}
}
function home(){return '<dot-home></dot-home>'}
document.addEventListener('click',event=>{if(event.target.closest('[data-start-marketing]'))go('marketing')});
function customerHome() {
  const metrics = [
    ['total', 'Conversas no WhatsApp', 'chat', 'all'],
    ['waiting', 'Aguardando resposta', 'clock', 'waiting'],
    ['answered', 'Respondidas', 'agent', 'answered']
  ];
  return `<p class="first-steps"><button type="button" class="link" onclick="showFirstSteps()">Primeiros passos</button></p><whatsapp-overview>
    <section class="first-conversation" data-first-conversation hidden aria-labelledby="first-conversation-title">
      <img src="/assets/dot-avatar.webp" alt="" width="52" height="52">
      <div><h2 id="first-conversation-title"></h2><p></p></div>
      <button type="button" class="btn"></button>
    </section>
    <section class="mini-office"><div class="mini-office-head"><h2>Atendimento no WhatsApp</h2><button type="button" class="btn light" onclick="go('agent')">${quickCompany()?'Meu Dot':'Gerenciar Dots'} <span aria-hidden="true">↗</span></button></div>
    <div class="metrics">${metrics.map(([key,label,symbol,scope]) => `<button class="stat" onclick="openWhatsAppInbox('${scope}')"><span class="metric-label">${icon(symbol)}${label}</span><strong data-count="${key}">—</strong></button>`).join('')}</div></section>
    ${additionalDotSlots()}
    ${PortalSpaces.areas.internal?'<section class="card stack pane"><h2>Marketing</h2><p>Planeje campanhas e organize suas postagens.</p><div><button type="button" class="btn" data-start-marketing>Planejar campanha</button></div></section>':''}
    <section class="recent-desk">
      <div class="cardhead"><h2>Conversas recentes</h2><button class="link" data-open-recent>Ver na caixa de entrada →</button></div>
      <div class="recent-filters" role="group" aria-label="Filtrar conversas recentes">
        <button data-scope="all" aria-pressed="true">Todas</button>
        <button data-scope="waiting" aria-pressed="false">Aguardando resposta</button>
        <button data-scope="answered" aria-pressed="false">Respondidas</button>
      </div>
      <p class="wa-feedback" role="status">Consultando WhatsApp…</p><div class="wa-recent"></div>
    </section>
  </whatsapp-overview>`;
}

function showFirstSteps(){
  modal('Primeiros passos','<ol class="setup-steps">'+
    '<li><strong>Apresente sua empresa</strong><p>Informe o que você faz e o que o Dot pode dizer aos clientes.</p>'+action('Abrir configurações',"dialog.close();go(&quot;settings&quot;)")+'</li>'+
    '<li><strong>Conecte seu WhatsApp</strong><p>No celular, abra Aparelhos conectados e escaneie o QR Code exibido na Atenda.</p>'+action('Ver conexão',"dialog.close();go(&quot;channel&quot;)")+'</li>'+
    '<li><strong>Teste o atendimento</strong><p>Experimente o roteiro em Dots ou envie uma mensagem de outro número e acompanhe em Conversas.</p>'+action('Abrir Dots',"dialog.close();go(&quot;agent&quot;)")+'</li></ol>');
}
function startWhatsAppSetup(){
  selectedWhatsApp='';
  modal('Conectar WhatsApp','<div class="stack"><p>No celular, abra <strong>Aparelhos conectados</strong> no WhatsApp e toque em <strong>Conectar aparelho</strong>. Escolha abaixo como vincular este dispositivo.</p><atenda-whatsapp account start-on-open></atenda-whatsapp></div>');
}
function welcomeCompany(){
  const key='atenda.local.quick-start.skip.'+AtendaAuth.user.id;
  if(!quickCompany()||!Empresa.logged||Empresa.company||location.hash.startsWith('#conversa')||sessionStorage.getItem(key))return;
  modal('Vamos configurar seu atendimento','<form class="stack" data-quick-company><p>Conte ao Dot como apresentar sua empresa aos clientes.</p><label class="field">Nome da empresa<input name="company" required maxlength="250" autocomplete="organization"></label><label class="field">O que sua empresa faz?<textarea name="about" required maxlength="3000" rows="3"></textarea></label><div class="actions"><button class="btn">Salvar e conectar WhatsApp</button><button type="button" class="btn light" data-skip>Agora não</button></div><output role="status"></output></form>');
  const form=dc.querySelector('[data-quick-company]');
  form.querySelector('[data-skip]').onclick=()=>{sessionStorage.setItem(key,'1');dialog.close()};
  form.onsubmit=async e=>{
    e.preventDefault();const button=form.querySelector('button'),status=form.querySelector('output');
    const values=new FormData(form),company=values.get('company').trim(),about=values.get('about').trim();
    if(!company||!about){status.textContent='Preencha o nome e descreva o que a empresa faz.';return}
    button.disabled=true;
    try{await Empresa.saveQuickProfile(company,about);render();if(dialog.open&&form.isConnected)startWhatsAppSetup()}
    catch(error){status.textContent=error.message}finally{button.disabled=false}
  };
}


function list(){const q=search.toLocaleLowerCase('pt-BR');const rows=data.threads.filter(t=>(filter<0||t.status===filter)&&t.name.toLocaleLowerCase('pt-BR').includes(q));document.querySelector('#rows').innerHTML=rows.map(contact).join('')||'<p class="muted">Nenhuma conversa encontrada.</p>'}
function marketing(){return '<dot-home marketing-only></dot-home>'}
function chats(){return operationHeading('Conversas',readOnlyEditorInbox?'Consulte o histórico do WhatsApp de teste.':'Acompanhe os atendimentos do WhatsApp e responda aos clientes.')+numberPicker()+'<section class="card stack pane portal-conversations"><whatsapp-inbox></whatsapp-inbox></section>'}
function agent(){return '<button class="link" onclick="go(&quot;agent&quot;)">Equipe de agentes</button>'+title('Configurar agente','Personalize e teste a primeira conversa com um cliente.')+'<form id="agentForm" class="card stack pane" style="max-width:720px"><label class="field">Nome do agente<input name="name" maxlength="64" required value="'+esc(data.name)+'"></label><label class="field">Mensagem de boas-vindas<textarea name="greeting" maxlength="500" required>'+esc(data.greeting)+'</textarea></label><label><input name="enabled" type="checkbox" style="width:auto" '+(data.enabled?'checked':'')+'> Ativar agente de teste</label><div><button class="btn">Salvar ajustes</button> <button type="button" class="btn light" onclick="startTest()">Testar conversa</button></div><span class="msg" id="notice" role="status"></span></form>'}

const tripFields=['Destino','Datas','Origem','Passageiros','Orçamento'];
const stages=['Solicitada','Em cotação','Proposta pronta','Encerrada'];
function quotes(){
 const items=data.threads.filter(t=>t.trip);
 return title('Cotações','Consulte os pedidos coletados pelo agente e acompanhe cada proposta.')+
 '<section class="card pane"><div class="cardhead"><h2>Pedidos de viagem</h2><button class="btn light" onclick="go(&quot;agent&quot;)">Gerenciar agentes</button></div>'+
 (items.length?items.map(t=>'<button class="contact" onclick="editQuote('+t.id+')"><span class="info"><b>'+esc(t.trip[0]||'Destino a definir')+'</b><small>'+esc(t.name)+' · '+esc(t.trip[1]||'Datas em aberto')+'</small></span><span class="badge">'+stages[t.stage||0]+'</span></button>').join(''):'<p class="muted">Os pedidos aparecem aqui quando o agente encaminha a conversa à equipe.</p>')+'</section>';
}
function editQuote(id){
 const t=data.threads.find(row=>row.id===id);
 modal('Ficha da viagem','<form id="quoteForm" class="stack"><span class="muted">'+esc(t.name)+'</span>'+
 tripFields.map((label,i)=>'<label class="field">'+label+'<input name="field'+i+'" maxlength="500" value="'+esc(t.trip[i]||'')+'"></label>').join('')+
 '<label class="field">Etapa<select name="stage">'+stages.map((v,i)=>'<option value="'+i+'" '+(i===(t.stage||0)?'selected':'')+'>'+v+'</option>').join('')+'</select></label>'+
 '<label class="field">Observações internas<textarea name="notes" maxlength="2000">'+esc(t.notes||'')+'</textarea></label><div><button class="btn">Salvar ficha</button> <button type="button" class="link" onclick="openThread('+id+')">Ver conversa</button></div></form>');
 document.querySelector('#quoteForm').onsubmit=e=>{
 e.preventDefault();const fields=new FormData(e.target);t.trip=tripFields.map((_,i)=>String(fields.get('field'+i)).trim());
 t.stage=Number(fields.get('stage'));t.notes=String(fields.get('notes')).trim();save();dialog.close();go('quotes');
 };
}

function replySetup(){
 modal('Resposta automática no WhatsApp','<form id="liveReply" class="stack"><p>Escolha a palavra que inicia o atendimento em conversas privadas.</p><label class="field">Palavra exata<input name="keyword" required maxlength="80" placeholder="Ex.: orçamento"></label><label class="field">Resposta<textarea name="response" maxlength="2000"></textarea></label><div class="actions"><button class="btn light" value="read">Consultar</button><button class="btn" value="enable">Salvar e ativar</button><button class="btn light" value="disable">Desativar</button></div><output role="status"></output></form>');
 const f=document.querySelector('#liveReply');const out=f.querySelector('output');
 f.onsubmit=async e=>{e.preventDefault();const action=e.submitter.value;const keyword=f.elements.keyword.value.trim(),response=f.elements.response.value.trim();
 if(action==='enable'&&!response){out.textContent='Preencha a resposta.';return}
 for(const b of f.querySelectorAll('button'))b.disabled=true;
 try{const res=await fetch('/api/whatsapp?operation=reply',{method:'POST',headers:{'Content-Type':'application/json','X-Atenda-Panel':'1'},body:JSON.stringify({action,keyword,response})});const d=await res.json();if(!res.ok)throw Error(d.error||'Falha no gateway.');if(action==='read')f.elements.response.value=d.response;out.textContent=d.enabled?'Resposta ativa no gateway.':'Nenhuma resposta ativa para essa palavra.'}catch(err){out.textContent=err.message}finally{for(const b of f.querySelectorAll('button'))b.disabled=false}}
}
function channel(){
 return operationHeading('WhatsApp','Conecte o número e escolha o Dot que responde por ele.')+numberPicker(true)+
   '<div class="company-channel-grid"><section class="card stack"><h2 class="channel-heading"><span class="channel-emblem">'+icon('connection')+'</span>Conexão do número</h2><wa-session-indicator></wa-session-indicator></section><wa-account-profile class="card stack"></wa-account-profile><wa-automatic-replies class="card stack"></wa-automatic-replies></div>';
}
document.addEventListener('atenda-reply-setup',replySetup);
function render(){
 PortalSpaces.header();
 if(PortalSpaces.mode!=='customer'){
   page='home';document.querySelector('#nav').innerHTML='<button class="sidebtn on" aria-current="page" onclick="go(&quot;home&quot;)">'+icon('home')+' Visão geral</button><button type="button" class="sidebtn" id="show-space-records">'+icon('panel')+' '+(PortalSpaces.mode==='personal'?'Meus registros':'Atividades da equipe')+'</button>'+(PortalSpaces.mode==='personal'?'<button type="button" class="sidebtn" id="space-channel">'+icon('channel')+' WhatsApp pessoal</button>':
     !PortalSpaces.shared?'<button type="button" class="sidebtn" id="space-team-access">'+icon('office')+' Acesso da equipe</button>':'')+(PortalSpaces.mode==='internal'&&!PortalSpaces.shared&&PortalSpaces.areas.customer?
     '<button class="sidebtn" onclick="PortalSpaces.switchTo(&quot;customer&quot;)">'+icon('home')+' Atendimento a clientes</button>':'');
   const channelButton=document.getElementById('space-channel');
   if(channelButton)channelButton.onclick=()=>{setMenu(false);document.querySelector('dot-home').personalWhatsApp(channelButton)};
   const teamButton=document.getElementById('space-team-access');
   if(teamButton)teamButton.onclick=()=>{setMenu(false);PortalSpaces.members()};
   document.getElementById('show-space-records').onclick=()=>{
     setMenu(false);
     document.getElementById('space-register')?.focus();
   };
   document.querySelector('.portal-name').textContent=PortalSpaces.shared?PortalSpaces.companyName||'Equipe':AtendaAuth.user.email;
   document.querySelector('#app').innerHTML=home();return;
 }
 document.querySelector(".portal-name").textContent=Empresa.company||data.workspace;nav();document.querySelector('#app').innerHTML=({home,chat:chats,marketing,agent:teamPage,office:()=>'<dot-office></dot-office>',setup:agent,channel,quotes,settings:Empresa.settings,integrations:Empresa.integrations,panel:Empresa.panel})[page]();if(page==='channel'||page==='chat')loadDotNumbers();if(page==='setup')agentForm.onsubmit=e=>{e.preventDefault();const f=new FormData(e.target),name=f.get('name').trim(),greeting=f.get('greeting').trim();if(!name||!greeting){notice.textContent='Preencha os dois campos.';return}Object.assign(data,{name,greeting,enabled:f.has('enabled')});save();notice.textContent='Ajustes salvos.'}}
function modal(title,html){dt.textContent=title;dc.innerHTML=html;if(!dialog.open)dialog.showModal();const b=dc.querySelector('.bubbles');if(b)b.scrollTop=b.scrollHeight}
function bubbles(t){return '<div class="bubbles">'+t.messages.map(([out,msg])=>'<div class="bubble '+(out?'out':'')+'">'+esc(msg)+'</div>').join('')+'</div>'}
function openThread(id){current=id;const t=data.threads.find(x=>x.id===id);modal(t.name,badge(t.status)+(t.agentName?' <span class="badge">'+esc(t.agentName)+'</span>':'')+(t.trip?'<button class="link" onclick="editQuote('+id+')">Ficha da viagem</button>':'')+bubbles(t)+(t.status===2?'<form class="compose" id="compose"><input name="text" maxlength="2000" required aria-label="Sua resposta" placeholder="Escreva uma resposta…"><button class="btn">Enviar</button></form><p style="margin-top:12px"><button class="link" onclick="statusTo(3)">Concluir atendimento</button></p>':'<button class="btn" onclick="statusTo(2)">'+(t.status===3?'Reabrir conversa':'Assumir atendimento')+'</button>'));const form=dc.querySelector('form');if(form)form.onsubmit=e=>{e.preventDefault();const v=form.elements.text.value.trim();if(v){t.messages.push([1,v]);save();render();openThread(id)}}}
function statusTo(s){data.threads.find(x=>x.id===current).status=s;save();render();openThread(current)}
const questions=['Quais são as datas previstas para a viagem?','De qual cidade vocês vão sair?','Quantos adultos e crianças vão viajar?','Qual orçamento aproximado você gostaria de considerar?'];
let trial,step,specialist;
function startTest(id){specialist=catalog.find(a=>a.id===id);if(specialist&&!data.extras[id]?.active)return;if(!specialist&&!data.enabled){notice.textContent='Ative o agente e salve para testar.';return}trial={id:Math.max(...data.threads.map(t=>t.id))+1,name:'Viajante de teste',status:1,agentName:specialist?.name||data.name,messages:[[1,specialist?.welcome||data.greeting]]};step=0;testView()}
function testView(){modal(trial.agentName,bubbles(trial)+'<form class="compose" id="testform"><input required maxlength="500" name="text" placeholder="Responda como viajante" aria-label="Resposta do viajante"><button class="btn">Enviar</button></form>');testform.onsubmit=e=>{e.preventDefault();const v=testform.elements.text.value.trim();if(!v)return;trial.messages.push([0,v]);const script=specialist?.questions||questions;if(step===script.length||/\b(humano|atendente|consultor)\b/i.test(v)){trial.messages.push([1,'Vou encaminhar seu atendimento para um consultor da agência.']);if(!specialist){trial.trip=trial.messages.filter(([out])=>!out).map(([,msg])=>msg);if(/\b(humano|atendente|consultor)\b/i.test(v))trial.trip.pop();trial.stage=0}trial.status=0;data.threads.unshift(trial);save();go('agent');openThread(trial.id);return}trial.messages.push([1,script[step++]]);testView()}}
window.addEventListener('hashchange',()=>{
 if(!teamStore)return;
 const chat=PortalRoutes.conversation(location.hash);
 if(chat){openWhatsAppInbox('team',{jid:chat[1]+'@'+chat[2],name:chat[1]});return}
 go(PortalRoutes.page(location.hash)||'home','replace');
});
const linkedChat=PortalRoutes.conversation(location.hash);
window.startCompanyPortal=async ()=>{
 await PortalSpaces.init();
 if(PortalSpaces.mode!=='customer'){render();return}
 const [initialOffice,connectedTeam]=await Promise.all([
   PortalSpaces.request('office').catch(()=>null),
   import('/company-team.mjs').then(({connectTeam})=>connectTeam(data.team,importSavedTeam))
 ]);
 if(initialOffice){OfficeIdentities.load(initialOffice.draft?.identities);window.initialDotOffice=initialOffice}
 teamStore=connectedTeam;
 data.team=teamStore.team;data.teamOnServer=true;save();
 const initialPage=PortalRoutes.page(location.hash);
 if(initialPage)go(initialPage,'replace');else render();
 const entry=new URL(location.href);
 if(page==='agent'&&entry.searchParams.get('adicional')==='captacao'){
  entry.searchParams.delete('adicional');history.replaceState(null,'',entry);
  const capture=data.team.find(dot=>!dot.archived&&models[dot.model]?.premium);
  if(capture)openCapture(capture.id);else chooseModel(false,true);
 }
Empresa.init().then(()=>{
  if(linkedChat && page==='home') openWhatsAppInbox('team',{jid:linkedChat[1]+'@'+linkedChat[2],name:linkedChat[1]});
  if(page==='home')welcomeCompany();
});
};

;
(()=>{
const dock=document.querySelector('.dot-shell'), log=dock.querySelector('.dot-log'), chips=dock.querySelector('.dot-chips'), form=dock.querySelector('form'), input=form.querySelector('input'), toggle=document.querySelector('.dot-toggle');
const shortcuts={settings:['Informações da empresa','Pagamentos'],panel:['Onde estão meus leads?','Cadastrar lead','Cadastrar cliente'],integrations:['Conectar API externa'],home:['Como está a fila?','Testar agente','Conectar WhatsApp'],chat:['Quem está esperando?','Resumo da fila'],agent:['Testar agente','Criar agente'],setup:['Configurar agente','Testar agente'],channel:['Como parear?','Resposta automática'],billing:['Qual a mensalidade?','Ver equipe'],quotes:['Ver cotações','Resumo da fila']};
const fold=value=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const currentPage=()=>page==='setup'?'Configurar agente':labels[page]||'Visão geral';
let previous='';
function suggest(){chips.replaceChildren();for(const label of shortcuts[page]||shortcuts.home){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=()=>ask(label);chips.append(b)}}
new MutationObserver(suggest).observe(document.getElementById('app'),{childList:true});
function line(text,user=false,action){const item=document.createElement('div');item.className='dot-line'+(user?' dot-user':'');item.textContent=text;
 if(action){const b=document.createElement('button');b.type='button';b.className='dot-link';b.textContent=action[0];b.onclick=()=>{action[1]();if(!dialog.open){const target=document.getElementById('app');target.scrollIntoView({block:'start'});target.setAttribute('tabindex','-1');target.focus({preventScroll:true})}};item.append(b)}
 log.append(item);while(log.children.length>70)log.firstChild.remove();log.scrollTop=log.scrollHeight}
async function answer(topic){const team=data.team.filter(a=>!a.archived), first=team.find(a=>a.licensed&&!a.paused)||team[0];
 if(topic==='wait'||topic==='summary'){
   const {counts}=await whatsappInboxRequest('?view=chats');
   const waiting=counts.waiting===1?'1 conversa aguarda resposta.':counts.waiting+' conversas aguardam resposta.';
   return topic==='wait'?[waiting,['Abrir fila',()=>openWhatsAppInbox('waiting')]]:
     [waiting+' Respondidas: '+counts.answered+'. Total: '+counts.total+'.',['Ver conversas',()=>openWhatsAppInbox()]];
 }
 switch(topic){
 case 'settings':return ['Em Configurações você edita a empresa, o perfil e os dados de faturamento.',['Abrir configurações',()=>go('settings')]];
 case 'panel':return ['No Meu painel você encontra leads, clientes, documentos, tarefas e pagamentos.',['Abrir meu painel',()=>go('panel')]];
 case 'integrations':return ['Cadastre os endpoints do portal e escolha quem pode consultar ou enviar cadastros.',['Abrir integrações',()=>go('integrations')]];
 case 'test':return first?['Podemos testar '+first.name+'. Responda como cliente para conferir a abertura e as perguntas seguintes.',['Testar '+first.name,()=>tryMember(first.id)]]:['Adicione um agente para começar.',['Adicionar agente',chooseModel]];
 case 'new':return ['Escolha o tipo de agente e personalize o nome, o objetivo e a primeira mensagem.',['Escolher tipo de agente',chooseModel]];
 case 'team':return ['Sua equipe tem '+team.length+' agente(s), com '+team.filter(a=>a.licensed&&!a.paused&&!a.needsBriefing).length+' ativo(s). Em Configurar, você pode ajustar as perguntas e o tom de voz.',['Gerenciar agentes',()=>go('agent')]];
 case 'auto':return ['Abra WhatsApp, selecione o agente em Respostas automáticas com Luna e ative o atendimento. Configure os termos de encaminhamento na ficha do agente.',['Abrir WhatsApp',()=>go('channel')]];
 case 'wa':return ['Abra WhatsApp para consultar a sessão. Clique em Conectar WhatsApp e escaneie pelo menu Aparelhos conectados do telefone.',['Abrir WhatsApp',()=>go('channel')]];
 case 'plan':return ['Em Configurações, abra Assinatura para gerenciar as vagas. Você pode adicionar Captação Ativa por R$ 390 por mês pelo checkout ou na Fábrica de Dots.',['Ver assinatura',()=>go('billing')]];
 case 'quotes':return [data.threads.some(t=>t.trip)?'Há fichas de viagem no portal. Abra Cotações para consultar o pedido e atualizar a etapa.':'Ainda não há fichas de viagem neste painel. Elas aparecem quando o agente de viagens encaminha um pedido.',['Ver conversas',()=>inbox()]];
 default:return ['Você está em '+currentPage()+'. Posso consultar a fila, mostrar sua equipe, iniciar um teste ou orientar a conexão do WhatsApp.']
 }}
function route(q){
 if(/integrac|api externa|portal externo/.test(q))return 'integrations';
 if(/faturamento|senha|perfil|informacoes da empresa|configuracoes/.test(q))return 'settings';
 if(/leads?|clientes?|documento|pagamento|meu painel|tarefa/.test(q))return 'panel';
 if(/automatic|palavra.chave/.test(q))return 'auto';
 if(/whats|parear|pareamento|qr|conectar|conexao/.test(q))return 'wa';
 if(/mensal|assinatura|preco|valor|custo|plano/.test(q))return 'plan';
 if(/test|experiment|simular/.test(q))return 'test';
 if(/(criar|adicionar|novo|montar|cadastrar).*(agent|equipe)|novo atendente/.test(q))return 'new';
 if(/agent|equipe|configur|personaliz/.test(q)&&!/fila|aguard|esper|resumo|conversa/.test(q))return 'team';
 if(/resumo|panorama|quant|andamento|conclui|situacao/.test(q))return 'summary';
 if(/fila|aguard|esper|precisa|prioridade|pendente|assum|conversa/.test(q))return 'wait';
 if(/cotac|viagem/.test(q))return 'quotes';
 if(/^(sim|abrir|onde|como assim|me mostra|mostrar|como)[?!. ]*$/.test(q)&&previous)return previous;
 return 'help';
}
async function ask(message){const value=message.trim();if(!value)return;line(value,true);input.value='';previous=route(fold(value));try{const [text,action]=await Empresa.dotContact(value)||await answer(previous);line(text,false,action)}catch(error){line(error.message,false)}}
form.onsubmit=e=>{e.preventDefault();ask(input.value)};
function setDot(open){
  toggle.setAttribute('aria-expanded',String(open));
  document.getElementById('dot-body').hidden=!open;
  document.body.classList.toggle('dot-expanded',open);
  toggle.querySelector('.dot-sign').textContent=open?'−':'+';
  if(open)document.querySelector('.workspace-menu').open=false;
}
toggle.onclick=()=>setDot(toggle.getAttribute('aria-expanded')!=='true');
const closeDot=()=>{setDot(false);toggle.focus()};
dock.querySelector('.dot-close').onclick=closeDot;
dock.onkeydown=event=>{if(event.key==='Escape')closeDot()};
document.addEventListener('pointerdown',event=>{if(toggle.getAttribute('aria-expanded')==='true'&&!dock.contains(event.target)&&!toggle.contains(event.target)&&!event.target.closest('[data-open-dot]'))setDot(false)});
document.addEventListener('click', event => {
  if (!event.target.closest('[data-open-dot]')) return;
  if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
  input.focus();
});
line('Oi, eu sou o Dot. Quer saber quem está esperando ou testar um agente comigo?');suggest();
})();

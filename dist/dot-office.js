import {arrangeRoom,routes,removeStation,changeDestination,removeConnection,setRouteKeywords,requestTypes,addRequestRoute,requestDestination} from './office-room.mjs';
import {receptionIntent,specialistGreeting,quoteTurn,simulatedPaymentMethod,afterSaleTurn,requestsExchange,exchangeFeedback} from './office-reception.mjs';

(() => {
  const flows = {
    recepcao: {name:'Recepção automática',roles:['atendimento','orcamento','suporte','financeiro','pos-venda']},
    venda: {name:'Venda de produto', roles:['atendimento','orcamento','financeiro','pos-venda'],
      lead:'Queria um tênis para caminhada. Vocês têm o número 39?', context:'Tênis de caminhada · nº 39',
      lines:{
        atendimento:'Oi, Nina! Anotei que você procura um tênis de caminhada no 39.',
        orcamento:'Nina, separei uma opção no seu tamanho. A proposta deste exemplo ficou em R$ 180.',
        financeiro:'Tudo certo, Nina. O pagamento deste pedido de exemplo está confirmado.',
        'pos-venda':'Oi, Nina! Como ficou o tênis? Se precisar trocar o tamanho, posso ajudar.'
      }},
    consultoria: {name:'Consultoria', roles:['atendimento','consultoria','orcamento'],
      lead:'Tenho duas opções em mente. Vocês podem me ajudar a escolher?', context:'Comparação de duas opções',
      lines:{atendimento:'Oi, Nina! Vou reunir o que você já avaliou.',consultoria:'Você prefere priorizar o prazo ou o custo? Assim consigo comparar as duas opções.',orcamento:'Com as prioridades definidas, preparei uma proposta para você avaliar.'}},
    suporte: {name:'Suporte', roles:['atendimento','suporte','pos-venda'],
      lead:'O produto chegou com uma peça solta. Como faço para resolver?', context:'Produto com peça solta',
      lines:{atendimento:'Oi, Nina! Registrei o que aconteceu com a peça.',suporte:'Recebi seu relato, Nina. Vou orientar a troca da peça e acompanhar o pedido.', 'pos-venda':'Nina, a peça de reposição chegou certinha?'}},
    personalizado: {name:'Meu fluxo',roles:['atendimento','orcamento','financeiro','pos-venda'],lead:'Olá! Quero fazer um pedido.',context:'Pedido de exemplo',lines:{}},
    equipe: {name:'Minha equipe ativa', lead:'Olá! Preciso de ajuda e gostaria de falar com a equipe.', context:'Pedido de atendimento',lines:{}}
  };
  const ranks = ['captacao','atendimento','duvidas','consultoria','comercial','vendas','orcamento','agendamento','reservas','matriculas','financeiro','cobranca','suporte','personalizado','pos-venda'];
  const roles = {
    atendimento:['Atendimento','Entende o motivo do contato.','Recebi seu pedido, Nina. Vou registrar o que você precisa.',0],
    orcamento:['Orçamento','Prepara a proposta.','Vou preparar uma proposta com os detalhes que você já informou.',80],
    financeiro:['Financeiro','Confere o pagamento.','Vou conferir com você os detalhes do pagamento.',177],
    'pos-venda':['Pós-venda','Acompanha o resultado.','Nina, deu tudo certo depois do atendimento?',295],
    consultoria:['Consultoria','Ajuda a escolher a solução.','Qual critério faz mais diferença para sua escolha?',201],
    suporte:['Suporte','Investiga e resolve o problema.','Já recebi seu relato. Vamos conferir juntos o que aconteceu.',239]
  };
  const demo = () => document.documentElement.hasAttribute('data-local-office-demo');
  const active = () => data.team.filter(dot => dot.licensed && !dot.paused && !dot.archived && !dot.needsBriefing && (demo()||!models[dot.model]?.premium));
  const modelOf = key => models.find(m => m.key === key);
  function roleOf(key){
    if(roles[key])return roles[key];
    const m=modelOf(key);
    return [m.name,m.description,m.greeting,(models.indexOf(m)*53)%360];
  }
  function defaultSteps(key){
    if(!demo()&&key!=='recepcao'){
      return active().map(dot=>({role:models[dot.model].key,id:dot.id}));
    }
    if(key==='recepcao'){
      const s=session;
      return flows.recepcao.roles.map(role=>{
        const base=role==='suporte'?'suporte':'venda';
        const existing=s?.orders[base]?.find(step=>step.role===role);
        return {role,id:existing?.id||''};
      });
    }
    if(key==='equipe'){
      const rank=dot=>ranks.indexOf(models[dot.model].key);
      return active().sort((a,b)=>rank(a)-rank(b)).map(dot=>({role:models[dot.model].key,id:dot.id}));
    }
    return (flows[key]||flows.personalizado).roles.map(role=>({role,id:''}));
  }
  function assignment(step){
    return step.id ? active().find(dot=>dot.id===step.id) : active().find(dot=>models[dot.model].key===step.role);
  }
  function teamSteps(steps){
    if(demo())return steps;
    const ids=new Set();
    return steps.flatMap(step=>{
      const dot=assignment(step);
      if(!dot||ids.has(dot.id))return [];
      ids.add(dot.id);
      return [{...step,id:dot.id}];
    });
  }
  function workingIndex(steps,activity){
    if(!activity?.id)return -1;
    return steps.findIndex(step=>assignment(step)?.id===activity.id&&(!activity.role||activity.role===step.role));
  }
  function dotIntro(step){
    return officeIntro(officeIdentity(assignment(step),step.role));
  }
  function customerPreview(messages){
    const bubbles=messages.filter(m=>m.from!=='Mesa'&&!m.internal).map(m=>{
      const outgoing=m.from==='Você'||m.from==='Cliente';
      return '<p class="of-wa-bubble '+(outgoing?'sent':'received')+'"><span class="of-sr">'+(outgoing?'Cliente':'Empresa')+': </span>'+esc(m.text)+'</p>';
    }).join('');
    return '<section class="of-wa-preview" aria-label="Prévia do WhatsApp do cliente"><div class="of-wa-head"><span aria-hidden="true">a</span><div><b>Atenda</b><small>WhatsApp · prévia local</small></div></div>'+
      '<div class="of-wa-log" role="log" aria-label="Mensagens vistas pelo cliente">'+(bubbles||'<p class="of-wa-empty">Envie uma mensagem abaixo para começar.</p>')+'</div></section>';
  }
  const paths={
    edit:'M4 20h4L20 8l-4-4L4 16v4z M14 6l4 4', play:'m8 5 11 7-11 7z',
    chat:'M20 12a8 8 0 0 1-8 8H4l1.6-4A8 8 0 1 1 20 12z M8 10h8 M8 14h5',
    arrow:'M4 12h15m-6-6 6 6-6 6', up:'m5 15 7-7 7 7',down:'m5 9 7 7 7-7',
    check:'m5 12 4 4L19 6',close:'m6 6 12 12m0-12L6 18',plus:'M12 5v14M5 12h14',
    reset:'M4 5v5h5 M4 10a8 8 0 1 1 1 8',route:'M5 6h6a4 4 0 0 1 0 8H9a3 3 0 0 0 0 6h9 M3 6h2 M16 17l3 3-3 3',
    done:'m3 12 4 4 9-10m-3 9 2 2 7-8'
  };
  const glyph=key=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[key]+'"/></svg>';
  function stationScene(){
    return '<span class="of-scene" aria-hidden="true"><i class="of-rug"></i><i class="of-chair"></i>'+
          '<img class="of-mascot" draggable="false" src="/dot-landing.webp" alt="" width="104" height="104">'+
          '<i class="of-desk"><i class="of-foot left"></i><i class="of-foot right"></i><i class="of-surface"></i><i class="of-fascia"></i></i>'+
          '<i class="of-monitor"></i><i class="of-notebook"></i><i class="of-plant"></i></span>';
  }
  function transferTrace(container,from,to){
    if(!from||!to||from===to||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const bounds=container.getBoundingClientRect(),start=from.getBoundingClientRect(),end=to.getBoundingClientRect();
    const x=start.left+start.width/2,y=start.top+start.height*.68;
    const dx=end.left+end.width/2-x,dy=end.top+end.height*.68-y;
    const trace=document.createElement('i');trace.className='of-transfer-trace';trace.setAttribute('aria-hidden','true');
    Object.assign(trace.style,{left:(x-bounds.left)+'px',top:(y-bounds.top)+'px',width:Math.hypot(dx,dy)+'px',transform:'rotate('+Math.atan2(dy,dx)+'rad)'});
    container.append(trace);trace.addEventListener('animationend',()=>trace.remove(),{once:true});
    setTimeout(()=>trace.remove(),1300);
  }
  const label=n=>String(n+1).padStart(2,'0');
  let session;
  function workspace(){
    const key='atenda.dot-office.v1.'+AtendaAuth.user.id;
    if(session?.key===key)return session;
    let saved={};
    try{saved=JSON.parse(localStorage.getItem(key))||{}}catch{}
    const orders={};
    for(const name of Object.keys(flows)){
      const steps=saved.orders?.[name];
      if(Array.isArray(steps)&&steps.length&&steps.every(s=>s&&modelOf(s.role)&&typeof s.id==='string'))orders[name]=steps;
    }
    // Older saved offices retain their custom sequences when reception first appears.
    const flow=demo()?(saved.receptionVersion===1&&Object.hasOwn(flows,saved.flow)?saved.flow:'recepcao'):'equipe';
    if(demo()&&orders.recepcao){
      const expected=flows.recepcao.roles;
      const savedSteps=orders.recepcao;
      if(savedSteps.every((step,i)=>step.role===expected[i])){
        for(const role of expected.slice(savedSteps.length)){
          savedSteps.push({role,id:orders.venda?.find(step=>step.role===role)?.id||''});
        }
      }else delete orders.recepcao;
    }
    session={key,flow,orders,namedFlows:{},unsavedCases:new Map(),selected:0,turn:-1,done:false,note:'',reception:newConversation()};
    return session;
  }
  function newConversation(){return {messages:[],draft:'',pending:null,destination:null,quoteItem:'',paymentMethod:null,handoff:null,issue:'',route:['atendimento']}}
  function resetRun(s){s.turn=-1;s.done=false;s.selected=0;s.note='';s.reception=newConversation()}
  function save(s){s.dirty=true;s.note='Alterações na mesa. Salve o rascunho para acessá-lo em outro dispositivo.'}
  async function loadDraft(s){
    if(s.loaded)return;
    if(!s.loading)s.loading=(window.initialDotOffice?Promise.resolve(window.initialDotOffice):PortalSpaces.request('office')).then(doc=>{
      delete window.initialDotOffice;
      OfficeIdentities.load(doc.draft?.identities);
      if(doc.draft){
        s.graphs=doc.draft.graphs||{};s.orders=doc.draft.orders;s.namedFlows=doc.draft.namedFlows||{};
        s.flow=demo()||Object.hasOwn(s.namedFlows,doc.draft.flow)||doc.draft.flow==='personalizado'?doc.draft.flow:'equipe';resetRun(s);
      }
      s.rev=doc.rev;s.loaded=true;
    }).finally(()=>{s.loading=null});
    return s.loading;
  }
  function mainChannel(){return whatsappInboxRequest('',{method:'POST',body:JSON.stringify({op:'automatic',mode:'status'})},'')}
  function messageLines(messages){
    return messages.map(m=>{
      const customer=m.from==='Você'||m.from==='Cliente';
      const author=customer?'Cliente':m.from==='Você · Equipe'?(m.person||'Equipe'):m.from;
      return '<p class="of-line '+(customer?'customer':'')+'"><b>'+esc(author)+'</b><span>'+esc(m.text)+'</span></p>';
    }).join('');
  }
  function archivePrefix(s){return 'atenda.office.closed.'+encodeURIComponent(s.key)+'/'}
  function archiveCase(s){
    const r=s.reception,closedAt=Date.now();
    const record={id:crypto.randomUUID(),closedAt,order:r.quoteItem||(r.supportReference?'Pedido '+r.supportReference:'Pedido da conversa'),
      payment:r.paymentMethod,issue:r.issue,agency:r.handoff==='closed'?(r.person||'Equipe'):'Pós-venda',messages:r.messages.slice()};
    try{localStorage.setItem(archivePrefix(s)+record.id,JSON.stringify(record))}
    catch{
      s.unsavedCases.set(record.id,record);
      s.note='O navegador não conseguiu salvar este atendimento. Ele fica disponível nesta sessão.';
    }
  }
  function archivedCases(s){
    const records=new Map(s.unsavedCases),prefix=archivePrefix(s);
    try{
      for(const key of Object.keys(localStorage)){
        if(!key.startsWith(prefix))continue;
        try{
          const record=JSON.parse(localStorage.getItem(key));
          if(record?.id===key.slice(prefix.length)&&Number.isFinite(record.closedAt)&&
              Array.isArray(record.messages)&&record.messages.every(m=>typeof m?.text==='string'&&typeof m.from==='string')){
            records.set(record.id,record);
          }
        }catch{}
      }
    }catch{}
    return [...records.values()].sort((a,b)=>b.closedAt-a.closedAt);
  }
  class DotOffice extends HTMLElement{
    connectedCallback(){
      this.state=workspace();
      this.graphs=new Map();
      this.localRoom=document.documentElement.hasAttribute('data-local-office-demo');
      this.openOffice();
      this.onclick=e=>this.clickAction(e);
      this.oninput=e=>{
        if(e.target.name==='person-name'){e.target.setCustomValidity('');this.state.reception.nameDraft=e.target.value}
        if(e.target.name==='customer-message'){e.target.setCustomValidity('');this.state.reception.draft=e.target.value}
      };
      this.onkeydown=e=>{
        if(e.target.name==='customer-message'&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing){
          e.preventDefault();if(!e.repeat)e.target.form.requestSubmit();
        }
      };
      this.onsubmit=e=>{
        if(e.target.matches('.room-message-form')){
          e.preventDefault();const message=e.target.elements.message;
          if(message.value.trim())this.startPath(message.value.trim());else message.focus();
          return;
        }
        if(!e.target.matches('.of-reception-form'))return;
        e.preventDefault();this.receive(e.target.elements['customer-message'].value);
      };
      this.bindFloor();
      this.paint();
      this.scheduleReception();
    }
    bindFloor(){
      if(this.localRoom){
        this.addEventListener('keydown',e=>{
          if(e.key==='Escape'){
            if(this.source!=null){this.source=null;this.paint('wire-mode')}
            const more=this.querySelector('.room-menu[open]');if(more){more.open=false;more.querySelector('summary').focus()}
            if(this.placing!=null){this.placing=null;this.paint('seat',this.state.selected)}
            const picker=this.querySelector('.of-picker[open]');if(picker){picker.open=false;picker.querySelector('summary').focus()}
          }
        });
        this.onfocusout=e=>{
          const picker=e.target.closest('.of-picker[open],.room-menu[open]');
          if(picker&&e.relatedTarget&&!picker.contains(e.relatedTarget))picker.open=false;
        };
        return;
      }
      const station=el=>el?.closest('[data-act="seat"]');
      let source=null;
      const clear=()=>{
        source=null;
        for(const seat of this.querySelectorAll('[data-target],[data-lifted]')){
          delete seat.dataset.target;delete seat.dataset.lifted;
        }
      };
      const mark=seat=>{
        this.querySelector('[data-target]')?.removeAttribute('data-target');
        if(seat&&Number(seat.dataset.index)!==source)seat.dataset.target='';
      };
      this.ondragstart=e=>{
        const seat=station(e.target);
        if(!seat||this.automatic||this.state.saving){e.preventDefault();return}
        source=Number(seat.dataset.index);seat.dataset.lifted='';
        e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',String(source));
      };
      this.ondragover=e=>{
        if(source===null)return;
        const seat=station(e.target);mark(seat);
        if(seat){e.preventDefault();e.dataTransfer.dropEffect='move'}
      };
      this.ondrop=e=>{
        if(source===null)return;
        e.preventDefault();
        const from=source,seat=station(e.target);clear();
        if(seat)this.moveSeat(from,Number(seat.dataset.index));
      };
      this.ondragend=clear;
      this.onpointerdown=e=>{
        const grip=e.target.closest('.of-grip');
        if(!grip||e.pointerType==='mouse'||this.state.saving)return;
        const seat=station(grip);source=Number(seat.dataset.index);
        grip.setPointerCapture(e.pointerId);seat.dataset.lifted='';
      };
      this.onpointermove=e=>{
        if(source!==null&&e.target.hasPointerCapture?.(e.pointerId))mark(station(document.elementFromPoint(e.clientX,e.clientY)));
      };
      this.onpointerup=e=>{
        if(source===null||!e.target.hasPointerCapture?.(e.pointerId))return;
        const from=source,target=station(document.elementFromPoint(e.clientX,e.clientY));
        e.target.releasePointerCapture(e.pointerId);clear();
        if(target)this.moveSeat(from,Number(target.dataset.index));
      };
      this.onpointercancel=e=>{if(e.pointerType!=='mouse')clear()};
      this.onfocusout=e=>{
        const menu=e.target.closest('.of-picker[open]');
        if(menu&&e.relatedTarget&&!menu.contains(e.relatedTarget))menu.open=false;
      };
      this.addEventListener('keydown',e=>{
        const menu=this.querySelector('.of-picker[open]');
        if(menu&&e.key==='Escape'){menu.open=false;menu.querySelector('summary').focus()}
      });
    }
    moveSeat(from,to){
      const s=this.state,steps=this.steps.slice();
      if(this.automatic||s.saving||from===to||!steps[from]||!steps[to])return;
      const [step]=steps.splice(from,1);steps.splice(to,0,step);
      s.orders[s.flow]=steps;resetRun(s);s.selected=to;save(s);
      s.note=roleOf(step.role)[0]+' agora é a etapa '+(to+1)+'. Salve o rascunho para guardar a ordem.';
      this.paint('seat',to);
    }
    selectFlow(key){
      const s=this.state;
      if(s.saving||!(Object.hasOwn(flows,key)||Object.hasOwn(s.namedFlows,key)))return;
      if(key!==s.flow){
        this.clearPath();this.wiring=false;this.source=null;this.lastWire=null;this.undoRoom=null;this.showConversation=false;
        this.placing=null;
        if(key==='personalizado'&&!s.orders.personalizado){
          const base=this.automatic?['atendimento','orcamento','financeiro','pos-venda','suporte'].map(role=>this.steps.find(step=>step.role===role)).filter(Boolean):this.steps;
          s.orders.personalizado=(base.length?base:defaultSteps(key)).map(step=>({...step}));
        }
        clearTimeout(this.receptionTimer);resetRun(s);s.flow=key;save(s);
      }
      this.paint('office-flow');
    }
    nameFlow(rename){
      const s=this.state,key=rename?s.flow:crypto.randomUUID();
      modal(rename?'Renomear fluxo':'Salvar como novo fluxo','<form class="of-name-flow"><label class="field">Nome do fluxo<input name="flowName" maxlength="64" required placeholder="Ex.: Vendas"></label>'+
        '<p>'+(rename?'As etapas continuam na mesma ordem.':'As etapas e os responsáveis do fluxo atual serão copiados.')+'</p><button class="btn">Salvar fluxo</button></form>');
      const form=dc.querySelector('.of-name-flow'),input=form.elements.flowName;
      input.value=rename?s.namedFlows[key]:'';input.focus();
      input.oninput=()=>input.setCustomValidity('');
      form.onsubmit=e=>{
        e.preventDefault();
        const name=input.value.trim();
        if(!name||Object.entries(s.namedFlows).some(([id,label])=>id!==key&&label.toLocaleLowerCase('pt-BR')===name.toLocaleLowerCase('pt-BR'))){
          input.setCustomValidity(name?'Já existe um fluxo seu com esse nome.':'Dê um nome ao fluxo.');input.reportValidity();return;
        }
        if(!rename){
          const copy=this.localRoom&&(this.localGraph||this.automatic)?this.graph:null;
          s.orders[key]=(this.baseSteps.length?this.baseSteps:defaultSteps('personalizado')).map(step=>({...step}));
          if(copy)this.storeGraph(key,copy);
          this.clearPath();this.source=null;this.lastWire=null;
          clearTimeout(this.receptionTimer);resetRun(s);s.flow=key;
        }
        s.namedFlows[key]=name;save(s);dialog.close();this.persistOffice(false);
      };
    }
    flowPicker(){
      const s=this.state;
      const option=(key,name)=>'<button type="button" data-act="flow" data-key="'+esc(key)+'" aria-pressed="'+(s.flow===key)+'">'+esc(name)+(s.flow===key?glyph('check'):'')+'</button>';
      return '<details class="of-picker"><summary name="office-flow"><small>Fluxo de atendimento</small><strong>'+esc(this.flow.name)+'</strong>'+glyph('down')+'</summary><div class="of-choices">'+
        '<b>Meus fluxos</b>'+Object.entries(s.namedFlows).map(([key,name])=>option(key,name)).join('')+
        '<button data-act="new-flow">'+glyph('plus')+' Novo fluxo</button>'+
        (demo()?'<b>Modelos da mesa</b>'+Object.entries(flows).map(([key,f])=>option(key,f.name)).join(''):option('equipe',flows.equipe.name))+'</div></details>';
    }
    async openOffice(){
      const s=this.state;
      try{
        await loadDraft(s);
        if(this.isConnected)this.paint();
        s.channel=await mainChannel();this.liveActivity=s.channel.activity;this.watchActivity();
      }catch(e){s.note=e.message}
      if(this.isConnected)this.paint();
    }
    watchActivity(){
      clearTimeout(this.activityTimer);
      if(!this.isConnected)return;
      this.activityTimer=setTimeout(async()=>{
        if(!document.hidden){
          let activity=null;
          try{activity=(await mainChannel()).activity}catch{}
          if(!this.isConnected)return;
          this.liveActivity=activity;this.markWorking();
        }
        this.watchActivity();
      },5000);
    }
    markWorking(){
      const index=workingIndex(this.steps,this.liveActivity);
      for(const badge of this.querySelectorAll('.of-live-badge')){
        const active=Number(badge.dataset.index)===index;
        badge.hidden=!active;badge.closest('.of-seat').classList.toggle('is-working',active);
      }
    }
    async persistOffice(publish){
      const s=this.state;
      if(s.saving||!s.loaded)return;
      const value={identities:OfficeIdentities.values,flow:s.flow,namedFlows:s.namedFlows,orders:{...s.orders,[s.flow]:this.steps},graphs:{...s.graphs}};
      if(this.localGraph)value.graphs[s.flow]={edges:this.localGraph.edges,intents:this.localGraph.intents};
      s.saving=true;this.paint();
      try{
        if(!publish){
          const doc=await PortalSpaces.request('office',null,{op:'save',rev:s.rev,value});
          s.graphs=doc.draft.graphs||{};s.orders=doc.draft.orders;s.rev=doc.rev;s.dirty=false;OfficeIdentities.edited=false;s.note='Rascunho salvo para a empresa.';
        }else{
          if(s.dirty||OfficeIdentities.edited||!s.rev||!s.channel)throw Error('Salve a mesa e confira a conexão antes de publicar.');
          s.channel=await PortalSpaces.request('office',null,{op:'publish',rev:s.rev,channelRev:s.channel.revision});
          s.note='Mesa publicada no WhatsApp principal.';
        }
      }catch(e){s.note=e.message;if(e.status===409)s.note+=' Recarregue o portal para consultar a versão atual.'}
      finally{s.saving=false;if(this.isConnected)this.paint()}
    }
    confirmPublication(){
      const steps=this.steps,entry=assignment(steps[0]||{});
      if(!entry){this.state.note='Escolha um Dot ativo para a primeira estação.';this.paint();return}
      const routes=steps.map((step,i)=>'<li>'+esc(roleOf(step.role)[0])+' · '+esc(assignment(step)?.name||(step.id?'Indisponível':'Recepção ('+entry.name+')'))+'</li>').join('');
      modal('Publicar no WhatsApp principal','<p>'+esc(entry.name)+' recebe as mensagens. Os próximos pedidos seguem para o Dot do assunto.</p><ul>'+routes+'</ul><button class="btn" id="office-confirm">Publicar mesa</button>');
      dc.querySelector('button').onclick=()=>{dialog.close();this.persistOffice(true)};
    }
    disconnectedCallback(){this.clearPath();this.room?.dispose();clearTimeout(this.receptionTimer);clearTimeout(this.activityTimer)}
    get automatic(){return this.state.flow==='recepcao'}
    get baseSteps(){
      const {flow,orders}=this.state;
      return teamSteps(!demo()&&flow==='equipe'?[...(orders[flow]||[]),...defaultSteps(flow)]:orders[flow]||defaultSteps(flow));
    }
    get localGraph(){
      if(!this.localRoom||!this.state.loaded)return null;
      const key=this.state.flow;
      if(!this.graphs.has(key)){
        let value=this.state.graphs?.[key]?{steps:this.baseSteps,...this.state.graphs[key]}:null;
        try{
          const graph=JSON.parse(localStorage.getItem(this.state.key+'.room-graph.'+key));
          if(Array.isArray(graph?.steps)&&graph.steps.every(st=>st&&modelOf(st.role)&&typeof st.id==='string')&&
            Array.isArray(graph.edges)&&graph.edges.every(e=>Array.isArray(e)&&e.length===2&&e[0]!==e[1]&&e.every(i=>Number.isInteger(i)&&i>=0&&i<graph.steps.length))){
            if(!Array.isArray(graph.intents)){
              graph.intents=graph.edges.filter(([a,b])=>graph.steps[a].role==='atendimento'&&['orcamento','suporte'].includes(graph.steps[b].role))
                .map(([from,to])=>({from,to,intent:graph.steps[to].role}));
            }
            value=graph;
          }
        }catch{}
        this.graphs.set(key,value);
      }
      return this.graphs.get(key);
    }
    get steps(){return this.localGraph?.steps||this.baseSteps}
    get graph(){
      if(this.localGraph)return this.localGraph;
      const steps=this.baseSteps,edges=routes(steps,this.automatic);
      const intents=this.automatic?edges.filter(([i])=>steps[i].role==='atendimento')
        .map(([from,to])=>({from,to,intent:steps[to].role})):[];
      return {steps,edges,intents};
    }
    deskName(i){
      const step=this.steps[i];
      return step.role==='atendimento'?'Recepção':roleOf(step.role)[0];
    }
    storeGraph(key,value){
      this.graphs.set(key,value);
      try{const name=this.state.key+'.room-graph.'+key;
        if(value)localStorage.setItem(name,JSON.stringify(value));else localStorage.removeItem(name);
      }catch{this.state.note+=' O navegador não conseguiu salvar a mesa.'}
    }
    clearPath(){clearTimeout(this.pathTimer);if(this.pathRun)resetRun(this.state);this.pathRun=null}
    applyGraph(graph,note,wire=null){
      this.undoRoom={flow:this.state.flow,graph:this.localGraph};
      clearTimeout(this.receptionTimer);this.clearPath();resetRun(this.state);
      this.source=null;this.placing=null;this.lastWire=wire;this.state.note=note;
      this.storeGraph(this.state.flow,graph);this.state.dirty=true;this.paint('wire-mode');
    }
    requestLabel(rule){
      return rule.intent==='keywords'?rule.terms.join(', '):requestTypes[rule.intent]?.label||rule.intent;
    }
    editConnection(from,to){
      const graph=this.graph,rules=graph.intents.filter(r=>r.from===from&&r.to===to);
      const title=this.deskName(from)+' → '+this.deskName(to);
      const choices=rules.map((rule,i)=>'<option value="'+i+'">'+esc(this.requestLabel(rule))+'</option>').join('');
      const editor=graph.steps[from].role==='atendimento'?'<form class="room-route-form">'+
        (rules.length>1?'<label class="field">Tipo de pedido a editar<select name="rule">'+choices+'</select></label>':'')+
        '<p data-rule></p><label class="field">Palavras-chave<input name="terms" required maxlength="240" placeholder="Ex.: orientação, ajuda para escolher"></label>'+
        '<small>Separe as expressões por vírgula. Elas passam a definir este tipo de pedido.</small><button class="btn">Salvar palavras-chave</button></form>':'';
      modal(title,editor+'<button class="btn light room-remove-route" type="button" data-unlink>Excluir esta saída</button>');
      const form=dc.querySelector('.room-route-form');
      if(form){
        const {rule,terms}=form.elements;
        const selected=()=>rules[rule?Number(rule.value):0];
        const prefill=()=>{
          const current=selected();terms.value=current?.terms?.join(', ')||'';
          terms.setCustomValidity('');form.querySelector('[data-rule]').textContent=current?'Regra atual: '+this.requestLabel(current):'Esta saída ainda não tem palavras-chave.';
        };
        if(rule)rule.onchange=prefill;
        terms.oninput=()=>terms.setCustomValidity('');prefill();
        form.onsubmit=e=>{
          e.preventDefault();let updated;
          try{updated=setRouteKeywords(graph,from,to,terms.value,selected())}
          catch(error){terms.setCustomValidity(error.message);terms.reportValidity();return}
          dialog.close();this.applyGraph(updated,'Palavras-chave salvas para '+title+'.',[from,to]);
        };
      }
      dc.querySelector('[data-unlink]').onclick=()=>{
        dialog.close();this.applyGraph(removeConnection(graph,from,to),'Saída '+title+' excluída.');
      };
    }
    receptionConnection(graph,from,to,outputs,replace){
      const rules=graph.intents.filter(rule=>rule.from===from);
      const available=Object.keys(requestTypes).filter(key=>!rules.some(rule=>rule.intent===key));
      const suggested=available.includes(graph.steps[to].role)?graph.steps[to].role:available[0];
      const target=esc(this.deskName(to));
      const choices=available.map(key=>'<option value="'+key+'" '+(key===suggested?'selected':'')+'>'+esc(requestTypes[key].label)+'</option>').join('');
      const other=outputs.filter(i=>i!==to);
      modal('Recepção → '+this.deskName(to),'<form class="room-route-form"><label class="field">Qual pedido vai para '+target+'?<select name="kind">'+choices+
        '<option value="keywords">Palavras que eu escolher</option></select></label><label class="field" data-terms>Palavras ou expressões, separadas por vírgula<input name="terms" maxlength="240" placeholder="Ex.: aula experimental, visita guiada"></label>'+
        '<p data-example></p><button class="btn" type="submit">'+(outputs.includes(to)?'Adicionar tipo de pedido':'Criar saída')+'</button></form>'+
        (rules.length?'<section class="room-rules"><h3>Saídas atuais</h3><ul>'+rules.map(rule=>'<li>'+esc(this.requestLabel(rule))+' → <b>'+esc(this.deskName(rule.to))+'</b></li>').join('')+'</ul></section>':'')+
        (other.length?'<details class="room-replace"><summary>Substituir uma saída existente</summary><div class="room-options">'+
          other.map(i=>'<button class="btn light" data-replace="'+i+'">'+esc(this.deskName(i))+' → '+target+'</button>').join('')+'</div></details>':''));
      const form=dc.querySelector('.room-route-form'),{kind,terms}=form.elements;
      const update=()=>{
        const custom=kind.value==='keywords';
        form.querySelector('[data-terms]').hidden=!custom;terms.disabled=!custom;terms.required=custom;
        form.querySelector('[data-example]').textContent=custom?'Basta a mensagem conter uma das expressões.':'Exemplo: “'+requestTypes[kind.value].example+'”';
        kind.setCustomValidity('');terms.setCustomValidity('');
      };
      kind.onchange=update;terms.oninput=()=>terms.setCustomValidity('');update();
      form.onsubmit=e=>{
        e.preventDefault();
        let graphWithRoute;
        try{graphWithRoute=addRequestRoute(graph,from,to,kind.value,terms.value)}
        catch(error){
          const input=kind.value==='keywords'?terms:kind;
          input.setCustomValidity(error.message);input.reportValidity();return;
        }
        dialog.close();
        this.applyGraph(graphWithRoute,this.requestLabel(graphWithRoute.intents.at(-1))+' → '+this.deskName(to)+'. Saída salva nesta mesa.',[from,to]);
      };
      dc.querySelectorAll('[data-replace]').forEach(button=>button.onclick=()=>{dialog.close();replace(Number(button.dataset.replace))});
    }
    connect(from,to){
      if(from===to||!this.steps[from]||!this.steps[to])return;
      const graph=this.graph,outputs=graph.edges.filter(([a])=>a===from).map(([,b])=>b);
      const finish=previous=>{
        this.applyGraph(changeDestination(graph,from,to,previous),this.deskName(from)+' → '+this.deskName(to)+'. Conexão pronta para testar.',[from,to]);
      };
      if(graph.steps[from].role==='atendimento')return this.receptionConnection(graph,from,to,outputs,finish);
      if(outputs.length===1&&outputs.includes(to)){this.source=null;this.lastWire=[from,to];this.state.note='Essa conexão já está na mesa.';this.paint('test-path');return}
      if(outputs.length<2){finish(outputs[0]);return}
      modal('Qual saída vai mudar?', '<p>Escolha a ligação de '+esc(this.deskName(from))+' que passará a levar a '+esc(this.deskName(to))+'.</p><div class="room-options">'+
        outputs.filter(i=>i!==to).map(i=>'<button class="btn light" data-replace="'+i+'">'+esc(this.deskName(from))+' → '+esc(this.deskName(i))+'</button>').join('')+'</div>');
      dc.querySelectorAll('[data-replace]').forEach(b=>b.onclick=()=>{dialog.close();finish(Number(b.dataset.replace))});
    }
    addRoomDot(){
      const choices=[...active().map(d=>({id:d.id,role:models[d.model].key,name:d.name})),...models.map(m=>({id:'',role:m.key,name:m.name}))];
      const options=(list,offset)=>list.map((d,i)=>'<option value="'+(i+offset)+'">'+esc(d.name)+'</option>').join('');
      const n=active().length;
      modal('Adicionar Dot à mesa','<form><label class="field">Dot ou modelo<select name="dot">'+(n?'<optgroup label="Sua equipe">'+options(choices.slice(0,n),0)+'</optgroup>':'')+
        '<optgroup label="Modelos de exemplo">'+options(choices.slice(n),n)+'</optgroup></select></label><button class="btn">Adicionar à sala</button></form>');
      dc.querySelector('form').onsubmit=e=>{
        e.preventDefault();const picked=choices[Number(e.target.elements.dot.value)],g=this.graph;
        dialog.close();this.applyGraph({...g,steps:[...g.steps,{role:picked.role,id:picked.id,deskKey:crypto.randomUUID()}]},'Dot adicionado. Conecte a nova estação.');
      };
    }
    startPath(message){
      if(!this.steps.length)return;
      clearTimeout(this.receptionTimer);this.clearPath();resetRun(this.state);
      const start=message?0:this.lastWire?.[0]??0;
      this.source=null;this.wiring=false;this.showConversation=false;
      if(message)this.transcriptOpen=true;
      const wireRule=!message&&this.lastWire&&this.graph.intents?.findLast(rule=>rule.from===start&&rule.to===this.lastWire[1]);
      const example=wireRule&&(wireRule.intent==='keywords'?wireRule.terms[0]:requestTypes[wireRule.intent]?.example);
      this.pathRun={visited:[],request:message||example,messages:[{from:'Cliente',text:message||example||'Olá! Preciso de ajuda com meu pedido.'}],finished:false};
      this.visitDesk(start);
    }
    visitDesk(i){
      const run=this.pathRun,from=run.visited.at(-1);
      run.visited.push(i);
      run.messages.push({from:this.deskName(i),stationIndex:i,text:dotIntro(this.steps[i])});
      const choices=this.graph.edges.filter(([a])=>a===i).map(([,b])=>b);
      const repeat=run.visited.slice(0,-1).includes(i);
      run.finished=!choices.length||repeat;
      run.reason=repeat?'Ciclo encontrado. Teste concluído.':!choices.length?'Fim do caminho.':'';
      this.state.turn=this.state.selected=i;this.state.done=run.finished;
      const graph=this.graph;
      const conditional=run.request&&graph.intents?.some(rule=>rule.from===i);
      const preferred=conditional?requestDestination(graph,i,run.request):!run.request&&run.visited.length===1&&this.lastWire?.[0]===i?this.lastWire[1]:null;
      const next=choices.includes(preferred)?preferred:choices.length===1&&!conditional?choices[0]:null;
      run.choices=!run.finished&&next==null?choices:[];
      this.paint();this.passMessage(from??-1,i);
      if(!run.finished&&next!=null)this.pathTimer=setTimeout(()=>{if(this.isConnected&&this.pathRun===run)this.visitDesk(next)},1050);
    }
    get flow(){const s=this.state;return flows[s.flow]||{...flows.personalizado,name:s.namedFlows[s.flow]}}
    message(step){
      return dotIntro(step)+' '+(this.flow.lines[step.role]||roleOf(step.role)[2].replaceAll('{nome}',()=>assignment(step)?.name||roleOf(step.role)[0]));
    }
    clickAction(e){
      if(this.placing!=null&&e.target.closest('.free-floor')){
        this.room.place(this.placing,e.clientX,e.clientY);
        this.placing=null;this.paint('seat',this.state.selected);return;
      }

      const button=e.target.closest('button[data-act]');
      if(!button||!this.contains(button))return;
      const s=this.state,steps=this.steps;
      if(s.saving)return;
      switch(button.dataset.act){
        case 'close-test':this.clearPath();resetRun(s);this.paint('test-path');return;
        case 'conversation':
          this.showConversation=!this.showConversation;this.paint('conversation');return;
        case 'wire-mode':
          this.clearPath();this.wiring=!this.wiring;this.source=null;this.placing=null;this.showConversation=false;this.paint('wire-mode');return;
        case 'connect':{
          const i=Number(button.dataset.index);
          if(this.source!=null&&this.source!==i)return this.connect(this.source,i);
          this.source=this.source===i?null:i;this.paint('connect',i);return;
        }
        case 'add-room-dot':return this.addRoomDot();
        case 'test-path':return this.startPath();
        case 'branch-path':if(this.pathRun?.choices.includes(Number(button.dataset.index)))this.visitDesk(Number(button.dataset.index));return;
        case 'undo-room':{
          const undo=this.undoRoom;
          if(undo?.flow===s.flow){this.applyGraph(undo.graph,'Alteração desfeita.');this.undoRoom=null;this.paint('wire-mode')}
          return;
        }
        case 'reset-graph':
          this.applyGraph(null,'O fluxo voltou às conexões do modelo.');return;
        case 'expand':
          this.classList.toggle('of-expanded');this.paint('expand');return;
        case 'new-flow':return this.nameFlow(false);
        case 'rename-flow':return this.nameFlow(true);
        case 'flow':return this.selectFlow(button.dataset.key);
        case 'customize':return this.selectFlow('personalizado');
        case 'earlier':return this.moveSeat(s.selected,s.selected-1);
        case 'later':return this.moveSeat(s.selected,s.selected+1);
        case 'save-draft':return this.persistOffice(false);
        case 'publish':return this.confirmPublication();
        case 'edit':return this.edit();
        case 'edit-station':return this.edit(s.selected);
        case 'identity':return this.editIdentity(steps[s.selected]);
        case 'team':return go('agent');
        case 'archive':return this.showArchive();
        case 'client-view':
        case 'desk-view':{
          s.clientView=button.dataset.act==='client-view';
          this.paint(button.dataset.act);return;
        }
        case 'take-over':{
          const r=s.reception;
          if(!this.automatic||r.handoff!=='waiting')return;
          const input=this.querySelector('[name="person-name"]');
          const person=input.value.trim();
          if(!person){input.setCustomValidity('Informe o nome que o cliente vai ver.');input.reportValidity();return}
          r.person=person;
          r.handoff='assigned';
          r.speaker='team';
          r.otherDraft='';
          r.messages.push({from:'Mesa',text:person+' assumiu o atendimento pela equipe.'});
          r.messages.push({from:'Você · Equipe',person,text:'Olá! Aqui é '+person+', da equipe. Já recebi seu pedido e o histórico da conversa.'});
          this.paint('customer-message');return;
        }
        case 'switch-speaker':{
          const r=s.reception,who=button.dataset.speaker;
          if(r.handoff!=='assigned'||r.speaker===who||!['customer','team'].includes(who))return;
          [r.draft,r.otherDraft]=[r.otherDraft,r.draft];
          r.speaker=who;this.paint('customer-message');return;
        }
        case 'close-case':{
          const r=s.reception;
          if(r.handoff!=='assigned'||r.speaker!=='team')return;
          r.handoff='closed';s.done=true;
          r.messages.push({from:'Mesa',text:r.person+' encerrou o atendimento pela equipe.'});
          archiveCase(s);
          this.paint('clear-reception');return;
        }
        case 'order-feedback':
        case 'payment-method':
        case 'example-price':
        case 'example-defect':return this.receive(button.textContent);
        case 'clear-reception':resetRun(s);this.paint('customer-message');return;
        case 'open-reception':
          resetRun(s);s.flow='recepcao';save(s);this.paint('customer-message');return;
        case 'seat':
          if(this.wiring&&this.source!=null)return this.connect(this.source,Number(button.dataset.index));
          s.selected=Number(button.dataset.index);this.paint('seat',s.selected);
          if(this.localRoom)this.stationPanel(s.selected);
          return;
        case 'room-reset':
          this.placing=null;this.room?.reset();this.paint('room-reset');return;
        case 'restart':resetRun(s);this.paint('next');return;
        case 'next-map':
        case 'next': {
          if(!steps.length)return;
          const from=s.done?-1:s.turn;
          if(s.done)resetRun(s);
          if(s.turn+1<steps.length){s.turn++;s.selected=s.turn}
          else{s.done=true;s.selected=steps.length-1}
          this.paint(button.dataset.act);
          if(!s.done)this.passMessage(from,s.turn);
          return;
        }
      }
    }
    receive(value){
      const text=value.trim(),s=this.state;
      if(!this.automatic||s.done||s.reception.pending||s.reception.handoff==='waiting')return;
      if(!text){
        const input=this.querySelector('[name="customer-message"]');
        input.setCustomValidity('Escreva uma mensagem.');input.reportValidity();return;
      }
      const r=s.reception,steps=this.steps;
      if(r.handoff==='assigned'){
        r.draft='';
        r.messages.push({from:r.speaker==='customer'?'Cliente':'Você · Equipe',person:r.speaker==='team'?r.person:undefined,text});
        this.paint('customer-message');return;
      }
      const i=r.destination?steps.findIndex(step=>step.role===r.destination):0;
      const sender=r.destination?roleOf(r.destination)[0]:'Recepção';
      r.draft='';r.messages.push({from:'Você',text});
      if(steps[i].id&&!assignment(steps[i])){
        r.messages.push({from:sender,internal:true,text:'O Dot escolhido está indisponível. Use Escolher responsáveis para ajustar a mesa.'});
        this.paint();return;
      }
      if(!r.destination&&!r.messages.some(m=>m.from==='Recepção'&&!m.internal)){
        r.messages.push({from:'Recepção',text:dotIntro(steps[0])});
      }
      r.pending={text,readyAt:Date.now()+850};
      s.turn=s.selected=i;
      this.paint();this.passMessage(-1,i);this.scheduleReception();
    }
    scheduleReception(){
      clearTimeout(this.receptionTimer);
      const s=this.state,r=s.reception,pending=r.pending;
      if(!this.automatic||this.localGraph||!pending)return;
      this.receptionTimer=setTimeout(()=>{
        if(!this.isConnected||s.reception!==r||r.pending!==pending)return;
        r.pending=null;
        let intent=pending.destination;
        if(!intent&&r.destination==='pos-venda'){
          const feedback=r.route.at(-2)==='suporte'?exchangeFeedback(pending.text):afterSaleTurn(pending.text,r.quoteItem,r.paymentMethod);
          if(!feedback.transfer){
            r.messages.push({from:'Pós-venda',text:feedback.reply});
            s.done=!!feedback.closed;
            if(s.done)archiveCase(s);
            this.paint();return;
          }
          intent='suporte';
        }
        if(!intent&&r.destination==='suporte'){
          if(requestsExchange(pending.text))intent='pos-venda';
          else{
            const direct=!r.route.includes('pos-venda');
            const reference=direct&&/^(?:(?:meu )?pedido\s*(?:n[º°.]?\s*)?)?#?([\w-]*\d[\w-]*)[.!]?$/i.exec(pending.text);
            if(reference)r.supportReference=reference[1];
            r.messages.push({from:'Suporte',text:reference?'Localizei o pedido '+r.supportReference+' na simulação. Você prefere uma troca ou ajuda com o problema?':'Anotei sua resposta no mesmo pedido. Posso simular uma troca quando você quiser.'});
            this.paint();return;
          }
        }
        if(!intent&&r.destination==='financeiro'){
          if(!r.paymentMethod){
            const method=simulatedPaymentMethod(pending.text);
            if(!method){
              r.messages.push({from:'Financeiro',text:'Para simular a confirmação, escolha Pix ou cartão.'});
              this.paint();return;
            }
            r.paymentMethod=method;
            r.messages.push({from:'Financeiro',text:'Pagamento por '+method+' confirmado na simulação.'});
          }
          intent='pos-venda';
        }
        if(!intent&&r.destination==='orcamento'){
          const askedToClose=r.messages.at(-2)?.text.endsWith('Quer fechar a compra?');
          const turn=quoteTurn(pending.text,r.quoteItem,askedToClose);
          r.quoteItem=turn.item;
          if(!turn.transfer){
            r.messages.push({from:'Orçamento',text:turn.reply});
            this.paint();return;
          }
          intent='financeiro';
        }
        intent=intent||receptionIntent(pending.text);
        if(intent==='both'||intent==='unclear'){
          const text=intent==='both'
            ? 'Vi duas coisas no seu pedido. Você quer começar pelo orçamento ou pelo suporte?'
            : 'Você quer consultar um preço ou resolver um problema com um produto?';
          r.messages.push({from:'Recepção',text});
          s.turn=s.selected=0;this.paint();return;
        }
        const steps=this.steps,i=steps.findIndex(step=>step.role===intent);
        const step=steps[i],destination=roleOf(intent)[0];
        if(!step||(step.id&&!assignment(step))){
          r.messages.push({from:r.destination?roleOf(r.destination)[0]:'Recepção',internal:true,text:'Identifiquei um pedido para '+destination+', mas o Dot dessa estação está indisponível. Use Escolher responsáveis para ajustar a mesa.'});
          this.paint();return;
        }
        if(!pending.destination){
          const text=r.destination==='suporte'
            ? 'Troca simulada'+(r.quoteItem?' para “'+r.quoteItem+'”':' neste pedido')+'. Vou passar a conversa ao Pós-venda.'
            :intent==='pos-venda'?'Vou passar seu pedido para o Pós-venda acompanhar a entrega.':intent==='financeiro'?'Você confirmou a compra. Vou passar o pedido para o Financeiro.':intent==='orcamento'?'Você quer consultar um preço. Vou passar sua conversa para Orçamento.':
            'Você precisa de ajuda com um produto. Vou passar seu relato para Suporte.';
          r.messages.push({from:r.destination?roleOf(r.destination)[0]:'Recepção',text});
          r.pending={destination:intent,readyAt:Date.now()+760};
          this.paint();this.passMessage(s.turn,i);this.scheduleReception();return;
        }
        const requests=r.messages.filter(m=>m.from==='Você').map(m=>m.text);
        let greeting;
        const order=r.quoteItem?'seu pedido de “'+r.quoteItem+'”':r.supportReference?'seu pedido '+r.supportReference:'seu pedido';
        if(intent==='suporte'&&r.destination==='pos-venda'&&r.route.at(-2)==='suporte'){
          r.handoff='waiting';
          greeting='A troca não resolveu. Chamei a equipe para assumir '+order+' com o histórico desta conversa.';
        }else if(intent==='pos-venda'&&r.destination==='suporte'){
          greeting='Vi a troca simulada em '+order+'. Ela resolveu o problema?';
        }else if(intent==='pos-venda'){
          greeting='Recebi '+order+' com o pagamento por '+r.paymentMethod+' confirmado na simulação. Deu tudo certo com o pedido?';
        }else if(intent==='suporte'&&r.destination==='pos-venda'){
          greeting='Recebi o histórico de '+order+(r.paymentMethod?', pago por '+r.paymentMethod+' na simulação':'')+'. Você contou: “'+requests.at(-1)+'”. Você prefere uma troca ou ajuda para resolver o problema?';
        }else if(intent==='financeiro'){
          greeting='Recebi '+order+'. Nesta simulação, você prefere Pix ou cartão?';
        }else greeting=specialistGreeting(intent,requests);
        if(intent==='suporte'&&!r.handoff)r.issue=requests.at(-1);
        r.destination=intent;r.route.push(intent);
        r.messages.push({from:destination,text:dotIntro(step)+' '+greeting});
        s.turn=s.selected=i;this.paint();
      },Math.max(0,pending.readyAt-Date.now()));
    }
    receptionPanel(){
      const r=this.state.reception,busy=!!r.pending;
      const progress=r.pending?.destination?'Encaminhando para '+roleOf(r.pending.destination)[0]+'…':(r.destination?roleOf(r.destination)[0]+' está lendo…':'O Dot da recepção está lendo…');
      const speakingForTeam=r.handoff==='assigned'&&r.speaker==='team';
      const heading=r.handoff==='waiting'?'Aguardando a equipe':r.handoff==='assigned'?(speakingForTeam?'Atendimento com você':'Atendimento com a equipe'):this.state.done?'Conversa encerrada':r.destination?'Com '+roleOf(r.destination)[0]:'Fale com a recepção';
      const afterExchange=r.route.at(-2)==='suporte';
      const last=r.messages.at(-1);
      const prompt=r.handoff==='assigned'?(speakingForTeam?'Sua resposta ao cliente':'Sua mensagem para a equipe'):r.destination?'Sua resposta para '+roleOf(r.destination)[0]:last?.from==='Recepção'?'Sua resposta à recepção':'Sua mensagem';
      const transcript=messageLines(r.messages);
      return '<section class="of-sim of-intake" aria-label="Conversa com a recepção"><div class="of-simhead"><span>'+glyph('chat')+' Conversa de teste</span>'+
        (r.messages.length&&!this.state.done?'<button data-act="clear-reception" aria-label="Limpar conversa" title="Limpar conversa">'+glyph('reset')+'</button>':'')+'</div>'+
        '<h3>'+esc(heading)+'</h3>'+
        (r.handoff?'<div class="of-case-summary" aria-label="Resumo do pedido"><b>'+esc(r.quoteItem|| (r.supportReference?'Pedido '+r.supportReference:'Pedido desta conversa'))+'</b>'+
          (r.paymentMethod?'<span>Pagamento simulado por '+esc(r.paymentMethod)+'</span>':'')+
          '<span>'+ (r.handoff==='closed'?'Troca simulada · atendimento encerrado pela equipe':'Motivo do encaminhamento · troca sem solução')+'</span>'+(r.issue?'<span>Relato inicial: '+esc(r.issue)+'</span>':'')+'</div>':'')+
        '<div class="of-view-switch" role="group" aria-label="Visualização da conversa"><button data-act="desk-view" aria-pressed="'+!this.state.clientView+'">Histórico da mesa</button><button data-act="client-view" aria-pressed="'+!!this.state.clientView+'">WhatsApp do cliente</button></div>'+
        (this.state.clientView?customerPreview(r.messages):'<div class="of-transcript" role="log" aria-label="Histórico da conversa">'+transcript+
          (busy?'<p class="of-reading" role="status">'+esc(progress)+'</p>':'')+'</div>')+
        (r.handoff==='assigned'?'<div class="of-speaker" role="group" aria-label="Responder como"><span>Responder como</span>'+
          '<button type="button" data-act="switch-speaker" data-speaker="team" aria-pressed="'+speakingForTeam+'">Equipe</button>'+
          '<button type="button" data-act="switch-speaker" data-speaker="customer" aria-pressed="'+!speakingForTeam+'">Cliente</button></div>':'')+
        (r.handoff==='waiting'?'<label class="of-name">Seu nome para o cliente<input name="person-name" maxlength="60" required value="'+esc(r.nameDraft||'')+'" placeholder="Ex.: Ana"></label><button data-act="take-over" class="btn of-main-action">Assumir atendimento</button>':this.state.done?'<button class="btn of-main-action" data-act="clear-reception">Iniciar nova conversa</button>':
        '<form class="of-reception-form"><label>'+prompt+'<textarea name="customer-message" enterkeyhint="send" rows="2" maxlength="800" placeholder="'+(speakingForTeam?'Escreva como equipe…':'Escreva como cliente…')+'" required '+(busy?'readonly':'')+'>'+esc(r.draft)+'</textarea></label>'+
          '<button type="submit" class="btn of-main-action" '+(busy?'disabled':'')+'>'+glyph('arrow')+' Enviar mensagem</button></form>')+
        (speakingForTeam?'<button class="btn light of-close-case" data-act="close-case">Encerrar atendimento</button>':'')+
        (!busy&&!r.handoff&&r.destination==='suporte'?'<div class="of-examples"><button data-act="order-feedback">Quero trocar</button><button data-act="clear-reception">Novo pedido à recepção</button></div>':'')+
        (!busy&&!this.state.done&&r.destination==='pos-venda'?'<div class="of-examples" aria-label="Respostas sobre o pedido"><button data-act="order-feedback">'+(afterExchange?'Resolveu':'Deu tudo certo')+'</button><button data-act="order-feedback">'+(afterExchange?'Não resolveu':'Veio com defeito')+'</button></div>':'')+
        (!busy&&r.destination==='financeiro'&&!r.paymentMethod?'<div class="of-examples" aria-label="Formas de pagamento da simulação"><button data-act="payment-method">Pix</button><button data-act="payment-method">Cartão</button></div>':'')+
        (!r.messages.length||(!busy&&!r.destination)?'<div class="of-examples" aria-label="Mensagens de exemplo"><button data-act="example-price">Quanto custa o tênis?</button><button data-act="example-defect">Meu tênis veio com defeito</button></div>':'')+'</section>';
    }
    passMessage(from,to){
      const floor=this.querySelector('.of-floor'),target=this.querySelectorAll('.of-scene')[to];
      const source=from<0?this.querySelector('.of-channel'):this.querySelectorAll('.of-scene')[from];
      if(!source||!target||matchMedia('(prefers-reduced-motion: reduce)').matches||!floor.animate)return;
      transferTrace(floor,source,target);
      const bounds=floor.getBoundingClientRect();
      const point=el=>{const r=el.getBoundingClientRect();return {x:r.left-bounds.left+r.width*.72,y:r.top-bounds.top+r.height*.32}};
      const a=point(source),b=point(target),token=document.createElement('span');
      token.className='of-letter';token.setAttribute('aria-hidden','true');token.innerHTML=glyph('chat');floor.append(token);
      const at=(x,y)=>'translate('+x+'px,'+y+'px) translate(-50%,-50%)';
      const flight=token.animate([{transform:at(a.x,a.y),opacity:0},{transform:at(a.x,a.y),opacity:1,offset:.12},
        {transform:at((a.x+b.x)/2,(a.y+b.y)/2-15),opacity:1,offset:.55},{transform:at(b.x,b.y),opacity:1,offset:.88},{transform:at(b.x,b.y),opacity:0}],
        {duration:760,easing:'ease-in-out'});
      flight.onfinish=()=>token.remove();
    }
    station(step,i,steps){
      const s=this.state,dot=assignment(step),[name,,,tone]=roleOf(step.role);
      const hue=dot?avatarHue(dot):tone;
      const current=!s.done&&!s.reception.handoff&&s.turn===i,passed=this.pathRun?(!current&&this.pathRun.visited.includes(i)):this.automatic?(!current&&s.reception.route.includes(step.role)&&s.turn>=0):s.done||i<s.turn,selected=i===s.selected;
      const stationName=this.localRoom?this.deskName(i):!demo()&&dot?dot.name:this.automatic&&i===0?'Recepção':name;
      const column=Math.floor(i/2)%2?2-i%2:1+i%2;
      const row=Math.floor(i/2)+1;
      const exit=this.automatic?'branch':i===steps.length-1?'end':(i%2?'below':column===1?'right':'left');
      const who=officeIdentity(dot,step.role).name||(dot?dot.name:step.id?'Dot indisponível':'Modelo de exemplo');
      return '<li class="of-seat '+(current?'is-current ':'')+(passed?'is-passed ':'')+(selected?'is-selected':'')+'" data-role="'+step.role+'" data-exit="'+exit+'" style="--col:'+column+';--row:'+row+';--dot-hue:'+hue+'deg">'+
        '<button data-act="seat" draggable="'+(!this.automatic&&!this.localRoom)+'" data-index="'+i+'" aria-pressed="'+selected+'" aria-label="'+esc((this.automatic?'Estação ':'Etapa ')+(i+1)+', '+stationName+', '+who+(current?', com a conversa':passed?', concluída':''))+'">'+
          (this.automatic||this.localRoom?'':'<span class="of-grip" aria-hidden="true">⠿</span>')+stationScene()+
          '<span class="of-plaque"><b>'+ (passed?glyph('check'):this.automatic?glyph(i===0?'chat':'arrow'):label(i))+'</b><strong>'+esc(stationName)+'</strong></span>'+
          '<span class="of-occupant">'+esc(current?'Na simulação':who)+'</span><small class="of-working of-live-badge" data-index="'+i+'" hidden>Atendendo agora</small></button>'+
          (this.wiring?'<button class="wire-port" data-act="connect" data-index="'+i+'" aria-pressed="'+(this.source===i)+'" aria-label="Conectar saída de '+esc(stationName)+'">'+glyph('route')+'</button>':'')+'</li>';
    }
    inspect(steps){
      const s=this.state;
      if(!steps.length)return '<h3>Nenhum Dot ativo neste fluxo</h3><p>Configure ou retome um Dot na equipe para usar o Escritório.</p>';
      const i=s.selected,step=steps[i],dot=assignment(step),[name,goal]=roleOf(step.role);
      const next=steps[i+1];
      const stationName=this.localRoom?this.deskName(i):this.automatic&&i===0?'Recepção':name;
      const neighbor=this.automatic?(i===0?'Orçamento ou Suporte':step.role==='orcamento'?'Financeiro':step.role==='financeiro'?'Pós-venda':step.role==='pos-venda'?'Suporte ou encerramento':'Recepção ou Pós-venda'):(next?roleOf(next.role)[0]:'Encerrar atendimento');
      return '<div class="of-inspect"><span class="of-overline">Estação '+label(i)+'</span><h3>'+esc(stationName)+'</h3><p>'+esc(dot?.goal||goal)+'</p>'+
        '<dl><div><dt>Responsável</dt><dd>'+esc(dot?dot.name:step.id?'Dot indisponível':'Modelo de exemplo')+'</dd></div>'+
        '<div><dt>'+(this.automatic?(step.role==='pos-venda'?'Próximo passo':step.role==='suporte'?'Recebe de':'Encaminha para'):'Depois')+'</dt><dd>'+esc(neighbor)+'</dd></div></dl>'+
        (!this.automatic?'<button class="btn light" data-act="edit-station">Alterar função ou responsável</button>':'')+
        '<button type="button" class="btn light" data-act="identity">Configurar apresentação</button></div>';
    }
    simulate(steps){
      const s=this.state,turn=s.turn,completed=s.done,run=turn>=0;
      const current=steps[turn],next=steps[turn+1];
      const nextLabel=completed?'Simular novamente':!run?'Simular atendimento':next?'Passar para '+roleOf(next.role)[0]:'Encerrar atendimento';
      const title=completed?'Atendimento concluído':run?roleOf(current.role)[0]+' responde':'Nina chamou';
      const log=run?'<details class="of-log"><summary>Histórico da simulação</summary><p><b>Nina</b>'+esc(this.flow.lead)+'</p>'+
        steps.slice(0,turn+1).map(step=>'<p><b>'+esc(roleOf(step.role)[0])+'</b>'+esc(this.message(step))+'</p>').join('')+'</details>':'';
      return '<section class="of-sim" aria-label="Conversa de teste"><div class="of-simhead"><span>'+glyph('chat')+' Conversa de teste</span>'+
        (run?'<button data-act="restart" aria-label="Reiniciar simulação" title="Reiniciar">'+glyph('reset')+'</button>':'')+'</div>'+
        '<div class="of-progress" aria-hidden="true">'+steps.map((_,i)=>'<i class="'+(completed||i<=turn?'filled':'')+'"></i>').join('')+'</div>'+
        '<div role="status" class="of-message"><small>'+esc(this.flow.context)+'</small><h3>'+esc(title)+'</h3>'+
        (completed?'<p class="of-ending">'+glyph('done')+' A conversa passou por '+steps.length+' '+(steps.length===1?'estação':'estações')+'.</p>':'<blockquote>'+esc(run?this.message(current):this.flow.lead)+'</blockquote>')+'</div>'+
        '<button data-act="next" class="btn of-main-action" '+(!steps.length?'disabled':'')+'>'+glyph(!run||completed?'play':'arrow')+esc(nextLabel)+'</button>'+log+'</section>';
    }
    localOfficeView(steps){
      const s=this.state,run=this.pathRun,custom=!!this.localGraph;
      const menu=(action,text)=>'<button data-act="'+action+'">'+text+'</button>';
      const note=this.placing!=null?'Toque no piso para posicionar a mesa.':this.wiring?(this.source!=null?'Agora toque no Dot que vai receber a conversa.':'Puxe o conector até outro Dot, ou toque no conector e depois no destino.'):'';
      const guide=note?'<div class="room-guide" role="status"><span>'+note+'</span>'+
        (this.wiring&&steps.length?menu('add-room-dot','+ Adicionar Dot'):'')+'</div>':'';
      const room='<div class="office-room"><div class="room-shell" aria-hidden="true"><div class="room-back"><i class="room-window"></i><i class="room-lamp"></i><i class="room-shelf"></i><i class="room-door"></i></div><i class="room-plane"></i><i class="room-side"></i></div>'+
        (steps.length?'<ol class="of-map" aria-label="Estações do escritório">'+steps.map((step,i)=>this.station(step,i,steps)).join('')+'</ol>':
          '<div class="of-empty"><p>Coloque o primeiro Dot na sala.</p>'+menu('add-room-dot','Adicionar Dot')+'</div>')+'</div>';
      const route=run?run.visited.map(i=>esc(this.deskName(i))).join(' → '):'';
      const status=run?'<span class="room-run" role="status">'+glyph('route')+route+(run.reason?' · '+run.reason:'')+'</span>':
        '<span class="room-run">'+glyph('route')+steps.length+' '+(steps.length===1?'estação':'estações')+' · Mesa local</span>';
      const branches=run?.choices?.length?'<div class="room-branches"><span>Qual saída quer testar?</span>'+run.choices.map(i=>'<button data-act="branch-path" data-index="'+i+'">'+esc(this.deskName(i))+'</button>').join('')+'</div>':'';
      const options='<details class="room-menu"><summary aria-label="Opções da mesa">Opções '+glyph('down')+'</summary><div>'+
        (this.undoRoom?.flow===s.flow?menu('undo-room','Desfazer última edição'):'')+menu('new-flow','Salvar como novo fluxo')+(s.namedFlows[s.flow]?menu('rename-flow','Renomear fluxo'):'')+
        (custom?menu('reset-graph','Restaurar fluxo original'):menu('edit',this.automatic?'Escolher responsáveis':'Editar etapas'))+
        menu('room-reset','Repor posições')+menu('expand',this.classList.contains('of-expanded')?'Reduzir mesa':'Ampliar mesa')+
        menu('archive','Simulações encerradas')+menu('team','Gerenciar Dots')+menu('save-draft','Salvar rascunho do fluxo')+'</div></details>';
      const transcript=run?'<details class="room-transcript" '+(this.transcriptOpen?'open':'')+'><summary>Conversa do teste</summary>'+customerPreview(run.messages)+menu('close-test','Terminar teste')+'</details>':'';
      const conversation=()=>custom?'<form class="room-message-form"><label>Mensagem do cliente<input name="message" maxlength="800" required placeholder="Quanto custa o tênis?"></label><button class="btn">Enviar na mesa</button></form>':this.automatic?this.receptionPanel():this.simulate(steps);
      const original=!run&&steps.length?'<section class="room-conversation"><button data-act="conversation" aria-expanded="'+!!this.showConversation+'">'+glyph('chat')+' Conversa de exemplo '+glyph('down')+'</button>'+
        (this.showConversation?conversation():'')+'</section>':'';
      return '<header class="of-title room-header"><h1>Escritório dos <em>Dots</em></h1>'+options+'</header>'+
        '<section class="of-floor room-workspace" aria-label="Mesa de organização"><div class="of-toolbar">'+this.flowPicker()+
        '<button class="room-edit" data-act="wire-mode" aria-pressed="'+!!this.wiring+'">'+glyph(this.wiring?'check':'edit')+(this.wiring?'Concluir edição':'Editar mesa')+'</button></div>'+
        guide+room+'<footer class="room-foot">'+status+'<button data-act="test-path" '+(steps.length?'':'disabled')+'>'+glyph('play')+(run?'Repetir teste':'Testar caminho')+'</button></footer>'+branches+'</section>'+
        '<p class="of-notice" role="status">'+esc(s.note)+'</p>'+transcript+original;
    }
    paint(focus,index){
      this.room?.dispose();this.room=null;
      const s=this.state,steps=this.steps;
      if(s.turn>=steps.length)resetRun(s);
      if(s.selected>=steps.length)s.selected=0;
      if(!s.loaded){this.innerHTML='<p role="status">'+esc(s.note||'Carregando a mesa da empresa…')+'</p>';return}
      const live=s.channel?.officeVersion;
      const labelState=s.dirty||OfficeIdentities.edited?'Alterações por salvar':live&&s.channel.officeDraft===s.rev?'Publicado no WhatsApp':s.rev?'Rascunho salvo':'Rascunho';
      this.classList.toggle('of-automatic',this.automatic);
      const transcriptDetails=this.querySelector('.room-transcript');
      if(transcriptDetails)this.transcriptOpen=transcriptDetails.open;
      this.innerHTML=this.localRoom?this.localOfficeView(steps):'<header class="of-title"><div><h1>Escritório dos <em>Dots</em></h1><p>'+(this.automatic?'Escreva como cliente e acompanhe a conversa até o Dot responsável.':'Organize as etapas e simule a passagem da conversa entre os Dots.')+'</p></div>'+
        '<div class="of-title-actions"><button class="btn light" data-act="team">Gerenciar Dots</button><button class="btn light" data-act="archive">Simulações encerradas</button><button class="btn light" data-act="edit">'+glyph('edit')+(this.automatic?' Escolher responsáveis':' Editar fluxo')+'</button></div></header>'+
        '<section class="office-publish"><div><strong>'+esc(labelState)+'</strong><small>'+(live?'Há uma mesa ativa no número principal.':'Número principal da empresa')+'</small></div><button class="btn light" data-act="save-draft" '+(s.saving?'disabled':'')+'>Salvar rascunho</button><button class="btn" data-act="publish" '+(s.saving||!s.channel||s.dirty||OfficeIdentities.edited||!s.rev?'disabled':'')+'>Publicar no WhatsApp</button></section>'+
        '<div class="of-layout"><section class="of-floor" aria-label="Mesa de organização">'+
        '<div class="of-toolbar">'+this.flowPicker()+'<div class="of-tools"><span class="of-channel">'+glyph('chat')+' WhatsApp</span><button data-act="expand" aria-pressed="'+this.classList.contains('of-expanded')+'">'+(this.classList.contains('of-expanded')?'Reduzir mesa':'Ampliar mesa')+'</button></div></div>'+
        '<div class="of-flowtools">'+(this.automatic?'<span>O pedido define quem atende.</span><button data-act="customize">Personalizar sequência '+glyph('arrow')+'</button>':(this.localRoom?'':'<span>Arraste um Dot até a posição desejada.</span>')+'<button data-act="edit">'+glyph('edit')+' Editar etapas</button>')+'<button data-act="new-flow">'+glyph('plus')+' Salvar como novo fluxo</button>'+(s.namedFlows[s.flow]?'<button data-act="rename-flow">Renomear</button>':'')+'</div>'+
        (this.localRoom&&steps.length?'<div class="floor-guide"><span>'+ (this.placing!=null?'Toque no piso para colocar a mesa. Esc cancela.':'Arraste a mesa ou use as setas do teclado. Toque no Dot para ver a atividade.')+'</span><button data-act="room-reset">Repor posições</button></div>':'')+
        (document.documentElement.hasAttribute('data-local-office-demo')?'<div class="office-room"><div class="room-shell" aria-hidden="true"><div class="room-back"><i class="room-window"></i><i class="room-lamp"></i><i class="room-shelf"></i><i class="room-door"></i></div><i class="room-plane"></i><i class="room-side"></i></div>':'')+
        (steps.length?'<ol class="of-map '+(this.automatic?'of-branches':'')+'" aria-label="'+(this.automatic?'Destinos da recepção':'Ordem das estações')+'">'+steps.map((step,i)=>this.station(step,i,steps)).join('')+'</ol>':
          '<div class="of-empty"><p>Nenhum Dot ativo neste fluxo.</p><button class="btn light" onclick="go(&quot;agent&quot;)">Gerenciar Dots</button></div>')+
        (document.documentElement.hasAttribute('data-local-office-demo')?'</div>':'')+
        (!this.automatic&&s.turn>=0&&!s.done?'<div class="of-mapquote"><b>'+esc(roleOf(steps[s.turn].role)[0])+'</b> '+esc(this.message(steps[s.turn]))+'</div>':'')+
        (!this.automatic&&steps.length?'<div class="of-arrange"><span>Etapa '+(s.selected+1)+' · <b>'+esc(roleOf(steps[s.selected].role)[0])+'</b></span><div class="of-order-controls"><button data-act="earlier" '+(s.selected===0?'disabled':'')+'>← Antecipar</button><button data-act="later" '+(s.selected===steps.length-1?'disabled':'')+'>Adiar →</button></div></div>':'')+
        (this.automatic?'<footer class="of-floorfoot of-route-status"><span>'+glyph('route')+esc(s.reception.destination?s.reception.route.map(role=>role==='atendimento'?'Recepção':roleOf(role)[0]).join(' → ')+(s.reception.handoff==='waiting'?' → Equipe (aguardando)':s.reception.handoff==='assigned'?' → Equipe':s.reception.handoff==='closed'?' → Equipe · Encerrada':s.done?' · Encerrada':''):s.turn===0?'Conversa na recepção':'Aguardando mensagem')+'</span></footer>':'<footer class="of-floorfoot"><span>'+glyph('route')+steps.length+' '+(steps.length===1?'estação':'estações')+'</span><span>'+(s.done?'Simulação concluída':s.turn>=0?'Em atendimento · etapa '+(s.turn+1):'Selecione uma estação')+'</span><button class="of-mapnext" data-act="next-map" '+(!steps.length?'disabled':'')+'>'+glyph(s.turn<0||s.done?'play':'arrow')+(s.done?'Simular novamente':s.turn<0?'Simular atendimento':s.turn+1===steps.length?'Encerrar':'Próxima estação')+'</button></footer>')+'</section>'+
        '<div class="of-rail">'+(this.automatic?this.receptionPanel():this.simulate(steps)+'<button class="btn light" data-act="open-reception">Falar com a recepção</button>')+this.inspect(steps)+'</div></div><p class="of-notice" role="status">'+esc(s.note)+'</p>';
      if(this.localRoom&&steps.length){
        const map=this.querySelector('.of-map');
        this.room=arrangeRoom(map,steps,this.automatic,s.key+'.layout.'+s.flow,this.querySelector('.of-notice'),{edges:this.graph.edges,selecting:this.source!=null,connect:(from,to)=>this.connect(from,to),name:i=>this.deskName(i),edit:(a,b)=>this.editConnection(a,b)});
        map.classList.toggle('placing-desk',this.placing!=null);
        if(s.openStation!=null){
          const station=s.openStation;delete s.openStation;
          if(steps[station])this.stationPanel(station);
        }else if(dialog.open&&dc.querySelector('[data-station-panel]'))this.updateStationPanel(Number(dc.querySelector('[data-station-panel]').dataset.stationPanel));
      }
      this.markWorking();
      const transcript=this.querySelector('.of-transcript,.of-wa-log');
      if(transcript)transcript.scrollTop=transcript.scrollHeight;
      if(focus){
        const selector=focus==='customer-message'?'[name="customer-message"]':focus==='office-flow'?'[name="office-flow"]':['seat','connect'].includes(focus)?'[data-act="'+focus+'"][data-index="'+index+'"]':'[data-act="'+focus+'"]';
        this.querySelector(selector)?.focus({preventScroll:true});
      }
    }
    stationPanel(i){
      const step=this.steps[i],dot=assignment(step),profile=officeIdentity(dot,step.role);
      modal(profile.name||dot?.name||roleOf(step.role)[0],'<article data-station-panel="'+i+'"></article>');
      this.updateStationPanel(i);
      dialog.addEventListener('close',()=>this.querySelector('[data-act="seat"][data-index="'+i+'"]')?.focus({preventScroll:true}),{once:true});
    }
    updateStationPanel(i){
      const panel=dc.querySelector('[data-station-panel]'),s=this.state,step=this.steps[i];
      if(!panel||!step)return;
      const dot=assignment(step),role=this.automatic||this.pathRun?this.deskName(i):roleOf(step.role)[0];
      const profile=officeIdentity(dot,step.role),greeting=officeIntro(profile);
      const own=m=>m.from===role&&!m.internal&&(m.stationIndex==null||m.stationIndex===i);
      const conversations=[];
      let messages=[];
      if(this.pathRun){messages=this.pathRun.messages}
      else if(this.automatic){
        messages=s.reception.messages;
      }else if(s.turn>=0){
        messages=[{from:'Cliente',text:this.flow.lead},...this.steps.slice(0,s.turn+1).map((st,j)=>({from:roleOf(st.role)[0],stationIndex:j,text:this.message(st)}))];
      }
      if(messages.some(own)&&(this.pathRun||!(this.automatic&&s.done)))conversations.push({id:'current',name:s.reception.quoteItem||this.flow.context||'Atendimento em simulação',status:s.done?'Encerrado':'Em andamento',messages});
      if(this.automatic){
        for(const record of archivedCases(s)){
          if(record.messages.some(own))conversations.push({id:record.id,name:record.order,status:'Encerrado · '+new Date(record.closedAt).toLocaleDateString('pt-BR'),messages:record.messages});
        }
      }
      const replies=conversations.flatMap(c=>c.messages.filter(own));
      const last=(conversations[0]?.messages||[]).filter(own).at(-1);
      const current=!s.done&&!s.reception.handoff&&s.turn===i;
      const questions=String(dot?.question||modelOf(step.role)?.questions?.join('\n')||'').split('\n').map(q=>q.trim()).filter(Boolean);
      const journey=this.pathRun?this.pathRun.visited.map(j=>this.deskName(j)):this.automatic?s.reception.route.map(key=>key==='atendimento'?'Recepção':roleOf(key)[0]):this.steps.slice(0,s.turn+1).map(st=>roleOf(st.role)[0]);
      const activity=[];
      if(s.turn>=0)journey.forEach((station,n)=>{
        if(station!==role||(this.pathRun?this.pathRun.visited[n]!==i:!this.automatic&&n!==i))return;
        activity.push(n?'Recebeu a conversa de '+journey[n-1]+'.':'Recebeu a primeira mensagem do cliente.');
        if(journey[n+1])activity.push('Encaminhou para '+journey[n+1]+'.');
      });
      if(current)activity.push('Está com a conversa agora.');
      const open=new Set([...panel.querySelectorAll('details[open]')].map(el=>el.dataset.case));
      const routing=this.localRoom&&step.role==='atendimento'?this.graph.intents.filter(rule=>rule.from===i):[];
      panel.innerHTML='<div class="station-bio"  style="--dot-hue:'+(dot?avatarHue(dot):roleOf(step.role)[3])+'deg">'+stationScene()+
        '<div><small>Estação '+label(i)+' · '+esc(this.flow.name)+'</small><h3>'+esc(role)+'</h3><p>'+esc(dot?.goal||roleOf(step.role)[1])+'</p></div></div>'+
        '<div class="station-summary"><span><b>'+conversations.length+'</b> '+(conversations.length===1?'Conversa':'Conversas')+'</span><span><b>'+replies.length+'</b> '+(replies.length===1?'Resposta':'Respostas')+'</span><strong>'+esc(current?'Com a conversa na simulação':'Em espera na simulação')+'</strong></div>'+
        '<section><h3>Apresentação</h3><p>'+esc(greeting)+'</p></section>'+
        (routing.length?'<section><h3>Para onde vai cada pedido</h3><ul>'+routing.map(rule=>'<li>'+'<button class="station-link" data-open-link="'+rule.to+'">'+esc(this.requestLabel(rule))+' → '+esc(this.deskName(rule.to))+'</button></li>').join('')+'</ul></section>':'')+
        '<section><h3>Atividade na mesa</h3>'+(activity.length?'<ol class="desk-activity">'+activity.map(line=>'<li>'+esc(line)+'</li>').join('')+'</ol>':'<p>Esta estação ainda não participou da simulação atual.</p>')+'</section>'+
        '<section><h3>Última resposta da estação</h3><p>'+esc(last?.text||'A primeira resposta aparece aqui quando a estação atender na simulação.')+'</p></section>'+
        '<section><details data-case="script" '+(open.has('script')?'open':'')+'><summary>Roteiro de atendimento</summary>'+(questions.length?'<ul>'+questions.map(q=>'<li>'+esc(q)+'</li>').join('')+'</ul>':'<p>Sem perguntas configuradas para esta estação.</p>')+'</details></section>'+
        '<section><h3>Conversas desta estação</h3>'+(conversations.length?conversations.map(c=>'<details data-case="'+esc(c.id)+'" '+(open.has(c.id)?'open':'')+'><summary>'+esc(c.name)+'<small>'+esc(c.status)+'</small></summary><div class="of-transcript">'+messageLines(c.messages)+'</div></details>').join(''):'<p>Nenhuma conversa simulada passou por aqui ainda.</p>')+'</section>'+
        '<footer><button type="button" class="btn light" data-position>Posicionar mesa</button><button type="button" class="btn light" data-configure>Editar apresentação</button>'+(this.wiring?'<button class="btn light" data-remove-desk>Tirar da mesa</button>':'')+'</footer>';
      panel.querySelectorAll('[data-open-link]').forEach(button=>button.onclick=()=>this.editConnection(i,Number(button.dataset.openLink)));
      const remove=panel.querySelector('[data-remove-desk]');
      if(remove)remove.onclick=()=>{
        const name=this.deskName(i);
        dialog.close();this.applyGraph(removeStation(this.graph,i),name+' saiu desta mesa.');
      };
      panel.querySelector('[data-position]').onclick=()=>{
        dialog.close();this.placing=i;this.paint('seat',i);
      };
      panel.querySelector('[data-configure]').onclick=()=>{this.editIdentity(step)};
    }
    showArchive(){
      const records=archivedCases(this.state);
      const format=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'medium'});
      modal('Simulações encerradas','<div class="of-archive-list">'+(records.length?records.map((record,i)=>
        '<button type="button" data-record="'+i+'"><b>'+esc(record.order)+'</b><span>'+esc(format.format(record.closedAt))+' · '+esc(record.agency)+'</span></button>'
      ).join(''):'<p>Os próximos atendimentos encerrados nesta mesa aparecerão aqui.</p>')+'</div>');
      const list=dc.querySelector('.of-archive-list');
      list.onclick=e=>{
        const button=e.target.closest('button[data-record]');
        if(!button)return;
        const record=records[Number(button.dataset.record)];
        modal('Atendimento encerrado','<button class="btn light" data-back>Voltar aos encerrados</button>'+
          '<div class="of-case-summary"><b>'+esc(record.order)+'</b><span>'+esc(format.format(record.closedAt))+' · Encerrado por '+esc(record.agency)+'</span>'+
          (record.payment?'<span>Pagamento simulado por '+esc(record.payment)+'</span>':'')+
          (record.issue?'<span>Relato inicial: '+esc(record.issue)+'</span>':'')+'</div>'+
          '<h3>Histórico do pedido</h3><div class="of-transcript of-archive-log" aria-label="Histórico do pedido">'+messageLines(record.messages)+'</div>');
        const back=dc.querySelector('[data-back]');
        back.focus();
        back.onclick=()=>{this.showArchive();dc.querySelector('[data-record="'+button.dataset.record+'"]')?.focus()};
      };
    }
    editIdentity(step){
      const profile=officeIdentity(assignment(step),step.role);
      modal('Configurar Dot · '+profile.label,'<form class="dot-editor">'+officeIdentityFields(profile)+
        '<div class="editor-save"><output role="status"></output><button type="submit" class="btn">Salvar apresentação</button></div></form>');
      const form=dc.querySelector('form'),saveIdentity=bindOfficeIdentity(form,profile);
      form.onsubmit=e=>{
        e.preventDefault();
        try{saveIdentity()}catch{form.querySelector('output').textContent='O navegador não conseguiu salvar a apresentação.';return}
        dialog.close();save(this.state);this.paint('identity');
      };
    }
    editReception(){
      const steps=this.steps;
      modal('Responsáveis pela recepção','<form id="office-editor"><p>Escolha quem recebe a mensagem e quem assume cada tipo de pedido.</p><div class="of-assignees">'+
        steps.map((step,i)=>{
          const choices=active().map(d=>'<option value="'+esc(d.id)+'" '+(step.id===d.id?'selected':'')+'>'+esc(numberLabel(d))+'</option>').join('');
          return '<label class="field">'+esc(i===0?'Recepção':roleOf(step.role)[0])+'<select name="'+step.role+'"><option value="">Automático por função</option>'+
            (step.id&&!assignment(step)?'<option selected value="'+esc(step.id)+'">Dot indisponível</option>':'')+choices+'</select></label>';
        }).join('')+'</div><p class="of-edithint">No modo automático, a mesa usa o Dot ativo da função ou um modelo local de exemplo.</p>'+
        '<div class="of-editsave"><button type="button" class="btn light">Cancelar</button><button type="submit" class="btn">Salvar responsáveis</button></div></form>');
      const form=dc.querySelector('form');
      form.querySelector('[type="button"]').onclick=()=>dialog.close();
      form.onsubmit=e=>{
        e.preventDefault();const s=this.state;
        s.orders.recepcao=steps.map(step=>({role:step.role,id:form.elements[step.role].value}));
        resetRun(s);s.note='Responsáveis ajustados.';save(s);
        dialog.close();document.querySelector('dot-office')?.paint('edit');
      };
    }
    edit(stationIndex){
      if(this.automatic)return this.editReception();
      const s=this.state,flowKey=s.flow,draft=this.steps.map(step=>({...step}));
      modal('Editar fluxo','<form id="office-editor"></form>');
      const form=dc.querySelector('#office-editor');
      const draw=(index,field)=>{
        form.innerHTML='<p>'+esc(this.flow.name)+' · Escolha quem atende e em que ordem.</p><ol class="of-editrows">'+draft.map((step,i)=>{
          const candidates=active();
          return '<li data-row="'+i+'"><div class="of-edithead"><b draggable="true" title="Arrastar estação">⠿ &nbsp;Estação '+label(i)+'</b><div>'+
            [['up','Subir',i===0],['down','Descer',i===draft.length-1],['close','Remover',false]].map(([op,title,disabled])=>'<button type="button" data-edit="'+op+'" title="'+title+'" aria-label="'+title+' estação '+(i+1)+'" '+(disabled?'disabled':'')+'>'+glyph(op)+'</button>').join('')+'</div></div>'+
            '<div class="of-editfields"><label>Função<select name="role">'+models.map(m=>'<option value="'+m.key+'" '+(m.key===step.role?'selected':'')+'>'+esc(roleOf(m.key)[0])+'</option>').join('')+'</select></label>'+
            '<label>Dot responsável<select name="who"><option value="">Automático por função</option>'+
              (step.id&&!candidates.some(d=>d.id===step.id)?'<option value="'+esc(step.id)+'" selected>Dot indisponível</option>':'')+
              candidates.map(d=>'<option value="'+esc(d.id)+'" '+(d.id===step.id?'selected':'')+'>'+esc(numberLabel(d))+'</option>').join('')+'</select></label></div></li>';
        }).join('')+'</ol><div class="of-edittools"><button class="btn light" type="button" data-edit="add">'+glyph('plus')+' Adicionar etapa</button><button type="button" class="link" data-edit="restore">Repor ordem sugerida</button></div>'+
        '<p class="of-edithint">'+(demo()?'Na simulação, as estações sem Dot podem usar um modelo.':'O escritório mostra os Dots ativos selecionados para este fluxo.')+'</p>'+
        '<div class="of-editsave"><button type="button" data-edit="cancel" class="btn light">Cancelar</button><button class="btn" type="submit" '+(!draft.length?'disabled':'')+'>Salvar fluxo</button></div>';
        if(field){
          const row=form.querySelector('[data-row="'+index+'"]');
          const control=row?.querySelector(field)||form.querySelector('[data-edit="add"]');
          if(control?.disabled)row?.querySelector('[name="role"]')?.focus();else control?.focus();
        }
      };
      draw(stationIndex,Number.isInteger(stationIndex)?'[name="role"]':null);
      let dragging=null;
      form.ondragstart=e=>{
        if(!e.target.matches('[draggable]'))return;
        dragging=Number(e.target.closest('[data-row]').dataset.row);
        e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',String(dragging));
      };
      form.ondragover=e=>{
        const row=e.target.closest('[data-row]');if(dragging===null||!row)return;
        e.preventDefault();e.dataTransfer.dropEffect='move';
        for(const item of form.querySelectorAll('[data-over]'))delete item.dataset.over;
        row.dataset.over='true';
      };
      form.ondragend=()=>{dragging=null;for(const item of form.querySelectorAll('[data-over]'))delete item.dataset.over};
      form.ondrop=e=>{
        const row=e.target.closest('[data-row]');if(dragging===null||!row)return;
        e.preventDefault();const target=Number(row.dataset.row);
        const [moved]=draft.splice(dragging,1);draft.splice(target,0,moved);
        dragging=null;draw(target,'[name="role"]');
      };
      form.onchange=e=>{
        const index=Number(e.target.closest('[data-row]').dataset.row);
        if(e.target.name==='role')draft[index].role=e.target.value;
        if(e.target.name==='who')draft[index].id=e.target.value;
      };
      form.onclick=e=>{
        const btn=e.target.closest('[data-edit]');if(!btn)return;
        const op=btn.dataset.edit;
        if(op==='cancel')return dialog.close();
        if(op==='restore'){draft.splice(0,draft.length,...defaultSteps(flowKey));draw(0,'[name="role"]');return}
        if(op==='add'){draft.push({role:'atendimento',id:''});return draw(draft.length-1,'[name="role"]')}
        const i=Number(btn.closest('[data-row]').dataset.row);
        if(op==='close'){draft.splice(i,1);draw(Math.min(i,draft.length-1),'[name="role"]');return}
        const j=i+(op==='up'?-1:1);
        if(j<0||j>=draft.length)return;
        [draft[i],draft[j]]=[draft[j],draft[i]];draw(j,'[data-edit="'+op+'"]');
      };
      form.onsubmit=e=>{
        e.preventDefault();if(!draft.length)return;
        if(!demo()&&teamSteps(draft).length!==draft.length){
          form.querySelector('.of-edithint').textContent='Escolha um Dot ativo diferente para cada etapa.';return;
        }
        if(Object.hasOwn(flows,flowKey)&&JSON.stringify(draft)===JSON.stringify(defaultSteps(flowKey)))delete s.orders[flowKey];
        else s.orders[flowKey]=draft;
        resetRun(s);s.note='Fluxo ajustado.';save(s);dialog.close();document.querySelector('dot-office')?.paint('edit');
      };
    }
  }
  class OfficeGlimpse extends HTMLElement{
    connectedCallback(){
      const s=workspace();
      if(!s.loaded){loadDraft(s).then(()=>{if(this.isConnected)this.connectedCallback()}).catch(e=>{this.textContent=e.message});return}
      this.steps=teamSteps(!demo()&&s.flow==='equipe'?[...(s.orders[s.flow]||[]),...defaultSteps(s.flow)]:s.orders[s.flow]||defaultSteps(s.flow));
      const localDemo=document.documentElement.hasAttribute('data-local-office-demo');
      this.receptionIndex=this.steps.findIndex(step=>step.role==='atendimento');
      this.examples=[];
      if(localDemo&&this.receptionIndex>=0){
        for(const question of ['Oi! Quanto custa esse tênis?','Meu tênis veio com defeito.']){
          const destination=receptionIntent(question);
          const target=this.steps.findIndex(step=>step.role===destination);
          if(target>=0)this.examples.push({question,route:[this.receptionIndex,target],destination,reply:specialistGreeting(destination,[question])});
        }
      }
      const stations=this.steps.map((step,i)=>{
        const dot=assignment(step),profile=officeIdentity(dot,step.role);
        const name=profile.name||dot?.name||profile.label;
        const detail=step.id&&!dot?'Indisponível':dot?profile.label:'Modelo de exemplo';
        return '<button type="button" class="mini-station" data-station="'+i+'" aria-label="Abrir estação '+esc(name)+'" style="--dot-hue:'+(dot?avatarHue(dot):roleOf(step.role)[3])+'deg">'+stationScene()+'<b>'+esc(name)+'</b><small>'+esc(detail)+'</small><span class="of-working" hidden></span></button>';
      }).join('');
      this.innerHTML='<div class="mini-stations">'+(stations||'<p>Nenhum Dot ativo neste fluxo.</p>')+'</div>'+
        (stations?'<div class="mini-run">'+(localDemo&&this.receptionIndex>=0?'<div class="mini-incoming" hidden><small>WhatsApp · mensagem de exemplo</small><p></p></div>':'')+
          '<button data-preview>Simular passagem</button><span role="status"></span></div>':'');
      if(localDemo){
        this.insertAdjacentHTML('beforeend','<section class="dispatch-strip" aria-label="Envios programados"><header><h3>Envios programados</h3><small>Demonstração local</small></header>'+
          '<div class="dispatch-body"><div class="dispatch-dot">'+stationScene()+'<b>Dot de Captação</b></div><div class="dispatch-log">'+
          '<strong data-dispatch-title></strong><p data-dispatch-message></p></div><dl class="dispatch-meta"><div><dt>Contato</dt><dd>Nina</dd></div><div><dt>Na fila</dt><dd data-dispatch-count></dd></div></dl></div></section>');
        this.dispatchState(this.receptionIndex>=0?'scheduled':'unavailable');
      }
      this.onclick=e=>{
        const button=e.target.closest('[data-station]');
        if(button){
          s.selected=Number(button.dataset.station);
          if(localDemo)s.openStation=s.selected;
          go('office');
        }
        else if(e.target.closest('[data-preview]'))this.preview();
      };
      this.markActivity();
      if(localDemo&&this.receptionIndex>=0){
        this.autoController=new AbortController();
        const startWhenVisible=()=>{
          if(this.inView&&!document.hidden&&!this.playing&&!this.activity)this.preview();
        };
        this.observer=new IntersectionObserver(([entry])=>{this.inView=entry.isIntersecting;startWhenVisible()});
        this.observer.observe(this.querySelector('.mini-stations'));
        document.addEventListener('visibilitychange',startWhenVisible,{signal:this.autoController.signal});
      }
    }
    clearAutoplay(){
      this.observer?.disconnect();this.autoController?.abort();this.inView=false;
    }
    disconnectedCallback(){this.clearAutoplay();clearTimeout(this.timer);this.previewIndex=null;this.playing=false}
    setActivity(activity){this.activity=activity;this.markActivity()}
    markActivity(){
      if(!this.steps)return;
      const simulated=this.previewIndex!=null;
      const active=simulated?this.previewIndex:workingIndex(this.steps,this.activity);
      for(const button of this.querySelectorAll('[data-station]')){
        const current=Number(button.dataset.station)===active;
        button.classList.toggle('is-working',current);
        const badge=button.querySelector('.of-working');
        badge.hidden=!current;badge.textContent=simulated?'Em simulação':'Atendendo agora';
        const name=button.querySelector('b').textContent;
        button.setAttribute('aria-label','Abrir estação '+name+(current?', '+badge.textContent:''));
      }
    }
    dispatchState(phase){
      const strip=this.querySelector('.dispatch-strip');
      if(!strip)return;
      const stages={
        scheduled:['Próximo envio','Convite para conversar sobre os modelos de tênis.','1 contato'],
        sent:['Mensagem enviada','“Oi, Nina! Quer conhecer os modelos de tênis que chegaram?”','0 contatos'],
        received:['Nina respondeu','“Oi! Quero saber mais sobre os tênis.”','0 contatos'],
        delivered:['Conversa na Recepção','Nina entrou em atendimento pelo WhatsApp.','0 contatos'],
        unavailable:['Recepção ausente','Para testar o retorno, escolha um fluxo com Recepção.','—']
      };
      const [title,message,count]=stages[phase];
      strip.dataset.phase=phase;
      strip.querySelector('[data-dispatch-title]').textContent=title;
      strip.querySelector('[data-dispatch-message]').textContent=message;
      strip.querySelector('[data-dispatch-count]').textContent=count;
    }
    traceHandoff(from,to){
      if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
      const floor=this.querySelector('.mini-stations'),bounds=floor.getBoundingClientRect();
      const point=el=>{
        const r=el.getBoundingClientRect();
        return {x:r.left-bounds.left+r.width/2,y:r.top-bounds.top+2};
      };
      const a=point(from),b=point(to),crest=Math.max(2,Math.min(a.y,b.y)-32);
      const ns='http://www.w3.org/2000/svg',trace=document.createElementNS(ns,'svg');
      trace.classList.add('mini-transfer');trace.setAttribute('aria-hidden','true');
      trace.setAttribute('viewBox','0 0 '+bounds.width+' '+bounds.height);
      const track=document.createElementNS(ns,'path');
      const curve='M '+a.x+' '+a.y+' C '+a.x+' '+crest+', '+a.x+' '+crest+', '+(a.x+b.x)/2+' '+crest+
        ' S '+b.x+' '+crest+', '+b.x+' '+b.y;
      track.setAttribute('d',curve);track.setAttribute('pathLength','1');
      const pulse=track.cloneNode();pulse.classList.add('pulse');trace.append(track,pulse);floor.append(trace);
      pulse.addEventListener('animationend',()=>trace.remove(),{once:true});
    }
    preview(){
      this.clearAutoplay();
      clearTimeout(this.timer);
      const toggle=this.querySelector('[data-preview]'),status=this.querySelector('[role=status]');
      const stop=message=>{
        this.playing=false;this.previewIndex=null;toggle.textContent=this.examples.length||this.querySelector('.dispatch-strip')?'Ver novamente':'Simular passagem';
        this.querySelector('.mini-transfer')?.remove();
        status.textContent=message;this.markActivity();
      };
      if(this.playing){stop('Simulação interrompida.');this.querySelector('.dispatch-strip')?.classList.remove('is-sending');return}
      this.playing=true;
      toggle.textContent='Parar simulação';
      const run=(route,exampleIndex)=>{
        const example=this.examples[exampleIndex];
        if(example){
          const bubble=this.querySelector('.mini-incoming');bubble.hidden=false;
          bubble.querySelector('small').textContent='WhatsApp · mensagem de exemplo '+(exampleIndex+1)+' de '+this.examples.length;
          bubble.querySelector('p').textContent=example.question;
        }
        const advance=n=>{
          if(n===route.length){
            const next=this.examples[exampleIndex+1];
            if(next)run(next.route,exampleIndex+1);
            else stop(example?'Simulação concluída · Recepção → '+roleOf(example.destination)[0]:'Simulação concluída.');
            return;
          }
          this.previewIndex=route[n];this.markActivity();
          status.textContent=example
            ?(n===0?'Recepção recebeu a mensagem.':roleOf(example.destination)[0]+' assumiu. “'+example.reply+'”')
            :'Simulação · '+(n+1)+' de '+route.length+' · '+roleOf(this.steps[route[n]].role)[0];
          if(n){
            const scene=i=>this.querySelector('[data-station="'+route[i]+'"] .of-scene');
            if(example)this.traceHandoff(scene(n-1),scene(n));
            else transferTrace(this,scene(n-1),scene(n));
          }
          this.timer=setTimeout(()=>advance(n+1),example?(n===0?2600:4000):1700);
        };
        advance(0);
      };
      const route=this.examples[0]?.route||(workspace().flow==='recepcao'?['atendimento','orcamento','financeiro','pos-venda'].map(role=>this.steps.findIndex(step=>step.role===role)).filter(i=>i>=0):this.steps.map((_,i)=>i));
      const strip=this.querySelector('.dispatch-strip');
      if(!strip||this.receptionIndex<0){run(route,0);return}
      const bubble=this.querySelector('.mini-incoming');
      if(bubble)bubble.hidden=true;
      this.dispatchState('scheduled');status.textContent='Captação tem um envio programado para Nina.';
      this.timer=setTimeout(()=>{
        strip.classList.add('is-sending');
        this.dispatchState('sent');status.textContent='Captação enviou o convite para Nina.';
        this.timer=setTimeout(()=>{
          strip.classList.remove('is-sending');this.dispatchState('received');
          this.previewIndex=this.receptionIndex;this.markActivity();
          if(bubble){
            bubble.hidden=false;bubble.querySelector('small').textContent='WhatsApp · resposta de Nina à Captação';
            bubble.querySelector('p').textContent='Oi! Quero saber mais sobre os tênis.';
          }
          status.textContent='Recepção recebeu a resposta de Nina.';
          transferTrace(this,strip.querySelector('.of-scene'),this.querySelector('[data-station="'+this.receptionIndex+'"] .of-scene'));
          this.timer=setTimeout(()=>{
            this.dispatchState('delivered');
            if(this.examples.length)run(route,0);else stop('Simulação concluída · Captação → Recepção');
          },3000);
        },3200);
      },1500);
    }
  }
  customElements.define('office-glimpse',OfficeGlimpse);
  customElements.define('dot-office',DotOffice);
})();

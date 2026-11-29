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
  const active = () => data.team.filter(dot => dot.licensed && !dot.paused && !dot.archived);
  const modelOf = key => models.find(m => m.key === key);
  function roleOf(key){
    if(roles[key])return roles[key];
    const m=modelOf(key);
    return [m.name,m.description,m.greeting,(models.indexOf(m)*53)%360];
  }
  function defaultSteps(key){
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
    return flows[key].roles.map(role=>({role,id:''}));
  }
  function assignment(step){
    return step.id ? active().find(dot=>dot.id===step.id) : active().find(dot=>models[dot.model].key===step.role);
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
    const flow=saved.receptionVersion===1&&Object.hasOwn(flows,saved.flow)?saved.flow:'recepcao';
    if(orders.recepcao){
      const expected=flows.recepcao.roles;
      const savedSteps=orders.recepcao;
      if(savedSteps.every((step,i)=>step.role===expected[i])){
        for(const role of expected.slice(savedSteps.length)){
          savedSteps.push({role,id:orders.venda?.find(step=>step.role===role)?.id||''});
        }
      }else delete orders.recepcao;
    }
    session={key,flow,orders,unsavedCases:new Map(),selected:0,turn:-1,done:false,note:'',reception:newConversation()};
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
      if(doc.draft){s.orders=doc.draft.orders;s.flow=doc.draft.flow;resetRun(s)}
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
        if(!e.target.matches('.of-reception-form'))return;
        e.preventDefault();this.receive(e.target.elements['customer-message'].value);
      };
      this.onchange=e=>{
        if(e.target.name!=='office-flow'||this.state.saving)return;
        const s=this.state;resetRun(s);s.flow=e.target.value;save(s);this.paint('office-flow');
      };
      this.paint();
      this.scheduleReception();
    }
    async openOffice(){
      const s=this.state;
      try{
        await loadDraft(s);
        if(this.isConnected)this.paint();
        s.channel=await mainChannel();
      }catch(e){s.note=e.message}
      if(this.isConnected)this.paint();
    }
    async persistOffice(publish){
      const s=this.state;
      if(s.saving||!s.loaded)return;
      const value={identities:OfficeIdentities.values,flow:s.flow,orders:{...s.orders,[s.flow]:this.steps}};
      s.saving=true;this.paint();
      try{
        if(!publish){
          const doc=await PortalSpaces.request('office',null,{op:'save',rev:s.rev,value});
          s.rev=doc.rev;s.dirty=false;OfficeIdentities.edited=false;s.note='Rascunho salvo para a empresa.';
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
    disconnectedCallback(){clearTimeout(this.receptionTimer)}
    get automatic(){return this.state.flow==='recepcao'}
    get steps(){return this.state.orders[this.state.flow]||defaultSteps(this.state.flow)}
    get flow(){return flows[this.state.flow]}
    message(step){
      return dotIntro(step)+' '+(this.flow.lines[step.role]||roleOf(step.role)[2].replaceAll('{nome}',()=>assignment(step)?.name||roleOf(step.role)[0]));
    }
    clickAction(e){
      const button=e.target.closest('button[data-act]');
      if(!button||!this.contains(button))return;
      const s=this.state,steps=this.steps;
      if(s.saving)return;
      switch(button.dataset.act){
        case 'save-draft':return this.persistOffice(false);
        case 'publish':return this.confirmPublication();
        case 'edit':return this.edit();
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
        case 'seat':s.selected=Number(button.dataset.index);this.paint('seat',s.selected);return;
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
      if(!this.automatic||!pending)return;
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
      const current=!s.done&&!s.reception.handoff&&s.turn===i,passed=this.automatic?(!current&&s.reception.route.includes(step.role)&&s.turn>=0):s.done||i<s.turn,selected=i===s.selected;
      const stationName=this.automatic&&i===0?'Recepção':name;
      const column=Math.floor(i/2)%2?2-i%2:1+i%2;
      const row=Math.floor(i/2)+1;
      const exit=this.automatic?'branch':i===steps.length-1?'end':(i%2?'below':column===1?'right':'left');
      const who=officeIdentity(dot,step.role).name||(dot?dot.name:step.id?'Dot indisponível':'Modelo de exemplo');
      return '<li class="of-seat '+(current?'is-current ':'')+(passed?'is-passed ':'')+(selected?'is-selected':'')+'" data-role="'+step.role+'" data-exit="'+exit+'" style="--col:'+column+';--row:'+row+';--dot-hue:'+hue+'deg">'+
        '<button data-act="seat" data-index="'+i+'" aria-pressed="'+selected+'" aria-label="'+esc((this.automatic?'Estação ':'Etapa ')+(i+1)+', '+stationName+', '+who+(current?', com a conversa':passed?', concluída':''))+'">'+
          '<span class="of-scene" aria-hidden="true"><i class="of-rug"></i><i class="of-chair"></i>'+
          '<img class="of-mascot" src="/dot-landing.webp" alt="" width="104" height="104">'+
          '<i class="of-desk"><i class="of-foot left"></i><i class="of-foot right"></i><i class="of-surface"></i><i class="of-fascia"></i></i>'+
          '<i class="of-monitor"></i><i class="of-notebook"></i><i class="of-plant"></i></span>'+
          '<span class="of-plaque"><b>'+ (passed?glyph('check'):this.automatic?glyph(i===0?'chat':'arrow'):label(i))+'</b><strong>'+esc(stationName)+'</strong></span>'+
          '<span class="of-occupant">'+esc(current?'Com a conversa':who)+'</span></button></li>';
    }
    inspect(steps){
      const s=this.state;
      if(!steps.length)return '<h3>Nenhum Dot na mesa</h3><p>Edite o fluxo para incluir um modelo de exemplo ou use os Dots ativos da equipe.</p>';
      const i=s.selected,step=steps[i],dot=assignment(step),[name,goal]=roleOf(step.role);
      const next=steps[i+1];
      const stationName=this.automatic&&i===0?'Recepção':name;
      const neighbor=this.automatic?(i===0?'Orçamento ou Suporte':step.role==='orcamento'?'Financeiro':step.role==='financeiro'?'Pós-venda':step.role==='pos-venda'?'Suporte ou encerramento':'Recepção ou Pós-venda'):(next?roleOf(next.role)[0]:'Encerrar atendimento');
      return '<div class="of-inspect"><span class="of-overline">Estação '+label(i)+'</span><h3>'+esc(stationName)+'</h3><p>'+esc(dot?.goal||goal)+'</p>'+
        '<dl><div><dt>Responsável</dt><dd>'+esc(dot?dot.name:step.id?'Dot indisponível':'Modelo de exemplo')+'</dd></div>'+
        '<div><dt>'+(this.automatic?(step.role==='pos-venda'?'Próximo passo':step.role==='suporte'?'Recebe de':'Encaminha para'):'Depois')+'</dt><dd>'+esc(neighbor)+'</dd></div></dl>'+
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
    paint(focus,index){
      const s=this.state,steps=this.steps;
      if(s.turn>=steps.length)resetRun(s);
      if(s.selected>=steps.length)s.selected=0;
      if(!s.loaded){this.innerHTML='<p role="status">'+esc(s.note||'Carregando a mesa da empresa…')+'</p>';return}
      const live=s.channel?.officeVersion;
      const labelState=s.dirty||OfficeIdentities.edited?'Alterações por salvar':live&&s.channel.officeDraft===s.rev?'Publicado no WhatsApp':s.rev?'Rascunho salvo':'Rascunho';
      this.classList.toggle('of-automatic',this.automatic);
      this.innerHTML='<header class="of-title"><div><h1>Escritório dos <em>Dots</em></h1><p>'+(this.automatic?'Escreva como cliente e acompanhe a conversa até o Dot responsável.':'Monte o caminho que cada conversa percorre na sua equipe.')+'</p></div>'+
        '<div class="of-title-actions"><button class="btn light" data-act="team">Gerenciar Dots</button><button class="btn light" data-act="archive">Simulações encerradas</button><button class="btn light" data-act="edit">'+glyph('edit')+(this.automatic?' Escolher responsáveis':' Editar fluxo')+'</button></div></header>'+
        '<section class="office-publish"><div><strong>'+esc(labelState)+'</strong><small>'+(live?'Há uma mesa ativa no número principal.':'Número principal da empresa')+'</small></div><button class="btn light" data-act="save-draft" '+(s.saving?'disabled':'')+'>Salvar rascunho</button><button class="btn" data-act="publish" '+(s.saving||!s.channel||s.dirty||OfficeIdentities.edited||!s.rev?'disabled':'')+'>Publicar no WhatsApp</button></section>'+
        '<div class="of-layout"><section class="of-floor" aria-label="Mesa de organização">'+
        '<div class="of-toolbar"><label><span>Fluxo de atendimento</span><select name="office-flow">'+Object.entries(flows).map(([key,f])=>'<option value="'+key+'" '+(key===s.flow?'selected':'')+'>'+esc(f.name)+'</option>').join('')+'</select></label>'+
        '<span class="of-channel">'+glyph('chat')+' WhatsApp</span></div>'+
        (steps.length?'<ol class="of-map '+(this.automatic?'of-branches':'')+'" aria-label="'+(this.automatic?'Destinos da recepção':'Ordem das estações')+'">'+steps.map((step,i)=>this.station(step,i,steps)).join('')+'</ol>':
          '<div class="of-empty"><img src="/dot-landing.webp" alt="" width="95" height="95"><p>Seu escritório está pronto para receber os Dots.</p><button class="btn light" data-act="edit">Adicionar estação</button></div>')+
        (!this.automatic&&s.turn>=0&&!s.done?'<div class="of-mapquote"><b>'+esc(roleOf(steps[s.turn].role)[0])+'</b> '+esc(this.message(steps[s.turn]))+'</div>':'')+
        (this.automatic?'<footer class="of-floorfoot of-route-status"><span>'+glyph('route')+esc(s.reception.destination?s.reception.route.map(role=>role==='atendimento'?'Recepção':roleOf(role)[0]).join(' → ')+(s.reception.handoff==='waiting'?' → Equipe (aguardando)':s.reception.handoff==='assigned'?' → Equipe':s.reception.handoff==='closed'?' → Equipe · Encerrada':s.done?' · Encerrada':''):s.turn===0?'Conversa na recepção':'Aguardando mensagem')+'</span></footer>':'<footer class="of-floorfoot"><span>'+glyph('route')+steps.length+' '+(steps.length===1?'estação':'estações')+'</span><span>'+(s.done?'Simulação concluída':s.turn>=0?'Em atendimento · etapa '+(s.turn+1):'Selecione uma estação')+'</span><button class="of-mapnext" data-act="next-map" '+(!steps.length?'disabled':'')+'>'+glyph(s.turn<0||s.done?'play':'arrow')+(s.done?'Simular novamente':s.turn<0?'Simular atendimento':s.turn+1===steps.length?'Encerrar':'Próxima estação')+'</button></footer>')+'</section>'+
        '<div class="of-rail">'+(this.automatic?this.receptionPanel():this.simulate(steps)+'<button class="btn light" data-act="open-reception">Falar com a recepção</button>')+this.inspect(steps)+'</div></div><p class="of-notice" role="status">'+esc(s.note)+'</p>';
      const transcript=this.querySelector('.of-transcript,.of-wa-log');
      if(transcript)transcript.scrollTop=transcript.scrollHeight;
      if(focus){
        const selector=focus==='customer-message'?'[name="customer-message"]':focus==='office-flow'?'[name="office-flow"]':focus==='seat'?'[data-act="seat"][data-index="'+index+'"]':'[data-act="'+focus+'"]';
        this.querySelector(selector)?.focus({preventScroll:true});
      }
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
    edit(){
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
        '<p class="of-edithint">O modo automático usa um Dot ativo com a função escolhida. Quando a equipe ainda não tem esse Dot, a simulação usa o modelo.</p>'+
        '<div class="of-editsave"><button type="button" data-edit="cancel" class="btn light">Cancelar</button><button class="btn" type="submit" '+(!draft.length?'disabled':'')+'>Salvar fluxo</button></div>';
        if(field){
          const row=form.querySelector('[data-row="'+index+'"]');
          const control=row?.querySelector(field)||form.querySelector('[data-edit="add"]');
          if(control?.disabled)row?.querySelector('[name="role"]')?.focus();else control?.focus();
        }
      };
      draw();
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
        if(JSON.stringify(draft)===JSON.stringify(defaultSteps(flowKey)))delete s.orders[flowKey];
        else s.orders[flowKey]=draft;
        resetRun(s);s.note='Fluxo ajustado.';save(s);dialog.close();document.querySelector('dot-office')?.paint('edit');
      };
    }
  }
  class OfficeGlimpse extends HTMLElement{
    connectedCallback(){
      const s=workspace();
      if(!s.loaded){loadDraft(s).then(()=>{if(this.isConnected)this.connectedCallback()}).catch(e=>{this.textContent=e.message});return}
      const steps=s.orders[s.flow]||defaultSteps(s.flow);
      this.innerHTML=steps.slice(0,3).map(step=>{
        const dot=assignment(step),profile=officeIdentity(dot,step.role);
        const name=profile.name||dot?.name||profile.label;
        const detail=step.id&&!dot?'Indisponível':dot?profile.label:'Modelo de exemplo';
        return '<div class="mini-station">'+dotAvatar(dot||{model:models.indexOf(modelOf(step.role))})+'<div><b>'+esc(name)+'</b><small>'+esc(detail)+'</small></div></div>';
      }).join('')||( '<p>Nenhum Dot ativo neste fluxo.</p>');
      if(steps.length>3)this.insertAdjacentHTML('beforeend','<button class="mini-more" onclick="go(&quot;office&quot;)" aria-label="Ver todas as estações">+'+(steps.length-3)+'</button>');
    }
  }
  customElements.define('office-glimpse',OfficeGlimpse);
  customElements.define('dot-office',DotOffice);
})();

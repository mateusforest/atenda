(() => {
  const flows = {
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
    if(key==='equipe'){
      const rank=dot=>ranks.indexOf(models[dot.model].key);
      return active().sort((a,b)=>rank(a)-rank(b)).map(dot=>({role:models[dot.model].key,id:dot.id}));
    }
    return flows[key].roles.map(role=>({role,id:''}));
  }
  function assignment(step){
    return step.id ? active().find(dot=>dot.id===step.id) : active().find(dot=>models[dot.model].key===step.role);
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
    session={key,flow:Object.hasOwn(flows,saved.flow)?saved.flow:'venda',orders,selected:0,turn:-1,done:false,note:''};
    return session;
  }
  function resetRun(s){s.turn=-1;s.done=false;s.selected=0;s.note=''}
  function save(s){
    try{localStorage.setItem(s.key,JSON.stringify({flow:s.flow,orders:s.orders}))}
    catch{s.note='A alteração vale nesta sessão. O navegador não conseguiu salvar a mesa.'}
  }
  class DotOffice extends HTMLElement{
    connectedCallback(){
      this.state=workspace();
      this.onclick=e=>this.clickAction(e);
      this.onchange=e=>{
        if(e.target.name!=='office-flow')return;
        const s=this.state;resetRun(s);s.flow=e.target.value;save(s);this.paint('office-flow');
      };
      this.paint();
    }
    get steps(){return this.state.orders[this.state.flow]||defaultSteps(this.state.flow)}
    get flow(){return flows[this.state.flow]}
    message(step){
      return this.flow.lines[step.role]||roleOf(step.role)[2].replaceAll('{nome}',()=>assignment(step)?.name||roleOf(step.role)[0]);
    }
    clickAction(e){
      const button=e.target.closest('button[data-act]');
      if(!button||!this.contains(button))return;
      const s=this.state,steps=this.steps;
      switch(button.dataset.act){
        case 'edit':return this.edit();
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
      const current=!s.done&&s.turn===i,passed=s.done||i<s.turn,selected=i===s.selected;
      const column=Math.floor(i/2)%2?2-i%2:1+i%2;
      const row=Math.floor(i/2)+1;
      const exit=i===steps.length-1?'end':(i%2?'below':column===1?'right':'left');
      const who=dot?dot.name:step.id?'Dot indisponível':'Modelo de exemplo';
      return '<li class="of-seat '+(current?'is-current ':'')+(passed?'is-passed ':'')+(selected?'is-selected':'')+'" data-role="'+step.role+'" data-exit="'+exit+'" style="--col:'+column+';--row:'+row+';--dot-hue:'+hue+'deg">'+
        '<button data-act="seat" data-index="'+i+'" aria-pressed="'+selected+'" aria-label="'+esc('Etapa '+(i+1)+', '+name+', '+who+(current?', com a conversa':passed?', concluída':''))+'">'+
          '<span class="of-scene" aria-hidden="true"><i class="of-rug"></i><i class="of-chair"></i>'+
          '<img class="of-mascot" src="/dot-landing.webp" alt="" width="104" height="104">'+
          '<i class="of-desk"><i class="of-foot left"></i><i class="of-foot right"></i><i class="of-surface"></i><i class="of-fascia"></i></i>'+
          '<i class="of-monitor"></i><i class="of-notebook"></i><i class="of-plant"></i></span>'+
          '<span class="of-plaque"><b>'+ (passed?glyph('check'):label(i))+'</b><strong>'+esc(name)+'</strong></span>'+
          '<span class="of-occupant">'+esc(current?'Com a conversa':who)+'</span></button></li>';
    }
    inspect(steps){
      const s=this.state;
      if(!steps.length)return '<h3>Nenhum Dot na mesa</h3><p>Edite o fluxo para incluir um modelo de exemplo ou use os Dots ativos da equipe.</p>';
      const i=s.selected,step=steps[i],dot=assignment(step),[name,goal]=roleOf(step.role);
      const next=steps[i+1];
      return '<div class="of-inspect"><span class="of-overline">Estação '+label(i)+'</span><h3>'+esc(name)+'</h3><p>'+esc(dot?.goal||goal)+'</p>'+
        '<dl><div><dt>Responsável</dt><dd>'+esc(dot?dot.name:step.id?'Dot indisponível':'Modelo de exemplo')+'</dd></div>'+
        '<div><dt>Depois</dt><dd>'+esc(next?roleOf(next.role)[0]:'Encerrar atendimento')+'</dd></div></dl></div>';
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
      this.innerHTML='<header class="of-title"><div><h1>Escritório dos <em>Dots</em></h1><p>Monte o caminho que cada conversa percorre na sua equipe.</p></div>'+
        '<button class="btn light" data-act="edit">'+glyph('edit')+' Editar fluxo</button></header>'+
        '<div class="of-layout"><section class="of-floor" aria-label="Mesa de organização">'+
        '<div class="of-toolbar"><label><span>Fluxo de atendimento</span><select name="office-flow">'+Object.entries(flows).map(([key,f])=>'<option value="'+key+'" '+(key===s.flow?'selected':'')+'>'+esc(f.name)+'</option>').join('')+'</select></label>'+
        '<span class="of-channel">'+glyph('chat')+' WhatsApp</span></div>'+
        (steps.length?'<ol class="of-map" aria-label="Ordem das estações">'+steps.map((step,i)=>this.station(step,i,steps)).join('')+'</ol>':
          '<div class="of-empty"><img src="/dot-landing.webp" alt="" width="95" height="95"><p>Seu escritório está pronto para receber os Dots.</p><button class="btn light" data-act="edit">Adicionar estação</button></div>')+
        (s.turn>=0&&!s.done?'<div class="of-mapquote"><b>'+esc(roleOf(steps[s.turn].role)[0])+'</b> '+esc(this.message(steps[s.turn]))+'</div>':'')+
        '<footer class="of-floorfoot"><span>'+glyph('route')+steps.length+' '+(steps.length===1?'estação':'estações')+'</span><span>'+(s.done?'Simulação concluída':s.turn>=0?'Em atendimento · etapa '+(s.turn+1):'Selecione uma estação')+'</span><button class="of-mapnext" data-act="next-map" '+(!steps.length?'disabled':'')+'>'+glyph(s.turn<0||s.done?'play':'arrow')+(s.done?'Simular novamente':s.turn<0?'Simular atendimento':s.turn+1===steps.length?'Encerrar':'Próxima estação')+'</button></footer></section>'+
        '<div class="of-rail">'+this.simulate(steps)+this.inspect(steps)+'</div></div><p class="of-notice" role="status">'+esc(s.note)+'</p>';
      if(focus){
        const selector=focus==='office-flow'?'[name="office-flow"]':focus==='seat'?'[data-act="seat"][data-index="'+index+'"]':'[data-act="'+focus+'"]';
        this.querySelector(selector)?.focus({preventScroll:true});
      }
    }
    edit(){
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
        resetRun(s);s.note='Fluxo salvo neste navegador.';save(s);dialog.close();document.querySelector('dot-office')?.paint('edit');
      };
    }
  }
  customElements.define('dot-office',DotOffice);
})();

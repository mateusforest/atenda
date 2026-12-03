(async () => {
  const el=id=>document.getElementById(id);
  const states={missing:'Sem número',offline:'Desconectado',waiting:'Preparando QR',pairing:'Aguardando leitura',connected:'Conectado'};
  const contracts={authorized:'Autorizada',pending:'Aguardando autorização',canceled:'Cancelada',rejected:'Recusada',expired:'Expirada',creating:'Em contratação',review:'Em análise'};
  function contractLabel(s){
    if(!s)return 'Sem assinatura';
    return s.awaitingFirstPayment?'Aguardando o primeiro pagamento':contracts[s.status]||s.status;
  }
  const events={support:'Resposta de suporte',welcome:'Boas-vindas',billing:'Aviso de mensalidade'};
  let offset=0,channel={},timer,busy=false;
  const navigation=[...document.querySelectorAll('.sidebar nav a')];
  const menu=el('admin-menu'),nav=el('admin-nav');
  let authorized=false;
  function showWorkspace(allowed){
    authorized=allowed;
    nav.hidden=menu.hidden=el('workspace').hidden=!allowed;
    if(!allowed){
      clearTimeout(timer);
      menu.setAttribute('aria-expanded','false');
      el('page-title').textContent='Administração';placeHeading();
    }
  }
  menu.onclick=()=>menu.setAttribute('aria-expanded',String(menu.getAttribute('aria-expanded')!=='true'));
  document.querySelector('.sidebar').addEventListener('keydown',e=>{
    if(e.key==='Escape'&&menu.getAttribute('aria-expanded')==='true'){menu.setAttribute('aria-expanded','false');menu.focus()}
  });
  function placeHeading(){
    const inOverview=!el('workspace').hidden&&!el('visao').hidden;
    el(inOverview?'admin-overview-heading':'admin-page-heading').prepend(el('page-title'));
  }
  function selectPage(){
    if(!authorized)return;
    const current=navigation.find(link=>link.hash===location.hash)||navigation[0];
    for(const link of navigation){
      const selected=link===current;
      el(link.hash.slice(1)).hidden=!selected;
      if(selected)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
    }
    el('service-nav').open=['#oficial','#luna'].includes(current.hash);
    el('page-title').textContent=current.textContent;
    placeHeading();
    if(current.hash==='#cobranca'&&AtendaAuth.session)loadFinance();
    if(current.hash==='#marketing')loadEditor();
    menu.setAttribute('aria-expanded','false');
    window.scrollTo(0,0);
  }
  const brl=cents=>(cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const invoiceStates={REFUSED:'Recusada',missed:'Cobrança não gerada',CAPTURED:'Paga',CONCLUIDA:'Paga',ATIVA:'Em aberto',CRIADA:'Criada',CANCELLED:'Cancelada'};
  function instruction(account){
    const status=account.contract?.status,invoice=account.financial?.invoice;
    if(['REFUSED','missed'].includes(invoice?.status))return [0,'Revisar cobrança','Confira a última tentativa no provedor antes de solicitar um novo pagamento.'];
    if(account.contract?.awaitingFirstPayment)return [1,contractLabel(account.contract),'O checkout foi concluído. Acompanhe a confirmação da primeira fatura na Stripe.'];
    if(status==='pending')return [1,contractLabel(account.contract),'Confira com o responsável se conseguiu concluir a autorização da mensalidade.'];
    if(status==='creating')return [1,contractLabel(account.contract),'Confira se o checkout ficou disponível para o responsável.'];
    if(status==='authorized')return [3,'Assinatura autorizada','Acompanhe a confirmação da próxima mensalidade.'];
    if(!status)return [2,'Sem assinatura','Confirme o interesse da conta e apresente o plano adequado.'];
    return [2,contracts[status]||status,'Revise a situação do contrato antes de orientar a conta.'];
  }
  function line(parent,tag,text){const node=document.createElement(tag);node.textContent=text;parent.append(node);return node}
  async function loadEditor(){
    const refresh=el('editor-refresh'),picker=el('editor-brand'),notice=el('editor-notice'),panel=el('editor-summary');
    if(!authorized||refresh.disabled)return;
    refresh.disabled=picker.disabled=true;
    notice.textContent='Consultando o Editor MF…';
    const brand=picker.value||'';
    try{
      const data=await api('editor-mf'+(brand?'&brand='+encodeURIComponent(brand):''));
      panel.hidden=!data.configured;
      if(!data.configured){notice.textContent=data.source==='mirror'?'Aguardando o primeiro resumo da marca pelo Editor MF.':'Configure a conexão de Marketing com o Editor MF no servidor da Atenda.';return}
      picker.replaceChildren(new Option('Todas as marcas',''));
      const names=new Map(data.brands.map(b=>[b.id,b.name]));
      for(const [id,name] of names)picker.add(new Option(name,id));
      picker.value=brand;
      for(const status of ['review','due','published'])el('editor-'+status).textContent=data.counts[status];
      const states={draft:'Rascunho',review:'Em revisão',approved:'Aprovado',due:'Pronto para publicar',published:'Publicado',failed:'Falha',rejected:'Rejeitado'};
      const posts=el('editor-posts');
      posts.replaceChildren();
      for(const post of data.posts){
        const row=line(posts,'li','');
        line(row,'strong',post.title);
        line(row,'span',[names.get(post.brandId),states[post.status]].filter(Boolean).join(' · '));
      }
      if(!data.posts.length)line(posts,'li','Nenhuma publicação para esta seleção.');
      notice.textContent=data.source==='mirror'
        ?'Última sincronização da marca em '+new Date(data.capturedAt).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'})
        :'Conectado · atualizado às '+new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
    }catch(error){
      panel.hidden=true;
      picker.replaceChildren();
      notice.textContent=error.message;
    }finally{refresh.disabled=picker.disabled=false}
  }
  el('editor-refresh').onclick=loadEditor;
  el('editor-brand').onchange=loadEditor;
  function showModelSales(rows){
    const now=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).format(new Date());
    const months=new Map(),picker=el('sales-month'),selected=picker.value||now;
    for(const account of rows){
      for(const [month,models] of Object.entries(account.financial?.sales||{})){
        if(!months.has(month))months.set(month,new Map());
        const totals=months.get(month);
        for(const [name,count] of Object.entries(models))totals.set(name,(totals.get(name)||0)+count);
      }
    }
    const previous=month=>{const d=new Date(month+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()-1);return d.toISOString().slice(0,7)};
    const format=month=>new Date(month+'-01T12:00:00Z').toLocaleDateString('pt-BR',{month:'short',year:'numeric',timeZone:'UTC'});
    picker.replaceChildren();
    for(const key of [...new Set([now,previous(now),...months.keys()])].sort().reverse())picker.add(new Option(format(key),key));
    picker.value=selected;if(!picker.value)picker.value=now;
    function draw(){
      const current=picker.value,prior=previous(current),a=months.get(current)||new Map(),b=months.get(prior)||new Map();
      const names=[...new Set([...a.keys(),...b.keys()])].sort((x,y)=>(a.get(y)||0)-(a.get(x)||0)||x.localeCompare(y,'pt-BR'));
      const peak=a.get(names[0])||0,leaders=names.filter(n=>a.get(n)===peak);
      const leader=el('sales-leader');leader.replaceChildren();
      line(leader,'small',peak?(leaders.length>1?'Liderança compartilhada':'Dot mais vendido'):'Histórico de vendas');
      line(leader,'strong',peak?leaders.join(' · '):'Sem vendas registradas');
      if(peak)line(leader,'span',peak+(peak===1?' venda':' vendas')+(leaders.length>1?' por modelo':''));
      const legend=el('sales-period');legend.replaceChildren();
      line(legend,'span',format(prior));line(legend,'span',format(current));
      const list=el('sales-models');list.replaceChildren();
      const detail=el('sales-buyers');detail.hidden=true;detail.replaceChildren();
      let selectedBar=null;
      function showBuyers(button,model,month,total){
        const closing=selectedBar===button;
        selectedBar?.setAttribute('aria-pressed','false');
        selectedBar=closing?null:button;
        detail.replaceChildren();detail.hidden=closing;
        if(closing)return;
        button.setAttribute('aria-pressed','true');
        const buyers=rows.map(account=>({sales:account.financial?.sales||{},name:account.company||account.email||account.id,count:account.financial?.sales?.[month]?.[model]||0}))
          .filter(account=>account.count>0).sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'pt-BR'));
        line(detail,'small',format(month));
        line(detail,'h3',model+' · '+total+(total===1?' venda':' vendas'));
        if(!buyers.length){line(detail,'p','Nenhuma conta comprou este Dot no período.');return}
        const accounts=line(detail,'ul','');
        for(const buyer of buyers){
          const item=line(accounts,'li',''),panel=line(item,'details',''),toggle=line(panel,'summary','');
          line(toggle,'span',buyer.name);line(toggle,'strong',buyer.count+(buyer.count===1?' venda':' vendas'));
          panel.ontoggle=()=>{
            if(!panel.open||panel.querySelector('table'))return;
            const before=previous(month),sales=buyer.sales[month],baseline=buyer.sales[before];
            const names=[...new Set([...Object.keys(sales),...Object.keys(baseline||{})])]
              .sort((a,b)=>(sales[b]||0)-(sales[a]||0)||a.localeCompare(b,'pt-BR'));
            const units=Object.values(sales).reduce((sum,count)=>sum+count,0);
            const table=line(panel,'table','');line(table,'caption',units+(units===1?' venda na conta':' vendas na conta')+' · '+format(month));
            const header=table.createTHead().insertRow();
            for(const title of ['Dot',format(before),format(month),'Variação']){
              const cell=line(header,'th',title.split(' de ')[0]);cell.scope='col';cell.setAttribute('aria-label',title);
            }
            const body=table.createTBody();
            for(const name of names){
              const row=body.insertRow(),count=sales[name]||0,old=baseline?.[name]||0;
              line(row,'th',name).scope='row';line(row,'td',baseline?String(old):'—');line(row,'td',String(count));
              const diff=count-old;
              const change=line(row,'td',!baseline?'—':diff>0?'+'+diff:diff<0?'−'+Math.abs(diff):'0');
              if(baseline&&diff)change.className=diff>0?'sales-gain':'sales-loss';
            }
            if(!baseline)line(panel,'p','Sem histórico da conta no mês anterior.');
          };
        }
      }
      const max=names.reduce((highest,name)=>Math.max(highest,a.get(name)||0,b.get(name)||0),1);
      for(const name of names){
        const count=a.get(name)||0,old=b.get(name)||0,diff=count-old;
        const row=line(list,'li',''),bars=line(row,'div','');
        bars.className='bar-pair';
        for(const [month,value] of [[prior,old],[current,count]]){
          const hit=line(bars,'button',''),bar=line(hit,'i',''),known=months.has(month);
          hit.type='button';hit.disabled=!known;hit.setAttribute('aria-controls','sales-buyers');hit.setAttribute('aria-pressed','false');
          hit.onclick=()=>showBuyers(hit,name,month,value);
          bar.className='month-bar';bar.style.height=(known?value/max*80:0)+'px';
          hit.setAttribute('aria-label',name+', '+format(month)+': '+(known?value+' vendas':'sem histórico'));
          line(bar,'span',known?String(value):'—');
        }
        line(row,'strong',name);
        const trend=line(row,'small',!months.has(prior)||!months.has(current)?'Sem base':diff>0?'Subiu '+diff:diff<0?'Caiu '+(-diff):'Estável');
        trend.dataset.trend=diff>0?'up':diff<0?'down':'flat';
      }
      if(!names.length)line(list,'li','Sem histórico registrado nesses dois meses.');
    }
    picker.onchange=draw;draw();
  }
  function setupBoost(accounts){
    const lab=el('boost-lab');
    if(!document.documentElement.hasAttribute('data-local-office-demo'))return;
    lab.hidden=false;
    const owner=el('boost-account'),dot=el('boost-dot'),level=el('boost-level'),result=el('boost-result');
    const selected=owner.value||el('impact-account').value;
    owner.replaceChildren(...accounts.map(a=>new Option(a.company||a.email||a.id,a.id)));
    if(accounts.some(a=>a.id===selected))owner.value=selected;
    const goals={capture:'Leads que receberam proposta',marketing:'Conversas atribuídas à campanha',sales:'Pedidos pagos e valor vendido',finance:'Cobranças regularizadas e valor recebido'};
    function describe(){
      result.replaceChildren();
      el('boost-description').textContent=(level.value==='boost'?'Até 5 casos por rodada, com priorização, próximo passo e revisão.':'Até 2 casos por rodada, com uma triagem inicial.')+' Indicador: '+goals[dot.value]+'.';
    }
    owner.onchange=dot.onchange=level.onchange=describe;describe();
    el('boost-form').onsubmit=event=>{
      event.preventDefault();describe();
      const a=accounts.find(row=>row.id===owner.value);if(!a)return;
      const period=el('impact-month').value,data=a.financial?.outcomes?.[period],intense=level.value==='boost';
      const cases=[];
      function add(title,reason,next,priority){cases.push({title,reason,next,priority})}
      const quotes=data?.capture||[];
      if(dot.value==='capture'||dot.value==='sales'){
        for(const lead of quotes){
          const label=lead.name||lead.reference,p=lead.proposal;
          if(dot.value==='capture'&&!p?.delivered){
            const last=lead.conversation?.messages?.at(-1);
            add(label,lead.quoteHandoff?.stage||last?.text||lead.action||'Lead qualificado sem entrega registrada.',
              lead.quoteHandoff?.nextAction||(last?.sender==='lead'?'Revisar a resposta do cliente e preparar o encaminhamento.':'Conferir o histórico e identificar o que falta para o orçamento.'),lead.quoteHandoff?3:last?.sender==='lead'?2:1);
          }
          if(dot.value==='sales'&&p?.delivered&&!Object.values(a.financial.outcomes).some(m=>m.sales?.some(o=>o.lead===lead.reference&&o.proposal===p.reference))){
            add(label,p.description||'Proposta entregue, sem pagamento vinculado.','Conferir a resposta à proposta e a situação do pedido antes de combinar o próximo passo.',2);
          }
          if(dot.value==='sales'&&lead.quoteHandoff&&!p?.delivered)add(label,lead.quoteHandoff.stage,lead.quoteHandoff.nextAction,3);
        }
      }else if(dot.value==='marketing'){
        for(const row of data?.marketing||[])add(row.reference,row.action,'Revisar a resposta atribuída à campanha e preparar uma abordagem coerente com o interesse registrado.',1);
      }else{
        const invoice=a.financial?.invoice;
        if(invoice?.date?.startsWith(period)&&['REFUSED','missed'].includes(invoice.status))
          add(a.company||a.email||a.id,'Cobrança sem confirmação de pagamento em '+invoice.date+'.','Conferir a tentativa no provedor e encaminhar a pendência ao responsável financeiro.',3);
      }
      const queue=intense?cases.sort((a,b)=>b.priority-a.priority):cases;
      const batch=queue.slice(0,intense?5:2);
      line(result,'h4',batch.length?'Plano da rodada · '+period:'Sem casos elegíveis nos dados deste mês');
      if(!batch.length)return;
      line(result,'small',batch.length+' de '+queue.length+' caso(s) selecionado(s) · '+(batch.length*(intense?3:1))+' etapas previstas');
      const list=line(result,'ol','');
      for(const item of batch){
        const li=line(list,'li','');line(li,'b',item.title);line(li,'p',item.reason);
        if(intense)line(li,'p',item.next);
      }
      if(intense)line(result,'small','Revisão prevista: conferir responsável, histórico e situação atual antes de agir.');
    };
  }
  function showImpact(accounts){
    const account=el('impact-account'),month=el('impact-month'),box=el('impact-rows');
    const current=new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',timeZone:'America/Sao_Paulo'}).format(new Date());
    const selected=account.value,period=month.value;
    account.replaceChildren();month.replaceChildren();
    for(const row of [...accounts].sort((a,b)=>Number(!!b.financial?.outcomes)-Number(!!a.financial?.outcomes)||(a.company||'').localeCompare(b.company||'')))
      account.add(new Option(row.company||row.email||row.id,row.id));
    if(accounts.some(row=>row.id===selected))account.value=selected;
    const periods=new Set([current]);
    for(const row of accounts)for(const date of Object.keys(row.financial?.outcomes||{}))periods.add(date);
    for(const date of [...periods].sort().reverse()){
      month.add(new Option(new Date(date+'-01T12:00:00Z').toLocaleDateString('pt-BR',{year:'numeric',month:'short',timeZone:'UTC'}),date));
    }
    month.value=periods.has(period)?period:current;
    const definitions=[
      ['capture','Captação','Leads qualificados','Qualificação confirmada no CRM'],
      ['marketing','Marketing','Conversas geradas','Primeira resposta atribuída à campanha'],
      ['sales','Vendas','Pedidos pagos','Pagamento confirmado no pedido']
    ];
    const dot=el('impact-dot'),modes=[...document.querySelectorAll('.impact-mode button')];
    let captureView='funnel';
    function feedsFor(history,keys,model){
      return keys.map(period=>{
        const feed=history[period]?.[model];
        return Array.isArray(feed)?[...new Map(feed.map(item=>[item.reference,item])).values()]:null;
      });
    }
    function amount(feed){
      return feed&&feed.every(item=>Number.isFinite(item.amount))?feed.reduce((sum,item)=>sum+item.amount,0):null;
    }
    function draw(){
      el('boost-result').replaceChildren();box.replaceChildren();
      const history=accounts.find(row=>row.id===account.value)?.financial?.outcomes||{};
      const end=new Date(month.value+'-01T12:00:00Z'),start=new Date(end);
      start.setUTCMonth(start.getUTCMonth()-1);
      const dates=[start,end],keys=dates.map(date=>date.toISOString().slice(0,7));
      const labels=dates.map(date=>date.toLocaleDateString('pt-BR',{month:'short',year:'2-digit',timeZone:'UTC'}));
      const byDot=modes[1].getAttribute('aria-pressed')==='true';
      account.parentElement.hidden=byDot;dot.parentElement.hidden=!byDot;
      if(!byDot&&!keys.some(key=>history[key])){line(box,'p','Sem dados de resultados para esta conta nos dois meses.');return}
      const table=line(box,'table','');table.className='impact-compare';
      const head=table.createTHead().insertRow();
      for(const title of [byDot?'Conta':'Dot / indicador',...labels])line(head,'th',title).scope='col';
      const body=table.createTBody(),records=document.createElement('div');
      function metric(title,label,values,currency=false){
        const format=v=>currency?brl(v):String(v);
        const row=body.insertRow(),name=line(row,'th','');name.scope='row';
        line(name,'strong',title);if(label)line(name,'small',label);
        for(const value of values)line(row,'td',value===null?'—':format(value));
        const [old,latest]=values,comparable=old!==null&&latest!==null,delta=latest-old;
        const change=line(name,'span',!comparable?'Sem comparação':delta===0?'Estável':(delta>0?'↑ +':'↓ −')+format(Math.abs(delta)));
        change.className='impact-delta';
        if(comparable&&delta)change.dataset.direction=delta>0?'up':'down';
        return row;
      }
      if(byDot){
        const revenue=dot.value==='revenue',model=revenue?'sales':dot.value;
        const caption=revenue?'Valor vendido':definitions.find(([key])=>key===model)[2];
        table.createCaption().textContent=caption+' por conta';
        const ranking=accounts.map(account=>{
          const feeds=feedsFor(account.financial?.outcomes||{},keys,model);
          return {name:account.company||account.email||account.id,history:account.financial?.outcomes||{},feeds,
            values:feeds.map(feed=>revenue?amount(feed):feed?.length??null)};
        }).sort((a,b)=>(b.values[1]??-1)-(a.values[1]??-1)||a.name.localeCompare(b.name,'pt-BR'));
        if(model==='capture'){
          const switcher=document.createElement('div');switcher.className='capture-view';
          box.insertBefore(switcher,table);
          for(const [key,title] of [['funnel','Funil do mês'],['comparison','Comparar meses']]){
            const control=line(switcher,'button',title);control.type='button';
            control.setAttribute('aria-pressed',String(captureView===key));
            control.onclick=()=>{captureView=key;draw();box.querySelector('.capture-view [aria-pressed=true]').focus()};
          }
          function captureStats(entry,index){
            const leads=entry.feeds[index],period=keys[index];
            if(!leads)return {};
            const proposals=new Map(leads.map(lead=>[lead.reference,lead.proposal]));
            const delivered=new Set(leads.filter(lead=>lead.proposal?.delivered&&(!lead.proposal.deliveredMonth||lead.proposal.deliveredMonth===period)).map(lead=>lead.reference));
            const sales=entry.history[period].sales;
            const paid=Array.isArray(sales)?[...new Map(sales.filter(order=>order.reference&&order.proposal&&proposals.get(order.lead)?.reference===order.proposal).map(order=>[order.reference,order])).values()]:null;
            const buyers=paid?new Set(paid.map(order=>order.lead)):null;
            const won=buyers?[...buyers].filter(id=>delivered.has(id)).length:null;
            return {withoutDelivery:leads.filter(lead=>!delivered.has(lead.reference)),leads:leads.length,delivered:delivered.size,converted:buyers?.size??null,total:amount(paid),
              offerRate:leads.length?100*delivered.size/leads.length:null,
              winRate:delivered.size&&won!==null?100*won/delivered.size:null,waiting:won===null?null:delivered.size-won};
          }
          if(captureView==='funnel'){
            table.remove();
            line(box,'p','Leads qualificados no mês selecionado e seus resultados registrados nesse mês.').className='impact-note';
            const cards=line(box,'div','');cards.className='capture-funnels';
            for(const entry of ranking){
              const card=line(cards,'article','');line(card,'h3',entry.name);
              const leads=entry.feeds[1];
              if(!leads){line(card,'p','Sem dados de captação neste mês.');continue}
              const {delivered,converted,total}=captureStats(entry,1);
              const list=line(card,'dl','');
              for(const [label,value] of [['Qualificados',leads.length],['Receberam proposta',delivered],['Viraram venda',converted??'—'],['Valor vendido',total===null?'—':brl(total)]]){
                const field=line(list,'div','');line(field,'dt',label);line(field,'dd',String(value));
              }
            }
            line(box,'p','Vendas consideram pedidos pagos vinculados ao lead e à proposta. O traço indica dados indisponíveis.').className='impact-note';
            if(!ranking.length)line(box,'p','Nenhuma conta cadastrada.');
            return;
          }
          const note=line(box,'p',(month.value===current?'Mês atual até hoje. ':'')+'Cada coluna acompanha os leads qualificados e os resultados do mesmo mês. — indica falta de dados ou de base para calcular a taxa.');
          note.className='impact-note';box.insertBefore(note,table);
          const cards=line(box,'div','');cards.className='capture-funnels funnel-comparison';box.insertBefore(cards,table);
          const number=v=>v.toLocaleString('pt-BR',{maximumFractionDigits:1});
          for(const entry of ranking){
            const card=line(cards,'article','');line(card,'h3',entry.name);
            if(!entry.feeds.some(Boolean)){line(card,'p','Sem dados nos dois meses.');continue}
            const [old,now]=[0,1].map(i=>captureStats(entry,i));
            const comparison=line(card,'table','');comparison.className='impact-compare';
            comparison.setAttribute('aria-label','Funil de '+entry.name);
            const headers=comparison.createTHead().insertRow();
            for(const label of ['Indicador',...labels,'Variação'])line(headers,'th',label).scope='col';
            const metrics=comparison.createTBody();
            for(const [key,label,type] of [['leads','Qualificados'],['delivered','Com proposta'],['converted','Viraram venda'],['total','Valor vendido','money'],['offerRate','Lead → proposta','rate'],['winRate','Proposta → venda','rate']]){
              const tr=metrics.insertRow();line(tr,'th',label).scope='row';
              const fmt=v=>type==='money'?brl(v):number(v)+(type==='rate'?'%':'');
              for(const stats of [old,now])line(tr,'td',stats[key]==null?'—':fmt(stats[key]));
              const diff=old[key]==null||now[key]==null?null:now[key]-old[key];
              const delta=line(tr,'td',diff===null?'—':(diff>0?'+':diff<0?'−':'')+(type==='rate'?number(Math.abs(diff))+' pp':fmt(Math.abs(diff))));
              if(diff)delta.className=diff>0?'sales-gain':'sales-loss';
            }
            if(now.leads){
              if(now.withoutDelivery.length){
                const gap=line(card,'details','');gap.className='funnel-lead-gap';
                line(gap,'summary',now.withoutDelivery.length+' sem proposta entregue');
                for(const lead of now.withoutDelivery){
                  const group=line(gap,'div','');group.className='gap-lead';
                  const name=lead.name||lead.reference,route=lead.quoteHandoff;
                  if(route){
                    const panel=line(group,'details','');panel.className='quote-handoff';
                    const toggle=line(panel,'summary','');line(toggle,'b',name);line(toggle,'small','Acompanhar orçamento');
                    const info=line(panel,'div','');info.className='quote-progress';
                    line(info,'strong',route.acceptedAt?'Orçamento assumiu':'Aguardando confirmação do Orçamento');
                    const steps=line(info,'ol','');
                    if(route.routedAt)line(steps,'li',route.routedAt+' · Captação encaminhou o pedido.');
                    if(route.acceptedAt)line(steps,'li',route.acceptedAt+' · Orçamento assumiu o atendimento.');
                    line(info,'small','Etapa atual');line(info,'p',route.stage||'Etapa sem registro.');
                    line(info,'small','Próxima ação · '+(route.owner||'Responsável ainda não definido'));
                    line(info,'p',route.nextAction||'Próxima ação ainda não registrada.');
                  }else line(group,'strong',name);
                  const messages=lead.conversation?.messages||[],last=messages.at(-1);
                  if(last){
                    const speaker=m=>m.sender==='dot'?'Dot de Captação':m.sender==='lead'?name:'Equipe';
                    line(group,'small','Última mensagem · '+speaker(last));
                    line(group,'p',last.text);
                    if(messages.length>1){
                      const thread=line(group,'details','');line(thread,'summary','Ver conversa de '+name);
                      for(const m of messages){
                        const msg=line(thread,'div','');line(msg,'small',speaker(m));line(msg,'p',m.text);
                      }
                    }
                  }else{
                    line(group,'p','Sem conversa registrada.');
                    if(lead.action)line(group,'small','Última atividade: '+lead.action);
                  }
                }
              }
              const loss=[];
              if(now.waiting)loss.push(now.waiting+' com proposta e sem venda');
              if(now.waiting===null&&now.delivered)loss.push('pagamentos sem dados');
              if(loss.length||!now.withoutDelivery.length)
                line(card,'p',loss.length?loss.join(' · '):'Todos os leads receberam proposta e viraram venda.').className='funnel-gap';
            }
          }
          const drill=line(box,'details','');line(drill,'summary','Consultar leads por conta');drill.append(table);
        }
        let expanded=null;
        for(const entry of ranking){
          const row=metric(entry.name,'',entry.values,revenue);
          if(model!=='capture')continue;
          const heading=row.cells[0].firstElementChild;
          const trigger=document.createElement('button');trigger.type='button';
          trigger.className='impact-account-toggle';trigger.textContent=entry.name;
          trigger.setAttribute('aria-expanded','false');heading.replaceWith(trigger);
          row.className='impact-selectable';
          row.onclick=()=>{
            const closeOnly=expanded?.trigger===trigger;
            if(expanded){
              expanded.trigger.setAttribute('aria-expanded','false');
              expanded.trigger.removeAttribute('aria-controls');
              expanded.detail.remove();expanded=null;
            }
            if(closeOnly)return;
            const detail=document.createElement('tr');detail.id='impact-lead-records';
            row.after(detail);const cell=detail.insertCell();cell.colSpan=3;
            entry.feeds.forEach((feed,i)=>{
              const group=line(cell,'div','');group.className='impact-lead-month';
              line(group,'strong',labels[i]+(feed?' · '+feed.length+(feed.length===1?' lead':' leads'):''));
              if(!feed?.length){line(group,'p',feed?'Nenhum lead qualificado.':'Sem dados para este mês.');return}
              const list=line(group,'ul','');
              for(const item of feed){
                const lead=line(list,'li',''),name=item.name||item.reference;
                const context=[item.name?item.reference:'',item.action].filter(Boolean).join(' · ');
                const messages=item.conversation?.messages;
                if(!Array.isArray(messages)||!messages.length){
                  line(lead,'b',name);line(lead,'small',context);continue;
                }
                const thread=line(lead,'details','');thread.className='impact-transcript';
                const summary=line(thread,'summary','');line(summary,'b',name);line(summary,'small',context);
                const transcript=line(thread,'div','');transcript.className='impact-messages';
                line(transcript,'strong','Conversa com o Dot de Captação');
                let marked=false;
                for(const message of messages){
                  const bubble=line(transcript,'div',''),fromDot=message.sender==='dot';
                  bubble.className=fromDot?'impact-dot-message':'impact-contact-message';
                  line(bubble,'small',fromDot?'Dot de Captação':name);
                  line(bubble,'p',message.text);
                  if(!fromDot&&message.id&&message.id===item.qualifiedMessageId){
                    marked=true;bubble.classList.add('impact-qualified');
                    line(bubble,'strong','Mensagem que qualificou o lead');
                  }
                }
                if(!marked)line(transcript,'small','Mensagem de qualificação sem vínculo registrado.');
                const proposal=item.proposal;
                if(proposal?.reference){
                  const follow=line(thread,'section','');follow.className='lead-followup';
                  line(follow,'h4','Do orçamento à venda');
                  line(follow,'small',proposal.reference+' · '+proposal.description);
                  const steps=line(follow,'ol','');
                  function step(title,detail){
                    const event=line(steps,'li','');line(event,'b',title);line(event,'span',detail);
                  }
                  if(proposal.handoff)step('Orçamento assumiu',proposal.handoff);
                  if(proposal.sent)step('Proposta enviada',proposal.sent+' · '+brl(proposal.amount));
                  step(proposal.delivered?'Entrega confirmada':'Entrega sem confirmação',proposal.delivered||'Aguardando confirmação do WhatsApp.');
                  if(proposal.reply)step('Resposta de '+name,proposal.reply);
                  const orders=new Map();
                  for(const period of Object.values(entry.history)){
                    for(const sale of period.sales||[]){
                      if(sale.lead===item.reference&&sale.proposal===proposal.reference)orders.set(sale.reference,sale);
                    }
                  }
                  if(!orders.size)step('Venda sem confirmação','Nenhum pedido pago vinculado à proposta.');
                  for(const sale of orders.values())step('Venda confirmada',sale.reference+' · '+brl(sale.amount)+' pagos');
                }

              }
            });
            trigger.setAttribute('aria-expanded','true');trigger.setAttribute('aria-controls',detail.id);
            expanded={trigger,detail};
          };
        }
        if(!ranking.length)line(box,'p','Nenhuma conta cadastrada.');
      }else for(const [key,title,label,source] of definitions){
        const feeds=feedsFor(history,keys,key);
        metric(title,label,feeds.map(feed=>feed?.length??null));
        if(key==='sales')metric(title,'Valor vendido',feeds.map(amount),true);
        const group=line(records,'details','');line(group,'summary','Registros de '+title);
        line(group,'p',source);
        feeds.forEach((feed,index)=>{
          line(group,'strong',labels[index]);
          if(!feed?.length)line(group,'p',feed?'Nenhum resultado registrado.':'Sem dados.');
          else for(const item of feed)line(group,'p',item.reference+' · '+item.action);
        });
      }
      line(box,'p',(month.value===current?'Mês atual até hoje. ':'')+'O traço indica ausência de dados.').className='impact-note';
      box.append(records);
    }
    for(const button of modes)button.onclick=()=>{
      for(const option of modes)option.setAttribute('aria-pressed',String(option===button));
      draw();
    };
    dot.onchange=account.onchange=month.onchange=draw;draw();
  }
  function financeView(rows,environment){
    showImpact(rows);setupBoost(rows);
    showModelSales(rows);
    const active=rows.filter(a=>a.contract?.status==='authorized');
    const mrr=active.reduce((sum,a)=>sum+a.contract.amount,0);
    const pending=rows.filter(a=>a.contract?.status==='pending');
    const firstPayments=pending.filter(a=>a.contract.awaitingFirstPayment).length;
    const pendingBreakdown=(pending.length-firstPayments)+' aguardando autorização · '+firstPayments+' aguardando o primeiro pagamento';
    el('fin-env').textContent=environment==='sandbox'?'Homologação':'Produção';
    el('fin-mrr').textContent=brl(mrr);el('fin-arr').textContent=brl(12*mrr);
    el('fin-base').textContent=active.length+' de '+rows.length+' contas com assinatura autorizada.';
    el('fin-potential').textContent=pending.length?pendingBreakdown+'. Com a ativação dessas assinaturas, a receita mensal pode crescer '+brl(pending.reduce((sum,a)=>sum+a.contract.amount,0))+'.':'Nenhuma assinatura aguarda autorização ou primeiro pagamento.';
    const project=()=>{el('fin-projection').textContent=brl(mrr*Number(el('fin-horizon').value))+' em mensalidades, mantendo os contratos e valores atuais.'};
    el('fin-horizon').onchange=project;project();
    const list=el('fin-list');list.replaceChildren();
    const ordered=rows.map(a=>({a,info:instruction(a)})).sort((x,y)=>x.info[0]-y.info[0]);
    const alerts=ordered.filter(row=>row.info[0]===0).length;
    el('fin-actions').textContent=ordered.length?alerts+' para revisar · '+pendingBreakdown:'Nenhuma conta cadastrada.';
    for(const {a,info} of ordered){
      const card=document.createElement('details'),head=document.createElement('summary');
      card.dataset.priority=info[0];card.append(head);line(head,'strong',a.company||a.email||a.id);line(head,'small',info[1]);
      const invoice=a.financial?.invoice;
      line(card,'p',a.contract?'Mensalidade de '+brl(a.contract.amount):'Ainda sem mensalidade contratada.');
      line(card,'p',invoice?'Última cobrança · '+(invoiceStates[invoice.status]||invoice.status)+' · '+String(invoice.date||'').split('-').reverse().join('/')+(Number.isFinite(invoice.amount)?' · '+brl(invoice.amount):''):'Ainda sem cobrança registrada.');
      line(card,'p',info[2]);list.append(card);
    }
    const ranking=el('fin-ranking');ranking.replaceChildren();
    const seats=[...active].sort((a,b)=>b.contract.seats-a.contract.seats);
    line(ranking,'h3','Agentes contratados por conta');
    for(const a of seats)line(ranking,'p',(a.company||a.email||a.id)+' · '+a.contract.seats);
    if(!seats.length)line(ranking,'p','Ainda sem contratos autorizados.');
    const counts=new Map();
    for(const a of active)for(const name of a.financial?.models||[])counts.set(name,(counts.get(name)||0)+1);
    line(ranking,'h3','Modelos licenciados em contas autorizadas');
    for(const [name,total] of [...counts].sort((a,b)=>b[1]-a[1]))line(ranking,'p',name+' · '+total);
    if(!counts.size)line(ranking,'p','Ainda sem modelos licenciados registrados.');
  }
  async function loadFinance(){
    const button=el('fin-refresh');if(button.disabled)return;
    button.disabled=true;el('fin-status').textContent='Consultando contratos…';
    try{
      const rows=new Map();let start=0,page;
      do{
        page=await api('overview&finance=1&offset='+start);
        if(page.more&&!page.accounts.length)throw Error('Consulta incompleta. Atualize o financeiro.');
        for(const a of page.accounts)rows.set(a.id,a);
        start+=page.accounts.length;
      }while(page.more);
      financeView([...rows.values()],page.environment);el('fin-status').textContent='';
    }catch(error){if(!denial(error))el('fin-status').textContent='Não foi possível atualizar. '+error.message}
    finally{button.disabled=false}
  }
  el('fin-refresh').onclick=loadFinance;
  el('team-mail-check').onclick=async event=>{
    const button=event.currentTarget,output=el('team-mail-result');
    button.disabled=true;output.textContent='Verificando a conexão SMTP…';
    try{
      const result=await api('verify-team-mail',{});
      if(!result.enabled){output.textContent='Os avisos de atendimento por e-mail estão desativados.';return}
      if(!result.configured){output.textContent='Confira a configuração na Vercel: '+result.missing.join(', ')+'.';return}
      const label={verified:'Conexão autenticada com a Hostinger. Teste concluído sem envio de e-mail.',
        rejected:'A Hostinger recusou a autenticação. Confira a senha da caixa de e-mail.',
        unavailable:'Não foi possível estabelecer a conexão SMTP. Tente novamente.'};
      output.textContent=label[result.authentication];
    }catch(error){output.textContent=error.message}
    finally{button.disabled=false}
  };
  nav.addEventListener('click',e=>{
    if(e.target.closest('a')){
      menu.setAttribute('aria-expanded','false');
      el('page-title').focus({preventScroll:true});
    }
  });
  addEventListener('hashchange',selectPage);
  addEventListener('pagehide',()=>showWorkspace(false));
  addEventListener('pageshow',event=>{if(event.persisted)location.reload()});
  async function api(action,body){
    try{
      const token=await AtendaAuth.access();
      const res=await fetch('/api/admin?action='+action,{method:body?'POST':'GET',cache:'no-store',
        signal:action==='access'?AbortSignal.timeout(15000):undefined,
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
      const data=await res.json();
      if(!res.ok)throw Object.assign(Error(data.error||'Falha ao consultar a administração.'),{status:res.status});
      return data;
    }catch(error){
      const channelDenied=error.status===403&&action==='channel';
      if(action!=='access'&&!channelDenied)denial(error);
      throw error;
    }
  }
  function denial(e){
    if(e.status===401){showWorkspace(false);location.replace('/login?next=admin');return true}
    if(e.status===403){showWorkspace(false);el('access').textContent=e.message;return true}return false;
  }
  function editAccountBenefit(account,position){
    const dialog=document.createElement('dialog');
    dialog.className='account-benefit';
    dialog.innerHTML=`<form><h2>Benefício da conta</h2><p data-account></p>
      <label>Tipo <select name="kind"><option value="discount">Desconto na assinatura</option><option value="bonus">Bônus na primeira mensalidade</option><option value="exemption">Isenção temporária do Dot</option></select></label>
      <label data-unit>Formato <select name="unit"><option value="percent">Percentual (%)</option><option value="amount">Valor em reais (R$)</option></select></label>
      <label data-value>Valor <input name="amount" type="number" min="0.01" step="0.01" required></label>
      <label data-cycles>Mensalidades com desconto <input name="cycles" type="number" min="1" step="1" value="1" required></label>
      <label>Válido até <input name="until" type="date" required></label>
      <p data-help></p><output role="status"></output>
      <div class="actions"><button type="submit" disabled>Salvar benefício</button><button type="button" class="light" data-revoke hidden>Revogar</button><button type="button" class="light" data-close>Fechar</button></div></form>`;
    const form=dialog.querySelector('form'),fields=form.elements,out=form.querySelector('output');
    const submit=form.querySelector('[type=submit]'),revoke=form.querySelector('[data-revoke]');
    let revision='';
    form.querySelector('[data-account]').textContent=account.email||account.company||account.id;
    const adjust=()=>{
      const {kind,unit}=fields,discount=kind.value==='discount',exempt=kind.value==='exemption';
      form.querySelector('[data-unit]').hidden=unit.disabled=!discount;
      form.querySelector('[data-value]').hidden=fields.amount.disabled=exempt;
      form.querySelector('[data-cycles]').hidden=fields.cycles.disabled=!discount;
      const percent=discount&&unit.value==='percent';
      fields.amount.step=percent?'1':'0.01';
      fields.amount.min=percent?'1':'0.01';
      fields.amount.max=percent?'99':'';
      form.querySelector('[data-help]').textContent=exempt?
        'Libera o uso do Dot até a data escolhida, sem contratar ou gerar cobrança.':
        'Vale para uma contratação iniciada até essa data. A cobrança volta ao preço normal ao fim do benefício.';
    };
    const update=async payload=>{
      submit.disabled=revoke.disabled=true;
      try{
        await api('benefit',{account:account.id,revision,...payload});
        dialog.close();await accounts(position);
      }catch(error){out.textContent=error.message;submit.disabled=revoke.disabled=false}
    };
    form.onchange=adjust;
    form.onsubmit=event=>{
      event.preventDefault();
      const {kind,unit,amount,until,cycles}=fields;
      const data={kind:kind.value,until:until.value};
      if(kind.value!=='exemption'){
        data.unit=kind.value==='bonus'?'amount':unit.value;
        data.value=data.unit==='amount'?Math.round(amount.valueAsNumber*100):amount.valueAsNumber;
        data.cycles=kind.value==='bonus'?1:cycles.valueAsNumber;
      }
      update({op:'save',...data});
    };
    revoke.onclick=()=>{
      if(confirm('Revogar o benefício desta conta? Contratações já iniciadas mantêm os termos aceitos.'))update({op:'revoke'});
    };
    form.querySelector('[data-close]').onclick=()=>dialog.close();
    dialog.onclose=()=>dialog.remove();
    document.body.append(dialog);dialog.showModal();adjust();
    out.textContent='Consultando benefício…';
    api('benefit&account='+encodeURIComponent(account.id)).then(result=>{
      if(!dialog.open)return;
      revision=result.revision;
      const saved=result.benefit;
      if(saved){
        fields.kind.value=saved.kind;fields.until.value=saved.until;
        if(saved.unit)fields.unit.value=saved.unit;
        if(saved.value)fields.amount.value=saved.unit==='amount'?(saved.value/100).toFixed(2):saved.value;
        if(saved.cycles)fields.cycles.value=saved.cycles;
      }
      revoke.hidden=!saved;submit.disabled=false;out.textContent='';adjust();
    }).catch(error=>{if(dialog.open)out.textContent=error.message});
  }
  async function accounts(position){
    try{
      const d=await api('overview&offset='+position);offset=d.offset;
      el('account-message').textContent='';
      el('count').textContent=d.total+' '+(d.total===1?'conta':'contas');
      el('m-accounts').textContent=d.total;
      el('overview-billing').textContent=d.environment==='sandbox'?'Homologação':d.billing?.stripe?'Stripe configurado':'Aguardando credenciais';
      for(const metric of ['leads','team','tasks'])el('m-'+metric).textContent=d.metrics?.[metric]??'—';
      el('billing-mode').textContent=d.environment==='sandbox'?'Homologação. Os meios de pagamento abaixo usam a configuração de testes.':'Produção. Os meios abaixo dependem do credenciamento da loja.';
      el('pix-state').textContent='Meios de pagamento conforme habilitação na Stripe';
      el('card-state').textContent='Checkout Stripe · '+(d.billing?.stripe?'Configurado':'Aguardando configuração');
      el('billing-env').textContent=d.environment==='sandbox'?'Assinaturas em homologação.':'Assinaturas em produção.';
      el('mail-state').textContent=d.mailConfigured?'Credenciais do remetente preenchidas.':'Configuração SMTP do remetente incompleta.';
      const rows=el('accounts');rows.replaceChildren();
      for(const a of d.accounts){
        const card=document.createElement('li'),s=a.contract;
        const identity=document.createElement('div'),name=document.createElement('strong');
        const label=a.company||a.email||a.id;
        name.textContent=label;
        const mark=document.createElement('span');mark.className='account-mark';mark.setAttribute('aria-hidden','true');
        mark.textContent=Array.from(label.trim())[0]?.toLocaleUpperCase('pt-BR')||'•';
        identity.className='account-identity';identity.append(mark,name);
        if(a.company&&a.email){const email=document.createElement('small');email.textContent=a.email;identity.append(email)}
        const fields=document.createElement('dl');
        function detail(title,value,state){
          const group=document.createElement('div'),term=document.createElement('dt'),text=document.createElement('dd');
          term.textContent=title;text.textContent=value;
          if(state)text.dataset.state=state;
          group.append(term,text);fields.append(group);
        }
        detail('Cadastro',a.confirmed==null?'Conta do portal':a.confirmed?'Confirmado':'Aguardando confirmação');
        detail('Assinatura',contractLabel(s),s?.status||'none');
        detail('Mensalidade',s?(s.amount/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):'—');
        if(s)detail('Agentes no plano',String(s.seats));
        card.append(identity,fields);rows.append(card);
        if(a.email){
          const benefit=document.createElement('button');
          benefit.type='button';benefit.className='light';benefit.textContent='Gerenciar benefício';
          benefit.onclick=()=>editAccountBenefit(a,position);
          card.append(benefit);
        }
        for(const dot of a.capture||[]){
          const premium=document.createElement('button');premium.type='button';
          premium.textContent=dot.name+' · '+(dot.status==='approved'?'Suspender captação':'Liberar captação');
          premium.onclick=async()=>{
            const grant=dot.status!=='approved';
            if(!confirm((grant?'Liberar':'Suspender')+' captação para '+(a.email||a.id)+'?'))return;
            premium.disabled=true;
            try{await api('capture',{account:a.id,agent:dot.agent,mode:grant?'grant':'revoke'});await accounts(position)}
            catch(error){el('account-message').textContent=error.message;premium.disabled=false}
          };
          card.append(premium);
        }
      }
      el('accounts-empty').hidden=d.accounts.length>0;
      el('previous').hidden=!offset;el('next').hidden=!d.more;return true;
    }catch(e){
      if(authorized){
        el('account-message').textContent=e.message;
        if(!el('count').textContent){
          el('overview-billing').textContent='Consulta indisponível';
          el('billing-mode').textContent=e.message;
        }
      }
      return false;
    }
  }
  async function sync(op){
    if(busy)return;busy=true;clearTimeout(timer);
    for(const id of ['connect','toggle','refresh','finance-toggle'])el(id).disabled=true;
    try{
      channel=await api('channel',op?{op}:undefined);
      el('state').textContent=(states[channel.state]||'Indisponível')+(channel.state==='connected'&&!channel.enabled?' · Pausado':'');
      el('overview-wa').textContent=el('state').textContent;
      el('finance-state').textContent=channel.finance?(channel.state==='connected'&&channel.enabled?'Ativo':'Habilitado · aguardando suporte ativo'):'Desativado';
      el('finance-toggle').hidden=typeof channel.finance!=='boolean';
      el('finance-toggle').textContent=channel.finance?'Pausar assessor financeiro':'Ativar assessor financeiro';
      el('connect').hidden=channel.state==='connected'||channel.state==='pairing';
      el('toggle').hidden=channel.state!=='connected';el('toggle').textContent=channel.enabled?'Pausar automação':'Retomar automação';
      el('number').textContent=channel.number?'Número conectado: +'+channel.number.replace(/^\+/,''):'';
      const qr=channel.state==='pairing'&&/^data:image\/png;base64,/.test(channel.qr);
      el('pair').hidden=!qr;if(qr)el('qr').src=channel.qr;else el('qr').removeAttribute('src');
      el('activity').replaceChildren(...(channel.activity||[]).map(ev=>{
        const li=document.createElement('li');li.textContent=new Date(ev.created).toLocaleString('pt-BR')+' · '+(events[ev.kind]||'Mensagem')+' · '+(ev.state==='sent'?'Enviada':'Envio sem confirmação');return li;
      }));
      if(!channel.activity?.length){const li=document.createElement('li');li.textContent='Nenhum envio registrado.';el('activity').append(li)}
      el('channel-message').textContent=channel.issue||'';
    }catch(e){
      if(!authorized)return;
      const accessDenied=e.status===403;
      channel={};
      el('overview-wa').textContent=el('state').textContent=accessDenied?'Acesso ao canal restrito':'Conector indisponível';
      for(const id of ['connect','toggle','finance-toggle','pair'])el(id).hidden=true;
      el('qr').removeAttribute('src');
      el('number').textContent='';
      el('finance-state').textContent='Indisponível';
      el('activity').replaceChildren();
      el('channel-message').textContent=accessDenied?'O WhatsApp do suporte está restrito à conta vinculada ao canal.':e.message;
    }
    finally{busy=false;for(const id of ['connect','toggle','refresh','finance-toggle'])el(id).disabled=false;
      if(!el('workspace').hidden)timer=setTimeout(()=>sync(),['pairing','waiting'].includes(channel.state)?4000:45000)}
  }
  el('connect').onclick=()=>sync('connect');el('toggle').onclick=()=>sync(channel.enabled?'pause':'resume');el('refresh').onclick=()=>sync();
  el('finance-toggle').onclick=()=>sync(channel.finance?'finance-off':'finance-on');
  el('previous').onclick=()=>accounts(Math.max(0,offset-25));el('next').onclick=()=>accounts(offset+25);el('reload').onclick=()=>accounts(offset);
  const keyState=d=>{el('overview-luna').textContent=el('key-state').textContent=d.configured?'Chave configurada':'Aguardando chave'};
  el('key-form').onsubmit=async event=>{
    event.preventDefault();
    const field=el('luna-key'),button=event.submitter||el('key-form').querySelector('button');
    if(button.disabled)return;
    button.disabled=true;el('key-message').textContent='Testando o Luna…';
    try{const request=api('luna',{key:field.value.trim()});field.value='';keyState(await request);el('key-message').textContent='O Luna respondeu. Chave salva.'}
    catch(e){if(authorized)el('key-message').textContent=e.message}
    finally{button.disabled=false}
  };
  el('retry-access').onclick=()=>location.reload();
  try{
    if(!await AtendaAuth.restore()){location.replace('/login?next=admin');return}
    const access=await api('access');
    if(access.admin!==true)throw Error('A administração não confirmou o acesso.');
  }catch(e){
    if(!denial(e)){
      el('access').textContent=e.name==='TimeoutError'?'A verificação de acesso demorou. Tente novamente.':e.message;
      el('retry-access').hidden=false;
    }
    return;
  }
  showWorkspace(true);selectPage();el('access').textContent='';
  api('luna').then(d=>{keyState(d);if(authorized&&location.hash==='#luna')el('luna-key').focus()})
    .catch(e=>{if(authorized){el('key-state').textContent='Indisponível';el('key-message').textContent=e.message}});
  accounts(0);
  sync();
})();

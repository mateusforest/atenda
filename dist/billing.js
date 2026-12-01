const billingMoney=cents=>(cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const billingDate=seconds=>new Date(seconds*1000).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});
const billingStates={creating:'Preparando contratação',pending:'Aguardando autorização',authorized:'Recorrência autorizada',canceled:'Cancelada',expired:'Expirada',rejected:'Recusada',review:'Em conferência'};
const invoiceStates={ATIVA:'Agendada',CRIADA:'Criada',CONCLUIDA:'Paga',REJEITADA:'Recusada',EXPIRADA:'Expirada',CANCELADA:'Cancelada',missed:'Prazo de agendamento encerrado',AUTHORISED:'Autorizada',CAPTURED:'Capturada',CANCELLED:'Cancelada',REFUNDED:'Estornada',REFUSED:'Recusada'};
class AtendaPlans extends HTMLElement {
  connectedCallback(){
    this.innerHTML=`<section class="plan-grid" aria-label="Plano e adicional da conta Empresa">
      <article class="plan-card plan-card-company"><h2>Empresa</h2><strong>R$ 490/mês</strong><p>Inclui 1 Dot padrão de atendimento, 1 WhatsApp e planejamento de campanhas.</p><p><b>R$ 190/mês</b> por Dot padrão adicional.</p><details><summary>Franquia mensal</summary><small>3.000 respostas, 300 minutos de áudio e 1.000 automações. Cada Dot extra soma 1.000 respostas, 100 minutos e 300 automações.</small></details></article>
      <article class="plan-card"><h2>Adicional da Empresa</h2><strong>Captação Ativa</strong><p><b>+ R$ 390/mês</b> com Dot dedicado, uma campanha ativa e até 300 contatos autorizados por mês.</p></article>
    </section>`;
  }
}
customElements.define('atenda-plans',AtendaPlans);
let stripeScript;
function loadStripe(){
  if(window.Stripe)return Promise.resolve();
  if(!stripeScript)stripeScript=new Promise((resolve,reject)=>{
    const tag=document.createElement('script');tag.src='https://js.stripe.com/endive/stripe.js';
    tag.onload=resolve;tag.onerror=()=>{tag.remove();stripeScript=null;reject(Error('Falha ao carregar o pagamento seguro. Tente novamente.'))};
    document.head.append(tag);
  });
  return stripeScript;
}
class AtendaSubscription extends HTMLElement {
  async connectedCallback(){
    this.className='card stack pane';
    this.innerHTML='<div class="stack" data-billing></div><output role="status">Consultando assinatura…</output>';
    this.content=this.querySelector('[data-billing]');this.output=this.querySelector('output');
    try{this.guest=!await AtendaAuth.restore()}catch(e){this.output.textContent=e.message;return}
    if(!this.isConnected)return;
    this.onReturn=event=>{if(event.persisted)this.run()};
    window.addEventListener('pageshow',this.onReturn);
    this.run();
  }
  disconnectedCallback(){window.removeEventListener('pageshow',this.onReturn);this.checkout?.destroy()}
  async run(payload){
    if(this.busy)return;this.busy=true;
    this.content.inert=true;
    this.output.textContent=payload?.op==='start'||payload?.op==='open'?'Abrindo o pagamento seguro…':'Consultando assinatura…';
    try{
      const headers={'Content-Type':'application/json'};
      if(!this.guest)headers.Authorization='Bearer '+await AtendaAuth.access();
      const res=await fetch(this.guest?'/api/billing?action=options':'/api/billing',{method:payload?'POST':'GET',cache:'no-store',headers,body:payload?JSON.stringify(payload):undefined});
      if(res.status===401)throw Object.assign(Error('Entre para consultar sua assinatura.'),{status:401});
      const result=await res.json();
      if(!res.ok)throw Error(result.error||'Cobrança indisponível.');
      if(!this.isConnected)return;
      this.output.textContent='';
      if(result.invoiceUrl){location.assign(result.invoiceUrl);return}
      if(result.reduction){this.showReduction(payload.id,result.reduction);return}
      if(result.reduced){
        this.busy=false;await this.run();
        const message=result.undo?'Redução desfeita.':'Redução confirmada.';
        if(!this.output.textContent)this.output.textContent=message+(Number.isInteger(result.nextAmount)?' Próxima fatura prevista pela Stripe: '+billingMoney(result.nextAmount)+'.':'');
        return;
      }
      await this.show(result);
      if(payload?.op==='resume'&&result.subscription?.status==='authorized'&&!result.subscription.cancelAt)this.output.textContent='Cancelamento desfeito. Sua assinatura continua ativa.';
    }catch(e){
      if(!this.guest&&!payload&&(e.status===401||!AtendaAuth.session)){
        AtendaAuth.clear();this.guest=true;this.busy=false;return await this.run();
      }
      if(payload?.op==='start'&&this.isConnected){
        // The portal may have saved the contract before Stripe rejected or timed out.
        this.busy=false;await this.run();
      }
      this.output.textContent=e.message;
      this.output.setAttribute('tabindex','-1');this.output.focus();
      if(!this.querySelector('[data-reload]')){
        const retry=document.createElement('button');retry.type='button';retry.className='link';retry.dataset.reload='';retry.textContent='Consultar assinatura';retry.onclick=()=>this.run();this.content.append(retry);
      }
    }finally{this.busy=false;this.content.inert=false}
  }
  showReduction(contract,q){
    const undo=q.kind==='undo';
    this.content.innerHTML='<section class="payment stack"><h2>Reduzir na renovação</h2><p data-term></p><strong data-total></strong><span data-renewal></span><span data-mode></span><button type="button" class="btn" data-confirm>Confirmar redução na renovação</button><button type="button" class="btn light" data-back>Voltar à assinatura</button></section>';
    this.content.querySelector('[data-term]').textContent=q.name?q.name+' continua disponível até a renovação. Nessa data, volta para rascunho.':'A vaga continua disponível para uso até a renovação.';
    if(undo){
      this.content.querySelector('h2').textContent='Desfazer redução';
      this.content.querySelector('[data-term]').textContent=q.name?q.name+' continuará no plano após a renovação.':'A vaga continuará no plano após a renovação.';
      this.content.querySelector('[data-confirm]').textContent='Confirmar e manter a vaga';
    }
    this.content.querySelector('[data-total]').textContent=q.target+(q.target===1?' agente':' agentes')+' · '+billingMoney(q.monthly)+' por mês';
    this.content.querySelector('[data-renewal]').textContent='Hoje: '+billingMoney(q.due)+' · Próxima cobrança em '+new Date(q.renewal*1000).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'});
    this.content.querySelector('[data-mode]').textContent=q.environment==='sandbox'?'Ambiente de homologação':'';
    this.content.querySelector('[data-confirm]').onclick=()=>this.run({op:undo?'undo-confirm':'reduce-confirm',id:contract,offer:q.id,term:q.term});
    this.content.querySelector('[data-back]').onclick=()=>this.run();
  }
  confirmEnd(s){
    this.content.innerHTML='<section class="payment stack"><h2>Cancelar a assinatura inteira?</h2><p data-access></p><strong>Próxima mensalidade: R$ 0,00</strong><button type="button" class="btn" data-confirm>Confirmar cancelamento no fim do ciclo</button><button type="button" class="btn light" data-back>Voltar à assinatura</button></section>';
    const heading=this.content.querySelector('h2');heading.tabIndex=-1;heading.focus();
    this.content.querySelector('[data-access]').textContent='Seu plano continua disponível até '+billingDate(s.renewal)+' (horário de Brasília).';
    this.content.querySelector('[data-confirm]').onclick=()=>this.run({op:'cancel',id:s.id,confirmed:true});
    this.content.querySelector('[data-back]').onclick=()=>this.run();
  }
  confirmResume(s){
    this.content.innerHTML='<section class="payment stack"><h2>Manter sua assinatura?</h2><p data-renewal></p><strong>Sem cobrança hoje</strong><button type="button" class="btn" data-confirm>Confirmar e manter assinatura</button><button type="button" class="btn light" data-back>Voltar sem alterar</button></section>';
    const heading=this.content.querySelector('h2');heading.tabIndex=-1;heading.focus();
    this.content.querySelector('[data-renewal]').textContent='A mensalidade de '+billingMoney(s.amount)+' volta na renovação em '+billingDate(s.renewal)+' (horário de Brasília).';
    this.content.querySelector('[data-confirm]').onclick=()=>this.run({op:'resume',id:s.id,offer:s.resumeOffer,confirmed:true});
    this.content.querySelector('[data-back]').onclick=()=>this.run();
  }
  async show({accountType,subscription:s,config,basePrice,extraPrice,capturePrice=39000,stripeCheckout,capacity,configuredSeats,benefit,captureBenefit}){
    this.checkout?.destroy();this.checkout=null;
    this.content.replaceChildren();
    const personal=accountType==='personal';
    const heading=this.closest('main')?.querySelector('h1');
    if(heading)heading.textContent=personal?'Assinatura pessoal':'Assinatura empresarial';
    if(!personal)this.content.append(document.createElement('atenda-plans'));
    const add=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;this.content.append(el);return el};
    const button=(text,fn)=>{const b=add('button',text);b.type='button';b.className='btn light';b.onclick=fn;return b};
    if(config.environment==='sandbox'&&(config.stripe))add('p','Ambiente de homologação');
    if(benefit?.kind==='exemption'){
      const box=add('section','');box.className='summary subscription-summary';
      const title=document.createElement('h2');title.textContent='Isenção temporária';
      const description=document.createElement('p');
      description.textContent='Use o Dot sem mensalidade até '+benefit.until.split('-').reverse().join('/')+'.';
      const link=document.createElement('a');link.className='btn';link.href=personal?'/portal':'/portal#agentes';link.textContent=personal?'Abrir meu portal':'Abrir meus Dots';
      box.append(title,description,link);
      return;
    }
    if(s?.method==='stripe'&&s.status==='expired'&&!s.invoices?.some(i=>i.status==='CAPTURED'))s=null;
    if(s){
      const summary=add('section','');summary.className='summary subscription-summary';
      const state=document.createElement('h2');state.textContent=s.status==='authorized'?'Assinatura ativa':billingStates[s.status]||'Em conferência';
      const amount=document.createElement('strong');amount.textContent=billingMoney(s.amount)+' por mês';
      const seats=document.createElement('p');seats.textContent=personal?'Plano Pessoal com Dot':s.seats+(s.seats===1?' agente incluído':' agentes no plano')+' · 1 número de WhatsApp';
      const plan=document.createElement('small');plan.className='plan-label';plan.textContent='Plano mensal';
      summary.append(plan,state,amount,seats);
      if(s.capture){
        const note=document.createElement('p');note.textContent='Inclui Captação Ativa com 1 Dot dedicado.';summary.append(note);
      }
      if(!personal&&s.status==='authorized'&&!s.cancelAt){
        const link=document.createElement('a');link.className='btn light';link.href='/portal?adicional=captacao#agentes';
        link.textContent=s.capture?'Configurar Captação Ativa':'Adicionar Captação Ativa';summary.append(link);
      }
      if(s.benefit&&['creating','pending'].includes(s.status)){
        const note=document.createElement('p');
        note.textContent=billingMoney(s.benefit.total)+' por '+(s.benefit.cycles===1?'1 mensalidade':s.benefit.cycles+' mensalidades')+' com o benefício.';
        summary.append(note);
      }
      if(!personal&&s.status==='authorized'&&Number.isInteger(configuredSeats)){
        const team=document.createElement('small');team.textContent='Equipe: '+configuredSeats+' Dots padrão configurados.';
        summary.append(team);
      }
      if(s.awaitingFirstPayment)state.textContent='Aguardando o primeiro pagamento';
      if(s.cancelAt){
        state.textContent='Cancelamento agendado';
        amount.textContent='Próxima mensalidade: R$ 0,00';
        seats.textContent='Seu plano continua disponível até '+billingDate(s.cancelAt)+' (horário de Brasília).';
        if(s.resumeOffer&&s.cancelAt>Date.now()/1000)summary.append(button('Desfazer cancelamento',()=>this.confirmResume(s)));
      }else if(s.status==='canceled'&&s.endedAt){
        state.textContent='Assinatura encerrada';amount.textContent='Sem próxima mensalidade';
        seats.textContent='Assinatura encerrada em '+billingDate(s.endedAt)+' (horário de Brasília).';
      }
      if(s.overdue){
        if(!s.cancelAt)state.textContent='Mensalidade pendente';
        const balance=add('p','A renovação de '+billingMoney(s.overdue.amount)+' está em aberto.'+(personal?'':' Os agentes ativos continuam atendendo enquanto a assinatura está em recuperação.'));
        summary.append(balance);
        add('p','Na página segura da Stripe, escolha o novo cartão e confirme o pagamento desta fatura. O cartão usado ficará salvo para as próximas mensalidades.');
        button('Atualizar cartão e pagar fatura',()=>this.run({op:'recover-card',id:s.id,invoice:s.overdue.invoice}));
        if(s.overdue.nextAttempt)add('p','Próxima tentativa prevista pela Stripe em '+billingDate(s.overdue.nextAttempt)+' (horário de Brasília).');
      }
      if(!s.cancelAt&&capacity?.ending?.length){
        const count=s.seats+capacity.ending.length;
        amount.textContent='Na renovação: '+billingMoney(s.amount)+' por mês';
        seats.textContent=count+' vagas no ciclo atual · '+s.seats+' na renovação';
        for(const term of capacity.ending){
          const note=document.createElement('p');note.textContent=term.name+' disponível até '+new Date(term.until*1000).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'})+'.';summary.append(note);
          const undo=button('Desfazer redução',()=>this.run({op:'undo-preview',id:s.id,term:term.id}));
          undo.setAttribute('aria-label','Desfazer redução · '+term.name);summary.append(undo);
        }
      }
      if(!s.cancelAt&&s.renewal&&s.status==='authorized'){
        const next=document.createElement('p');next.textContent='Próxima cobrança em '+new Date(s.renewal*1000).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'});summary.append(next);
      }
      if(!personal&&s.status==='authorized'){
        const manage=document.createElement('a');manage.href='/portal#agentes';manage.className='manage-agents';manage.textContent='Gerenciar agentes';summary.append(manage);
        if(!s.cancelAt&&capacity&&(s.seats>1||capacity.reducing)){
          if(capacity.reducing)button('Concluir redução',()=>this.run({op:'reduce-preview',id:s.id}));
          else{
            const label=add('label','Vaga a retirar na renovação');
            const select=document.createElement('select');label.append(select);
            if(capacity.free)select.add(new Option('Vaga livre',''));
            for(const a of capacity.candidates)select.add(new Option(a.name,a.id));
            button('Reduzir na renovação',()=>this.run({op:'reduce-preview',id:s.id,agent:select.value}));
          }
        }
      }
      if(stripeCheckout){
        const secure=add('section','');secure.className='secure-payment';
        const heading=document.createElement('h2');heading.textContent='Finalizar pagamento';
        const description=document.createElement('p');description.textContent='Confirme os dados da mensalidade no formulário seguro da Stripe.';
        const mount=document.createElement('div');secure.append(heading,description,mount);
        await loadStripe();
        const checkout=await Stripe(stripeCheckout.publishableKey).createEmbeddedCheckoutPage({
          fetchClientSecret:async()=>stripeCheckout.clientSecret
        });
        if(!this.isConnected){checkout.destroy();return}
        this.checkout=checkout;checkout.mount(mount);return;
      }
      if(s.code){
        const img=add('img','');img.src=s.qr;img.width=220;img.alt='QR de autorização do Pix Automático';
        const code=add('textarea',s.code);code.readOnly=true;code.setAttribute('aria-label','Pix Copia e Cola');
        button('Copiar código Pix',async()=>{try{await navigator.clipboard.writeText(s.code);this.output.textContent='Código copiado.'}catch{code.select()}});
      }
      if(s.cardForm)button('Autorizar cartão na PayZen',()=>{
        const form=document.createElement('form');form.method='POST';form.action='https://secure.payzen.com.br/vads-payment/';
        for(const [name,value] of Object.entries(s.cardForm.fields)){const i=document.createElement('input');i.type='hidden';i.name=name;i.value=value;form.append(i)}
        this.append(form);form.submit();
      });
      if(s.invoices.length){
        add('h3','Últimas cobranças');
        for(const bill of s.invoices.slice(-6).reverse()){
          const status=bill.status==='CAPTURED'?'Fatura paga':invoiceStates[bill.status]||bill.status;
          add('p',String(bill.date).slice(0,10).split('-').reverse().join('/')+' · '+status+(Number.isInteger(bill.amount)?' · '+billingMoney(bill.amount):'')).className='invoice-row';
        }
      }
      if(!['rejected','expired','canceled'].includes(s.status)){
        const actions=add('div','');actions.className='billing-actions';
        if(s.awaitingFirstPayment){
          const hint=document.createElement('p');hint.textContent='O checkout foi concluído. A situação será atualizada quando a Stripe confirmar a primeira mensalidade.';actions.append(hint);
        }else if(s.method==='stripe'&&['creating','pending'].includes(s.status)&&config.stripe){
          const hint=document.createElement('p');hint.textContent='Conclua o pagamento para solicitar a autorização da mensalidade.';actions.append(hint);
          const pay=button('Continuar pagamento',()=>this.run({op:'open',id:s.id}));pay.className='btn';actions.append(pay);
        }
        actions.append(button('Atualizar situação',()=>this.run(s.method==='pix'?{op:'refresh',id:s.id}:undefined)));
        if(s.method==='stripe'&&s.status==='authorized'&&s.renewal){
          if(!s.cancelAt)actions.append(button('Cancelar assinatura',()=>this.confirmEnd(s)));
        }else if(!s.cancelAt&&(s.status==='authorized'||s.method==='stripe'&&['pending','review'].includes(s.status)||s.method==='pix'&&s.status==='pending'))actions.append(button('Cancelar recorrência',()=>{
          if(confirm('Cancelar as próximas mensalidades desta assinatura?'))this.run({op:'cancel',id:s.id,confirmed:true});
        }));
        return;
      }
    }
    const form=add('form','');form.className='order';
    form.innerHTML=`
      <section class="summary"><h2>Contratar Empresa</h2><p>A mensalidade inclui 1 Dot padrão. O total considera os Dots padrão cadastrados na sua equipe. <a href="/portal#agentes">Ver equipe</a></p>
        <div class="price-line"><span>Mensalidade base</span><strong data-base></strong></div>
        <p class="seat-count" data-count aria-live="polite"></p>
        <div class="price-line" data-benefit hidden><span></span><strong></strong></div>
        <div class="checkout-addon"><h3>Captação Ativa</h3><p>Inclui 1 Dot dedicado, uma campanha ativa e até 300 contatos autorizados por mês.</p><label><input name="capture" type="checkbox"> Adicionar por + <strong data-capture-price></strong>/mês</label></div>
        <div class="total"><span>Total por mês</span><strong data-total></strong></div>
        <p data-benefit-term hidden></p>
      </section>
      <section class="payment"><h2>Pagamento</h2><p>A assinatura é mensal. Você pode cancelar as próximas cobranças pelo portal.</p>
        <p data-availability role="status"></p>
        <label data-consent><input name="consent" type="checkbox"> Autorizo a cobrança recorrente do total indicado.</label>
        <button class="btn" type="submit"></button>
      </section>`;
    const {consent,capture}=form.elements, submit=form.querySelector('[type=submit]');
    if(personal){
      const summary=form.querySelector('.summary');
      summary.querySelector('h2').textContent='Plano Pessoal';
      summary.querySelector('p').textContent='Dot para agenda, despesas e lembretes pessoais.';
      summary.querySelector('.checkout-addon').remove();
      summary.querySelector('[data-count]').remove();
    }
    const valid=Number.isInteger(configuredSeats)&&configuredSeats>=1&&configuredSeats<=100;
    const extra=valid?configuredSeats-1:0;
    const amount=()=>personal?basePrice:basePrice+extraPrice*extra+(capture.checked?capturePrice:0);
    const selectedBenefit=()=>capture.checked?captureBenefit:benefit;
    capture.checked=!personal&&new URLSearchParams(location.search).get('captacao')==='1';
    capture.disabled=this.guest||!config.stripe;
    if(!personal)form.querySelector('[data-capture-price]').textContent=billingMoney(capturePrice);
    function update(){
      const selected=selectedBenefit(),total=amount();
      const row=form.querySelector('[data-benefit]'),term=form.querySelector('[data-benefit-term]');
      row.hidden=term.hidden=!selected;
      if(selected){
        row.firstElementChild.textContent=selected.kind==='bonus'?'Bônus':'Desconto';
        row.lastElementChild.textContent='− '+billingMoney(selected.reduction);
        term.textContent='Por '+(selected.cycles===1?'1 mensalidade':selected.cycles+' mensalidades')+'. Depois, '+billingMoney(total)+' por mês.';
      }
      const invalid=selected&&selected.total<50;
      form.querySelector('[data-total]').textContent=invalid?'Revisar benefício':valid?billingMoney(selected?.total??total):'Após entrar';
      form.querySelector('[data-availability]').textContent=invalid?'Peça à equipe para ajustar o benefício ao total da assinatura.':config.stripe?'Escolha o meio de pagamento no formulário seguro da Stripe.':'A contratação estará disponível após a ativação da Stripe pela Atenda.';
      submit.disabled=!guest&&(!valid||!config.stripe||!!invalid);
    }
    const guest=this.guest;
    capture.onchange=()=>{consent.checked=false;update()};
    form.querySelector('[data-base]').textContent=billingMoney(basePrice);
    if(!personal)form.querySelector('[data-count]').textContent=this.guest?'Entre para consultar os Dots da sua empresa.':valid?configuredSeats+(configuredSeats===1?' Dot padrão':' Dots padrão')+' · 1 incluído'+(extra?' + '+extra+(extra===1?' adicional':' adicionais'):''):'Não foi possível conferir a quantidade de Dots.';
    update();
    consent.required=!this.guest&&config.stripe;
    form.querySelector('[data-consent]').hidden=!consent.required;
    submit.textContent=this.guest?'Entrar na minha conta':config.stripe?'Continuar para pagamento':'Aguardando ativação';
    form.onsubmit=e=>{
      e.preventDefault();
      if(submit.disabled)return;
      if(this.guest){location.assign('/login?next=checkout');return}
      const selected=selectedBenefit();
      this.run({op:'start',method:'stripe',seats:configuredSeats,amount:amount(),accepted:consent.checked,...(capture.checked?{capture:true}:{}),...(selected?{benefitId:selected.id}:{})});
    };
  }
}
customElements.define('atenda-subscription',AtendaSubscription);

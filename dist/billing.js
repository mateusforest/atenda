const billingMoney=cents=>(cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const billingStates={creating:'Preparando contratação',pending:'Aguardando autorização',authorized:'Recorrência autorizada',canceled:'Cancelada',expired:'Expirada',rejected:'Recusada',review:'Em conferência'};
const invoiceStates={ATIVA:'Agendada',CRIADA:'Criada',CONCLUIDA:'Paga',REJEITADA:'Recusada',EXPIRADA:'Expirada',CANCELADA:'Cancelada',missed:'Prazo de agendamento encerrado',AUTHORISED:'Autorizada',CAPTURED:'Capturada',CANCELLED:'Cancelada',REFUNDED:'Estornada',REFUSED:'Recusada'};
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
  connectedCallback(){
    this.className='card stack pane';
    this.innerHTML='<div class="stack" data-billing></div><output role="status">Consultando assinatura…</output>';
    this.content=this.querySelector('[data-billing]');this.output=this.querySelector('output');
    this.guest=!AtendaAuth.session;
    this.run();
  }
  disconnectedCallback(){this.checkout?.destroy()}
  async run(payload){
    if(this.busy)return;this.busy=true;
    this.content.inert=true;
    try{
      const headers={'Content-Type':'application/json'};
      if(!this.guest)headers.Authorization='Bearer '+await AtendaAuth.access();
      const res=await fetch(this.guest?'/api/billing?action=options':'/api/billing',{method:payload?'POST':'GET',cache:'no-store',headers,body:payload?JSON.stringify(payload):undefined});
      if(!this.guest&&!payload&&res.status===401){AtendaAuth.clear();this.guest=true;this.busy=false;return await this.run()}
      const result=await res.json();
      if(!res.ok)throw Error(result.error||'Cobrança indisponível.');
      if(!this.isConnected)return;
      this.output.textContent='';await this.show(result);
    }catch(e){
      this.output.textContent=e.message;
      if(!this.querySelector('[data-reload]')){
        const retry=document.createElement('button');retry.type='button';retry.className='link';retry.dataset.reload='';retry.textContent='Consultar assinatura';retry.onclick=()=>this.run();this.content.append(retry);
      }
    }finally{this.busy=false;this.content.inert=false}
  }
  async show({subscription:s,config,basePrice,extraPrice,stripeCheckout}){
    this.checkout?.destroy();this.checkout=null;
    this.content.replaceChildren();
    const add=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;this.content.append(el);return el};
    const button=(text,fn)=>{const b=add('button',text);b.type='button';b.className='btn light';b.onclick=fn;return b};
    if(config.environment==='sandbox'&&(config.stripe))add('p','Ambiente de homologação');
    if(s){
      add('strong',billingStates[s.status]||'Em conferência');
      add('p',billingMoney(s.amount)+' por mês · '+s.seats+' agente(s) · '+(s.method==='pix'?'Pix Automático':s.method==='stripe'?'Stripe':'Cartão de crédito'));
      if(stripeCheckout){
        const mount=add('div','');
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
        for(const bill of s.invoices.slice(-6).reverse())add('p',String(bill.date).slice(0,10).split('-').reverse().join('/')+' · '+(invoiceStates[bill.status]||bill.status));
      }
      if(!['rejected','expired','canceled'].includes(s.status)){
        if(s.method==='stripe'&&['creating','pending'].includes(s.status)&&config.stripe)button('Continuar pagamento',()=>this.run({op:'open',id:s.id}));
        button('Atualizar situação',()=>this.run(s.method==='pix'?{op:'refresh',id:s.id}:undefined));
        if(s.status==='authorized'||s.method==='stripe'&&['pending','review'].includes(s.status)||s.method==='pix'&&s.status==='pending')button('Cancelar recorrência',()=>{
          if(confirm('Cancelar as próximas mensalidades desta assinatura?'))this.run({op:'cancel',id:s.id,confirmed:true});
        });
        return;
      }
    }
    const form=add('form','');form.className='order';
    form.innerHTML=`
      <section class="summary"><h2>Sua assinatura</h2><p>Portal Atenda, um número de WhatsApp e um agente de atendimento.</p>
        <div class="price-line"><span>Mensalidade base</span><strong data-base></strong></div>
        <label class="price-line" for="seats">Agentes adicionais<input id="seats" name="extra" type="number" min="0" max="99" step="1" value="0" required></label>
        <small data-extra></small>
        <div class="total"><span>Total por mês</span><strong data-total></strong></div>
      </section>
      <section class="payment"><h2>Pagamento</h2><p>A assinatura é mensal. Você pode cancelar as próximas cobranças pelo portal.</p>
        <p data-availability role="status"></p>
        <label data-consent><input name="consent" type="checkbox"> Autorizo a cobrança recorrente do total indicado.</label>
        <button class="btn" type="submit"></button>
      </section>`;
    const {extra,consent}=form.elements, submit=form.querySelector('[type=submit]');
    const previous=sessionStorage.getItem('atenda.checkout.extra');
    if(previous!==null&&/^\d{1,2}$/.test(previous))extra.value=previous;
    form.querySelector('[data-base]').textContent=billingMoney(basePrice);
    form.querySelector('[data-extra]').textContent=billingMoney(extraPrice)+' por agente adicional ao mês';
    form.querySelector('[data-availability]').textContent=config.stripe?'Escolha o meio de pagamento no formulário seguro da Stripe.':'A contratação estará disponível após a ativação da Stripe pela Atenda.';
    consent.required=!this.guest&&config.stripe;
    form.querySelector('[data-consent]').hidden=!consent.required;
    submit.textContent=this.guest?'Entrar na minha conta':config.stripe?'Continuar para pagamento':'Aguardando ativação';
    const update=()=>{
      consent.checked=false;
      const n=extra.valueAsNumber;
      const valid=Number.isInteger(n)&&n>=0&&n<=99;
      submit.disabled=!valid||(!this.guest&&!config.stripe);
      form.querySelector('[data-total]').textContent=valid?billingMoney(basePrice+extraPrice*n):'—';
    };
    extra.oninput=update;update();
    form.onsubmit=e=>{
      e.preventDefault();
      if(submit.disabled)return;
      sessionStorage.setItem('atenda.checkout.extra',extra.value);
      if(this.guest){location.assign('/login?next=checkout');return}
      this.run({op:'start',method:'stripe',seats:1+extra.valueAsNumber,amount:basePrice+extraPrice*extra.valueAsNumber,accepted:consent.checked});
    };
  }
}
customElements.define('atenda-subscription',AtendaSubscription);

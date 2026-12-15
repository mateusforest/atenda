import {captureMaximum,captureStyles,defaultPlan,temperatures} from './capture-rules.mjs';
import {paceGuide,toneGuide} from './agent-rules.mjs';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const moment=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',weekday:'short',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
const weekdays=['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
const choices=(values,selected)=>values.map(v=>'<option'+(v===selected?' selected':'')+'>'+esc(v)+'</option>').join('');
const signature=plan=>JSON.stringify([plan.approach,plan.message]);

function resultCard(lead){
  const answers=(lead.answers||[]).map(a=>'<li>'+esc(a.question)+' <strong>'+esc(a.answer)+'</strong></li>').join('');
  return '<article class="capture-lead"><header><strong>'+esc(lead.name||'+'+lead.phone)+'</strong><span class="capture-temp '+esc(lead.temperature)+'">'+esc(temperatures[lead.temperature]||'')+'</span></header>'+
    (lead.summary?'<p>'+esc(lead.summary)+'</p>':'')+(lead.reason?'<small>Motivo: '+esc(lead.reason)+'</small>':'')+(answers?'<ul>'+answers+'</ul>':'')+
    '<button type="button" class="link" data-chat="'+esc(lead.jid)+'">Abrir conversa</button></article>';
}
function panel(state){
  const p=state.progress||{},number=(value,label)=>'<div><strong>'+(value??'–')+'</strong><span>'+label+'</span></div>',month=state.monthly;
  const started=state.enabled||p.sent||state.reason;
  const next=state.enabled?(p.next?'Próximo envio a partir de '+moment.format(p.next):p.queue===0?'Nenhum contato autorizado na fila.':'Sem próximo envio programado.'):'';
  return '<section class="capture-panel stack" aria-label="Andamento da campanha"><header><h3>'+(state.enabled?'Campanha ativa':started?'Campanha pausada':'Campanha não iniciada')+'</h3>'+
    (state.enabled?'<button type="button" class="btn light" data-stop>Pausar</button>':state.plan?.approval?'<button type="button" class="btn" data-resume>'+(started?'Retomar':'Iniciar')+'</button>':'')+'</header>'+
    (state.reason?'<p class="capture-alert">'+esc(state.reason)+'</p>':'')+(state.issue?'<p class="capture-alert">'+esc(state.issue)+'</p>':'')+
    '<div class="capture-numbers">'+number(p.queue,'na fila')+number(p.sent??0,'enviados')+number(p.replied??0,'responderam')+number(p.hot??0,'quentes')+number(p.stopped??0,'pediram para sair')+'</div>'+
    (next?'<p>'+esc(next)+'</p>':'')+
    '<small>'+[p.todayLimit!=null?(p.today||0)+' de '+p.todayLimit+' mensagens hoje':'',month?month.used+' de '+month.limit+' contatos neste mês':'',state.counts?.unconfirmed?state.counts.unconfirmed+' sem confirmação do WhatsApp':''].filter(Boolean).join(' · ')+'</small>'+
    (state.results?.length?'<h3>Leads com interesse</h3><div class="capture-leads">'+state.results.map(resultCard).join('')+'</div>':'')+'</section>';
}
function fields(plan){
  const a=plan.approach,s=plan.schedule,f=plan.followups;
  return '<fieldset class="stack"><legend>Abordagem</legend>'+
    '<label class="field">Objetivo<input name="goal" required maxlength="400" placeholder="Ex.: marcar visita ao apartamento decorado"></label>'+
    '<label class="field">Produto ou oferta<textarea name="offer" required maxlength="3000" rows="5" placeholder="Escreva só o que pode ser dito ao cliente: o que é, onde fica, valores e condições."></textarea><small>O Dot usa somente estas informações. O que não estiver aqui, ele confirma com a equipe.</small></label>'+
    '<div class="capture-columns"><label class="field">Tom<select name="tone">'+choices(Object.keys(toneGuide),a.tone)+'</select></label><label class="field">Ritmo<select name="pace">'+choices(Object.keys(paceGuide),a.pace)+'</select></label><label class="field">Estilo<select name="style">'+choices(Object.keys(captureStyles),a.style)+'</select></label></div>'+
    '<label class="field">O que nunca dizer<textarea name="never" maxlength="1500" rows="3" placeholder="Uma frase por linha"></textarea></label>'+
    '<label class="field">Mensagem reserva<textarea name="message" required maxlength="700" rows="3"></textarea><small>Sai quando a IA estiver indisponível ou escrever algo fora da oferta. Use {nome} para o nome do contato.</small></label></fieldset>'+
    '<fieldset class="stack"><legend>Programação</legend><div class="capture-columns"><label class="field">Começar em<input name="start" type="date" required value="'+esc(s.start)+'"></label><label class="field">Das<input name="from" type="time" min="08:00" max="19:00" required value="'+esc(s.from)+'"></label><label class="field">Até<input name="to" type="time" min="09:00" max="20:00" required value="'+esc(s.to)+'"></label></div>'+
    '<div class="capture-days" role="group" aria-label="Dias da semana">'+weekdays.map((d,i)=>'<label><input type="checkbox" name="day" value="'+i+'"'+(s.days.includes(i)?' checked':'')+'><span>'+d+'</span></label>').join('')+'</div>'+
    '<div class="capture-columns"><label class="field">Mensagens por dia<input name="perDay" type="number" required min="1" max="'+captureMaximum.perDay+'" value="'+s.perDay+'"></label><label class="field">Contatos por mês<input name="perMonth" type="number" required min="1" max="'+captureMaximum.perMonth+'" value="'+s.perMonth+'"></label><label class="field">Minutos entre envios<input name="interval" type="number" required min="3" max="240" value="'+s.interval+'"></label></div>'+
    '<label class="capture-consent"><input type="checkbox" name="gradual"'+(s.gradual?' checked':'')+'><span>Começar aos poucos: 5 mensagens no primeiro dia e mais 5 a cada dia com envio. Recomendado para número novo.</span></label><small>Horário de São Paulo. O intervalo varia até 50% para mais.</small></fieldset>'+
    '<fieldset class="stack"><legend>Qualificação e retomada</legend><label class="field">Perguntas para o lead<textarea name="questions" rows="6"></textarea><small>Uma por linha, até 8. O Dot pergunta uma de cada vez, durante a conversa.</small></label>'+
    '<div class="capture-columns"><label class="field">Retomar quem não respondeu<select name="max">'+['Não retomar','1 vez','2 vezes'].map((t,i)=>'<option value="'+i+'"'+(f.max===i?' selected':'')+'>'+t+'</option>').join('')+'</select></label><label class="field">Dias entre retomadas<input name="followDays" type="number" required min="1" max="30" value="'+f.days+'"></label></div>'+
    '<label class="field">WhatsApp que recebe o aviso de lead quente<input name="notify" type="tel" placeholder="DDD e número (opcional)"></label><small>O lead quente vai para a fila da equipe em Conversas e o Dot para de responder.</small></fieldset>'+
    '<fieldset class="stack"><legend>Apresentação</legend><label class="field">PDF de até 2 MB (opcional)<input name="pdf" type="file" accept="application/pdf,.pdf"></label><p data-pdf></p><small>O Dot envia uma vez, quando a pessoa pedir ou mostrar interesse.</small></fieldset>';
}

export function drawCampaign(area,{id,state,resource,configure,redraw,openLeads,openChat}){
  const saved=state.agent===id?state.plan:null,plan=saved||defaultPlan(today());
  plan.message||=(state.agent===id&&state.message)||'Olá, {nome}! Você autorizou nosso contato. Podemos conversar por aqui?';
  area.innerHTML=panel(state)+'<details class="capture-settings"'+(saved?'':' open')+'><summary>Configurar campanha</summary><form class="stack capture-form">'+fields(plan)+
    '<div class="stack" data-examples></div><div class="actions"><button type="button" class="btn" data-preview>Gerar exemplos</button><button class="btn light" data-save>Salvar</button></div><output role="status"></output></form></details>'+
    '<div class="actions"><button type="button" class="btn light" data-leads>Ver leads</button></div><output role="status" data-result></output>';
  const q=s=>area.querySelector(s),form=q('form'),e=form.elements,out=form.querySelector('output'),examples=q('[data-examples]');
  Object.assign(e.goal,{value:plan.approach.goal});e.offer.value=plan.approach.offer;e.never.value=plan.approach.never;e.message.value=plan.message;
  e.questions.value=plan.questions.join('\n');e.notify.value=plan.notify?'+'+plan.notify:'';
  let presentation=plan.presentation||null,approval=plan.approval||'',approved=approval?signature(plan):'';
  function drawFile(){
    const line=q('[data-pdf]');line.replaceChildren();
    if(!presentation)return;
    const remove=Object.assign(document.createElement('button'),{type:'button',className:'link',textContent:'Remover'});
    remove.onclick=()=>{presentation=null;drawFile()};line.append(presentation.name+' ',remove);
  }
  drawFile();
  const previewLabel=ready=>{const b=q('[data-preview]');b.textContent=ready?'Gerar outros exemplos':'Gerar exemplos';b.classList.toggle('light',ready)};
  const read=()=>{
    const value={approach:{goal:e.goal.value.trim(),offer:e.offer.value.trim(),tone:e.tone.value,pace:e.pace.value,style:e.style.value,never:e.never.value.trim()},message:e.message.value.trim(),
      questions:e.questions.value.split('\n').map(t=>t.trim()).filter(Boolean),presentation,followups:{max:Number(e.max.value),days:Number(e.followDays.value)},notify:e.notify.value.trim(),
      schedule:{start:e.start.value,days:[...form.querySelectorAll('[name=day]:checked')].map(d=>Number(d.value)),from:e.from.value,to:e.to.value,perDay:Number(e.perDay.value),perMonth:Number(e.perMonth.value),interval:Number(e.interval.value),gradual:e.gradual.checked}};
    value.approval=signature(value)===approved?approval:'';
    return value;
  };
  async function run(work,message,output=out){
    const buttons=[...area.querySelectorAll('button')].filter(b=>!b.disabled);
    for(const b of buttons)b.disabled=true;output.textContent=message;
    try{await work();return true}catch(error){output.textContent=error.message;return false}finally{for(const b of buttons)b.disabled=false}
  }
  e.pdf.onchange=()=>run(async()=>{
    const file=e.pdf.files[0];if(!file)return;
    e.pdf.value='';
    if(file.size>2*1024*1024)throw Error('O PDF deve ter até 2 MB.');
    const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(Error('Não foi possível ler o arquivo.'));reader.readAsDataURL(file)});
    presentation=await resource({op:'presentation',name:file.name,data});drawFile();out.textContent='Apresentação recebida. Salve a campanha para usar.';
  },'Enviando a apresentação…');
  // Mudou a abordagem: os exemplos anteriores deixam de valer.
  form.addEventListener('input',()=>{if(examples.childElementCount&&signature(read())!==approved){examples.replaceChildren();previewLabel(false);approval='';approved=''}});
  q('[data-preview]').onclick=()=>{
    if(!form.reportValidity())return;
    run(async()=>{
      const value=read(),result=await resource({op:'preview',plan:value});
      if(signature(read())!==signature(value)){out.textContent='A abordagem mudou durante a geração. Gere os exemplos de novo.';return}
      const card=(name,text)=>'<article class="capture-example"><small>'+esc(name)+'</small><p>'+esc(text)+'</p></article>';
      examples.innerHTML='<h3>Confira antes de aprovar</h3>'+result.examples.map(x=>card(x.written?'Para '+x.name:'Para '+x.name+' (mensagem reserva)',x.text)).join('')+card('Mensagem reserva',result.fallback)+(result.followup?card('Retomada reserva, para quem não responder',result.followup):'')+
        '<p>Cada contato recebe um texto próprio, escrito com estas regras.</p><button type="button" class="btn" data-approve>'+(state.enabled?'Aprovar e salvar':'Aprovar e iniciar')+'</button>';
      previewLabel(true);out.textContent='';approval=result.approval;approved=signature(value);
      examples.querySelector('[data-approve]').onclick=()=>{
        if(!form.reportValidity())return;
        run(async()=>{await configure({enabled:true,plan:read()});await redraw()},'Salvando a campanha…');
      };
    },'Escrevendo os exemplos…');
  };
  form.onsubmit=event=>{
    event.preventDefault();const value=read();
    if(state.enabled&&!value.approval){out.textContent='A abordagem mudou. Gere os exemplos e aprove para salvar.';return}
    run(async()=>{await configure({enabled:state.enabled,plan:value});await redraw(state.enabled?'Campanha atualizada.':value.approval?'Campanha salva.':'Rascunho salvo. Gere os exemplos e aprove para iniciar.')},'Salvando…');
  };
  const toggle=enabled=>run(async()=>{await configure({enabled});await redraw()},enabled?'Retomando…':'Pausando…',q('[data-result]'));
  if(q('[data-stop]'))q('[data-stop]').onclick=()=>toggle(false);
  if(q('[data-resume]'))q('[data-resume]').onclick=()=>toggle(true);
  q('[data-leads]').onclick=openLeads;
  for(const button of area.querySelectorAll('[data-chat]'))button.onclick=()=>openChat(button.dataset.chat);
}

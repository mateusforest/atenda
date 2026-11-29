import {receptionIntent} from './office-reception.mjs';

const svgNS='http://www.w3.org/2000/svg';
const clamp=n=>Math.max(0,Math.min(1,n));

export function routes(steps,automatic){
  if(!automatic)return steps.slice(1).map((_,i)=>[i,i+1]);
  const index=role=>steps.findIndex(step=>step.role===role);
  return [['atendimento','orcamento'],['atendimento','suporte'],['orcamento','financeiro'],['financeiro','pos-venda'],
    ['pos-venda','suporte'],['suporte','pos-venda']].map(pair=>pair.map(index)).filter(pair=>pair.every(i=>i>=0));
}

export const requestTypes={
  orcamento:{label:'Preço ou orçamento',example:'Quanto custa o tênis?'},
  suporte:{label:'Defeito ou troca',example:'Meu tênis veio com defeito.'},
  consultoria:{label:'Orientação para escolher',example:'Pode me ajudar a escolher um tênis para caminhada?'}
};

function words(text){
  return text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}

export function addRequestRoute(graph,from,to,intent,keywords=''){
  const rules=graph.intents||[];
  const assigned=rules.filter(rule=>rule.from===from);
  if(!graph.steps[from]||!graph.steps[to]||from===to)throw Error('Escolha dois Dots diferentes.');
  const rule={from,to,intent};
  if(intent==='keywords'){
    rule.terms=[...new Set(keywords.split(',').map(words).filter(Boolean))];
    if(!rule.terms.length)throw Error('Escreva ao menos uma palavra ou expressão.');
    if(assigned.some(r=>r.terms?.some(term=>rule.terms.includes(term))))throw Error('Essa expressão já está em outra regra da Recepção.');
  }else if(!Object.hasOwn(requestTypes,intent)||assigned.some(r=>r.intent===intent)){
    throw Error('Esse tipo de pedido já tem uma saída. Escolha outro.');
  }
  const exists=graph.edges.some(([a,b])=>a===from&&b===to);
  return {...graph,edges:exists?graph.edges:[...graph.edges,[from,to]],intents:[...rules,rule]};
}

export function requestDestination(graph,from,message){
  const rules=(graph.intents||[]).filter(rule=>rule.from===from);
  const intent=receptionIntent(message);
  if(intent==='both')return null;
  const existing=rules.find(rule=>rule.intent===intent);
  if(existing)return existing.to;
  const text=words(message);
  const guidance=/\b(?:consultoria|consultor(?:a)?|orientacao|recomendacao|sugestao|recomenda(?:m|ria)?|indica(?:m|ria)?|qual (?:e )?(?:o |a )?melhor|(?:ajud\w*|duvida|gostaria|quero|preciso|posso)(?: \w+){0,4} (?:escolher|comparar|decidir)|qual (?:modelo|opcao) (?:escolher|comprar))\b/.test(text);
  const padded=' '+text+' ';
  const matches=rules.filter(rule=>(rule.intent==='consultoria'&&guidance)||
    (rule.intent==='keywords'&&rule.terms.some(term=>padded.includes(' '+term+' '))));
  const targets=new Set(matches.map(rule=>rule.to));
  return targets.size===1?matches[0].to:null;
}

export function removeConnection(graph,from,to){
  return {...graph,edges:graph.edges.filter(([a,b])=>a!==from||b!==to),
    intents:graph.intents.filter(rule=>rule.from!==from||rule.to!==to)};
}

export function setRouteKeywords(graph,from,to,keywords,previous){
  const remaining=graph.intents.filter(rule=>rule!==previous);
  return addRequestRoute({...graph,intents:remaining},from,to,'keywords',keywords);
}

export function removeStation(graph,index){
  const steps=graph.steps.filter((_,i)=>i!==index);
  const edges=graph.edges.filter(pair=>!pair.includes(index)).map(pair=>pair.map(i=>i>index?i-1:i));
  const intents=(graph.intents||[]).filter(rule=>rule.from!==index&&rule.to!==index)
    .map(rule=>({...rule,from:rule.from>index?rule.from-1:rule.from,to:rule.to>index?rule.to-1:rule.to}));
  return {steps,edges,intents};
}

export function changeDestination(graph,from,to,previous){
  const edges=graph.edges.filter(([a,b])=>!(a===from&&b===previous));
  if(!edges.some(([a,b])=>a===from&&b===to))edges.push([from,to]);
  const intents=(graph.intents||[]).map(rule=>rule.from===from&&rule.to===previous?{...rule,to}:rule);
  return {steps:graph.steps,edges,intents};
}

export function arrangeRoom(map,steps,automatic,storageKey,notice,editor={}){
  const seats=Array.from(map.children);
  const seen=new Map();
  const ids=steps.map(step=>{
    const key=step.role+'|'+step.id,repeat=seen.get(key)||0;
    seen.set(key,repeat+1);return step.deskKey||key+'|'+repeat;
  });
  const rows=Math.ceil((steps.length+(automatic?1:0))/2);
  const defaults=steps.map((_,i)=>{
    if(automatic&&i===0)return {x:.5,y:0};
    const slot=i+(automatic?1:0),row=Math.floor(slot/2),left=automatic?slot%2===0:slot%2===row%2;
    return {x:left ? .16 : .84,y:row/Math.max(1,rows-1)};
  });
  function read(){
    try{return JSON.parse(localStorage.getItem(storageKey))||{}}catch{return {}}
  }
  const saved=read(),positions=ids.map((id,i)=>{
    const point=saved[id];return point&&Number.isFinite(point.x)&&Number.isFinite(point.y)?{x:clamp(point.x),y:clamp(point.y)}:{...defaults[i]};
  });
  map.classList.add('free-floor');map.style.setProperty('--room-rows',rows);
  const svg=document.createElementNS(svgNS,'svg');
  svg.classList.add('desk-links');svg.setAttribute('aria-label','Ligações entre os Dots');svg.setAttribute('role','group');
  svg.innerHTML='<defs><marker id="room-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M1 1 9 5 1 9" fill="none" stroke="#f3dfef" stroke-width="2"/></marker></defs>';
  map.before(svg);
  const links=(editor.edges||routes(steps,automatic)).map(([a,b])=>{
    const line=document.createElementNS(svgNS,'path');
    line.setAttribute('marker-end','url(#room-arrow)');svg.append(line);
    const hit=document.createElementNS(svgNS,'path');
    hit.classList.add('route-hit');hit.setAttribute('role','button');hit.setAttribute('tabindex','0');
    hit.setAttribute('aria-label','Editar ligação de '+editor.name(a)+' para '+editor.name(b));
    hit.onclick=()=>editor.edit(a,b);
    hit.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();editor.edit(a,b)}};
    svg.append(hit);return {a,b,line,hit};
  });
  function draw(){
    const w=map.clientWidth,h=map.clientHeight;
    svg.style.left=map.offsetLeft+'px';svg.style.top=map.offsetTop+'px';svg.style.width=w+'px';svg.style.height=h+'px';
    const boxes=seats.map((seat,i)=>{
      const width=seat.offsetWidth,height=seat.offsetHeight;
      const left=positions[i].x*(w-width),top=positions[i].y*(h-height);
      seat.style.transform='translate('+left+'px,'+top+'px)';
      return {x:left+width/2,y:top+height*.58,rx:width*.43,ry:height*.42};
    });
    for(const {a,b,line,hit} of links){
      const start=boxes[a],end=boxes[b],dx=end.x-start.x,dy=end.y-start.y,length=Math.hypot(dx,dy)||1;
      const trim=box=>Math.min(.36,1/(Math.hypot(dx/box.rx,dy/box.ry)||1));
      const t=trim(start),u=trim(end),bend=automatic&&[steps[a].role,steps[b].role].every(role=>['suporte','pos-venda'].includes(role))?22:0;
      const x=start.x+t*dx,y=start.y+t*dy,xx=end.x-u*dx,yy=end.y-u*dy;
      line.setAttribute('d','M '+x+' '+y+' Q '+((x+xx)/2-bend*dy/length)+' '+((y+yy)/2+bend*dx/length)+' '+xx+' '+yy);
      // A long diagonal can pass behind an entire column of desks on a phone.
      const obstructed=boxes.some((box,i)=>{
        if(i===a||i===b)return false;
        const fraction=((box.x-start.x)*dx+(box.y-start.y)*dy)/(length*length);
        return fraction>0&&fraction<1&&Math.abs(start.x+fraction*dx-box.x)<box.rx&&Math.abs(start.y+fraction*dy-box.y)<box.ry;
      });
      if(obstructed&&Math.abs(dy)>Math.abs(dx)){
        const side=end.x<w/2?-1:1,aisle=side<0?10:w-10;
        const sx=start.x+side*start.rx,ex=end.x+side*end.rx;
        const corner=Math.min(12,Math.abs(aisle-sx)/2,Math.abs(aisle-ex)/2),vertical=Math.sign(dy)*corner;
        line.setAttribute('d','M '+sx+' '+start.y+' H '+(aisle-side*corner)+' Q '+aisle+' '+start.y+' '+aisle+' '+(start.y+vertical)+
          ' V '+(end.y-vertical)+' Q '+aisle+' '+end.y+' '+(aisle-side*corner)+' '+end.y+' H '+ex);
      }
      hit.setAttribute('d',line.getAttribute('d'));
    }
  }
  function remember(i){
    try{const next=read();next[ids[i]]=positions[i];localStorage.setItem(storageKey,JSON.stringify(next))}
    catch{notice.textContent='Posição ajustada. O navegador não conseguiu guardá-la.'}
  }
  let drag=null,suppressClick=false;
  map.onpointerdown=e=>{
    const port=e.target.closest('[data-act="connect"]');
    if(port&&e.isPrimary&&e.button===0){
      const i=Number(port.dataset.index),rect=port.getBoundingClientRect();
      const line=document.createElementNS(svgNS,'path');line.classList.add('draft-link');svg.append(line);
      drag={i,wire:line,startX:rect.left+rect.width/2,startY:rect.top+rect.height/2,pointer:e.pointerId,moved:false};
      suppressClick=false;port.setPointerCapture(e.pointerId);return;
    }
    if(editor.selecting)return;
    const button=e.target.closest('button[data-act="seat"]'),seat=button?.closest('.of-seat');
    if(!seat||!e.isPrimary||e.button!==0)return;
    const i=seats.indexOf(seat);
    drag={i,startX:e.clientX,startY:e.clientY,origin:{...positions[i]},pointer:e.pointerId,moved:false};
    suppressClick=false;button.setPointerCapture(e.pointerId);
  };
  map.onpointermove=e=>{
    if(!drag||e.pointerId!==drag.pointer)return;
    const dx=e.clientX-drag.startX,dy=e.clientY-drag.startY;
    if(!drag.moved&&Math.hypot(dx,dy)<5)return;
    drag.moved=true;
    if(drag.wire){
      const rect=map.getBoundingClientRect();
      drag.wire.setAttribute('d','M '+(drag.startX-rect.left)+' '+(drag.startY-rect.top)+' L '+(e.clientX-rect.left)+' '+(e.clientY-rect.top));
      const target=document.elementFromPoint(e.clientX,e.clientY)?.closest('.of-seat');
      for(const seat of seats)seat.classList.toggle('wire-target',seat===target&&seat!==seats[drag.i]);
      return;
    }
    const seat=seats[drag.i];seat.classList.add('desk-lifted');
    positions[drag.i]={x:clamp(drag.origin.x+dx/Math.max(1,map.clientWidth-seat.offsetWidth)),y:clamp(drag.origin.y+dy/Math.max(1,map.clientHeight-seat.offsetHeight))};
    draw();
  };
  function endDrag(e){
    if(!drag||drag.pointer!==e.pointerId)return;
    const {i,moved,origin,wire}=drag;drag=null;
    if(wire){
      wire.remove();seats.forEach(seat=>seat.classList.remove('wire-target'));
      if(moved){
        suppressClick=true;
        const to=seats.indexOf(document.elementFromPoint(e.clientX,e.clientY)?.closest('.of-seat'));
        if(e.type==='pointerup'&&to>=0&&to!==i){
          // Let the browser finish the touch gesture on the existing port before rebuilding the room.
          requestAnimationFrame(()=>{if(map.isConnected)editor.connect(i,to)});
        }
      }
      return;
    }
    if(moved){
      suppressClick=true;
      if(e.type==='pointerup')remember(i);else {positions[i]=origin;draw()}
      seats[i].classList.remove('desk-lifted');
    }
    if(map.hasPointerCapture(e.pointerId))map.releasePointerCapture(e.pointerId);
  }
  map.onpointerup=endDrag;map.onpointercancel=endDrag;map.onlostpointercapture=endDrag;
  map.onclick=e=>{if(suppressClick&&e.detail!==0){e.preventDefault();e.stopPropagation();suppressClick=false}};
  map.onkeydown=e=>{
    const directions={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
    const delta=directions[e.key],seat=e.target.closest('.of-seat');
    if(!delta||!seat)return;
    e.preventDefault();const i=seats.indexOf(seat),p=positions[i],step=e.shiftKey ? .1 : .025;
    positions[i]={x:clamp(p.x+delta[0]*step),y:clamp(p.y+delta[1]*step)};draw();remember(i);
  };
  const observer=new ResizeObserver(draw);observer.observe(map);seats.forEach(seat=>observer.observe(seat));draw();
  return {
    dispose(){observer.disconnect()},
    place(i,x,y){
      const rect=map.getBoundingClientRect(),seat=seats[i];
      positions[i]={x:clamp((x-rect.left-seat.offsetWidth/2)/Math.max(1,map.clientWidth-seat.offsetWidth)),y:clamp((y-rect.top-seat.offsetHeight/2)/Math.max(1,map.clientHeight-seat.offsetHeight))};
      draw();remember(i);
    },
    reset(){try{localStorage.removeItem(storageKey)}catch{notice.textContent='Não foi possível guardar a organização inicial.'}
      defaults.forEach((p,i)=>positions[i]={...p});draw()}
  };
}

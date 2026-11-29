// Keep the original select as the form control, including its labels, validation and change listeners.
(() => {
  let open=null;
  const fold=value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('pt-BR');
  const selectable=target=>target instanceof HTMLSelectElement&&!target.disabled&&!target.multiple&&target.size<=1;
  function close(restore=false){
    if(!open)return;
    const {select,panel,observer}=open;
    open=null;
    observer.disconnect();
    select.removeAttribute('aria-expanded');
    select.removeAttribute('aria-controls');
    select.removeAttribute('aria-activedescendant');
    panel.remove();
    if(restore&&select.isConnected)select.focus({preventScroll:true});
  }
  function place(){
    if(!open)return;
    const {select,panel,list,search}=open;
    const rect=select.getBoundingClientRect(),view=window.visualViewport;
    if(!select.isConnected||!select.getClientRects().length||select.disabled){close();return}
    const top=view?.offsetTop||0,left=view?.offsetLeft||0,height=view?.height||innerHeight,width=view?.width||document.documentElement.clientWidth;
    const below=top+height-rect.bottom-8,above=rect.top-top-8;
    const up=below<190&&above>below;
    panel.style.width=Math.min(width-16,Math.max(220,rect.width))+'px';
    list.style.maxHeight=Math.max(44,Math.min(320,(up?above:below)-(search.hidden?12:64)))+'px';
    panel.style.left=Math.max(left+8,Math.min(rect.left,left+width-8-panel.offsetWidth))+'px';
    panel.style.top=(up?rect.top-panel.offsetHeight-4:rect.bottom+4)+'px';
  }
  function highlight(i,scroll){
    const {select,search,list}=open;
    const previous=list.querySelector('[data-current]');
    if(previous)delete previous.dataset.current;
    const item=list.querySelector('[data-index="'+i+'"]');
    open.active=item?i:-1;
    for(const el of [select,search]){
      if(item)el.setAttribute('aria-activedescendant',item.id);
      else el.removeAttribute('aria-activedescendant');
    }
    if(item){item.dataset.current='';if(scroll)item.scrollIntoView({block:'nearest'})}
  }
  function render(){
    const {select,list,search}=open;
    list.replaceChildren();
    const query=fold(search.value.trim());
    let previousGroup=null;
    const enabled=[];
    for(const option of select.options){
      const group=option.parentElement instanceof HTMLOptGroupElement?option.parentElement:null;
      if(option.hidden||group?.hidden||!fold(option.label).includes(query))continue;
      if(group&&group!==previousGroup){const heading=document.createElement('div');heading.className='choice-group';heading.textContent=group.label;heading.setAttribute('role','presentation');list.append(heading)}
      previousGroup=group;
      const item=document.createElement('div'),i=option.index;
      item.id='atenda-choice-'+i;item.dataset.index=i;item.setAttribute('role','option');
      item.setAttribute('aria-selected',String(option.selected));item.textContent=option.label;
      if(option.disabled||group?.disabled)item.setAttribute('aria-disabled','true');else enabled.push(i);
      list.append(item);
    }
    if(!list.childElementCount){const status=document.createElement('div');status.className='choice-group';status.setAttribute('role','status');status.textContent='Nenhuma opção encontrada.';list.append(status)}
    open.enabled=enabled;place();
    if(open)highlight(enabled.includes(select.selectedIndex)?select.selectedIndex:enabled[0]??-1,true);
  }
  function choose(index){
    if(!open.enabled.includes(index))return;
    const {select}=open,changed=select.selectedIndex!==index;
    select.selectedIndex=index;close(true);
    if(changed){
      select.dispatchEvent(new Event('input',{bubbles:true}));
      select.dispatchEvent(new Event('change',{bubbles:true}));
    }
  }
  function show(select){
    close();
    const panel=document.createElement('div');
    panel.className='atenda-choice-panel';
    const list=document.createElement('div');
    list.id='atenda-choice-options';list.className='choice-options';list.setAttribute('role','listbox');
    const label=select.getAttribute('aria-label')||select.labels?.[0]?.firstChild?.textContent?.trim()||'Opções';
    list.setAttribute('aria-label',label);
    const search=document.createElement('input');search.type='search';search.placeholder='Buscar opção…';
    search.setAttribute('aria-label','Buscar em '+label);search.autocomplete='off';
    search.setAttribute('role','combobox');search.setAttribute('aria-expanded','true');search.setAttribute('aria-autocomplete','list');search.setAttribute('aria-controls',list.id);
    search.hidden=select.options.length<7;
    search.oninput=render;
    list.onmousedown=e=>e.preventDefault();
    list.onclick=e=>{const item=e.target.closest('[data-index]');if(item)choose(Number(item.dataset.index))};
    panel.append(search,list);
    (select.closest('dialog')||document.body).append(panel);
    if(panel.showPopover){panel.popover='manual';panel.showPopover()}
    const observer=new MutationObserver(()=>{
      if(!select.isConnected||select.disabled||!select.getClientRects().length)close();
      else render();
    });
    observer.observe(select,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['selected','disabled','hidden','label']});
    open={select,panel,list,search,observer,active:-1,enabled:[],prefix:'',time:0};
    select.setAttribute('aria-expanded','true');select.setAttribute('aria-controls',list.id);
    select.focus({preventScroll:true});render();
  }
  document.addEventListener('mousedown',e=>{if(e.button===0&&selectable(e.target))e.preventDefault()},true);
  document.addEventListener('click',e=>{
    if(selectable(e.target)){
      e.preventDefault();
      if(open?.select===e.target)close();else show(e.target);
    }
  },true);
  document.addEventListener('pointerdown',e=>{
    if(open&&e.target!==open.select&&!open.panel.contains(e.target))close();
  },true);
  document.addEventListener('focusin',e=>{
    if(open&&e.target!==open.select&&!open.panel.contains(e.target))close();
  });
  document.addEventListener('keydown',e=>{
    const select=selectable(e.target)?e.target:null;
    if(!open){
      if(select&&[' ','Enter','ArrowDown','ArrowUp','F4'].includes(e.key)){e.preventDefault();show(select)}
      return;
    }
    const {enabled,active,search,panel}=open;
    if(!select&&!panel.contains(e.target))return;
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close(true);return}
    if(e.key==='Tab'){close(e.target===search);return}
    if(e.key==='Enter'||(e.key===' '&&e.target!==search)){e.preventDefault();if(active>=0)choose(active);return}
    if(!enabled.length&&e.key.startsWith('Arrow')){e.preventDefault();return}
    let pos=enabled.indexOf(active);
    if(e.key==='ArrowDown')pos=Math.min(enabled.length-1,pos+1);
    else if(e.key==='ArrowUp')pos=Math.max(0,pos-1);
    else if(e.key==='Home'&&e.target!==search)pos=0;
    else if(e.key==='End'&&e.target!==search)pos=enabled.length-1;
    else if(e.key.length===1&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&e.target!==search){
      e.preventDefault();
      if(!search.hidden){search.focus();search.value=e.key;render();return}
      const now=Date.now();open.prefix=(now-open.time<700?open.prefix:'')+fold(e.key);open.time=now;
      const i=enabled.find(i=>fold(open.select.options[i].label).startsWith(open.prefix));if(i!=null)highlight(i,true);
      return;
    }else return;
    e.preventDefault();highlight(enabled[pos],true);
  },true);
  document.addEventListener('close',e=>{if(open&&e.target.contains(open.select))close()},true);
  document.addEventListener('scroll',e=>{if(open&&!open.panel.contains(e.target))place()},true);
  window.addEventListener('resize',place);window.visualViewport?.addEventListener('resize',place);
  // Periodic refreshes can replace the form while a list is open.
  new MutationObserver(()=>{if(open&&!open.select.isConnected)close()}).observe(document.documentElement,{subtree:true,childList:true});
})();

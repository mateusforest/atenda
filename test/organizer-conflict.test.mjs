import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

const source=readFileSync(new URL('../dist/dot-home.js',import.meta.url),'utf8');
function editor(kind,existing){
  let Home,activeForm,requests=[];
  const dialog={open:true,close(){this.open=false}};
  const context={Intl,HTMLElement:class {},customElements:{define(_name,type){Home=type}},
    crypto:{randomUUID},dialog,dc:{querySelector:()=>activeForm},esc:value=>value,
    modal(){
      if(activeForm)activeForm.isConnected=false;
      const button={type:'submit',disabled:false},status={};
      const fields=Object.fromEntries(['title','responsible','channel','plannedDate','plannedTime','nextAction','publicTitle'].map(k=>[k,{value:''}]));
      activeForm={isConnected:true,elements:fields,querySelector:s=>s==='button'?button:status};
    }
  };
  vm.runInNewContext(source,context);
  const home=new Home();
  Object.assign(home,{mode:'internal',isConnected:true,draw(){},querySelector:()=>({focus(){}}),
    doc:{rev:'first',state:{records:existing?[existing]:[]}}});
  const latest={rev:'second',canEdit:true,allowed:[kind],state:{records:existing?[{...existing,title:'Versão da equipe'}]:[]}};
  home.request=async body=>{
    requests.push(body);
    if(!body)return latest;
    if(body.rev==='first')throw Object.assign(Error('O espaço mudou.'),{status:409});
    return {...latest,rev:'third'};
  };
  home.addEntry(kind,existing);
  return {home,latest,requests,dialog,form:()=>activeForm,save:()=>activeForm.onsubmit({preventDefault(){}})};
}
test('revisão desatualizada preserva a nova atividade até a pessoa conferir e salvar',async()=>{
  const e=editor('accounting');
  const form=e.form(),button=form.querySelector('button');
  form.elements.title.value='Conferir nota';
  await e.save();
  assert.equal(button.disabled,false);
  assert.equal(button.type,'button');
  await button.onclick();
  assert.equal(form.elements.title.value,'Conferir nota');
  assert.equal(button.type,'submit');
  assert.equal(e.requests.length,2);
  await e.save();
  assert.equal(e.requests[2].rows[0].id,e.requests[0].rows[0].id);
  assert.equal(e.requests[2].rev,'second');
  assert.equal(e.dialog.open,false);
});
test('conflito na campanha abre a versão atual para revisão antes de enviar outra edição',async()=>{
  const e=editor('marketing',{id:randomUUID(),title:'Campanha',kind:'marketing'});
  e.form().elements.title.value='Minha edição';
  await e.save();
  assert.equal(e.form().elements.title.value,'Minha edição');
  await e.form().querySelector('button').onclick();
  assert.equal(e.form().elements.title.value,'Versão da equipe');
  assert.equal(e.requests.length,2);
  await e.save();
  assert.equal(e.requests[2].rev,'second');
});
test('após conflito, a perda do acesso de edição mantém o envio desativado',async()=>{
  const e=editor('accounting'),form=e.form();
  form.elements.title.value='Conferir nota';
  await e.save();
  e.latest.canEdit=false;
  await form.querySelector('button').onclick();
  await e.save();
  assert.equal(e.requests.length,2);
  assert.equal(form.querySelector('button').disabled,true);
  assert.match(form.querySelector('output').textContent,/acesso de edição/);
});

test('um registro já confirmado no servidor não é reenviado após uma resposta perdida',async()=>{
  const e=editor('accounting'),form=e.form();
  form.elements.title.value='Conferir nota';
  await e.save();
  e.latest.state.records=[e.requests[0].rows[0]];
  await form.querySelector('button').onclick();
  await e.save();
  assert.equal(e.requests.length,2);
  assert.equal(form.querySelector('button').disabled,true);
  assert.match(form.querySelector('output').textContent,/já está salvo/);
});

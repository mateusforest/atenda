import {expect,test} from './editor-fixture.mjs';

test('Administração identifica o Dot da cobrança e permite retomar uma suspensão interrompida',async({page})=>{
  const holder={agent:'titular',name:'Captação principal',status:'approved',billed:true};
  const other={agent:'segundo',name:'Captação secundária',status:'approved',billed:false};
  let fail=true;
  const requests=[];
  await page.route('**/conta.js',route=>route.fulfill({contentType:'text/javascript',body:
    "window.AtendaAuth={restore:async()=>true,access:async()=>'sessao-de-teste'};"}));
  await page.route('**/api/admin?**',async route=>{
    const action=new URL(route.request().url()).searchParams.get('action');
    if(action==='overview')return route.fulfill({json:{environment:'sandbox',total:1,offset:0,accounts:[{
      id:'empresa',company:'Empresa de teste',capture:[holder,other].filter(dot=>dot.status!=='available')
    }]}});
    if(action==='capture'){
      const request=route.request().postDataJSON();requests.push(request);
      const dot=request.agent===holder.agent?holder:other;
      if(dot===holder&&fail){
        fail=false;dot.status='suspending';
        return route.fulfill({status:503,json:{error:'Resposta pendente. Retome a suspensão.'}});
      }
      dot.status='available';
      return route.fulfill({json:{status:'available'}});
    }
    return route.fulfill({json:action==='access'?{admin:true}:action==='channel'?{state:'offline'}:{}});
  });
  await page.goto('/admin#contas');
  const prompts=[];
  page.on('dialog',async dialog=>{prompts.push(dialog.message());await dialog.accept()});
  const button=(name,action)=>page.getByRole('button',{name:name+' · '+action,exact:true});
  await button(other.name,'Suspender captação').click();
  await expect(button(other.name,'Suspender captação')).toHaveCount(0);
  expect(prompts[0]).toContain(other.name);expect(prompts[0]).not.toContain('R$ 390');
  await button(holder.name,'Suspender captação').click();
  await expect(page.locator('#account-message')).toContainText('Retome a suspensão');
  expect(prompts[1]).toContain(holder.name);expect(prompts[1]).toContain('adicional');
  await button(holder.name,'Retomar suspensão').click();
  await expect(button(holder.name,'Retomar suspensão')).toHaveCount(0);
  expect(requests).toEqual([other,holder,holder].map(dot=>({account:'empresa',agent:dot.agent,mode:'revoke'})));
});

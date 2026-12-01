import {expect,test} from './editor-fixture.mjs';

test.use({whatsappMode:'mock',portalReceipt:'editor-sale-message'});

test('menu da empresa mantém a seção no endereço, na recarga e ao voltar',async({page},info)=>{
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  if(info.project.name==='webkit-mobile')await page.setViewportSize({width:360,height:740});
  await page.goto('/portal');
  await expect(page.getByRole('heading',{name:'Visão geral',exact:true})).toBeVisible();
  const nav=page.locator('#nav');
  for(const [name,hash] of [['Conversas','conversas'],['Dots','agentes'],['WhatsApp','whatsapp'],['Meu painel','meu-painel'],['Integrações','integracoes'],['Configurações','configuracoes']]){
    const menu=page.getByRole('button',{name:'Menu',exact:true});
    if(await menu.isVisible()&&await menu.getAttribute('aria-expanded')!=='true')await menu.click();
    await nav.getByRole('button',{name:new RegExp(name)}).click();
    await expect(page).toHaveURL(new RegExp('#'+hash+'$'));
    await expect(nav.locator('[aria-current="page"]')).toContainText(name);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
  await page.reload();
  await expect(nav.locator('[aria-current="page"]')).toHaveText('Configurações');
  await page.getByRole('button',{name:'Assinatura',exact:true}).click();
  await expect(page).toHaveURL(/#assinatura$/);
  await expect(page.getByRole('heading',{name:'Mensalidade da Atenda'})).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading',{name:'Mensalidade da Atenda'})).toHaveCount(0);
  await page.goBack();
  await expect(nav.locator('[aria-current="page"]')).toHaveText('Integrações');
  await expect(page.getByRole('heading',{name:'Portais conectados'})).toBeVisible();
  expect(errors).toEqual([]);
});

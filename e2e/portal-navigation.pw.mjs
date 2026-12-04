import {readFile} from 'node:fs/promises';
import {expect,test} from './editor-fixture.mjs';

test.use({whatsappMode:'mock',portalReceipt:'editor-sale-message'});

test('menu da empresa mantém a seção no endereço, na recarga e ao voltar',async({page},info)=>{
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  if(info.project.name==='webkit-mobile')await page.setViewportSize({width:360,height:740});
  await page.route('**/api/workspace',async route=>{
    const response=await route.fetch(),body=await response.json();
    body.state.records=[
      {id:'nina',section:'leads',name:'Nina',status:'Novo'},
      {id:'davi',section:'leads',name:'Davi',status:'Qualificado'},
      {id:'bia',section:'clients',name:'Nina cliente',status:'Ativo'}
    ];
    await route.fulfill({response,json:body});
  });
  await page.goto('/portal');
  await expect(page.getByRole('heading',{name:'Visão geral',exact:true})).toBeVisible();
  const nav=page.locator('#nav');
  for(const [name,hash] of [['Conversas','conversas'],['Dots','agentes'],['WhatsApp','whatsapp'],['Meu painel','meu-painel'],['Configurações','configuracoes']]){
    const menu=page.getByRole('button',{name:'Menu',exact:true});
    if(await menu.isVisible()&&await menu.getAttribute('aria-expanded')!=='true')await menu.click();
    if(['Meu painel','Configurações'].includes(name)&&!await nav.locator('details').evaluate(d=>d.open))await nav.getByText('Mais opções').click();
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
  await expect(nav.locator('[aria-current="page"]')).toHaveText('Meu painel');
  await expect(nav.getByRole('button',{name:'Integrações'})).toHaveCount(0);
  await page.goto('/portal#integracoes');
  await expect(page).toHaveURL(/#meu-painel$/);
  await page.getByRole('textbox',{name:'Buscar nos registros'}).fill('Nina');
  const downloadPromise=page.waitForEvent('download');
  await page.getByRole('button',{name:'Exportar CSV'}).click();
  const download=await downloadPromise;
  expect(download.suggestedFilename()).toBe('Atenda-Leads.csv');
  const csv=await readFile(await download.path(),'utf8');
  expect(csv).toContain('"Nina"');
  expect(csv).not.toMatch(/Davi|Nina cliente/);
  expect(errors).toEqual([]);
});
test('a visão geral dá acesso direto às quatro áreas da empresa',async({page},info)=>{
  await page.route('**/api/workspace?action=spaces&scope=preferences',route=>route.fulfill({json:{state:{space:'company',customer:true,internal:true}}}));
  await page.goto('/portal');
  const shortcuts=page.getByRole('group',{name:'Áreas da empresa'});
  for(const [name,hash] of [['Conversas','conversas'],['Dots','agentes'],['WhatsApp','whatsapp'],['Marketing','marketing']]){
    await shortcuts.getByRole('button',{name:new RegExp('^'+name)}).click();
    await expect(page).toHaveURL(new RegExp('#'+hash+'$'));
    await page.goBack();
    await expect(shortcuts).toBeVisible();
  }
  if(info.project.name==='webkit-mobile'){
    await expect(page.locator('[data-count="total"]')).toHaveText(/\d+/);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:info.outputPath('empresa-inicio.png'),fullPage:true});
    await page.getByRole('button',{name:'Menu',exact:true}).click();
    for(const name of ['Conversas','Dots','WhatsApp','Marketing'])await expect(page.locator('#nav').getByRole('button',{name:new RegExp(name)})).toBeVisible();
    await page.screenshot({path:info.outputPath('empresa-menu.png')});
  }
});

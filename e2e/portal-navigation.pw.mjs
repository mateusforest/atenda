import {readFile} from 'node:fs/promises';
import {expect,test} from './editor-fixture.mjs';

test('voltar da equipe preserva a conta e sair abre o login mesmo com a revogação pendente',async({page})=>{
  const identity={id:'9db2bfac-bb53-4391-b91f-2d4eb6c44056',email:'equipe@example.test'};
  const session={id:identity.id,device:'grupo-teste',access_token:'token-de-teste',expires_at:2000000000};
  const cleanup=Promise.withResolvers();
  let restored=0;
  for(const [path,file] of [['portal','portal.html'],['login','acesso.html']]){
    const body=await readFile(new URL('../dist/'+file,import.meta.url),'utf8');
    await page.route(url=>url.pathname==='/'+path,route=>route.fulfill({contentType:'text/html; charset=utf-8',body}));
  }
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url()),action=url.searchParams.get('action');
    let json={};
    if(action==='config')json={url:url.origin,key:'publica-de-teste'};
    if(action==='spaces')json={state:{space:'company',internal:true,customer:true,records:[]}};
    if(action==='agents')json={team:[{id:'recepcao',model:0,name:'Recepção'}],rev:'1'};
    if(action==='device'){
      if(route.request().postDataJSON().op==='restore')restored++;
      await cleanup.promise;
    }
    await route.fulfill({json}).catch(()=>{});
  });
  await page.route('**/auth/v1/user',route=>route.fulfill({json:identity}));
  await page.route('**/auth/v1/logout*',route=>route.fulfill({json:{}}));
  await page.goto('/login');
  await page.evaluate(s=>{
    sessionStorage.setItem('atenda.conta',JSON.stringify(s));
    localStorage.setItem('atenda.dispositivo.v1',s.device);
  },session);
  try{
    await page.goto('/portal');
    const office=page.getByRole('button',{name:'Escritório dos Dots',exact:true});
    const nav=page.locator('#nav');
    await expect(page.getByRole('heading',{name:'Visão geral'})).toBeVisible();
    if(!await office.isVisible()&&await page.locator('.mobile-menu').isVisible())await page.locator('.mobile-menu').click();
    await office.click();
    await expect(page).toHaveURL(/#escritorio$/);
    await page.goBack();
    await expect(page.locator('dot-home')).toBeAttached();
    await page.getByRole('button',{name:'Rotinas da equipe'}).click();
    await expect(page.getByRole('heading',{name:'Rotinas internas'})).toBeVisible();
    await page.goBack();
    await expect(page.locator('dot-home')).toBeAttached();
    await expect(nav).toBeAttached();
    await page.locator('.workspace-menu summary').click();
    await page.getByRole('button',{name:'Sair',exact:true}).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.locator('#heading')).toHaveText('Entrar no Atenda');
    await page.goto('/portal');
    await expect(page).toHaveURL(/\/login$/);
    expect(restored).toBe(0);
  }finally{cleanup.resolve()}
});

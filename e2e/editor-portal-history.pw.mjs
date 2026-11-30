import {expect,test} from './editor-fixture.mjs';

test.use({whatsappMode:'mock',portalReceipt:'editor-sale-message'});

test('Conversas do portal atribui a mensagem original do lead ao Pós-venda uma vez',async({page,localApp})=>{
  await page.goto('/portal#conversas');
  await expect(page.getByRole('heading',{name:'Conversas',exact:true})).toBeVisible();
  await expect(page.locator('#nav .sidebtn[aria-current="page"]')).toHaveText('Conversas');
  await page.getByRole('button',{name:/Lead de teste do Editor MF/}).click();
  const original=page.locator('.bubble.out').filter({hasText:'A venda de teste da campanha Tênis azul foi registrada.'});
  await expect(original).toHaveCount(1);
  await expect(original.locator('.wa-speaker')).toHaveText('Dot de Pós-venda');
  await expect(page.locator('.bubble.out').filter({hasText:'Outra mensagem'}).locator('.wa-speaker')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Enviar',exact:true})).toBeHidden();
  const token=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('atenda.conta')).access_token);
  const headers={Authorization:'Bearer '+token};
  expect((await page.request.post('/api/inbox',{headers,data:{text:'Teste'}})).status()).toBe(405);
  expect((await page.request.get('/api/inbox?view=history&jid=550000001234%40s.whatsapp.net',{headers})).status()).toBe(404);
  expect(localApp.whatsapp.state.attempts).toBe(0);
});

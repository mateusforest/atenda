import {editorLeadName,expect,expectHandoff,fakeSale,prepareCampaign,test} from './editor-fixture.mjs';

test.use({whatsappMode:'mock'});

const brand='marca-e2e';
const title='Pós-venda do tênis';

test('envia uma vez ao lead da venda e lê a confirmação no histórico mesmo após resposta ambígua',async({page,localApp:{editor,whatsapp}})=>{
  const campaign=await prepareCampaign(page,title,brand);
  const lead=editor.state.leads[0];
  const whatsappState=whatsapp.state;
  whatsappState.connected=false;
  whatsappState.ambiguous=true;
  fakeSale(editor,lead,24990);
  await expectHandoff(campaign,title,brand);
  expect(whatsappState.attempts).toBe(0);
  whatsappState.connected=true;
  await page.getByRole('link',{name:'Abrir Conversas de teste'}).click();
  await page.getByRole('button',{name:new RegExp(editorLeadName(brand,title))}).click({timeout:15000});
  const message=page.locator('.bubbles .bubble.out');
  await expect(message).toContainText('A venda de teste da campanha '+title+' foi registrada.');
  await expect(message.getByText('Dot de Pós-venda',{exact:true})).toBeVisible();
  await expect(message).toHaveCount(1);
  expect(whatsappState.attempts).toBe(1);
});

test('bloqueia envio e histórico para destinatário fora do número de teste',async({page,localApp:{editor,whatsapp}})=>{
  const campaign=await prepareCampaign(page,title,brand);
  const lead=editor.state.leads[0];
  lead.phone='550000009999';
  fakeSale(editor,lead,24990);
  await expectHandoff(campaign,title,brand);
  expect(whatsapp.state.attempts).toBe(0);
  await page.getByRole('link',{name:'Abrir Conversas de teste'}).click();
  await expect(page.getByText('Aguardando a primeira conversa no WhatsApp.')).toBeVisible();
  const unexpected=await page.request.get('/editor-mf-local/conversas/data?view=history&jid=550000009999%40s.whatsapp.net');
  expect(unexpected.status()).toBe(404);
});

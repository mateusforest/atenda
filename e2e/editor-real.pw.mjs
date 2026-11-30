import {DatabaseSync} from 'node:sqlite';
import {campaignId,editorDraftTitle,editorLeadName,expect,expectHandoff,prepareCampaign,realEditorRequest,test} from './editor-fixture.mjs';

const whatsappMode=process.env.ATENDA_E2E_WHATSAPP_MODE||'';
test.use({realEditor:true,whatsappMode});

test('registra a venda no Editor MF real e entrega a campanha ao Pós-venda automaticamente @editor-real',async({page,localApp},testInfo)=>{
  test.skip(whatsappMode==='live'&&testInfo.project.name!=='chromium','O envio real roda uma vez, no Chromium.');
  const title=whatsappMode==='live'?'WhatsApp local · Tênis azul':'Playwright local · Tênis azul';
  const editor=localApp.editor;
  const request=(path,body)=>realEditorRequest(editor,path,body);
  const brand=await request('brands',{name:'Marca de teste Playwright'});
  const campaign=await prepareCampaign(page,title,brand.id);
  await expect(campaign.getByRole('region',{name:'Atendimento de Pós-venda'})).toHaveCount(0);
  const leadName=editorLeadName(brand.id,title);
  const [{posts},{items}]=await Promise.all([
    request('state'),request('leads/query?'+new URLSearchParams({q:leadName,limit:'10'}))
  ]);
  const drafts=posts.filter(post=>post.brandId===brand.id&&post.title===editorDraftTitle(brand.id,title));
  expect(drafts).toHaveLength(1);
  expect(drafts[0]).toMatchObject({status:'draft',channels:[]});
  expect(drafts[0].scheduledAt||null).toBeNull();
  expect(drafts[0].publishedAt||null).toBeNull();
  const leads=items.filter(lead=>lead.name===leadName&&lead.source==='atenda-teste-local');
  expect(leads).toHaveLength(1);
  expect(Boolean(leads[0].phone)).toBe(Boolean(whatsappMode));
  expect(leads[0].email||'').toBe('');
  const [editorPage]=await Promise.all([
    page.waitForEvent('popup'),campaign.getByRole('link',{name:'Registrar venda no Editor MF'}).click()
  ]);
  await expect(editorPage.getByRole('heading',{name:leadName})).toBeVisible();
  await expect(editorPage.getByText(drafts[0].title,{exact:true})).toBeVisible();
  expect(await editorPage.locator('.mk-test-sale').evaluate(panel=>panel.getBoundingClientRect().right)).toBeLessThanOrEqual(editorPage.viewportSize().width);
  const amount=editorPage.getByLabel('Valor da venda em reais');
  const register=editorPage.getByRole('button',{name:'Registrar venda de teste'});
  await amount.fill('0');
  await register.click();
  await expect(editorPage.getByRole('status')).toContainText('maior que zero');
  await expect(campaign.getByRole('region',{name:'Atendimento de Pós-venda'})).toHaveCount(0);
  await amount.fill('249,90');
  await register.click();
  await expect(editorPage.getByRole('status')).toContainText('Venda de teste registrada');
  const {handoff}=await expectHandoff(campaign,title,brand.id);
  await expect(handoff).toContainText('Marca de teste Playwright');
  const path=`leads/${leads[0].id}/test-sale`;
  const {sale}=await request(path);
  expect(sale).toMatchObject({leadId:leads[0].id,postId:drafts[0].id,brandId:brand.id,cents:24990,currency:'BRL'});
  expect((await request(path,{amount:'249.90'})).sale.id).toBe(sale.id);
  const conflicting=await editorPage.request.post(new URL('/api/marketing/'+path,editorPage.url()).href,{data:{amount:'250'}});
  expect(conflicting.status()).toBe(409);
  const db=new DatabaseSync(localApp.dbFile,{readOnly:true});
  try{
    const assignment=db.prepare(`SELECT c.post,c.lead,c.cents,h.assigned_at,h.editor_sale_id FROM editor_campaign_post_sales h
      JOIN editor_campaigns c ON c.id=h.campaign_id WHERE c.id=?`).all(campaignId(brand.id,title));
    expect(assignment).toEqual([{post:drafts[0].id,lead:leads[0].id,cents:24990,assigned_at:expect.any(Number),editor_sale_id:sale.id}]);
  }finally{db.close()}
  await page.reload();
  await expect(handoff).toContainText(leadName);
  await expect(handoff).toContainText(title);
  await expect(handoff).toContainText('249,90');
  await expect(handoff.getByRole('listitem')).toHaveCount(3);
  await editorPage.reload();
  await expect(editorPage.getByRole('status')).toContainText('249,90');
  await editorPage.screenshot({path:testInfo.outputPath('venda-editor-mf.png'),fullPage:true});
  await page.screenshot({path:testInfo.outputPath('pos-venda-editor-mf.png'),fullPage:true});
  if(whatsappMode){
    await page.getByRole('link',{name:'Abrir Conversas de teste'}).click();
    await expect(page.getByRole('heading',{name:'Conversas de teste'})).toBeVisible();
    await page.getByRole('button',{name:new RegExp(leadName)}).click({timeout:25000});
    const outgoing=page.locator('.bubbles .bubble.out');
    await expect(outgoing).toContainText('A venda de teste da campanha '+title+' foi registrada.');
    await expect(outgoing.getByText('Dot de Pós-venda',{exact:true})).toBeVisible();
    await expect(outgoing).toHaveCount(1);
    await page.screenshot({path:testInfo.outputPath('conversas-pos-venda-whatsapp.png'),fullPage:true});
  }
});

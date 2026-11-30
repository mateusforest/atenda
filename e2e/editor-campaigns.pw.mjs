import {readFile,writeFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {campaignId,completeCampaign,editorDraftTitle,editorLeadName,expect,expectHandoff,fakeSale,prepareCampaign,startDraft,test} from './editor-fixture.mjs';

const route='/editor-mf-local';
const brand='marca-e2e';
const title='Tênis azul';
const id=campaignId(brand,title);

function submit(page,origin,form){
  return page.request.post(route,{form,headers:{Origin:origin},maxRedirects:0});
}

function campaignFor(page,name){
  return page.locator('article.campaign').filter({has:page.getByRole('heading',{name,exact:true})});
}

test('do rascunho ao Pós-venda com o mesmo lead, campanha, venda e histórico',async({page,localApp})=>{
  const {campaign,handoff}=await completeCampaign(page,localApp.editor,title,brand);
  const {posts,leads,writes}=localApp.editor.state;
  expect(writes.map(write=>write.path)).toEqual(['posts','leads']);
  expect(posts).toMatchObject([{brandId:brand,title:editorDraftTitle(brand,title),status:'draft',channels:[],scheduledAt:null}]);
  expect(leads).toMatchObject([{name:editorLeadName(brand,title),source:'atenda-teste-local',phone:'',email:'',notes:expect.stringContaining(posts[0].title)}]);
  await expect(handoff).toContainText('Marca de teste');
  const history=handoff.getByText('Histórico recebido',{exact:true});
  const entries=handoff.getByRole('listitem');
  await expect(entries).toHaveCount(3);
  await history.click();
  await expect(handoff.locator('li').first()).toBeHidden();
  await history.click();
  await expect(entries.first()).toBeVisible();
  await page.reload();
  await expect(campaign.getByRole('heading',{name:'Dot de Pós-venda'})).toBeVisible();
  await expect(entries).toHaveCount(3);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
});

test('valida marca, nome e ordem das etapas, e bloqueia venda pela Atenda',async({page,localApp:{origin,editor}})=>{
  await page.goto(route);
  const draft={op:'draft',brand,title};
  const lead={op:'lead',id};
  const sale={op:'sale',id,amount:'249,90'};
  expect((await submit(page,origin,lead)).status()).toBe(409);
  expect((await submit(page,origin,sale)).status()).toBe(400);
  for(const badDraft of [{...draft,title:'   '},{...draft,title:'a'.repeat(101)},{...draft,brand:'outra-marca'}]){
    expect((await submit(page,origin,badDraft)).status()).toBe(400);
  }
  expect(editor.state.writes).toHaveLength(0);
  await startDraft(page,title,brand);
  expect((await submit(page,origin,sale)).status()).toBe(400);
  expect((await submit(page,origin,{op:'desconhecida',id})).status()).toBe(400);
  const campaign=campaignFor(page,title);
  await expect(campaign.getByRole('button',{name:'Registrar venda simulada'})).toHaveCount(0);
  await campaign.getByRole('button',{name:'Puxar lead de teste'}).click();
  await expect(campaign.getByRole('link',{name:'Registrar venda no Editor MF'})).toBeVisible();
  expect((await submit(page,origin,sale)).status()).toBe(400);
  await expect(campaign.getByRole('region',{name:'Atendimento de Pós-venda'})).toHaveCount(0);
});

test('protege a operação local e ignora requisições fora do formulário',async({page,localApp:{origin,editor}})=>{
  const draft={op:'draft',brand,title};
  expect((await fetch(origin+route)).status).toBe(401);
  await page.goto(`${route}?ok=sale&id=${id}`);
  await expect(page.getByText('O Dot de Pós-venda assumiu')).toHaveCount(0);
  expect((await submit(page,'http://localhost:8080',draft)).status()).toBe(403);
  expect((await page.request.put(route)).status()).toBe(405);
  expect((await submit(page,origin,{...draft,title:'a'.repeat(4096)})).status()).toBe(413);
  expect(editor.state.writes).toHaveLength(0);
});

test('repetição e concorrência preservam uma campanha, um lead e um encaminhamento',async({page,localApp:{origin,editor}})=>{
  await page.goto(route);
  for(const input of [{op:'draft',brand,title},{op:'lead',id}]){
    const responses=await Promise.all([submit(page,origin,input),submit(page,origin,input)]);
    expect(responses.map(response=>response.status())).toContain(303);
    expect(responses.every(response=>[303,409].includes(response.status()))).toBe(true);
  }
  await page.reload();
  const campaign=campaignFor(page,title);
  const first=fakeSale(editor,editor.state.leads[0],24990);
  await expectHandoff(campaign,title,brand);
  editor.state.sales.set(first.leadId,{...first,cents:30000});
  await page.reload();
  await expect(campaign).toHaveCount(1);
  await expect(campaign.getByRole('region',{name:'Atendimento de Pós-venda'})).toHaveCount(1);
  await expect(campaign).toContainText('249,90');
  await expect(campaign).not.toContainText('300,00');
  expect(editor.state.writes.map(write=>write.path)).toEqual(['posts','leads']);
});

test('servidor recupera a venda do Editor mesmo com o painel fechado',async({page,localApp:{editor,dbFile}})=>{
  await prepareCampaign(page,title,brand);
  await page.goto('about:blank');
  editor.state.available=false;
  const before=editor.state.saleReads;
  const sale=fakeSale(editor,editor.state.leads[0],24990);
  const db=new DatabaseSync(dbFile,{readOnly:true});
  try{
    const assignment=db.prepare('SELECT editor_sale_id FROM editor_campaign_post_sales WHERE campaign_id=?');
    await expect.poll(()=>editor.state.saleReads).toBeGreaterThan(before);
    expect(assignment.get(id)).toBeUndefined();
    editor.state.available=true;
    await expect.poll(()=>assignment.get(id)?.editor_sale_id).toBe(sale.id);
  }finally{db.close()}
  await page.goto(route);
  await expectHandoff(campaignFor(page,title),title,brand);
});

for(const status of [401,502]){
  test(`recupera rascunho e lead depois de HTTP ${status} sem duplicar`,async({page,localApp:{editor}})=>{
    await page.goto(route);
    editor.state.failNextWrite={path:'posts',status};
    await startDraft(page,title,brand);
    await expect(page.getByRole('alert')).toContainText(`HTTP ${status}`);
    await expect(page.getByLabel('Nome da campanha')).toHaveValue(title);
    const campaign=campaignFor(page,title);
    await expect(campaign).toContainText('Rascunho aguardando confirmação');
    await startDraft(page,title,brand);
    await expect(campaign).toContainText('Rascunho criado no Editor MF');
    editor.state.failNextWrite={path:'leads',status};
    await campaign.getByRole('button',{name:'Puxar lead de teste'}).click();
    await expect(page.getByRole('alert')).toContainText(`HTTP ${status}`);
    await expect(campaign).toContainText('Nenhum lead importado');
    await campaign.getByRole('button',{name:'Puxar lead de teste'}).click();
    await expect(campaign).toContainText(editorLeadName(brand,title));
    fakeSale(editor,editor.state.leads[0],24990);
    await expectHandoff(campaign,title,brand);
    expect(editor.state.posts).toHaveLength(1);
    expect(editor.state.leads).toHaveLength(1);
    expect(editor.state.writes).toHaveLength(status===401?4:2);
  });
}

test('uma gravação sem confirmação e sem registro disponível fica pendente',async({page,localApp:{editor}})=>{
  await page.goto(route);
  editor.state.failNextWrite={path:'posts',status:502,persist:false};
  await startDraft(page,title,brand);
  await expect(page.getByRole('alert')).toContainText('HTTP 502');
  await page.getByRole('button',{name:'Criar rascunho'}).click();
  await expect(page.getByRole('alert')).toContainText('O Editor ainda não confirmou o rascunho anterior');
  const campaign=campaignFor(page,title);
  await expect(campaign.getByRole('button',{name:'Puxar lead de teste'})).toHaveCount(0);
  expect(editor.state.writes).toHaveLength(1);
  expect(editor.state.posts).toHaveLength(0);
});

test('Editor fora do ar e webhook configurado bloqueiam gravação até a recuperação',async({page,localApp:{editor}})=>{
  editor.state.available=false;
  await page.goto(route);
  await expect(page.getByRole('alert')).toContainText('HTTP 503');
  await expect(page.getByRole('button',{name:'Criar rascunho'})).toBeDisabled();
  const access=await readFile(editor.access,'utf8');
  await writeFile(editor.access,JSON.stringify({...JSON.parse(access),webhooks:{marketing:{url:'https://example.invalid/'}}}));
  editor.state.available=true;
  await page.reload();
  await startDraft(page,title,brand);
  await expect(page.getByRole('alert')).toContainText('sem webhook de Marketing');
  expect(editor.state.writes).toHaveLength(0);
  await writeFile(editor.access,access);
  await startDraft(page,title,brand);
  const campaign=campaignFor(page,title);
  await expect(campaign).toContainText('Rascunho criado no Editor MF');
  expect(editor.state.posts).toHaveLength(1);
  editor.state.available=false;
  await campaign.getByRole('button',{name:'Puxar lead de teste'}).click();
  await expect(page.getByRole('alert')).toContainText('HTTP 503');
  expect(editor.state.leads).toHaveLength(0);
  editor.state.available=true;
  await campaign.getByRole('button',{name:'Puxar lead de teste'}).click();
  await expect(campaign).toContainText(editorLeadName(brand,title));
});

test('campanhas de marcas diferentes mantêm seus próprios leads, vendas e histórico',async({page,localApp:{editor}})=>{
  const otherBrand='outra-marca-e2e';
  const otherTitle='Tênis verde';
  editor.state.brands.push({id:otherBrand,name:'Outra marca'});
  const {handoff}=await completeCampaign(page,editor,title,brand);
  await startDraft(page,otherTitle,otherBrand);
  const other=campaignFor(page,otherTitle);
  await other.getByRole('button',{name:'Puxar lead de teste'}).click();
  const otherLeadName=editorLeadName(otherBrand,otherTitle);
  await expect.poll(()=>editor.state.leads.some(item=>item.name===otherLeadName)).toBe(true);
  const lead=editor.state.leads.find(item=>item.name===otherLeadName);
  fakeSale(editor,lead,8760);
  const {handoff:otherHandoff}=await expectHandoff(other,otherTitle,otherBrand,'87,60');
  await expect(otherHandoff).toContainText('Outra marca');
  await expect(otherHandoff).toContainText('87,60');
  await expect(otherHandoff).toContainText(editorLeadName(otherBrand,otherTitle));
  await expect(handoff).not.toContainText(editorLeadName(otherBrand,otherTitle));
  await expect(otherHandoff).not.toContainText(editorLeadName(brand,title));
  expect(editor.state.posts.map(post=>post.brandId)).toEqual([brand,otherBrand]);
});

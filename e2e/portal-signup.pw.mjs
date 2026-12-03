import {models} from '../dist/agent-models.mjs';
import {expect,test} from './editor-fixture.mjs';
import {marketingIntegrations} from '../lib/marketing-integrations.mjs';
import {spaceResource} from '../lib/portal-spaces.mjs';
import {randomUUID} from 'node:crypto';

test.use({whatsappMode:'mock',portalReceipt:'editor-sale-message'});

test('Marketing agenda peça e legenda na campanha e reabre pelo calendário',async({page})=>{
  const docs=new Map(),owner={id:randomUUID(),email:'marketing@example.test',email_confirmed_at:'ok'};
  const storage={read:async key=>docs.get(key),store:async(key,state,expected)=>{
    if((docs.get(key)?.rev||'')!==expected)throw Object.assign(Error('Conflito'),{status:409});
    const rev=randomUUID();docs.set(key,{state,rev});return rev;
  }};
  const queued=[];
  storage.env={WA_BRIDGE_SECRET:'aa'.repeat(32)};
  storage.request=async(url,init)=>{
    if(url.endsWith('/integrations'))return Response.json([{identifier:'instagram',id:'ig-teste',name:'Instagram da campanha'}]);
    if(url.endsWith('/upload'))return Response.json({id:'arte',path:'https://example.test/arte.jpg'});
    if(!url.endsWith('/posts'))throw Error('Chamada inesperada');
    queued.push(JSON.parse(init.body));return Response.json([{postId:'post-'+queued.length}]);
  };
  await marketingIntegrations(owner.id,'POST',{op:'save',provider:'postiz',key:'chave-ficticia-de-teste',rev:''},storage);
  await page.route('**/api/workspace*',async route=>{
    const q=new URL(route.request().url()).searchParams;
    if(q.get('action')!=='spaces')return route.fallback();
    const request=route.request();
    const result=await spaceResource(owner,q.get('scope'),request.method(),request.postDataJSON()||{},owner.id,storage);
    return route.fulfill({json:result});
  });
  await page.goto('/portal#marketing');
  const editor=page.getByRole('dialog',{name:'Editor de peças'});
  for(const [index,caption] of ['Primeira legenda','Segunda legenda'].entries()){
    await page.getByRole('button',{name:'Criar peça'}).click();
    await editor.getByLabel('Texto da peça').fill('Lançamento');
    await editor.getByText('Legenda da publicação',{exact:true}).click();
    await editor.getByLabel('Legenda para acompanhar a imagem').fill(caption);
    await editor.getByText('Planejar postagem na campanha').click();
    if(!index)await editor.getByLabel('Nome da nova campanha').fill('Campanha de verão');
    else await expect(editor.getByLabel('Campanha de destino').locator('option:checked')).toHaveText('Campanha de verão');
    await editor.getByLabel('Data da postagem').fill('2099-01-20');
    await editor.getByLabel('Horário de Brasília').fill('10:30');
    await editor.getByRole('button',{name:'Salvar para revisão'}).click();
    await expect(editor).toHaveCount(0);
  }
  const posts=page.getByRole('button',{name:'Ver peça e legenda'});
  await expect(posts).toHaveCount(2);
  await posts.last().click();
  await expect(page.getByText('Segunda legenda',{exact:true})).toBeVisible();
  await expect.poll(()=>page.getByAltText('Peça da campanha').evaluate(img=>img.naturalWidth)).toBe(1080);
  await page.reload();
  await page.getByRole('button',{name:'Ver peça · 20/01/2099 às 10:30'}).first().click();
  await expect(page.getByText('Primeira legenda',{exact:true})).toBeVisible();
  await page.reload();
  await page.getByRole('button',{name:'Revisar campanha'}).click();
  const review=page.getByRole('dialog',{name:'Aprovar publicações'});
  await review.getByLabel('Período').selectOption({label:'Semana de 19/01/2099'});
  await expect(review.getByText('Primeira legenda',{exact:true})).toBeVisible();
  expect(queued).toHaveLength(0);
  await review.getByRole('button',{name:'Aprovar 2 postagens'}).click();
  await expect(review.getByRole('status')).toContainText('2 de 2 com agendamento confirmado');
  expect(queued.map(p=>p.posts[0].value[0].content)).toEqual(['Primeira legenda','Segunda legenda']);
  expect(queued.every(p=>p.type==='schedule'&&p.date==='2099-01-20T13:30:00.000Z')).toBe(true);
  await page.reload();
  await page.getByRole('button',{name:'Revisar campanha'}).click();
  await expect(review.getByText('Agendada · Instagram da campanha')).toHaveCount(2);
  await expect(review.getByRole('button',{name:'Aprovar 0 postagens'})).toBeDisabled();

});

test('Marketing edita a peça, recupera o rascunho e exporta PNG no formato escolhido',async({page})=>{
  await page.route('**/api/workspace*',route=>{
    const query=new URL(route.request().url()).searchParams;
    if(query.get('action')==='spaces'&&query.get('scope')==='preferences')return route.fulfill({json:{state:{space:'company',customer:true,internal:true}}});
    if(query.get('action')==='spaces'&&query.get('scope')==='internal')return route.fulfill({json:{state:{records:[]},allowed:['marketing'],canEdit:true,rev:1}});
    return route.fallback();
  });
  await page.goto('/portal#marketing');
  await page.getByRole('button',{name:'Criar peça'}).click();
  const editor=page.getByRole('dialog',{name:'Editor de peças'});
  await expect(editor.locator('[data-remove="photo"]')).toBeHidden();
  await editor.getByLabel('Texto da peça').fill('Um novo lugar para chamar de seu');
  await editor.getByText('Lançamento',{exact:true}).click();
  await expect(editor.getByRole('radio',{name:'Lançamento'})).toBeChecked();
  await expect(editor.getByLabel('Texto da peça')).toHaveValue('Um novo lugar para chamar de seu');
  await expect(editor.getByLabel('Tipografia')).toHaveValue('sans-serif');
  await editor.getByLabel('Tamanho do título').fill('102');
  await editor.getByLabel('Formato').selectOption('story');
  const image=Buffer.from(await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=c.height=32;
    const ctx=c.getContext('2d');ctx.fillStyle='#007744';ctx.fillRect(0,0,32,32);
    return c.toDataURL().split(',')[1];
  }),'base64');
  await editor.getByLabel('Foto',{exact:true}).setInputFiles({name:'foto.png',mimeType:'image/png',buffer:image});
  await expect(editor.getByRole('button',{name:'Remover foto'})).toBeVisible();
  await editor.getByText('Enquadramento e luz',{exact:true}).click();
  await editor.getByLabel('Tratamento de cor').selectOption('film');
  const preview=()=>editor.locator('canvas').evaluate(canvas=>canvas.toDataURL());
  const photo=await preview();
  await editor.getByLabel('Composição').selectOption('block');
  const block=await preview();
  expect(block).not.toBe(photo);
  await editor.getByLabel('Composição').selectOption('quote');
  expect(await preview()).not.toBe(block);
  await editor.getByLabel('Linha de apoio ou autoria').fill('Equipe Aurora');
  const illustrated=await preview();
  await editor.getByText('Legenda da publicação',{exact:true}).click();
  const caption=editor.getByLabel('Legenda para acompanhar a imagem');
  await expect(editor.getByRole('button',{name:'Copiar legenda'})).toBeDisabled();
  await caption.fill('Conheça o novo espaço da Aurora.');
  expect(await preview()).toBe(illustrated);
  await editor.getByRole('button',{name:'Copiar legenda'}).click();
  await expect(editor.getByRole('status')).toHaveText(/Legenda (copiada|selecionada)/);
  await editor.getByRole('button',{name:/Salvar rascunho/}).click();
  await expect(editor.getByText('Rascunho salvo neste navegador.')).toBeVisible();
  await editor.getByRole('button',{name:'Fechar'}).click();
  await page.reload();
  await page.getByRole('button',{name:'Criar peça'}).click();
  await expect(editor.getByText('Rascunho deste navegador aberto.')).toBeVisible();
  await expect(editor.getByLabel('Texto da peça')).toHaveValue('Um novo lugar para chamar de seu');
  await expect(editor.getByLabel('Composição')).toHaveValue('quote');
  await expect(editor.getByRole('radio',{name:'Lançamento'})).toBeChecked();
  await expect(editor.getByLabel('Tamanho do título')).toHaveValue('102');
  await expect(editor.getByLabel('Linha de apoio ou autoria')).toHaveValue('Equipe Aurora');
  await editor.getByText('Legenda da publicação',{exact:true}).click();
  await expect(caption).toHaveValue('Conheça o novo espaço da Aurora.');
  await expect(editor.getByRole('button',{name:'Remover foto'})).toBeVisible();
  const promise=page.waitForEvent('download');await editor.getByRole('button',{name:'Baixar PNG'}).click();
  const file=await (await promise).createReadStream(),chunks=[];
  for await(const chunk of file)chunks.push(chunk);
  const png=Buffer.concat(chunks);expect(png.subarray(1,4).toString()).toBe('PNG');
  expect([png.readUInt32BE(16),png.readUInt32BE(20)]).toEqual([1080,1920]);
});

test('checkout exibe o desconto antes do aceite e libera a isenção sem pagamento',async({page})=>{
  await page.addInitScript(()=>sessionStorage.setItem('atenda.conta',JSON.stringify({access_token:'fixture',expires_at:Date.now()/1000+600})));
  let order;
  let benefit={id:'beneficio-teste',kind:'discount',cycles:2,reduction:9800,total:39200};
  await page.route('**/api/billing',route=>{
    if(route.request().method()==='POST')order=route.request().postDataJSON();
    return route.fulfill({json:{config:{stripe:true},basePrice:49000,extraPrice:19000,configuredSeats:1,benefit}});
  });
  await page.goto('/checkout');
  await expect(page.locator('[data-total]')).toHaveText(/392,00/);
  await expect(page.locator('[data-benefit-term]')).toHaveText(/2 mensalidades.*490,00/);
  await page.getByRole('checkbox',{name:/Autorizo/}).check();
  await page.getByRole('button',{name:'Continuar para pagamento'}).click();
  await expect.poll(()=>order).toMatchObject({op:'start',benefitId:'beneficio-teste',accepted:true});
  benefit={kind:'exemption',until:'2026-12-31'};
  await page.reload();
  await expect(page.getByRole('heading',{name:'Isenção temporária'})).toBeVisible();
  await expect(page.getByText(/31\/12\/2026/)).toBeVisible();
  await expect(page.getByRole('button',{name:'Continuar para pagamento'})).toHaveCount(0);
});

test('checkout confirma o total dos Dots cadastrados e mostra a opção de Captação',async({page})=>{
  await page.addInitScript(()=>sessionStorage.setItem('atenda.conta',JSON.stringify({access_token:'fixture',expires_at:Date.now()/1000+600})));
  let order;
  await page.route('**/api/billing',route=>{
    if(route.request().method()==='POST')order=route.request().postDataJSON();
    return route.fulfill({json:{config:{stripe:true},basePrice:49000,extraPrice:19000,capturePrice:39000,configuredSeats:3,
      subscription:{method:'stripe',status:'expired',invoices:[]}}});
  });
  await page.goto('/checkout');
  await expect(page.getByText('3 Dots padrão · 1 incluído + 2 adicionais')).toBeVisible();
  await expect(page.getByRole('heading',{name:/Pessoal/i})).toHaveCount(0);
  await expect(page.locator('[data-total]')).toHaveText(/870,00/);
  await expect(page.getByRole('heading',{name:'Expirada'})).toHaveCount(0);
  await page.getByRole('checkbox',{name:/Adicionar por/}).check();
  await expect(page.locator('[data-total]')).toHaveText(/1.260,00/);
  await page.getByRole('checkbox',{name:/Autorizo/}).check();
  await page.getByRole('button',{name:'Continuar para pagamento'}).click();
  await expect.poll(()=>order).toMatchObject({op:'start',seats:3,amount:126000,capture:true,accepted:true});
});

test('conta Pessoal contrata somente sua mensalidade de R$ 89,90',async({page})=>{
  await page.addInitScript(()=>sessionStorage.setItem('atenda.conta',JSON.stringify({access_token:'fixture',expires_at:Date.now()/1000+600})));
  let order;
  await page.route('**/api/billing',route=>{
    if(route.request().method()==='POST')order=route.request().postDataJSON();
    return route.fulfill({json:{accountType:'personal',config:{stripe:true},basePrice:8990,configuredSeats:1}});
  });
  await page.goto('/checkout?captacao=1');
  await expect(page.getByRole('heading',{name:'Assinatura pessoal'})).toBeVisible();
  await expect(page.locator('[data-total]')).toHaveText(/89,90/);
  await expect(page.getByText(/Captação Ativa|Contratar Empresa|Grátis/)).toHaveCount(0);
  await page.getByRole('checkbox',{name:/Autorizo/}).check();
  await page.getByRole('button',{name:'Continuar para pagamento'}).click();
  await expect.poll(()=>order).toMatchObject({op:'start',seats:1,amount:8990,accepted:true});
  expect(order.capture).toBeUndefined();
});

test('Escritório mostra só o Dot ativo mesmo com um rascunho antigo de demonstração',async({page})=>{
  const id='11ddbf63-56e7-4fe5-a672-82100dbc0328';
  const team=[{id,model:0,name:'Dot da empresa',licensed:true},
    {id:'11ddbf63-56e7-4fe5-a672-82100dbc0329',model:3,name:'Dot pausado',licensed:true,paused:true}];
  await page.route('**/api/workspace?action=agents',route=>route.fulfill({json:{rev:'1',team}}));
  await page.route('**/api/workspace?action=spaces&scope=office',route=>route.fulfill({json:{rev:'1',draft:{flow:'recepcao',
    orders:{recepcao:[{role:'atendimento',id},{role:'suporte',id:''},{role:'orcamento',id:''}]}}}}));
  await page.goto('/portal#escritorio');
  await expect(page.locator('dot-office .of-map .of-seat')).toHaveCount(1);
  await expect(page.locator('dot-office .of-map')).toContainText('Dot da empresa');
  await expect(page.getByText('Modelo de exemplo',{exact:true})).toHaveCount(0);
});

test('login e cadastro aplicam a tipografia e a cor do botão principal',async({page})=>{
  for(const [path,label] of [['/login','Entrar'],['/cadastro','Criar conta']]){
    await page.goto(path);
    const submit=page.getByRole('button',{name:label,exact:true});
    await expect(submit).toBeVisible();
    await expect(submit).toHaveCSS('background-color','rgb(56, 37, 64)');
    await expect(submit).toHaveCSS('color','rgb(255, 255, 255)');
    await expect(page.locator('body')).toHaveCSS('font-family',/system-ui/);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  }
});

for(const [choice,space] of [['Para mim','personal'],['Para minha empresa','company']]){
  test(`cadastro local escolhe ${space} e dispensa CPF e CNPJ`,async({page})=>{
    let signup;
    await page.route('**/api/admin?action=signup',route=>{signup=route.request().postDataJSON();return route.fulfill({json:{accepted:true}})});
    await page.goto('/cadastro');
    await page.getByLabel('Seu nome').fill('Pessoa de teste');
    await page.getByLabel('E-mail',{exact:true}).fill('primeiro-acesso@example.test');
    await page.getByLabel('Senha',{exact:true}).fill('Senha-ficticia-2026');
    await page.getByLabel('Confirmar senha').fill('Senha-ficticia-2026');
    await expect(page.getByLabel(/CPF|CNPJ/)).toHaveCount(0);
    await page.getByRole('button',{name:'Criar conta',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Como você quer usar a Atenda?'})).toBeVisible();
    await page.getByRole('button',{name:new RegExp(choice)}).click();
    await expect(page.getByRole('heading',{name:'Confira seu e-mail'})).toBeVisible();
    expect(signup).toMatchObject({name:'Pessoa de teste',spaces:{space,customer:true,internal:true}});
  });
}

test('nova empresa configura um Dot, abre o QR e chega ao Marketing',async({page},testInfo)=>{
  const owner='11ddbf63-56e7-4fe5-a672-82100dbc0328';
  let changes=0,marketingRev=1;
  const records=[];
  const state={profile:{company:'',about:''},records:[],endpoints:[],sections:[]};
  await page.route('**/auth/v1/user',route=>route.fulfill({json:{id:owner,email:'nova@example.test',user_metadata:{atenda_quick_start:true}}}));
  await page.route('**/api/workspace*',route=>{
    const query=new URL(route.request().url()).searchParams;
    const action=query.get('action');
    if(action==='spaces'&&query.get('scope')==='preferences')return route.fulfill({json:{state:{space:'company',customer:true,internal:true}}});
    if(action==='spaces'&&query.get('scope')==='internal'){
      if(route.request().method()==='POST'){
        const order=route.request().postDataJSON();
        expect(order).toMatchObject({op:'append',rev:marketingRev,rows:[{kind:'marketing',title:'Campanha de teste',channel:'Instagram'}]});
        records.push(...order.rows);
        marketingRev++;
      }
      return route.fulfill({json:{state:{records},allowed:['marketing'],canEdit:true,rev:marketingRev}});
    }
    if(action==='agents')return route.fulfill({json:{rev:1,team:[{id:owner,model:0,name:'Atendimento',goal:models[0].goal,greeting:models[0].greeting,licensed:true}]}});
    if(action)return route.continue();
    if(route.request().method()==='POST'){
      const {value}=route.request().postDataJSON();
      expect(Object.keys(value).sort()).toEqual(['about','company']);
      state.profile={...state.profile,...value};changes++;
    }
    return route.fulfill({json:{rev:String(changes),email:'nova@example.test',state}});
  });
  await page.route('**/api/inbox?view=pairing',route=>route.fulfill({json:{state:'pairing',qr:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aQLsAAAAASUVORK5CYII='}}));
  await page.goto('/portal');
  await page.getByLabel('Nome da empresa').fill('Loja de teste');
  await page.getByLabel('O que sua empresa faz?').fill('Vendemos produtos e atendemos pelo WhatsApp.');
  await page.screenshot({path:testInfo.outputPath('configuracao-da-empresa.png'),fullPage:true});
  await page.getByRole('button',{name:'Salvar e conectar WhatsApp'}).click();
  await expect(page.getByRole('img',{name:'QR Code de pareamento do WhatsApp'})).toBeVisible();
  await page.getByRole('button',{name:'Fechar',exact:true}).click();
  await page.getByRole('button',{name:'Primeiros passos',exact:true}).click();
  const guide=page.getByRole('dialog');
  await expect(guide.getByText('Conecte seu WhatsApp',{exact:true})).toBeVisible();
  await expect(guide.getByText('Teste o atendimento',{exact:true})).toBeVisible();
  await guide.getByRole('button',{name:'Fechar',exact:true}).click();
  const menu=page.getByRole('button',{name:'Menu',exact:true});
  if(await menu.isVisible())await menu.click();
  await page.locator('#nav').getByRole('button',{name:'Dots',exact:true}).click();
  await expect(page.getByRole('button',{name:'Configurar Dot'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Adicionar Dot'})).toHaveCount(0);
  await page.goto('/portal');
  await page.getByRole('button',{name:'Marketing Planejar campanha',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Marketing',exact:true})).toBeVisible();
  await expect(page).toHaveURL(/#marketing$/);
  await expect(page.getByText('Rotinas da equipe',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Marcar reunião'})).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading',{name:'Campanhas',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.screenshot({path:testInfo.outputPath('marketing.png'),fullPage:true});
  await page.getByRole('button',{name:/Planejar campanha/}).click();
  const campaign=page.getByRole('dialog');
  await campaign.getByLabel('Campanha',{exact:true}).fill('Campanha de teste');
  await campaign.getByLabel('Canal',{exact:true}).fill('Instagram');
  await campaign.getByLabel('Data prevista').fill('2026-12-12');
  await campaign.getByLabel('Horário de Brasília').fill('14:30');
  await campaign.getByRole('button',{name:'Salvar',exact:true}).click();
  const calendar=page.locator('.marketing-calendar');
  await expect(calendar.getByText('Campanha de teste',{exact:true})).toBeVisible();
  await expect(calendar.getByText(/14:30 · Instagram/)).toBeVisible();
  await page.reload();
  await expect(page.getByText('Canal · Instagram')).toBeVisible();
  if(await menu.isVisible())await menu.click();
  await page.locator('#nav').getByRole('button',{name:/^WhatsApp/}).click();
  await expect(page.getByRole('heading',{name:'Conexão do número'})).toBeVisible();
  await expect(page).not.toHaveURL(/#marketing$/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.screenshot({path:testInfo.outputPath('whatsapp.png'),fullPage:true});
  expect(changes).toBe(1);
});

test('pareamento pelo número mantém o QR disponível e aguarda a confirmação no WhatsApp',async({page},testInfo)=>{
  const attempts=[];
  let linked=false;
  await page.route('**/api/inbox?view=status',route=>route.fulfill({json:{state:linked?'connected':'offline',canPair:true}}));
  await page.route('**/api/inbox?view=pairing',route=>{
    const body=route.request().method()==='POST'?route.request().postDataJSON():{};
    if(body.op==='pairPhone'){
      attempts.push(body.phone);
      return route.fulfill({json:{state:'code',code:'AB12CD34'}});
    }
    return route.fulfill({json:{state:'pairing',canPairByPhone:true,qr:'data:image/png;base64,YQ=='}});
  });
  await page.goto('/portal');
  await page.getByRole('button',{name:'Abrir conexão do WhatsApp'}).click();
  const reconnect=page.getByRole('button',{name:'Reconectar WhatsApp'});
  await expect(reconnect).toHaveCSS('background-color','rgb(217, 237, 105)');
  await page.screenshot({path:testInfo.outputPath('conectar-whatsapp.png'),fullPage:true,animations:'disabled'});
  await reconnect.click();
  const pairing=page.locator('atenda-whatsapp[account]');
  await pairing.getByRole('button',{name:'Conectar pelo número'}).click();
  await pairing.getByRole('button',{name:'Usar QR Code'}).click();
  await expect(pairing.getByRole('img')).toBeVisible();
  await pairing.getByRole('button',{name:'Conectar pelo número'}).click();
  await pairing.getByLabel('Número do WhatsApp').fill('+55 (54) 99999-9999');
  await pairing.getByRole('button',{name:'Gerar código'}).click();
  await expect(pairing.getByText('AB12-CD34')).toBeVisible();
  expect(attempts).toEqual(['+5554999999999']);
  linked=true;
  await expect(page.getByRole('button',{name:'Abrir conversas',exact:true})).toBeVisible({timeout:13000});
  await expect(pairing.getByText('AB12-CD34')).toHaveCount(0);
});

test('conta existente mantém sua equipe e não refaz o primeiro acesso',async({page})=>{
  const team=['Recepção','Suporte'].map((name,index)=>({id:`11ddbf63-56e7-4fe5-a672-82100dbc032${index}`,model:0,name,goal:models[0].goal,licensed:true}));
  const writes=[];
  page.on('request',request=>{if(request.method()==='POST'&&request.url().includes('/api/workspace'))writes.push(request.url())});
  await page.route('**/api/workspace?action=spaces&scope=preferences',route=>route.fulfill({json:{state:{space:'company',customer:true,internal:true}}}));
  await page.route('**/api/workspace?action=agents',route=>route.fulfill({json:{rev:1,team}}));
  await page.goto('/portal#agentes');
  await expect(page.getByRole('heading',{name:'Minha equipe',exact:true})).toBeVisible();
  for(const dot of team)await expect(page.getByRole('heading',{name:dot.name,exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Abrir escritório'})).toBeVisible();
  await page.goto('/portal#visao-geral');
  await expect(page.getByRole('heading',{name:'Visão geral'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Vamos configurar seu atendimento'})).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'Conversas recentes'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Marketing Planejar campanha',exact:true})).toBeVisible();
  await expect(page.locator('office-glimpse')).toHaveCount(0);
  await page.getByRole('button',{name:'Dots Gerenciar equipe'}).click();
  for(const dot of team)await expect(page.getByRole('heading',{name:dot.name,exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Abrir escritório'})).toBeVisible();
  expect(writes).toEqual([]);
});


test('três vagas abrem o briefing e só ativam o adicional após confirmar a cotação',async({page})=>{
  const owner='11ddbf63-56e7-4fe5-a672-82100dbc0328';
  let team=[{id:owner,model:0,name:'Atendimento',goal:models[0].goal,greeting:models[0].greeting,licensed:true}];
  let rev=1;
  const billing=[];
  await page.route('**/auth/v1/user',route=>route.fulfill({json:{id:owner,email:'empresa@example.test',user_metadata:{atenda_quick_start:true}}}));
  await page.route('**/api/workspace?action=spaces&scope=preferences',route=>route.fulfill({json:{state:{space:'company',customer:true,internal:true}}}));
  await page.route('**/api/workspace?action=agents',route=>{
    if(route.request().method()==='POST'){
      const order=route.request().postDataJSON();
      expect(order.rev).toBe(rev);
      expect(order.team.at(-1).licensed).toBe(false);
      team=order.team;rev++;
    }
    return route.fulfill({json:{rev,team}});
  });
  await page.route('**/api/billing',route=>{
    if(route.request().method()!=='POST')return route.continue();
    const order=route.request().postDataJSON();
    billing.push(order.op);
    expect(order.agent).toBe(team.at(-1).id);
    if(order.op==='seat-preview')return route.fulfill({json:{offer:{id:'cotacao-e2e',environment:'sandbox',due:9500,monthly:68000,upgrade:true,renewal:1800000000,target:2}}});
    expect(order.offer).toBe('cotacao-e2e');
    team=team.map(dot=>dot.id===order.agent?{...dot,licensed:true,seatContract:'contrato-e2e'}:dot);
    return route.fulfill({json:{activated:true}});
  });
  await page.goto('/portal#agentes');
  const slots=page.getByRole('button',{name:/Dots? adiciona.* disponív/});
  await expect(slots).toContainText('3 Dots adicionais disponíveis');
  await slots.first().click();
  await expect(page.getByRole('heading',{name:'Contratar Dot adicional'})).toBeVisible();
  await expect(page.getByText('Captação Ativa · + R$ 390/mês')).toHaveCount(0);
  expect(team).toHaveLength(1);
  expect(billing).toEqual([]);
  await page.getByRole('button',{name:'Fechar',exact:true}).click();
  await expect(slots).toContainText('3 Dots adicionais disponíveis');
  expect(team).toHaveLength(1);
  await slots.first().click();
  await page.getByLabel('Função principal').selectOption('suporte');
  await page.getByRole('button',{name:'Salvar e ver contratação'}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByText(/680,00/)).toBeVisible();
  await expect(dialog.getByText(/95,00/)).toBeVisible();
  expect(billing).toEqual(['seat-preview']);
  expect(team.at(-1).licensed).toBe(false);
  await dialog.getByRole('button',{name:'Confirmar valor e ativar'}).click();
  await expect(page.getByText('Ativo no plano',{exact:true})).toBeVisible();
  await expect(slots).toContainText('2 Dots adicionais disponíveis');
  expect(billing).toEqual(['seat-preview','seat-confirm']);
});

test('Dot incluído conserva a aparência e salva o briefing sem contratar uma vaga',async({page})=>{
  let team=[],rev='';
  const writes=[],charges=[];
  await page.route('**/api/workspace?action=spaces&scope=preferences',route=>route.fulfill({json:{state:{space:'company',customer:true,internal:true}}}));
  await page.route('**/api/workspace?action=agents',route=>{
    if(route.request().method()==='POST'){
      const body=route.request().postDataJSON();
      writes.push(body.mode);team=body.team;rev=String(writes.length);
    }
    return route.fulfill({json:{team,rev}});
  });
  page.on('request',request=>{if(request.method()==='POST'&&request.url().endsWith('/api/billing'))charges.push(request.url())});
  await page.goto('/portal#agentes');
  await expect(page.getByText('A configurar',{exact:true})).toBeVisible();
  expect(team[0]).toMatchObject({licensed:true,needsBriefing:true,goal:''});
  const hue=team[0].avatarHue,id=team[0].id;
  await page.reload();
  await page.getByRole('button',{name:'Configurar Dot',exact:true}).click();
  await expect(page.getByLabel('Função principal')).toHaveValue('');
  await page.getByLabel('Função principal').selectOption('atendimento');
  await page.getByLabel('Segunda função').selectOption('agendamento');
  await page.getByLabel('Qual é o objetivo?').fill('Marcar visitas aos imóveis disponíveis.');
  await page.getByLabel('Calmo',{exact:true}).check();
  const preview=page.locator('[data-opening]');
  await expect(preview).toContainText('Vamos por partes');
  const opening=await preview.innerText();
  await expect(page.locator('.briefing-preview')).toHaveCSS('background-color','rgb(242, 235, 247)');
  await page.getByRole('button',{name:'Salvar configuração'}).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(team[0]).toMatchObject({id,avatarHue:hue,pace:'Calmo',greeting:opening,licensed:true,functions:{atendimento:expect.any(String),agendamento:expect.any(String)}});
  expect(team[0].goal).toContain('Marcar visitas');
  await page.reload();
  await expect(page.getByRole('heading',{name:'Meu Dot',exact:true})).toBeVisible();
  await expect(page.getByText('A configurar',{exact:true})).toHaveCount(0);
  expect(writes).toEqual(['seed','save']);
  expect(charges).toEqual([]);
});

test('empresa restaura o Dot principal arquivado e recupera a consulta de consumo',async({page})=>{
  const id='11ddbf63-56e7-4fe5-a672-82100dbc0328';
  let team=[{id,model:0,name:'Dot Recepção',goal:models[0].goal,licensed:false,paused:true,archived:true}];
  let reads=0;
  await page.route('**/auth/v1/user',route=>route.fulfill({json:{id,email:'empresa@example.test',user_metadata:{atenda_quick_start:true}}}));
  await page.route('**/api/workspace?action=spaces&scope=preferences',route=>route.fulfill({json:{state:{space:'company',customer:true,internal:true}}}));
  await page.route('**/api/workspace?action=agents',route=>{
    if(route.request().method()==='POST')team=route.request().postDataJSON().team;
    return route.fulfill({json:{rev:'v1',team}});
  });
  await page.route('**/api/inbox?view=budget*',route=>++reads===1?route.fulfill({status:503,json:{error:'Falha temporária'}}):route.fulfill({json:{month:'2026-12',dotUsed:0,dotLimit:10000,accountUsed:0,accountLimit:50000}}));
  await page.goto('/portal#agentes');
  await page.getByRole('button',{name:'Abrir escritório'}).click();
  await expect(page).toHaveURL(/#escritorio$/);
  await page.goBack();
  await expect(page).toHaveURL(/#agentes$/);
  await page.getByRole('button',{name:'Arquivados'}).click();
  await page.getByRole('button',{name:'Restaurar'}).click();
  await page.getByRole('tab',{name:'Raciocínio e consumo'}).click();
  const retry=page.getByRole('button',{name:'Consultar limites novamente'});
  await retry.click();
  await expect(page.locator('[data-dot-cap]')).toHaveValue('10000');
  await expect(page.getByRole('button',{name:'Aplicar limites mensais'})).toBeEnabled();
  expect(team[0]).toMatchObject({archived:false,licensed:false});
});

test('equipe organiza o Dot em abas, preserva a edição e abre a mesa',async({page},testInfo)=>{
  const id='11ddbf63-56e7-4fe5-a672-82100dbc0328';
  const team=[{id,model:0,name:'Atendente',goal:models[0].goal,greeting:models[0].greeting,licensed:true}];
  await page.route('**/api/workspace?action=agents',route=>route.fulfill({json:{rev:'1',team}}));
  await page.route('**/api/workspace?action=spaces&scope=preferences',route=>route.fulfill({json:{state:{space:'company',customer:true,internal:true}}}));
  await page.route('**/api/inbox?view=budget*',route=>route.fulfill({json:{month:'2026-12',dotUsed:0,dotLimit:10000,accountUsed:0,accountLimit:50000}}));
  async function snapshot(file){
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
    await page.screenshot({path:testInfo.outputPath(file+'.png'),fullPage:true,animations:'disabled'});
  }
  await page.goto('/portal#agentes');
  await expect(page.getByRole('heading',{name:'Atendente',exact:true})).toBeVisible();
  await snapshot('equipe');
  await page.getByRole('button',{name:'Configurar',exact:true}).click();
  const identity=page.getByRole('tab',{name:'Identidade e objetivo'});
  await expect(identity).toHaveAttribute('aria-selected','true');
  await page.getByLabel('Objetivo do Dot').fill('Entender o pedido e orientar o próximo passo.');
  await identity.press('ArrowRight');
  await expect(page.getByRole('tab',{name:'Raciocínio e consumo'})).toBeFocused();
  await expect(page.locator('[data-dot-cap]')).toHaveValue('10000');
  await snapshot('consumo');
  await page.getByRole('tab',{name:'Apresentação na mesa'}).click();
  await expect(page.getByLabel('Frase ao assumir a conversa')).toBeVisible();
  await identity.click();
  await expect(page.getByLabel('Objetivo do Dot')).toHaveValue('Entender o pedido e orientar o próximo passo.');
  await page.getByRole('button',{name:'Fechar',exact:true}).click();
  await page.getByRole('button',{name:'Abrir escritório'}).click();
  await expect(page.locator('.of-seat')).toHaveCount(1);
  await snapshot('escritorio');
  await page.getByRole('button',{name:'Simular atendimento',exact:true}).filter({visible:true}).first().click();
  await expect(page.locator('.of-seat.is-current')).toHaveCount(1);
});

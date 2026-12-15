import {expect,test} from './editor-fixture.mjs';
import {randomUUID} from 'node:crypto';
import {campaignForm} from '../lib/lead-intake.mjs';

test('visitante envia interesse pelo formulário e a empresa recebe um lead autorizado',async({page})=>{
  const owner=randomUUID(),campaign=randomUUID(),panel={records:[],profile:{company:'Loja de teste'}};
  const read=async path=>({state:path.endsWith('/rotinas.json')?{records:[{id:campaign,kind:'marketing',publicTitle:'Peça seu orçamento'}]}:structuredClone(panel),rev:'1'});
  await page.route('**/api/workspace?**',async route=>{
    const req=route.request(),params=new URL(req.url()).searchParams;
    const json=await campaignForm(params.get('company'),params.get('campaign'),req.method(),req.postDataJSON(),{read,store:async(path,data)=>Object.assign(panel,data)});
    await route.fulfill({json});
  });
  await page.goto('/interesse.html?empresa='+owner+'&campanha='+campaign);
  await expect(page.getByRole('heading',{name:'Peça seu orçamento'})).toBeVisible();
  await page.getByLabel('Seu nome').fill('Ana');
  await page.getByLabel('WhatsApp com código do país').fill('+551199998888');
  await page.getByLabel(/O que você procura/).fill('Entrega amanhã');
  const checkbox=page.getByRole('checkbox');
  await expect(checkbox).not.toBeChecked();
  await page.getByRole('button',{name:'Quero receber contato'}).click();
  expect(panel.records).toHaveLength(0);
  await checkbox.check();await page.getByRole('button',{name:'Quero receber contato'}).click();
  await expect(page.getByRole('status')).toContainText('Recebemos seu pedido');
  expect(panel.records).toHaveLength(1);expect(panel.records[0].leadInterest).toBe('Entrega amanhã');
  expect(panel.records[0].captureConsent.phone).toBe('551199998888');
});

test.use({whatsappMode:'mock',portalReceipt:'editor-sale-message'});
const dot='3f0c5a52-6a0e-4e3b-9a39-0f6d0e2b7c11';
async function openCampaign(page,info,state,{narrow=info.project.name==='webkit-mobile'}={}){
  const calls=[],plan={list:null};
  if(narrow)await page.setViewportSize({width:375,height:740});
  await page.route('**/api/inbox**',async route=>{
    const url=new URL(route.request().url());
    if(route.request().method()==='POST'){
      const body=route.request().postDataJSON();calls.push(body);
      Object.assign(state,{enabled:body.enabled,agent:body.agent,reason:''},body.plan?{plan:body.plan}:{});return route.fulfill({json:state});
    }
    return url.searchParams.get('view')==='captureStatus'?route.fulfill({json:state}):route.fallback();
  });
  await page.route('**/api/workspace?**',async route=>{
    const action=new URL(route.request().url()).searchParams.get('action'),body=route.request().postDataJSON?.();
    if(action==='lead-import'){plan.list=body;return route.fulfill({json:{added:body.rows.length-1,updated:0,existing:0,blocked:1}})}
    if(action!=='capture')return route.fallback();
    calls.push(body);
    if(body.op==='presentation')return route.fulfill({json:{id:dot,name:body.name}});
    return route.fulfill({json:{examples:[{name:'Ana',written:true,text:'Oi, Ana! Aqui é da Imobiliária Teste. Posso te mostrar o apartamento no Centro?\n\nSe não quiser receber mensagens, responda SAIR.'}],fallback:'Olá, Ana!',followup:'Oi, Ana!',approval:'a'.repeat(64)}});
  });
  await page.goto('/portal');
  await expect(page.getByRole('heading',{name:'Visão geral',exact:true})).toBeVisible();
  await page.evaluate(async id=>{
    const {models}=await import('/agent-models.mjs');
    data.team.push({id,name:'Dot de Captação',model:models.findIndex(m=>m.premium),licensed:true,goal:'',greeting:''});
    openCapture(id);
  },dot);
  return {calls,saved:plan,fits:()=>page.evaluate(()=>{const d=document.querySelector('dialog[open]');return d.scrollWidth<=d.clientWidth&&document.documentElement.scrollWidth<=innerWidth})};
}

test('lista real é conferida, ganha uma declaração única e mostra os bloqueados',async({page},info)=>{
  const {saved,fits}=await openCampaign(page,info,{enabled:false,agent:null,progress:{queue:0}});
  await page.getByRole('button',{name:'Importar lista de contatos'}).click();
  await page.getByLabel('Arquivo da lista').setInputFiles({name:'leads.csv',mimeType:'text/csv',
    buffer:Buffer.from('Data;Cliente;Celular;Interesse\n01/12;Ana;(11) 99876-5432;Casa\n02/12;Bia;11987654321;\n02/12;Ana;11 99876-5432;\n03/12;Caio;123;')});
  const box=page.locator('#lead-import');
  await expect(box.locator('[data-review]')).toContainText(/2\s*válidos\s*1\s*repetidos\s*1\s*inválidos/);
  await expect(box).not.toContainText(/null|undefined/);
  await expect(box.getByLabel('Coluna do telefone')).toHaveValue('2');
  await expect(box.getByRole('checkbox',{name:/Declaro que cada pessoa/})).not.toBeChecked();
  await box.getByText('Adicionar um contato').click();
  await box.getByLabel('Nome',{exact:true}).fill('Carlos');await box.getByLabel('WhatsApp com DDD').fill('11 97777-6666');
  await box.getByRole('button',{name:'Adicionar à lista'}).click();
  await box.getByRole('checkbox',{name:/Declaro que cada pessoa/}).check();
  await box.getByRole('button',{name:'Salvar 3 contatos'}).click();
  await expect(box.getByRole('status')).toContainText('de onde veio');expect(saved.list).toBeNull();
  await box.getByLabel('De onde veio a autorização').fill('Formulário do site');
  expect(await fits()).toBe(true);
  await page.screenshot({path:info.outputPath('importacao.png')});
  await box.locator('[data-save]').scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('importacao-fim.png')});
  await box.getByRole('button',{name:'Salvar 3 contatos'}).click();
  await expect(box.getByRole('status')).toContainText('1 bloqueado');
  expect(saved.list.rows.map(r=>r.phone)).toEqual(['+5511977776666','+5511998765432','+5511987654321']);
  expect(saved.list.declaration.origin).toBe('Formulário do site');
});

test('campanha só inicia depois de aprovar os exemplos da abordagem atual',async({page},info)=>{
  const {calls,fits}=await openCampaign(page,info,{enabled:false,agent:null,progress:{queue:12}});
  const form=page.locator('.capture-settings form');
  await form.getByRole('textbox',{name:'Objetivo'}).fill('Marcar visita');
  await form.getByLabel('Produto ou oferta').fill('Apartamento de 2 quartos no Centro');
  await form.getByLabel('Sáb').check();await form.getByLabel('Mensagens por dia').fill('20');
  await form.getByLabel('PDF de até 2 MB').setInputFiles({name:'Residencial.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4')});
  await expect(form.locator('[data-pdf]')).toContainText('Residencial.pdf');
  await page.screenshot({path:info.outputPath('campanha-nova.png')});
  await form.getByRole('button',{name:'Gerar exemplos'}).click();
  await expect(form.getByRole('button',{name:'Aprovar e iniciar'})).toBeVisible();
  await form.getByLabel('Produto ou oferta').fill('Casa no Centro');
  await expect(form.getByRole('button',{name:'Aprovar e iniciar'})).toHaveCount(0);
  await form.getByRole('button',{name:'Gerar exemplos'}).click();
  await form.getByRole('button',{name:'Aprovar e iniciar'}).scrollIntoViewIfNeeded();
  expect(await fits()).toBe(true);
  await page.screenshot({path:info.outputPath('campanha-exemplos.png')});
  await form.getByRole('button',{name:'Aprovar e iniciar'}).click();
  await expect(page.getByRole('heading',{name:'Campanha ativa'})).toBeVisible();
  const start=calls.at(-1);
  expect(start.enabled).toBe(true);expect(start.plan.approval).toHaveLength(64);expect(start.plan.schedule).toMatchObject({perDay:20,days:[1,2,3,4,5,6]});
  expect(start.plan.presentation.name).toBe('Residencial.pdf');
});

test('painel mostra o andamento, o motivo da pausa e os leads prontos',async({page},info)=>{
  const {defaultPlan}=await import('../dist/capture-rules.mjs'),plan={...defaultPlan('2026-12-15'),approval:'a'.repeat(64)};
  const state={enabled:true,agent:dot,plan,monthly:{used:42,limit:300},counts:{sent:41,unconfirmed:1},
    progress:{queue:58,sent:42,replied:17,hot:3,stopped:2,today:9,todayLimit:15,next:Date.parse('2026-12-15T17:20:00Z')},
    results:[{name:'Ana Souza',phone:'5511998765432',jid:'5511998765432@s.whatsapp.net',temperature:'quente',reason:'Quer visitar no sábado.',summary:'Apartamento de 2 quartos no Centro, até R$ 450 mil.',answers:[{question:'Você procura compra, aluguel ou investimento?',answer:'Compra'}]}]};
  const {calls,fits}=await openCampaign(page,info,state);
  const panel=page.getByRole('region',{name:'Andamento da campanha'});
  await expect(panel).toContainText(/58\s*na fila\s*42\s*enviados\s*17\s*responderam\s*3\s*quentes\s*2\s*pediram para sair/);
  await expect(panel).toContainText('14:20');await expect(panel).toContainText('Quer visitar no sábado.');
  expect(await fits()).toBe(true);
  await page.screenshot({path:info.outputPath('painel.png')});
  await panel.getByRole('button',{name:'Pausar'}).click();
  await expect(panel.getByRole('button',{name:'Retomar'})).toBeVisible();
  expect(calls.at(-1)).toEqual({op:'captureConfigure',agent:dot,enabled:false});
  state.reason='O número ficou desconectado. Reconecte o WhatsApp antes de retomar.';
  await panel.getByRole('button',{name:'Retomar'}).click();
  await expect(page.getByRole('heading',{name:'Campanha ativa'})).toBeVisible();
  expect(calls.at(-1)).toEqual({op:'captureConfigure',agent:dot,enabled:true});
  await panel.getByRole('button',{name:'Abrir conversa'}).click();
  await expect(page).toHaveURL(/#conversa=5511998765432%40s\.whatsapp\.net$/);
});

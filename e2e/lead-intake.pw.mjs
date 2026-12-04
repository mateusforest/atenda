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

test('importação no Dot permite revisar cada autorização e completar uma linha manual',async({page})=>{
  await page.goto('/interesse.html');
  await page.evaluate(async()=>{
    const {openLeadImport}=await import('/lead-import.mjs');
    openLeadImport((_title,html)=>{document.body.innerHTML=html},async rows=>{
      window.savedLeads=rows;return {added:rows.length,updated:0,existing:0};
    },()=>{});
  });
  await page.locator('input[type=file]').setInputFiles({name:'contatos.csv',mimeType:'text/csv',
    buffer:Buffer.from('nome,telefone\nAna,+551199998888\nBia,+551198887777')});
  const rows=page.locator('fieldset');
  await expect(rows).toHaveCount(2);await expect(rows.first().getByRole('checkbox')).not.toBeChecked();
  await rows.first().getByRole('checkbox').check();
  await page.getByRole('button',{name:'Adicionar uma linha'}).click();
  await rows.last().getByLabel('Nome').fill('Carlos');
  await rows.last().getByLabel('WhatsApp com código do país').fill('+551197776666');
  await page.getByRole('button',{name:'Salvar no painel'}).click();
  await expect(page.getByRole('status')).toContainText('3 adicionado');
  expect(await page.evaluate(()=>window.savedLeads.map(row=>row.consent))).toEqual([true,false,false]);
});

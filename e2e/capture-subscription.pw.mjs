import {expect,test} from './editor-fixture.mjs';
import {publicInfo} from '../api/billing.mjs';

test('o checkout identifica a Captação no total mensal e mantém o histórico após a suspensão',async({page})=>{
  const contract={id:'contrato-teste',method:'stripe',status:'authorized',seats:1,amount:88000,captureAmount:39000,
    invoices:[{id:'proporcional',date:'2026-09-15',status:'CAPTURED',amount:19500}]};
  await page.route('**/conta.js',route=>route.fulfill({contentType:'text/javascript',body:
    "window.AtendaAuth={restore:async()=>true,access:async()=>'sessao-de-teste'};"}));
  await page.route('**/api/billing',async route=>route.fulfill({json:{
    config:{environment:'sandbox',stripe:true},subscription:await publicInfo(contract)
  }}));
  await page.goto('/checkout');
  const summary=page.locator('.subscription-summary');
  const capture=summary.getByText(/Captação Ativa/);
  await expect(summary.locator('strong')).toHaveText(/880,00 por mês/);
  await expect(capture).toHaveText(/390,00\/mês incluídos no total/);
  await expect(page.locator('.invoice-row')).toHaveText(/Fatura paga.*195,00/);
  contract.amount=49000;contract.captureAmount=0;
  await page.reload();
  await expect(summary.locator('strong')).toHaveText(/490,00 por mês/);
  await expect(capture).toHaveCount(0);
  await expect(page.locator('.invoice-row')).toHaveText(/Fatura paga.*195,00/);
});

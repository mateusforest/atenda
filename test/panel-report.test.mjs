import test from 'node:test';
import assert from 'node:assert/strict';
import {recordsCsv} from '../dist/panel-report.mjs';

test('relatório exporta somente a seção selecionada, com valores brasileiros e texto literal',()=>{
  const csv=recordsCsv('payments',[
    {section:'payments',name:' =1+1',notes:'aspas "a";\nlinha',amount:'42.9',internal:'segredo'},
    {section:'clients',name:'outra seção'}
  ]);
  assert.match(csv,/"Valor \(R\$\)"/);
  assert.ok(csv.includes('"42,90"'));
  assert.ok(csv.includes('"\' =1+1"'));
  assert.ok(csv.includes('"aspas ""a"";\nlinha"'));
  assert.doesNotMatch(csv,/segredo|outra seção/);
  assert.equal(recordsCsv('leads',[]).split('\r\n').length,1);
});

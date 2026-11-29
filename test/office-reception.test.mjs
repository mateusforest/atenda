import test from 'node:test';
import assert from 'node:assert/strict';
import {receptionIntent,specialistGreeting} from '../dist/office-reception.mjs';

test('a recepção separa pedidos de preço e problemas descritos em português',()=>{
  for(const text of ['Qual o preço do tênis?', 'Qto tá o par?', 'Quanto sai o 39?', 'Pode me passar a cotação?', 'Queria ver os valores.']){
    assert.equal(receptionIntent(text),'orcamento',text);
  }
  for(const text of ['O tênis veio com defeito.', 'A sola descolou', 'O produto não funciona', 'Está descosturando', 'Chegou quebrado', 'Preciso de suporte.']){
    assert.equal(receptionIntent(text),'suporte',text);
  }
});

test('a recepção esclarece pedidos mistos e respeita assuntos descartados',()=>{
  assert.equal(receptionIntent('Quero saber o preço e devolver um tênis com defeito'),'both');
  assert.equal(receptionIntent('Não quero saber o preço. O meu rasgou.'),'suporte');
  assert.equal(receptionIntent('O tênis não tem defeito. Quanto custa?'),'orcamento');
  assert.equal(receptionIntent('Tenho uma dúvida sobre o tênis.'),'unclear');
  assert.equal(receptionIntent('Oi!'),'unclear');
});

test('o especialista recebe o assunto mencionado antes do esclarecimento',()=>{
  assert.match(specialistGreeting('suporte',['Queria falar do meu tênis','Veio quebrado.']),/tênis/);
  assert.doesNotMatch(specialistGreeting('orcamento',['Qual o preço da mochila?']),/tênis/);
});

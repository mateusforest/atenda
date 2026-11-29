import test from 'node:test';
import assert from 'node:assert/strict';
import {receptionIntent,specialistGreeting,quoteTurn,simulatedPaymentMethod,afterSaleTurn,requestsExchange,exchangeFeedback} from '../dist/office-reception.mjs';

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

test('orçamento preserva o modelo e só transfere com confirmação',()=>{
  const model=quoteTurn('Air Max 90, tamanho 39');
  assert.match(model.reply,/Air Max 90/);
  for(const message of ['Não quero fechar','Se eu quiser fechar a compra, como faço?', 'Quero comprar, mas vou pensar', 'sim']){
    assert.ok(!quoteTurn(message,model.item).transfer,message);
  }
  for(const message of ['Quero fechar a compra','Pode finalizar o pedido','Vou levar']){
    assert.deepEqual(quoteTurn(message,model.item),{item:model.item,transfer:true});
  }
  assert.equal(quoteTurn('sim',model.item,true).transfer,true);
});

test('o financeiro confirma apenas uma forma de pagamento escolhida na simulação',()=>{
  assert.equal(simulatedPaymentMethod('Prefiro Pix.'),'Pix');
  assert.equal(simulatedPaymentMethod('Vou pagar no cartão de crédito'),'cartão');
  for(const text of ['Não sei se Pix ou cartão','Pix?','O cartão foi recusado','Não paguei no Pix','Pix ou cartão','Pix falhou']){
    assert.equal(simulatedPaymentMethod(text),null,text);
  }
});

test('o pós-venda acompanha o pedido e a forma de pagamento recebidos',()=>{
  const {reply}=afterSaleTurn('Quero acompanhar a entrega','Air Max 90, tamanho 39','Pix');
  assert.match(reply,/Air Max 90, tamanho 39/);
  assert.match(reply,/preparação para envio/);
  assert.match(reply,/Pix/);
});

test('o pós-venda só encerra com confirmação e prioriza o relato de defeito',()=>{
  const turn=text=>afterSaleTurn(text,'Tênis 39','Pix');
  for(const text of ['Sim','Sim, deu tudo certo!','Tudo certo com meu pedido','Tudo certo, sem defeito']){
    assert.equal(turn(text).closed,true,text);
  }
  for(const text of ['O tênis veio com defeito','Deu tudo certo, mas a sola descolou','Veio no tamanho errado']){
    assert.equal(turn(text).transfer,true,text);
  }
  for(const text of ['Não deu tudo certo','Ainda não recebi','Tudo certo?', 'Não sei dizer']){
    assert.ok(!turn(text).closed&&!turn(text).transfer,text);
  }
});

test('o suporte simula a troca só quando a pessoa escolhe trocar',()=>{
  for(const text of ['Quero trocar o tênis','Prefiro a troca','Gostaria de solicitar uma troca','Troca, por favor']){
    assert.equal(requestsExchange(text),true,text);
  }
  for(const text of ['Não quero trocar','Quero saber como trocar','Posso trocar?', 'Talvez eu queira uma troca','Quero ajuda']){
    assert.equal(requestsExchange(text),false,text);
  }
});

test('o pós-venda confirma o resultado da troca antes de encerrar',()=>{
  for(const text of ['Sim','A troca resolveu o problema','Problema resolvido','Agora deu tudo certo']){
    assert.equal(exchangeFeedback(text).closed,true,text);
  }
  for(const text of ['Não','Não resolveu','A troca não resolveu','A troca não adiantou','Resolveu, mas a sola descolou de novo']){
    assert.equal(exchangeFeedback(text).transfer,true,text);
  }
  assert.equal(exchangeFeedback('Ainda não sei se a troca resolveu').transfer,undefined);
});

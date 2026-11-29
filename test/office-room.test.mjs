import test from 'node:test';
import assert from 'node:assert/strict';
import {routes,changeDestination,removeStation,removeConnection,setRouteKeywords,addRequestRoute,requestDestination} from '../dist/office-room.mjs';

const steps=['atendimento','orcamento','suporte','financeiro','pos-venda'].map(role=>({role,id:''}));
const base={steps,edges:routes(steps,true),intents:[{from:0,to:1,intent:'orcamento'},{from:0,to:2,intent:'suporte'}]};

test('mudar o destino de orçamento preserva a outra saída e a intenção original',()=>{
  const graph=changeDestination(base,0,3,1);
  assert.deepEqual(graph.edges.filter(([from])=>from===0),[[0,2],[0,3]]);
  assert.deepEqual(graph.intents,[{from:0,to:3,intent:'orcamento'},{from:0,to:2,intent:'suporte'}]);
  assert.equal(base.intents[0].to,1);
});

test('dois motivos podem encaminhar para o mesmo Dot com uma única linha',()=>{
  const graph=changeDestination(base,0,2,1);
  assert.deepEqual(graph.edges.filter(([from])=>from===0),[[0,2]]);
  assert.deepEqual(graph.intents.map(rule=>rule.to),[2,2]);
});

test('tirar uma estação remove as ligações incidentes e mantém os outros destinos',()=>{
  const graph=removeStation(base,1);
  assert.deepEqual(graph.edges,[[0,1],[2,3],[3,1],[1,3]]);
  assert.deepEqual(graph.intents,[{from:0,to:1,intent:'suporte'}]);
  assert.equal(graph.steps[1].role,'suporte');
});

const withConsultant={...base,steps:[...steps,{role:'consultoria',id:''}]};

test('a terceira saída reconhece orientação e preserva preço e defeito',()=>{
  const graph=addRequestRoute(withConsultant,0,5,'consultoria');
  assert.deepEqual(graph.edges.filter(([a])=>a===0),[[0,1],[0,2],[0,5]]);
  assert.equal(requestDestination(graph,0,'Quanto custa o tênis?'),1);
  assert.equal(requestDestination(graph,0,'Meu tênis veio com defeito'),2);
  assert.equal(requestDestination(graph,0,'Pode me ajudar a escolher um tênis?'),5);
  assert.equal(requestDestination(graph,0,'Quero uma recomendação'),5);
  assert.equal(requestDestination(graph,0,'Oi!'),null);
  assert.equal(requestDestination(graph,0,'Tenho um defeito e queria um orçamento'),null);
  assert.equal(withConsultant.edges.length,6);
  assert.throws(()=>addRequestRoute(graph,0,5,'orcamento'));
});

test('a expressão escolhida usa palavras inteiras e acompanha o destino ao editar a sala',()=>{
  const graph=addRequestRoute(withConsultant,0,5,'keywords',' VISITA guiada, demonstração');
  assert.equal(requestDestination(graph,0,'Quero uma demonstracao!'),5);
  assert.equal(requestDestination(graph,0,'Quanto custa uma visita guiada?'),1);
  assert.equal(requestDestination(graph,0,'Visita guiada com defeito'),2);
  assert.equal(requestDestination(graph,0,'Visita guiadaaaa'),null);
  assert.throws(()=>addRequestRoute(graph,0,3,'keywords','demonstração'));
  assert.throws(()=>addRequestRoute(graph,0,5,'keywords',' , '));
  const shifted=removeStation(graph,3);
  assert.equal(requestDestination(shifted,0,'Quero uma visita guiada'),4);
  const changed=changeDestination(shifted,0,2,4);
  assert.equal(requestDestination(changed,0,'Quero uma visita guiada'),2);
  assert.equal(requestDestination(removeStation(changed,2),0,'Quero uma visita guiada'),null);
});

test('editar e excluir a saída de consultoria preserva os outros pedidos',()=>{
  const graph=addRequestRoute(withConsultant,0,5,'consultoria');
  const old=graph.intents.at(-1);
  const next=setRouteKeywords(graph,0,5,'análise técnica, demonstração',old);
  assert.equal(requestDestination(next,0,'Preciso de uma análise técnica'),5);
  assert.equal(requestDestination(next,0,'Pode me ajudar a escolher?'),null);
  const removed=removeConnection(next,0,5);
  for(const g of [next,removed]){
    assert.equal(requestDestination(g,0,'Quanto custa?'),1);
    assert.equal(requestDestination(g,0,'Veio com defeito'),2);
  }
  assert.equal(requestDestination(removed,0,'Quero uma demonstração'),null);
  assert.deepEqual(removed.edges,base.edges);
  assert.equal(removed.steps.length,6);
  assert.equal(graph.intents.at(-1),old);
});

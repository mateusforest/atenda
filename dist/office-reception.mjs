// The local office routes only the two intents its reception can demonstrate.
const priceWords = /\b(?:precos?|precinho|valores|valor|orcamentos?|orcar|cotac(?:ao|oes)|cotar|custos?|custa(?:m)?|custando|custaria(?:m)?|descontos?|tabela de precos|preco de venda)\b|\b(?:quanto|qto|qt)\s+(?:(?:que|ele|ela|isso|esse|essa|o par)\s+)*(?:e|eh|ta|esta|fica|ficaria|sai|sairia|vale|custa(?:m)?|pago|vou pagar)\b/;
const supportWords = /\b(?:defeitos?|defeituos[oa]s?|suporte|avarias?|problemas?|troca(?:r)?|devolver|danificad[oa]s?|quebrou|quebrad[oa]s?|quebrando|estragou|estragad[oa]s?|rasgou|rasgad[oa]s?|rasgando|furad[oa]s?|furou|descolou|descolad[oa]s?|descolando|desgrudou|soltou|solt[oa]s?|soltando|descostur\w*|costura abriu|veio errado|nao (?:esta |ta )?funciona(?:ndo)?|parou de funcionar|nao liga|garantia|devolucao|reparo|conserto)\b/;
function normalize(text){
  return text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/[’']/g,' ').replace(/\b(?:n|naum)\b/g,'nao').replace(/\bpq\b/g,'porque');
}

export function receptionIntent(text){
  const normalized=normalize(text);
  // Discard explicitly excluded topics, but retain problem descriptions such as “não funciona”.
  const positive=normalized
    .replace(/\b(?:sem|nenhum|nenhuma|nao (?:tem|veio com|esta com|ta com|apresenta|e)(?: (?:um|nenhum))?)\s+(?:defeito|avaria|problema)s?\b/g,'')
    .replace(/\bnao (?:quero|preciso|vim|e|eh)(?: (?:de|do|da|pelo|para|um|uma|saber|sobre|falar|o|a|com))* (?:preco|valor|orcamento|cotacao|suporte|garantia)\b/g,'');
  const price=priceWords.test(positive),support=supportWords.test(positive);
  if(price&&support)return 'both';
  if(price)return 'orcamento';
  if(support)return 'suporte';
  return 'unclear';
}

export function specialistGreeting(role,requests){
  const shoes=requests.some(text=>/\btenis\b/.test(normalize(text)));
  if(role==='orcamento')return shoes
    ? 'Vou conferir o preço para você. Qual é o modelo ou a referência do tênis?'
    : 'Vou preparar a cotação. Qual é o produto ou serviço que você quer orçar?';
  return shoes
    ? 'Recebi seu relato sobre o tênis. Você tem o número do pedido para eu localizar a compra?'
    : 'Recebi seu relato. Você tem o número do pedido ou uma referência para eu verificar o problema?';
}

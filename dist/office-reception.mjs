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

// In the local simulation a quote is illustrative. A model name alone never authorizes a handoff.
const closingWords = /\b(?:(?:quero|vou|vamos|podemos|pode|decidi)\s+(?:comprar|levar|fechar|finalizar|confirmar|concluir)(?:\s+(?:a compra|o pedido|o orcamento))?|(?:aceito|aprovo|confirmo) (?:a (?:proposta|compra)|o (?:orcamento|pedido))|pode seguir com (?:a compra|o pedido)|fechado)\b/;
const hesitation = /\b(?:nao|nem|talvez|depende|ainda|se|antes|mas|desisti|cancelar|pensar|duvida|como|quanto|quando)\b|\?/;

export function quoteTurn(text,item='',askedToClose=false){
  const normalized=normalize(text);
  if(askedToClose&&/^(?:sim|quero|pode ser|vamos sim)[.!\s]*$/.test(normalized))return {item,transfer:true};
  const closing=closingWords.exec(normalized);
  if(closing&&!hesitation.test(normalized)){
    const detail=text.split(/[,;.!]\s*/)[0].trim();
    if(!item&&detail&&detail!==text.trim()&&!closingWords.test(normalize(detail)))item=detail;
    return {item,transfer:true};
  }
  if(hesitation.test(normalized)||closing||priceWords.test(normalized)){
    return {item,reply:item?'A proposta de exemplo continua em R$ 180. Se decidir comprar, é só me avisar.':'Pode decidir depois. Qual modelo ou referência você quer cotar?'};
  }
  if(/^(?:ok|obrigad[oa]|sim|certo|legal|beleza|oi|ola)[!.\s]*$/.test(normalized)){
    return {item,reply:item?'Se quiser seguir com a proposta, diga “quero fechar a compra”.':'Qual é o modelo ou a referência para a cotação?'};
  }
  item=text.trim();
  return {item,reply:'Anotei “'+item+'”. Nesta simulação, a proposta é de R$ 180. Quer fechar a compra?'};
}

export function simulatedPaymentMethod(text){
  const choice=normalize(text).trim().replace(/[.!]+$/,'').trim();
  const match=/^(?:(?:eu )?(?:prefiro|escolho|quero|vou pagar|pode ser|vou de|paguei|ja paguei) )?(?:(?:com|no|por|via|pelo|em|de) )?(?:o )?(pix|cartao(?: de (?:credito|debito))?|credito|debito)(?:,? por favor)?$/.exec(choice);
  if(!match)return null;
  return match[1]==='pix'?'Pix':'cartão';
}

export function requestsExchange(text){
  const choice=normalize(text).trim();
  if(hesitation.test(choice)||/\b(?:so saber|saber|entender|possivel|posso|poderia|duvidas?)\b/.test(choice))return false;
  return /\b(?:quero|gostaria de|prefiro|preciso|pode|vamos) (?:fazer |solicitar )?(?:(?:a|uma) )?troca(?:r)?\b/.test(choice)||
    /^(?:a |uma )?troca(?:r)?(?:,? por favor)?[.!]*$/.test(choice);
}

export function exchangeFeedback(text){
  const reply=normalize(text).trim().replace(/[.!]+$/,'').replace(/,? (?:obrigad[oa]|valeu)$/,'');
  if(/^(?:sim[, ]+)?(?:(?:a troca |agora )?resolveu(?: (?:o|meu) problema)?|(?:agora )?(?:deu |esta )?tudo certo|(?:o )?problema (?:foi |esta )?resolvido|(?:agora )?funcionou|deu certo|ficou (?:bom|otimo|perfeito)|(?:agora )?sim)(?: sim)?$/.test(reply)){
    return {closed:true,reply:'Que bom que a troca resolveu! Vou encerrar o atendimento deste pedido.'};
  }
  if(/\b(?:ainda nao sei|nao sei se|ainda nao testei|vou testar)\b/.test(reply)){
    return {reply:'Tudo bem. Quando testar a troca, me diga se o problema foi resolvido.'};
  }
  if(reply==='nao'||/\b(?:nao (?:resolveu|foi resolvid[oa]|adiantou|deu certo|funcionou|deu resultado)|continua|persiste|mesmo defeito)\b/.test(reply)||supportWords.test(reply)){
    return {transfer:true};
  }
  return {reply:'A troca resolveu o problema ou você ainda precisa do Suporte?'};
}

export function afterSaleTurn(text,item,method){
  const order=item?'seu pedido de “'+item+'”':'seu pedido';
  const topic=normalize(text).trim();
  const feedback=topic.replace(/\b(?:nao (?:veio com|tem|tive|houve|apresentou)(?: nenhum)?|sem|nenhum) (?:defeitos?|problemas?)\b/g,'sem queixas');
  if(supportWords.test(feedback)||/\b(?:cor|tamanho|modelo|produto) (?:veio )?errad[oa]\b/.test(feedback)){
    return {transfer:true};
  }
  const answer=feedback.replace(/[,.!]+/g,' ').replace(/\s+/g,' ').trim()
    .replace(/ (?:obrigad[oa]|valeu)$/,'').replace(/^sim /,'').replace(/ sem queixas$/,'');
  const satisfied=/^(?:(?:esta|ta|deu|veio|chegou|correu) )?tudo (?:certo|certinho|bem|ok|perfeito)(?: com (?:o|meu) pedido)?$/;
  if(satisfied.test(answer)||/^(?:sim|deu certo|chegou certinho|perfeito|sem queixas)$/.test(answer)){
    return {closed:true,reply:'Que bom que deu tudo certo! Obrigado por avisar. Vou encerrar este atendimento.'};
  }
  if(/\b(?:entrega|entregar|chega|chegar|rastreio|rastrear|prazo|status|andamento|acompanhar)\b/.test(topic)){
    return {reply:'Nesta simulação, '+order+' está em preparação para envio. O pagamento por '+method+' já foi confirmado.'};
  }
  return {reply:/\bnao\b/.test(topic)?'O que aconteceu com o pedido?':'Deu tudo certo com o pedido ou você precisa de ajuda com algum problema?'};
}

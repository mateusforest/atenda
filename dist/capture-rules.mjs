// Regras da Captação Ativa usadas pela tela, pelo portal e pelo conector.
const fold=text=>String(text??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export {fold};

// Devolve só dígitos com código do país. Número brasileiro pode vir sem +55.
export function normalizePhone(value){
  // Notação científica do Excel (5,51E+12) perde dígitos e levaria a outra pessoa, por isso é recusada.
  const raw=String(value??'').trim();
  if(!/^\+?[\d\s().\-/]+$/.test(raw))return '';
  let digits=raw.replace(/\D/g,''),international=raw.startsWith('+');
  if(!international&&digits.startsWith('00')){digits=digits.slice(2);international=true}
  if(!international){
    digits=digits.replace(/^0+/,'');
    if(digits.length<=11)digits='55'+digits;
    else if(!digits.startsWith('55'))return '';
  }
  if(digits.startsWith('55'))return /^55[1-9][1-9](?:9\d{8}|[2-9]\d{7})$/.test(digits)?digits:'';
  return /^[1-9]\d{7,14}$/.test(digits)?digits:'';
}
// O WhatsApp identifica parte dos celulares brasileiros sem o nono dígito. As duas formas são a mesma pessoa.
// Celular antigo começa de 6 a 9 sem o nono dígito. De 2 a 5 é telefone fixo, outra linha.
export const phoneKey=phone=>String(phone??'').replace(/^(55\d{2})9([6-9]\d{7})$/,'$1$2');
export function phoneVariants(phone){
  const key=phoneKey(phone);
  return /^55\d{2}[6-9]\d{7}$/.test(key)?[key,key.replace(/^(55\d{2})/,'$19')]:[key];
}
export const samePhone=(a,b)=>!!a&&!!b&&phoneKey(a)===phoneKey(b);

const polite=/\b(?:por favor|pfv|pf|obrigad[oa]|valeu|ok|favor|oi|ola|moc[oa]|amig[oa]|ja)\b/g;
const stopAlone=/^(?:pare|parem|parar|para|sair|saia|stop|cancelar|cancela|cancele|descadastrar|descadastre|remover|remova|chega|(?:eu )?nao quero(?: mais)?(?: nada)?|(?:eu )?nao tenho(?: mais| nenhum)? interesse|sem interesse|nao me interessa|me deixa? em paz)$/;
const stopPhrase=[
  /\b(?:pare|parem|para|parar) (?:ja )?(?:de|com) (?:me )?(?:mandar|enviar|chamar|incomodar|escrever|perturbar|ligar|mensagens?|essas mensagens|isso)\b/,
  /\bnao (?:me )?(?:mande|mandem|manda|envie|enviem|envia|chame|chamem|chama|escreva|escrevam|procure|procurem|contate|ligue|liguem|perturbe|incomode)(?: \w+){0,3} (?:mais(?! (?:tarde|cedo|informac\w*|detalhes|opcoes))|mensagens?)\b/,
  /\bnao (?:me )?(?:perturbe|incomode|perturbem|incomodem)\b/,
  /\bnao (?:quero|desejo|autorizo|autorizei) (?:mais )?(?:receber|contatos?|ser contatad[oa]|mensagens?|conversar|falar com voces)\b(?! (?:hoje|agora|por telefone|por ligacao))/,
  /\b(?:tire|tira|remova|remove|retire|retira|exclua|exclui|apague|apaga|descadastre)\b(?: \w+){0,4} (?:lista|contatos?|numero|cadastro|base)\b/,
  /\b(?:vou|irei) (?:te |lhe |voces )?(?:bloquear|denunciar)\b/
];
// Só frases inequívocas: "não quero financiamento" ou "não" como resposta a uma pergunta não encerram o contato.
export function asksToStop(text){
  const phrase=fold(text);
  return stopAlone.test(phrase.replace(polite,' ').replace(/\s+/g,' ').trim())||stopPhrase.some(p=>p.test(phrase));
}
export function asksIfHuman(text){
  const phrase=fold(text);
  return /\b(?:voce|vc|tu|isso|aqui|isto|ai|quem fala|falando|falo)\b.{0,30}\b(?:robo|bot|humano|humana|pessoa|gente de verdade|ia|inteligencia artificial|maquina|automatic[oa]|chatgpt|virtual)\b/.test(phrase)
    ||/^(?:e |eh |seria |sera que e )?(?:um |uma )?(?:robo|bot|ia|pessoa real|maquina|inteligencia artificial)$/.test(phrase);
}
export function asksForFile(text){
  const phrase=fold(text);
  return /\b(?:manda|mande|mandar|envia|envie|enviar|quero|queria|gostaria|pode|poderia|tem|teria|me passa|ver)\b.{0,40}\b(?:apresentacao|pdf|catalogo|folder|book|material|folheto|tabela|planta|plantas|fotos)\b/.test(phrase);
}

export const captureStyles={
  Consultivo:'Comece pela necessidade da pessoa, com uma pergunta simples de responder.',
  Objetivo:'Diga em uma frase quem fala e o motivo do contato, depois pergunte se pode continuar.',
  Convite:'Convide a pessoa para conhecer a oferta ou conversar com o responsável, sem pressão.'
};
export const temperatures={quente:'Quente',morno:'Morno',frio:'Frio'};
export const captureMaximum={perDay:50,perMonth:300,followups:2,list:2000};
export const importStatement='Declaro que cada pessoa desta lista autorizou receber mensagens comerciais da minha empresa neste WhatsApp.';
export const stopNotice='Se não quiser receber mensagens, responda SAIR.';
export function defaultPlan(today){
  return {approach:{goal:'',offer:'',tone:'Humanizado',pace:'Direto',style:'Consultivo',never:''},message:'',
    questions:['Você procura compra, aluguel ou investimento?','Qual região prefere?','Qual faixa de valor tem em mente?','Para quando precisa?','Pretende usar financiamento?'],
    presentation:null,followups:{max:1,days:3},notify:'',
    schedule:{start:today,days:[1,2,3,4,5],from:'09:00',to:'18:00',perDay:15,perMonth:300,interval:10,gradual:true}};
}

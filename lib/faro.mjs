// Ponte com o Faro, a mesa de vendas do Grupo MF.
// Quando uma conversa passa do Dot para a equipe, o contato entra na caixa de interessados do Faro.
// Só vale para as empresas listadas em FARO_DESKS: os contatos dos outros clientes do Atenda nunca saem daqui.
//   FARO_INTAKE_KEY  chave de entrada do Faro
//   FARO_DESKS       JSON {"<id da empresa no Atenda>":"<nome da mesa no Faro>"}
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const URL_FARO='https://www.groupmf.com.br/api/faro/intake';

export function faroDesk(ownerId,env=process.env){
  if(!uuid.test(ownerId)||!/^[A-Za-z0-9+/=_-]{43,64}$/.test(env.FARO_INTAKE_KEY||''))return null;
  let desks;
  try{desks=JSON.parse(env.FARO_DESKS||'')}catch{return null}
  if(!desks||typeof desks!=='object'||Array.isArray(desks))return null;
  const match=Object.entries(desks).find(([id])=>id.toLowerCase()===ownerId.toLowerCase());
  const desk=typeof match?.[1]==='string'?match[1].trim().slice(0,120):'';
  return desk||null;
}

// Devolve true quando o Faro recebeu (ou já tinha) o contato. Nunca lança: a ponte não pode travar o atendimento.
export async function reportToFaro(desk,lead,env=process.env,request=fetch){
  const name=String(lead?.name||'').trim().slice(0,140),contact=String(lead?.contact||'').trim().slice(0,240);
  if(!desk||!name||!contact)return false;
  try{
    // Endereço fixo; redirecionamento recusado para a chave não vazar.
    const response=await request(URL_FARO,{method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),
      headers:{authorization:'Bearer '+env.FARO_INTAKE_KEY,'content-type':'application/json'},
      body:JSON.stringify({company:desk,leads:[{name,contact,origin:'Atenda · conversa passada para a equipe',signal:String(lead.signal||'').slice(0,1200)}]})});
    await response.body?.cancel();
    return response.ok;
  }catch{return false}
}

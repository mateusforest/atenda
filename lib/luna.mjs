import {fault} from './wa-transport.mjs';
import {customerReply,formatAgentProfile} from './agent-profile.mjs';

export async function lunaReply(profile, history, {key=process.env.OPENAI_API_KEY, request=fetch,level='standard',maxOutputTokens=400}={}) {
  // Erros anteriores à chamada informam zero tokens: nada foi gerado, então nada é cobrado da franquia.
  if(!key)throw Object.assign(fault(503,'Falta configurar a chave da OpenAI no servidor da Atenda.'),{outputTokens:0});
  if(!Array.isArray(history)||!history.length||history.length>12||history.some(m=>typeof m?.text!=='string'||typeof m.fromMe!=='boolean')||history.at(-1).fromMe)
    throw Object.assign(fault(400,'Histórico inválido para o agente.'),{outputTokens:0});
  const response=await request('https://api.openai.com/v1/responses',{
    method:'POST',redirect:'error',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    signal:AbortSignal.timeout(45000),body:JSON.stringify({
      model:'gpt-6-luna',store:false,reasoning:{effort:level==='boost'?'medium':'none'},max_output_tokens:maxOutputTokens,
      instructions:formatAgentProfile(profile,history),
      input:history.map(m=>({role:m.fromMe?'assistant':'user',content:m.text.slice(0,1600)}))
    })
  });
  if(!response.ok){
    const code=(await response.json().catch(()=>({}))).error?.code;
    const detail=typeof code==='string'&&/^[a-z_]{2,64}$/.test(code)?' ('+code+')':'';
    throw Object.assign(fault(response.status===429?429:502,'OpenAI respondeu HTTP '+response.status+detail+'. Verifique acesso ao Luna, saldo e limites do projeto.'),{outputTokens:response.status<500?0:undefined});
  }
  const result=await response.json();
  const text=result.output?.filter(m=>m.type==='message').flatMap(m=>m.content||[]).filter(c=>c.type==='output_text').map(c=>c.text).join('').trim();
  const outputTokens=result.usage?.output_tokens;
  if(result.status!=='completed'||!text)throw Object.assign(fault(502,'O Luna não concluiu a sugestão.'),{outputTokens});
  return {text:customerReply(profile,history,text.slice(0,4000)),model:'gpt-6-luna',...(outputTokens!=null?{outputTokens}:{})};
}

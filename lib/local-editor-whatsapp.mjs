import {createHash} from 'node:crypto';
import {fault,uuid} from './wa-transport.mjs';

const phonePattern=/^[1-9]\d{7,14}$/;

export async function localEditorWhatsApp(db,env=process.env){
  const {ATENDA_EDITOR_WA_PORT:port,ATENDA_EDITOR_WA_KEY:key,ATENDA_EDITOR_WA_SESSION:session,
    ATENDA_EDITOR_WA_SENDER:sender,ATENDA_EDITOR_WA_RECIPIENT:recipient}=env;
  if(!port)return null;
  const ownerId=session?.slice(8);
  if(!/^\d{1,5}$/.test(port)||Number(port)<1||Number(port)>65535||!session?.startsWith('empresa-')||
      !uuid.test(ownerId)||!key||!phonePattern.test(sender)||!phonePattern.test(recipient)||sender===recipient){
    throw fault(503,'Configure o canal local e os dois números de teste do Editor MF.');
  }
  const origin=`http://127.0.0.1:${port}`;
  const owner={id:ownerId,email:'pos-venda@atenda.invalid'};
  const jid=recipient+'@s.whatsapp.net';
  async function gateway(path,body){
    const response=await fetch(new URL('/api/'+path,origin),{method:body?'POST':'GET',redirect:'error',
      headers:{'X-API-Key':key,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw fault(502,'O WhatsApp de teste ainda não respondeu.');
    const data=await response.json();
    if(data.status===false)throw fault(502,'O WhatsApp de teste recusou a operação.');
    return data.data??data;
  }
  const {receiver}=await import('../gateway/receiver.mjs');
  const execute=receiver({db,gateway,session,sessionId:session,ownerId,localPostSaleJid:jid});
  async function connected(){
    const row=await gateway('sessions/'+session);
    const connectedPhone=String(row.me?.id||'').match(/^(\d+)(?::\d+)?@s\.whatsapp\.net$/)?.[1];
    return row.status==='CONNECTED'&&connectedPhone===sender;
  }
  async function history(){
    if(!await connected())throw fault(409,'O WhatsApp de teste está desconectado.');
    return (await execute({op:'history',owner,jid})).messages;
  }
  return {
    channel:session+':'+sender,
    phone:recipient,
    jid,
    ownerId,
    connected,
    async send(requestId,text){
      if(!await connected())throw fault(409,'O WhatsApp de teste está desconectado.');
      return execute({op:'localPostSale',owner,jid,requestId,text});
    },
    history,
    async restorePostSaleAuthor(keyId){
      const message=(await history()).find(item=>item.id===keyId&&item.fromMe&&item.text.startsWith('Oi! Sou o Dot de Pós-venda da Atenda. A venda de teste da campanha '));
      if(!message)throw fault(404,'A mensagem do Pós-venda ainda não foi localizada neste contato.');
      db.prepare('INSERT INTO office_speakers VALUES(?,?,?,?) ON CONFLICT(session,jid,key_id) DO NOTHING')
        .run(session,jid,message.id,'Dot de Pós-venda');
    }
  };
}

export function postSaleMessage(saleId,title){
  const digest=createHash('sha256').update('editor-mf-pos-venda:'+saleId).digest('hex');
  return {requestId:`${digest.slice(0,8)}-${digest.slice(8,12)}-4${digest.slice(13,16)}-8${digest.slice(17,20)}-${digest.slice(20,32)}`,
    text:`Oi! Sou o Dot de Pós-venda da Atenda. A venda de teste da campanha ${title} foi registrada. Se quiser saber como acompanhar o pedido ou tirar alguma dúvida, pode falar comigo por aqui. Teste ${digest.slice(0,8)}.`};
}

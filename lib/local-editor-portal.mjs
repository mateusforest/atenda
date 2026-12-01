import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {fault} from './wa-transport.mjs';
import {models} from '../dist/agent-models.mjs';

const hash=value=>createHash('sha256').update(value).digest();

export function localEditorPortal(whatsapp,keyId,leadName){
  if(!whatsapp||!keyId||keyId.length>160||!leadName)throw fault(503,'Configure a mensagem e o lead para a prévia do portal.');
  const user={id:whatsapp.ownerId,email:'pos-venda@atenda.invalid',email_confirmed_at:new Date().toISOString()};
  const model=models.findIndex(item=>item.key==='pos-venda');
  const team=[{id:user.id,name:'Dot de Pós-venda',model,goal:models[model].goal,licensed:false,paused:false,archived:false}];
  const token=randomBytes(32).toString('base64url');
  const authorization=hash('Bearer '+token);
  let restored;

  async function history(){
    restored??=whatsapp.restorePostSaleAuthor(keyId).catch(error=>{restored=null;throw error});
    await restored;
    return whatsapp.history();
  }

  async function result(req,url){
    const path=url.pathname,query=url.searchParams;
    if(req.method==='GET'&&path==='/api/workspace'&&query.get('action')==='config')return {url:url.origin,key:'local'};
    if(!timingSafeEqual(authorization,hash(req.headers.authorization||'')))throw fault(401,'Abra a prévia local do portal.');
    if(req.method==='POST'&&path==='/api/admin'&&query.get('action')==='visit')return {admin:false};
    if(req.method!=='GET')throw fault(405,'A prévia permite somente consultar as conversas.');
    if(path==='/auth/v1/user')return user;
    if(path==='/api/workspace'){
      const action=query.get('action');
      if(action==='spaces'&&query.get('scope')==='preferences'&&!query.has('company'))return {state:{space:'company',customer:true,internal:false}};
      if(action==='agents')return {rev:1,team};
      if(action==='office')return {draft:null,published:null};
      if(!action)return {rev:1,email:user.email,state:{profile:{company:'Empresa de teste'},records:[],connections:[],sections:[]}};
    }
    if(path==='/api/inbox'&&!query.has('channel')){
      const view=query.get('view')||'chats';
      if(view==='status'||view==='pairing')return {state:await whatsapp.connected()?'connected':'offline'};
      if(view==='numbers')return {numbers:[]};
      if(view==='history'&&query.get('jid')===whatsapp.jid)return {messages:await history(),name:leadName};
      if(view==='chats'){
        const last=(await history()).at(-1),scope=query.get('scope')||'all';
        const counts={total:last?1:0,waiting:last&&!last.fromMe?1:0,answered:last?.fromMe?1:0};
        const show=last&&Number(query.get('page')||1)===1&&['all',last.fromMe?'answered':'waiting'].includes(scope);
        const chats=show?[{jid:whatsapp.jid,name:leadName,preview:last.text,time:last.time,fromMe:last.fromMe}]:[];
        return {chats,more:false,counts};
      }
    }
    throw fault(404,'Consulta indisponível na prévia local.');
  }

  return {result,sessionScript:`sessionStorage.setItem('atenda.conta',JSON.stringify({access_token:${JSON.stringify(token)},expires_at:${Math.floor(Date.now()/1000)+86400}}));`};
}

import http from 'node:http';
import {access,mkdir,readFile} from 'node:fs/promises';
import {timingSafeEqual,createHash,randomBytes} from 'node:crypto';
import {dirname,join} from 'node:path';
import {homedir} from 'node:os';
import {handleWhatsApp} from './api/whatsapp.mjs';
import {samePortalOrigin} from './lib/portal-origin.mjs';
const {ATENDA_PASSWORD}=process.env;
const port=Number(process.env.PORT||8140);
if(!ATENDA_PASSWORD) throw Error('Configure ATENDA_PASSWORD no servidor.');
const hash=s=>createHash('sha256').update(s).digest();
const authorized=hash('Basic '+Buffer.from('atenda:'+ATENDA_PASSWORD).toString('base64'));
// Cookie de sessão do operador local. Reiniciar o servidor expira o acesso.
const operatorToken=randomBytes(32).toString('base64url');
const operatorCookie='atenda_operator='+operatorToken;
let editorCampaigns;
let editorPortal;
const portalReceipt=process.env.ATENDA_EDITOR_PORTAL_RECEIPT;
const campaignsFile=process.env.ATENDA_EDITOR_CAMPAIGNS_DB||join(process.env.LOCALAPPDATA||homedir(),'Atenda','editor-campaigns.sqlite');
async function editorCampaignPage(){
  const [{DatabaseSync},{localEditorCampaigns},{localEditorWhatsApp}]=await Promise.all([import('node:sqlite'),import('./lib/local-editor-campaigns.mjs'),import('./lib/local-editor-whatsapp.mjs')]);
  await mkdir(dirname(campaignsFile),{recursive:true});
  const db=new DatabaseSync(campaignsFile);
  try{return localEditorCampaigns(db,undefined,await localEditorWhatsApp(db))}
  catch(error){db.close();throw error}
}
async function editorPortalPage(){
  const [{DatabaseSync},{localEditorWhatsApp},{localEditorPortal}]=await Promise.all([import('node:sqlite'),import('./lib/local-editor-whatsapp.mjs'),import('./lib/local-editor-portal.mjs')]);
  await mkdir(dirname(campaignsFile),{recursive:true});
  const db=new DatabaseSync(campaignsFile);
  try{return localEditorPortal(await localEditorWhatsApp(db),portalReceipt,process.env.ATENDA_EDITOR_PORTAL_LEAD)}
  catch(error){db.close();throw error}
}
function campaignsService(){return editorCampaigns??=editorCampaignPage().catch(error=>{editorCampaigns=null;throw error})}
async function syncEditorSales(){
  if(!editorCampaigns&&!await access(campaignsFile).then(()=>true,()=>false))return;
  try{
    const campaigns=await campaignsService();
    await campaigns.syncSales();
    await campaigns.syncWhatsApp();
  }
  catch(error){console.error('Não foi possível registrar a venda local do Editor MF.',error.code||error.name)}
}
http.createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Frame-Options','DENY');res.setHeader('X-Content-Type-Options','nosniff');
 const path=req.url.split('?')[0];
 // Relatório do Grupo MF: chave própria, avaliada antes do login local e da prévia do Editor.
 if(path==='/api/grupo-mf/relatorio'){const {default:report}=await import('./api/grupo-mf/relatorio.mjs');return report(req,res)}
 if(portalReceipt){
   const host='127.0.0.1:'+req.socket.localPort;
   if(req.headers.host!==host||req.headers.origin&&req.headers.origin!=='http://'+host){res.writeHead(403);return res.end()}
   res.setHeader('Cross-Origin-Resource-Policy','same-origin');
 }else if(path==='/api/stripe-webhook'){const {default:webhook}=await import('./api/stripe-webhook.mjs');return webhook(req,res)}
 if(portalReceipt||!['/api/workspace','/api/inbox','/api/billing','/api/admin'].includes(path)){
   const hasCookie=(req.headers.cookie||'').split(/;\s*/).some(cookie=>timingSafeEqual(hash(cookie),hash(operatorCookie)));
   if(!hasCookie){
     if(!timingSafeEqual(authorized,hash(req.headers.authorization||''))){
       res.writeHead(401,{'WWW-Authenticate':'Basic realm="Atenda", charset="UTF-8"'});return res.end();
     }
     res.setHeader('Set-Cookie',operatorCookie+'; HttpOnly; SameSite=Strict; Path=/');
   }
 }
 const json=(code,v)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(v))};
 try{
 if(portalReceipt){
   if(path==='/editor-portal-session.js'||path.startsWith('/api/')||path.startsWith('/auth/')){
     try{
       const preview=await (editorPortal??=editorPortalPage().catch(error=>{editorPortal=null;throw error}));
       if(path==='/editor-portal-session.js'&&req.method==='GET'){
         res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});return res.end(preview.sessionScript);
       }
       return json(200,await preview.result(req,new URL(req.url,'http://127.0.0.1:'+req.socket.localPort)));
     }catch(error){return json(error.status||503,{error:error.status?error.message:'O histórico do WhatsApp de teste está indisponível.'})}
   }
   if(path.startsWith('/editor-mf-local'))return json(404,{error:'Esta prévia abre as Conversas do portal.'});
 }
 if(path==='/editor-mf-local/conversas'||path==='/editor-mf-local/conversas/data'){
   if(req.method!=='GET'){res.setHeader('Allow','GET');return json(405,{error:'Método inválido.'})}
   try{
     const campaigns=await campaignsService();
     if(!campaigns.hasWhatsApp)return json(404,{error:'Conversas de teste indisponíveis.'});
     if(path.endsWith('/data')){
       const query=new URL(req.url,'http://localhost').searchParams;
       const view=query.get('view')||'chats';
       if(!['chats','history'].includes(view))return json(400,{error:'Consulta inválida.'});
       if(view==='chats'&&(query.get('scope')==='team'||query.get('scope')==='waiting'))return json(200,{chats:[],more:false});
       return json(200,await campaigns.conversations(view,query.get('jid')));
     }
     res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"});
     return res.end(`<!doctype html><html lang="pt-BR" data-editor-inbox><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Conversas de teste · Atenda</title><link rel="stylesheet" href="/empresa.css"><link rel="stylesheet" href="/workspace-ui.css"><script src="/inbox.js" defer></script><style>main{max-width:760px;margin:auto;padding:clamp(16px,5vw,40px)}whatsapp-inbox{display:block}</style><body class="client-space"><main><a href="/editor-mf-local">‹ Campanhas com Editor MF</a><h1>Conversas de teste</h1><whatsapp-inbox></whatsapp-inbox></main></body></html>`);
   }catch(error){return json(error.status||503,{error:error.status?error.message:'O histórico do WhatsApp de teste está indisponível.'})}
 }
 if(path==='/editor-mf-local/sales'){
   if(req.method!=='GET'){res.setHeader('Allow','GET');return json(405,{error:'Método inválido.'})}
   const ids=(new URL(req.url,'http://localhost').searchParams.get('ids')||'').split(',').slice(0,30).filter(id=>/^[a-f0-9]{64}$/.test(id));
   return json(200,(await campaignsService()).updatedSales(ids));
 }
 if(path==='/editor-mf-local'){
   if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');return json(405,{error:'Método inválido.'})}
   if(req.method==='POST'&&!samePortalOrigin(req.headers,true))return json(403,{error:'Abra a página local da Atenda para continuar.'});
   const campaigns=await campaignsService();
   const notices={draft:'Rascunho confirmado no Editor MF.',lead:'Lead de teste vinculado à campanha.'};
   const query=new URL(req.url,'http://localhost').searchParams;
   const completed=query.get('ok');
   let notice='',status=200,retry;
   if(req.method==='GET'&&Object.hasOwn(notices,completed)&&campaigns.hasCompleted(query.get('id'),completed))notice=notices[completed];
   if(req.method==='POST'){
     const chunks=[];let size=0;
     for await(const chunk of req){size+=chunk.length;if(size>4096)return json(413,{error:'Formulário grande demais.'});chunks.push(chunk)}
     const input=Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString()));
     try{
       const campaign=await campaigns.run(input);
       res.writeHead(303,{Location:'/editor-mf-local?'+new URLSearchParams({ok:input.op,id:campaign.id})});return res.end();
     }catch(error){status=error.status||502;notice=error.status?error.message:'Não foi possível concluir a operação local.';retry=input}
   }
   const page=await campaigns.page(notice,status!==200,retry);
   res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"});
   return res.end(page);
 }
 const pages=new Map([['/','index.html'],['/index.html','index.html'],['/portal','portal.html'],['/portal/','portal.html'],['/portal.html','portal.html'],['/login','acesso.html'],['/cadastro','acesso.html'],['/conta.js','conta.js'],['/central.js','central.js'],['/portal-acesso.js','portal-acesso.js'],['/empresa.js','empresa.js'],['/empresa.css','empresa.css'],['/dot.png','dot.png'],['/dot-motion.js','dot-motion.js']]);
 for(const file of ['tokens.css','brand.css','landing.css','landing.js','dot-landing.webp','select-menu.css','select-menu.js','workspace-ui.css'])pages.set('/'+file,file);
 for(const clip of ['ola','toque','nina','davi','lia'])pages.set('/dot-voz/'+clip+'.mp3','dot-voz/'+clip+'.mp3');
 pages.set('/assets/grupo-mf.png','assets/grupo-mf.png');
 pages.set('/assets/dot-acesso.webp','assets/dot-acesso.webp');
 pages.set('/assets/dot-avatar.webp','assets/dot-avatar.webp');
 pages.set('/favicon.ico','favicon.ico');
 pages.set('/dot-favicon-32.png','dot-favicon-32.png');
 pages.set('/whatsapp','whatsapp.html');
 for(const [route,file] of [['/admin','admin.html'],['/admin/','admin.html'],['/admin.html','admin.html'],['/admin.js','admin.js'],['/admin.css','admin.css']])pages.set(route,file);
 pages.set('/editor-mf-local.js','editor-mf-local.js');
 pages.set('/inbox.js','inbox.js');
 pages.set('/agent-rules.mjs','agent-rules.mjs');
 pages.set('/company-team.mjs','company-team.mjs');
 pages.set('/agent-models.mjs','agent-models.mjs');
 pages.set('/billing.js','billing.js');
 pages.set('/checkout','checkout.html');
 for(const name of ['interesse.html','interesse.mjs','lead-import.mjs','capture-rules.mjs','capture-ui.mjs'])pages.set('/'+name,name);
 pages.set('/checkout.css','checkout.css');
 pages.set('/plans.css','plans.css');
 pages.set('/team-ui.js','team-ui.js');
 pages.set('/acesso-email.js','acesso-email.js');
 pages.set('/acesso.css','acesso.css');
 pages.set('/agenda.js','agenda.js');
 pages.set('/portal-spaces.js','portal-spaces.js');
 pages.set('/dot-home.js','dot-home.js');
 pages.set('/marketing-editor.mjs','marketing-editor.mjs');
 pages.set('/instagram-review.mjs','instagram-review.mjs');
 pages.set('/panel-report.mjs','panel-report.mjs');
 pages.set('/portal-routes.js','portal-routes.js');
 pages.set('/dot-office.js','dot-office.js');
 pages.set('/office-reception.mjs','office-reception.mjs');
 pages.set('/office-room.mjs','office-room.mjs');
 pages.set('/dot-office.css','dot-office.css');
 pages.set('/portal-ui.css','portal-ui.css');
 pages.set('/whatsapp-channel.js','whatsapp-channel.js');
 const localPortal=['/portal','/portal/','/portal.html'].includes(path) && !process.env.SUPABASE_URL && !portalReceipt;
 const asset=localPortal?'whatsapp.html':pages.get(path);
 if(asset&&req.method==='GET'){
  let content=await readFile(new URL('./dist/'+asset,import.meta.url));
  if(portalReceipt&&asset==='portal.html')content=content.toString()
    .replace('<html lang="pt-BR">','<html lang="pt-BR" data-editor-portal-preview>')
    .replace('<script src="/conta.js">','<script src="/editor-portal-session.js"></script><script src="/conta.js">');
  const type=asset.endsWith('.mp3')?'audio/mpeg':asset.endsWith('.webp')?'image/webp':asset.endsWith('.ico')?'image/x-icon':asset.endsWith('.png')?'image/png':asset.endsWith('.css')?'text/css; charset=utf-8':/\.m?js$/.test(asset)?'text/javascript; charset=utf-8':'text/html; charset=utf-8';
  res.writeHead(200,{'Content-Type':type});return res.end(content)
 }
 if(['/api/workspace','/api/whatsapp','/api/inbox','/api/billing','/api/admin'].includes(path)){
   if(req.method==='POST'){const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>3000000)return json(413,{error:'Arquivo muito grande.'});chunks.push(chunk)}
     const raw=Buffer.concat(chunks).toString();
     try{req.body=path==='/api/billing'&&req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')?Object.fromEntries(new URLSearchParams(raw)):size?JSON.parse(raw):undefined}catch{return json(400,{error:'JSON inválido.'})}}
   if(path==='/api/admin'){const {default:admin}=await import('./api/admin.mjs');return await admin(req,res,{localEditor:true})}
   if(path==='/api/billing'){const {default:billing}=await import('./api/billing.mjs');return await billing(req,res)}
   if(path==='/api/inbox'){const {default:inbox}=await import('./api/inbox.mjs');return await inbox(req,res)}
   if(path==='/api/whatsapp')return await handleWhatsApp(req,res);
   const {workspace}=await import('./lib/workspace.mjs');return await workspace(req,res)
 }
 return json(404,{});
 }catch(e){return json(502,{error:e.status?'O WA-AKG respondeu HTTP '+e.status+'. Verifique as permissões da sessão.':'Não foi possível consultar a instância WA-AKG.'})}
}).listen(port,'127.0.0.1',function(){
  console.log('Atenda em http://127.0.0.1:'+this.address().port);
  if(!portalReceipt){
    void syncEditorSales();
    setInterval(syncEditorSales,2000).unref();
  }
});

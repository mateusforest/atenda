import {spawn} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {cp,mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import http from 'node:http';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {test as base,expect} from '@playwright/test';

const repo=fileURLToPath(new URL('../',import.meta.url));
const fixtureKey='emf_mk_playwright_fixture';
const editorDirectory=process.env.ATENDA_EDITOR_MF_DIR||join(homedir(),'Downloads','EditorMF');

export const campaignId=(brand,title)=>createHash('sha256').update(JSON.stringify([brand,title])).digest('hex');
export const editorDraftTitle=(brand,title)=>`Rascunho de teste · ${title} · ${campaignId(brand,title).slice(0,12)}`;
export const editorLeadName=(brand,title)=>`Lead de teste Atenda ${campaignId(brand,title).slice(0,12)}`;

async function fakeEditor(directory){
  const state={brands:[{id:'marca-e2e',name:'Marca de teste'}],posts:[],leads:[],writes:[],sales:new Map(),saleReads:0,available:true,failNextWrite:null};
  const access=join(directory,'data','access.json');
  await mkdir(join(directory,'data'));
  await writeFile(access,JSON.stringify({keys:{marketing:fixtureKey}}));
  const server=http.createServer(async(req,res)=>{
    function send(status,body){res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body))}
    if(req.headers.authorization!=='Bearer '+fixtureKey)return send(401,{error:'Credencial inválida.'});
    const url=new URL(req.url,'http://127.0.0.1');
    const path=url.pathname.replace(/^\/api\/marketing\//,'');
    const leadId=path.match(/^leads\/([^/]+)\/test-sale$/)?.[1];
    if(req.method==='GET'&&leadId)state.saleReads++;
    if(!state.available)return send(503,{error:'Editor indisponível.'});
    if(req.method==='GET'&&path==='state')return send(200,{brands:state.brands,posts:state.posts});
    if(req.method==='GET'&&path==='leads/query')return send(200,{items:state.leads.filter(lead=>lead.name.includes(url.searchParams.get('q')||''))});
    if(req.method==='GET'&&leadId)return send(200,{lead:state.leads.find(lead=>lead.id===leadId),sale:state.sales.get(leadId)||null});
    if(req.method!=='POST'||!['posts','leads'].includes(path))return send(404,{error:'Rota fora do teste.'});
    let raw='';
    for await(const chunk of req)raw+=chunk;
    const body=JSON.parse(raw);
    state.writes.push({path,body});
    const failure=state.failNextWrite?.path===path?state.failNextWrite:null;
    if(failure)state.failNextWrite=null;
    if(failure?.status===401||failure?.persist===false)return send(failure.status,{error:'Falha antes de gravar.'});
    const row={id:randomUUID(),...body};
    state[path].push(row);
    if(failure)return send(failure.status,{error:'Falha após gravar.'});
    return send(201,row);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {state,server,port:server.address().port,access};
}

async function fakeWhatsApp(){
  const key='whatsapp-playwright',session='empresa-11ddbf63-56e7-4fe5-a672-82100dbc0328',sender='550000002688',recipient='550000008338';
  const state={messages:[],attempts:0,connected:true,ambiguous:false};
  const jid=encodeURIComponent(recipient+'@s.whatsapp.net');
  const server=http.createServer(async(req,res)=>{
    function send(status,data){res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify({data}))}
    if(req.headers['x-api-key']!==key)return send(401,{});
    if(req.url===`/api/sessions/${session}`)return send(200,{status:state.connected?'CONNECTED':'DISCONNECTED',me:{id:sender+'@s.whatsapp.net'}});
    if(req.url===`/api/chat/${session}/${jid}`)return send(200,state.messages);
    if(req.url===`/api/messages/${session}/${jid}/send`&&req.method==='POST'){
      let raw='';for await(const chunk of req)raw+=chunk;
      const {message}=JSON.parse(raw),id=randomUUID();
      state.attempts++;
      state.messages.push({keyId:id,fromMe:true,content:message.text,type:'TEXT',timestamp:Date.now()});
      return state.ambiguous?send(502,{}):send(200,{key:{id}});
    }
    return send(404,{});
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {state,server,env:{ATENDA_EDITOR_WA_PORT:String(server.address().port),ATENDA_EDITOR_WA_KEY:key,ATENDA_EDITOR_WA_SESSION:session,
    ATENDA_EDITOR_WA_SENDER:sender,ATENDA_EDITOR_WA_RECIPIENT:recipient}};
}

function waitForOrigin(child,pattern,app,timeout=10000){
  return new Promise((resolve,reject)=>{
    let output='';
    const timer=setTimeout(()=>done(new Error(`${app} não iniciou a tempo.`)),timeout);
    function done(error,origin){
      clearTimeout(timer);
      child.off('error',onError);
      child.off('exit',onExit);
      child.stdout.off('data',onData);
      if(error)reject(error);else resolve(origin);
    }
    function onData(chunk){
      output+=chunk;
      const origin=output.match(pattern)?.[1];
      if(origin)done(null,origin);
    }
    function onExit(code){done(new Error(`${app} encerrou na inicialização (código ${code}).`))}
    function onError(error){done(error)}
    child.stdout.on('data',onData);
    child.once('exit',onExit);
    child.once('error',onError);
  });
}

async function startRealEditor(directory){
  const root=join(directory,'editor');
  await mkdir(root);
  for(const name of ['server','shared','web','package.json'])await cp(join(editorDirectory,name),join(root,name),{recursive:true});
  const child=spawn(process.execPath,['server/index.mjs'],{cwd:root,stdio:['ignore','pipe','inherit'],env:{SystemRoot:process.env.SystemRoot,EMF_PORT:'0'}});
  const exit=new Promise(resolve=>child.once('close',resolve));
  const close=async()=>{if(child.exitCode===null)child.kill();await exit};
  try{
    const port=await waitForOrigin(child,/EditorMF\s+→\s+http:\/\/localhost:(\d+)/,'Editor MF',35000);
    return {root,port,close};
  }catch(error){await close();throw error}
}

export const test=base.extend({
  realEditor:[false,{option:true}],
  whatsappMode:['',{option:true}],
  portalReceipt:['',{option:true}],
  localApp:[async({realEditor,whatsappMode,portalReceipt},use)=>{
    const directory=await mkdtemp(join(tmpdir(),'atenda-playwright-'));
    let editor,child,exit,whatsapp;
    try{
      editor=realEditor?await startRealEditor(directory):await fakeEditor(directory);
      let whatsappEnv={};
      if(whatsappMode==='mock'){
        whatsapp=await fakeWhatsApp();
        whatsappEnv=whatsapp.env;
        if(portalReceipt){
          const timestamp=Date.now();
          whatsapp.state.messages.push(
            {keyId:'other-message',fromMe:true,content:'Outra mensagem do mesmo contato.',type:'TEXT',timestamp:timestamp-1000},
            {keyId:portalReceipt,fromMe:true,content:'Oi! Sou o Dot de Pós-venda da Atenda. A venda de teste da campanha Tênis azul foi registrada.',type:'TEXT',timestamp}
          );
          Object.assign(whatsappEnv,{ATENDA_EDITOR_PORTAL_RECEIPT:portalReceipt,ATENDA_EDITOR_PORTAL_LEAD:'Lead de teste do Editor MF'});
        }
      }else if(whatsappMode==='live'){
        whatsappEnv=Object.fromEntries(['PORT','KEY','SESSION','SENDER','RECIPIENT'].map(name=>{
          const variable='ATENDA_EDITOR_WA_'+name;
          if(!process.env[variable])throw Error('Variável de teste ausente: '+variable);
          return [variable,process.env[variable]];
        }));
      }
      const password=randomUUID();
      const dbFile=join(directory,'campaigns.sqlite');
      child=spawn(process.execPath,['server.mjs'],{cwd:repo,stdio:['ignore','pipe','inherit'],env:{...whatsappEnv,PORT:'0',SystemRoot:process.env.SystemRoot,
        ATENDA_PASSWORD:password,ATENDA_EDITOR_MF_DIR:editor.root||directory,
        ATENDA_EDITOR_MF_PORT:String(editor.port),ATENDA_EDITOR_CAMPAIGNS_DB:dbFile}});
      exit=new Promise(resolve=>{child.once('close',resolve)});
      const origin=await waitForOrigin(child,/Atenda em (http:\/\/127\.0\.0\.1:\d+)/,'Atenda');
      await use({origin,httpCredentials:{username:'atenda',password,origin},editor,dbFile,whatsapp});
    }finally{
      if(child?.exitCode===null)child.kill();
      if(exit)await exit;
      if(editor?.close)await editor.close();
      if(editor?.server)await new Promise(resolve=>editor.server.close(resolve));
      if(whatsapp)await new Promise(resolve=>whatsapp.server.close(resolve));
      await rm(directory,{recursive:true,force:true,maxRetries:3});
    }
  },{timeout:50000}],
  baseURL:async({localApp},use)=>use(localApp.origin),
  httpCredentials:async({localApp},use)=>use(localApp.httpCredentials)
});

export async function startDraft(page,title,brand){
  await page.getByLabel('Nome da campanha').fill(title);
  await page.getByRole('combobox',{name:'Marca',exact:true}).selectOption(brand);
  await page.getByRole('button',{name:'Criar rascunho'}).click();
}

export async function prepareCampaign(page,title,brand){
  await page.goto('/editor-mf-local');
  await startDraft(page,title,brand);
  const campaign=page.locator('article.campaign').filter({has:page.getByRole('heading',{name:title,exact:true})});
  await expect(campaign).toContainText('Rascunho criado no Editor MF');
  await expect(campaign.getByRole('region',{name:'Atendimento de Pós-venda'})).toHaveCount(0);
  await campaign.getByRole('button',{name:'Puxar lead de teste'}).click();
  await expect(campaign).toContainText(editorLeadName(brand,title));
  await expect(campaign.getByRole('link',{name:'Registrar venda no Editor MF'})).toBeVisible();
  return campaign;
}

export function fakeSale(editor,lead,cents){
  const sale={id:randomUUID(),leadId:lead.id,campaignId:lead.atendaCampaign.id,postId:lead.atendaCampaign.postId,
    brandId:lead.atendaCampaign.brandId,currency:'BRL',cents};
  editor.state.sales.set(lead.id,sale);
  return sale;
}

export async function expectHandoff(campaign,title,brand,amount='249,90'){
  await expect(campaign).toContainText('1 venda de teste no Editor MF');
  const handoff=campaign.getByRole('region',{name:'Atendimento de Pós-venda'});
  await expect(handoff.getByRole('heading',{name:'Dot de Pós-venda'})).toBeVisible();
  await expect(handoff.getByText(editorLeadName(brand,title),{exact:true})).toBeVisible();
  await expect(handoff.getByText('Campanha de origem',{exact:true})).toBeVisible();
  await expect(handoff).toContainText(title);
  await expect(handoff).toContainText(amount);
  await expect(handoff).toContainText('passou o atendimento ao Pós-venda');
  return {campaign,handoff};
}

export async function completeCampaign(page,editor,title,brand){
  const campaign=await prepareCampaign(page,title,brand);
  const lead=editor.state.leads.find(item=>item.name===editorLeadName(brand,title));
  fakeSale(editor,lead,24990);
  return expectHandoff(campaign,title,brand);
}

export async function realEditorRequest(editor,path,body){
  const access=JSON.parse(await readFile(join(editor.root,'data','access.json'),'utf8'));
  if(access.webhooks?.marketing?.url)throw Error('O teste real exige uma instância do Editor MF sem webhook de Marketing.');
  const response=await fetch('http://127.0.0.1:'+editor.port+'/api/marketing/'+path,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
    headers:{Authorization:'Bearer '+access.keys.marketing,'Content-Type':'application/json'},
    redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error('Editor MF local respondeu HTTP '+response.status+'.');
  return response.json();
}

export {expect};

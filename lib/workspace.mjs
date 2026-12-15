import {readWorkspace} from './workspace-blob.mjs';
import { randomUUID } from 'node:crypto';
import { get, put, del } from '@vercel/blob';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const profiles = ['company','sector','phone','website','about','guidelines','contact','role','profilePhone','taxId','billingEmail','paymentMethod','revenue'];
const sections = ['leads','clients','services','documents','tasks','payments'];
const clean = (v, max = 250) => String(v ?? '').trim().slice(0, max);
function fail(status, message) { throw Object.assign(new Error(message), {status}); }
const blank=()=>({profile:{},sections:[],records:[],connections:[]});
const publicState=s=>({...s,connections:[]});
export function workspace(req,res){
  return handleWorkspace(req,res);
}

export async function handleWorkspace(req,res,teamStorage){
  res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');
  const json=(status,body)=>{res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(body))};
  try{
    const url=process.env.SUPABASE_URL?.replace(/\/$/,''), key=process.env.SUPABASE_PUBLISHABLE_KEY;
    if(!url||!key)fail(503,'O acesso por conta ainda precisa ser configurado.');
    const search=new URL(req.url,'http://localhost').searchParams;
    if(search.get('action')==='device'){
      const {deviceSession}=await import('./device-session.mjs');
      return json(200,await deviceSession(req,res,typeof req.body==='string'?JSON.parse(req.body):req.body));
    }
    if(req.method==='GET'&&search.get('action')==='config')return json(200,{url,key});
    if(!['GET','POST'].includes(req.method))fail(405,'Método inválido.');
    if(search.get('action')==='campaign-form'){
      const {campaignForm}=await import('./lead-intake.mjs');
      const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
      return json(200,await campaignForm(search.get('company'),search.get('campaign'),req.method,body));
    }
    const token=req.headers.authorization||'';
    if(!/^Bearer [^\s]+$/.test(token))fail(401,'Entre para acessar esta empresa.');
    if(req.method==='POST'&&search.get('action')==='finance-event'){
      const {issuerEvent}=await import('./finance-notices.mjs');
      return json(200,await issuerEvent(token,typeof req.body==='string'?JSON.parse(req.body):req.body));
    }
    const auth=await fetch(url+'/auth/v1/user',{headers:{apikey:key,Authorization:token},redirect:'error',signal:AbortSignal.timeout(9000)});
    if(!auth.ok)fail(auth.status===401||auth.status===403?401:503,'Não foi possível validar a sessão.');
    const user=await auth.json();if(!uuid.test(user.id))fail(401,'Sessão inválida.');
    if(!user.email_confirmed_at)fail(403,'Confirme seu e-mail.');
    if(search.get('action')==='personal-wa'){
      const {accountType}=await import('./account-type.mjs');
      if(await accountType(user)!=='personal')fail(403,'Entre na conta Pessoal.');
      const {callWindows}=await import('./wa-transport.mjs');
      const action=req.method==='GET'?'status':(typeof req.body==='string'?JSON.parse(req.body):req.body)?.op;
      if(!['status','pair','unlink'].includes(action))fail(400,'Ação inválida.');
      return json(200,await callWindows({op:'personal-wa',action,owner:{id:user.id,email:user.email}}));
    }
    if(search.get('action')!=='spaces'){
      if(search.has('action')&&!['office','agents','capture','agenda','finance','lead-import'].includes(search.get('action')))fail(404,'Operação do painel inexistente.');
      const {requireCompany}=await import('./account-type.mjs');
      await requireCompany(user);
    }
    if(search.get('action')==='lead-import'){
      if(req.method!=='POST')fail(405,'Use o formulário de importação.');
      const {receiveLeads,importSource}=await import('./lead-intake.mjs');
      const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
      return json(200,await receiveLeads(user.id,body?.rows,importSource(body?.declaration,user)));
    }
    if(search.get('action')==='agenda'){
      const {agendaResource}=await import('./appointments.mjs');
      return json(200,await agendaResource(user,req.method,typeof req.body==='string'?JSON.parse(req.body):req.body));
    }
    if(search.get('action')==='finance'){
      const {financeResource}=await import('./finance-notices.mjs');
      return json(200,await financeResource(user,req.method,typeof req.body==='string'?JSON.parse(req.body):req.body));
    }
    if(['spaces','office'].includes(search.get('action'))){
      const body=(typeof req.body==='string'?JSON.parse(req.body):req.body)||{};
      if(search.get('action')==='office'){
        const {officeResource}=await import('./office-publication.mjs');
        return json(200,await officeResource(user,req.method,body));
      }
      const {spaceResource}=await import('./portal-spaces.mjs');
      return json(200,await spaceResource(user,search.get('scope'),req.method,body,search.get('company')||user.id));
    }
    if(search.get('action')==='capture'){
      const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
      if(req.method==='POST'&&body?.op){
        const {captureResource}=await import('./capture-campaign.mjs');
        return json(200,await captureResource(user,body.agent||search.get('agent'),body));
      }
      const {captureAccess}=await import('./capture-access.mjs');
      return json(200,await captureAccess(user.id,search.get('agent'),req.method==='POST'?'request':null));
    }
    if(search.get('action')==='agents'){
      const {companyTeam}=await import('./company-team.mjs');
      const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
      return json(200,await companyTeam(user,req.method,body,teamStorage));
    }
    const prefix='empresas/'+user.id+'/', path=prefix+'painel.json';
    const doc=await readWorkspace(path);
    const state=doc?.state??blank(), rev=doc?.rev||'';
    if(req.method==='GET'){
      const file=search.get('file');
      if(file){const row=state.records.find(r=>r.file?.id===file);if(!row||!uuid.test(file))fail(404,'Documento não encontrado.');
        const stored=await get(prefix+'arquivos/'+file,{access:'private'});if(!stored)fail(404,'Arquivo indisponível.');
        res.setHeader('Content-Type','application/octet-stream');res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(row.file.name));return res.end(Buffer.from(await new Response(stored.stream).arrayBuffer()))}
      return json(200,{state:publicState(state),rev,email:user.email});
    }
    const input=typeof req.body==='string'?JSON.parse(req.body):req.body;
    if(!input||typeof input!=='object')fail(400,'Solicitação inválida.');
    const v=input.value||{};let attached;
    if(input.rev!==rev)fail(409,'O painel mudou em outra aba. Atualize e confira os dados antes de salvar.');
    if(input.action==='profile'){
      for(const k of profiles)if(Object.hasOwn(v,k))state.profile[k]=clean(v[k],['about','guidelines'].includes(k)?3000:250);
    }else if(input.action==='section'){
      const name=clean(v.name,50);if(!name)fail(400,'Informe o nome da seção.');
      if(state.sections.length>=20)fail(400,'O limite é de 20 seções adicionais.');
      if(state.sections.some(s=>s.name.toLowerCase()===name.toLowerCase()))fail(400,'Esta seção já existe.');
      state.sections.push({id:randomUUID(),name});
    }else if(input.action==='record'){
      const valid=[...sections,...state.sections.map(s=>s.id)];
      if(!valid.includes(v.section)||!clean(v.name))fail(400,'Informe o nome e a seção.');
      let row=v.id?state.records.find(r=>r.id===v.id):null;if(v.id&&!row)fail(404,'Registro não encontrado.');
      if(row && row.section!==v.section && !(row.section==='leads'&&v.section==='clients'))fail(400,'Mudança de seção inválida.');
      if(!row){if(state.records.length>=2000)fail(400,'O painel atingiu 2.000 registros.');row={id:randomUUID(),createdAt:new Date().toISOString()};state.records.unshift(row)}
      for(const k of ['name','contact','email','notes','status','date','amount','related'])row[k]=clean(v[k],k==='notes'?2000:250);
      if(v.section==='leads'&&v.captureConsent==='on'){
        const {capturePhone,blockedContacts}=await import('./capture-access.mjs');
        const phone=capturePhone(v.contact);
        if(!phone)fail(400,'Informe o WhatsApp com DDD para autorizar a captação.');
        if((await blockedContacts(user.id))(phone))fail(409,'Este contato pediu para não receber mensagens da sua empresa e continua bloqueado.');
        if(row.captureConsent?.phone!==phone)row.captureConsent={phone,at:new Date().toISOString(),source:'cadastro',by:user.email};
      }else delete row.captureConsent;
      row.section=v.section;row.updatedAt=new Date().toISOString();
      if(v.upload){if(row.file)fail(400,'Crie outro documento para enviar um novo arquivo.');if(v.section!=='documents'||typeof v.upload.data!=='string'||v.upload.data.length>2800000)fail(400,'Envie um documento de até 2 MB.');
        const bytes=Buffer.from(v.upload.data,'base64');if(!bytes.length||bytes.length>2*1024*1024)fail(400,'Arquivo vazio ou muito grande.');
        const file={id:randomUUID(),name:clean(v.upload.name)||'documento',size:bytes.length};
        await put(prefix+'arquivos/'+file.id,bytes,{access:'private',addRandomSuffix:false,contentType:'application/octet-stream'});attached=prefix+'arquivos/'+file.id;row.file=file}
    }else fail(400,'Operação desconhecida.');
    try{
      const saved=await put(path,JSON.stringify(state),{access:'private',addRandomSuffix:false,contentType:'application/json',allowOverwrite:!!rev,...(rev?{ifMatch:rev}:{})});
      return json(200,{state:publicState(state),rev:saved.etag,email:user.email});
    }catch(e){
      if(e.name==='BlobPreconditionFailedError'||/already exists|precondition/i.test(e.message)){if(attached)await del(attached).catch(()=>{});fail(409,'O painel foi atualizado. Recarregue antes de salvar.')}
      throw e;
    }
  }catch(e){json(e.status||503,{error:e.status?e.message:'O serviço da empresa está indisponível. Tente novamente.'})}
}

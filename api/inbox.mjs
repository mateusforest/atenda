import {callWindows, fault, privateJid, uuid} from '../lib/wa-transport.mjs';
import {budgetMember,lunaBudget,meteredReply} from '../lib/luna-budget.mjs';
import {lunaKey} from '../lib/luna-key.mjs';
import {trialReply} from '../lib/agent-profile.mjs';

export default function inbox(req,res){
  return handleInbox(req,res,callWindows);
}

// Se a lista ou o histórico falham porque o número saiu do gateway (sessão apagada, aparelho
// desconectado), a tela mostra a reconexão em vez do erro técnico do WA-AKG.
export async function readWithConnectionHint(command,dispatch){
  try{return await dispatch(command)}
  catch(error){
    if(['chats','history'].includes(command.op)&&error.status===502){
      const state=await dispatch({op:'status',owner:command.owner}).then(s=>s?.state,()=>null);
      if(state&&state!=='connected')
        throw Object.assign(fault(409,'Este número não está conectado à Atenda. Gere um novo QR Code para voltar a receber as conversas.'),{code:'disconnected'});
    }
    throw error;
  }
}

export async function handleInbox(req,res,relay) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options','nosniff');
  const json=(code,value)=>{res.statusCode=code;res.end(JSON.stringify(value))};
  try {
    const token=req.headers.authorization||'';
    if(!/^Bearer [^\s]+$/.test(token)) throw fault(401,'Entre na sua conta Atenda.');
    const {SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY,WA_OWNER_EMAIL}=process.env;
    if(!WA_OWNER_EMAIL||!SUPABASE_URL||!SUPABASE_PUBLISHABLE_KEY) throw fault(503,'Canal ainda não configurado.');
    const auth=await fetch(new URL('/auth/v1/user',SUPABASE_URL),{
      headers:{authorization:token,apikey:SUPABASE_PUBLISHABLE_KEY},signal:AbortSignal.timeout(6000),redirect:'error'
    });
    if(!auth.ok) throw fault([401,403].includes(auth.status)?401:503,'Não foi possível validar a conta.');
    const user=await auth.json();
    if(!uuid.test(user.id)||!user.email_confirmed_at)throw fault(403,'Confirme seu e-mail para acessar a Atenda.');
    const {requireCompany}=await import('../lib/account-type.mjs');
    await requireCompany(user);
    const isOwner=user.email?.toLowerCase()===WA_OWNER_EMAIL.toLowerCase();
    const paidService=async()=>(await import('../lib/subscriber-access.mjs')).requireServiceAccess(user.id,{email:user.email});
    const params=new URL(req.url,'https://atenda.local').searchParams;
    const owner={id:user.id,email:user.email.toLowerCase()};
    if(params.get('view')==='budget'&&['GET','POST'].includes(req.method)){
      const id=params.get('id');await budgetMember(user.id,id);
      const ledger=lunaBudget(user.id,id);
      const input=req.method==='POST'?(typeof req.body==='string'?JSON.parse(req.body):req.body):null;
      return json(200,input?await ledger.limits(input):await ledger.status());
    }
    const channel=params.get('channel')||'';
    if(channel&&!uuid.test(channel))throw fault(400,'Identificador de número inválido.');
    const meta=!channel&&process.env.ATENDA_META_SEED&&isOwner?(await (await import('../lib/meta-store.mjs')).read('config'))?.data:null;
    const dispatch=async cmd=>meta?.active && cmd.op!=='numbers'?(await import('../lib/meta-atendimento.mjs')).metaCommand(meta,cmd):relay(channel?{...cmd,channel}:cmd);
    let command;
    if(req.method==='GET'){
      const op=params.get('view')||'chats', jid=params.get('jid');
      if(!['status','pairing','profile','chats','history','numbers','captureStatus'].includes(op)||op==='history'&&!privateJid.test(jid))throw fault(400,'Conversa inválida.');
      const scope=params.get('scope')||'all', page=Number(params.get('page')||1);
      if(!['all','waiting','answered','team'].includes(scope)||!Number.isSafeInteger(page)||page<1||page>100000)throw fault(400,'Filtro de conversas inválido.');
      command={op,jid,owner,scope,page};
      if(op==='captureStatus'&&params.has('agent')){
        const agent=params.get('agent');
        if(!uuid.test(agent))throw fault(400,'Dot inválido.');
        command.agent=agent;
        // O painel mostra a fila mesmo com a campanha pausada. Sem a mensalidade, a fila fica vazia.
        const {captureLeads}=await import('../lib/capture-access.mjs');
        command.phones=await captureLeads(user.id,agent).then(rows=>rows.map(row=>row.phone),()=>undefined);
      }
    } else if(req.method==='POST'){
      const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
      if(['connect','pairPhone'].includes(body?.op)){
        if(channel){
          const {readWorkspace}=await import('../lib/workspace-blob.mjs');
          const team=(await readWorkspace('empresas/'+user.id+'/agentes.json'))?.state.team||[];
          if(!team.some(a=>a.id===channel&&!a.archived))throw fault(404,'Dot indisponível nesta equipe.');
        }
        command={op:body.op,owner};
        if(body.op==='pairPhone'){
          if(typeof body.phone!=='string'||body.phone.length>32)throw fault(400,'Informe um número de WhatsApp válido.');
          const phone=body.phone.replace(/[\s().-]/g,'');
          if(!/^\+?[1-9]\d{7,14}$/.test(phone))throw fault(400,'Informe o número com código do país e DDD.');
          command.phone=phone;
        }
      }else if(body?.op==='captureConfigure'){
        if(!uuid.test(body.agent)||typeof body.enabled!=='boolean')throw fault(400,'Configuração de captação inválida.');
        const {checkPlan,requireApproval}=await import('../lib/capture-plan.mjs');
        const plan=body.plan?checkPlan(body.plan):undefined;
        if(body.enabled&&plan)requireApproval(owner.id,body.agent,plan);
        if(body.enabled){
          const {captureContext}=await import('../lib/capture-access.mjs');
          await captureContext(owner.id,body.agent);
        }
        command={op:'captureConfigure',owner,agent:body.agent,enabled:body.enabled,...(plan?{plan}:{})};
      }else if(body?.op==='editProfile'){
        if(!['picture','name','status'].includes(body.field)||typeof body.value!=='string'||body.value.length>(body.field==='picture'?190000:139))throw fault(400,'Perfil inválido.');
        command={op:'editProfile',owner,field:body.field,value:body.value};
      }else if(body?.op==='automatic'){
        if(!['status','enable','pause'].includes(body.mode)||JSON.stringify(body).length>25000)throw fault(400,'Configuração automática inválida.');
        if(body.profile?.office)throw fault(400,'Publique a mesa pelo escritório.');
        if(body.mode==='enable'){
          await paidService();
          const {settleTerms}=await import('../lib/seat-term.mjs');
          const state=(await settleTerms(user.id))?.state;
          if(state?.subscriptionEnd?.closed)throw fault(409,'A assinatura foi encerrada.');
          const member=state?.team?.find(a=>a.id===body.agent&&!a.archived&&a.licensed&&!a.paused);
          if(!member)throw fault(409,'Selecione um Dot ativo da sua equipe.');
          if(member.needsBriefing)throw fault(409,'Configure a função do Dot antes de ativar o atendimento.');
          if(channel&&channel!==member.id)throw fault(409,'Selecione o Dot vinculado a este número.');
          const {models}=await import('../dist/agent-models.mjs');
          if(models[member.model]?.premium){
            const {captureContext}=await import('../lib/capture-access.mjs');
            await captureContext(user.id,member.id);
          }
          if(!await lunaKey())throw fault(409,'Cadastre a chave do Luna na administração da Atenda.');
        }
        command={op:'automatic',owner,mode:body.mode,revision:body.revision,agent:body.agent,profile:body.profile};
      }else if(['review','release','suggest','trial','voice','audio'].includes(body?.op)){
        if(body.op!=='trial'&&!privateJid.test(body.jid))throw fault(400,'Conversa inválida.');
        if(!['trial','review'].includes(body.op)&&(typeof body.messageId!=='string'||!body.messageId||body.messageId.length>200))throw fault(400,'Mensagem inválida.');
        if(JSON.stringify(body).length>40000)throw fault(413,'Contexto muito longo.');
        if(['trial','suggest'].includes(body.op))await paidService();
        const key=['trial','suggest'].includes(body.op)?await lunaKey():'';
        if(['trial','suggest'].includes(body.op)&&!key)throw fault(503,'O Luna ainda precisa de uma chave na administração.');
        const draft=async(profile,history)=>{
          const member=await budgetMember(user.id,body.agent);
          if(body.previewLevel&&body.op==='trial'){
            if(!['standard','boost'].includes(body.previewLevel)||!Number.isInteger(body.previewLimit)||body.previewLimit<64||body.previewLimit>2048)throw fault(400,'Configuração de teste inválida.');
            member.boost={level:body.previewLevel,limit:body.previewLimit};
          }
          const answer=await meteredReply({owner:user.id,member,profile,history,key});
          if(answer.handoff&&body.op==='suggest')throw fault(409,'Sugestão indisponível. Confira o saldo do Dot ou responda manualmente.');
          return answer;
        };
        if(body.op==='trial'&&key)return json(200,await trialReply(draft,body.profile,body.history));
        if(body.op==='suggest'&&key){
          const result=await dispatch({op:'suggestContext',owner,jid:body.jid,profile:body.profile,messageId:body.messageId});
          return json(200,result.context?await draft({...body.profile,needsName:!!result.needsName},result.context):result);
        }
        command={op:body.op,owner,jid:body.jid,messageId:body.messageId,profile:body.profile,history:body.history,offset:body.offset};
      }else{
      if(!privateJid.test(body?.jid)||!uuid.test(body?.requestId)||typeof body?.text!=='string'||!body.text.trim()||body.text.length>4000)throw fault(400,'Informe uma resposta de até 4.000 caracteres.');
      command={op:'send',owner,jid:body.jid,requestId:body.requestId,text:body.text.trim()};
      }
    } else throw fault(405,'Método inválido.');
    if(meta?.active && ['captureStatus','captureConfigure'].includes(command.op))throw fault(409,'Selecione um número conectado por QR para a captação.');
    if(meta?.active && ['pairing','connect','pairPhone'].includes(command.op))throw fault(409,'O pareamento está disponível nos canais que usam o conector do WhatsApp.');
    json(200,await readWithConnectionHint(command,dispatch));
  } catch(error){json(error.status||503,{error:error.status?error.message:'O serviço de atendimento está indisponível.',...(error.status&&error.code==='disconnected'?{code:'disconnected'}:{})})}
}

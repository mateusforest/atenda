const Empresa = (() => {
  const baseSections={leads:'Leads', clients:'Clientes', services:'Atendimentos', documents:'Documentos', tasks:'Tarefas', payments:'Pagamentos'};
  const singular={leads:'lead',clients:'cliente',services:'atendimento',documents:'documento',tasks:'tarefa',payments:'pagamento'};
  const stages={leads:['Novo','Em contato','Qualificado','Perdido'],clients:['Ativo','Inativo'],services:['Com agente','Com equipe','Concluído'],documents:['Vigente','Em revisão','Arquivado'],tasks:['A fazer','Em andamento','Concluída'],payments:['Pendente','Pago','Cancelado']};
  const empty=()=>({profile:{},sections:[],records:[],connections:[]});
  let state=empty(),rev='',email='',section='leads',settingsTab='Empresa',searchText='',pendingRead=null,fault='';
  const allSections=()=>({...baseSections,...Object.fromEntries(state.sections.map(s=>[s.id,s.name]))});
  const isPrivatePage=()=>['panel','settings'].includes(page);
  const btn=(label,op,id='',primary=false)=>'<button type="button" class="btn '+(primary?'':'light')+'" data-wop="'+esc(op)+'" data-wid="'+esc(id)+'">'+esc(label)+'</button>';
  const tabs=(list,active,op)=>'<div class="ws-tabs">'+Object.entries(list).map(([id,label])=>'<button type="button" aria-pressed="'+(id===active)+'" data-wop="'+op+'" data-wid="'+esc(id)+'">'+esc(label)+'</button>').join('')+'</div>';
  const fld=(label,key,value='',type='text',extra='')=>'<label class="field">'+esc(label)+(type==='area'?'<textarea rows="3" maxlength="3000" name="'+key+'" '+extra+'>'+esc(value||'')+'</textarea>':'<input type="'+type+'" maxlength="'+(key==='secret'?4096:250)+'" name="'+key+'" value="'+esc(value||'')+'" '+extra+'>')+'</label>';
  const sel=(label,key,items,current)=>'<label class="field">'+esc(label)+'<select aria-label="'+esc(label)+'" name="'+key+'">'+Object.entries(items).map(([value,name])=>'<option value="'+esc(value)+'" '+(current===value?'selected':'')+'>'+esc(name)+'</option>').join('')+'</select></label>';
  const choices=arr=>Object.fromEntries(arr.map(s=>[s,s]));
  const out='<output class="ws-message" role="status"></output>';
  const submit=(label)=>'<div class="ws-buttons"><button class="btn" type="submit">'+esc(label)+'</button></div>'+out;
  const moneyBR=value=>Number(value||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  function progress(form,work){const status=form.querySelector('output');if(form.dataset.busy)return;form.dataset.busy='1';if(status)status.textContent='Aguarde…';
    return Promise.resolve().then(work).catch(e=>{if(status)status.textContent=e.message||'Não foi possível concluir.'}).finally(()=>{delete form.dataset.busy})}
  const auth=AtendaAuth.request,access=AtendaAuth.access,takeSession=AtendaAuth.save;
  async function api(action,value){
    const before=rev;
    const token=await access();
    const r=await fetch('/api/workspace',{method:action?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:action?JSON.stringify({action,value,rev}):undefined,cache:'no-store',signal:action?undefined:AbortSignal.timeout(20000)});
    const v=await r.json().catch(error=>{
      if(!r.ok)return {};
      if(error.name==='TimeoutError')throw error;
      throw Error('O servidor não confirmou a operação. Atualize o painel.');
    });
    if(!AtendaAuth.session||AtendaAuth.session.access_token!==token)throw Error('A sessão mudou. Abra novamente a área da empresa.');if(!r.ok){if(r.status===401){AtendaAuth.clear();location.replace('/login')}throw Error(v.error||'Não foi possível acessar o painel.')}
    if(v.state&&(action||rev===before)){state=v.state;rev=v.rev;email=v.email;fault=''}return v;
  }
  function reload(){
    if(!AtendaAuth.session){location.replace('/login');return Promise.resolve()}
    if(pendingRead)return pendingRead;
    const wasLogged=!!email,previousRev=rev;
    fault='';
    pendingRead=api().catch(error=>{
      fault=error.name==='TimeoutError'?'A consulta ao painel demorou. Tente novamente.':error.message;
    }).finally(()=>{
      pendingRead=null;
      if(isPrivatePage()&&(!wasLogged||(page==='panel'&&previousRev!==rev))){
        render();
      }else if(email){
        document.querySelector('.portal-name').textContent=state.profile.company||data.workspace;
      }
    });
    return pendingRead;
  }
  function guest(){return '<section class="card ws-gate"><h2>'+ (pendingRead?'Abrindo sua empresa…':fault?'Acesso ao painel':'Sua área privada')+'</h2><p>'+esc(pendingRead?'Carregando os dados da conta.':fault||'Entre com o e-mail da empresa para acessar seus cadastros e arquivos.')+'</p>'+(pendingRead?'':AtendaAuth.session?btn('Tentar novamente','reload')+' '+btn('Sair','logout'):btn('Entrar','login','',true)+' '+btn('Criar conta','signup'))+'</section>'}
  function accountForm(signup){location.assign(signup?'/cadastro':'/login')}
  function passwordForm(){modal('Alterar senha','<form class="stack" id="ws-password">'+fld('Senha atual','old','','password','required autocomplete="current-password"')+fld('Nova senha','next','','password','required minlength="8" autocomplete="new-password"')+fld('Confirmar nova senha','confirm','','password','required minlength="8" autocomplete="new-password"')+submit('Alterar senha')+'</form>');
    const f=document.getElementById('ws-password');f.onsubmit=e=>{e.preventDefault();progress(f,async()=>{const v=Object.fromEntries(new FormData(f));if(v.next!==v.confirm)throw Error('As novas senhas precisam coincidir.');
      const result=await auth('token?grant_type=password','POST',{email,password:v.old});takeSession(result);await AtendaAuth.changePassword(v.next,result.access_token);f.reset();f.querySelector('output').textContent='Senha atualizada.';
    })}}
  function settings(){
    const names=['Empresa','Perfil e acesso','Financeiro','Assinatura'],p=state.profile;
    const header = title('Configurações','Gerencie os dados da empresa, seu acesso e a assinatura.') + tabs(choices(names),settingsTab,'settingsTab');
    if (settingsTab === 'Assinatura') return header + subscription();
    let body='';
    if(settingsTab==='Empresa')body=fld('Nome da empresa','company',p.company,'text','required')+fld('Setor de atuação','sector',p.sector)+fld('Telefone comercial','phone',p.phone,'tel')+fld('Site','website',p.website,'url')+fld('Sobre a empresa · informação para o cliente','about',p.about,'area')+fld('Orientações internas para a equipe e os agentes','guidelines',p.guidelines,'area');
    if(settingsTab==='Perfil e acesso')body=fld('Seu nome','contact',p.contact)+fld('Cargo ou função','role',p.role)+fld('Telefone do perfil','profilePhone',p.profilePhone,'tel')+fld('E-mail de acesso','accountEmail',email,'email','disabled')+'<div class="ws-buttons ws-full">'+btn('Alterar senha','password')+btn('Sair da conta','logout')+'</div>';
    if(settingsTab==='Financeiro')body=fld('CPF ou CNPJ de faturamento','taxId',p.taxId)+fld('E-mail financeiro','billingEmail',p.billingEmail,'email')+fld('Faturamento mensal informado (R$)','revenue',p.revenue,'number','min="0" step=".01"')+sel('Meio de pagamento preferido','paymentMethod',choices(['','Pix','Boleto','Cartão','Transferência']),p.paymentMethod)+'<div class="ws-full">'+btn('Ver pagamentos do painel','payments')+'</div>';
    return header+(email?'<form class="card ws-fields" data-wform="profile">'+body+'<div class="ws-full">'+submit('Salvar alterações')+'</div></form>':guest());
  }
  function filteredRecords(){
    const s=section,q=searchText.trim().toLocaleLowerCase('pt-BR');
    return state.records.filter(r=>r.section===s&&[r.name,r.contact,r.email,r.status,r.notes,r.waSummary].join(' ').toLocaleLowerCase('pt-BR').includes(q));
  }
  function recordList(){
    const s=section,q=searchText.trim();
    return filteredRecords().map(r=>{
      const initials=r.name.trim().split(/\s+/u).slice(0,2).map(part=>Array.from(part)[0]).join('').toUpperCase();
      const date=/^\d{4}-\d{2}-\d{2}$/.test(r.date)?r.date.split('-').reverse().join('/'):r.date;
      const detail=r.section==='payments'?moneyBR(r.amount):r.file?.name;
      const handoff=r.status==='Com equipe'&&r.waNotice?(r.waNotice.reminder?'Lembrete de 24 horas':'Novo encaminhamento'):'';
      return '<button type="button" class="ws-row client-row" data-wop="editRecord" data-wid="'+esc(r.id)+'">'+
        '<span class="client-initials" aria-hidden="true">'+esc(initials)+'</span><span class="client-ident"><b>'+esc(r.name)+'</b>'+
        [r.contact,r.email,detail,handoff].filter(Boolean).map(value=>'<small>'+esc(value)+'</small>').join('')+'</span>'+
        '<span class="record-end"><span class="badge">'+esc(r.status||'Abrir')+'</span>'+(date?'<small aria-label="Data">'+esc(date)+'</small>':'')+'</span></button>';
    }).join('')||'<p class="muted">'+(q?'Nenhum resultado para esta busca.':s==='clients'?'Nenhum cliente cadastrado.':'Nenhum registro nesta seção.')+'</p>';
  }
  async function exportReport(){
    const scope=section,name=allSections()[scope],rows=filteredRecords();
    const {recordsCsv}=await import('/panel-report.mjs');
    const blob=new Blob(['\uFEFF',recordsCsv(scope,rows)],{type:'text/csv;charset=utf-8'});
    const url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;
    link.download='Atenda-'+name.replace(/[^\p{L}\d_-]+/gu,'-')+'.csv';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function paymentSummary(){const sums={Pendente:0,Pago:0};for(const r of state.records)if(r.section==='payments'&&Object.hasOwn(sums,r.status))sums[r.status]+=Number(r.amount)||0;return '<div class="ws-totals"><span>Pendente <b>'+esc(moneyBR(sums.Pendente))+'</b></span><span>Pago <b>'+esc(moneyBR(sums.Pago))+'</b></span></div>'}
  function panel(){const names={...allSections(),agenda:'Agendamento e Reservas'};if(section==='agenda')return title('Meu painel','Leads, clientes, documentos e o que sua empresa precisa acompanhar.')+tabs(names,section,'section')+(email?'<atenda-agenda></atenda-agenda>':guest());if(!names[section])section='leads';
    const openTasks=state.records.filter(r=>r.section==='tasks'&&r.status!=='Concluída').length;
    const overview='<header class="workspace-hero company-hero"><div class="workspace-intro"><h1>Meu painel</h1><p>Cadastros e registros de '+esc(state.profile.company||'sua empresa')+'.</p></div><div class="workspace-art" aria-hidden="true"></div>'+
      (email?'<dl class="workspace-pulse"><div><dt>Clientes cadastrados</dt><dd>'+state.records.filter(r=>r.section==='clients').length+'</dd></div><div><dt>Tarefas em aberto</dt><dd>'+openTasks+'</dd></div></dl>':'')+'</header>';
    return overview+tabs(names,section,'section')+(email?'<section class="card stack"><div class="heading"><h2>'+esc(names[section])+'</h2><div class="ws-buttons">'+btn('Exportar CSV','exportReport')+btn('Nova seção','addSection')+btn('Adicionar '+(singular[section]||'registro'),'editRecord','',true)+'</div></div>'+(section==='payments'?paymentSummary()+'<div class="ws-buttons">'+btn('Avisos por WhatsApp','financeSettings')+' '+btn('Enviar boleto ou nota','financeDoc')+'</div>':'')+'<input data-wsearch aria-label="Buscar nos registros" placeholder="Buscar nesta seção" value="'+esc(searchText)+'"><div id="ws-rows">'+recordList()+'</div></section>':guest());
  }
  async function financeApi(body){
    const token=await access();
    const response=await fetch('/api/workspace?action=finance',{method:body?'POST':'GET',cache:'no-store',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
    const result=await response.json();
    if(AtendaAuth.session?.access_token!==token)throw Error('A sessão mudou. Abra o painel novamente.');
    if(!response.ok)throw Error(result.error||'Não foi possível acessar os avisos.');
    return result;
  }
  async function financeSettings(){
    const cfg=await financeApi();
    const options={'':'WhatsApp principal',...Object.fromEntries(cfg.agents.map(a=>[a.id,'WhatsApp do Financeiro · '+a.name]))};
    if(cfg.channel&&!options[cfg.channel])options[cfg.channel]='Financeiro indisponível';
    modal('Avisos financeiros por WhatsApp','<form id="finance-settings" class="stack">'+
      sel('Enviar avisos pelo número', 'channel',options,cfg.channel)+
      sel('Envio de boletos, notas e lembretes','enabled',{off:'Desativado',on:'Ativado'},cfg.enabled?'on':'off')+
      '<p class="muted">O lembrete sai às 9h de Brasília no dia do vencimento. A baixa do pagamento cancela o lembrete pendente. Desativar os avisos cancela os envios na fila.</p>'+
      (!cfg.agents.length?'<p>Para usar outro remetente, conecte um número a um Dot Financeiro ativo em WhatsApp.</p>':'')+
      '<p>Na fila: '+esc(cfg.counts.pending||0)+' · Enviados: '+esc(cfg.counts.sent||0)+' · Sem confirmação: '+esc(cfg.counts.unconfirmed||0)+'</p>'+
      submit('Salvar remetente')+'</form><details><summary>Conectar emissor de boletos e notas</summary>'+
      '<p>Use este endereço no servidor da integração e envie a chave no cabeçalho Authorization como Bearer.</p>'+
      '<code>/api/workspace?action=finance-event</code><p>'+btn(cfg.hasKey?'Substituir chave do emissor':'Gerar chave do emissor','financeKey')+'</p><output id="finance-key"></output></details>');
    const f=document.querySelector('#finance-settings');
    f.onsubmit=e=>{e.preventDefault();progress(f,async()=>{
      await financeApi({op:'settings',enabled:f.elements.enabled.value==='on',channel:f.elements.channel.value});
      f.querySelector('output').textContent='Preferência salva.';
    })};
  }
  function financeDocument(){
    const rows=state.records.filter(r=>r.section==='payments');
    if(!rows.length){modal('Enviar boleto ou nota','<p>Cadastre um pagamento com um contato relacionado e o WhatsApp do cliente.</p>');return}
    modal('Enviar boleto ou nota','<form class="stack" id="finance-document">'+
      sel('Pagamento','ref',Object.fromEntries(rows.map(r=>[r.id,r.name+' · '+r.status+' · '+moneyBR(r.amount)])),rows[0].id)+
      sel('Documento','tipo',{'boleto.emitido':'Boleto','nota.emitida':'Nota fiscal'},'boleto.emitido')+
      fld('Link do documento emitido','url','','url','required')+'<div hidden id="finance-note-id">'+fld('Número ou identificador da nota','documento')+'</div>'+
      '<p>O aviso será enviado ao WhatsApp do contato relacionado. O boleto também agenda um lembrete de vencimento.</p>'+submit('Agendar envio')+'</form>');
    const f=document.querySelector('#finance-document');
    f.elements.tipo.onchange=()=>{const note=f.elements.tipo.value==='nota.emitida';f.querySelector('#finance-note-id').hidden=!note;f.elements.documento.required=note};
    f.onsubmit=e=>{e.preventDefault();progress(f,async()=>{
      const {result}=await financeApi({op:'document',...Object.fromEntries(new FormData(f))});
      f.querySelector('output').textContent=({agendado:'Envio agendado.',desativado:'Ative os avisos por WhatsApp em Pagamentos.',encerrada:'A cobrança já foi encerrada.',ja_registrado:'Este envio já foi registrado.'})[result];
    })};
  }
  function recordForm(id,draft){const r=state.records.find(r=>r.id===id)||draft||{},s=r.section||section;
    const contact=['clients','leads'].includes(s);
    let fields=fld(s==='payments'?'Descrição do pagamento':'Nome ou título','name',r.name,'text','required')+sel('Situação','status',choices(stages[s]||['Aberto','Em andamento','Concluído']),r.status)+fld(s==='payments'?'Vencimento':'Data','date',r.date,'date');
    if(contact)fields+=fld('Telefone','contact',r.contact,'tel')+fld('E-mail','email',r.email,'email');
    else fields+=sel('Contato relacionado','related',{'':'Sem vínculo',...Object.fromEntries(state.records.filter(x=>['clients','leads'].includes(x.section)).map(x=>[x.id,x.name]))},r.related);
    if(r.leadSource?.title)fields+='<p>Campanha de origem · '+esc(r.leadSource.title)+'</p>';
    if(r.leadInterest)fields+='<p>Interesse informado · '+esc(r.leadInterest)+'</p>';
    if(r.captureResult)fields+='<p><strong>Captação · '+esc(({quente:'Quente',morno:'Morno',frio:'Frio'})[r.captureResult.temperature]||'')+'</strong> '+esc(r.captureResult.reason||'')+'</p>'+(r.captureResult.summary?'<p>'+esc(r.captureResult.summary)+'</p>':'');
    if(r.optOut)fields+='<p>Este contato pediu para não receber mensagens e está bloqueado na captação.</p>';
    else if(s==='leads')fields+='<label class="capture-consent"><input type="checkbox" name="captureConsent" '+(r.captureConsent?'checked':'')+'> Este contato autorizou receber mensagens comerciais neste WhatsApp. Informe o telefone com DDD.</label>';
    if(s==='payments')fields+=fld('Valor (R$)','amount',r.amount,'number','required min="0" step=".01"');
    if(s==='documents')fields+=r.file?btn('Baixar '+r.file.name,'download',r.file.id):'<label class="field">Arquivo de até 2 MB<input type="file" name="attachment" required></label>';
    if(r.waSummary)fields+='<details open><summary>Solicitação pelo WhatsApp</summary><p style="white-space:pre-line">'+esc(r.waSummary)+'</p></details>';
    if(r.waNotice?.jid)fields+='<a class="btn light" href="/portal#conversa='+encodeURIComponent(r.waNotice.jid)+'" target="_blank" rel="noopener">Abrir conversa no WhatsApp da Atenda</a>';
    fields+=fld('Observações','notes',r.notes,'area');
    modal((id?'Editar ':'Adicionar ')+(singular[s]||'registro'),'<form class="stack" id="ws-record">'+fields+(s==='leads'&&id?btn('Converter em cliente','convert',id):'')+submit('Salvar')+'</form>');
    const f=document.getElementById('ws-record');if(f.elements.captureConsent)f.elements.contact.oninput=()=>{f.elements.captureConsent.checked=false};
    f.onsubmit=e=>{e.preventDefault();progress(f,async()=>{
      const value=Object.fromEntries(new FormData(f)),file=value.attachment;delete value.attachment;
      if(file?.size){if(file.size>2*1024*1024)throw Error('O limite é de 2 MB por arquivo.');const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file)});value.upload={name:file.name,data}}
      await api('record',{...value,id,section:s});dialog.close();render();
    })}}
  async function dotContact(message){
    const text=message.trim().replace(/[?!.]+$/u,'').replace(/^(?:dot[, ]+|por favor[, ]+)+/iu,'').trim();
    const command=text.replace(/^(?:quero\s+)?(?:cadastrar|cadastre|cadastra|adicionar|adicione|criar|crie)\s+/iu,'');
    const create=command!==text && command.match(/^(?:(?:um|uma|o|a|novo|nova)\s+)*(?<kind>lead|cliente)\b[\s:\-]*(?<name>.*)$/iu);
    const named=command!==text && command.match(/^(?<name>.+?)\s+como\s+(?<kind>lead|cliente)$/iu);
    const draft=(create||named)?.groups;
    const lookup=text.match(/^(?:buscar|busque|procurar|procure|consultar|consulte|ver)\s+(?:(?:o|a)\s+)?(lead|cliente)\s+(.+)$/iu);
    const question=text.match(/^(?:(?:o|a)\s+)?(.+?)\s+(?:j[áa]\s+)?(?:est[áa]|foi)\s+(?:cadastrad[oa]|registrad[oa])(?:\s+como\s+(lead|cliente))?$/iu);
    if(!draft&&!lookup&&!question)return null;
    const kind=(draft?.kind||lookup?.[1]||question?.[2]||'').toLowerCase();
    const name=(draft?.name??lookup?.[2]??question?.[1]??'').trim();
    const target=kind==='cliente'?'clients':'leads';
    await api();
    const normalize=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR');
    const contacts=state.records.filter(r=>['clients','leads'].includes(r.section)&&(!kind||draft||r.section===target));
    const exact=contacts.filter(r=>name&&normalize(r.name)===normalize(name));
    const matches=exact.length||draft?exact:contacts.filter(r=>name&&normalize(r.name).includes(normalize(name)));
    if(matches.length===1){
      const r=matches[0];
      return [r.name+' consta em '+baseSections[r.section]+(r.status?' · '+r.status:'')+'.',['Abrir cadastro',()=>{section=r.section;searchText='';go('panel');recordForm(r.id)}]];
    }
    if(matches.length>1)return ['Encontrei '+matches.length+' cadastros para “'+name+'”. Informe o nome completo para identificar a pessoa.'];
    if(!draft)return ['Não encontrei “'+name+'” em '+(kind?baseSections[target]:'Leads ou Clientes')+'.'];
    return ['Confira os dados e clique em Salvar para cadastrar '+(name||'o contato')+'.',['Revisar '+kind,()=>{section=target;searchText='';go('panel');recordForm('',{name,section:target})}]];
  }
  function addSection(){modal('Nova seção','<form class="stack" id="ws-section">'+fld('Nome da seção','name','','text','required')+submit('Criar seção')+'</form>');const f=document.getElementById('ws-section');
    f.onsubmit=e=>{e.preventDefault();progress(f,async()=>{const name=f.elements.name.value.trim();if(Object.values(allSections()).some(v=>v.toLowerCase()===name.toLowerCase()))throw Error('Escolha outro nome.');await api('section',{name});section=state.sections.at(-1).id;searchText='';dialog.close();render()})}}
  function fact(msg){const p=state.profile;
    if(/telefone|contato da empresa/i.test(msg))return p.phone?'Telefone da empresa: '+p.phone:'';
    if(/site|website/i.test(msg))return p.website||'';
    if(/sobre a empresa|qual.*empresa|o que.*empresa|qual.*setor/i.test(msg))return [p.company,p.sector,p.about].filter(Boolean).join(' · ');
    return '';}
  document.addEventListener('click',async event=>{const b=event.target.closest('[data-wop]');if(!b)return;const {wop:op,wid:id}=b.dataset;
    try{
      if(op==='login'||op==='signup')return accountForm(op==='signup');
      if(op==='reload')return reload();
      if(op==='logout'){document.body.classList.add('signing-out');try{await AtendaAuth.logout();location.replace('/login')}catch(e){document.body.classList.remove('signing-out');throw e}return}
      if(op==='settingsTab'){
        settingsTab=id;
        return go(id==='Assinatura'?'billing':'settings');
      }
      if(op==='section'){section=id;searchText='';return render()}
      if(op==='payments'){section='payments';searchText='';return go('panel')}
      if(!email)return accountForm(false);
      if(op==='financeSettings'){b.disabled=true;return await financeSettings()}
      if(op==='financeDoc')return financeDocument();
      if(op==='financeKey'){
        if(b.textContent.includes('Substituir')&&!confirm('Substituir a chave? O emissor precisará da nova chave.'))return;
        b.disabled=true;const result=await financeApi({op:'key'});
        document.querySelector('#finance-key').textContent='Copie a chave agora: '+result.token;
        b.textContent='Substituir chave do emissor';return;
      }
      if(op==='exportReport'){b.disabled=true;return await exportReport()}
      if(op==='password')return passwordForm();
      if(op==='editRecord')return recordForm(id);
      if(op==='addSection')return addSection();
      if(op==='convert'){const f=b.closest('form');return progress(f,async()=>{if(!f.reportValidity())return;await api('record',{...Object.fromEntries(new FormData(f)),id,section:'clients',status:'Ativo'});section='clients';searchText='';dialog.close();render()})}
      if(op==='download'){b.disabled=true;const r=await fetch('/api/workspace?file='+encodeURIComponent(id),{headers:{Authorization:'Bearer '+await access()}});if(!r.ok)throw Error('Não foi possível baixar o arquivo.');
        const a=document.createElement('a'),url=URL.createObjectURL(await r.blob());a.href=url;a.download=state.records.find(r=>r.file?.id===id)?.file.name||'documento';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)}
    }catch(e){const output=b.closest('form')?.querySelector('output');if(output)output.textContent=e.message;else alert(e.message)}finally{b.disabled=false}
  });
  document.addEventListener('input',e=>{if(e.target.matches('[data-wsearch]')){searchText=e.target.value;document.getElementById('ws-rows').innerHTML=recordList()}});
  document.addEventListener('submit',e=>{const f=e.target;if(f.dataset.wform!=='profile')return;e.preventDefault();progress(f,async()=>{await api('profile',Object.fromEntries(new FormData(f)));document.querySelector('.portal-name').textContent=state.profile.company||data.workspace;f.querySelector('output').textContent='Alterações salvas.'})});
  return {saveQuickProfile(company,about){return api('profile',{company,about})},openLeads(){section='leads';searchText='';go('panel')},settings,selectSubscription(selected){if(selected)settingsTab='Assinatura';else if(settingsTab==='Assinatura')settingsTab='Empresa'},panel,dotContact,fact,init:reload,get company(){return state.profile.company},get companyFacts(){const p=state.profile;return email?[p.company,p.sector,p.about,p.phone&&'Telefone comercial: '+p.phone,p.website].filter(Boolean).join('\n').slice(0,2000):''},get guidelines(){return email?state.profile.guidelines:''},get privatePage(){return isPrivatePage()},get logged(){return !!email}};
})();

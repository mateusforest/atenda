import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {captureAgent} from '../gateway/capture.mjs';
import {automaticAgent} from '../gateway/automatic.mjs';
import {receiver} from '../gateway/receiver.mjs';
import {approvalFor,checkPlan,localTime,nextSend} from '../lib/capture-plan.mjs';
import {campaignEvents,campaignMessage,captureResource,presentationFile} from '../lib/capture-campaign.mjs';
import {captureReply,openingMessages,ungrounded} from '../lib/capture-ai.mjs';
import {captureLeads} from '../lib/capture-access.mjs';
import {importSource,receiveLeads} from '../lib/lead-intake.mjs';
import {models} from '../dist/agent-models.mjs';
import {asksIfHuman,asksToStop,defaultPlan,importStatement,normalizePhone,phoneKey,samePhone,stopNotice} from '../dist/capture-rules.mjs';

process.env.WA_BRIDGE_SECRET='ab'.repeat(32);
const minute=60000,hour=60*minute,day=24*hour;
// Terça-feira, 15/12/2026, 10h em São Paulo.
const tuesday=Date.parse('2026-12-15T13:00:00Z');
const basePlan=(change={})=>{
  const plan=defaultPlan('2026-12-15');
  plan.approach={...plan.approach,goal:'Marcar visita',offer:'Apartamento de 2 quartos no Centro por R$ 450.000.',never:'melhor da cidade'};
  plan.message='Olá, {nome}! Aqui é da Imobiliária Teste.';
  return {...plan,...change,schedule:{...plan.schedule,gradual:false,...change.schedule}};
};
const approve=(owner,agent,plan)=>{const checked=checkPlan(plan);return {...plan,approval:approvalFor(owner,agent,checked)}};

function scene({plan=basePlan(),contacts=3,db=new DatabaseSync(':memory:'),owner={id:randomUUID(),email:'conta@example.test'},agent=randomUUID(),sessionId='s',start=true,world}={}){
  world??={time:tuesday,online:true,sent:[],files:[],events:[],chats:new Map(),fail:false,missing:new Set(),composed:[],
    phones:Array.from({length:contacts},(_,i)=>'55119900000'+String(i).padStart(2,'0'))};
  const rowsOf=jid=>{if(!world.chats.has(jid))world.chats.set(jid,[]);return world.chats.get(jid)};
  const gateway=async(path,body)=>{
    if(path==='sessions')return [{sessionId,status:world.online?'CONNECTED':'DISCONNECTED'}];
    if(path.endsWith('/check'))return {results:body.numbers.map(n=>({number:n,exists:!world.missing.has(n),jid:n+'@s.whatsapp.net'}))};
    if(path.includes('?inbox='))return {chats:[...world.chats].filter(([,rows])=>rows.length&&!rows.at(-1).fromMe).map(([jid,rows])=>({jid,time:rows.at(-1).timestamp}))};
    const jid=decodeURIComponent(path.split('/')[2]);
    if(path.startsWith('chat/'))return rowsOf(jid).slice(-100);
    const key=randomUUID(),file=path.endsWith('/media');
    if(file)world.files.push({jid,name:body.get('file').name,type:body.get('type')});
    else world.sent.push({jid,text:body.message.text,at:world.time});
    if(world.fail)throw Error('sem confirmação');
    rowsOf(jid).push({keyId:key,fromMe:true,content:file?'':body.message.text,type:file?'DOCUMENT':'TEXT',timestamp:world.time,remoteJid:jid});
    return {key:{id:key}};
  };
  let execute,capture;
  const draft=async(profile,history)=>world.answer(profile,history);
  const automatic=automaticAgent({db,sessionId,gateway,execute:cmd=>execute(cmd),draft,campaign:()=>capture});
  const options={db,sessionId,gateway,automatic,now:()=>world.time,random:()=>0,
    leads:async()=>world.phones.map((phone,i)=>({phone,name:'Pessoa '+i})),
    compose:async body=>{world.composed.push(body);return {text:(body.step==='first'?'Olá! ':'Retomando. ')+body.phone+'\n\n'+stopNotice}},
    publish:async body=>{world.events.push(...body.events)},file:async()=>Buffer.from('%PDF-1.4')};
  capture=captureAgent(options);
  execute=receiver({capture,db,gateway,session:sessionId,sessionId,ownerEmail:owner.email,automatic});
  const profile={name:'Dot',goal:'Captar',greeting:'Oi',handoff:''};
  if(start){
    automatic.configure({mode:'enable',revision:'',owner,agent,profile});
    capture.configure({owner,agent,enabled:true,plan:approve(owner.id,agent,plan)});
  }
  const step=async(ms=0)=>{world.time+=ms;await capture.tick()};
  // O atendimento usa o relógio do sistema; o simulado só muda a hora da captação.
  const write=(phone,content,extra={})=>rowsOf(phone+'@s.whatsapp.net').push({keyId:randomUUID(),fromMe:false,content,type:'TEXT',timestamp:Math.max(world.time,Date.now()),remoteJid:phone+'@s.whatsapp.net',...extra});
  return {db,world,owner,agent,plan,capture,automatic,execute:cmd=>execute(cmd),step,write,rowsOf,sessionId};
}

test('telefone brasileiro aceita os formatos das planilhas e recusa número que perdeu dígitos',()=>{
  for(const value of ['11 99876-5432','(11) 99876-5432','011 998765432','+55 11 99876-5432','5511998765432','0055 11 99876 5432'])assert.equal(normalizePhone(value),'5511998765432',value);
  assert.equal(normalizePhone('11 3333-4444'),'551133334444');
  assert.equal(normalizePhone('+1 415 555 0100'),'14155550100');
  for(const value of ['5,51199E+12','5.51199E+12','99876-5432','','11 1234','abc 11 998765432'])assert.equal(normalizePhone(value),'',value);
  assert.equal(phoneKey('5511998765432'),'551198765432');
  assert.ok(samePhone('5511998765432','551198765432'));
  assert.ok(!samePhone('5511933334444','551133334444'),'celular e fixo são linhas diferentes');
});

test('pedido de saída é reconhecido sem confundir uma resposta comum',()=>{
  for(const text of ['SAIR','pare','Pare, por favor','não quero','Não quero mais','não tenho interesse','Parem de me mandar mensagens','não me mande mais mensagem','me tira dessa lista','Quero que remova meu número','não quero receber mensagens','Vou denunciar','stop'])assert.ok(asksToStop(text),text);
  for(const text of ['não quero financiamento','Não','não, prefiro aluguel','Quero sair do aluguel','pode parar na minha casa?','me mande mais informações','não me ligue agora, só mensagem mais tarde','Vou cancelar a visita de hoje','não quero apartamento, quero casa'])assert.ok(!asksToStop(text),text);
  for(const text of ['Você é um robô?','estou falando com uma pessoa?','é bot?','isso é inteligência artificial?'])assert.ok(asksIfHuman(text),text);
  assert.ok(!asksIfHuman('Somos uma família de 4 pessoas'));
});

test('a programação respeita data de início, dias, horário de São Paulo e limites',()=>{
  const plan=checkPlan(basePlan()),at=(now,extra={})=>nextSend(plan,{now,...extra});
  assert.equal(at(tuesday),tuesday);
  assert.equal(at(Date.parse('2026-12-15T11:00:00Z')),Date.parse('2026-12-15T12:00:00Z'),'antes das 9h espera abrir');
  assert.equal(at(Date.parse('2026-12-18T21:00:00Z')),Date.parse('2026-12-21T12:00:00Z'),'sexta às 18h pula para segunda');
  assert.equal(at(Date.parse('2026-12-10T15:00:00Z')),Date.parse('2026-12-15T12:00:00Z'),'aguarda a data de início');
  assert.equal(at(tuesday,{today:15}),Date.parse('2026-12-16T12:00:00Z'),'limite do dia');
  assert.equal(at(tuesday,{month:300}),Date.parse('2027-01-01T12:00:00Z'),'limite do mês');
  assert.equal(localTime(Date.parse('2026-12-16T02:59:00Z')).date,'2026-12-15');
  const bad=change=>assert.throws(()=>checkPlan(basePlan({schedule:change})),{status:400});
  bad({perDay:51});bad({perMonth:301});bad({interval:1});bad({days:[]});bad({days:[7]});bad({from:'07:00'});bad({to:'21:00'});bad({from:'10:00',to:'10:30'});bad({start:'2026-02-31'});
  assert.throws(()=>checkPlan(basePlan({followups:{max:3,days:2}})),{status:400});
});

test('o conector recusa campanha sem aprovação ou com abordagem alterada depois dela',()=>{
  const s=scene({start:false}),{owner,agent}=s;
  s.automatic.configure({mode:'enable',revision:'',owner,agent,profile:{name:'Dot',goal:'Captar',greeting:'Oi'}});
  const go=plan=>s.capture.configure({owner,agent,enabled:true,plan});
  assert.throws(()=>go(s.plan),{status:409});
  const approved=approve(owner.id,agent,s.plan);
  assert.throws(()=>go({...approved,approach:{...approved.approach,offer:'Outro imóvel'}}),{status:409});
  assert.throws(()=>go(approve(randomUUID(),agent,s.plan)),{status:409},'aprovação de outra empresa');
  assert.throws(()=>go({...approved,schedule:{...approved.schedule,perDay:500}}),{status:400});
  assert.equal(go({...approved,schedule:{...approved.schedule,perDay:3}}).enabled,true,'mudar o ritmo não exige nova aprovação');
  s.db.close();
});

test('limite diário, intervalo e começo gradual valem também depois de reiniciar o conector',async()=>{
  const s=scene({contacts:30,plan:basePlan({schedule:{perDay:12,gradual:true,interval:10}})});
  await s.step();assert.equal(s.world.sent.length,1);
  await s.step(5*minute);assert.equal(s.world.sent.length,1,'intervalo mínimo');
  const restarted=scene({...s,start:false});
  await restarted.step(minute);assert.equal(s.world.sent.length,1,'o reinício não zera o intervalo');
  for(let i=0;i<20;i++)await restarted.step(10*minute);
  assert.equal(s.world.sent.length,5,'primeiro dia');
  assert.equal(restarted.capture.status().progress.todayLimit,5);
  s.world.time=tuesday+day;
  for(let i=0;i<30;i++)await restarted.step(10*minute);
  assert.equal(s.world.sent.length,15,'segundo dia');
  s.world.time=tuesday+2*day;
  for(let i=0;i<30;i++)await restarted.step(10*minute);
  assert.equal(s.world.sent.length,27,'o limite escolhido continua valendo');
  assert.ok(s.world.sent.every(m=>{const t=localTime(m.at);return t.minutes>=540&&t.minutes<1080}));
  assert.equal(new Set(s.world.sent.map(m=>m.jid)).size,27);
  s.db.close();
});

test('pausar e retomar não encurta o intervalo e fora do horário nada é enviado',async()=>{
  const s=scene();
  await s.step();
  s.capture.configure({owner:s.owner,agent:s.agent,enabled:false});
  s.capture.configure({owner:s.owner,agent:s.agent,enabled:true});
  await s.step(minute);assert.equal(s.world.sent.length,1);
  s.world.time=Date.parse('2026-12-15T22:00:00Z');await s.step();assert.equal(s.world.sent.length,1);
  s.world.time=Date.parse('2026-12-19T15:00:00Z');await s.step();assert.equal(s.world.sent.length,1,'sábado');
  s.db.close();
});

test('retomada acontece no máximo duas vezes e para quando a pessoa responde',async()=>{
  const s=scene({contacts:2,plan:basePlan({followups:{max:2,days:1}})});
  await s.step();await s.step(15*minute);assert.equal(s.world.sent.length,2);
  const [silent,answered]=s.world.phones;
  s.world.time+=hour;s.write(answered,'Tenho interesse',{timestamp:s.world.time});
  for(let d=1;d<=6;d++){
    s.world.time=tuesday+d*day;
    for(let i=0;i<6;i++)await s.step(20*minute);
  }
  const steps=phone=>s.world.composed.filter(c=>c.phone===phone).map(c=>c.step);
  assert.deepEqual(steps(silent),['first','follow-1','follow-2']);
  assert.deepEqual(steps(answered),['first']);
  assert.equal(s.world.composed.at(-1).previous.length,2,'a IA recebe o que já foi enviado');
  assert.equal(s.capture.status().progress.followups,2);
  s.db.close();
});

test('envio incerto nunca se repete, três seguidos pausam e o histórico confirma o que chegou',async()=>{
  const s=scene({contacts:6});
  s.world.fail=true;
  await s.step();
  const restarted=scene({...s,start:false});
  for(let i=0;i<8;i++)await restarted.step(15*minute);
  assert.equal(s.world.sent.length,3);assert.equal(new Set(s.world.sent.map(m=>m.jid)).size,3);
  assert.equal(restarted.capture.status().enabled,false);assert.match(restarted.capture.status().reason,/seguidos/);
  const {jid,text}=s.world.sent[0];
  const rows=[{keyId:'confirmado',fromMe:true,content:text,type:'TEXT',timestamp:tuesday}];
  assert.equal(restarted.capture.observe(jid,rows,{settled:true}).state,'sent');
  s.db.close();
});

test('número desconectado por cinco minutos pausa a campanha com o motivo',async()=>{
  const s=scene();s.world.online=false;
  await s.step();assert.equal(s.capture.status().enabled,true);
  await s.step(2*minute);s.world.online=true;await s.step(minute);assert.equal(s.capture.status().enabled,true,'queda curta');
  s.world.online=false;await s.step(minute);await s.step(5*minute);
  assert.equal(s.capture.status().enabled,false);assert.match(s.capture.status().reason,/desconectado/);
  s.db.close();
});

test('número sem WhatsApp e conversa já existente ficam de fora sem gastar o limite',async()=>{
  const s=scene({contacts:3});
  s.world.missing.add(s.world.phones[0]);
  // O histórico está na forma antiga, sem o nono dígito.
  s.rowsOf(phoneKey(s.world.phones[1])+'@s.whatsapp.net').push({keyId:'antiga',fromMe:false,content:'Oi',timestamp:1});
  await s.step();
  assert.deepEqual(s.world.sent.map(m=>m.jid),[s.world.phones[2]+'@s.whatsapp.net']);
  const {counts,monthly}=s.capture.status();assert.deepEqual({...counts},{existing:1,invalid:1,sent:1});assert.equal(monthly.used,1);
  s.db.close();
});

test('pedido de saída encerra na hora, bloqueia o contato e muitos pedidos pausam a campanha',async()=>{
  const s=scene({contacts:8});
  for(let i=0;i<5;i++)await s.step(15*minute);
  assert.equal(s.world.sent.length,5);
  s.world.answer=()=>assert.fail('o Dot não responde a quem pediu para sair');
  for(const phone of s.world.phones.slice(0,3)){s.write(phone,'PARE');s.write(phone,'obrigado');}
  await s.automatic.tick();
  assert.equal(s.world.sent.length,5);
  const status=s.capture.status();
  assert.equal(status.progress.stopped,3);assert.equal(status.enabled,false);assert.match(status.reason,/3 de 5/);
  await s.step(minute);
  assert.deepEqual(s.world.events.filter(e=>e.type==='stop').map(e=>e.phone),s.world.phones.slice(0,3));
  // Voltou a falar: a equipe decide, o Dot continua calado.
  s.world.time=Date.now()+minute;s.write(s.world.phones[0],'Mudei de ideia',{timestamp:Date.now()+2*minute});
  await s.automatic.tick();
  assert.equal((await s.execute({op:'history',owner:s.owner,jid:s.world.phones[0]+'@s.whatsapp.net'})).withTeam,true);
  assert.equal(s.world.sent.length,5);
  s.db.close();
});

test('lead quente vai para a equipe com resumo, recebe a apresentação uma vez e o responsável é avisado',async t=>{
  t.mock.timers.enable({apis:['Date'],now:tuesday});
  const plan=basePlan({presentation:{id:randomUUID(),name:'Apresentação.pdf'},notify:'11 98888-7777'});
  const s=scene({contacts:1,plan}),phone=s.world.phones[0];
  const advance=async ms=>{t.mock.timers.setTime(Date.now()+ms);s.world.time=Date.now();await s.automatic.tick();await s.capture.tick()};
  await advance(0);assert.equal(s.world.sent.length,1);assert.equal(s.world.files.length,0,'nada de PDF na primeira mensagem');
  let seen;
  s.world.answer=profile=>{seen=profile.capture;return {text:'Claro! Estou enviando a apresentação por aqui.',capture:{stop:false,temperature:'morno',reason:'Pediu material',summary:'Quer conhecer',answers:[{question:plan.questions[0],answer:'Compra'}],presentation:true}}};
  await advance(minute);s.write(phone,'Tem apresentação?');await advance(minute);
  assert.equal(seen.presentation,true);
  assert.deepEqual(s.world.files,[{jid:phone+'@s.whatsapp.net',name:'Apresentação.pdf',type:'document'}]);
  s.world.answer=profile=>{seen=profile.capture;return {text:'Obrigado! O responsável vai continuar por aqui.',handoff:true,capture:{stop:false,temperature:'quente',reason:'Quer visitar',summary:'Compra no Centro',answers:[{question:plan.questions[1],answer:'Centro'}],presentation:false}}};
  s.write(phone,'Quero visitar amanhã');await advance(minute);await advance(minute);await advance(minute);
  assert.equal(seen.presentation,false,'a apresentação não é oferecida de novo');
  assert.deepEqual(seen.answers,[{question:plan.questions[0],answer:'Compra'}]);
  const notices=s.world.sent.filter(m=>m.jid==='5511988887777@s.whatsapp.net');
  assert.equal(notices.length,1);assert.match(notices[0].text,/Quer visitar/);assert.equal(s.world.files.length,1);
  const [lead]=s.capture.status().results;
  assert.equal(lead.temperature,'quente');assert.equal(lead.summary,'Compra no Centro');assert.equal(lead.answers.length,2);
  const total=s.world.sent.length;
  s.world.answer=()=>assert.fail('a conversa já é da equipe');
  s.write(phone,'Oi?');s.write('5511988887777','Recebi, obrigado');await advance(minute);
  assert.equal(s.world.sent.length,total);
  assert.equal(s.world.events.findLast(e=>e.temperature).temperature,'quente');
  s.db.close();
});

test('o Dot cala quando uma pessoa da empresa responde pelo telefone ou pelo portal',async t=>{
  t.mock.timers.enable({apis:['Date'],now:tuesday});
  const s=scene({contacts:2}),[one,two]=s.world.phones;
  const advance=async ms=>{t.mock.timers.setTime(Date.now()+ms);s.world.time=Date.now();await s.automatic.tick();await s.capture.tick()};
  await advance(0);await advance(15*minute);assert.equal(s.world.sent.length,2);
  s.world.answer=()=>assert.fail('uma pessoa assumiu');
  s.write(one,'Oi',{timestamp:Date.now()});s.write(one,'Oi, aqui é o corretor',{fromMe:true});s.write(one,'Que bom!');
  await s.execute({op:'send',owner:s.owner,jid:two+'@s.whatsapp.net',requestId:randomUUID(),text:'Assumindo por aqui'});
  await advance(minute);s.write(two,'Certo');
  const total=s.world.sent.length;
  for(let d=0;d<5;d++)await advance(day);
  assert.equal(s.world.sent.length,total,'sem resposta automática e sem retomada');
  s.db.close();
});

test('lembrete automático da agenda não conta como pessoa assumindo a conversa',async()=>{
  const s=scene({contacts:1}),jid=s.world.phones[0]+'@s.whatsapp.net';
  await s.step();
  s.rowsOf(jid).push({keyId:'lembrete',fromMe:true,content:'Sua visita é amanhã',type:'TEXT',timestamp:s.world.time+1000});
  s.db.prepare('INSERT INTO system_messages VALUES(?)').run('lembrete');
  assert.equal(s.capture.observe(jid,s.rowsOf(jid),{settled:true}).silent,undefined);
  s.rowsOf(jid).push({keyId:'pessoa',fromMe:true,content:'Oi, aqui é o corretor',type:'TEXT',timestamp:s.world.time+2000});
  assert.equal(s.capture.observe(jid,s.rowsOf(jid),{settled:true}).silent,true);
  s.db.close();
});

test('perda da liberação pausa o envio e mantém o motivo na tela',async()=>{
  const s=scene();
  const blocked=captureAgent({db:s.db,sessionId:'s',automatic:s.automatic,now:()=>s.world.time,
    gateway:async()=>[{sessionId:'s',status:'CONNECTED'}],leads:async()=>{throw Object.assign(Error('Mensalidade sem pagamento.'),{status:402})}});
  await blocked.tick();
  assert.equal(blocked.status().enabled,false);assert.match(blocked.status().reason,/Mensalidade/);
  s.db.close();
});

// --- Portal ---
function store(owner,agent,extra={}){
  const prefix='empresas/'+owner+'/',data=new Map(Object.entries({
    [prefix+'captacao.json']:{dots:{[agent]:{status:'approved'}}},
    [prefix+'agentes.json']:{team:[{id:agent,model:models.findIndex(m=>m.premium),licensed:true}]},
    [prefix+'painel.json']:{profile:{company:'Imobiliária Teste'},records:[],connections:[],sections:[]},...extra}));
  return {data,prefix,panel:()=>data.get(prefix+'painel.json'),
    read:async p=>data.has(p)?{state:structuredClone(data.get(p)),rev:'1'}:null,store:async(p,s)=>{data.set(p,structuredClone(s));return '2'}};
}
const user={id:randomUUID(),email:'corretor@example.test'};

test('declaração da lista fica gravada em cada contato e sem ela ninguém entra na campanha',async()=>{
  const agent=randomUUID(),s=store(user.id,agent),rows=Array.from({length:250},(_,i)=>({name:'Pessoa '+i,phone:'11 99'+String(1000000+i)}));
  assert.deepEqual(await receiveLeads(user.id,rows.map(r=>({...r,consent:true})),importSource(undefined,user),s),{added:250,updated:0,existing:0,blocked:0});
  assert.equal((await captureLeads(user.id,agent,s.read)).length,0);
  assert.throws(()=>importSource({accepted:true,statement:importStatement,origin:''},user),{status:400});
  assert.throws(()=>importSource({accepted:true,statement:'outro texto',origin:'Plantão'},user),{status:400});
  const source=importSource({accepted:true,statement:importStatement,origin:'Plantão de vendas'},user);
  assert.equal((await receiveLeads(user.id,rows,source,s)).updated,250);
  const {captureConsent}=s.panel().records[0];
  assert.equal(captureConsent.origin,'Plantão de vendas');assert.equal(captureConsent.by,user.email);assert.equal(captureConsent.statement,importStatement);assert.ok(Date.parse(captureConsent.at));
  assert.equal((await captureLeads(user.id,agent,s.read)).length,250);
  const full=structuredClone(s.panel());
  await assert.rejects(receiveLeads(user.id,Array.from({length:1900},(_,i)=>({name:'Novo',phone:'21 99'+String(1000000+i)})),source,s),{status:409});
  assert.deepEqual(s.panel(),full,'lista que não cabe não entra pela metade');
});

test('quem saiu continua bloqueado depois de apagar e reimportar, só naquela empresa',async()=>{
  const agent=randomUUID(),other={id:randomUUID(),email:'outra@example.test'},s=store(user.id,agent),o=store(other.id,agent);
  const rows=[{name:'Ana',phone:'11 99876-5432'}],declare=u=>importSource({accepted:true,statement:importStatement,origin:'Site da empresa'},u);
  await receiveLeads(user.id,rows,declare(user),s);await receiveLeads(other.id,rows,declare(other),o);
  const event={type:'stop',phone:'551198765432',at:tuesday};
  await campaignEvents({owner:user.id,events:[event]},s);await campaignEvents({owner:user.id,events:[event]},s);
  assert.equal(s.panel().records[0].status,'Perdido');assert.equal(s.panel().records[0].captureConsent,undefined);
  s.panel().records=[];
  assert.deepEqual(await receiveLeads(user.id,[{name:'Ana',phone:'+55 11 99876-5432'}],declare(user),s),{added:0,updated:0,existing:0,blocked:1});
  assert.equal((await captureLeads(user.id,agent,s.read)).length,0);
  assert.equal((await captureLeads(other.id,agent,o.read)).length,1);
});

test('mensagem só é escrita para contato vigente e a falha da IA usa o texto aprovado',async()=>{
  const agent=randomUUID(),s=store(user.id,agent),phone='5511998765432';
  await receiveLeads(user.id,[{name:'Ana Souza',phone}],importSource({accepted:true,statement:importStatement,origin:'Site da empresa'},user),s);
  const plan=approve(user.id,agent,basePlan()),usage={accountUsed:0,accountLimit:10,dotUsed:0,dotLimit:10};
  let fail;
  const deps={read:s.read,member:async()=>({id:agent}),budget:()=>({status:async()=>usage}),write:async()=>{if(fail)throw fail;return {handoff:true}}};
  const ask=(extra={})=>campaignMessage({owner:user.id,agent,phone,step:'first',plan,...extra},deps);
  const answer=await ask();assert.match(answer.text,/^Olá, Ana!/);assert.ok(answer.text.endsWith(stopNotice));
  await assert.rejects(ask({phone:'5511911112222'}),{status:410});
  await assert.rejects(ask({owner:randomUUID()}),e=>e.status===403);
  fail=Object.assign(Error('Resposta em andamento.'),{status:409});await assert.rejects(ask(),{status:503},'concorrência não pausa a campanha');fail=null;
  usage.dotUsed=10;await assert.rejects(ask(),{status:429});
});

test('apresentação aceita só PDF e fica presa à empresa e ao Dot',async()=>{
  const agent=randomUUID(),s=store(user.id,agent),saved=new Map();
  const send=data=>captureResource(user,agent,{op:'presentation',name:'../Tabela "nova".pdf',data:Buffer.from(data).toString('base64')},{read:s.read,save:async(p,b)=>saved.set(p,b)});
  await assert.rejects(send('<html>'),{status:400});
  const file=await send('%PDF-1.4 teste');assert.doesNotMatch(file.name,/["/]/);
  const load=async path=>saved.has(path)?{stream:new Blob([saved.get(path)]).stream()}:null;
  assert.match(String(await presentationFile({owner:user.id,agent,id:file.id},{read:s.read,load})),/^%PDF-/);
  const other=randomUUID(),o=store(other,agent);
  await assert.rejects(presentationFile({owner:other,agent,id:file.id},{read:o.read,load}),{status:404});
});

const provider=value=>async()=>Response.json({status:'completed',usage:{output_tokens:50},output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]});
test('a primeira mensagem não sai com preço, bairro ou condição fora da oferta',async()=>{
  const plan=checkPlan(basePlan()),write=async text=>(await openingMessages({plan,company:'Imobiliária Teste',contacts:[{name:'Ana',interest:'casa por 200.000 na Barra'}]},{key:'k',request:provider({mensagens:[text]})})).messages[0];
  const good=await write('Oi, Ana! Aqui é da Imobiliária Teste. Temos um apartamento de 2 quartos no Centro. Faz sentido para você?');
  assert.equal(good.written,true);assert.ok(good.text.endsWith(stopNotice));
  for(const text of ['Oi, Ana! Apartamento por R$ 399.000.','Oi, Ana! Temos opções na Barra.','Oi, Ana! Parcelas facilitadas.','Oi, Ana! É o melhor da cidade.','Oi, Ana! Sou uma pessoa da equipe.','Veja https://exemplo.test',''])
    assert.equal((await write(text)).written,false,text);
  assert.ok(ungrounded('Entrada de 10%',['Apartamento por R$ 450.000']));
});

test('a resposta ao lead qualifica, não inventa e nunca se passa por pessoa',async()=>{
  const plan=checkPlan(basePlan()),profile={name:'Dot',capture:{...plan,company:'Imobiliária Teste',answers:[],presentation:true}};
  const base={resposta:'Temos 2 quartos no Centro. Qual região prefere?',encerrar:false,temperatura:'morno',motivo:'Perguntou',resumo:'Quer apartamento',respostas:[{pergunta:plan.questions[0],resposta:'Compra'},{pergunta:'Qual seu CPF?',resposta:'x'}],enviarApresentacao:false};
  const reply=(text,change={})=>captureReply(profile,[{fromMe:true,text:'Olá'},{fromMe:false,text}],{key:'k',request:provider({...base,...change})});
  const normal=await reply('Quero comprar');assert.equal(normal.text,base.resposta);assert.deepEqual(normal.capture.answers,[{question:plan.questions[0],answer:'Compra'}]);assert.equal(normal.handoff,undefined);
  assert.match((await reply('Quanto custa?',{resposta:'Custa R$ 380.000.'})).text,/confirmar/);
  assert.match((await reply('Você é um robô?',{resposta:'Não sou robô, sou a Ana.'})).text,/assistente virtual.*não uma pessoa/);
  assert.equal((await reply('Me manda o PDF?')).capture.presentation,true);
  assert.equal((await reply('Quero visitar',{temperatura:'quente',resposta:'Obrigado! O responsável continua por aqui.'})).handoff,true);
  assert.equal((await reply('não tenho interesse')).capture.stop,true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {spaceResource} from '../lib/portal-spaces.mjs';
import {officeResource,officeReply} from '../lib/office-publication.mjs';
import {automaticAgent} from '../gateway/automatic.mjs';
import {receiver} from '../gateway/receiver.mjs';
import {models} from '../dist/agent-models.mjs';
import {teamQueueText} from '../dist/agent-rules.mjs';
import {marketingIntegrations} from '../lib/marketing-integrations.mjs';

function storage(){
  const data=new Map();
  return {read:async path=>structuredClone(data.get(path)),store:async(path,state,revision)=>{
    if((data.get(path)?.rev||'')!==revision)throw Object.assign(Error('Conflito'),{status:409});
    const rev=randomUUID();data.set(path,{state:structuredClone(state),rev});return rev;
  }};
}
const user=name=>({id:randomUUID(),email:name+'@example.test',email_confirmed_at:'confirmed'});
test('agenda de Marketing isola a imagem, preserva o post ao editar e aceita repetição sem duplicar',async()=>{
  const db=storage(),owner=user('empresa'),reader=user('leitura'),other=user('outra');
  const send=(who,scope,body,company=owner.id)=>spaceResource(who,scope,body?'POST':'GET',body,company,db);
  const post={op:'schedule-post',id:randomUUID(),campaign:randomUUID(),create:true,title:'Verão',caption:'Um novo ciclo',
    format:'square',image:'/9j/2Q==',plannedDate:'2099-01-20',plannedTime:'17:30',rev:''};
  const saved=await send(owner,'internal',post);
  assert.equal((await send(owner,'internal',post)).rev,saved.rev);
  const row=saved.state.records[0];
  const updated=await send(owner,'internal',{op:'edit',id:row.id,value:{title:'Campanha de verão'},rev:saved.rev});
  assert.deepEqual(updated.state.records[0].posts,row.posts);
  const view={op:'view-post',campaign:row.id,id:post.id};
  await assert.rejects(send(other,'internal',view),{status:403});
  await assert.rejects(send(other,'internal',view,other.id),{status:404});
  await send(owner,'members',{op:'allow',email:reader.email,kinds:['marketing'],edit:false,rev:''});
  assert.equal((await send(reader,'internal',view)).image,post.image);
  await assert.rejects(send(reader,'internal',post),{status:403});
  await assert.rejects(send(owner,'internal',{...post,id:randomUUID(),rev:updated.rev,plannedDate:'2000-01-01'}),{status:400});
});
test('espaços isolam duas contas, migram sem duplicar e revogam a escrita compartilhada',async()=>{
  const db=storage(),alice=user('alice'),bob=user('bob'),personal={...user('pessoal'),user_metadata:{atenda_spaces:{space:'personal'}}};
  const resource=(who,scope,body,owner=who.id)=>spaceResource(who,scope,body?'POST':'GET',body,owner,db);
  const row={id:randomUUID(),kind:'expense',title:'Mercado',amount:10,created:100};
  const saved=await resource(personal,'personal',{op:'append',rev:'',rows:[row]});
  const twice=await resource(personal,'personal',{op:'append',rev:saved.rev,rows:[row]});
  assert.equal(twice.state.records.length,1);
  await assert.rejects(resource(bob,'personal'),{status:403});
  await assert.rejects(resource(personal,'internal'),{status:403});
  await assert.rejects(resource(bob,'personal',null,alice.id),{status:403});
  await assert.rejects(resource(bob,'internal',null,alice.id),{status:403});
  const grant=await resource(alice,'members',{rev:'',op:'allow',email:bob.email,kinds:['accounting'],edit:true});
  await resource(bob,'directory',{},alice.id);
  assert.deepEqual((await resource(bob,'directory')).companies.map(c=>c.id),[alice.id]);
  const shared=await resource(bob,'internal',{rev:'',op:'append',rows:[{...row,kind:'accounting'}]},alice.id);
  assert.equal((await resource(alice,'internal')).state.records[0].title,'Mercado');
  await assert.rejects(resource(bob,'personal',null,alice.id),{status:403});
  await assert.rejects(resource(alice,'internal',{rev:'',op:'complete',id:row.id}),{status:409});
  await resource(alice,'members',{rev:grant.rev,op:'remove',email:bob.email});
  assert.deepEqual((await resource(bob,'directory')).companies,[]);
  await assert.rejects(resource(bob,'internal',{rev:shared.rev,op:'complete',id:row.id},alice.id),{status:403});
});
test('campanha antiga preserva id e conclusão, campos e permissões são validados em leituras e gravações',async()=>{
  const db=storage(),owner=user('empresa'),colleague=user('colega');
  const path='empresas/'+owner.id+'/rotinas.json',campaign={id:randomUUID(),title:'teste',kind:'marketing',created:100,done:true};
  const hidden={...campaign,id:randomUUID(),kind:'accounting',title:'Contabilidade privada'};
  await db.store(path,{records:[campaign,hidden]},'');
  const req=(u,scope,body)=>spaceResource(u,scope,body?'POST':'GET',body,owner.id,db);
  let grants=await req(owner,'members',{op:'allow',rev:'',email:colleague.email,kinds:['marketing'],edit:false});
  let team=await req(colleague,'internal');
  assert.deepEqual(team.state.records,[campaign]);assert.equal(team.canEdit,false);
  const update={op:'edit',id:campaign.id,value:{title:'teste',responsible:'Mateus',channel:'Instagram',plannedDate:'2027-01-12',nextAction:'Revisar texto'}};
  await assert.rejects(req(colleague,'internal',{...update,rev:team.rev}),{status:403});
  await req(owner,'members',{op:'allow',rev:grants.rev,email:colleague.email,kinds:['marketing'],edit:true});
  await assert.rejects(req(colleague,'internal',{op:'complete',id:hidden.id,rev:team.rev}),{status:403});
  team=await req(colleague,'internal',{...update,rev:team.rev});
  assert.deepEqual(team.state.records,[{...campaign,...update.value}]);assert.equal((await req(owner,'internal')).state.records.length,2);
  await assert.rejects(req(colleague,'members'),{status:403});
  const prefs=await req(owner,'preferences');await assert.rejects(req(owner,'preferences',{value:{space:'personal'},rev:prefs.rev}),{status:409});
});

test('Marketing mantém chaves independentes e protege a integração dos convidados',async()=>{
  const db=storage(),owner=user('marketing'),guest=user('colega'),other=user('outra');
  const openai='sk-test_only_0123456789',editor='emf_mk_fixture';
  const env={WA_BRIDGE_SECRET:'ab'.repeat(32),EDITOR_MF_URL:'https://editor.example.test'};
  const calls=[];
  const request=async(url,opts)=>{
    calls.push([url,opts.headers.Authorization,opts.redirect]);
    return Response.json({brands:[],posts:[]});
  };
  const update=(body,company=owner.id)=>marketingIntegrations(company,'POST',body,{...db,env,request});
  const access=(who,scope,body,company=owner.id)=>spaceResource(who,scope,body?'POST':'GET',body,company,db);
  const savedAi=await update({op:'save',provider:'openai',key:openai,rev:''});
  const savedBoth=await update({op:'save',provider:'editor',key:editor,rev:savedAi.rev});
  const persisted=await db.read('empresas/'+owner.id+'/marketing-integracoes.json');
  for(const secret of [openai,editor])assert.equal(JSON.stringify(persisted).includes(secret),false);
  assert.deepEqual(await access(owner,'marketing-integrations'),savedBoth);
  assert.deepEqual((await access(other,'marketing-integrations',null,other.id)).connections,{openai:false,editor:false,postiz:false});
  assert.equal((await update({op:'test',provider:'openai',rev:savedBoth.rev})).verified,true);
  assert.equal((await update({op:'test',provider:'editor',rev:savedBoth.rev})).verified,true);
  assert.deepEqual(calls,[['https://api.openai.com/v1/models','Bearer '+openai,'error'],['https://editor.example.test/api/marketing/state','Bearer '+editor,'error']]);
  await access(owner,'members',{op:'allow',rev:'',email:guest.email,kinds:['marketing'],edit:true});
  assert.deepEqual((await access(guest,'internal')).allowed,['marketing']);
  await assert.rejects(access(guest,'marketing-integrations'),{status:403});
  await assert.rejects(update({op:'remove',provider:'editor',rev:savedAi.rev}),{status:409});
  assert.deepEqual((await update({op:'remove',provider:'editor',rev:savedBoth.rev})).connections,{openai:true,editor:false,postiz:false});
});

test('rascunho conserva a ordem personalizada separada do modelo',async()=>{
  const db=storage(),owner=user('mesa');
  const preset=['atendimento','orcamento','financeiro'].map(role=>({role,id:''}));
  const custom=[preset[2],preset[0],preset[1]];
  const value={flow:'personalizado',orders:{venda:preset,personalizado:custom}};
  await officeResource(owner,'POST',{op:'save',value,rev:''},db);
  const {draft}=await officeResource(owner,'GET',{},db);
  assert.equal(draft.flow,'personalizado');
  assert.deepEqual(draft.orders,value.orders);
});
test('dois fluxos com nome mantêm ordens independentes e protegem a revisão da empresa',async()=>{
  const db=storage(),owner=user('fluxos'),other=user('outra'),a=randomUUID(),b=randomUUID();
  const seq=roles=>roles.map(role=>({role,id:''}));
  const value={flow:a,namedFlows:{[a]:'Vendas',[b]:'Suporte'},orders:{[a]:seq(['atendimento','financeiro']),[b]:seq(['suporte','pos-venda'])}};
  const first=await officeResource(owner,'POST',{op:'save',rev:'',value},db);
  const changed={...value,flow:b,orders:{...value.orders,[b]:seq(['atendimento','suporte'])}};
  await officeResource(owner,'POST',{op:'save',rev:first.rev,value:changed},db);
  await assert.rejects(officeResource(owner,'POST',{op:'save',rev:first.rev,value},db),{status:409});
  const {draft}=await officeResource(owner,'GET',{},db);
  assert.deepEqual(draft.orders,changed.orders);assert.deepEqual(draft.namedFlows,value.namedFlows);
  assert.equal((await officeResource(other,'GET',{},db)).draft,null);
});
test('mesa publicada roteia no mesmo número, conserva o assunto e pausa para a equipe',async()=>{
  const company=user('empresa'),other=user('outra'),db=new DatabaseSync(':memory:'),store=storage();
  const steps=['atendimento','orcamento','financeiro'];
  const team=steps.map(role=>{const model=models.findIndex(m=>m.key===role);return {id:randomUUID(),model,licensed:true,name:models[model].name,goal:models[model].goal,greeting:'Olá',handoff:'ouvidoria'}});
  const data={flow:'recepcao',orders:{recepcao:steps.map((role,i)=>({role,id:team[i].id}))}};
  const jid='123456789@lid',rows=[],sent=[];
  const gateway=async(path,body)=>{
    if(path==='sessions')return [{sessionId:'mesa',status:'CONNECTED'}];
    if(path.includes('inbox='))return {chats:[{jid,time:Date.now()+100}]};
    if(path.endsWith('/send')){sent.push(body.message.text);return {key:{id:randomUUID()}}}
    return rows;
  };
  const terms=async id=>({state:{team:id===company.id?team:[]}});
  const draft=(profile,history,owner)=>officeReply(owner,profile,history,async p=>({text:p.name}),{...store,terms});
  const automatic=automaticAgent({db,sessionId:'mesa',gateway,draft,execute:cmd=>execute(cmd)});
  const execute=receiver({db,sessionId:'mesa',session:'mesa',ownerEmail:company.email,automatic,gateway});
  const deps={...store,terms,key:async()=>true,relay:execute};
  const saved=await officeResource(company,'POST',{op:'save',rev:'',value:data},deps);
  assert.equal(automatic.status().enabled,false);
  assert.equal((await officeResource(other,'GET',{},deps)).draft,null);
  const publish={op:'publish',rev:saved.rev,channelRev:''};
  const live=await officeResource(company,'POST',publish,deps);
  assert.equal(live.officeDraft,saved.rev);
  assert.equal((await officeResource(company,'POST',publish,deps)).revision,live.revision);
  const incoming=async content=>{rows.push({keyId:randomUUID(),fromMe:false,content,timestamp:Date.now()+1000,type:'TEXT'});await automatic.tick()};
  await incoming('Preciso de um orçamento para a Itália');await incoming('Saída de Vacaria');
  await incoming('Posso pagar com Pix?');await automatic.tick();
  assert.deepEqual(sent,['Aqui é o Dot de Orçamento. '+team[1].name,team[1].name,'Aqui é o Dot de Financeiro. '+team[2].name]);assert.equal(automatic.responsible(jid),team[2].name);
  await incoming('Quero falar com a equipe');await incoming('Oi');
  assert.equal(sent.length,4);assert.equal(sent.at(-1),teamQueueText);
  assert.equal((await execute({op:'history',owner:company,jid})).withTeam,true);
  await execute({op:'release',owner:company,jid,messageId:rows.at(-1).keyId});
  team[2].licensed=false;await incoming('Como pago com Pix?');assert.equal(sent.at(-1),'Aqui é Atendente, Dot de Recepção. '+team[0].name);
  const invalid={...data,orders:{recepcao:[{role:'atendimento',id:other.id}]}};
  const changed=await officeResource(company,'POST',{op:'save',rev:saved.rev,value:invalid},deps);
  await assert.rejects(officeResource(company,'POST',{...publish,rev:changed.rev},deps),{status:409});
  assert.equal(automatic.status().officeVersion,live.officeVersion);
  db.close();
});
test('Instagram exige revisão do titular e não repete um envio incerto',async()=>{
  const db=storage(),owner=user('titular'),member=user('colaborador');
  const calls=[];
  db.env={WA_BRIDGE_SECRET:'ab'.repeat(32)};
  db.request=async(url,init)=>{
    if(url.endsWith('/integrations'))return Response.json([
      {id:'ig',name:'Perfil de teste',identifier:'instagram-standalone'},
      {id:'fb',name:'Outro canal',identifier:'facebook'}
    ]);
    if(url.endsWith('/upload'))return Response.json({id:'imagem',path:'https://example.test/arte.jpg'});
    assert.ok(url.endsWith('/posts'));
    calls.push(JSON.parse(init.body));
    throw Error('Resposta do provedor interrompida');
  };
  const send=(actor,op,scope='internal')=>spaceResource(actor,scope,'POST',op,owner.id,db);
  await marketingIntegrations(owner.id,'POST',{op:'save',provider:'postiz',key:'postiz-ficticio',rev:''},db);
  const campaign=randomUUID(),id=randomUUID();
  const draft={op:'schedule-post',create:true,title:'Semana',campaign,id,caption:'Legenda autorizada',format:'story',
    plannedDate:'2099-05-20',plannedTime:'08:30',image:'/9j/2Q==',rev:''};
  const calendar=await send(owner,draft);
  await send(owner,{op:'allow',email:member.email,kinds:['marketing'],edit:true,rev:''},'members');
  const review=await send(owner,{op:'review-instagram',campaign});
  assert.deepEqual(review.channels.map(c=>c.id),['ig']);
  const approve={op:'approve-instagram',campaign,id,channel:'ig',version:review.posts[0].version};
  await assert.rejects(send(member,approve),{status:403});
  await assert.rejects(send(owner,{...approve,op:'postiz-schedule',rev:calendar.rev}),{status:400});
  await assert.rejects(send(owner,{...approve,channel:'fb'}),{status:400});
  const edited=await send(member,{op:'edit',id:campaign,value:{title:'Semana revisada'},rev:calendar.rev});
  await assert.rejects(send(owner,approve),{status:409});
  assert.equal(calls.length,0);
  approve.version=(await send(owner,{op:'review-instagram',campaign})).posts[0].version;
  const pending=await send(owner,approve);
  assert.equal(pending.status,'pending');
  assert.equal(pending.approval.by,owner.id);
  assert.equal(calls[0].posts[0].settings.post_type,'story');
  assert.equal(calls[0].date,'2099-05-20T11:30:00.000Z');
  assert.deepEqual(await send(owner,approve),pending);
  assert.equal(calls.length,1);
  await send(member,{...draft,id:randomUUID(),caption:'Peça adicional',rev:edited.rev});
  assert.deepEqual((await send(owner,{op:'review-instagram',campaign})).posts.map(p=>p.status),['pending','draft']);
});

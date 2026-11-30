import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const script = name => readFileSync(new URL('../dist/'+name, import.meta.url), 'utf8');
const company = script('empresa.js');
const admin = script('admin.js');

test('a visão geral orienta a conexão e a primeira conversa usando a sessão do número',async()=>{
  const fields={h2:{},p:{},button:{}},box={querySelector:tag=>fields[tag]};
  const status={},list={replaceChildren(){}},listeners=new Map(),paths=[];
  let subscriber,reads=0,total=0,accessPending=true,retries=0;
  const document={hidden:true,addEventListener:(name,callback)=>listeners.set(name,callback),removeEventListener:name=>listeners.delete(name)};
  const Overview=vm.runInNewContext(script('inbox.js')+'\nWhatsAppOverview',{
    HTMLElement:class {},customElements:{define(){}},document,
    accountChannel:{subscribe(view){subscriber=view;view.paint({state:'unknown'})},refresh(){retries++},remove(){subscriber=null}},
    go:page=>paths.push(page),location:{origin:'https://atenda.test'},URL,AbortController,
    AtendaAuth:{access:async()=>'fixture'},setTimeout:()=>1,clearTimeout(){},
    fetch:async()=>{reads++;return accessPending?Response.json({error:'Conta ainda indisponível.'},{status:403}):Response.json({counts:{total},chats:[]})}
  });
  const overview=new Overview();
  overview.querySelector=key=>({'[data-first-conversation]':box,'.wa-feedback':status,'.wa-recent':list}[key]);
  overview.querySelectorAll=()=>[];
  overview.connectedCallback();assert.equal(reads,0);
  assert.equal(box.hidden,false);fields.button.onclick();assert.equal(retries,1);
  subscriber.paint({state:'offline',canPair:true});
  assert.equal(box.hidden,false);fields.button.onclick();assert.deepEqual(paths,['channel']);
  document.hidden=false;listeners.get('visibilitychange')();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reads,1);
  accessPending=false;subscriber.paint({state:'connected'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reads,2);
  assert.equal(box.hidden,false);fields.button.onclick();assert.deepEqual(paths,['channel','chat']);
  total=1;await overview.refresh();assert.equal(box.hidden,true);
  overview.disconnectedCallback();assert.equal(subscriber,null);assert.equal(listeners.size,0);
});

test('abrir Meu painel durante a primeira leitura reaproveita a consulta e preserva a próxima tela', async () => {
  let reads = 0, renders = 0;
  const response = Promise.withResolvers();
  const heading = {};
  const context = vm.createContext({
    document:{addEventListener(){}, querySelector(){return heading}},
    AtendaAuth:{session:{access_token:'test'}, access:async ()=>'test'},
    fetch:async ()=>{reads++;return Response.json(await response.promise)},
    AbortSignal, page:'home', data:{workspace:'Empresa'}, render(){renders++}
  });
  const portal = vm.runInContext(company+'\nEmpresa', context);
  const opening = portal.init();
  context.page = 'panel';
  const openingPanel = portal.init();
  context.page = 'office';
  const snapshot = {email:'conta@example.test',state:{profile:{company:'Empresa de teste'}},rev:'1'};
  response.resolve(snapshot);
  await Promise.all([opening,openingPanel]);
  assert.equal(reads,1);
  assert.equal(renders,0);
  assert.equal(portal.company,'Empresa de teste');
  assert.equal(heading.textContent,'Empresa de teste');
  context.page = 'panel';
  await portal.init();
  assert.equal(reads,2);
  assert.equal(renders,0);
  snapshot.rev='2';
  await portal.init();
  assert.equal(renders,1);
});

function adminPage(fetch, signal=AbortSignal) {
  const html = script('admin.html');
  const fields = new Map();
  for (const tag of html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g)) {
    fields.set(tag[1],{
      hidden:/\bhidden\b/.test(tag[0]),addEventListener(){},setAttribute(){},removeAttribute(){},replaceChildren(){},prepend(){},append(){}
    });
  }
  const nav = [...html.matchAll(/<a href="(#[a-z]+)">([^<]+)<\/a>/g)]
    .map(([,hash,textContent])=>({hash,textContent,setAttribute(){},removeAttribute(){}}));
  const done = vm.runInNewContext(admin,{
    document:{getElementById:id=>fields.get(id),querySelector:()=>({addEventListener(){}}),querySelectorAll:()=>nav,createElement:()=>({})},
    addEventListener(){}, location:{hash:'#contas'}, window:{scrollTo(){}},
    clearTimeout(){},setTimeout(){},AtendaAuth:{restore:async()=>true,access:async()=>'test'},
    AbortSignal:signal,fetch
  });
  return {done,fields};
}

test('administração aguarda a autorização e permite repetir uma verificação que expirou', async () => {
  const controller = new AbortController();
  const actions = [];
  const {done,fields} = adminPage(async (url,options)=>{
    actions.push(url);
    assert.equal(options.signal,controller.signal);
    return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));
  },{timeout:()=>controller.signal});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(fields.get('workspace').hidden,true);
  assert.deepEqual(actions,['/api/admin?action=access']);
  controller.abort(new DOMException('Expirou','TimeoutError'));
  await done;
  assert.equal(fields.get('workspace').hidden,true);
  assert.equal(fields.get('admin-nav').hidden,true);
  assert.equal(fields.get('retry-access').hidden,false);
  assert.match(fields.get('access').textContent,/demorou/i);
});

test('a tela do titular abre Contas após a confirmação e mantém as demais seções recolhidas', async () => {
  const gate = Promise.withResolvers(), actions = [];
  const replies = {
    overview:{offset:0,total:1,accounts:[],metrics:{leads:3}},
    luna:{configured:true},channel:{state:'connected',enabled:true}
  };
  const {done,fields} = adminPage(async (url,options)=>{
    const action = new URL(url,'https://example.test').searchParams.get('action');
    actions.push(action);
    assert.equal(options.method,'GET');
    if (action==='access') return gate.promise;
    return Response.json(replies[action]);
  });
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(actions,['access']);
  assert.equal(fields.get('workspace').hidden,true);
  gate.resolve(Response.json({admin:true}));
  await done;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(fields.get('admin-nav').hidden,false);
  assert.equal(fields.get('workspace').hidden,false);
  assert.equal(fields.get('contas').hidden,false);
  assert.equal(fields.get('visao').hidden,true);
  assert.equal(fields.get('page-title').textContent,'Contas e assinaturas');
  assert.equal(fields.get('count').textContent,'1 conta');
  assert.equal(fields.get('m-leads').textContent,3);
});

test('a perda de acesso ao WhatsApp recolhe os controles sem fechar a administração', async () => {
  let channelDenied = false;
  const {done,fields} = adminPage(async url => {
    const {searchParams} = new URL(url,'https://example.test');
    const action = searchParams.get('action');
    if(action==='channel' && channelDenied) return Response.json({error:'Canal restrito.'},{status:403});
    return Response.json({
      access:{admin:true},
      luna:{configured:true},
      overview:{offset:0,total:0,accounts:[]},
      channel:{state:'connected',number:'5500000000000',enabled:true,finance:true}
    }[action]);
  });
  await done;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(fields.get('toggle').hidden,false);
  assert.equal(fields.get('finance-toggle').hidden,false);
  channelDenied = true;
  await fields.get('refresh').onclick();
  assert.equal(fields.get('workspace').hidden,false);
  assert.equal(fields.get('state').textContent,'Acesso ao canal restrito');
  assert.equal(fields.get('toggle').hidden,true);
  assert.equal(fields.get('finance-toggle').hidden,true);
  assert.equal(fields.get('number').textContent,'');
  channelDenied = false;
  await fields.get('refresh').onclick();
  assert.equal(fields.get('toggle').hidden,false);
});

test('checkout volta às opções públicas se a renovação da sessão expirou', async () => {
  const paths = [];
  const auth = {
    session:{},
    clear(){this.session=null},
    async access(){
      this.clear();
      throw Object.assign(Error('Sessão expirada.'),{status:400});
    }
  };
  const Subscription = vm.runInNewContext(script('billing.js')+'\nAtendaSubscription',{
    HTMLElement:class {},customElements:{define(){}},AtendaAuth:auth,
    async fetch(path){paths.push(path);return Response.json({config:{stripe:true}})}
  });
  const checkout = new Subscription();
  checkout.guest=false;
  checkout.content={};
  checkout.output={};
  checkout.isConnected=true;
  checkout.show=({config})=>assert.equal(config.stripe,true);
  await checkout.run();
  assert.equal(checkout.guest,true);
  assert.equal(checkout.output.textContent,'');
  assert.equal(checkout.content.inert,false);
  assert.deepEqual(paths,['/api/billing?action=options']);
});

test('selecionar a área ativa preserva a página e trocar de área continua funcionando', async () => {
  const navigations=[];
  const values={preferences:{state:{space:'company',customer:true,internal:true}},directory:{companies:[]}};
  const element=()=>({replaceChildren(){},prepend(){},append(){},setAttribute(){}});
  const context={
    URLSearchParams,AbortSignal,document:{addEventListener(){},querySelector:()=>({addEventListener(){}}),getElementById:element,createElement:element,body:{classList:{toggle(){}}}},
    location:{search:'',hash:'',reload:()=>navigations.push('reload')},
    history:{replaceState:(_state,_title,url)=>navigations.push(url)},
    AtendaAuth:{user:{id:'owner'},access:async()=>'test',remember(){}},
    fetch:async url=>Response.json(values[new URL(url,'https://example.test').searchParams.get('scope')])
  };
  const spaces=vm.runInNewContext(script('portal-spaces.js')+'\nPortalSpaces',context);
  await spaces.init();
  spaces.switchTo('customer');
  assert.deepEqual(navigations,[]);
  spaces.switchTo('internal');
  assert.deepEqual(navigations,['/portal#atividades','reload']);
  context.location.hash='#atividades';
  await spaces.init();
  assert.equal(spaces.mode,'internal');
  context.location.hash='#marketing';
  await spaces.init();
  assert.equal(spaces.mode,'customer');
});

test('abrir a empresa depende apenas da própria conta; a lista de equipes pode falhar e tentar de novo', async () => {
  const calls=[],links=[];
  const section={isConnected:true,replaceChildren(...items){links.splice(0,links.length,...items)},append(...items){links.push(...items)}};
  const element=()=>({replaceChildren(){},prepend(){},append(){},setAttribute(){}});
  const accountBox={querySelector:sel=>sel==='[data-directory]'?section:null,querySelectorAll:()=>[]};
  const context={
    URLSearchParams,AbortSignal,document:{addEventListener(){},querySelector:()=>({addEventListener(){}}),getElementById:element,createElement:element,body:{classList:{toggle(){}}}},
    location:{search:'',hash:''},sessionStorage:{getItem:()=>null},
    AtendaAuth:{user:{id:'owner'},access:async()=>'test',remember(){},accounts:()=>[],trusted:true},
    dc:{querySelector:()=>accountBox},modal(){},esc:v=>v,
    fetch:async url=>{
      const scope=new URL(url,'https://example.test').searchParams.get('scope');
      calls.push(scope);
      if(scope==='preferences')return Response.json({state:{space:'company',customer:true,internal:true}});
      if(calls.filter(c=>c==='directory').length===1)return Response.json({error:'Equipes indisponíveis'},{status:503});
      return Response.json({companies:[{id:'invited',name:'Equipe convidante'}]});
    }
  };
  const spaces=vm.runInNewContext(script('portal-spaces.js')+'\nPortalSpaces',context);
  await spaces.init();
  assert.deepEqual(calls,['preferences']);
  assert.equal(spaces.mode,'customer');
  spaces.settings();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,['preferences','directory']);
  assert.match(links[0].textContent,/Equipes indisponíveis/);
  await links[1].onclick();
  assert.equal(links[1].textContent,'Equipe convidante');
  assert.equal(links[1].href,'/portal?empresa=invited');
});

test('entrar por convite continua exigindo autorização antes de mostrar a empresa', async () => {
  const calls=[];
  const context={
    URLSearchParams,AbortSignal,location:{search:'?empresa=owner',hash:''},
    AtendaAuth:{user:{id:'colleague'},access:async()=>'test'},
    fetch:async (url,options)=>{
      const scope=new URL(url,'https://example.test').searchParams.get('scope');
      calls.push([scope,options.method]);
      return scope==='preferences'?Response.json({state:{space:'personal'}}):Response.json({error:'Acesso indisponível'},{status:403});
    }
  };
  const spaces=vm.runInNewContext(script('portal-spaces.js')+'\nPortalSpaces',context);
  await assert.rejects(spaces.init(),{status:403});
  assert.deepEqual(calls,[['preferences','GET'],['directory','POST']]);
});

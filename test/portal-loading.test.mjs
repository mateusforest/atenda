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
      hidden:/\bhidden\b/.test(tag[0]),addEventListener(){},setAttribute(){},replaceChildren(){},prepend(){},append(){}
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
    luna:{configured:true},channel:{state:'connected',enabled:true},meta:{configured:false}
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

test('selecionar a área ativa preserva a página e trocar de área continua funcionando', async () => {
  const navigations=[], stored=new Map();
  const values={preferences:{state:{space:'company',customer:true,internal:true}},directory:{companies:[]}};
  const element=()=>({replaceChildren(){},prepend(){},append(){},setAttribute(){}});
  const context={
    URLSearchParams,AbortSignal,document:{addEventListener(){},querySelector:()=>({addEventListener(){}}),getElementById:element,createElement:element,body:{classList:{toggle(){}}}},
    URL,location:{search:'',hash:'',href:'https://example.test/portal',assign:url=>navigations.push(url.href)},
    history:{replaceState:(_state,_title,url)=>navigations.push(url.href)},
    sessionStorage:{getItem:key=>stored.get(key),setItem:(key,value)=>stored.set(key,value)},
    AtendaAuth:{user:{id:'owner'},access:async()=>'test',remember(){}},
    fetch:async url=>Response.json(values[new URL(url,'https://example.test').searchParams.get('scope')])
  };
  const spaces=vm.runInNewContext(script('portal-spaces.js')+'\nPortalSpaces',context);
  await spaces.init();
  spaces.switchTo('customer');
  assert.deepEqual(navigations,[]);
  spaces.switchTo('internal');
  assert.equal(stored.get('atenda.espaco.owner'),'internal');
  assert.deepEqual(navigations,['https://example.test/portal?area=customer','https://example.test/portal?area=internal#visao-geral']);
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

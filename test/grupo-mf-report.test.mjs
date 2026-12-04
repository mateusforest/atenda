import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectMetrics,createReportHandler,reportBody,reportGate} from '../lib/grupo-mf-report.mjs';

const KEY='k'.repeat(40);
const NOW=Date.parse('2027-03-15T15:00:00Z');
const recent=new Date(NOW-5*86400000), old=new Date(NOW-90*86400000);
const A='11111111-1111-4111-8111-111111111111', B='22222222-2222-4222-8222-222222222222', C='33333333-3333-4333-8333-333333333333';
const CONTRACT1='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', CONTRACT2='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', CONTRACT3='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
// Dados fictícios com campos pessoais que jamais podem aparecer no relatório.
const SECRETS=['fulana@example.invalid','5511999990000','Padaria Fictícia','Cliente Secreto','nota confidencial',A,B,CONTRACT1,'in_teste_1'];

function fixture(){
  const docs=new Map();
  const add=(path,value,uploadedAt=recent)=>docs.set(path,{value,uploadedAt});
  add('administracao/contas/'+A+'.json',{id:A,email:SECRETS[0],phone:SECRETS[1],created:recent.toISOString(),confirmed:true});
  add('administracao/contas/'+B+'.json',{id:B,email:'outra@example.invalid',created:old.toISOString(),confirmed:true});
  add('administracao/contas/invalido.json',{id:'x'});
  add('empresas/'+A+'/painel.json',{profile:{company:SECRETS[2]},records:[
    {id:'r1',section:'leads',name:SECRETS[3],contact:SECRETS[1],notes:SECRETS[4],createdAt:recent.toISOString()},
    {id:'r2',section:'leads',name:'Lead antigo',createdAt:old.toISOString()},
    {id:'r3',section:'tasks',name:'Tarefa',createdAt:recent.toISOString()}
  ]});
  add('empresas/'+A+'/consumo-luna.json',{month:'2027-03',used:{d1:1200,d2:300},dots:{},events:{}});
  add('empresas/'+B+'/painel.json',{records:[{id:'r4',section:'clients',name:'Cliente'}]},old);
  add('empresas/'+B+'/consumo-luna.json',{month:'2027-02',used:{d1:999}},old);
  add('empresas/'+C+'/agentes.json',{team:[]});
  add('assinaturas/production/contracts/'+CONTRACT1+'.json',{id:CONTRACT1,owner:A,ownerEmail:SECRETS[0],enrolled:true,method:'stripe',status:'authorized',amount:68000,
    invoices:[{id:'in_teste_1',status:'CAPTURED',amount:49000,date:'2027-02-10'},{id:'in_teste_2',status:'CAPTURED',amount:68000,date:'2027-03-10'},{id:'in_teste_3',status:'REFUSED',amount:68000,date:'2027-03-11'}]});
  add('assinaturas/production/contracts/'+CONTRACT2+'.json',{id:CONTRACT2,owner:B,enrolled:true,method:'pix',status:'canceled',amount:49000,
    invoices:[{id:'t1',status:'CONCLUIDA',date:'2027-01-05'},{date:'2027-02-05',status:'missed'}]});
  add('assinaturas/production/contracts/'+CONTRACT3+'.json',{id:CONTRACT3,owner:C,enrolled:false,method:'stripe',status:'creating',amount:49000,invoices:[]});
  add('assinaturas/sandbox/contracts/'+CONTRACT3+'.json',{id:CONTRACT3,enrolled:true,method:'stripe',status:'authorized',amount:1,invoices:[]});
  return docs;
}
function store(docs,calls=[]){
  return {
    list:async prefix=>{calls.push('list:'+prefix);return [...docs].filter(([path])=>path.startsWith(prefix)).map(([pathname,d])=>({pathname,uploadedAt:d.uploadedAt}))},
    read:async path=>{calls.push('read:'+path);return docs.has(path)?structuredClone(docs.get(path).value):null}
  };
}
function call(handler,{method='GET',authorization}={}){
  return new Promise((resolve,reject)=>{
    const headers={};
    const res={statusCode:200,setHeader:(k,v)=>{headers[k.toLowerCase()]=v},
      end:body=>resolve({status:res.statusCode,headers,body:body===undefined?'':String(body)})};
    Promise.resolve(handler({method,headers:authorization===undefined?{}:{authorization}},res)).catch(reject);
  });
}

test('sem chave forte a rota fica fechada (503) e não consulta dados',async()=>{
  for(const env of [{},{GRUPO_MF_REPORT_KEY:''},{GRUPO_MF_REPORT_KEY:'curta-demais'},{GRUPO_MF_REPORT_KEY:'x'.repeat(31)}]){
    let touched=false;
    const handler=createReportHandler({env,collect:async()=>{touched=true;return {accounts:1}}});
    const r=await call(handler,{authorization:'Bearer '+(env.GRUPO_MF_REPORT_KEY||'')});
    assert.equal(r.status,503);
    assert.equal(r.body,'');
    assert.equal(r.headers['cache-control'],'no-store');
    assert.equal(touched,false);
  }
});

test('Bearer ausente ou incorreto recebe 401 sem consulta; apenas GET é aceito',async()=>{
  let touched=0;
  const handler=createReportHandler({env:{GRUPO_MF_REPORT_KEY:KEY},collect:async()=>{touched++;return {accounts:1}}});
  for(const authorization of [undefined,'',KEY,'Bearer '+KEY.slice(1),'Bearer '+KEY+'x','bearer '+KEY,'Basic '+KEY,'Bearer '+'j'.repeat(40)]){
    const r=await call(handler,{authorization});
    assert.equal(r.status,401,String(authorization));
    assert.equal(r.body,'');
  }
  const post=await call(handler,{method:'POST',authorization:'Bearer '+KEY});
  assert.equal(post.status,405);
  assert.equal(post.headers.allow,'GET');
  assert.equal(touched,0);
  assert.equal(reportGate('Bearer '+KEY,{GRUPO_MF_REPORT_KEY:KEY}),null);
});

test('200 traz exatamente o formato combinado, só com inteiros calculados dos dados gravados',async()=>{
  const docs=fixture();
  const handler=createReportHandler({env:{GRUPO_MF_REPORT_KEY:KEY},now:()=>NOW,collect:at=>collectMetrics({...store(docs),now:at,environment:'production'})});
  const r=await call(handler,{authorization:'Bearer '+KEY});
  assert.equal(r.status,200);
  assert.equal(r.headers['cache-control'],'no-store');
  assert.match(r.headers['content-type'],/^application\/json/);
  const body=JSON.parse(r.body);
  assert.deepEqual(Object.keys(body),['version','source','capturedAt','metrics']);
  assert.equal(body.version,1);
  assert.equal(body.source,'Atenda · API');
  assert.equal(body.capturedAt,new Date(NOW).toISOString());
  assert.deepEqual(body.metrics,{
    accounts:2,newAccounts30d:1,
    companies:2,activeCompanies30d:1,records:4,leads:2,leads30d:1,
    aiOutputTokensMonth:1500,
    activeSubscriptions:1,mrrCents:68000,paidInvoices:3,recognizedRevenueCents:49000+68000+49000,recognizedRevenueMonthCents:68000
  });
  for(const value of Object.values(body.metrics))assert.ok(Number.isSafeInteger(value)&&value>=0);
  assert.ok(Buffer.byteLength(r.body)<=12*1024);
});

test('o relatório não expõe nomes, e-mails, telefones, identificadores nem textos',async()=>{
  const docs=fixture();
  const handler=createReportHandler({env:{GRUPO_MF_REPORT_KEY:KEY},now:()=>NOW,collect:at=>collectMetrics({...store(docs),now:at,environment:'production'})});
  const r=await call(handler,{authorization:'Bearer '+KEY});
  assert.equal(r.status,200);
  for(const secret of SECRETS)assert.ok(!r.body.includes(secret),secret);
  assert.ok(!/@|\+?\d{10,}/.test(JSON.stringify(JSON.parse(r.body).metrics)));
  assert.throws(()=>reportBody({accounts:'2'}));
  assert.throws(()=>reportBody({accounts:-1}));
  assert.throws(()=>reportBody({accounts:1.5}));
  assert.throws(()=>reportBody({'fulana@example.invalid':1}));
});

test('fonte ausente omite só a métrica correspondente; sem nenhuma métrica a resposta é 5xx',async()=>{
  const docs=fixture();
  for(const path of [...docs.keys()])if(path.startsWith('administracao/')||path.startsWith('assinaturas/'))docs.delete(path);
  const metrics=await collectMetrics({...store(docs),now:NOW,environment:'production'});
  assert.deepEqual(Object.keys(metrics).sort(),['activeCompanies30d','aiOutputTokensMonth','companies','leads','leads30d','records']);

  // Fora da produção, assinaturas e receita de teste não entram no relatório.
  const sandbox=await collectMetrics({...store(fixture()),now:NOW,environment:'sandbox'});
  assert.equal(sandbox.activeSubscriptions,undefined);
  assert.equal(sandbox.mrrCents,undefined);
  assert.equal(sandbox.accounts,2);

  // Um blob removido entre a listagem e a leitura é ignorado.
  const raced=fixture(),calls=[];
  const s=store(raced,calls);
  const racing={list:s.list,read:async path=>path.endsWith(B+'/painel.json')?null:s.read(path)};
  assert.equal((await collectMetrics({...racing,now:NOW,environment:'production'})).companies,1);

  const empty=createReportHandler({env:{GRUPO_MF_REPORT_KEY:KEY},collect:at=>collectMetrics({...store(new Map()),now:at,environment:'production'})});
  const warn=console.warn;console.warn=()=>{};
  const r=await call(empty,{authorization:'Bearer '+KEY}).finally(()=>{console.warn=warn});
  assert.equal(r.status,503);
  assert.equal(r.body,'');
});

test('receita sem valor gravado em fatura paga é omitida, nunca estimada',async()=>{
  const docs=fixture();
  const path='assinaturas/production/contracts/'+CONTRACT1+'.json';
  docs.get(path).value.invoices.push({id:'in_antiga',status:'CAPTURED',date:'2026-12-10'});
  const metrics=await collectMetrics({...store(docs),now:NOW,environment:'production'});
  assert.equal(metrics.recognizedRevenueCents,undefined);
  assert.equal(metrics.recognizedRevenueMonthCents,undefined);
  assert.equal(metrics.paidInvoices,4);
  assert.equal(metrics.mrrCents,68000);
});

test('outros erros viram 5xx, sem corpo e sem zeros inventados',async()=>{
  const warn=console.warn;console.warn=()=>{};
  try{
    const docs=fixture();
    const s=store(docs);
    const failing={list:s.list,read:async path=>{if(path.includes('/painel.json'))throw Object.assign(Error('falha de rede'),{name:'BlobServiceNotAvailable'});return s.read(path)}};
    await assert.rejects(collectMetrics({...failing,now:NOW,environment:'production'}),/falha de rede/);
    const handler=createReportHandler({env:{GRUPO_MF_REPORT_KEY:KEY},collect:at=>collectMetrics({...failing,now:at,environment:'production'})});
    const r=await call(handler,{authorization:'Bearer '+KEY});
    assert.equal(r.status,503);
    assert.equal(r.body,'');

    const listing=createReportHandler({env:{GRUPO_MF_REPORT_KEY:KEY},collect:async()=>{throw Error('listagem indisponível')}});
    assert.equal((await call(listing,{authorization:'Bearer '+KEY})).status,503);

    docs.get('empresas/'+A+'/painel.json').value.records='corrompido';
    await assert.rejects(collectMetrics({...store(docs),now:NOW,environment:'production'}));
    const ledger=fixture();
    ledger.get('empresas/'+A+'/consumo-luna.json').value.used.d1=-5;
    await assert.rejects(collectMetrics({...store(ledger),now:NOW,environment:'production'}));
  }finally{console.warn=warn}
});

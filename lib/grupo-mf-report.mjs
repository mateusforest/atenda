import {timingSafeEqual} from 'node:crypto';

// Relatório agregado para o painel da holding (Grupo MF). Somente contagens e somas inteiras:
// nenhum nome, e-mail, telefone, identificador ou texto de cliente sai daqui.
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const DAY=86400000, MAX_BODY=12*1024;
const monthFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'});

// Rota fechada (503) sem chave forte; 401 para Bearer ausente ou diferente. Retorna null quando liberado.
export function reportGate(authorization,env=process.env){
  const key=env.GRUPO_MF_REPORT_KEY;
  if(typeof key!=='string'||key.length<32)return 503;
  const supplied=Buffer.from(typeof authorization==='string'?authorization:''),expected=Buffer.from('Bearer '+key);
  return supplied.length===expected.length&&timingSafeEqual(supplied,expected)?null:401;
}

function count(value){
  if(!Number.isSafeInteger(value)||value<0)throw Error('Métrica fora do formato inteiro não negativo.');
  return value;
}
async function each(items,task,limit=8){
  let next=0;
  await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{while(next<items.length)await task(items[next++])}));
}
const time=value=>value instanceof Date?value.getTime():Date.parse(value);

// Lê o armazenamento por funções injetadas: list(prefix) devolve todos os blobs {pathname,uploadedAt}
// e read(path) devolve o JSON ou null quando o blob não existe mais.
export async function collectMetrics({list,read,now=Date.now(),environment}){
  const metrics={},since=now-30*DAY,month=monthFormat.format(now);

  // Contas: índice administracao/contas/<id>.json, gravado no cadastro e no primeiro acesso.
  const accountBlobs=(await list('administracao/contas/')).filter(b=>uuid.test(b.pathname.split('/').at(-1).replace(/\.json$/,'')));
  if(accountBlobs.length){
    let accounts=0,fresh=0;
    await each(accountBlobs,async blob=>{
      const account=await read(blob.pathname);
      if(!account)return;
      accounts++;
      const created=time(account.created);
      if(Number.isFinite(created)&&created>=since&&created<=now)fresh++;
    });
    if(accounts){metrics.accounts=accounts;metrics.newAccounts30d=fresh}
  }

  // Empresas: espaços empresas/<id>/ com painel.json; atividade é qualquer gravação no espaço nos últimos 30 dias.
  const spaces=new Map();
  for(const blob of await list('empresas/')){
    const [id,...rest]=blob.pathname.slice('empresas/'.length).split('/'),file=rest.join('/');
    if(!uuid.test(id))continue;
    const space=spaces.get(id)||{latest:0};
    if(file==='painel.json')space.panel=blob.pathname;
    if(file==='consumo-luna.json')space.ledger=blob.pathname;
    space.latest=Math.max(space.latest,time(blob.uploadedAt)||0);
    spaces.set(id,space);
  }
  const panels=[...spaces.values()].filter(s=>s.panel);
  if(panels.length){
    let companies=0,active=0,records=0,leads=0,leads30d=0;
    await each(panels,async space=>{
      const state=await read(space.panel);
      if(!state)return;
      const rows=state.records??[];
      if(!Array.isArray(rows))throw Error('Painel com registros em formato inesperado.');
      companies++;
      if(space.latest>=since)active++;
      records+=rows.length;
      for(const row of rows){
        if(row?.section!=='leads')continue;
        leads++;
        const created=time(row.createdAt);
        if(Number.isFinite(created)&&created>=since&&created<=now)leads30d++;
      }
    });
    if(companies)Object.assign(metrics,{companies,activeCompanies30d:active,records,leads,leads30d});
  }

  // Consumo do Luna/Dot: tokens de saída do mês corrente (horário de São Paulo) em consumo-luna.json.
  const ledgers=[...spaces.values()].filter(s=>s.ledger);
  if(ledgers.length){
    let found=0,tokens=0;
    await each(ledgers,async space=>{
      const ledger=await read(space.ledger);
      if(!ledger)return;
      found++;
      if(ledger.month!==month)return;
      for(const used of Object.values(ledger.used||{}))tokens+=count(used);
    });
    if(found)metrics.aiOutputTokensMonth=count(tokens);
  }

  // Assinaturas e receita: somente o ambiente de produção, a partir dos contratos já gravados pela aplicação.
  if(environment==='production'){
    const contracts=(await list('assinaturas/production/contracts/')).filter(b=>b.pathname.endsWith('.json'));
    if(contracts.length){
      let found=0,active=0,mrr=0,paid=0,revenue=0,revenueMonth=0,amountsKnown=true;
      await each(contracts,async blob=>{
        const s=await read(blob.pathname);
        if(!s?.enrolled)return;
        found++;
        if(s.status==='authorized'){active++;mrr+=count(s.amount)}
        for(const bill of Array.isArray(s.invoices)?s.invoices:[]){
          const settled=s.method==='pix'?bill?.status==='CONCLUIDA':bill?.status==='CAPTURED';
          if(!settled)continue;
          paid++;
          // Stripe grava o valor pago na fatura; Pix e cartão validam a cobrança contra o valor fixo do contrato.
          const amount=s.method==='stripe'?bill.amount:s.amount;
          if(!Number.isSafeInteger(amount)||amount<0){amountsKnown=false;continue}
          revenue+=amount;
          if(String(bill.date).slice(0,7)===month)revenueMonth+=amount;
        }
      });
      if(found){
        Object.assign(metrics,{activeSubscriptions:active,mrrCents:count(mrr),paidInvoices:paid});
        // Sem o valor de alguma fatura paga, a receita acumulada seria subestimada: omitida.
        if(amountsKnown)Object.assign(metrics,{recognizedRevenueCents:count(revenue),recognizedRevenueMonthCents:count(revenueMonth)});
      }
    }
  }
  return metrics;
}

export function reportBody(metrics,now=Date.now()){
  const entries=Object.entries(metrics||{});
  if(!entries.length)throw Error('Nenhuma métrica disponível.');
  const body={version:1,source:'Atenda · API',capturedAt:new Date(now).toISOString(),
    metrics:Object.fromEntries(entries.map(([key,value])=>{
      if(!/^[a-z][A-Za-z0-9]{0,63}$/.test(key))throw Error('Nome de métrica inválido.');
      return [key,count(value)];
    }))};
  if(Buffer.byteLength(JSON.stringify(body))>MAX_BODY)throw Error('Relatório acima do limite.');
  return body;
}

async function blobStore(){
  const {list,get,BlobNotFoundError}=await import('@vercel/blob');
  return {
    async list(prefix){
      const blobs=[];let cursor;
      do{const page=await list({prefix,cursor,limit:1000});blobs.push(...page.blobs);cursor=page.hasMore?page.cursor:null}while(cursor);
      return blobs;
    },
    async read(path){
      try{
        const result=await get(path,{access:'private',useCache:false});
        return result?await new Response(result.stream).json():null;
      }catch(error){if(error instanceof BlobNotFoundError)return null;throw error}
    }
  };
}
async function defaultCollect(now){
  const {billingConfig}=await import('./subscriptions.mjs');
  const environment=billingConfig().environment;
  return collectMetrics({...await blobStore(),now,environment});
}

export function createReportHandler({collect=defaultCollect,env=process.env,now=Date.now}={}){
  return async function report(req,res){
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    const end=code=>{res.statusCode=code;res.end()};
    const gate=reportGate(req.headers?.authorization,env);
    if(gate)return end(gate);
    if(req.method!=='GET'){res.setHeader('Allow','GET');return end(405)}
    try{
      const at=now(),body=JSON.stringify(reportBody(await collect(at),at));
      res.statusCode=200;
      res.setHeader('Content-Type','application/json; charset=utf-8');
      return res.end(body);
    }catch(error){
      // Nunca um relatório parcial com zeros inventados; o registro não leva dados do armazenamento.
      console.warn('Relatório Grupo MF indisponível',String(error?.name||'Error'));
      return end(503);
    }
  };
}

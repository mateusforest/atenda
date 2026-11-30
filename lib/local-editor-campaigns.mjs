import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {fault} from './wa-transport.mjs';
import {models} from '../dist/agent-models.mjs';
import {postSaleMessage} from './local-editor-whatsapp.mjs';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const postSale=models.find(model=>model.key==='pos-venda');
const noWrite=(status,message)=>Object.assign(fault(status,message),{notWritten:true});

export function localEditorOrigin(){
  const port=Number(process.env.ATENDA_EDITOR_MF_PORT||4747);
  if(!Number.isInteger(port)||port<1||port>65535)throw noWrite(503,'A porta local do Editor MF é inválida.');
  return 'http://127.0.0.1:'+port;
}

async function editorRequest(path,body){
  const root=process.env.ATENDA_EDITOR_MF_DIR||join(homedir(),'Downloads','EditorMF');
  const access=await readFile(join(root,'data','access.json'),'utf8').then(JSON.parse).catch(()=>null);
  const key=access?.keys?.marketing;
  if(!/^emf_mk_[\w-]+$/.test(key||''))throw noWrite(503,'A chave de Marketing do Editor MF não foi encontrada nesta máquina.');
  if(body&&access.webhooks?.marketing?.url)throw noWrite(409,'Use uma instância de teste do Editor MF sem webhook de Marketing para gravar os dados locais.');
  const response=await fetch(localEditorOrigin()+'/api/marketing/'+path,{
    method:body?'POST':'GET',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(8000),redirect:'error'
  }).catch(()=>{throw fault(502,'O Editor MF local não respondeu. Abra o Editor e consulte a campanha antes de repetir.');});
  if(!response.ok){
    const message='O Editor MF respondeu HTTP '+response.status+'.';
    if([401,403,404].includes(response.status))throw noWrite(502,message);
    throw fault(502,message);
  }
  return response.json();
}

export function localEditorCampaigns(db,editor=editorRequest,whatsapp=null){
  db.exec(`CREATE TABLE IF NOT EXISTS editor_campaigns(
    id TEXT PRIMARY KEY, title TEXT NOT NULL, brand TEXT NOT NULL, post TEXT, lead TEXT, lead_name TEXT,
    post_attempt INTEGER NOT NULL DEFAULT 0, lead_attempt INTEGER NOT NULL DEFAULT 0, cents INTEGER,
    created INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS editor_campaign_post_sales(
    campaign_id TEXT PRIMARY KEY REFERENCES editor_campaigns(id), assigned_at INTEGER NOT NULL, editor_sale_id TEXT
  );
  CREATE TABLE IF NOT EXISTS editor_post_sale_whatsapp(
    sale_id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES editor_campaigns(id), recipient TEXT NOT NULL,
    body TEXT NOT NULL, request_id TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', key_id TEXT
  )`);
  if(!db.prepare('PRAGMA table_info(editor_campaign_post_sales)').all().some(column=>column.name==='editor_sale_id')){
    db.exec('ALTER TABLE editor_campaign_post_sales ADD COLUMN editor_sale_id TEXT');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS editor_campaign_sale_id ON editor_campaign_post_sales(editor_sale_id)');
  db.prepare(`INSERT OR IGNORE INTO editor_campaign_post_sales
    (campaign_id,assigned_at) SELECT id, ? FROM editor_campaigns WHERE cents IS NOT NULL AND lead IS NOT NULL`).run(Date.now());
  const campaignView=`SELECT c.*, h.assigned_at AS post_sale_at, h.editor_sale_id FROM editor_campaigns c
    LEFT JOIN editor_campaign_post_sales h ON h.campaign_id=c.id`;
  if(!db.prepare('PRAGMA table_info(editor_campaigns)').all().some(column=>column.name==='lead_channel')){
    db.exec('ALTER TABLE editor_campaigns ADD COLUMN lead_channel TEXT');
  }
  const get=db.prepare(campaignView+' WHERE c.id=?');
  const list=db.prepare(campaignView+' ORDER BY c.created DESC LIMIT 30');
  const pending=db.prepare(`SELECT id,title,post,brand,lead,lead_channel FROM editor_campaigns WHERE post IS NOT NULL AND lead IS NOT NULL AND cents IS NULL AND (lead_channel IS NULL OR lead_channel=?)`);
  const active=new Set();
  let brandNames=new Map();
  const label=row=>`Rascunho de teste · ${row.title} · ${row.id.slice(0,12)}`;
  const leadName=row=>`Lead de teste Atenda ${row.id.slice(0,12)}`;

  async function run(input){
    if(input.op==='sale')throw fault(400,'A venda de teste é registrada no Editor MF.');
    if(input.op!=='draft'&&input.op!=='lead')throw fault(400,'Operação inválida.');
    if(input.op==='draft'){
      const title=String(input.title||'').trim(),brand=String(input.brand||'');
      if(!title||title.length>100||!brand)throw fault(400,'Informe o nome da campanha e a marca.');
      const id=createHash('sha256').update(JSON.stringify([brand,title])).digest('hex');
      if(active.has(id))throw fault(409,'Já existe uma operação em andamento para essa campanha.');
      active.add(id);
      try{
        const state=await editor('state');
        if(!state.brands.some(item=>item.id===brand))throw fault(400,'Escolha uma marca do Editor MF.');
        db.prepare('INSERT OR IGNORE INTO editor_campaigns(id,title,brand,created) VALUES(?,?,?,?)').run(id,title,brand,Date.now());
        const row=get.get(id);
        if(row.post)return row;
        let post=state.posts.find(item=>item.brandId===brand&&item.title===label(row));
        if(!post){
          const claimed=db.prepare('UPDATE editor_campaigns SET post_attempt=1 WHERE id=? AND post_attempt=0').run(id);
          if(!claimed.changes)throw fault(409,'O Editor ainda não confirmou o rascunho anterior. Procure pelo nome da campanha antes de tentar novamente.');
          try{
            post=await editor('posts',{brandId:brand,title:label(row),text:'Rascunho de teste da integração Atenda. Revisão interna.',status:'draft',channels:[],scheduledAt:null});
          }catch(error){
            if(error.notWritten)db.prepare('UPDATE editor_campaigns SET post_attempt=0 WHERE id=?').run(id);
            throw error;
          }
        }
        if(!post?.id||post.status!=='draft')throw fault(409,'O Editor MF não confirmou um rascunho para a campanha.');
        db.prepare('UPDATE editor_campaigns SET post=? WHERE id=?').run(post.id,id);
        return get.get(id);
      }finally{active.delete(id)}
    }

    const id=String(input.id||''),row=get.get(id);
    if(!row?.post)throw fault(409,'Crie o rascunho da campanha primeiro.');
    if(row.lead)return row;
    if(active.has(id))throw fault(409,'Já existe uma operação em andamento para essa campanha.');
    active.add(id);
    try{
      const name=leadName(row);
      const find=async()=> (await editor('leads/query?'+new URLSearchParams({q:name,limit:'10'}))).items.find(item=>item.name===name&&item.source==='atenda-teste-local');
      let lead=await find();
      if(!lead){
        const claimed=db.prepare('UPDATE editor_campaigns SET lead_attempt=1,lead_channel=? WHERE id=? AND lead_attempt=0').run(whatsapp?.channel??null,id);
        if(!claimed.changes)throw fault(409,'O Editor ainda não confirmou o lead de teste. Confira a lista antes de repetir.');
        try{
          await editor('leads',{name,source:'atenda-teste-local',phone:whatsapp?.phone||'',email:'',notes:'Lead fictício para a campanha '+label(row),
            atendaCampaign:{id:row.id,postId:row.post,brandId:row.brand}});
        }catch(error){
          if(error.notWritten)db.prepare('UPDATE editor_campaigns SET lead_attempt=0 WHERE id=?').run(id);
          throw error;
        }
        lead=await find();
      }
      if(!lead?.id)throw fault(502,'O lead de teste ainda não apareceu na consulta do Editor MF.');
      db.prepare('UPDATE editor_campaigns SET lead=?,lead_name=? WHERE id=?').run(lead.id,lead.name,id);
      return get.get(id);
    }finally{active.delete(id)}
  }

  let syncing;
  function syncSales(){
    return syncing??=(async()=>{
      const rows=pending.all(whatsapp?.channel??null);
      for(let offset=0;offset<rows.length;offset+=8){
        await Promise.all(rows.slice(offset,offset+8).map(async row=>{
          const {sale,lead}=await editor('leads/'+encodeURIComponent(row.lead)+'/test-sale').catch(()=>({}));
          if(!sale||sale.leadId!==row.lead||sale.postId!==row.post||sale.brandId!==row.brand||sale.campaignId!==row.id||
            typeof sale.id!=='string'||!sale.id||sale.currency!=='BRL'||!Number.isSafeInteger(sale.cents)||sale.cents<1)return;
          db.exec('BEGIN IMMEDIATE');
          try{
            const inserted=db.prepare('INSERT OR IGNORE INTO editor_campaign_post_sales(campaign_id,assigned_at,editor_sale_id) VALUES(?,?,?)').run(row.id,Date.now(),sale.id);
            if(inserted.changes){
              db.prepare('UPDATE editor_campaigns SET cents=? WHERE id=? AND cents IS NULL').run(sale.cents,row.id);
              if(whatsapp&&row.lead_channel===whatsapp.channel&&lead?.id===row.lead&&lead.phone===whatsapp.phone){
                const {requestId,text}=postSaleMessage(sale.id,row.title);
                db.prepare('INSERT INTO editor_post_sale_whatsapp(sale_id,campaign_id,recipient,body,request_id) VALUES(?,?,?,?,?)')
                  .run(sale.id,row.id,whatsapp.jid,text,requestId);
              }
            }
            db.exec('COMMIT');
          }catch(error){db.exec('ROLLBACK');throw error}
        }));
      }
    })().finally(()=>{syncing=null});
  }

  let sending;
  function syncWhatsApp(){
    return sending??=(async()=>{
      if(!whatsapp)return;
      const rows=db.prepare("SELECT w.* FROM editor_post_sale_whatsapp w JOIN editor_campaigns c ON c.id=w.campaign_id WHERE c.lead_channel=? AND w.recipient=? AND w.state!='sent' ORDER BY w.rowid").all(whatsapp.channel,whatsapp.jid);
      if(!rows.length||!await whatsapp.connected().catch(()=>false))return;
      const sent=db.prepare("UPDATE editor_post_sale_whatsapp SET state='sent',key_id=? WHERE sale_id=? AND state='uncertain'");
      const claim=db.prepare("UPDATE editor_post_sale_whatsapp SET state='uncertain' WHERE sale_id=? AND state='pending'");
      const history=rows.some(row=>row.state==='uncertain')?await whatsapp.history().catch(()=>[]):[];
      for(const row of rows){
        if(row.state==='uncertain'){
          const message=history.find(item=>item.fromMe&&item.text===row.body&&item.id);
          if(message)sent.run(message.id,row.sale_id);
        }else if(claim.run(row.sale_id).changes){
          // O conector também protege o identificador de envio. Sem confirmação, só consultamos o histórico.
          const receipt=await whatsapp.send(row.request_id,row.body).catch(()=>null);
          if(receipt?.keyId)sent.run(receipt.keyId,row.sale_id);
        }
      }
    })().finally(()=>{sending=null});
  }

  async function conversations(view,jid){
    if(!whatsapp)throw fault(404,'Conversas de teste indisponíveis.');
    if(view==='history'&&jid!==whatsapp.jid)throw fault(404,'Conversa de teste indisponível.');
    const rows=db.prepare(`SELECT w.key_id,c.lead_name FROM editor_post_sale_whatsapp w
      JOIN editor_campaigns c ON c.id=w.campaign_id WHERE c.lead_channel=? AND w.recipient=? AND w.state='sent'`).all(whatsapp.channel,whatsapp.jid);
    const receipts=new Map(rows.map(row=>[row.key_id,row.lead_name]));
    const messages=rows.length?(await whatsapp.history()).filter(message=>message.fromMe&&receipts.has(message.id))
      .map(message=>({...message,speaker:'Dot de Pós-venda'})):[];
    const latest=messages.at(-1),name=receipts.get(latest?.id)||'Lead de teste';
    if(view==='history')return {messages,name};
    return {chats:latest?[{jid:whatsapp.jid,name,preview:latest.text,time:latest.time,fromMe:true}]:[],more:false};
  }

  function hasCompleted(id,operation){
    const row=get.get(id);
    return Boolean(operation==='draft'?row?.post:row?.lead);
  }

  function postSaleMarkup(row,brandName){
    return `<section class="post-sale" aria-label="Atendimento de Pós-venda">
        <header><img src="/assets/dot-avatar.webp" alt="" width="44" height="44"><div><h3>Dot de ${esc(postSale.name)}</h3><p>Assumiu o acompanhamento</p></div></header>
        <dl><div><dt>Lead recebido</dt><dd>${esc(row.lead_name)}</dd></div>
          <div><dt>Campanha de origem</dt><dd>${esc([row.title,brandName].filter(Boolean).join(' · '))}</dd></div>
          <div><dt>${row.editor_sale_id?'Venda de teste no Editor MF':'Venda simulada'}</dt><dd>${money.format(row.cents/100)}</dd></div></dl>
        <details open><summary>Histórico recebido</summary><ol>
          <li><strong>Marketing</strong> criou o rascunho da campanha no Editor MF.</li>
          <li><strong>Captação</strong> vinculou ${esc(row.lead_name)} à campanha.</li>
          <li><strong>Vendas</strong> registrou ${money.format(row.cents/100)}${row.editor_sale_id?' no Editor MF':''} e passou o atendimento ao Pós-venda.</li>
        </ol></details></section>`;
  }

  async function page(notice='',failure=false,retry){
    let brands=[];
    try{brands=(await editor('state')).brands;brandNames=new Map(brands.map(brand=>[brand.id,brand.name]));}
    catch(error){if(!notice){notice=error.message;failure=true}}
    const draft=retry?.op==='draft'?retry:{};
    const campaigns=list.all().map(row=>`<article class="campaign" data-campaign="${row.id}"><h2>${esc(row.title)}</h2>
      ${row.post?'<p>Marketing · Rascunho criado no Editor MF</p>':'<p>Marketing · Rascunho aguardando confirmação</p>'}
      <p>Captação · ${row.lead?esc(row.lead_name):'Nenhum lead importado'}</p>
      <p data-sale-status>Vendas · ${row.cents?`1 ${row.editor_sale_id?'venda de teste no Editor MF':'venda simulada'} · <strong>${money.format(row.cents/100)}</strong>`:'Nenhuma venda registrada'}</p>
      ${row.post&&!row.lead?`<form method="post"><input type="hidden" name="id" value="${row.id}"><button name="op" value="lead">Puxar lead de teste</button></form>`:''}
      ${row.lead&&!row.cents?`<p data-sale-pending>Aguardando a venda no Editor MF. <a href="${localEditorOrigin()}/#/marketing/prospeccao/${encodeURIComponent(row.lead)}" target="_blank" rel="noopener noreferrer">Registrar venda no Editor MF</a></p>`:''}
      ${row.post_sale_at?postSaleMarkup(row,brandNames.get(row.brand)):''}</article>`).join('');
    return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Campanhas com Editor MF · Atenda local</title><link rel="stylesheet" href="/workspace-ui.css"><script src="/editor-mf-local.js" defer></script>
      <style>body{font:16px/1.5 system-ui,sans-serif;margin:0}main{max-width:850px;margin:auto;padding:clamp(16px,5vw,48px)}h1,h2{font-family:var(--ws-display);margin:0}h1{font-size:clamp(36px,7vw,58px)}p{margin:.55em 0}a{color:var(--ws-brand)}.campaign{border:1px solid var(--ws-line);border-radius:16px;background:var(--ws-paper);padding:20px;margin:16px 0}form{display:flex;flex-wrap:wrap;align-items:end;gap:10px;margin-top:14px}label{display:grid;gap:4px;min-width:0}button,input,select{font:inherit;padding:10px 12px;min-height:44px;border:1px solid var(--ws-line);border-radius:9px;box-sizing:border-box;max-width:100%}button{background:var(--ws-brand);color:white;cursor:pointer}button:disabled{opacity:.55;cursor:default}</style>
      <style>.post-sale{margin-top:18px;padding:16px;border-radius:14px;background:var(--ws-tint);overflow-wrap:anywhere}.post-sale header{display:flex;align-items:center;gap:10px}.post-sale img{object-fit:contain}.post-sale h3,.post-sale header p{margin:0}.post-sale header p,.post-sale dt{font-size:.88rem;color:var(--ws-muted)}.post-sale dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:12px}.post-sale dd{margin:0;font-weight:600}.post-sale summary{cursor:pointer;font-weight:650}.post-sale ol{padding-inline-start:21px;margin:8px 0 0}.post-sale li+li{margin-top:6px}</style>
      <body class="client-space"><main><p>Atenda local</p><h1>Campanhas com Editor MF</h1><p>Da criação do rascunho ao acompanhamento depois da venda.</p>
      <p><a href="${localEditorOrigin()}/#/marketing" target="_blank" rel="noopener noreferrer">Abrir Marketing no Editor MF</a></p>
      ${whatsapp?'<p><a href="/editor-mf-local/conversas">Abrir Conversas de teste</a></p>':''}
      ${notice?`<p role="${failure?'alert':'status'}">${esc(notice)}</p>`:''}
      <section class="campaign"><h2>Nova campanha de teste</h2><form method="post"><label>Nome da campanha<input name="title" maxlength="100" required value="${esc(draft.title)}"></label><label>Marca<select name="brand" required>${brands.map(b=>`<option value="${esc(b.id)}"${b.id===draft.brand?' selected':''}>${esc(b.name)}</option>`).join('')}</select></label><button name="op" value="draft" ${brands.length?'':'disabled'}>Criar rascunho</button></form></section>
      <output id="editor-sale-notice" aria-live="polite"></output>${campaigns}</main></body></html>`;
  }
  function updatedSales(ids){
    return ids.map(id=>get.get(id)).filter(row=>row?.editor_sale_id).map(row=>({id:row.id,amount:money.format(row.cents/100),
      html:postSaleMarkup(row,brandNames.get(row.brand))}));
  }
  return {run,page,hasCompleted,syncSales,syncWhatsApp,updatedSales,conversations,hasWhatsApp:Boolean(whatsapp)};
}

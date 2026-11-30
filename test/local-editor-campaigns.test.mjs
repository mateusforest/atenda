import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {localEditorCampaigns} from '../lib/local-editor-campaigns.mjs';

test('Editor MF recupera o rascunho e sincroniza apenas a venda do lead e da campanha vinculados',async()=>{
  const db=new DatabaseSync(':memory:');
  const brands=[{id:'brand',name:'Marca de teste'}],posts=[],leads=[];
  let editorSale;
  const editor=async(path,body)=>{
    if(path==='state')return {brands,posts};
    if(path==='posts'){
      assert.equal(body.status,'draft');
      assert.deepEqual(body.channels,[]);
      posts.push({...body,id:'post-1'});
      throw Error('Editor gravou o rascunho e perdeu a resposta.');
    }
    if(path==='leads'){
      assert.equal(body.phone,'');
      assert.equal(body.email,'');
      leads.push({...body,id:'lead-1'});
      return leads[0];
    }
    if(path.startsWith('leads/query?'))return {items:leads};
    if(path==='leads/lead-1/test-sale')return {sale:editorSale};
    assert.fail('Ação externa inesperada: '+path);
  };
  try{
    const draft={op:'draft',title:'Campanha piloto',brand:'brand'};
    await assert.rejects(localEditorCampaigns(db,editor).run(draft),/perdeu a resposta/);
    const app=localEditorCampaigns(db,editor);
    const {id,post}=await app.run(draft);
    assert.equal(post,'post-1');assert.equal(posts.length,1);
    await assert.rejects(app.run({id,op:'sale',amount:'249,90'}),{status:400});
    const lead=await app.run({id,op:'lead'});
    assert.equal(lead.lead,'lead-1');
    assert.equal((await app.run({id,op:'lead'})).lead,lead.lead);
    assert.equal(leads.length,1);
    const handoffs=db.prepare('SELECT COUNT(*) AS total FROM editor_campaign_post_sales WHERE campaign_id=?');
    editorSale={id:'sale-1',leadId:lead.lead,campaignId:id,postId:'wrong-post',brandId:'brand',currency:'BRL',cents:24990};
    await app.syncSales();
    assert.equal(handoffs.get(id).total,0);
    editorSale.postId=post;
    await Promise.all([app.syncSales(),app.syncSales()]);
    assert.equal(app.updatedSales([id]).length,1);
    assert.equal(handoffs.get(id).total,1);
    const page=await app.page();
    assert.match(page,/1 venda de teste no Editor MF.*249,90/);
    assert.match(page,/Dot de Pós-venda[\s\S]*Lead recebido[\s\S]*Campanha piloto · Marca de teste[\s\S]*Histórico recebido/);
    // A campanha piloto já registrada antes da atualização recebe o mesmo encaminhamento ao abrir a base.
    db.prepare('DELETE FROM editor_campaign_post_sales WHERE campaign_id=?').run(id);
    const restored=localEditorCampaigns(db,editor);
    assert.equal(handoffs.get(id).total,1);
    assert.match(await restored.page(),/registrou [^<]+249,90 e passou o atendimento ao Pós-venda/);
  }finally{db.close()}
});

test('a troca do canal local preserva o remetente original antes e depois de enfileirar a venda',async()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const sale={id:'venda',leadId:'lead',campaignId:'campanha',postId:'post',brandId:'marca',currency:'BRL',cents:4900};
    const lead={id:'lead',phone:'00000000000'};
    const editor=async()=>({sale,lead});
    const sends=[];
    function channel(id){
      return {channel:id,phone:lead.phone,jid:lead.phone+'@s.whatsapp.net',connected:async()=>true,
        history:async()=>[],send:async()=>{sends.push(id);return {keyId:'recibo'}}};
    }
    const original=localEditorCampaigns(db,editor,channel('original'));
    const other=localEditorCampaigns(db,editor,channel('outro'));
    const insert=db.prepare('INSERT INTO editor_campaigns(id,title,brand,post,lead,lead_channel,created) VALUES(?,?,?,?,?,?,?)');
    insert.run(sale.campaignId,'Campanha','marca','post','lead','original',0);
    await original.syncSales();
    await other.syncWhatsApp();
    assert.deepEqual(sends,[]);
    await original.syncWhatsApp();
    await original.syncWhatsApp();
    assert.deepEqual(sends,['original']);
    for(const [id,owner] of [['outra-campanha','original'],['anterior-sem-canal',null]]){
      Object.assign(sale,{id:'venda-'+id,campaignId:id});
      insert.run(id,id,'marca','post','lead',owner,0);
      await other.syncSales();
      await other.syncWhatsApp();
      assert.deepEqual(sends,['original']);
    }
    Object.assign(sale,{id:'venda-outra-campanha',campaignId:'outra-campanha'});
    await original.syncSales();
    await original.syncWhatsApp();
    assert.deepEqual(sends,['original','original']);
  }finally{db.close()}
});

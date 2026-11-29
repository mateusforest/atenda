import {createHash,createHmac} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {editorMarketing} from '../lib/editor-mf.mjs';

const destination='https://atendadot.com/api/admin?action=editor-mf-sync';

export async function syncEditor({brand,send=false,access,request=fetch,now=Date.now}){
  if(send&&!brand)throw Error('Escolha a marca com --marca antes de enviar.');
  if(brand&&!/^[A-Za-z0-9_-]{1,100}$/.test(brand))throw Error('Identificador da marca inválido.');
  const env={EDITOR_MF_URL:'http://127.0.0.1:4747',EDITOR_MF_MARKETING_KEY:access.keys?.marketing};
  const capturedAt=new Date(now()).toISOString();
  const summary=await editorMarketing(brand,{env,localEditor:true,request,titlesOnly:true});
  if(!brand)return {brands:summary.brands};
  const selected=summary.brands.find(b=>b.id===brand);
  const sourceSecret=access.webhooks?.marketing?.secret;
  if(typeof sourceSecret!=='string'||!/^whsec_[\w-]{20,}$/.test(sourceSecret))throw Error('Confira o segredo do webhook de Marketing no Editor MF.');
  // The cloud receives a write-only credential for this brand, never the Editor key or webhook secret.
  const token=createHmac('sha256',sourceSecret).update('atenda/editor-mf/resumo/v1/'+brand).digest('hex');
  const hash=createHash('sha256').update(token).digest('hex');
  const body={capturedAt,brand:selected,counts:summary.counts,posts:summary.posts.map(({title,status,updatedAt})=>({title,status,updatedAt}))};
  if(send){
    const response=await request(destination,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!response.ok||!(await response.json()).accepted)throw Error('A Atenda não confirmou o resumo. Confira o pareamento e o acesso ao portal.');
  }
  return {brand:selected,counts:summary.counts,pairing:brand+':'+hash,sent:send};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const {values}=parseArgs({options:{marca:{type:'string'},enviar:{type:'boolean'},editor:{type:'string'}}});
    const home=values.editor||join(homedir(),'Downloads','EditorMF');
    const access=JSON.parse(await readFile(join(home,'data','access.json'),'utf8'));
    const result=await syncEditor({brand:values.marca,send:values.enviar,access});
    if(result.brands){
      for(const brand of result.brands)console.log(brand.id,brand.name);
    }else{
      console.log(result.sent?'Resumo recebido pela Atenda.':'Conferência local concluída.',result.brand.name,result.counts);
      if(!result.sent)console.log('EDITOR_MF_SYNC_PAIRING='+result.pairing);
    }
  }catch(error){
    console.error(error.message);
    process.exitCode=1;
  }
}

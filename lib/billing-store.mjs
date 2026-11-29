import {get,put} from '@vercel/blob';
import {problem} from './subscriptions.mjs';
export async function read(path){
  const result=await get(path,{access:'private',useCache:false});
  return result?{data:await new Response(result.stream).json(),etag:result.blob.etag}:null;
}
export async function write(path,data,etag){
  try{return (await put(path,JSON.stringify(data),{access:'private',addRandomSuffix:false,contentType:'application/json',...(etag?{ifMatch:etag}:{allowOverwrite:false})})).etag}
  catch(e){if(/already exists|precondition/i.test(e.message)||e.name==='BlobPreconditionFailedError')throw problem(409,'A assinatura mudou. Atualize antes de continuar.');throw e}
}

import {randomUUID} from 'node:crypto';
import {read,write} from './billing-store.mjs';
import {billingConfig,problem,todayBR} from './subscriptions.mjs';
import {uuid} from './wa-transport.mjs';

export function benefitPath(environment,account){
  return 'assinaturas/'+environment+'/beneficios/'+account+'.json';
}

export function currentBenefit(benefit,now=Date.now()){
  return benefit?.kind&&benefit.until>=todayBR(new Date(now))?benefit:null;
}

export function checkoutBenefit(benefit,amount){
  if(!benefit||benefit.kind==='exemption')return null;
  const {id,kind,unit,value,cycles,until}=benefit;
  const reduction=unit==='percent'?Math.round(amount*value/100):value;
  return {id,kind,unit,value,cycles,until,reduction,total:amount-reduction};
}

export async function manageBenefit(owner,{account,op,revision,kind,unit,value,until,cycles},{load=read,save=write,now=Date.now,env=process.env}={}){
  if(!uuid.test(account)||!['read','save','revoke'].includes(op))throw problem(400,'Selecione uma conta cadastrada.');
  const {environment}=billingConfig(env);
  const path=benefitPath(environment,account);
  const existing=await load(path);
  const view=record=>({revision:record?.etag||'',benefit:record?.data?.kind?record.data:null});
  if(op==='read')return view(existing);
  if((await load('administracao/contas/'+account+'.json'))?.data?.id!==account)
    throw problem(404,'Conta cadastrada não encontrada.');
  if(revision!==(existing?.etag||''))throw problem(409,'O benefício mudou. Reabra a conta antes de alterar.');
  if(op==='revoke'){
    if(!existing?.data?.kind)return view(existing);
    const etag=await save(path,{kind:null,updatedBy:owner,updatedAt:now()},existing.etag);
    return {revision:etag,benefit:null};
  }
  if(!['discount','bonus','exemption'].includes(kind)||typeof until!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(until)||!Number.isFinite(Date.parse(until))||
    new Date(until).toISOString().slice(0,10)!==until||until<todayBR(new Date(now())))throw problem(400,'Escolha o benefício e uma data de término válida.');
  let benefit={id:randomUUID(),kind,until};
  if(kind!=='exemption'){
    if(kind==='bonus'){unit='amount';cycles=1}
    if(!['percent','amount'].includes(unit)||!Number.isSafeInteger(value)||value<=0||unit==='percent'&&value>=100||
      !Number.isSafeInteger(cycles)||cycles<1)throw problem(400,'Informe o desconto e o número de mensalidades. Para liberar sem cobrança, use isenção.');
    benefit={...benefit,unit,value,cycles};
  }
  const pointer=await load('assinaturas/'+environment+'/accounts/'+account+'.json');
  const contract=uuid.test(pointer?.data?.id)?(await load('assinaturas/'+environment+'/contracts/'+pointer.data.id+'.json'))?.data:null;
  if(contract?.owner===account&&['creating','pending','authorized','review'].includes(contract.status))
    throw problem(409,'Esta conta já tem uma assinatura em andamento. O benefício pode ser cadastrado após o encerramento do contrato.');
  const data={...benefit,updatedBy:owner,updatedAt:now()};
  const etag=await save(path,data,existing?.etag);
  return {revision:etag,benefit:data};
}

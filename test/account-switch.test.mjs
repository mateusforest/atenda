import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {accountType,requireCompany} from '../lib/account-type.mjs';
const source=readFileSync(new URL('../dist/conta.js',import.meta.url),'utf8');
function storage(){
  const values=new Map();
  return {getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k),values};
}
test('duas sessões verificadas alternam identidade, renovam a conta inativa e o convidado não herda a lista',async()=>{
  const names=storage(),sessions=storage(),one=randomUUID(),two=randomUUID(),guest=randomUUID();
  const issued=new Map(),refresh=new Map(),closed=[];
  function ticket(id,expired=false){
    const token={access_token:randomUUID(),refresh_token:randomUUID(),expires_at:Math.floor(Date.now()/1000)+(expired?-1:3600)};
    issued.set(token.access_token,id);refresh.set(token.refresh_token,id);return token;
  }
  const json=(value,status=200)=>({ok:status===200,status,json:async()=>value});
  async function fetch(url,opts){
    if(url==='/api/workspace?action=config')return json({url:'https://auth.example',key:'public'});
    if(url.includes('grant_type=refresh_token'))return json(ticket(refresh.get(JSON.parse(opts.body).refresh_token)));
    const id=issued.get(opts.headers.Authorization.slice(7));
    if(url.includes('logout')){closed.push(id);return json({})}
    return id?json({id,email:id+'@example.test'}):json({},401);
  }
  const boot=(tab=sessions)=>vm.runInNewContext(source+';AtendaAuth',{sessionStorage:tab,localStorage:names,fetch,AbortSignal});
  let auth=boot();const a=ticket(one);auth.save(a);await auth.verify();auth.remember(auth.user,'company');
  auth=boot();auth.save(ticket(two));await auth.verify();auth.remember(auth.user,'personal');
  assert.equal(auth.accounts().length,2);assert.equal(await auth.selectAccount(one),true);assert.equal(auth.user.id,one);
  const g=JSON.parse(sessions.getItem('atenda.contas.sessoes'));g.sessions[two].expires_at=1;sessions.setItem('atenda.contas.sessoes',JSON.stringify(g));
  assert.equal(await auth.selectAccount(two),true);assert.equal(auth.user.id,two);
  assert.ok(![...names.values.values()].some(value=>value.includes('refresh_token')||value.includes(a.access_token)));
  const colleague=boot(storage());colleague.save(ticket(guest));await colleague.verify();assert.equal(colleague.accounts().length,1);assert.equal(await colleague.selectAccount(one),false);
  await auth.logout();assert.equal(closed.length,2);assert.equal(auth.session,null);assert.equal(boot().accounts().length,0);
  auth=boot();auth.save(ticket(one));await auth.verify();assert.equal(auth.accounts().length,2);assert.equal(await auth.selectAccount(two),false);
});
test('tipo fixo no servidor; a empresa existente continua Empresa quando a preferência antiga abria Pessoal',async()=>{
  const legacy={id:randomUUID(),email_confirmed_at:'now',user_metadata:{atenda_spaces:{space:'personal'}}};
  const docs=new Map([['empresas/'+legacy.id+'/rotinas.json',{state:{records:[{title:'teste'}]}}]]);
  const deps={read:async p=>docs.get(p),store:async(p,state)=>docs.set(p,{state})};
  assert.equal(await accountType(legacy,deps),'company');
  const personal={...legacy,id:randomUUID()};assert.equal(await accountType(personal,deps),'personal');
  personal.user_metadata.atenda_spaces={space:'company'};
  await assert.rejects(requireCompany(personal,deps),{status:403});
});

test('uma restauração iniciada antes da saída não reconecta o dispositivo após o logout',async()=>{
  const names=storage(),sessions=storage(),reply=Promise.withResolvers(),seen=[];
  const gid='aparelho',id=randomUUID();
  names.setItem('atenda.dispositivo.v1',gid);
  const fetch=async(url,opts)=>{
    const op=JSON.parse(opts.body).op;seen.push(op);
    if(op==='restore')return reply.promise;
    return Response.json({forgotten:true});
  };
  const boot=()=>vm.runInNewContext(source+';AtendaAuth',{sessionStorage:sessions,localStorage:names,fetch,AbortSignal});
  const other=boot(),pending=other.restore();
  const auth=boot();
  await auth.logout();
  reply.resolve(Response.json({id,root:id,group:gid,ids:[id],access_token:'antigo',expires_at:2000000000}));
  assert.equal(await pending,false);
  assert.equal(await boot().restore(),false);
  assert.equal(names.getItem('atenda.dispositivo.v1'),null);
  assert.deepEqual(seen,['restore','forget']);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const html=readFileSync(new URL('../dist/acesso.html',import.meta.url),'utf8');
const code=readFileSync(new URL('../dist/portal-routes.js',import.meta.url),'utf8')+'\n'+html.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
function page(url,signupResponse){
  const elements=new Map(),calls=[];
  function field(name){
    if(!elements.has(name))elements.set(name,{value:'',closest:()=>field('label-'+name),setCustomValidity(){},after(){}});
    return elements.get(name);
  }
  const form=field('account');
  form.elements=Object.fromEntries(['email','password','confirmation','consent','phone','startSpace','customer','internal'].map(n=>[n,field(n)]));
  field('startSpace').value='company';field('customer').checked=field('internal').checked=true;
  const location=new URL(url);let destination;
  location.replace=value=>{destination=value};
  const result={access_token:'test-session',refresh_token:'test-refresh'};
  const auth={forgetDevice:async()=>{},restore:async()=>false,finishLogin:async value=>{auth.session=value},request:async(...args)=>{calls.push(args);return result},save:value=>{auth.session=value},clear:()=>{auth.session=null}};
  auth.changePassword=async(password,token)=>{calls.push(['change-password',password,token])};
  vm.runInNewContext(code,{location,URLSearchParams,history:{replaceState(){}},sessionStorage:{setItem(){}},
    document:{getElementById:field,createElement:()=>({})},AtendaAuth:auth,AtendaEmail:{init:()=>false},fetch:async(url,options)=>{calls.push([url,JSON.parse(options.body)]);return signupResponse||{ok:true,json:async()=>({accepted:true})}}});
  return {field,calls,auth,submit:()=>form.onsubmit({preventDefault(){}}),destination:()=>destination};
}
test('cadastro solicita confirmação, login usa a senha e abre o destino',async()=>{
  for(const signup of [true,false]){
    const p=page('https://atendadot.com/'+(signup?'cadastro':'login')+'?next=checkout');
    p.field('email').value='user@example.test';p.field('password').value=p.field('confirmation').value='exemplo fictício';
    await p.submit();
    if(signup){assert.equal(p.calls[0][0],'/api/admin?action=signup');assert.match(p.field('notice').textContent,/Confirme o cadastro/)}
    else{assert.equal(p.calls[0][0],'token?grant_type=password');assert.equal(p.destination(),'/checkout')}
  }
});
test('login preserva as seções reconhecidas do portal e descarta fragmentos desconhecidos',async()=>{
  for(const [hash,expected] of [['#marketing','#marketing'],['#meu-painel','#meu-painel'],['#atividades','#atividades'],['#access_token=teste','']]){
    const p=page('https://atendadot.com/login'+hash);
    await p.submit();assert.equal(p.destination(),'/portal'+expected);
    assert.equal(p.field('switch').hash,expected);
  }
});
test('cadastro pessoal e empresa com rotinas internas enviam a escolha ao servidor',async()=>{
  for(const space of ['personal','company']){
    const p=page('https://atendadot.com/cadastro');
    p.field('startSpace').value=space;p.field('customer').checked=false;
    await p.submit();
    assert.equal(p.calls[0][1].spaces.space,space);
    assert.equal(p.calls[0][1].spaces.customer,space==='personal');
    assert.equal(p.calls[0][1].spaces.internal,true);
  }
});
test('cadastro explica o limite mesmo quando o firewall responde sem JSON',async()=>{
  const p=page('https://atendadot.com/cadastro',{ok:false,status:429});
  await p.submit();
  assert.match(p.field('notice').textContent,/Aguarde um pouco/);
  assert.equal(p.field('send').disabled,false);
});
test('recuperação envia link e usa somente a sessão recebida no link para trocar a senha',async()=>{
  const p=page('https://atendadot.com/login?acao=recuperar');
  p.field('email').value='user@example.test';await p.submit();
  assert.equal(p.calls[0][0],'recover?redirect_to=https%3A%2F%2Fatendadot.com%2Flogin');
  assert.equal(p.calls[0][2].email,'user@example.test');assert.match(p.field('notice').textContent,/Se houver uma conta/);
  const r=page('https://atendadot.com/login#type=recovery&access_token=test-link');
  r.field('password').value=r.field('confirmation').value='nova senha fictícia';await r.submit();
  assert.deepEqual(r.calls[0],['change-password','nova senha fictícia','test-link']);
  assert.equal(r.field('password').value,'');assert.match(r.field('notice').textContent,/Senha atualizada/);
});

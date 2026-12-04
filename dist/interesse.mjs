const params=new URLSearchParams(location.search);
const endpoint='/api/workspace?'+new URLSearchParams({action:'campaign-form',company:params.get('empresa')||'',campaign:params.get('campanha')||''});
const form=document.querySelector('form'),status=document.querySelector('output');
async function request(body){
  const res=await fetch(endpoint,{method:body?'POST':'GET',credentials:'omit',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await res.json();if(!res.ok)throw Error(data.error);return data;
}
try{
  const info=await request();
  document.querySelector('h1').textContent=info.title;document.querySelector('#company').textContent=info.company;
  document.querySelector('#statement').textContent=info.statement;form.hidden=false;status.textContent='';
  form.onsubmit=async event=>{
    event.preventDefault();const btn=form.querySelector('button');if(btn.disabled)return;btn.disabled=true;
    try{await request({...Object.fromEntries(new FormData(form)),consent:form.elements.consent.checked,statement:info.statement});form.hidden=true;status.textContent='Recebemos seu pedido de contato.'}
    catch(e){status.textContent=e.message;btn.disabled=false}
  };
}catch(e){status.textContent=e.message}

import {localHumanThread} from './local-human-handoff.mjs';
import {localReceptionReply} from './local-dot-engine.mjs';
import {fault} from './wa-transport.mjs';

// One service per local account. Incoming turns are serialized per contact, including inference.
export function localOfficeService({file,account,contacts,team,budget,company,request,notify=()=>{}}){
  const threads=new Map(),pending=new Map();
  for(const contact of contacts){
    threads.set(contact.jid,{contact,thread:localHumanThread(file,account,contact.jid,contact.name)});
  }
  function lookup(jid){
    const entry=threads.get(jid);
    if(!entry)throw fault(404,'Conversa não encontrada nesta conta.');
    return entry;
  }
  function written(jid,state){notify(jid);return state}
  function receive(jid,id,text){
    const {thread}=lookup(jid);
    const next=(pending.get(jid)||Promise.resolve()).catch(()=>{}).then(async()=>{
      const state=thread.view();
      if(thread.seen(id))return state;
      if(state.status==='closed')throw fault(409,'Este atendimento já foi encerrado.');
      let result=null;
      if(!state.status||state.status==='auto'){
        const history=state.messages.map(m=>({text:m.text,fromMe:!m.incoming}));
        result=await localReceptionReply(team(),{id,text,fromMe:false},budget,{history,previousRole:state.role,company:company?.(),request});
      }
      return written(jid,thread.receive(id,text,result));
    });
    pending.set(jid,next);
    return next.finally(()=>{if(pending.get(jid)===next)pending.delete(jid)});
  }
  return {
    receive,view:jid=>lookup(jid).thread.view(),
    claim:(jid,agent)=>written(jid,lookup(jid).thread.claim(agent)),
    reply:(jid,id,agent,text)=>written(jid,lookup(jid).thread.reply(id,agent,text)),
    finish:(jid,agent,count)=>written(jid,lookup(jid).thread.finish(agent,count))
  };
}

import {DatabaseSync} from 'node:sqlite';
import {fault} from './wa-transport.mjs';

// One local thread per account and WhatsApp contact. Queue state and visible messages commit together.
export function localHumanThread(file,owner,jid,contactName='Nina'){
  const db=new DatabaseSync(file),key=JSON.stringify([owner,jid]);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS threads(id TEXT PRIMARY KEY,status TEXT NOT NULL,agent TEXT,reason TEXT);
    CREATE TABLE IF NOT EXISTS events(thread TEXT NOT NULL,id TEXT NOT NULL,speaker TEXT NOT NULL,text TEXT NOT NULL,PRIMARY KEY(thread,id));`);
  db.exec('CREATE TABLE IF NOT EXISTS routes(thread TEXT PRIMARY KEY,role TEXT,station TEXT,entry TEXT)');
  if(!db.prepare('PRAGMA table_info(events)').all().some(c=>c.name==='incoming'))db.exec('ALTER TABLE events ADD COLUMN incoming INTEGER');
  const route=()=>db.prepare('SELECT role,station,entry FROM routes WHERE thread=?').get(key);
  const get=()=>db.prepare('SELECT status,agent,reason FROM threads WHERE id=?').get(key);
  const lookup=id=>db.prepare('SELECT speaker,text FROM events WHERE thread=? AND id=?').get(key,id);
  const add=(id,who,text,incoming=false)=>db.prepare('INSERT INTO events(thread,id,speaker,text,incoming) VALUES(?,?,?,?,?)').run(key,id,who,text,Number(incoming));
  function transaction(fn){
    db.exec('BEGIN IMMEDIATE');
    try{fn();db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}
    return view();
  }
  function view(){return {...get(),...route(),messages:db.prepare('SELECT speaker,text,COALESCE(incoming,speaker=?) AS incoming FROM events WHERE thread=? ORDER BY rowid').all(contactName,key)}}
  return {view,seen:id=>!!lookup(id),receive(id,text,result){
    return transaction(()=>{
      if(lookup(id))return;
      const state=get();
      if(state?.status==='closed')throw fault(409,'Este atendimento já foi encerrado.');
      add(id,contactName,text,true);
      if(state&&state.status!=='auto')return;
      if(result.to)db.prepare('INSERT OR REPLACE INTO routes VALUES(?,?,?,?)').run(key,result.role||'',result.to,result.from||'Recepção');
      if(result.blocked){
        db.prepare('INSERT OR REPLACE INTO threads VALUES(?,?,NULL,?)').run(key,'waiting',result.reason);
        add(id+'/notice',result.to||'Equipe',contactName+', sua conversa está na fila da equipe. Quem assumir já vai receber o histórico.');
      }else{
        db.prepare('INSERT OR IGNORE INTO threads VALUES(?,?,NULL,NULL)').run(key,'auto');add(id+'/auto',result.to,result.text);
      }
    });
  },claim(agent){
    return transaction(()=>{
      const state=get();if(state?.status==='assigned'&&state.agent===agent)return;
      if(state?.status!=='waiting')throw fault(409,'Outra pessoa já assumiu ou não há atendimento pendente.');
      db.prepare('UPDATE threads SET status=?,agent=? WHERE id=?').run('assigned',agent,key);
      add('assigned',agent,'Oi, '+contactName+'! Aqui é '+agent+' da equipe. Vou continuar seu atendimento.');
    });
  },reply(id,agent,text){
    return transaction(()=>{
      if(get()?.agent!==agent)throw fault(409,'Somente quem assumiu pode responder.');
      const prior=lookup(id);
      if(prior){if(prior.text!==text||prior.speaker!==agent)throw fault(409,'Tentativa já registrada.');return}
      if(get().status!=='assigned')throw fault(409,'Este atendimento já foi encerrado.');
      add(id,agent,text);
    });
  },finish(agent,expectedCount){
    return transaction(()=>{
      const state=get();
      if(!state?.agent||state.agent!==agent)throw fault(409,'Somente quem assumiu pode encerrar o atendimento.');
      if(state.status==='closed')return;
      const {count}=db.prepare('SELECT COUNT(*) AS count FROM events WHERE thread=?').get(key);
      if(state.status!=='assigned'||count!==expectedCount)throw fault(409,'A conversa mudou. Confira a última mensagem antes de encerrar.');
      db.prepare('UPDATE threads SET status=? WHERE id=?').run('closed',key);
      add('closed',agent,'Atendimento encerrado. Obrigada pela conversa, '+contactName+'!');
    });
  }};
}

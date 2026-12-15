import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync,rmdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {captureAgent} from '../gateway/capture.mjs';
import {approvalFor,checkPlan} from '../lib/capture-plan.mjs';
import {defaultPlan,stopNotice} from '../dist/capture-rules.mjs';

process.env.WA_BRIDGE_SECRET='ab'.repeat(32);

const oldSchema=`CREATE TABLE capture_settings(session TEXT PRIMARY KEY,owner TEXT,agent TEXT,message TEXT,enabled INTEGER);
  CREATE TABLE capture_delivery(owner TEXT,phone TEXT,session TEXT,agent TEXT,state TEXT,created INTEGER,PRIMARY KEY(owner,phone));`;
const owner={id:randomUUID()},agent=randomUUID();
const plan={...defaultPlan('2026-11-01'),message:'Olá, {nome}'};
plan.approach={...plan.approach,goal:'Conversar',offer:'Atendimento'};
Object.assign(plan.schedule,{days:[0,1,2,3,4,5,6],from:'08:00',to:'20:00',perDay:50,interval:3,gradual:false});
plan.approval=approvalFor(owner.id,agent,checkPlan(plan));
const cfg=(enabled=true)=>({owner,agent,enabled,...(enabled?{plan}:{})});

test('migração preserva números e mensagens e mantém uma campanha ativa por conta e Dot',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    db.exec(oldSchema);
    const legacy=db.prepare('INSERT INTO capture_settings VALUES(?,?,?,?,?)');
    legacy.run('principal',owner.id,agent,'Mensagem principal',1);
    legacy.run('dedicado',owner.id,agent,'Mensagem dedicada',1);
    legacy.run('outro-dot',owner.id,randomUUID(),'Outro Dot',1);
    legacy.run('outra-empresa',randomUUID(),agent,'Outra empresa',1);
    const open=sessionId=>captureAgent({db,sessionId,automatic:{status:()=>({agent})}});
    const first=open('principal'),last=open('dedicado');
    assert.equal(first.status().enabled,false);
    assert.equal(first.status().message,'Mensagem principal');
    assert.equal(last.status().enabled,true);
    assert.equal(last.status().message,'Mensagem dedicada');
    assert.throws(()=>first.configure(cfg()),{status:409});
    assert.equal(open('outro-dot').status().enabled,true);
    assert.equal(open('outra-empresa').status().enabled,true);
    last.configure(cfg(false));
    first.configure(cfg());
    assert.equal(open('principal').status().enabled,true);
    assert.equal(open('dedicado').status().enabled,false);
    assert.equal(db.prepare('SELECT count(*) AS n FROM capture_settings').get().n,4);
  }finally{db.close()}
});

test('reserva compartilhada, troca de número e virada de mês em São Paulo preservam a franquia e a deduplicação',async()=>{
  const folder=mkdtempSync(join(tmpdir(),'atenda-capture-')),path=join(folder,'gateway.sqlite');
  const db1=new DatabaseSync(path),db2=new DatabaseSync(path);
  try{
    db1.exec(oldSchema);
    let time=Date.UTC(2026,10,30,22,59); // 30/11, 19h59 em São Paulo
    const seed=db1.prepare('INSERT INTO capture_delivery VALUES(?,?,?,?,?,?)');
    db1.exec('BEGIN');
    for(let i=0;i<299;i++)seed.run(owner.id,'55119000'+String(i).padStart(5,'0'),'antigo',agent,i===0?'unconfirmed':'sent',time-3*86400000);
    seed.run(owner.id,'551130000001','antigo',agent,'existing',time);
    seed.run(owner.id,'551130000002','antigo',agent,'sent',Date.UTC(2026,10,1,2,59));
    seed.run(owner.id,'551130000003','outro',randomUUID(),'sent',time);
    seed.run(randomUUID(),'551130000004','outra-empresa',agent,'sent',time);
    db1.exec('COMMIT');

    const sends=[];
    const open=(db,sessionId,contacts,history=async()=>[])=>captureAgent({db,sessionId,automatic:{status:()=>({agent})},
      now:()=>time,leads:async()=>contacts.map(phone=>({phone,name:'Teste'})),compose:async()=>({text:'Olá\n\n'+stopNotice}),publish:async()=>{},gateway:async(path,body)=>{
        if(path==='sessions')return [{sessionId,status:'CONNECTED'}];
        if(path.endsWith('/check'))return {results:[{exists:true,jid:body.numbers[0]+'@s.whatsapp.net'}]};
        if(path.startsWith('chat/'))return history();
        assert.ok(path.startsWith('messages/'));sends.push(path);
        throw Error('sem confirmação do gateway');
      }});
    let startOld,finishOld;
    const readingOld=new Promise(resolve=>{startOld=resolve});
    const leaveOld=new Promise(resolve=>{finishOld=resolve});
    const old=open(db1,'principal',['551140000001'],async()=>{startOld();await leaveOld;return []});
    old.configure(cfg());
    const oldTick=old.tick();await readingOld;
    const phones=['551140000002','551140000003'];
    let waiting=0,release;
    const both=new Promise(resolve=>{release=resolve});
    const history=async()=>{if(++waiting===2)release();await both;return []};
    const one=open(db1,'dedicado',phones,history),two=open(db2,'dedicado',phones.toReversed(),history);
    assert.throws(()=>two.configure(cfg()),{status:409});
    old.configure(cfg(false));two.configure(cfg());
    assert.deepEqual(one.status().monthly,{month:'2026-11',limit:300,used:299});
    await Promise.all([one.tick(),two.tick()]);
    finishOld();await oldTick;
    assert.equal(sends.length,1);
    assert.equal(one.status().monthly.used,300);
    assert.equal(old.status().monthly.used,300);
    assert.equal(db1.prepare("SELECT count(*) AS n FROM capture_delivery WHERE session='principal'").get().n,0);
    const restored=open(db1,'dedicado',phones);
    await restored.tick();assert.equal(sends.length,1);
    assert.equal(restored.status().monthly.used,300);
    time=Date.UTC(2026,11,1,11,0); // 01/12, 8h00
    assert.equal(restored.status().monthly.used,0);
    await restored.tick();
    assert.equal(sends.length,2);
    assert.notEqual(sends[0],sends[1]);
    assert.deepEqual(restored.status().monthly,{month:'2026-12',limit:300,used:1});
  }finally{db1.close();db2.close();rmSync(path,{force:true});rmdirSync(folder)}
});

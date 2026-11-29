import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readWithConnectionHint} from '../api/inbox.mjs';
import {fault} from '../lib/wa-transport.mjs';

const owner={id:randomUUID(),email:'empresa@example.test'};
const gatewayError=()=>Object.assign(fault(502,'O WA-AKG respondeu HTTP 404.'),{gatewayStatus:404});

test('sessão ausente no gateway vira aviso de reconexão em vez do erro técnico',async()=>{
  const calls=[];
  const dispatch=async cmd=>{calls.push(cmd.op);if(cmd.op==='status')return {state:'offline',canPair:true};throw gatewayError()};
  for(const op of ['chats','history']){
    await assert.rejects(readWithConnectionHint({op,owner,jid:'1@lid'},dispatch),e=>{
      assert.equal(e.status,409);assert.equal(e.code,'disconnected');
      assert.match(e.message,/não está conectado/);assert.doesNotMatch(e.message,/WA-AKG/);
      return true;
    });
  }
  assert.deepEqual(calls,['chats','status','history','status']);
});

test('com o número conectado, ou sem resposta do gateway, o erro original é mantido',async()=>{
  const connected=async cmd=>{if(cmd.op==='status')return {state:'connected'};throw gatewayError()};
  await assert.rejects(readWithConnectionHint({op:'chats',owner},connected),{status:502,message:'O WA-AKG respondeu HTTP 404.'});
  const offline=async cmd=>{throw cmd.op==='status'?fault(504,'Sem resposta.'):gatewayError()};
  await assert.rejects(readWithConnectionHint({op:'chats',owner},offline),{status:502});
  let statusCalls=0;
  const other=async cmd=>{if(cmd.op==='status')statusCalls++;throw fault(409,'A conversa mudou.')};
  await assert.rejects(readWithConnectionHint({op:'history',owner},other),{status:409,message:'A conversa mudou.'});
  await assert.rejects(readWithConnectionHint({op:'send',owner},async()=>{throw gatewayError()}),{status:502});
  assert.equal(statusCalls,0,'só consulta o estado quando a leitura falha no gateway');
  assert.deepEqual(await readWithConnectionHint({op:'chats',owner},async()=>({chats:[]})),{chats:[]});
});

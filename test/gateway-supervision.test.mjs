import test from 'node:test';
import assert from 'node:assert/strict';
import {supervise} from '../gateway/supervision.mjs';

test('independent polling loops survive a thrown read and a rejected worker task',async()=>{
  const ticks=[],logs=[];
  const schedule=tick=>{ticks.push(tick);return {unref(){}}};
  let attempts=0,healthy=0;
  supervise(()=>{
    attempts++;
    if(attempts===1)throw Error('read failed');
    if(attempts===2)return Promise.reject(Error('worker unavailable'));
  },1000,'job failed',schedule,message=>logs.push(message));
  supervise(()=>{healthy++},1000,'other failed',schedule,message=>logs.push(message));
  for(let i=0;i<3;i++)await Promise.all(ticks.map(tick=>tick()));
  assert.deepEqual(logs,['job failed','job failed']);
  assert.equal(healthy,3);
  assert.equal(attempts,3);
});

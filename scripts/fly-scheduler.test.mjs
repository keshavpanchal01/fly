import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {cleanAdaptiveSchedule,mergeAdaptiveSchedules} from '../src/lib/fly-srs.ts';
const context=vm.createContext({Date,Math,console});
for(const f of ['src/fly/fsrs-v6.js','src/fly/scheduler.js'])vm.runInContext(fs.readFileSync(f,'utf8'),context);
const a=context.FlySchedule,now=new Date('2027-01-02T04:00:00Z');
const legacy={creationDate:'2026-12-01',completedMilestones:[1,3,7],history:[{milestone:1,completedAt:'2026-12-02'},{milestone:3,completedAt:'2026-12-04'}]};
const clone=x=>JSON.parse(JSON.stringify(x));
test('new card due immediately; legacy due exactly preserved without synthetic marks',()=>{
  assert.equal(a.newSchedule(now).card.due,now.toISOString());
  const before=clone(legacy);assert.equal(a.due(legacy,now).getDate(),31);
  assert.equal(a.recall(legacy,now),null);assert.deepEqual(legacy,before);
});
test('preview all four official FSRS outcomes, no mutation, learn/relearn minutes',()=>{
  const card={...legacy,srs:a.newSchedule(now)},before=clone(card);
  const options=a.preview(card,now);
  const times=[1,2,3,4].map(g=>Date.parse(options[g].due));
  assert.ok(times.every(t=>t>now.getTime()));assert.ok(times[0]<times[1]&&times[1]<times[2]&&times[2]<times[3]);
  assert.equal(times[0]-now.getTime(),600000);
  assert.deepEqual(clone(card),before);
});
test('rated review persists model, due and exact original legacy history',()=>{
  const before=clone(legacy),next=a.rate(legacy,3,now,0.9);assert.equal(next.reviews.length,1);
  assert.equal(next.reviews[0].rating,3);assert.equal(next.reviews[0].predictedRecall,null);assert.deepEqual(legacy,before);
  const again=a.rate({...legacy,srs:next},1,new Date(next.card.due),0.9);
  assert.equal(again.reviews.length,2);assert.equal(again.reviews[1].rating,1);
  assert.equal(Date.parse(again.card.due)-Date.parse(next.card.due),600000);
  assert.equal(a.validSrs(clone(again)),true);
});
test('higher target shortens intervals for already learned cards; real lapse relearns',()=>{
  const first=a.rate(legacy,4,now,0.9),t=new Date(first.card.due),card={...legacy,srs:first};
  assert.ok(a.recall(card,t,0.9)>0&&a.recall(card,t,0.9)<1);
  const standard=a.rate(card,3,t,0.9),high=a.rate(card,3,t,0.95);
  assert.ok(Date.parse(high.card.due)<Date.parse(standard.card.due));
  const failed=a.rate(card,1,t,0.9);assert.equal(Date.parse(failed.card.due)-t.getTime(),600000);
  assert.equal(failed.card.state,3);assert.equal(failed.reviews[1].priorState,2);
});
test('invalid adaptive data and invalid grade are rejected, not reset',()=>{
  assert.throws(()=>a.rate({...legacy,srs:{model:'fsrs-6',card:{},reviews:[]}},3,now));
  assert.throws(()=>a.rate(legacy,9,now));
});


test('cloud schema validates and keeps every actual FSRS review',()=>{
 const first=a.rate(legacy,3,now), second=a.rate({...legacy,srs:first},3,new Date(first.card.due));
 assert.deepEqual(cleanAdaptiveSchedule(clone(second)),clone(second));
 assert.equal(cleanAdaptiveSchedule({...second,card:{...second.card,due:'invalid'}}),null);
});
test('divergent histories, stale writes and model replays preserve real ratings across browser and server',()=>{
 const first=a.rate(legacy,4,now), dateA=new Date(first.card.due), dateB=new Date(dateA.getTime()+86400000);
 const one=a.rate({...legacy,srs:first},3,dateA),two=a.rate({...legacy,srs:first},1,dateB,0.95);
 const merged=a.merge(one,two);
 assert.equal(merged.reviews.length,3);
 assert.deepEqual(clone(merged),mergeAdaptiveSchedules(clone(one),clone(two)));
 assert.deepEqual(clone(a.merge(merged,undefined)),clone(merged));
 assert.equal(a.merge(first,merged).reviews.length,3);
});

test('personal forecast uses the official model and excludes unrated or learning cards',()=>{
 assert.equal(a.forecast(legacy,now),null);
 const first=a.rate(legacy,4,now); const c={...legacy,srs:first};
 const forecast=a.forecast(c,new Date(first.card.due));
 assert.equal(forecast.due,first.card.due);assert.ok(forecast.predicted>0&&forecast.predicted<1);
 assert.equal(forecast.points[0][1],1);assert.ok(forecast.points.at(-1)[1]<forecast.points[0][1]);
});

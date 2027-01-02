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

test('coverage includes every available ungraded card and early card exactly once, no mutation',()=>{
  const localNow=new Date(2027,0,2,12),yesterday=new Date(2027,0,1,12);
  const cards=Array.from({length:100},(_,i)=>({id:'c'+i,stackId:'s'+(i%4),srs:a.newSchedule(localNow)}));
  const early={id:'future',stackId:'s4',srs:a.rate({srs:a.newSchedule(yesterday)},4,yesterday)};
  const seen={id:'seen',stackId:'s4',srs:a.rate({srs:a.newSchedule(localNow)},3,localNow)};
  const damaged={id:'damaged',srs:{model:'fsrs-6',card:{},reviews:[]}};
  const all=[...cards,early,seen,damaged,cards[0]],before=clone(all);
  const full=a.reviewPlan(all,localNow,.9,'coverage');
  assert.equal(full.total,103);assert.equal(full.invalid,1);assert.equal(full.today,1);
  assert.equal(full.coverageRemaining,101);assert.equal(full.queue.length,101);
  assert.equal(new Set(full.queue.map(x=>x.id)).size,101);
  assert.ok(full.queue.some(x=>x.id==='future'));assert.ok(!full.queue.some(x=>x.id==='seen'));
  assert.deepEqual(clone(all),before);
});
test('due ordering prevents repeat monopolization, prioritizes weak and unseen within the due day',()=>{
  const localNow=new Date(2027,0,2,12),earlier=new Date(localNow.getTime()-600000);
  const repeat={id:'repeat',srs:a.rate({srs:a.newSchedule(earlier)},1,earlier)};
  const untouched={id:'new',srs:a.newSchedule(localNow)};
  const old=new Date(2026,11,24,12);
  const normal={id:'normal',srs:a.rate({srs:a.newSchedule(old)},4,old)};
  const weak={id:'weak',srs:a.rate({...normal,id:'weak'},1,new Date(2027,0,1,23))};
  const older={id:'older',srs:a.newSchedule(new Date(2026,11,1,12))};
  const due=a.reviewPlan([repeat,normal,weak,untouched,older],localNow);
  const ids=Array.from(due.queue,x=>x.id);
  assert.equal(ids.length,5);assert.equal(ids[0],'older');assert.equal(ids.at(-1),'repeat');
  assert.ok(ids.indexOf('weak')<ids.indexOf('normal'),'older failed card before ordinary due card');
  assert.ok(ids.indexOf('new')<ids.indexOf('repeat'),'untouched before same-day repeat');
});
test('first-attempt metrics do not inflate when a failed card is repeatedly retrieved',()=>{
  const localNow=new Date(2027,0,2,12);
  const first=a.rate({srs:a.newSchedule(localNow)},1,localNow);
  const second=a.rate({srs:first},3,new Date(first.card.due));
  const third=a.rate({srs:second},3,new Date(second.card.due));
  const later=new Date(third.card.last_review);
  const failed={id:'failed',srs:third};
  const easy={id:'easy',srs:a.rate({srs:a.newSchedule(localNow)},4,localNow)};
  const untouched={id:'untouched',srs:a.newSchedule(localNow)};
  const s=a.reviewPlan([failed,easy,untouched],later);
  assert.equal(s.today,2);assert.equal(s.todayCorrect,1);assert.equal(s.weak,1);
  assert.equal(s.ungraded,1);assert.equal(s.coverageRemaining,1);
  assert.deepEqual(Array.from(a.reviewPlan([failed,easy,untouched],later,.9,'coverage').queue,x=>x.id),['untouched']);
});
test('full coverage resumes after reload and older cards outrank recently reviewed cards next day',()=>{
  const localNow=new Date(2027,0,2,12),tomorrow=new Date(2027,0,3,12);
  const old=new Date(2027,0,1,12);
  const older={id:'older',srs:a.rate({srs:a.newSchedule(old)},4,old)};
  const newer={id:'newer',srs:a.rate({srs:a.newSchedule(localNow)},4,localNow)};
  const fresh={id:'fresh',srs:a.newSchedule(localNow)};
  const cards=clone([newer,older,fresh]);
  assert.deepEqual(Array.from(a.reviewPlan(cards,localNow,.9,'coverage').queue,c=>c.id),['fresh','older']);
  assert.deepEqual(Array.from(a.reviewPlan(cards,tomorrow,.9,'coverage').queue,c=>c.id),['fresh','older','newer']);
});

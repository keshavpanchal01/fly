import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {chromium} from 'playwright';
const root=process.cwd();
const server=createServer(async(req,res)=>{
  try {
    const pathname=new URL(req.url,'http://localhost').pathname.replace(/^\/fly(?=\/)/,'');
    const file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
    if(!file.startsWith(root+sep))throw Error('outside root');
    const types={'.html':'text/html','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.jpg':'image/jpeg','.woff2':'font/woff2','.txt':'text/plain'};
    res.setHeader('Content-Type',types[extname(file)]||'application/octet-stream');
    res.end(await readFile(file));
  } catch {res.statusCode=404;res.end('Not found')}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch(process.env.FLY_BROWSER ? {executablePath:process.env.FLY_BROWSER,headless:true}:process.platform==='win32'?{channel:'msedge',headless:true}:{headless:true});
await mkdir('screenshots',{recursive:true});
const errors=[];
async function open(width,height,path='/'){
  const c=await browser.newContext({viewport:{width,height},reducedMotion:'reduce',acceptDownloads:true});
  const p=await c.newPage();
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',m=>{if(m.type()==='error' && /Content Security Policy|Uncaught|Refused to execute/i.test(m.text()))errors.push(m.text())});
  await p.goto(base+path);await p.getByRole('button',{name:'CREATE',exact:true}).waitFor();
  await p.waitForTimeout(200);
  return {c,p};
}
async function checkSize(p,label){
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,label+' horizontal overflow');
  assert.equal(await p.evaluate(()=>getComputedStyle(document.querySelector('.app-shell')).display),'flex');
  assert.ok(await p.locator('header svg').count(),label+' icon');
}
try {
 for(const [w,h] of [[320,568],[390,844],[576,390],[768,1024],[1024,768],[1440,900]]){
   const {c,p}=await open(w,h,w===320?'/fly/':'/');
   await checkSize(p,w);
   await p.screenshot({path:'screenshots/fly-'+w+'.png'});

   assert.equal(await p.locator('header nav button').count(),3);
   if(w===390){
     await p.getByRole('button',{name:'Library',exact:true}).click();
     assert.equal(await p.getByRole('tab').count(),3);
     const library=p.getByRole('tab',{name:'library',exact:true});
     await library.focus();await library.press('End');
     assert.equal(await p.getByRole('tab',{name:'settings',exact:true}).getAttribute('aria-selected'),'true');
     await p.getByRole('tab',{name:'settings',exact:true}).press('Home');
     assert.equal(await library.getAttribute('aria-selected'),'true');
     await p.keyboard.press('Escape');await p.locator('#hub-overlay').waitFor({state:'hidden'});
     assert.equal(await p.evaluate(()=>document.activeElement.getAttribute('aria-label')),'Library');
     await p.getByRole('button',{name:'Progress',exact:true}).click();
     assert.equal(await p.getByRole('tab',{name:'progress',exact:true}).getAttribute('aria-selected'),'true');
     await p.keyboard.press('Escape');await p.locator('#hub-overlay').waitFor({state:'hidden'});
   }

   await p.getByRole('button',{name:'CREATE',exact:true}).click();
   await p.locator('#card-q').fill('Draft '+w);
   await p.locator('#card-a').fill('Answer');
   await p.getByRole('button',{name:'Settings',exact:true}).click();

   if(w===390){
     await p.getByRole('tab',{name:'progress',exact:true}).click();
     await p.getByText('Coverage',{exact:true}).waitFor();
     assert.equal(await p.getByText('No recall grades today.',{exact:true}).count(),0);
     assert.equal(await p.getByText('Latest spaced recall',{exact:true}).count(),0);
     assert.equal(await p.getByText('No graded long-term reviews yet.',{exact:true}).count(),0);
     assert.equal(await p.locator('#hub-body').getByText(/Need practice: Again/).count(),0);
     await p.getByRole('tab',{name:'settings',exact:true}).click();await p.getByRole('button',{name:/^Account/}).click();
     await p.getByRole('button',{name:'sign in with Google',exact:true}).waitFor();
     assert.equal(await p.getByRole('tab',{name:'settings',exact:true}).getAttribute('aria-selected'),'true');
     assert.equal(await p.getByRole('tab',{name:'account',exact:true}).count(),0);
     assert.equal(await p.getByText('Separate browser profile; no cloud sync.',{exact:true}).count(),0);
     assert.ok((await p.locator('#fly-username').getAttribute('title')).includes('no cloud sync'));
     await p.getByRole('button',{name:'Back to settings',exact:true}).click();
     assert.equal(await p.getByText('Future reviews only; due dates unchanged.',{exact:true}).count(),0);
     assert.ok((await p.locator('#fly-retention').getAttribute('title')).includes('due dates unchanged'));
   }

   await p.getByRole('tab',{name:'progress',exact:true}).click();await p.getByRole('button',{name:'Recall curve',exact:true}).click();
   await p.locator('#curve-canvas').waitFor();
   assert.equal(await p.getByRole('tab',{name:'progress',exact:true}).getAttribute('aria-selected'),'true');
   assert.equal(await p.getByRole('tab',{name:'curve',exact:true}).count(),0);
   if(w===390){await p.getByRole('button',{name:'Back to progress',exact:true}).click();await p.getByRole('button',{name:'Recall curve',exact:true}).click();await p.locator('#curve-canvas').waitFor();assert.equal(await p.getByText('Available after learning steps.',{exact:true}).count(),0);assert.equal(await p.getByText('Simulation only; your schedule is unchanged.',{exact:true}).count(),0);assert.ok((await p.locator('#curve-target').getAttribute('title')).includes('actual review dates'));}
   await p.waitForFunction(()=>document.getElementById('curve-status').textContent.includes('Day 30'));
   assert.equal(await p.locator('#curve-play').innerText(),'Play');
   assert.equal(await p.locator('#curve-timeline').inputValue(),'1000');
   assert.equal(await p.locator('#hub-body').evaluate(el=>el.scrollWidth>el.clientWidth),false,'curve panel no horizontal overflow');
   if(w===320||w===390||w===1440){await p.screenshot({path:'screenshots/curve-'+w+'.png'});}
   await p.locator('#curve-timeline').fill('400');
   assert.equal(await p.locator('#curve-timeline').inputValue(),'400');
   assert.match(await p.locator('#curve-status').innerText(),/Day 12/);

   assert.equal(await p.locator('#curve-review-value').innerText(),Math.round(await p.evaluate(()=>curvePlayer.simulation.withReview(12)*100))+'%');
   assert.equal(await p.locator('#curve-no-review-value').innerText(),Math.round(await p.evaluate(()=>curvePlayer.simulation.noReview(12)*100))+'%');
   if(w===390){
     const before=await p.evaluate(()=>JSON.stringify({retention:state.retention,cards:state.cards,stored:localStorage.getItem('memocurve_data_v1')}));
     const model=await p.evaluate(()=>{
       const base=buildCurveSimulation(.9,365),high=buildCurveSimulation(.95,365);
       let c={srs:FlySchedule.newSchedule(new Date('2027-01-01T00:00:00Z'))};
       while(c.srs.card.state!==2)c.srs=FlySchedule.rate(c,3,new Date(c.srs.card.due),.9);
       const zero=Date.parse(c.srs.card.last_review);
       const expected=[];
       while(Date.parse(c.srs.card.due)-zero<=365*86400000){
         const d=new Date(c.srs.card.due);expected.push((d.getTime()-zero)/86400000);
         c.srs=FlySchedule.rate(c,3,d,.9);
       }
       return {actual:base.segments.slice(1).map(x=>x.day),expected,
         start:base.noReview(0),atStability:base.noReview(base.segments[0].stability),
         noReview:base.noReview(30),withReview:base.withReview(30),
         highCount:high.segments.length,baseCount:base.segments.length,
         jumps:base.segments.slice(1).every(s=>base.withReview(s.day)===1)};
     });
     assert.deepEqual(model.actual,model.expected,'simulated due days match actual scheduler');
     assert.equal(model.start,1);assert.ok(Math.abs(model.atStability-.9)<1e-8);
     assert.ok(model.noReview<model.withReview);assert.ok(model.highCount>model.baseCount);assert.ok(model.jumps);
     for(const horizon of ['7','90','365','30']){
       await p.locator('#curve-horizon').selectOption(horizon);
       assert.match(await p.locator('#curve-status').innerText(),new RegExp('Day '+horizon));
     }
     await p.locator('#curve-target').selectOption('0.95');
     assert.equal(await p.evaluate(()=>curvePlayer.simulation.target),.95);
     await p.locator('#curve-target').selectOption('0.9');
     assert.equal(await p.evaluate(()=>JSON.stringify({retention:state.retention,cards:state.cards,stored:localStorage.getItem('memocurve_data_v1')})),before,'simulation never changes actual study data');
     await p.locator('#curve-timeline').fill('400');
   }

   await p.locator('#curve-speed').selectOption('2');
   await p.locator('#curve-play').click();
   await p.waitForTimeout(420);
   await p.locator('#curve-play').click();
   const paused=Number(await p.locator('#curve-timeline').inputValue());
   assert.ok(paused>400 && paused<1000,'animation advances and pauses');
   await p.waitForTimeout(250);
   assert.equal(Number(await p.locator('#curve-timeline').inputValue()),paused);
   if(w===390){
     await p.setViewportSize({width:430,height:844});await p.waitForTimeout(300);
     assert.equal(Number(await p.locator('#curve-timeline').inputValue()),paused,'resize preserves timeline');
     await p.locator('#curve-play').click();await p.waitForFunction(()=>document.getElementById('curve-timeline').value==='1000'&&document.getElementById('curve-play').textContent==='Play',{},{timeout:6000});
     assert.equal(await p.locator('#curve-play').innerText(),'Play');
     await p.getByRole('button',{name:'Restart',exact:true}).click();await p.waitForTimeout(250);
     assert.ok(Number(await p.locator('#curve-timeline').inputValue())<200,'restart begins again');
   }

   await p.getByRole('tab',{name:'settings',exact:true}).click();
   assert.equal(await p.evaluate(()=>state.curveRaf===null&&curvePlayer.playing===false),true,'curve cancels after leaving');
   await p.locator('button[data-action="toggleTheme"]').click();
   if(w===390){await p.getByRole('tab',{name:'progress',exact:true}).click();await p.getByRole('button',{name:'Recall curve',exact:true}).click();await p.waitForFunction(()=>document.getElementById('curve-status').textContent.startsWith('Day'));await p.screenshot({path:'screenshots/curve-dark-430.png'});await p.getByRole('tab',{name:'settings',exact:true}).click();}
   assert.equal(await p.locator('html').evaluate(x=>x.classList.contains('dark')),true);
   await p.keyboard.press('Escape');await p.locator('#hub-overlay').waitFor({state:'hidden'});
   assert.equal(await p.locator('#card-q').inputValue(),'Draft '+w);
   assert.equal(await p.locator('#card-a').inputValue(),'Answer');
   await checkSize(p,w+' create');
   await c.close(); console.log('PASS viewport '+w+'x'+h+' | settings, curve, theme, draft');
 }
 const {p,c}=await open(390,844);
 await p.getByRole('button',{name:'CREATE',exact:true}).click();
 await p.locator('#card-q').fill('<img src=x onerror=alert(1)>');
 await p.locator('#card-a').fill('First line\nSecond line');
 await p.getByRole('button',{name:'SAVE',exact:true}).click();
 await p.locator('#new-stack-name').fill('Regression');
 await p.getByRole('button',{name:'create & save'}).click();
 await p.waitForTimeout(400);
 let data=await p.evaluate(()=>JSON.parse(localStorage.getItem('memocurve_data_v1')));
 assert.equal(data.cards.filter(x=>x.question.includes('onerror')).length,1);
 await p.getByRole('button',{name:'Library',exact:true}).click();
 await p.locator('#fly-library-search').fill('regression'); assert.equal(await p.locator('[data-stack-name]:visible').count(),1); await p.getByRole('button',{name:/^regression \d/}).click();
 assert.equal(await p.locator('#hub-body img').count(),0);
 await p.getByRole('button',{name:'Edit card'}).click();
 await p.locator('#edit-q').fill('Edited question');
 await p.locator('#edit-a').fill('Edited answer');
 await p.getByRole('button',{name:'save',exact:true}).click();await p.locator('#dialog-overlay').waitFor({state:'hidden'});
 assert.ok(await p.getByText('Edited question',{exact:true}).count());
 await p.getByRole('button',{name:'Delete card'}).click();await p.getByRole('button',{name:'Cancel',exact:true}).click();
 await p.locator('#dialog-overlay').waitFor({state:'hidden'});
 assert.ok(await p.getByText('Edited question',{exact:true}).count());
 await p.getByRole('button',{name:'Delete card'}).click();await p.getByRole('button',{name:'Delete',exact:true}).click();
 await p.locator('#dialog-overlay').waitFor({state:'hidden'});
 assert.equal(await p.getByText('Edited question',{exact:true}).count(),0);
 await p.getByRole('tab',{name:'settings',exact:true}).click();
 const download=p.waitForEvent('download');await p.getByRole('button',{name:'Download study backup'}).click();const backup=await download;assert.match(backup.suggestedFilename(),/^fly-backup-/);const backupPath=await backup.path();
 await p.keyboard.press('Escape');await p.locator('#hub-overlay').waitFor({state:'hidden'});
 await p.getByRole('button',{name:'back',exact:true}).click();
 await p.getByRole('button',{name:'REVISE',exact:true}).click();
 await p.getByRole('button',{name:/cognitive science/}).click();
 await p.locator('#revise-card').focus();await p.keyboard.press('Space');
 assert.equal(await p.locator('#revise-card').getAttribute('aria-pressed'),'true');
 const target=await p.evaluate(()=>({id:state.reviseQueue[state.reviseIndex].id,history:state.reviseQueue[state.reviseIndex].history,milestones:state.reviseQueue[state.reviseIndex].completedMilestones}));
 assert.equal(await p.locator('#review-grades button:enabled').count(),4);
 await p.screenshot({path:'screenshots/fsrs-review-390.png'});
 await p.evaluate(()=>{rateReview('3');rateReview('3')});await p.waitForTimeout(400);
 data=await p.evaluate(()=>JSON.parse(localStorage.getItem('memocurve_data_v1')));
 const rated=data.cards.find(x=>x.id===target.id);
 assert.deepEqual(rated.history,target.history,'legacy history untouched');assert.deepEqual(rated.completedMilestones,target.milestones,'legacy milestones untouched');
 assert.equal(rated.srs.reviews.length,1,'only one actual rating');assert.equal(rated.srs.reviews[0].rating,3);
 assert.ok(Date.parse(rated.srs.card.due)>Date.now());
 await p.getByRole('button',{name:'Settings',exact:true}).click();await p.getByRole('tab',{name:'settings',exact:true}).click();await p.locator('#fly-retention').selectOption('0.95');
 assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('memocurve_data_v1')).retentionTarget),0.95);
 const postRatingDownload=p.waitForEvent('download');await p.getByRole('button',{name:'Download study backup'}).click();const ratedBackupPath=await (await postRatingDownload).path();
 await p.keyboard.press('Escape');await p.locator('#hub-overlay').waitFor({state:'hidden'});

 await p.getByRole('button',{name:'Settings',exact:true}).click();
 await p.getByRole('tab',{name:'settings',exact:true}).click();
 await p.getByRole('button',{name:'Reset Data',exact:true}).click();
 await p.locator('#dialog-box').getByRole('button',{name:'Reset Data',exact:true}).click();
 await p.reload();await p.getByRole('button',{name:'CREATE',exact:true}).waitFor();
 data=await p.evaluate(()=>JSON.parse(localStorage.getItem('memocurve_data_v1')));
 assert.equal(data.cards.length,0);assert.equal(data.stacks.length,0);
 await p.getByRole('button',{name:'Settings',exact:true}).click();await p.getByRole('tab',{name:'settings',exact:true}).click();await p.locator('#fly-import-backup').setInputFiles(ratedBackupPath);await p.waitForTimeout(300);data=await p.evaluate(()=>JSON.parse(localStorage.getItem('memocurve_data_v1')));assert.ok(data.cards.length>0);assert.deepEqual(data.cards.find(x=>x.id===target.id).srs,rated.srs,'adaptive history survives backup import'); const count=data.cards.length;await p.locator('#fly-import-backup').setInputFiles(ratedBackupPath);await p.waitForTimeout(300);assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('memocurve_data_v1')).cards.length),count);
 await c.close();console.log('PASS create, escaped rendering, edit, delete confirmation, download, flashcard keyboard flip, review, persistent reset');
 // Exercise a new card through failed recall, same-day relearning and maturation with a controlled clock.
 const timed=await browser.newContext({viewport:{width:320,height:568},reducedMotion:'reduce'});
 const tp=await timed.newPage();
 tp.on('pageerror',e=>errors.push(e.message));
 const t0=new Date('2027-01-02T04:00:00Z');
 await tp.clock.setFixedTime(t0);await tp.goto(base);await tp.getByRole('button',{name:'CREATE',exact:true}).click();
 await tp.locator('#card-q').fill('Adaptive timing');await tp.locator('#card-a').fill('Actual graded recall');
 await tp.getByRole('button',{name:'SAVE',exact:true}).click();await tp.locator('#new-stack-name').fill('Adaptive tests');
 await tp.getByRole('button',{name:'create & save'}).click();await tp.waitForTimeout(400);
 await tp.getByRole('button',{name:'back',exact:true}).click();await tp.getByRole('button',{name:'REVISE',exact:true}).click();
 await tp.getByRole('button',{name:/^adaptive tests/}).click();
 assert.equal(await tp.locator('#review-grades button:disabled').count(),4,'ratings require reveal');
 await tp.locator('#revise-card').click();await tp.locator('[data-action=rateReview][data-arg="1"]').click();
 await tp.getByText('session complete',{exact:true}).waitFor();
 let timedCard=await tp.evaluate(()=>JSON.parse(localStorage.getItem('memocurve_data_v1')).cards.find(c=>c.question==='Adaptive timing'));
 assert.equal(Date.parse(timedCard.srs.card.due)-t0.getTime(),600000);
 assert.equal(timedCard.srs.reviews[0].rating,1);
 assert.equal(await tp.evaluate(()=>evaluateCard(state.cards.find(c=>c.question==='Adaptive timing')).status),'upcoming');
 // Set the device clock to the exact due time, then use normal navigation to review.
 await tp.clock.setFixedTime(new Date(timedCard.srs.card.due));
 await tp.getByRole('button',{name:'done',exact:true}).click();await tp.getByRole('button',{name:'REVISE',exact:true}).click();await tp.getByRole('button',{name:/^adaptive tests/}).click();
 await tp.locator('#revise-card').click();await tp.locator('[data-action=rateReview][data-arg="3"]').click();
 await tp.getByText('session complete',{exact:true}).waitFor();
 timedCard=await tp.evaluate(()=>JSON.parse(localStorage.getItem('memocurve_data_v1')).cards.find(c=>c.question==='Adaptive timing'));
 assert.equal(timedCard.srs.reviews.length,2);
 await tp.clock.setFixedTime(new Date(timedCard.srs.card.due));
 await tp.getByRole('button',{name:'done',exact:true}).click();await tp.getByRole('button',{name:'REVISE',exact:true}).click();await tp.getByRole('button',{name:/^adaptive tests/}).click();
 await tp.locator('#revise-card').click();await tp.locator('[data-action=rateReview][data-arg="3"]').click();
 await tp.getByText('session complete',{exact:true}).waitFor();
 timedCard=await tp.evaluate(()=>JSON.parse(localStorage.getItem('memocurve_data_v1')).cards.find(c=>c.question==='Adaptive timing'));
 assert.equal(timedCard.srs.card.state,2);assert.ok(timedCard.srs.card.scheduled_days>=1);
 assert.deepEqual(timedCard.srs.reviews.map(r=>r.rating),[1,3,3]);

 await tp.getByRole('button',{name:'Library',exact:true}).click();
 await tp.getByRole('button',{name:/^adaptive tests/}).click();
 await tp.getByRole('button',{name:'Recall forecast',exact:true}).click();
 await tp.locator('#fly-forecast-card').waitFor();
 assert.equal(await tp.locator('#fly-forecast-card').inputValue(),timedCard.id);
 assert.ok(await tp.locator('#fly-personal-forecast').evaluate(el=>el.getBoundingClientRect().top<document.querySelector('#curve-title').getBoundingClientRect().top));
 await tp.getByRole('button',{name:'Back to library',exact:true}).click();
 assert.equal(await tp.evaluate(()=>state.selectedStackId),timedCard.stackId);
 await tp.getByText('Adaptive timing',{exact:true}).waitFor();
 await tp.keyboard.press('Escape');await tp.locator('#hub-overlay').waitFor({state:'hidden'});

 await tp.getByRole('button',{name:'Settings',exact:true}).click();await tp.getByRole('tab',{name:'progress',exact:true}).click();await tp.getByRole('button',{name:'Recall curve',exact:true}).click();
 await tp.locator('#fly-forecast-card').waitFor();await tp.locator('#fly-personal-forecast').scrollIntoViewIfNeeded();
 assert.equal(await tp.locator('#fly-forecast-card').inputValue(),timedCard.id);assert.ok(await tp.getByText('Estimated recall now').isVisible());
 await tp.screenshot({path:'screenshots/fsrs-forecast-320.png'});
 await tp.getByRole('tab',{name:'settings',exact:true}).click();await tp.locator('#fly-retention').selectOption('0.95');
 await tp.reload();await tp.getByRole('button',{name:'CREATE',exact:true}).waitFor();
 assert.equal(await tp.evaluate(()=>state.retention),0.95);assert.deepEqual(await tp.evaluate(()=>state.cards.find(c=>c.question==='Adaptive timing').srs),timedCard.srs);
 await timed.close();console.log('PASS new card, 10-minute relearning, maturation, personal forecast, 95% persistence');

 const coverageCtx=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
 const cp=await coverageCtx.newPage();cp.on('pageerror',e=>errors.push(e.message));
 const ct=new Date('2027-01-02T06:00:00Z');
 await cp.clock.setFixedTime(ct);await cp.goto(base);await cp.getByRole('button',{name:'CREATE',exact:true}).waitFor();
 await cp.evaluate(()=>{
   const t=new Date(),yesterday=new Date(t.getTime()-86400000);
   state.stacks=[{id:'coverage_s1',name:'coverage one',createdAt:t.toISOString()},{id:'coverage_s2',name:'coverage two',createdAt:t.toISOString()}];
   state.cards=Array.from({length:5},(_,i)=>({
      id:'coverage_'+i,stackId:state.stacks[i%2].id,question:'Coverage '+i,answer:'Answer '+i,
      creationDate:t.toISOString(),completedMilestones:[],history:[],
      srs:i===4?FlySchedule.rate({srs:FlySchedule.newSchedule(yesterday)},4,yesterday):FlySchedule.newSchedule(t)
   }));
   markTouched();saveData();setView('home');
 });
 await cp.getByRole('button',{name:'REVISE',exact:true}).click();
 await cp.getByRole('button',{name:/Review all due 4/}).click();
 const firstId=await cp.evaluate(()=>state.reviseQueue[0].id);
 await cp.locator('#revise-card').click();await cp.locator('[data-action=rateReview][data-arg="1"]').click();
 await cp.waitForFunction(()=>state.reviseIndex===1);
 await cp.getByRole('button',{name:'stacks',exact:true}).click();
 await cp.clock.setFixedTime(new Date(ct.getTime()+600000));
 await cp.getByRole('button',{name:'back',exact:true}).click();
 await cp.getByRole('button',{name:'REVISE',exact:true}).click();
 await cp.getByRole('button',{name:/Review all due 4/}).click();
 const plan=await cp.evaluate(()=>state.reviseQueue.map(c=>c.id));
 assert.equal(plan.length,4);assert.equal(plan.at(-1),firstId);assert.equal(new Set(plan).size,4);
 for(let i=0;i<plan.length;i++){
   assert.equal(await cp.evaluate(()=>state.reviseQueue[state.reviseIndex].id),plan[i]);
   await cp.locator('#revise-card').click();
   await cp.locator('[data-action=rateReview][data-arg="'+(i===plan.length-1?'3':'4')+'"]').click();
   await cp.waitForFunction(n=>state.reviseIndex===n,i+1);
 }
 await cp.getByText('session complete',{exact:true}).waitFor();
 assert.ok(await cp.getByText(/4\/5 graded today/).isVisible());
 await cp.reload();await cp.getByRole('button',{name:'REVISE',exact:true}).click();
 await cp.getByRole('button',{name:/Full coverage 1 left/}).click();
 assert.equal(await cp.evaluate(()=>state.reviseQueue[0].id),'coverage_4');
 await cp.locator('#revise-card').click();
 const futureBefore=await cp.evaluate(()=>state.cards.find(c=>c.id==='coverage_4').srs.card.due);
 await cp.locator('[data-action=rateReview][data-arg="3"]').click();
 await cp.getByText('session complete',{exact:true}).waitFor();
 assert.ok(await cp.getByText(/5\/5 graded today/).isVisible());
 const result=await cp.evaluate(()=>({stats:reviewStats(),stored:JSON.parse(localStorage.getItem('memocurve_data_v1')).cards.find(c=>c.id==='coverage_4').srs}));
 assert.equal(result.stats.today,5);assert.equal(result.stats.todayCorrect,4);assert.equal(result.stats.weak,1);
 assert.equal(result.stats.coverageRemaining,0);assert.equal(result.stored.reviews.length,2);assert.notEqual(result.stored.card.due,futureBefore);
 await cp.getByRole('button',{name:'Settings',exact:true}).click();await cp.getByRole('tab',{name:'progress',exact:true}).click();
 await cp.getByText('4/5 correct on first recall today',{exact:true}).waitFor();
 await cp.getByText('5/5 overall · 5/5 today',{exact:true}).waitFor();
 await cp.getByText('Latest spaced recall',{exact:true}).waitFor();
 await cp.getByText(/1\/1 correct.*1\/5 tested/).waitFor();
 await cp.screenshot({path:'screenshots/coverage-progress-390.png'});
 assert.equal(await cp.locator('#hub-body').evaluate(el=>el.scrollWidth>el.clientWidth),false);
 await coverageCtx.close();console.log('PASS global due pass, weak card retry after untouched cards, future-card coverage, persistent coverage, honest first-attempt metrics');

 const pctx=await browser.newContext();
 await pctx.addInitScript(()=>{localStorage.setItem('memocurve_owner_v1','legacy-user');localStorage.setItem('memocurve_data_v1',JSON.stringify({stacks:[{id:'private',name:'Legacy private',createdAt:'2026-12-01'}],cards:[],userTouched:true}));});
 const q=await pctx.newPage();await q.goto(base);await q.getByRole('button',{name:'CREATE',exact:true}).waitFor();
 const privateState=await q.evaluate(()=>JSON.parse(localStorage.getItem('memocurve_stash_v1:legacy-user')));
 assert.equal(privateState.stacks[0].name,'Legacy private');
 assert.equal(await q.evaluate(()=>JSON.parse(localStorage.getItem('memocurve_data_v1')).stacks.some(x=>x.id==='private')),false);
 await q.evaluate(()=>{window.flyAuth={localOnly:true,phase:'ready',userId:'legacy-user',username:'test'};window.dispatchEvent(new Event('fly-auth'));});
 assert.equal(await q.evaluate(()=>state.stacks[0].name),'Legacy private');
 await q.evaluate(()=>{window.flyAuth={localOnly:true,phase:'signed_out'};window.dispatchEvent(new Event('fly-auth'));});
 assert.equal(await q.evaluate(()=>state.stacks.some(x=>x.id==='private')),false);
 await pctx.close(); console.log('PASS legacy data migration and signed-out isolation');
 // Synthetic JWTs and a locally fulfilled certificate endpoint: no real Google login or credentials.
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const jwk={...publicKey.export({format:'jwk'}),kid:'test-key',alg:'RS256',use:'sig'};
 const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 function token(overrides={}){const now=Math.floor(Date.now()/1000);const head=encode({alg:'RS256',kid:'test-key'}),body=encode({iss:'https://accounts.google.com',aud:'437007721003-i8csj3qirbjbgp7d0kjfiso3mevi70q2.apps.googleusercontent.com',sub:'synthetic',email:'synthetic@example.invalid',email_verified:true,nonce:'known-nonce',exp:now+600,...overrides});return head+'.'+body+'.'+sign('RSA-SHA256',Buffer.from(head+'.'+body),privateKey).toString('base64url')}
 for(const [label,jwt,returnedState,expected] of [
  ['valid',token(),'known-state','ready'],
  ['wrong state',token(),'wrong','signed_out'],
  ['wrong nonce',token({nonce:'wrong'}),'known-state','signed_out'],
  ['expired',token({exp:1}),'known-state','signed_out'],
  ['wrong audience',token({aud:'wrong'}),'known-state','signed_out'],
  ['tampered signature',token().replace(/\.[^.]+$/,'.AAAA'),'known-state','signed_out']
 ]){
  const ctx=await browser.newContext();await ctx.addInitScript(()=>{sessionStorage.setItem('fly_google_nonce','known-nonce');sessionStorage.setItem('fly_google_state','known-state');localStorage.setItem('fly_username_synthetic','synthetic');});
  const page=await ctx.newPage();await page.route('https://www.googleapis.com/oauth2/v3/certs',r=>r.fulfill({status:200,headers:{'access-control-allow-origin':'*'},contentType:'application/json',body:JSON.stringify({keys:[jwk]})}));
  await page.goto(base+'/#id_token='+encodeURIComponent(jwt)+'&state='+returnedState);
  await page.waitForFunction(()=>window.flyAuth.phase!=='loading');
  assert.equal(await page.evaluate(()=>window.flyAuth.phase),expected,label);
  assert.equal(await page.evaluate(()=>location.hash),'',label+' token removed from URL');
  assert.equal(await page.evaluate(()=>Boolean(localStorage.getItem('fly_google_id_token'))),expected==='ready',label+' token persistence');
  await ctx.close();console.log('PASS synthetic OAuth '+label);
 }
 assert.deepEqual(errors,[]);console.log('PASS no JavaScript or CSP errors');
} finally {await browser.close();await new Promise(r=>server.close(r))}


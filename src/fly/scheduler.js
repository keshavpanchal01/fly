// @ts-nocheck
// Fly's local FSRS-6 adapter. The official ts-fsrs library performs all memory calculations.
(function(root){
  'use strict';
  const lib=root.FSRS;
  if(!lib || !lib.fsrs || !lib.createEmptyCard) return;
  const dayMs=86400000;
  const allowedGrades=[1,2,3,4];
  const engines=new Map();
  const validModels=new WeakSet();
  const target=value=>Number(value)===0.95?0.95:0.90;
  function scheduler(retention){
    const r=target(retention);
    if(!engines.has(r)) engines.set(r,lib.fsrs({
      request_retention:r,maximum_interval:36500,enable_fuzz:false,
      enable_short_term:true,learning_steps:['10m','20m'],relearning_steps:['10m']
    }));
    return engines.get(r);
  }
  function date(value){
    if(typeof value!=='string'||!value)return null;
    if(/^\d{4}-\d{2}-\d{2}$/.test(value)){
      const [y,m,d]=value.split('-').map(Number);const parsed=new Date(y,m-1,d);
      if(parsed.getFullYear()!==y||parsed.getMonth()!==m-1||parsed.getDate()!==d)return null;
      return parsed;
    }
    const d=new Date(value);return Number.isFinite(d.getTime())?d:null;
  }
  const validNumber=(n,lo,hi)=>typeof n==='number'&&Number.isFinite(n)&&n>=lo&&n<=hi;
  const integer=(n,lo,hi)=>Number.isInteger(n)&&n>=lo&&n<=hi;
  function validSrs(s){
    if(!s||s.model!=='fsrs-6'||!s.card||!Array.isArray(s.reviews)||s.reviews.length>10000)return false;
    const c=s.card;
    return !!date(c.due)&&validNumber(c.stability,0,365000)&&validNumber(c.difficulty,0,10)&&
      integer(c.state,0,3)&&integer(c.reps,0,1000000)&&integer(c.lapses,0,1000000)&&
      integer(c.learning_steps,0,100)&&integer(c.elapsed_days,0,1000000)&&integer(c.scheduled_days,0,36500)&&
      (c.last_review==null||!!date(c.last_review))&&
      (c.state===0 ? c.reps===0 && c.last_review==null && c.stability===0 : !!date(c.last_review)&&c.reps>0&&c.stability>0&&c.difficulty>=1)&&
      s.reviews.every(r=>r&&allowedGrades.includes(r.rating)&&!!date(r.at)&&!!date(r.due)&&integer(r.priorState,0,3)&&
        (r.predictedRecall===null||validNumber(r.predictedRecall,0,1))&&
        (r.target===0.9||r.target===0.95));
  }
  function serialize(c){
    return {...c,due:new Date(c.due).toISOString(),...(c.last_review?{last_review:new Date(c.last_review).toISOString()}:{})};
  }
  function legacyDue(card,now){
    // Keep the earliest incomplete old milestone exactly; no historical grade is guessed.
    const creation=date(card.creationDate)||new Date(now);
    const done=new Set(Array.isArray(card.completedMilestones)?card.completedMilestones:[]);
    let milestone=[1,3,7,30].find(m=>!done.has(m));
    if(milestone===undefined){milestone=60;while(done.has(milestone))milestone+=30;}
    const due=new Date(creation);due.setDate(due.getDate()+milestone);
    return due;
  }
  function newSchedule(now=new Date()){
    return {model:'fsrs-6',card:serialize(lib.createEmptyCard(now)),reviews:[]};
  }
  function model(card,now=new Date()){
    if(card.srs!=null){
      if(!validModels.has(card.srs)){if(!validSrs(card.srs))throw Error('Invalid stored adaptive review state');validModels.add(card.srs);}
      return card.srs;
    }
    return newSchedule(legacyDue(card,now));
  }
  function due(card,now=new Date()){return date(model(card,now).card.due);}
  function recall(card,now=new Date(),retention=0.9){
    const s=model(card,now);
    if(s.card.state===0||!s.card.last_review)return null;
    const p=scheduler(retention).get_retrievability(s.card,now,false);
    return Number.isFinite(p)?Math.max(0,Math.min(1,p)):null;
  }
  function preview(card,now=new Date(),retention=0.9){
    const s=model(card,now);
    const outcomes=scheduler(retention).repeat(s.card,now);
    return Object.fromEntries(allowedGrades.map(grade=>[grade,serialize(outcomes[grade].card)]));
  }
  function rate(card,grade,now=new Date(),retention=0.9){
    if(!allowedGrades.includes(grade))throw Error('Invalid recall grade');
    const s=model(card,now);
    if(s.reviews.length>=10000)throw Error('Review log limit reached; export your backup');
    if(s.card.last_review && now.getTime()<date(s.card.last_review).getTime())throw Error('Device time precedes last review');
    const p=recall(card,now,retention);
    const result=scheduler(retention).next(s.card,now,grade);
    const next=serialize(result.card);
    const entry={rating:grade,at:now.toISOString(),due:next.due,priorState:s.card.state,predictedRecall:p,target:target(retention)};
    const out={model:'fsrs-6',card:next,reviews:[...s.reviews,entry]};
    if(!validSrs(out))throw Error('Invalid generated schedule');
    validModels.add(out);return out;
  }
  // Keep the real event log across stale edits or divergent tabs. Replay only
  // when histories diverge; do not change original timestamps or ratings.
  function merge(a,b){
    if(!a)return b;
    if(!b)return a;
    if(!validSrs(a)||!validSrs(b))throw Error('Invalid adaptive review state');
    const key=r=>[r.at,r.rating,r.target,r.due].join('|');
    const am=new Set(a.reviews.map(key)), bm=new Set(b.reviews.map(key));
    if([...am].every(k=>bm.has(k))) return b;
    if([...bm].every(k=>am.has(k))) return a;
    const byKey=new Map([...a.reviews,...b.reviews].map(r=>[key(r),r]));
    const reviews=[...byKey.values()].sort((x,y)=>Date.parse(x.at)-Date.parse(y.at)||key(x).localeCompare(key(y)));
    if(reviews.length>10000)throw Error('Review log limit reached');
    let card=lib.createEmptyCard(new Date(reviews[0].at));
    for(const r of reviews) card=scheduler(r.target).next(card,new Date(r.at),r.rating).card;
    const out={model:'fsrs-6',card:serialize(card),reviews};
    if(!validSrs(out))throw Error('Invalid merged schedule');
    return out;
  }
  // Continuous interpolation for visualization only, using the actual scheduler's model.
  function curveProbability(stability,elapsedDays,retention=0.9){
    return Math.max(0,Math.min(1,scheduler(retention).forgetting_curve(Math.max(0,elapsedDays),stability)));
  }
  function forecast(card,now=new Date(),retention=0.9){
    const s=model(card,now);
    if(s.card.state!==2||!s.card.last_review)return null;
    const elapsed=Math.max(0,(now.getTime()-date(s.card.last_review).getTime())/dayMs);
    const dueDays=Math.max(0,(date(s.card.due).getTime()-date(s.card.last_review).getTime())/dayMs);
    const horizon=Math.max(1,elapsed+1,dueDays*1.2);
    const points=Array.from({length:61},(_,i)=>{
      const x=i/60;return [x,curveProbability(s.card.stability,x*horizon,retention)];
    });
    return {points,elapsed,dueDays,horizon,predicted:recall(card,now,retention),due:s.card.due};
  }
  function interval(due,now=new Date()){
    const ms=Math.max(0,date(due).getTime()-now.getTime());
    if(ms<60000)return 'Now';
    if(ms<3600000)return Math.max(1,Math.round(ms/60000))+'m';
    if(ms<dayMs)return Math.max(1,Math.round(ms/3600000))+'h';
    return Math.max(1,Math.round(ms/dayMs))+'d';
  }

  const dayKey=d=>new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime();
  // Distinct-card coverage is derived from genuine timestamped review events.
  // Legacy milestones are retained, but never treated as evidence of graded recall.
  function reviewInfo(card,now=new Date(),retention=0.9){
    try{
      const s=model(card,now),dueAt=date(s.card.due),today=dayKey(now);
      const reviews=s.reviews.map(r=>({r,at:date(r.at)})).sort((a,b)=>a.at-b.at);
      const last=reviews[reviews.length-1],lastAt=last?.at??null;
      if((lastAt&&lastAt>now)||(s.card.last_review&&date(s.card.last_review)>now))throw Error('Review time in future');
      const todayReviews=reviews.filter(x=>dayKey(x.at)===today);
      const firstToday=todayReviews[0]?.r??null;
      const lastSpaced=reviews.findLast(x=>x.r.priorState===2&&typeof x.r.predictedRecall==='number')?.r??null;
      const probability=recall(card,now,retention);
      const weak=!!last&&(s.card.state===1||s.card.state===3||last.r.rating<=2||!!firstToday&&firstToday.rating<=2);
      return {card,dueAt,due:dueAt<=now,ungraded:!last,reviewedToday:todayReviews.length>0,
        firstToday,lastSpaced,lastAt,weak,probability,invalid:false};
    }catch(_){return {card,invalid:true,due:false,ungraded:true,reviewedToday:false,weak:false,firstToday:null,lastSpaced:null};}
  }

  // FSRS determines *when* a card is due. This policy determines *which* due card
  // is shown next. One unique card per pass; same-day repeats follow new first
  // attempts. Older due days win before weak/low-recall tie-breaks to prevent
  // starvation. A full coverage check is optional, oldest first, once per day.
  function reviewPlan(cards,now=new Date(),retention=0.9,mode='due'){
    const unique=new Map(cards.map(c=>[c.id,c]));
    const rows=[...unique.values()].map(c=>reviewInfo(c,now,retention));
    const valid=rows.filter(x=>!x.invalid);
    const remaining=valid.filter(x=>mode==='coverage'?!x.reviewedToday:x.due);
    const cmp=(a,b)=>{
      if(a.reviewedToday!==b.reviewedToday)return Number(a.reviewedToday)-Number(b.reviewedToday);
      if(mode==='coverage'){
        if(a.ungraded!==b.ungraded)return Number(b.ungraded)-Number(a.ungraded);
        const byAge=(a.lastAt?dayKey(a.lastAt):0)-(b.lastAt?dayKey(b.lastAt):0);
        if(byAge)return byAge;
      }else{
        const byDueDay=dayKey(a.dueAt)-dayKey(b.dueAt);
        if(byDueDay)return byDueDay;
        if(a.ungraded!==b.ungraded)return Number(b.ungraded)-Number(a.ungraded);
      }
      if(a.weak!==b.weak)return Number(b.weak)-Number(a.weak);
      const byRisk=(a.probability??0)-(b.probability??0);
      if(byRisk)return byRisk;
      return a.dueAt-b.dueAt||String(a.card.id).localeCompare(String(b.card.id));
    };
    remaining.sort(cmp);
    const spaced=valid.filter(x=>x.lastSpaced),firsts=valid.filter(x=>x.firstToday);
    return {queue:remaining.map(x=>x.card),total:rows.length,valid:valid.length,invalid:rows.length-valid.length,
      ungraded:valid.filter(x=>x.ungraded).length,weak:valid.filter(x=>x.weak).length,
      due:valid.filter(x=>x.due).length,today:firsts.length,coverageRemaining:valid.length-firsts.length,
      todayCorrect:firsts.filter(x=>x.firstToday.rating>1).length,
      spacedCount:spaced.length,spacedCorrect:spaced.filter(x=>x.lastSpaced.rating>1).length,
      spacedPredicted:spaced.reduce((n,x)=>n+x.lastSpaced.predictedRecall,0)};
  }

  root.FlySchedule={modelVersion:'FSRS-6',target,date,validSrs,newSchedule,legacyDue,due,recall,preview,rate,merge,forecast,curveProbability,interval,reviewInfo,reviewPlan};
})(globalThis);

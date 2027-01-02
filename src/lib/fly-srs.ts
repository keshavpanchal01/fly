import { createEmptyCard, fsrs, type Grade } from "ts-fsrs";

type AdaptiveCard = {
  due: string; last_review?: string; stability: number; difficulty: number;
  elapsed_days: number; scheduled_days: number; learning_steps: number;
  reps: number; lapses: number; state: number;
};
type AdaptiveReview = {
  rating: number; at: string; due: string; priorState: number;
  predictedRecall: number | null; target: 0.9 | 0.95;
};
export type AdaptiveSchedule = { model: "fsrs-6"; card: AdaptiveCard; reviews: AdaptiveReview[] };

function validIso(value: unknown): value is string {
  return typeof value === "string" && value.length <= 40 && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}
function numeric(value: unknown, min: number, max: number, integer = false): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value));
}
export function cleanAdaptiveSchedule(value: unknown): AdaptiveSchedule | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string,unknown>;
  if (v.model !== "fsrs-6" || !v.card || typeof v.card !== "object" || !Array.isArray(v.reviews) || v.reviews.length > 10000) return null;
  const c = v.card as Record<string,unknown>;
  if (!validIso(c.due) || !numeric(c.stability,0,365000) || !numeric(c.difficulty,0,10) ||
      !numeric(c.state,0,3,true) || !numeric(c.reps,0,1000000,true) || !numeric(c.lapses,0,1000000,true) ||
      !numeric(c.learning_steps,0,100,true) || !numeric(c.elapsed_days,0,1000000,true) || !numeric(c.scheduled_days,0,36500,true)) return null;
  const lastReview = c.last_review;
  if (c.state === 0 ? c.reps !== 0 || lastReview != null || c.stability !== 0 : !validIso(lastReview) || !c.reps || !c.stability || c.difficulty < 1) return null;
  const card: AdaptiveCard = {due:c.due,stability:c.stability,difficulty:c.difficulty,state:c.state,reps:c.reps,lapses:c.lapses,learning_steps:c.learning_steps,elapsed_days:c.elapsed_days,scheduled_days:c.scheduled_days,...(validIso(lastReview)?{last_review:lastReview}:{})};
  const reviews: AdaptiveReview[] = [];
  for (const item of v.reviews) {
    if (!item || typeof item !== "object") return null;
    const r = item as Record<string,unknown>;
    if (!numeric(r.rating,1,4,true) || !validIso(r.at) || !validIso(r.due) || !numeric(r.priorState,0,3,true) ||
        !(r.predictedRecall===null || numeric(r.predictedRecall,0,1)) || (r.target!==0.9 && r.target!==0.95)) return null;
    reviews.push({rating:r.rating,at:r.at,due:r.due,priorState:r.priorState,predictedRecall:r.predictedRecall,target:r.target});
  }
  return {model:"fsrs-6",card,reviews};
}

// A stale client or a concurrent review cannot silently erase the adaptive log.
export function mergeAdaptiveSchedules(a?: AdaptiveSchedule,b?: AdaptiveSchedule): AdaptiveSchedule | undefined {
  if(!a)return b;
  if(!b)return a;
  const key=(r:AdaptiveReview)=>[r.at,r.rating,r.target,r.due].join("|");
  const am=new Set(a.reviews.map(key)), bm=new Set(b.reviews.map(key));
  if([...am].every(k=>bm.has(k)))return b;
  if([...bm].every(k=>am.has(k)))return a;
  const reviews=[...new Map([...a.reviews,...b.reviews].map(r=>[key(r),r])).values()].sort((x,y)=>Date.parse(x.at)-Date.parse(y.at)||key(x).localeCompare(key(y)));
  if(reviews.length>10000)throw Error("Review log limit reached");
  const engines=new Map<number,ReturnType<typeof fsrs>>();
  let card=createEmptyCard(new Date(reviews[0].at));
  for(const r of reviews){
    if(!engines.has(r.target))engines.set(r.target,fsrs({request_retention:r.target,maximum_interval:36500,enable_fuzz:false,enable_short_term:true,learning_steps:["10m","20m"],relearning_steps:["10m"]}));
    card=engines.get(r.target)!.next(card,new Date(r.at),r.rating as Grade).card;
  }
  const cleaned=cleanAdaptiveSchedule({model:"fsrs-6",card:JSON.parse(JSON.stringify(card)),reviews});
  if(!cleaned)throw Error("Invalid merged adaptive schedule");
  return cleaned;
}

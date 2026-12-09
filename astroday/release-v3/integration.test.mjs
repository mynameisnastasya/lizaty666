import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import * as editorial from "./forecast-render-contract-v4.mjs";
import {trialDecision} from "./daily-trial-contract.mjs";
import * as period from "./paid-period-contract.mjs";
import * as batch from "./batch-executor.mjs";
import * as delivery from "./telegram-delivery-contract.mjs";
const f=JSON.parse(await readFile(new URL("./forecast-render-v4-fixture.json",import.meta.url),"utf8"));
const p=editorial.prepare(f.input);
const day=p.date, next=period.addDays(day,1);
const profile={ownerId:"synthetic-account",chatId:123,identityVerified:true,telegramLinked:true,deliveryEnabled:true,deliveryTime:"09:00",timezone:p.timezone};
const appUrl="https://lizty666-stage.up.railway.app/app";
function result(days){return {status:"completed",model:"mock-only",output:[{content:[{type:"output_text",text:JSON.stringify({days})}]}]}}
const asRow=(view)=>({...view,ownerId:profile.ownerId,contentVersion:"fixture-v4",status:"ready"});
const dayJob={id:"fixture_job_01",mode:"batch",model:"gpt-6.1-terra",dates:[day],outputTokens:8000,profileRevision:p.profileRevision};
const today=day;
const planArgs={today,periodStart:today,periodEndExclusive:period.addDays(today,30),verifiedPayment:true,profileRevision:p.profileRevision,approvedModels:["gpt-6.1-terra"],approvedModel:"gpt-6.1-terra",maxReservedUsd:2,requestId:"synthetic_order_01",factEstimates:Object.fromEntries(Array.from({length:30},(_,i)=>[period.addDays(today,i),{complete:true,inputTokens:3000,outputTokens:5000}]))};
test("verified trial, one day and return saved",()=>{
  const a={identityVerified:true,profileValid:true,today,requestedDate:today};
  assert.equal(trialDecision(a).action,"reserve_once");
  assert.equal(trialDecision({...a,existing:{state:"ready",date:today}}).action,"return_saved");
  assert.equal(trialDecision({...a,requestedDate:next,existing:{state:"ready",date:today}}).action,"paywall");
  assert.equal(trialDecision({...a,requestedDate:next,paidCoversDate:true}).action,"paid");
});
test("paid period covers exactly thirty days; ready trial reused",()=>{
  const plan=period.plan({...planArgs,readyDates:[today]});
  assert.equal(plan.jobs.flatMap(x=>x.dates).length,29);
  assert.equal(plan.saved[0],today);
  assert.ok(plan.jobs.every(x=>x.dates.length<=5));
  assert.ok(plan.reservedUsd<=planArgs.maxReservedUsd);
  assert.throws(()=>period.plan({...planArgs,verifiedPayment:false}),/unverified_period/);
});
test("actual v4 schema is nested in batch request, no identity or raw birth fields",()=>{
  const req=period.requestBody(dayJob,[p],editorial);
  assert.equal(req.text.format.strict,true);
  assert.equal(req.text.format.schema.properties.days.items.properties.forecast,editorial.schema);
  const input=JSON.parse(req.input);
  assert.equal(input[0].date,day);
  assert.ok(!("profileRevision" in input[0]));
  assert.ok(!("ownerId" in input[0]));
  assert.equal(req.store,false);
  const line=JSON.parse(period.batchJSONL([dayJob],{[dayJob.id]:[p]},editorial));
  assert.equal(line.url,"/v1/responses");
});
test("actual V4 render through paid batch response, same exact app and Telegram text",()=>{
  const response=result([{date:day,forecast:f.reply}]);
  const q=period.batchResult(dayJob,{custom_id:dayJob.id,response:{status_code:200,body:response}},[p],editorial);
  assert.equal(q.ready.length,1);
  assert.equal(q.retry.length,0);
  const view=q.ready[0].view;
  assert.deepEqual(view,editorial.render(p,f.reply));
  const messages=delivery.buildMessages({profile,forecast:asRow(view),appUrl});
  assert.equal(messages.map(x=>x.payload.text).join(""),view.plain);
  assert.ok(messages.every(x=>x.payload.text.length<=3900));
  assert.equal(messages.filter(x=>x.payload.reply_markup).length,1);
});
test("duplicate dates, missing aspects and incomplete result cannot become ready",()=>{
  assert.throws(()=>period.collect(dayJob,result([{date:day,forecast:f.reply},{date:day,forecast:f.reply}]),[p],editorial),/duplicate/);
  assert.equal(period.collect(dayJob,result([{date:day,forecast:{...f.reply,events:[]}}]),[p],editorial).ready.length,0);
  assert.throws(()=>period.collect(dayJob,{status:"incomplete"},[p],editorial),/incomplete/);
});
test("batch prior episode focus must not repeat on another day",()=>{
  const prior=editorial.render(p,f.reply).focusHistory.map(x=>({...x,date:period.addDays(day,-1)}));
  const q=period.collect(dayJob,result([{date:day,forecast:f.reply}]),[p],editorial,prior);
  assert.equal(q.ready.length,0);
  assert.equal(q.retry[0].reason,"repeated_period_focus");
});
test("actual delivery state checks; trial immediate; paid not early",()=>{
  const forecast=asRow(editorial.render(p,f.reply));
  const now=Date.parse(day+"T00:00:00Z");
  const a={profile,forecast,now,access:{trialDate:day,trialReady:true}};
  assert.equal(delivery.deliveryDecision(a).action,"enqueue");
  assert.equal(delivery.deliveryDecision({...a,profile:{...profile,deliveryEnabled:false}}).action,"skip");
  assert.equal(delivery.deliveryDecision({...a,existing:{status:"sent"}}).reason,"already_sent");
  assert.equal(delivery.deliveryDecision({...a,existing:{status:"blocked"}}).reason,"bot_blocked");
  assert.equal(delivery.deliveryDecision({...a,access:{date:day,paidCoversDate:true}}).reason,"not_due");
  assert.throws(()=>delivery.buildMessages({profile,forecast:{...forecast,ownerId:"different"},appUrl}),/delivery_not_authorized/);
});
test("executor imports real batch contract and refuses ambiguous second submission",async()=>{
  let state={id:"synthetic_run_01",state:"file_ready",fileId:"file-qa",jobs:[dayJob]};
  const store={async cas(id,from,to,patch){if(id!==state.id||state.state!==from)return false;state={...state,...patch,state:to};return true}};
  let calls=0;
  const client={async create(){calls++;return {id:"batch_qa",status:"validating"}},async poll(){return {id:"batch_qa",status:"completed",output_file_id:"file-out"}},async content(){return JSON.stringify({custom_id:dayJob.id,response:{status_code:200,body:result([{date:day,forecast:f.reply}])}})}};
  const old=state;
  await Promise.all([batch.step(old,{store,client}),batch.step(old,{store,client})]);
  assert.equal(calls,1);
  await batch.step(state,{store,client});
  let accepted;
  await batch.step(state,{store,client,importResults:async(r,rows)=>{accepted=period.batchResult(rows[0].job,rows[0].line,[p],editorial);await store.cas(r.id,"terminal","imported",{})}});
  assert.equal(state.state,"imported");
  assert.equal(accepted.ready.length,1);
  assert.equal(batch.nextAction({...state,state:"creating"}),"reconcile");
});

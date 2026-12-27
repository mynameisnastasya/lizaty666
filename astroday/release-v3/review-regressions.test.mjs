import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import * as v4 from "./forecast-render-contract-v4.mjs";
import {editorialConfig} from "./editorial-config.mjs";
import {trialDecision} from "./daily-trial-contract.mjs";
import {reconcile,cleanupImported,makeClient,step,classify} from "./batch-executor.mjs";
const f=JSON.parse(await readFile(new URL("./forecast-render-v4-fixture.json",import.meta.url),"utf8"));
const p=v4.prepare(f.input);
const age="2026-12-01T00:00:00Z",now=Date.parse(age)+720000;
const run={id:"test_run_01",state:"creating",updatedAt:age,fileId:"file-qa"};
const item={id:"batch_qa",endpoint:"/v1/responses",input_file_id:"file-qa",status:"in_progress",metadata:{astroday_run:run.id}};
test("model and key required, no implicit model",async()=>{
 assert.throws(()=>editorialConfig({OPENAI_API_KEY:"mock"}),/MODEL/);
 assert.throws(()=>editorialConfig({OPENAI_EDITORIAL_MODEL:"mock"}),/KEY/);
 assert.equal(editorialConfig({OPENAI_API_KEY:"mock",OPENAI_EDITORIAL_MODEL:"test-only"}).model,"test-only");
 await assert.rejects(v4.generate(p,{apiKey:"mock",signal:AbortSignal.timeout(1000),fetchImpl:()=>{throw Error("must_not_call")}}),/config/);
});
test("artifact detection whole case-sensitive words",()=>{
 assert.doesNotThrow(()=>v4.validate(p,{...f.reply,headline:"Finance и Nancy"}));
 assert.throws(()=>v4.validate(p,{...f.reply,headline:"NaN в тексте"}),/invalid_copy/);
 assert.throws(()=>v4.validate(p,{...f.reply,headline:"undefined в тексте"}),/invalid_copy/);
});
test("VOC ignores adjacent days but does not pretend absence when all invalid",()=>{
 const outside={startUtc:"2026-12-01T03:00:00Z",endUtc:"2026-12-01T04:00:00Z"};
 const q=v4.prepare({...f.input,voc:{status:"present",intervals:[outside,...f.input.voc.intervals]}});
 assert.equal(q.intervals.length,1);
 assert.equal(q.voc,"present");
 const missing=v4.prepare({...f.input,voc:{status:"present",intervals:[outside]}});
 assert.equal(missing.voc,"unavailable");assert.equal(missing.complete,false);
});
test("strict prompt matches forbidden numerical times",()=>{
 assert.match(v4.prompt,/15:00/);
 assert.throws(()=>v4.validate(p,{...f.reply,headline:"Созвонись до 15:00"}),/invalid_copy/);
 const s=("🌙"+"а".repeat(63)+"\n\n").repeat(50);
 const parts=v4.split(s,64);assert.equal(parts.join(""),s);assert.ok(parts.every(x=>x.length<=64&&!/[\uD800-\uDBFF]$/.test(x)));
});
test("trial rejects missing identity, joins in progress, retry only today, paid precedence",()=>{
 const a={identityVerified:true,profileValid:true,today:"2026-12-01",requestedDate:"2026-12-01"};
 assert.equal(trialDecision({...a,identityVerified:false}).action,"reject");
 assert.equal(trialDecision({...a,existing:{state:"generating",date:a.today}}).action,"join_existing");
 assert.equal(trialDecision({...a,existing:{state:"failed",date:a.today}}).action,"reserve_retry");
 assert.equal(trialDecision({...a,requestedDate:"2026-12-02",existing:{state:"failed",date:a.today}}).action,"paywall");
 assert.equal(trialDecision({...a,paidCoversDate:true}).action,"paid");
});
test("reconcile finds unique matching batch on second page",async()=>{
 let adopted=0;const client={async listBatches(cursor){return cursor?{data:[item],has_more:false}:{data:[{id:"batch_other"}],has_more:true,last_id:"batch_other"}}};
 const store={async adoptBatch(id,batch,file,status){adopted++;assert.deepEqual([id,batch,file,status],[run.id,item.id,run.fileId,item.status]);return true}};
 assert.equal((await reconcile(run,{store,client,now})).action,"recovered_batch");assert.equal(adopted,1);
});
test("no provider match or ambiguous duplicates cannot release reservation",async()=>{
 const store={releaseUnsubmitted(){throw Error("unsafe")},adoptBatch(){throw Error("unsafe")}};
 for(const data of [[],[item,item],[{...item,input_file_id:"file-other"}]]){
 const q=await reconcile(run,{store,client:{listBatches:async()=>({data,has_more:false})},now});
 assert.equal(q.action,"manual_review");
 }
});
test("stale upload only can release, recent upload cannot",async()=>{
 let n=0;const store={releaseUnsubmitted:async()=>{n++;return true}};
 assert.equal((await reconcile({...run,state:"uploading",fileId:null},{store,now:Date.parse(age)})).action,"reconcile_wait");
 assert.equal((await reconcile({...run,state:"uploading",fileId:null},{store,now})).action,"released_unsubmitted");assert.equal(n,1);
});
test("cleanup only after settled import and retries without regeneration",async()=>{
 const ids=[];const client={removeFile:async id=>ids.push(id)};const store={markCleaned:async()=>true};
 assert.equal((await cleanupImported({...run,state:"terminal",settledAt:age},{store,client})).action,"skip");
 assert.equal((await cleanupImported({...run,state:"imported",settledAt:age,outputId:"file-out",errorId:"file-err"},{store,client})).action,"cleaned");
 assert.deepEqual(ids,["file-qa","file-out","file-err"]);
 assert.equal((await cleanupImported({...run,state:"imported",settledAt:age},{store,client:{removeFile:async()=>{throw Error("network")}}})).action,"cleanup_retry");
});
test("batch transport actual request shape and quota classification",async()=>{
 const calls=[];const client=makeClient({apiKey:"mock",multipartFactory:(data,filename)=>({data,filename}),fetchImpl:async(url,opt)=>{calls.push({url,opt});return {ok:true,json:async()=>url.endsWith("/files")?{id:"file-qa"}:{id:"batch_qa",status:"validating"}}}});
 const file=await client.upload("{}\n",run.id);await client.create(file,run.id);
 assert.equal(calls[0].opt.body.filename,"astroday-test_run_01.jsonl");
 assert.equal(JSON.parse(calls[1].opt.body).metadata.astroday_run,run.id);
 assert.equal(classify(429,"insufficient_quota"),"blocked_config");assert.equal(classify(429,"rate_limit_exceeded"),"retry_later");
});

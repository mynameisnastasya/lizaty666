// Candidate, not live. Trusted server only: payment verification, approved model list, actual token estimates, DB leases and budget reservation, response persistence, Batch upload/poll and cancellation remain caller responsibilities. Never send personal identifiers to OpenAI. Review all days against same-account accepted focus history in a serialized commit.
const prices={"gpt-6.2-astra":[8,40],"gpt-6.2-sol":[2,10],"gpt-6.1-terra":[1,5],"gpt-6-luna":[0.1,0.5]};
const policy={"version":"astroday.period.v1","primary":"gpt-6.1-terra","fallback":"gpt-6.2-sol","benchmark":"gpt-6.2-astra","experimental":"gpt-6-luna","maxDaysPerRequest":5,"maxOutputTokens":48000,"urgentDays":2,"planningHorizonDays":366};
export function validDate(d){return typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+"T00:00:00Z"))&&new Date(d+"T00:00:00Z").toISOString().slice(0,10)===d}

export function addDays(d,n){if(!validDate(d)||!Number.isInteger(n))throw Error("bad_date");return new Date(Date.parse(d+"T00:00:00Z")+n*86400000).toISOString().slice(0,10)}

export function quote(model,mode,input,output){if(!Object.hasOwn(prices,model)||!["standard","batch"].includes(mode)||![input,output].every(x=>Number.isSafeInteger(x)&&x>=0))throw Error("bad_quote");const rate=prices[model],factor=mode==="batch"?.5:1;return (input*rate[0]+output*rate[1])*factor/1e6}

export function plan({today,periodStart,periodEndExclusive,verifiedPayment,profileRevision,readyDates=[],activeDates=[],factEstimates={},approvedModels=[],maxReservedUsd,requestId,approvedModel=policy.primary,scheduledDueByDate={}}){
 if(!verifiedPayment||![today,periodStart,periodEndExclusive].every(validDate)||typeof profileRevision!=="string"||!profileRevision||!/^[a-zA-Z0-9_-]{8,80}$/.test(requestId??""))throw Error("unverified_period");
 if(!approvedModels.includes(approvedModel)||!Object.hasOwn(prices,approvedModel))throw Error("model_not_approved");
 if(!Number.isFinite(maxReservedUsd)||maxReservedUsd<=0)throw Error("missing_budget");
 const length=(Date.parse(periodEndExclusive)-Date.parse(periodStart))/86400000;if(length<1||length>policy.planningHorizonDays)throw Error("period_length_review");
 const start=today>periodStart?today:periodStart;const pending=[],waiting=[],saved=[],past=[],blocked=[],jobs=[];
 for(let d=periodStart;d<periodEndExclusive;d=addDays(d,1)){if(readyDates.includes(d)){saved.push(d);continue}if(d<start){past.push(d);continue}if(activeDates.includes(d)){waiting.push(d);continue}
 const f=factEstimates[d];if(!f||f.complete!==true||!Number.isSafeInteger(f.inputTokens)||f.inputTokens<1||!Number.isSafeInteger(f.outputTokens)||f.outputTokens<1||f.outputTokens>policy.maxOutputTokens){blocked.push({date:d,reason:"incomplete_or_oversize_facts"});continue}
 // Conservative local calendar guard: today and tomorrow are synchronous, as are earlier explicit deadlines.
 const urgent=d<addDays(today,policy.urgentDays)||scheduledDueByDate[d]==="urgent";pending.push({date:d,mode:urgent?"standard":"batch",...{inputTokens:f.inputTokens,outputTokens:f.outputTokens}})}
 let reserved=0,group=[];
 function close(){if(!group.length)return;const mode=group[0].mode,dates=group.map(f=>f.date);const inputTokens=group.reduce((s,x)=>s+x.inputTokens,0)+2000,outputTokens=group.reduce((s,x)=>s+x.outputTokens,0);const cost=quote(approvedModel,mode,inputTokens,outputTokens);if(reserved+cost>maxReservedUsd+1e-9){for(const date of dates)blocked.push({date,reason:"budget_wait"})}else{reserved+=cost;jobs.push({id:requestId+"_"+dates[0]+"_"+dates.at(-1),dates,mode,model:approvedModel,inputTokens,outputTokens,reservedUsd:cost,profileRevision})}group=[]}
 for(const f of pending){if(group.length&&(group[0].mode!==f.mode||group.length>=policy.maxDaysPerRequest||group.at(-1).date!==addDays(f.date,-1)||group.reduce((s,x)=>s+x.outputTokens,0)+f.outputTokens>policy.maxOutputTokens))close();group.push(f);if(f.mode==="standard")close()}close();
 return {jobs,saved,waiting,past,blocked,reservedUsd:reserved,periodStart,periodEndExclusive}
}

export function requestBody(job,packets,{prompt,schema}){
 if(!job||!Object.hasOwn(prices,job.model)||!Array.isArray(job.dates)||job.dates.length<1||job.dates.length>policy.maxDaysPerRequest||new Set(job.dates).size!==job.dates.length||!Number.isInteger(job.outputTokens)||job.outputTokens<1||job.outputTokens>policy.maxOutputTokens||!schema||typeof prompt!=="string")throw Error("bad_job");
 const by=new Map(packets.map(p=>[p.date,p]));if(by.size!==packets.length||by.size!==job.dates.length)throw Error("packet_count");
 const days=job.dates.map(date=>{const p=by.get(date);if(!p||p.complete!==true||p.profileRevision!==job.profileRevision||p.schemaVersion!=="astroday.daily.v4")throw Error("packet_mismatch");return {date,houseKnown:p.houseKnown,lunar:p.lunar,daily:p.daily,long:p.long,events:p.events,wealth:p.wealth,voc:p.voc,history:p.history}});
 const entry={type:"object",additionalProperties:false,required:["date","forecast"],properties:{date:{type:"string"},forecast:schema}};
 return {model:job.model,store:false,reasoning:{effort:"low"},instructions:prompt+"\nВерни каждый переданный день ровно один раз, по порядку дат. Не переноси факты между днями. Внутри пакета используй разные смысловые фокусы одного historyKey; учитывай прошлые фокусы. Не сокращай или пропускай обязательные аспекты ради объёма. Даты и численные данные выводит сервер.",input:JSON.stringify(days),max_output_tokens:job.outputTokens,text:{format:{type:"json_schema",name:"astroday_period_v1",strict:true,schema:{type:"object",additionalProperties:false,required:["days"],properties:{days:{type:"array",items:entry}}}}}}
}

export function batchJSONL(jobs,packetsByJob,editorial){if(!Array.isArray(jobs)||!jobs.length||new Set(jobs.map(j=>j.id)).size!==jobs.length||jobs.some(j=>j.mode!=="batch"))throw Error("bad_batch");return jobs.map(j=>JSON.stringify({custom_id:j.id,method:"POST",url:"/v1/responses",body:requestBody(j,packetsByJob[j.id],editorial)})).join("\n")+"\n"}

export function collect(job,body,packets,{validate,render,near},acceptedHistory=[]){
 if(body?.status!=="completed")throw Error("incomplete_response");
 const items=(body.output??[]).flatMap(x=>x.content??[]);if(items.some(x=>x.type==="refusal"))throw Error("refusal");const raw=items.filter(x=>x.type==="output_text").map(x=>x.text).join("");if(!raw)throw Error("empty_output");const data=JSON.parse(raw);if(!Array.isArray(data.days))throw Error("bad_output");
 const dates=new Set(job.dates),map=new Map();for(const row of data.days){if(!dates.has(row.date)||map.has(row.date))throw Error("unexpected_or_duplicate_date");map.set(row.date,row.forecast)}
 const by=new Map(packets.map(p=>[p.date,p]));const ready=[],retry=[],history=[...acceptedHistory];
 for(const date of job.dates){const p=by.get(date);if(!p||p.profileRevision!==job.profileRevision||p.complete!==true){retry.push({date,reason:"stale_or_incomplete_facts"});continue}if(!map.has(date)){retry.push({date,reason:"missing_date"});continue}try{const copy=validate(p,map.get(date));const view=render(p,copy);if(!view.complete||view.date!==date||view.telegramParts.join("")!==view.plain)throw Error("bad_view");if(view.focusHistory.some(f=>history.some(h=>h.historyKey===f.historyKey&&h.date!==f.date&&near(h.focus,f.focus))))throw Error("repeated_period_focus");history.push(...view.focusHistory);ready.push({date,copy,view,model:body.model??job.model,responseId:body.id??null})}catch(e){retry.push({date,reason:String(e.message).slice(0,100)})}}
 return {ready,retry,usage:body.usage??null,history}
}

export function batchResult(job,line,packets,editorial,history=[]){if(line?.custom_id!==job.id)throw Error("wrong_job");if(line.error||line.response?.status_code!==200)return {ready:[],retry:job.dates.map(date=>({date,reason:"batch_item_failed"})),usage:null,history};return collect(job,line.response.body,packets,editorial,history)}
export {policy,prices};

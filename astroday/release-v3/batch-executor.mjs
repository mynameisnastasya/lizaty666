// Batch transport and resumable execution, QA candidate. Store must implement transactional CAS; importResults must atomically commit validated results, budget usage and job state. No automatic retries of ambiguous POSTs. No live calls unless explicitly invoked by integrated worker.
const terminal=["completed","expired","cancelled","failed"];
export function classify(status,code){if(status===401||status===403||code==="insufficient_quota"||code==="billing_hard_limit_reached")return "blocked_config";if(status===429)return "retry_later";if(status===400||status===404||status===422)return "blocked_request";return "review"}

export function nextAction(row){if(!row||!row.id||!row.state)throw Error("invalid_job");switch(row.state){case "reserved":return "upload";case "file_ready":return "create_batch";case "submitted":return "poll";case "terminal":return "import";case "uploading":case "creating":case "review":return "reconcile";default:return "none"}}

export function parseLines(text){if(typeof text!=="string")throw Error("invalid_jsonl");return text.split(/\r?\n/).filter(x=>x.trim()).map(x=>JSON.parse(x))}

export function collectLines(jobs,output,error){const expected=new Set(jobs.map(x=>x.id)),lines=new Map();for(const line of [...parseLines(output),...parseLines(error)]){if(!expected.has(line.custom_id)||lines.has(line.custom_id))throw Error("unknown_or_duplicate_custom_id");lines.set(line.custom_id,line)}return jobs.map(j=>({job:j,line:lines.get(j.id)??{custom_id:j.id,error:{code:"missing_batch_result"}}}))}

export function makeClient({apiKey,fetchImpl=globalThis.fetch,signalFactory=()=>AbortSignal.timeout(90000),multipartFactory}={}){if(typeof apiKey!=="string"||!apiKey.trim())throw Error("missing_api_key");
 async function call(path,{method="GET",json,body,raw=false}={}){const h={Authorization:"Bearer "+apiKey};if(json!==undefined){h["Content-Type"]="application/json";body=JSON.stringify(json)}let r;try{r=await fetchImpl("https://api.openai.com/v1"+path,{method,headers:h,body,signal:signalFactory()})}catch{const e=Error("ambiguous_transport");e.kind="review";throw e}if(!r.ok){let code;try{code=(await r.json())?.error?.code}catch{}const e=Error("provider_http_"+r.status);e.kind=classify(r.status,code);throw e}return raw?r.text():r.json()}
 const fileId=id=>{if(typeof id!=="string"||!/^file[-_][A-Za-z0-9_-]+$/.test(id))throw Error("invalid_file_id");return id};const batchId=id=>{if(typeof id!=="string"||!/^batch_[A-Za-z0-9_-]+$/.test(id))throw Error("invalid_batch_id");return id};
 return {async upload(jsonl){if(typeof jsonl!=="string"||!jsonl.trim()||jsonl.length>20000000)throw Error("invalid_upload");const form=multipartFactory?multipartFactory(jsonl):(()=>{const f=new FormData();f.append("purpose","batch");f.append("file",new Blob([jsonl],{type:"application/jsonl"}),"astroday.jsonl");return f})();const x=await call("/files",{method:"POST",body:form});return fileId(x.id)},
 async create(file,runId){if(!/^[a-zA-Z0-9_-]{8,100}$/.test(runId))throw Error("invalid_run_id");const b=await call("/batches",{method:"POST",json:{input_file_id:fileId(file),endpoint:"/v1/responses",completion_window:"24h",metadata:{astroday_run:runId},output_expires_after:{anchor:"created_at",seconds:604800}}});return {id:batchId(b.id),status:b.status}},
 async poll(id){const b=await call("/batches/"+batchId(id));if(b.id!==id)throw Error("wrong_batch_id");return b},
 async content(id){return call("/files/"+fileId(id)+"/content",{raw:true})},
 async removeFile(id){return call("/files/"+fileId(id),{method:"DELETE"})},
 async standard(body){return call("/responses",{method:"POST",json:body})}}
}

export async function step(row,{store,client,importResults}){const action=nextAction(row);if(action==="none"||action==="reconcile")return {action};const cas=(from,to,patch={})=>store.cas(row.id,from,to,patch);let armed=null;
 try{if(action==="upload"){if(!await cas("reserved","uploading"))return {action:"lost_claim"};armed="uploading";const fileId=await client.upload(row.jsonl);if(!await cas("uploading","file_ready",{fileId}))throw Error("lost_upload_checkpoint");return {action:"file_ready"}}
 if(action==="create_batch"){if(!await cas("file_ready","creating"))return {action:"lost_claim"};armed="creating";const b=await client.create(row.fileId,row.id);if(!await cas("creating","submitted",{batchId:b.id,providerStatus:b.status}))throw Error("lost_batch_checkpoint");return {action:"submitted"}}
 if(action==="poll"){const b=await client.poll(row.batchId);if(!terminal.includes(b.status))return {action:"pending",providerStatus:b.status};await cas("submitted","terminal",{providerStatus:b.status,outputId:b.output_file_id??null,errorId:b.error_file_id??null});return {action:"terminal"}}
 if(action==="import"){const output=row.outputId?await client.content(row.outputId):"",errors=row.errorId?await client.content(row.errorId):"";const rows=collectLines(row.jobs,output,errors);await importResults(row,rows);return {action:"imported"}}
 }catch(e){if(armed){const kind=e.kind??"review";if(kind==="retry_later")await cas(armed,"retry_later",{resumeState:action==="upload"?"reserved":"file_ready",reason:kind});else await cas(armed,kind,{reason:kind});return {action:kind}}return {action:"read_or_import_failed",reason:e.kind??"review"}}
}

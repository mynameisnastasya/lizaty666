// Batch transport and resumable execution, QA candidate. Store must implement transactional CAS; importResults must atomically commit validated results, budget usage and job state. No automatic retries of ambiguous POSTs. No live calls unless explicitly invoked by integrated worker.
const terminal=["completed","expired","cancelled","failed"];
export function classify(status,code){if(status===401||status===403||code==="insufficient_quota"||code==="billing_hard_limit_reached")return "blocked_config";if(status===429)return "retry_later";if(status===400||status===404||status===422)return "blocked_request";return "review"}

export function nextAction(row){if(!row||!row.id||!row.state)throw Error("invalid_job");switch(row.state){case "reserved":return "upload";case "file_ready":return "create_batch";case "submitted":return "poll";case "terminal":return "import";case "uploading":case "creating":case "review":return "reconcile";default:return "none"}}

export function parseLines(text){if(typeof text!=="string")throw Error("invalid_jsonl");return text.split(/\r?\n/).filter(x=>x.trim()).map(x=>JSON.parse(x))}

export function collectLines(jobs,output,error){const expected=new Set(jobs.map(x=>x.id)),lines=new Map();for(const line of [...parseLines(output),...parseLines(error)]){if(!expected.has(line.custom_id)||lines.has(line.custom_id))throw Error("unknown_or_duplicate_custom_id");lines.set(line.custom_id,line)}return jobs.map(j=>({job:j,line:lines.get(j.id)??{custom_id:j.id,error:{code:"missing_batch_result"}}}))}

export function makeClient({apiKey,fetchImpl=globalThis.fetch,signalFactory=()=>AbortSignal.timeout(90000),multipartFactory}={}){if(typeof apiKey!=="string"||!apiKey.trim())throw Error("missing_api_key");
 async function call(path,{method="GET",json,body,raw=false}={}){const h={Authorization:"Bearer "+apiKey};if(json!==undefined){h["Content-Type"]="application/json";body=JSON.stringify(json)}let r;try{r=await fetchImpl("https://api.openai.com/v1"+path,{method,headers:h,body,signal:signalFactory()})}catch{const e=Error("ambiguous_transport");e.kind="review";throw e}if(!r.ok){let code;try{code=(await r.json())?.error?.code}catch{}const e=Error("provider_http_"+r.status);e.kind=classify(r.status,code);throw e}return raw?r.text():r.json()}
 const fileId=id=>{if(typeof id!=="string"||!/^file[-_][A-Za-z0-9_-]+$/.test(id))throw Error("invalid_file_id");return id};const batchId=id=>{if(typeof id!=="string"||!/^batch_[A-Za-z0-9_-]+$/.test(id))throw Error("invalid_batch_id");return id};
 return {async upload(jsonl,runId){if(typeof jsonl!=="string"||!jsonl.trim()||jsonl.length>20000000)throw Error("invalid_upload");if(!/^[a-zA-Z0-9_-]{8,100}$/.test(runId??""))throw Error("invalid_run_id");const filename="astroday-"+runId+".jsonl";const form=multipartFactory?multipartFactory(jsonl,filename):(()=>{const f=new FormData();f.append("purpose","batch");f.append("file",new Blob([jsonl],{type:"application/jsonl"}),filename);return f})();const x=await call("/files",{method:"POST",body:form});return fileId(x.id)},
 async create(file,runId){if(!/^[a-zA-Z0-9_-]{8,100}$/.test(runId))throw Error("invalid_run_id");const b=await call("/batches",{method:"POST",json:{input_file_id:fileId(file),endpoint:"/v1/responses",completion_window:"24h",metadata:{astroday_run:runId},output_expires_after:{anchor:"created_at",seconds:604800}}});return {id:batchId(b.id),status:b.status}},
 async listBatches(after){return call("/batches?limit=100"+(after?"&after="+encodeURIComponent(after):""))},
 async poll(id){const b=await call("/batches/"+batchId(id));if(b.id!==id)throw Error("wrong_batch_id");return b},
 async content(id){return call("/files/"+fileId(id)+"/content",{raw:true})},
 async removeFile(id){try{const r=await call("/files/"+fileId(id),{method:"DELETE"});if(r.id!==id||r.deleted!==true)throw Error("delete_unconfirmed");return true}catch(e){if(e.message==="provider_http_404")return true;throw e}},
 async standard(body){return call("/responses",{method:"POST",json:body})}}
}

export async function step(row,{store,client,importResults}){const action=nextAction(row);if(action==="none")return {action};if(action==="reconcile")return reconcile(row,{store,client});const cas=(from,to,patch={})=>store.cas(row.id,from,to,patch);let armed=null;
 try{if(action==="upload"){if(!await cas("reserved","uploading"))return {action:"lost_claim"};armed="uploading";const fileId=await client.upload(row.jsonl,row.id);if(!await cas("uploading","file_ready",{fileId}))throw Error("lost_upload_checkpoint");return {action:"file_ready"}}
 if(action==="create_batch"){if(!await cas("file_ready","creating"))return {action:"lost_claim"};armed="creating";const b=await client.create(row.fileId,row.id);if(!await cas("creating","submitted",{batchId:b.id,providerStatus:b.status}))throw Error("lost_batch_checkpoint");return {action:"submitted"}}
 if(action==="poll"){const b=await client.poll(row.batchId);if(!terminal.includes(b.status))return {action:"pending",providerStatus:b.status};await cas("submitted","terminal",{providerStatus:b.status,outputId:b.output_file_id??null,errorId:b.error_file_id??null});return {action:"terminal"}}
 if(action==="import"){const output=row.outputId?await client.content(row.outputId):"",errors=row.errorId?await client.content(row.errorId):"";const rows=collectLines(row.jobs,output,errors);await importResults(row,rows);return {action:"imported"}}
 }catch(e){if(armed){const kind=e.kind??"review";if(kind==="retry_later")await cas(armed,"retry_later",{resumeState:action==="upload"?"reserved":"file_ready",reason:kind});else await cas(armed,kind,{reason:kind});return {action:kind}}return {action:"read_or_import_failed",reason:e.kind??"review"}}
}

 // Read-only discovery; no automatic resubmission or releasing ambiguous charges.
 // Match both opaque run metadata and the original input file. Search all pages
 // up to a bounded safety limit; a partial or empty search is NOT proof of no charge.
 export async function reconcile(row,{store,client,now=Date.now(),graceMs=600000,maxPages=100}={}){
  if(!["uploading","creating","review"].includes(row.state))return {action:"not_reconcilable"};
  const updated=Date.parse(row.updatedAt??"");
  if(!Number.isFinite(updated)||now-updated<graceMs)return {action:"reconcile_wait"};
  if(!row.fileId){
   // No batch creation can occur before an upload checkpoint was committed.
   // DB rechecks state, age and absence of provider ids under lock.
   if(typeof store.releaseUnsubmitted!=="function")return {action:"manual_review",reason:"upload_release_adapter_missing"};
   const released=await store.releaseUnsubmitted(row.id);
   return {action:released?"released_unsubmitted":"lost_claim"};
  }
  if(!/^[a-zA-Z0-9_-]{8,100}$/.test(row.id))throw Error("invalid_run_id");
  let cursor=null;const seen=new Set(),matches=[];
  try {
   for(let page=0;page<maxPages;page++){
    const b=await client.listBatches(cursor);
    if(!Array.isArray(b.data)||typeof b.has_more!=="boolean")return {action:"manual_review",reason:"incomplete_provider_listing"};
    for(const x of b.data)if(x.metadata?.astroday_run===row.id)matches.push(x);
    if(!b.has_more){
     if(matches.length!==1)return {action:"manual_review",reason:matches.length?"duplicate_provider_batches":"provider_batch_not_found"};
     const x=matches[0];
     if(x.input_file_id!==row.fileId||x.endpoint!=="/v1/responses"||!/^batch_[A-Za-z0-9_-]+$/.test(x.id??""))return {action:"manual_review",reason:"provider_identity_mismatch"};
     if(typeof store.adoptBatch!=="function")return {action:"manual_review",reason:"adopt_adapter_missing"};
     const adopted=await store.adoptBatch(row.id,x.id,row.fileId,x.status);
     return {action:adopted?"recovered_batch":"lost_claim"};
    }
    cursor=b.last_id??b.data.at(-1)?.id;
    if(!cursor||seen.has(cursor))return {action:"manual_review",reason:"invalid_provider_cursor"};
    seen.add(cursor);
   }
   return {action:"manual_review",reason:"provider_listing_limit"};
  }catch{return {action:"manual_review",reason:"provider_lookup_failed"}}
 }
 // Invoke only AFTER canonical import and cost settlement are durably committed.
 // DELETE is idempotent for these exact provider file IDs; failure is retried
 // independently and never causes another generation.
 export async function cleanupImported(row,{store,client}={}){
  if(row.state!=="imported"||!row.settledAt||row.cleanedAt)return {action:"skip"};
  if(typeof store.markCleaned!=="function")throw Error("cleanup_adapter_missing");
  try{
   for(const id of new Set([row.fileId,row.outputId,row.errorId].filter(Boolean)))await client.removeFile(id);
   return {action:await store.markCleaned(row.id)?"cleaned":"lost_claim"};
  }catch{return {action:"cleanup_retry"}}
 }

// Trusted backend only. query(sql, params) must use PostgreSQL parameter binding.
// No user-controlled SQL; no network calls. Caller verifies entitlement and profile,
// and implements canonical forecast import + settlement in a single transaction.
export function makePgCheckpointStore(query) {
 if(typeof query!=="function")throw Error("missing_pg_query");
 const changed=async(sql,params)=>{const r=await query(sql,params);return (Array.isArray(r)?r:r?.rows)?.[0]?.changed===true};
 return {
  adoptBatch:(id,batchId,fileId,status)=>changed("SELECT astroday_worker_v3.adopt_batch($1,$2,$3,$4) AS changed",[id,batchId,fileId,status]),
  releaseUnsubmitted:id=>changed("SELECT astroday_worker_v3.release_unsubmitted($1) AS changed",[id]),
  markCleaned:id=>changed("SELECT astroday_worker_v3.mark_cleaned($1) AS changed",[id]),
  async cas(id,from,to,patch={}) {
   const result=await query("SELECT astroday_worker_v3.checkpoint($1,$2,$3,$4::jsonb) AS changed",[id,from,to,JSON.stringify(patch)]);
   const row=(Array.isArray(result)?result:result?.rows)?.[0];
   if(typeof row?.changed!=="boolean")throw Error("invalid_checkpoint_response");
   return row.changed;
  },
  async resumeDue(id,nowIgnored) {
   const result=await query("SELECT astroday_worker_v3.checkpoint(id,state,resume_state,'{}'::jsonb) AS changed FROM astroday_worker_v3.runs WHERE id=$1 AND state='retry_later' AND retry_at<=now()",[id]);
   return (Array.isArray(result)?result:result?.rows)?.[0]?.changed===true;
  },
  async read(id) {
   const result=await query('SELECT id,state,jsonl,jobs,provider_file_id AS "fileId",provider_batch_id AS "batchId",output_file_id AS "outputId",error_file_id AS "errorId",retry_at AS "retryAt",retry_count AS "retryCount",updated_at::text AS "updatedAt",settled_at::text AS "settledAt",cleaned_at::text AS "cleanedAt" FROM astroday_worker_v3.runs WHERE id=$1',[id]);
   return (Array.isArray(result)?result:result?.rows)?.[0]??null;
  }
 };
}

// QA candidate, no production writes or live send. Scheduler must check verified entitlement for local date, atomically claim unique owner/date/part in canonical outbox and persist message IDs; recheck consent and entitlement before each part. A transport timeout is ambiguous, not permission to resend. Same stored forecast, no OpenAI call in formatting.
const version="astroday.telegram.v1.1";
export function localClock(now,timezone){const p=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(now)).map(x=>[x.type,x.value]));return {date:p.year+"-"+p.month+"-"+p.day,time:p.hour+":"+p.minute}}

export function deliveryDecision({profile,access,now,forecast,existing}) {
 if(!Number.isFinite(now)||!profile?.ownerId||!profile.identityVerified||!profile.telegramLinked||profile.deliveryEnabled!==true||!profile.chatId)return {action:"skip",reason:"not_opted_in_or_linked"};
 let clock;try{clock=localClock(now,profile.timezone)}catch{return {action:"skip",reason:"invalid_timezone"}}
 const paid=access?.paidCoversDate===true&&access.date===clock.date;
 const trial=access?.trialDate===clock.date&&access?.trialReady===true;
 if(!paid&&!trial)return {action:"skip",reason:"no_entitlement"};
 if(!trial){if(!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(profile.deliveryTime??""))return {action:"skip",reason:"invalid_delivery_time"};if(clock.time<profile.deliveryTime)return {action:"skip",reason:"not_due"}}
 if(existing?.status==="sent")return {action:"skip",reason:"already_sent"};
 if(existing?.status==="blocked")return {action:"skip",reason:"bot_blocked"};
 if(["sending","review","queued"].includes(existing?.status))return {action:"skip",reason:"in_flight_or_ambiguous"};
 if(existing?.retryAt&&now<existing.retryAt)return {action:"skip",reason:"retry_not_due"};
 if(!forecast||forecast.status!=="ready"||forecast.date!==clock.date||forecast.ownerId!==profile.ownerId||forecast.complete!==true||!forecast.contentVersion)return {action:paid?"ensure_forecast":"wait_for_trial",date:clock.date};
 return {action:"enqueue",date:clock.date,contentVersion:forecast.contentVersion,source:"persisted_forecast"};
}

export function buildMessages({profile,forecast,appUrl}) {
 if(!profile?.identityVerified||!profile?.telegramLinked||profile.deliveryEnabled!==true||!profile.chatId||!forecast?.complete||forecast.status!=="ready"||forecast.ownerId!==profile.ownerId||!forecast.contentVersion)throw Error("delivery_not_authorized");
 if(typeof forecast.plain!=="string"||!Array.isArray(forecast.telegramParts)||!forecast.telegramParts.length||forecast.telegramParts.join("")!==forecast.plain||forecast.telegramParts.some(x=>typeof x!=="string"||!x.trim()||x.length>3900))throw Error("canonical_text_invalid");
 if(appUrl!=="https://lizty666-stage.up.railway.app/app")throw Error("unverified_app_url");
 return forecast.telegramParts.map((text,index)=>({dedupeKey:JSON.stringify([profile.ownerId,forecast.date,index]),contentVersion:forecast.contentVersion,part:index,total:forecast.telegramParts.length,payload:{chat_id:profile.chatId,text,link_preview_options:{is_disabled:true},...(index===forecast.telegramParts.length-1?{reply_markup:{inline_keyboard:[[{text:"Открыть ASTRODAY",web_app:{url:appUrl}}]]}}:{})}}))
}

export function outcome({httpStatus,body,transportError=false,now}) {
 if(transportError)return {status:"review",reason:"ambiguous_transport"};
 if(httpStatus===200&&body?.ok===true&&Number.isInteger(body.result?.message_id))return {status:"sent",messageId:body.result.message_id};
 if(httpStatus===429&&body?.ok===false&&Number.isFinite(now)){const seconds=body.parameters?.retry_after;return {status:"retry",retryAt:now+1000*(Number.isInteger(seconds)&&seconds>0?seconds:60)}}
 if(httpStatus===403&&body?.ok===false)return {status:"blocked",reason:"bot_forbidden"};
 if(httpStatus===400&&body?.ok===false)return {status:"review",reason:"invalid_payload_or_chat"};
 return {status:"review",reason:"unconfirmed_delivery"};
}
export {version};

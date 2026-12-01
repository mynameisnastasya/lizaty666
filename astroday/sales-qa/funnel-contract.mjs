// ASTRODAY sales QA candidate. Isolated, not imported by live services.
// Payment MUST be retrieved from authenticated YooKassa API, never trust incoming webhook payload.
// The caller must lock order and insert UNIQUE provider payment ID, update entitlement and record event
// in ONE DB transaction. Do not use in-memory sets in production. Refund handling is not implemented here.
// No network, real payment, advertising, customer records or messages. Fixture tariffs only.
export function validatePayment(order,payment,appliedIds){
  if(!order||!payment||!(appliedIds instanceof Set))return "invalid";
  if(!order.providerPaymentId||payment.id!==order.providerPaymentId||payment.metadata?.order_id!==order.id||payment.metadata?.account_id!==order.accountId)return "mismatch";
  if(payment.amount?.currency!=="RUB"||order.currency!=="RUB"||typeof payment.amount?.value!=="string"||!/^\d{1,10}\.\d{2}$/.test(payment.amount.value)||!Number.isSafeInteger(order.amountKopecks)||order.amountKopecks<=0||Number(payment.amount.value.replace(".",""))!==order.amountKopecks)return "mismatch";
  if(payment.status!=="succeeded"||payment.paid!==true)return "not_paid";
  if(appliedIds.has(payment.id))return "duplicate";
  if(order.status!=="pending")return "invalid_state";
  return "activate_transactionally";
}

export function reminderEligible({consent,active,expiresAt,now,sentKeys,accountId,subscriptionId,days}){
  if(consent!==true||active!==true||!accountId||!subscriptionId||![3,1].includes(days)||!(sentKeys instanceof Set))return false;
  const expiry=Date.parse(expiresAt),t=Date.parse(now),left=expiry-t;
  return Number.isFinite(left)&&left>0&&left<=days*86400000&&left>(days-1)*86400000&&!sentKeys.has(`${accountId}:${subscriptionId}:${expiresAt}:${days}`);
}

export function campaignTag(input){
  return typeof input==="string"&&/^[a-z0-9_-]{1,48}$/.test(input)?input:null;
}

export function analyticsEvent(event){
  const allowed=new Set(["bot_start","onboarding_start","profile_saved","trial_requested","forecast_ready","forecast_opened","paywall_view","checkout_started","payment_succeeded","access_activated","delivery_opt_in","delivery_sent","renewal","refund","feedback"]);
  if(!event||!allowed.has(event.name)||typeof event.eventId!=="string"||!/^[a-zA-Z0-9_-]{8,80}$/.test(event.eventId)||!Number.isFinite(Date.parse(event.at)))return null;
  return {name:event.name,eventId:event.eventId,at:new Date(event.at).toISOString(),campaign:campaignTag(event.campaign)};
}
const order={"id":"order-test","accountId":"acct-test","providerPaymentId":"pay-test","currency":"RUB","amountKopecks":166600,"status":"pending"};
const pay={"id":"pay-test","metadata":{"order_id":"order-test","account_id":"acct-test"},"amount":{"currency":"RUB","value":"1666.00"},"status":"succeeded","paid":true};
const rem={...{"consent":true,"active":true,"expiresAt":"2026-12-04T10:00:00Z","now":"2026-12-01T10:00:00Z","accountId":"acct-test","subscriptionId":"sub-test","days":3},sentKeys:new Set()};
export function selfTest(){
 const checks=[["valid payment",()=>validatePayment(order,pay,new Set())==="activate_transactionally"],
["replay",()=>validatePayment(order,pay,new Set(["pay-test"]))==="duplicate"],
["wrong account",()=>validatePayment(order,{...pay,metadata:{...pay.metadata,account_id:"other"}},new Set())==="mismatch"],
["wrong order",()=>validatePayment(order,{...pay,metadata:{...pay.metadata,order_id:"other"}},new Set())==="mismatch"],
["wrong provider id",()=>validatePayment(order,{...pay,id:"other"},new Set())==="mismatch"],
["wrong sum",()=>validatePayment(order,{...pay,amount:{...pay.amount,value:"1.00"}},new Set())==="mismatch"],
["wrong currency",()=>validatePayment(order,{...pay,amount:{...pay.amount,currency:"USD"}},new Set())==="mismatch"],
["pending",()=>validatePayment(order,{...pay,status:"pending",paid:false},new Set())==="not_paid"],
["canceled",()=>validatePayment(order,{...pay,status:"canceled",paid:false},new Set())==="not_paid"],
["false paid",()=>validatePayment(order,{...pay,paid:false},new Set())==="not_paid"],
["wrong order state",()=>validatePayment({...order,status:"refunded"},pay,new Set())==="invalid_state"],
["decimal format",()=>validatePayment(order,{...pay,amount:{...pay.amount,value:"1666.0"}},new Set())==="mismatch"],
["consented reminder",()=>reminderEligible(rem)],
["opt out",()=>!reminderEligible({...rem,consent:false})],
["expired",()=>!reminderEligible({...rem,now:"2026-12-05T10:00:00Z"})],
["duplicate reminder",()=>!reminderEligible({...rem,sentKeys:new Set([`${rem.accountId}:${rem.subscriptionId}:${rem.expiresAt}:3`])})],
["inactive",()=>!reminderEligible({...rem,active:false})],
["campaign allowlist",()=>campaignTag("vk_prognoz")==="vk_prognoz"&&campaignTag("a@b.com")===null],
["analytics strips personal data",()=>{const e=analyticsEvent({name:"forecast_ready",eventId:"fixture_123",at:rem.now,campaign:"vk_prognoz",birthDate:"1995-01-01",email:"test@example.com"});return !!e&&!Object.hasOwn(e,"birthDate")&&!Object.hasOwn(e,"email")}],
["unknown event rejected",()=>analyticsEvent({name:"unknown",eventId:"fixture_123",at:rem.now})===null]];
 return checks.map(([name,fn])=>({name,pass:fn()}));
}

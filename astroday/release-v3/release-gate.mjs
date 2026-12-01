// Release flag only, not an entitlement or budget check. The caller must use
// this at every new generation entry point; polling, settlement and cleanup
// of already accepted work should remain available when disabled.
export function generationEnabled(env) {
 const v=env?.ASTRODAY_PREPAID_GENERATION_ENABLED;
 if(v===undefined||v==="false")return false;
 if(v!=="true")throw Error("invalid_generation_flag");
 return true;
}

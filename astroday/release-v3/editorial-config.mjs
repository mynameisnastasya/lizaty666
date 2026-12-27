// Single server-side source of model selection. No fallback/default in code.
// Capability and pricing approval must be separately checked before activation.
export function editorialConfig(env){
 const model=env?.OPENAI_EDITORIAL_MODEL,apiKey=env?.OPENAI_API_KEY;
 if(typeof model!=="string"||!model.trim()||model!==model.trim())throw Error("OPENAI_EDITORIAL_MODEL_missing");
 if(typeof apiKey!=="string"||!apiKey.trim())throw Error("OPENAI_API_KEY_missing");
 return {model,apiKey};
}

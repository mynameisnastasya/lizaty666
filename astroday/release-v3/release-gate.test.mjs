import test from "node:test";
import assert from "node:assert/strict";
import {generationEnabled} from "./release-gate.mjs";
test("new generation disabled by default, explicit activation required",()=>{
 assert.equal(generationEnabled({}),false);
 assert.equal(generationEnabled({ASTRODAY_PREPAID_GENERATION_ENABLED:"false"}),false);
 assert.equal(generationEnabled({ASTRODAY_PREPAID_GENERATION_ENABLED:"true"}),true);
 assert.throws(()=>generationEnabled({ASTRODAY_PREPAID_GENERATION_ENABLED:"yes"}));
});

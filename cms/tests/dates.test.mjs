import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {dateOverride,releaseDates,restoreDateSettings,tokyoDay} from "../dates.mjs";
import {parseCollection} from "../model.mjs";

test("Tokyo date rolls over at 15:00 UTC", () => {
  assert.equal(tokyoDay(new Date("2026-12-03T14:59:59Z")), "2026-12-03");
  assert.equal(tokyoDay(new Date("2026-12-03T15:00:00Z")), "2026-12-04");
  assert.equal(dateOverride("2028-02-29"), "2028-02-29");
  assert.throws(() => dateOverride("2026-02-29"));
});

for(const [kind,file,ids] of [
  ["character","characters.txt",["sandbox-character"]],
  ["guide","guides.txt",["sandbox-guide"]],
  ["prompt","prompts.txt",["sandbox-legacy","sandbox-zeta","sandbox-pixai","sandbox-nai"]],
]){
  test(`${kind}: initial dates and release behavior`, async () => {
    const entries=parseCollection(kind,await readFile(new URL("../../"+file,import.meta.url),"utf8"));
    assert.deepEqual(entries.filter(entry=>ids.includes(entry.id)).map(entry=>entry.id),ids);
    for(const id of ids){
      const entry=entries.find(item=>item.id===id);
      assert.equal(entry.publishedOn,"2026-12-04");
      assert.equal(entry.updatedOn,undefined);
    }
    const draft={entry:{...entries[0],publishedOn:"2000-01-01",updatedOn:"2000-01-02"}};
    const preview=releaseDates(draft,null,"preview",true,"2026-12-04").entry;
    assert.equal(preview.publishedOn,undefined);
    assert.equal(preview.updatedOn,undefined);
    const initial=releaseDates(draft,null,"production",true,"2026-12-04").entry;
    assert.equal(initial.publishedOn,"2026-12-04");
    assert.equal(initial.updatedOn,undefined);
    const updated=releaseDates(draft,initial,"production",true,"2026-12-10").entry;
    assert.equal(updated.publishedOn,"2026-12-04");
    assert.equal(updated.updatedOn,"2026-12-10");
    for(const [target,update] of [["preview",true],["production",false]]){
      const kept=releaseDates(draft,updated,target,update,"2026-12-11").entry;
      assert.equal(kept.publishedOn,"2026-12-04");
      assert.equal(kept.updatedOn,"2026-12-10");
    }
    const restored=restoreDateSettings({...draft,publishedOnOverride:"2020-01-01"},{});
    assert.deepEqual(releaseDates(restored,updated,"production",false,"2026-12-12").entry,updated);
    const corrected=restoreDateSettings(draft,{publishedOnOverride:"2026-12-01"});
    const result=releaseDates(corrected,updated,"production",false,"2026-12-12").entry;
    assert.equal(result.publishedOn,"2026-12-01");
    assert.equal(result.updatedOn,"2026-12-10");
  });
}

test("republication plans read dates from the committed deletion's base", async t => {
  const {makePlan}=await import("../releases.mjs");
  const before="a".repeat(40), current="b".repeat(40), preview="c".repeat(40);
  const entry={id:"fixture",title:"Fixture",category:"TEST",prompt:"body",
    image:"fixtures/sample.png",publishedOn:"2026-12-04",updatedOn:"2026-12-10"};
  let deletion={head:before}, currentRows=[], deletedRows=[entry], correction="";
  let lookupCount=0;
  t.mock.method(globalThis,"fetch",async input=>{
    const url=new URL(input);
    if(url.pathname.endsWith("/heads/main"))return Response.json({object:{sha:current}});
    if(url.pathname.endsWith("/heads/feature/preview-environment"))return Response.json({object:{sha:preview}});
    if(url.pathname.endsWith("/check-runs")){
      return Response.json({check_runs:["control","site"].map(name=>({
        name:"Workers Builds: ham404-preview-"+name,conclusion:"success",
        app:{slug:"cloudflare-workers-and-pages"}
      }))});
    }
    if(url.pathname.endsWith("/contents/fixtures/sample.png"))return Response.json({});
    if(url.pathname.endsWith("/contents/prompts.txt")){
      const rows=url.searchParams.get("ref")===before?deletedRows:currentRows;
      return Response.json({encoding:"base64",content:Buffer.from(JSON.stringify(rows)).toString("base64")});
    }
    throw new Error("Unexpected mock URL "+url.pathname);
  });
  const DB={prepare(sql){return {bind(...params){return {
    async first(){
      if(sql.includes("SELECT payload FROM revisions"))return {payload:JSON.stringify({
        entry:{...entry,publishedOn:"2000-01-01",updatedOn:"2000-01-01"},publishedOnOverride:correction
      })};
      if(sql.includes("SELECT id FROM deployments"))return {id:"proof"};
      assert.match(sql,/d\.target='production'[\s\S]*d\.state='committed'[\s\S]*json_extract/);
      assert.deepEqual(params,["prompt","fixture"]);
      lookupCount++;
      return deletion;
    },
    async run(){assert.match(sql,/INSERT INTO deployments/);}
  };}};}};
  const env={DB,GITHUB_REPOSITORY:"HamShena-404/ham404-cms-sandbox",PRODUCTION_BRANCH:"main",
    PREVIEW_BRANCH:"feature/preview-environment",ENABLE_SANDBOX:"true"};
  const plan=(update,target="production")=>makePlan(env,"owner","prompt","fixture",2,target,update);
  let after=(await plan(false)).after;
  assert.equal(after.publishedOn,entry.publishedOn);
  assert.equal(after.updatedOn,entry.updatedOn);
  assert.equal(after.image,entry.image);
  after=(await plan(true)).after;
  assert.equal(after.publishedOn,entry.publishedOn);
  assert.equal(after.updatedOn,tokyoDay());
  correction="2026-12-01";
  assert.equal((await plan(false)).after.publishedOn,correction);
  correction="";
  assert.equal((await plan(false,"preview")).after.publishedOn,undefined);
  currentRows=[{...entry,title:"Previous title",publishedOn:"2026-12-03"}];
  assert.equal((await plan(false)).after.publishedOn,"2026-12-03");
  assert.equal(lookupCount,3);
  currentRows=[];
  deletedRows=[];
  await assert.rejects(plan(false),/削除前の公開版/);
  deletion=null;
  after=(await plan(true)).after;
  assert.equal(after.publishedOn,tokyoDay());
  assert.equal(after.updatedOn,undefined);
});

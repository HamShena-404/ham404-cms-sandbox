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

import {applySelection,assetKey,imagePath,HttpError,parseCollection,schema,shaPattern} from "./model.mjs";
import {base64,hash} from "./security.mjs";
import {repoApi,targetBranch,text64} from "./github.mjs";
import {releaseDates,tokyoDay} from "./dates.mjs";
const enc=new TextEncoder();
const changes=result=>result.meta.changes;

async function translateImages(kind,payload,github,head,bucket,includeBytes) {
  const entry={...payload.entry},images=new Map();
  const translate=async ref=>{
    if(!assetKey.test(ref)&&!imagePath.test(ref)) {
      if(ref&&!/^[a-z][a-z0-9+.-]*:/i.test(ref)&&!(await github.fileExists(ref,head))) {
        throw new HttpError(409,"参照画像が反映先のブランチにありません。");
      }
      return ref;
    }
    const name=ref.split("/")[1], path="cms-media/"+name;
    if(images.has(path)||await github.fileExists(path,head)) return path;
    const object=await bucket.get("draft-media/"+name);
    if(!object) throw new HttpError(409,"登録する画像が見つかりません。");
    const bytes=new Uint8Array(await object.arrayBuffer());
    if(await hash(bytes)!==name.split(".")[0]) throw new HttpError(409,"保存した画像を確認できません。");
    images.set(path,{size:bytes.length,...(includeBytes?{contents:base64(bytes)}:{})});
    return path;
  };
  if(!payload.deleted)for(const field of schema(kind).images) {
    entry[field]=Array.isArray(entry[field])?await Promise.all(entry[field].map(translate)):await translate(entry[field]||"");
  }
  if(!payload.deleted&&kind==="prompt"&&Array.isArray(entry.generationSettingsImages)) {
    const settings=[];
    for(const row of entry.generationSettingsImages) settings.push({...row,image:await translate(row.image)});
    entry.generationSettingsImages=settings;
  }
  if([...images.values()].reduce((sum,x)=>sum+x.size,0)>8*1024*1024)throw new HttpError(413,"一度に反映する画像が 8 MB を超えています。");
  return {payload:{...payload,entry},images};
}
async function deletedPublication(db,github,kind,id,file) {
  // A committed deletion records the exact branch head before it removed the entry.
  const deletion=await db.prepare(`
    SELECT d.head
    FROM deployments d JOIN revisions r
      ON r.kind=d.kind AND r.id=d.content_id AND r.version=d.version
    WHERE d.kind=? AND d.content_id=? AND d.target='production'
      AND d.state='committed' AND d.commit_sha IS NOT NULL
      AND json_extract(r.payload,'$.deleted')=1
    ORDER BY d.rowid DESC LIMIT 1
  `).bind(kind,id).first();
  if(!deletion) return undefined;
  if(!shaPattern.test(deletion.head)) throw new HttpError(409,"削除前の公開版を確認できません。");
  const entry=parseCollection(kind,await github.file(file,deletion.head)).find(row=>row.id===id);
  if(!entry) throw new HttpError(409,"削除前の公開版を確認できません。");
  return entry;
}

async function snapshot(env,kind,id,version,target,head,includeBytes=false,updateDate=true) {
  const github=repoApi(env), spec=schema(kind), branch=targetBranch(env,target);
  const revision=await env.DB.prepare("SELECT payload FROM revisions WHERE kind=? AND id=? AND version=?").bind(kind,id,version).first();
  if(!revision) throw new HttpError(404,"保存した版が見つかりません。");
  if(target==="production") {
    const latest=await github.head(env.PREVIEW_BRANCH);
    const proof=await env.DB.prepare("SELECT id FROM deployments WHERE kind=? AND content_id=? AND version=? AND target='preview' AND state='committed' AND commit_sha=?").bind(kind,id,version,latest).first();
    if(!proof||!(await github.status("preview",latest)).ready) throw new HttpError(409,"この版を最新の制作プレビューに反映し、両ビルドの成功を確認してください。");
  }
  const rows=parseCollection(kind,await github.file(spec.file,head));
  const translated=await translateImages(kind,JSON.parse(revision.payload),github,head,env.MEDIA,includeBytes);
  let previous=rows.find(row=>row.id===id);
  if(!previous && target==="production" && !translated.payload.deleted) {
    previous=await deletedPublication(env.DB,github,kind,id,spec.file);
  }
  const dated=releaseDates(translated.payload,previous,target,updateDate,tokyoDay());
  const updated=applySelection(rows,id,dated);
  const position=list=>list.findIndex(x=>x.id===id);
  const item=list=>list[position(list)]??null;
  const diff={file:spec.file,branch,head,before:item(rows),after:item(updated),
    oldPosition:position(rows)+1,newPosition:position(updated)+1,images:[...translated.images.keys()]};
  if(JSON.stringify(rows)===JSON.stringify(updated)&&!translated.images.size&&target==="production")throw new HttpError(409,"本番には同じ内容が反映済みです。");
  const text=JSON.stringify(updated,null,2)+"\n";
  if(enc.encode(text).length>950000)throw new HttpError(413,"登録ファイルが GitHub 読み取り上限に近づいています。");
  return {diff,files:includeBytes?[
    {path:spec.file,contents:text64(text)},
    ...[...translated.images].map(([path,{contents}])=>({path,contents})),
  ]:[]};
}
export async function makePlan(env,actor,kind,id,version,target,updateDate=true) {
  const branch=targetBranch(env,target);
  const head=await repoApi(env).head(branch);
  const {diff}=await snapshot(env,kind,id,version,target,head,false,updateDate);
  const planId=crypto.randomUUID(),digest=await hash(enc.encode(JSON.stringify(diff)));
  await env.DB.prepare("INSERT INTO deployments(id,actor,kind,content_id,version,target,head,plan,state) VALUES(?,?,?,?,?,?,?,?,'planned')")
    .bind(planId,actor,kind,id,version,target,head,JSON.stringify({digest,updateDate})).run();
  return {id:planId,...diff};
}
export async function execution(env,actor,id,confirm=false) {
  const db=env.DB,github=repoApi(env);
  let row=await db.prepare("SELECT * FROM deployments WHERE id=? AND actor=?").bind(id,actor).first();
  if(!row)throw new HttpError(404,"反映操作が見つかりません。");
  const branch=row.target==="preview"?env.PREVIEW_BRANCH:env.PRODUCTION_BRANCH;
  if(confirm&&row.state==="planned") {
    targetBranch(env,row.target);
    if(Date.now()-Date.parse(row.created.replace(" ","T")+"Z")>15*60000)throw new HttpError(409,"差分確認の有効期限が切れました。");
    if(await github.head(branch)!==row.head)throw new HttpError(409,"ブランチが更新されました。差分を確認し直してください。");
    let plan;
    try { plan=JSON.parse(row.plan); } catch { throw new HttpError(409,"差分を確認し直してください。"); }
    const {diff,files}=await snapshot(env,row.kind,row.content_id,row.version,row.target,row.head,true,plan.updateDate);
    if(await hash(enc.encode(JSON.stringify(diff)))!==plan.digest)throw new HttpError(409,"差分が更新されました。確認し直してください。");
    const claimed=await db.prepare("UPDATE deployments SET state='committing' WHERE id=? AND state='planned'").bind(id).run();
    if(!changes(claimed))throw new HttpError(409,"同じ反映操作を処理しています。");
    try {
      const sha=await github.commit(branch,row.head,files,id);
      await db.prepare("UPDATE deployments SET state='committed',commit_sha=? WHERE id=?").bind(sha,id).run();
      return {state:"committed",commit_sha:sha};
    }catch{
      await db.prepare("UPDATE deployments SET state='unknown' WHERE id=?").bind(id).run().catch(()=>{});
      throw new HttpError(502,"書き込みの結果を確定できません。再送せず「実行結果を確認」を使ってください。");
    }
  }
  if(["unknown","committing"].includes(row.state)) {
    const recent=await github.recent(branch);
    const match=recent.find(x=>x.commit?.message==="Ham_404 CMS "+id&&x.parents?.[0]?.sha===row.head);
    if(match){
      await db.prepare("UPDATE deployments SET state='committed',commit_sha=? WHERE id=?").bind(match.sha,id).run();
      row={...row,state:"committed",commit_sha:match.sha};
    } else if(await github.head(branch)!==row.head) {
      row={...row,state:"conflict"};
    }
  }
  const status=row.commit_sha?await github.status(row.target,row.commit_sha):null;
  let verified=false;
  if(status?.ready&&row.target==="production"&&env.PRODUCTION_SITE) {
    const origin=new URL(env.PRODUCTION_SITE);
    if(origin.href!=="https://hamshena-404.github.io/ham404-cms-sandbox/")throw new HttpError(503,"本番サイト URL の設定が不正です。");
    const file=schema(row.kind).file;
    const response=await fetch(new URL(file+"?cms="+row.commit_sha,origin),{redirect:"manual",cf:{cacheTtl:0}});
    if(response.ok)verified=(await response.text())===(await github.file(file,row.commit_sha));
    if(verified) await db.prepare("UPDATE deployments SET verified=1 WHERE id=?").bind(id).run();
  }
  return {state:row.state,commit_sha:row.commit_sha,target:row.target,status,verified,created:row.created};
}

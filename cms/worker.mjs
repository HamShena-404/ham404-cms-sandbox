import {assetKey,HttpError,idPattern,normalize,parseCollection,schema,schemas,promptServices} from "./model.mjs";
import {csrfToken,enforceWrite,identity,limitedBody} from "./security.mjs";
import {upload} from "./media.mjs";
import {repoApi} from "./github.mjs";
import {execution,makePlan} from "./releases.mjs";
import {dateOverride,restoreDateSettings} from "./dates.mjs";

const json=(value,status=200)=>Response.json(value,{status});
const urlID=id=>{if(!idPattern.test(id??"")) throw new HttpError(400,"ID が不正です。");return id;};
const version=value=>{if(!Number.isSafeInteger(value)||value<1) throw new HttpError(400,"版番号が不正です。");return value;};
const decode=data=>JSON.parse(data.replace(/^\uFEFF/,""));
async function requestJSON(request,limit=850000) {
  if(request.headers.get("Content-Type")?.split(";")[0]!=="application/json")throw new HttpError(415,"JSON を送信してください。");
  try{
    const value=decode(new TextDecoder("utf-8",{fatal:true}).decode(await limitedBody(request,limit)));
    if(!value||typeof value!=="object"||Array.isArray(value))throw new Error();
    return value;
  }catch(e){if(e instanceof HttpError)throw e;throw new HttpError(400,"JSON が不正です。");}
}
function secure(response) {
  const headers=new Headers(response.headers);
  for(const [key,value] of Object.entries({
    "Cache-Control":"private, no-store",
    "Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    "X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","X-Robots-Tag":"noindex, nofollow",
  })) headers.set(key,value);
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}
function parseRow(row){return {...row,payload:JSON.parse(row.payload)};}
async function transition(db,kind,id,expected,data) {
  const previous=await db.prepare("SELECT * FROM revisions WHERE kind=? AND id=? ORDER BY version DESC LIMIT 1").bind(kind,id).first();
  if((previous?.version??0)!==expected) throw new HttpError(409,"他のタブで更新されました。一覧を再読み込みしてください。");
  const newVersion=expected+1;
  const saved=await db.prepare(`INSERT OR IGNORE INTO revisions(kind,id,version,payload)
    SELECT ?,?,?,? WHERE (SELECT COALESCE(MAX(version),0) FROM revisions WHERE kind=? AND id=?)=?`)
    .bind(kind,id,newVersion,JSON.stringify(data),kind,id,expected).run();
  if(!saved.meta.changes)throw new HttpError(409,"他のタブで更新されました。一覧を再読み込みしてください。");
  return {kind,id,version:newVersion,payload:data};
}
async function ingest(db,kind,rows,baseline) {
  const statements=[];
  for(const [index,entry] of rows.entries()) {
    const id=entry.id;
    const insert=db.prepare("INSERT OR IGNORE INTO revisions(kind,id,version,payload) VALUES(?,?,1,?)")
      .bind(kind,id,JSON.stringify({entry,deleted:false,move:null,initialOrder:index}));
    if(baseline) statements.push(db.prepare(`INSERT OR IGNORE INTO imports(kind,id)
      SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM revisions WHERE kind=? AND id=?)`).bind(kind,id,kind,id));
    statements.push(insert);
  }
  if(statements.length) await db.batch(statements);
  return rows.length;
}

async function api(request,url,claim,env) {
  const db=env.DB;
  const method=request.method, [, , action, kindOrId, rawId]=url.pathname.split("/");
  if(method==="GET"&&url.pathname==="/api/session") return json({
    csrf:await csrfToken(claim,env),schemas,promptServices,
    productionEnabled:env.ENABLE_SANDBOX==="true",
    preview:env.PREVIEW_URL??null,
  });
  if(method==="GET"&&action==="media") {
    const key=url.pathname.slice("/api/media/".length);
    if(!assetKey.test(key))throw new HttpError(404,"画像が見つかりません。");
    const image=await env.MEDIA.get(key);
    if(!image)throw new HttpError(404,"画像が見つかりません。");
    const type={jpg:"image/jpeg",png:"image/png",webp:"image/webp"}[key.split(".").at(-1)];
    return new Response(image.body,{headers:{"Content-Type":type}});
  }
  if(method==="GET"&&action==="items") {
    const kind=kindOrId;schema(kind);
    if(rawId) {
      const id=urlID(rawId);
      const {results}=await db.prepare("SELECT * FROM revisions WHERE kind=? AND id=? ORDER BY version DESC LIMIT 100").bind(kind,id).all();
      return json(results.map(parseRow));
    }
    const {results}=await db.prepare(`SELECT r.*,r.rowid AS sequence,
      COALESCE((SELECT d.version FROM deployments d WHERE d.kind=r.kind AND d.content_id=r.id AND d.target='production' AND d.verified=1 ORDER BY d.rowid DESC LIMIT 1),
               (SELECT 1 FROM imports i WHERE i.kind=r.kind AND i.id=r.id)) AS published,
      (SELECT d.version FROM deployments d WHERE d.kind=r.kind AND d.content_id=r.id AND d.target='preview' AND d.state='committed' ORDER BY d.rowid DESC LIMIT 1) AS previewed,
      (SELECT d.id FROM deployments d WHERE d.kind=r.kind AND d.content_id=r.id AND d.actor=? ORDER BY d.rowid DESC LIMIT 1) AS operation
      FROM revisions r WHERE kind=? AND version=(SELECT MAX(other.version) FROM revisions other WHERE other.kind=r.kind AND other.id=r.id)`).bind(claim.sub,kind).all();
    return json(results.map(parseRow));
  }
  if(method==="GET"&&action==="operation")return json(await execution(env,claim.sub,urlID(kindOrId)));
  if(method!=="POST")throw new HttpError(404,"エンドポイントが見つかりません。");
  await enforceWrite(request,claim,env);
  if(action==="upload")return json(await upload(request,env.MEDIA),201);
  const body=await requestJSON(request);
  if(action==="commit")return json(await execution(env,claim.sub,urlID(body.plan),true));
  const kind=kindOrId;
  if(action==="seed") {
    schema(kind);
    const github=repoApi(env),head=await github.head(env.PRODUCTION_BRANCH);
    return json({count:await ingest(db,kind,parseCollection(kind,await github.file(schema(kind).file,head)),true),head});
  }
  if(action==="import"){
    if(typeof body.data!=="string")throw new HttpError(400,"登録ファイルを選択してください。");
    const rows=parseCollection(kind,body.data);
    // Manual imports create drafts and never overwrite existing IDs.
    for(const item of rows)normalize(kind,item.id,item,item);
    return json({count:await ingest(db,kind,rows,false)});
  }
  schema(kind);
  const id=urlID(rawId);
  if(action==="plan")return json(await makePlan(env,claim.sub,kind,id,version(body.version),body.target,body.updateDate!==false));
  if(!["save","restore","delete"].includes(action))throw new HttpError(404,"エンドポイントが見つかりません。");
  const expected=body.expected===0?0:version(body.expected);
  const last=expected?await db.prepare("SELECT payload FROM revisions WHERE kind=? AND id=? AND version=?").bind(kind,id,expected).first():null;
  if(expected&&!last)throw new HttpError(409,"元の版が見つかりません。");
  const previous=last?decode(last.payload):{};
  let data;
  if(action==="restore"){
    const row=await db.prepare("SELECT payload FROM revisions WHERE kind=? AND id=? AND version=?").bind(kind,id,version(body.version)).first();
    if(!row)throw new HttpError(404,"復元する版が見つかりません。");
    data=restoreDateSettings(decode(row.payload),previous);
  }else if(action==="delete"){
    if(!last)throw new HttpError(404,"削除するコンテンツが見つかりません。");
    data={...previous,deleted:true,move:null};
  }else{
    const move=body.move==null||body.move===""?null:urlID(body.move);
    if(move===id)throw new HttpError(400,"自分自身の後ろには移動できません。");
    data={...previous,entry:normalize(kind,id,body.entry,previous.entry),deleted:false,move,publishedOnOverride:dateOverride(body.publishedOnOverride??previous.publishedOnOverride)};
  }
  return json(await transition(db,kind,id,expected,data));
}

export default {async fetch(request,env){
    try{
      const url=new URL(request.url);
      if(!env.CMS_ORIGIN||url.origin!==env.CMS_ORIGIN)throw new HttpError(403,"このホストにはアクセスできません。");
      const claim=await identity(request,env);
      if(url.pathname.startsWith("/api/"))return secure(await api(request,url,claim,env));
      if(!["GET","HEAD"].includes(request.method))throw new HttpError(405,"この操作は許可されていません。");
      return secure(await env.ASSETS.fetch(request));
    }catch(error){
      if(error instanceof HttpError) return secure(json({error:error.message},error.status));
      console.error("CMS request failed",error?.name);
      return secure(json({error:"操作を完了できませんでした。設定や接続を確認してください。"},500));
    }
}};

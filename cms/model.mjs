export const promptServices = {zeta:"zeta",pixai:"PixAI",nai:"NAI（NovelAI）"};
export const schemas = {
  prompt: { file: "prompts.txt", fields: { title:"タイトル",category:"カテゴリー",description:"説明文",prompt:"POSITIVE PROMPT",image:"GENERATION SAMPLES / 生成サンプル画像",tags:"タグ" }, required:["title","category","prompt"], arrays:["tags"], images:["image"] },
  character: { file:"characters.txt", fields:{ name:"名前",en:"英字表記",summary:"短い紹介文",image:"メイン画像",profile:"公開プロフィール",fashion:"服装",spotify:"Spotify プレイリスト",zeta:"zeta URL",gallery:"ギャラリー画像" }, required:["name"], arrays:["gallery"],images:["image","gallery"] },
  guide: { file:"guides.txt", fields:{ title:"タイトル",en:"英字タイトル",category:"カテゴリー",summary:"短い紹介文",body:"解説本文",prompt:"コピー用プロンプト",images:"参考画像",links:"参考リンク" }, required:["title","prompt"],arrays:["images","links"],images:["images"] },
};
export const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
export const imagePath = /^cms-media\/[a-f0-9]{64}\.(?:jpg|png|webp)$/;
export const assetKey = /^draft-media\/[a-f0-9]{64}\.(?:jpg|png|webp)$/;
export const shaPattern = /^[a-f0-9]{40}$/;
export class HttpError extends Error {
  constructor(status,message){ super(message); this.status=status; }
}
export function schema(kind) {
  if (!Object.hasOwn(schemas,kind)) throw new HttpError(400,"種別が不正です。");
  return schemas[kind];
}
function fail(message){ throw new HttpError(400,message); }
function link(value, relative=false, draft=false) {
  if (!value) return;
  if (draft && assetKey.test(value)) return;
  if (relative && !/[:%\\?#\s\u0000-\u001f]/u.test(value) &&
      value.split("/").every(part=>part && !part.startsWith("."))) return;
  let url;
  try { url=new URL(value); } catch { fail("URL または画像パスが不正です。"); }
  if(url.protocol!=="https:" || url.username || url.password) fail("HTTPS URL を指定してください。");
}
export function normalize(kind,id,input,base={}, { legacy=false }={}) {
  const spec=schema(kind);
  if (!idPattern.test(id) || !input || typeof input!=="object" || Array.isArray(input)) fail("登録データが不正です。");
  const entry={...base,id};
  for(const key of Object.keys(spec.fields)) {
    const value=input[key] ?? (spec.arrays.includes(key)?[]:"");
    if (spec.arrays.includes(key)) {
      if(!Array.isArray(value)||value.length>50||value.some(x=>typeof x!=="string"||x.length>2048)) fail("リスト項目が不正です。");
    } else if(typeof value!=="string" || value.length>(["prompt","body","profile","fashion"].includes(key)?100000:2048)) fail("入力項目の型または長さが不正です。");
    if(spec.required.includes(key) && !value.trim()) fail(`${spec.fields[key]}を入力してください。`);
    if(!legacy) {
      if(spec.images.includes(key)) for(const ref of [].concat(value)) link(ref,true,true);
      if(key==="links"||key==="zeta") for(const ref of [].concat(value)) link(ref);
      if(key==="spotify"&&value) {
        link(value);
        const url=new URL(value);
        if(url.origin!=="https://open.spotify.com"||!/^\/(?:embed\/)?playlist\/[A-Za-z0-9]+\/?$/.test(url.pathname)) fail("Spotify のプレイリスト URL を指定してください。");
      }
    }
    // Keep absent optional fields absent when importing legacy records.
    if(!legacy || Object.hasOwn(input,key)) entry[key]=value;
  }
  if(kind==="prompt") normalizePromptDetails(entry,input,legacy);
  if(new TextEncoder().encode(JSON.stringify(entry)).length>800000) fail("登録データが大きすぎます。");
  return entry;
}
function normalizePromptDetails(entry,input,legacy) {
  const service=input.service ?? "";
  if(typeof service!=="string"||(service!==""&&!Object.hasOwn(promptServices,service))) fail("生成サービスが不正です。");
  const extras={service};
  for(const key of ["negativePrompt","generationNotes"]) {
    const value=input[key]??"";
    if(typeof value!=="string"||value.length>100000) fail("生成設定またはプロンプトが長すぎます。");
    extras[key]=value;
  }
  for(const [key,label,body,limit] of [
    ["characterPrompts","name","prompt",100000],
    ["generationSettingsImages","caption","image",2048],
  ]) {
    const values=input[key]??[];
    if(!Array.isArray(values)||values.length>24) fail("各リストは24件までです。");
    extras[key]=values.map(row=>{
      if(!row||Array.isArray(row)||typeof row!=="object"||typeof row[body]!=="string"||
        !row[body].trim()||row[body].length>limit||
        (row[label]!=null&&(typeof row[label]!=="string"||row[label].length>2048))) fail("リストの入力内容を確認してください。");
      if(body==="image")link(row.image,true,true);
      return {[body]:row[body],[label]:row[label]??""};
    });
  }
  for(const [key,value] of Object.entries(extras)) {
    if(!Object.hasOwn(input,key))continue;
    if(!legacy&&(value===""||Array.isArray(value)&&!value.length)&&!Object.hasOwn(entry,key))continue;
    entry[key]=value;
  }
}
export function parseCollection(kind,text) {
  let entries;
  try { entries=JSON.parse(text.replace(/^\uFEFF/,"")); } catch { fail("登録ファイルの JSON が不正です。"); }
  if(!Array.isArray(entries)||new Set(entries.map(x=>x?.id)).size!==entries.length) fail("登録データまたは ID が不正です。");
  return entries.map(entry=>normalize(kind,entry?.id,entry,entry,{legacy:true}));
}
export function applySelection(rows,id,payload) {
  const output=rows.slice(), index=output.findIndex(x=>x.id===id);
  if(payload.deleted) {
    if(index>=0) output.splice(index,1);
    return output;
  }
  if(index>=0) output[index]=payload.entry;
  else output.push(payload.entry);
  if(payload.move) {
    if(payload.move===id) fail("移動先が不正です。");
    const current=output.findIndex(x=>x.id===id);
    if(payload.move!=="first"&&!output.some(x=>x.id===payload.move)) throw new HttpError(409,"移動先が対象ブランチにありません。");
    output.splice(current,1);
    const target=payload.move==="first"?0:output.findIndex(x=>x.id===payload.move)+1;
    output.splice(target,0,payload.entry);
  }
  return output;
}

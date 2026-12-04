const $=id=>document.getElementById(id);
const site="https://hamshena-404.github.io/ham404-cms-sandbox/";
const state={kind:"prompt",items:[],record:null,dirty:false,session:null,operation:null,busy:false};
const status=text=>{$("status").textContent=text;};
const errors=["page-error","editor-error","modal-error"];
function clearErrors(){
  for(const id of errors){
    $(id).hidden=true;
    $(id).textContent="";
  }
}
function showError(message){
  const id=$("modal").open?"modal-error":$("editor").hidden?"page-error":"editor-error";
  const alert=$(id);
  alert.hidden=false;
  alert.textContent=message;
  alert.focus();
}
const setDirty=value=>{state.dirty=value;};
const safeOpen=()=>!state.dirty||confirm("未保存の変更を破棄しますか？");
const type=()=>state.session.schemas[state.kind];
const itemName=row=>row?.payload.entry?.title||row?.payload.entry?.name||"新規登録";
const specPath=(action,id)=>"/api/"+action+"/"+state.kind+(id?"/"+id:"");
const rowsSort=(a,b)=>(a.payload.initialOrder??999999)-(b.payload.initialOrder??999999);
const element=(tag,text)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;return e;};
async function api(path,body) {
  const headers={};
  if(body!==undefined){
    headers["X-CMS-CSRF"]=state.session.csrf;
    headers["Content-Type"]=body instanceof Blob?body.type:"application/json";
  }
  const response=await fetch(path,{method:body===undefined?"GET":"POST",headers,
    body:body===undefined||body instanceof Blob?body:JSON.stringify(body),cache:"no-store",redirect:"error"});
  const json=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(json.error||`操作に失敗しました（HTTP ${response.status}）。認証または通信を確認してください。`);
  return json;
}
function run(task){
  return async event=>{
    event?.preventDefault();
    if(state.busy)return;
    state.busy=true;
    clearErrors();
    try{await task(event);}catch(error){showError(error.message||"操作に失敗しました。");}
    finally{state.busy=false;}
  };
}
function token(row){
  if(row.payload.deleted)return row.published===row.version?"削除済み":"削除予定";
  if(row.published===row.version)return "公開済み";
  if(row.published)return "公開版から変更あり";
  return "未公開";
}
function renderList(){
  const query=$("search").value.trim().toLowerCase(),filter=$("filter").value,category=$("category-filter").value;
  const options=[...new Set(state.items.map(r=>r.payload.entry?.category).filter(Boolean))];
  $("category-label").hidden=!Object.hasOwn(type().fields,"category");
  $("category-filter").replaceChildren(new Option("すべて",""),...options.map(x=>new Option(x,x)));
  if(options.includes(category))$("category-filter").value=category;
  const visible=state.items.filter(row=>{
    if(filter==="deleted"&&!row.payload.deleted||filter==="modified"&&row.published===row.version)return false;
    if($("category-filter").value&&row.payload.entry?.category!==$("category-filter").value)return false;
    return JSON.stringify(row.payload.entry).toLowerCase().includes(query);
  });
  $("entries").replaceChildren(...visible.map(row=>{
    const li=element("li"),button=element("button",itemName(row));
    button.append(element("small",`v${row.version} · ${token(row)}${row.previewed===row.version?" · 制作コミット済み":""}`));
    button.setAttribute("aria-pressed",String(row.id===state.record?.id));
    button.onclick=()=>{if(!state.busy&&safeOpen())open(row);};
    li.append(button);return li;
  }));
  if(!visible.length)$("entries").append(element("li","一致するコンテンツはありません。"));
}
async function list(){
  const rows=(await api(specPath("items"))).sort(rowsSort);
  for(const row of rows.filter(r=>r.payload.move).sort((a,b)=>a.sequence-b.sequence)){
    const anchor=row.payload.move;
    if(anchor!=="first"&&!rows.some(other=>other.id===anchor))continue;
    rows.splice(rows.indexOf(row),1);
    rows.splice(anchor==="first"?0:rows.findIndex(other=>other.id===anchor)+1,0,row);
  }
  state.items=rows;
  renderList();
}
function imageURL(value){
  if(/^draft-media\/[a-f0-9]{64}\.(jpg|png|webp)$/.test(value))return "/api/media/"+value;
  try{const url=new URL(value,site);return url.protocol==="https:"&&!url.username&&!url.password?url.href:null;}
  catch{return null;}
}
function attachment(field,input){
  const container=element("div"),label=element("label","画像を選択");
  const file=element("input");file.type="file";file.accept="image/jpeg,image/png,image/webp,image/heic,image/heif";
  const figures=element("div");
  function show(){
    figures.replaceChildren();
    for(const ref of (type().arrays.includes(field)?input.value.split("\n"):[input.value])){
      const url=ref.trim()&&imageURL(ref.trim());if(!url)continue;
      const figure=element("figure"),img=element("img");
      img.alt="登録画像";img.loading="lazy";img.referrerPolicy="no-referrer";img.src=url;
      figure.append(img);figures.append(figure);
    }
  }
  file.onchange=run(async()=>{
    const photo=file.files[0];if(!photo)return;
    let converted=photo;
    if(!["image/jpeg","image/png","image/webp"].includes(photo.type)||photo.size>4*1024*1024){
      const url=URL.createObjectURL(photo);
      try {
        const img=new Image();img.src=url;await img.decode();
        const factor=Math.min(1,2400/Math.max(img.naturalWidth,img.naturalHeight));
        const canvas=element("canvas");canvas.width=Math.max(1,Math.round(img.naturalWidth*factor));canvas.height=Math.max(1,Math.round(img.naturalHeight*factor));
        canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height);
        converted=await new Promise(resolve=>canvas.toBlob(resolve,"image/webp",.88));
        if(!converted)throw new Error();
      }catch{throw new Error("この画像は変換できません。JPEG・PNG・WebP を選択してください。");}
      finally{URL.revokeObjectURL(url);}
    }
    const image=await api("/api/upload",converted);
    input.value=type().arrays.includes(field)?[input.value.trim(),image.key].filter(Boolean).join("\n"):image.key;
    file.value="";setDirty(true);show();status("画像を非公開で保存しました。下書きを保存すると本文に関連付けられます。");
  });
  input.addEventListener("change",show);
  label.append(file);container.append(label,figures);show();return container;
}
function promptList(title,key,rows,{note,body,image=false}){
  const group=element("fieldset"),list=element("div"),add=element("button","追加");
  group.id=key;group.append(element("legend",title),list,add);add.type="button";
  function append(row={}){
    if(list.children.length>=24){status("各リストは24件までです。");return;}
    const line=element("div"),noteLabel=element("label",note),bodyLabel=element("label",body);
    const noteInput=element("input"),bodyInput=element(image?"input":"textarea");
    line.className="prompt-row";noteInput.dataset.note="";bodyInput.dataset.body="";
    noteInput.value=row[image?"caption":"name"]??"";bodyInput.value=row[image?"image":"prompt"]??"";
    noteLabel.append(noteInput);bodyLabel.append(bodyInput);
    line.append(bodyLabel,noteLabel);
    if(image)line.append(attachment("generationSettingsImage",bodyInput));
    const actions=element("div");actions.className="row";
    for(const [caption,change] of [
      ["↑ 上へ",()=>{if(line.previousElementSibling)list.insertBefore(line,line.previousElementSibling);}],
      ["↓ 下へ",()=>{if(line.nextElementSibling)list.insertBefore(line.nextElementSibling,line);}],
      ["削除",()=>line.remove()],
    ]){
      const button=element("button",caption);button.type="button";
      button.onclick=()=>{if(!state.busy){change();setDirty(true);}};
      actions.append(button);
    }
    line.append(actions);list.append(line);
  }
  add.onclick=()=>{if(!state.busy){append();setDirty(true);}};
  rows.forEach(append);
  return group;
}
function promptFields(entry){
  const fields=$("fields");
  const label=element("label","生成サービス"),service=element("select");service.id="field-service";
  service.append(new Option("未設定",""),...Object.entries(state.session.promptServices).map(([key,text])=>new Option(text,key)));
  service.value=entry.service??"";label.append(service);
  fields.insertBefore(label,$("field-prompt").closest("label"));
  const negative=element("label"),negativeText=element("span"),input=element("textarea");
  input.id="field-negativePrompt";input.value=entry.negativePrompt??"";negative.append(negativeText,input);
  $("field-prompt").closest("label").after(negative);
  const characters=promptList("CHARACTER PROMPT","characterPrompts",entry.characterPrompts??[],
    {note:"キャラクター名（任意）",body:"CHARACTER PROMPT"});
  negative.after(characters);
  const notesLabel=element("label","生成設定・補足情報（任意）"),notes=element("textarea");
  notes.id="field-generationNotes";notes.value=entry.generationNotes??"";notesLabel.append(notes);
  fields.append(promptList("GENERATION SETTINGS","generationSettingsImages",entry.generationSettingsImages??[],
    {note:"キャプション（任意）",body:"設定画像の URL またはパス",image:true}),notesLabel);
  function show(){
    characters.hidden=service.value!=="nai";
    negativeText.textContent=service.value==="nai"?"NEGATIVE PROMPT（UC）":"NEGATIVE PROMPT";
  }
  service.addEventListener("change",show);show();
}
function promptValues(){
  const read=(id,body,note)=>[...$(id).querySelectorAll(".prompt-row")].map(row=>({
    [body]:row.querySelector("[data-body]").value,
    [note]:row.querySelector("[data-note]").value,
  })).filter(row=>row[body].trim()||row[note].trim());
  return {
    service:$("field-service").value,
    negativePrompt:$("field-negativePrompt").value,
    generationNotes:$("field-generationNotes").value,
    characterPrompts:read("characterPrompts","prompt","name"),
    generationSettingsImages:read("generationSettingsImages","image","caption").map(row=>({...row,image:row.image.trim()})),
  };
}
const jstTime = new Intl.DateTimeFormat("ja-JP", {
  timeZone:"Asia/Tokyo", year:"numeric", month:"2-digit", day:"2-digit",
  hour:"2-digit", minute:"2-digit", second:"2-digit", hourCycle:"h23"
});
function displayTime(value){
  if(!value)return "";
  const utc=/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
    ? value.replace(" ","T")+"Z" : value;
  const date=new Date(utc);
  return Number.isNaN(date.valueOf())?"":jstTime.format(date)+" JST";
}
function open(row){
  clearErrors();
  state.record=row;
  state.operation=row?.operation??null;
  setDirty(false);
  $("editor").hidden=false;$("work").classList.add("editing");
  $("heading").textContent=itemName(row);
  $("fields").replaceChildren();
  $("published-on").value=row?.payload.publishedOnOverride??"";
  $("saved-at").textContent=row?.created?"保存日時 "+displayTime(row.created):"";
  $("update-date").checked=true;
  $("update-date-choice").hidden=!row?.version;
  const spec=type();
  for(const [field,title] of Object.entries(spec.fields)){
    const label=element("label",title);
    const input=element(spec.arrays.includes(field)||["prompt","description","body","summary","profile","fashion"].includes(field)?"textarea":"input");
    input.id="field-"+field;input.required=spec.required.includes(field);
    const value=row?.payload.entry?.[field]??"";
    input.value=Array.isArray(value)?value.join(field==="tags"?", ":"\n"):value;
    label.append(input);$("fields").append(label);
    if(spec.images.includes(field))$("fields").append(attachment(field,input));
  }
  if(state.kind==="prompt")promptFields(row?.payload.entry??{});
  $("move").replaceChildren(new Option("既存の順番を維持",""),new Option("先頭へ","first"),
    ...state.items.filter(x=>x.id!==row?.id&&!x.payload.deleted).map(x=>new Option(itemName(x)+" の後ろ",x.id)));
  $("move").value=row?.payload.move??"";
  $("actions").hidden=!row?.version;$("release").hidden=!row?.version;
  $("delete").disabled=Boolean(row?.payload.deleted);
  $("publish").disabled=!state.session.productionEnabled;
  $("check").hidden=!state.operation;
  $("release-status").textContent="";
  renderList();
}
function returnList(){clearErrors();state.record=null;setDirty(false);$("editor").hidden=true;$("work").classList.remove("editing");renderList();}
function values(){
  const spec=type();
  const original=Object.fromEntries(Object.keys(spec.fields).map(field=>{
    const text=$("field-"+field).value;
    return [field,spec.arrays.includes(field)?text.split(field==="tags"?/[,、]/:/\r?\n/).map(x=>x.trim()).filter(Boolean):text];
  }));
  return state.kind==="prompt"?{...original,...promptValues()}:original;
}
async function saved(action,record,params){
  const row=await api(specPath(action,record?.id??crypto.randomUUID()),{expected:record?.version??0,...params});
  setDirty(false);await list();open(state.items.find(item=>item.id===row.id));status("非公開の下書きに保存しました。");
}
function modal(title,content,execute=null,button="実行"){
  $("modal-heading").textContent=title;$("modal-content").replaceChildren(...content);
  $("confirm-modal").hidden=!execute;$("confirm-modal").textContent=button;
  $("confirm-modal").onclick=execute?run(execute):null;
  if(!$("modal").open)$("modal").showModal();
}
async function check(){
  if(!state.operation)return;
  const value=await api("/api/operation/"+state.operation);
  const message={planned:"差分確認後の実行待ち",committing:"コミットを処理中",committed:"GitHub コミット済み",unknown:"コミットの成否を確認できません",conflict:"ブランチの更新を検出しました"}[value.state];
  const detail=[message,value.commit_sha,value.created?"反映受付 "+displayTime(value.created):""].filter(Boolean);
  for(const item of value.status?.items??[]) detail.push(`${item.name} ${item.result??item.status}`);
  if(value.verified){detail.push("公開データを確認済み");await list();}
  $("release-status").textContent=detail.join(" / ");
  for(const item of value.status?.items??[]){
    if(!item.url)continue;
    const url=new URL(item.url);
    if(!["https://github.com","https://dash.cloudflare.com"].includes(url.origin))continue;
    const link=element("a",item.name+" の結果 ↗");
    link.href=url.href;link.target="_blank";link.rel="noopener noreferrer";
    $("release-status").append(" · ",link);
  }
  if(value.status?.items?.some(x=>x.result&&x.result!=="success"))
    showError("デプロイが成功していません。ビルド結果を確認してください。");
  else if(value.status?.ready&&value.target==="production"&&!value.verified)
    status("Pages ビルドは成功しました。公開データの一致を確認中です。");
}
async function plan(target) {
  if(state.dirty)throw new Error("先に下書きを保存してください。");
  const row=state.record;
  const change=await api(specPath("plan",row.id),{target,version:row.version,updateDate:$("update-date").checked});
  state.operation=change.id;$("check").hidden=false;
  const summary=element("p",`${change.branch} / ${change.file} / 順番 ${change.oldPosition||"なし"} → ${change.newPosition||"なし"}`);
  const images=element("p","追加画像 "+(change.images.join("、")||"なし"));
  const before=element("pre",JSON.stringify(change.before,null,2)),after=element("pre",JSON.stringify(change.after,null,2));
  const note=element("p",target==="preview"?"この反映で本文と対象画像が公開 GitHub リポジトリに記録されます。":"この操作は対象1件を GitHub Pages の公開元に反映します。");
  modal(target==="preview"?"制作版への反映":"本番公開",[
    note,summary,images,element("h3","変更前"),before,element("h3","変更後"),after
  ],async()=>{
    $("modal").close();
    await api("/api/commit",{plan:change.id});
    await check();
  },target==="preview"?"制作版に反映":"選択した版を本番公開");
}
$("kinds").onclick=run(async e=>{
  const kind=e.target.closest("[data-kind]")?.dataset.kind;
  if(!kind||kind===state.kind||!safeOpen())return;
  returnList();state.kind=kind;state.items=[];$("entries").replaceChildren();
  $("search").value="";$("filter").value="";$("category-filter").value="";
  for(const button of $("kinds").querySelectorAll("button"))button.setAttribute("aria-pressed",String(button.dataset.kind===kind));
  await list();
});
$("form").oninput=()=>setDirty(true);
$("form").onsubmit=run(()=>saved("save",state.record,{entry:values(),move:$("move").value,publishedOnOverride:$("published-on").value}));
$("new").onclick=()=>{if(!state.busy&&safeOpen())open(null);};
$("back").onclick=()=>{if(!state.busy&&safeOpen())returnList();};
$("reload").onclick=run(async()=>{if(safeOpen()){returnList();await list();status("一覧を更新しました。");}});
$("search").oninput=renderList;$("filter").onchange=renderList;$("category-filter").onchange=renderList;
$("duplicate").onclick=run(async()=>{
  if(state.dirty)throw new Error("先に下書きを保存してください。");
  const entry={...state.record.payload.entry},key=state.kind==="character"?"name":"title";
  entry[key]+="（複製）";
  await saved("save",null,{entry});
});
$("delete").onclick=run(async()=>{
  if(state.dirty)throw new Error("先に下書きを保存してください。");
  if(confirm(itemName(state.record)+" を削除予定にしますか？"))await saved("delete",state.record,{});
});
$("history").onclick=run(async()=>{
  if(state.dirty)throw new Error("先に下書きを保存してください。");
  const record=state.record,history=await api(specPath("items",record.id));
  modal("版履歴",history.map(row=>{
    const p=element("p"),button=element("button",`v${row.version} · ${displayTime(row.created)}${row.payload.deleted?" · 削除":""} を復元`);
    button.disabled=row.version===record.version;
    button.onclick=run(async()=>{await saved("restore",record,{version:row.version});$("modal").close();});
    p.append(button);return p;
  }));
});
$("seed").onclick=run(async()=>{if(!safeOpen())return;returnList();const data=await api(specPath("seed"),{});await list();status(`本番の ${data.count} 件を照合しました。`);});
$("import").onchange=run(async e=>{
  const file=e.target.files[0];if(!file||!safeOpen())return;
  if(file.size>780000)throw new Error("取り込みファイルが大きすぎます。");
  returnList();const result=await api(specPath("import"),{data:await file.text()});await list();status(`${result.count} 件を照合しました。`);e.target.value="";
});
$("stage").onclick=run(()=>plan("preview"));$("publish").onclick=run(()=>plan("production"));$("check").onclick=run(check);
$("close-modal").onclick=()=>$("modal").close();
window.addEventListener("beforeunload",event=>{if(state.dirty){event.preventDefault();event.returnValue="";}});
run(async()=>{
  state.session=await api("/api/session");
  const preview=state.session.preview;
  if(preview){$("preview").href=preview;$("preview").hidden=false;}
  $("kinds").querySelector('[data-kind="prompt"]').setAttribute("aria-pressed","true");
  await list();$("work").hidden=false;status("一覧を読み込みました。");
})();

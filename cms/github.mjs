import {appJWT,base64,unbase64} from "./security.mjs";
import {HttpError,shaPattern} from "./model.mjs";
const api="https://api.github.com";
const enc=new TextEncoder();
export const text64=value=>base64(enc.encode(value));
async function request(url,token,options={}) {
  const response=await fetch(api+url,{
    method:options.body?"POST":"GET",redirect:"manual",
    headers:{"User-Agent":"ham404-cms","Accept":"application/vnd.github+json","Content-Type":"application/json",
      ...(token?{Authorization:"Bearer "+token}:{})},
    ...(options.body?{body:JSON.stringify(options.body)}:{}),
  });
  if(response.status===404&&options.optional)return null;
  if(!response.ok) throw new HttpError(502,`GitHub との通信に失敗しました（HTTP ${response.status}）。`);
  return response.json();
}
export function targetBranch(env,target) {
  if(env.GITHUB_REPOSITORY!=="HamShena-404/ham404-cms-sandbox") throw new HttpError(403,"検証リポジトリ以外への書き込みはできません。");
  if(target==="preview"&&env.PREVIEW_BRANCH==="feature/preview-environment") return env.PREVIEW_BRANCH;
  if(target==="production"&&env.ENABLE_SANDBOX==="true"&&env.PRODUCTION_BRANCH==="main") return env.PRODUCTION_BRANCH;
  throw new HttpError(403,"この反映先への書き込みは無効です。");
}
let readToken;
export function repoApi(env) {
  const repo=env.GITHUB_REPOSITORY;
  if(!/^[\w-]+\/[\w.-]+$/.test(repo??"")) throw new HttpError(503,"リポジトリ設定を確認してください。");
  const root="/repos/"+repo;
  const parts=path=>path.split("/").map(encodeURIComponent).join("/");
  async function authorize(scope) {
    const installation=env.GITHUB_INSTALLATION_ID;
    if(!/^\d+$/.test(installation??"")) throw new HttpError(503,"GitHub App の Install ID が未設定です。");
    const {token,expires_at}=await request("/app/installations/"+installation+"/access_tokens",await appJWT(env),{
      body:{repositories:[repo.split("/")[1]],permissions:scope==="write"?{contents:"write"}:{contents:"read",checks:"read",actions:"read"}},
    });
    if(!token)throw new HttpError(502,"GitHub App の認証に失敗しました。");
    return {token,expires:Date.parse(expires_at),repo,installation};
  }
  async function read(url,options) {
    if(!env.GITHUB_APP_PRIVATE_KEY) return request(url,null,options);
    if(readToken?.repo!==repo||readToken.installation!==env.GITHUB_INSTALLATION_ID||readToken.expires<Date.now()+60000) readToken=await authorize("read");
    return request(url,readToken.token,options);
  }
  return {
    async head(branch) {
      const sha=(await read(root+"/git/ref/heads/"+parts(branch))).object?.sha;
      if(!shaPattern.test(sha??""))throw new HttpError(502,"ブランチの SHA を確認できません。");
      return sha;
    },
    async file(path,sha,optional=false) {
      const item=await read(root+"/contents/"+parts(path)+"?ref="+encodeURIComponent(sha),{optional});
      if(!item)return null;
      if(item.encoding!=="base64"||typeof item.content!=="string") throw new HttpError(502,"GitHub のファイル形式を確認できません。");
      return new TextDecoder().decode(unbase64(item.content.replace(/\s/g,"")));
    },
    async fileExists(path,sha) {
      return Boolean(await read(root+"/contents/"+parts(path)+"?ref="+encodeURIComponent(sha),{optional:true}));
    },
    async recent(branch){
      return read(root+"/commits?sha="+encodeURIComponent(branch)+"&per_page=50");
    },
    async status(target,sha){
      if(target==="production") {
        const body=await read(root+"/actions/runs?branch=main&head_sha="+sha);
        const items=body.workflow_runs.filter(x=>x.name==="pages build and deployment").slice(0,1);
        return {ready:items[0]?.conclusion==="success",items:items.map(x=>({name:x.name,status:x.status,result:x.conclusion,url:x.html_url}))};
      }
      const body=await read(root+"/commits/"+sha+"/check-runs?filter=latest&per_page=100");
      const names=[env.PREVIEW_CONTROL_CHECK||"Workers Builds: ham404-preview-control",env.PREVIEW_SITE_CHECK||"Workers Builds: ham404-preview-site"];
      const items=names.map(name=>body.check_runs.find(x=>x.name===name&&x.app?.slug==="cloudflare-workers-and-pages"))
        .map((item,i)=>item?{name:names[i],status:item.status,result:item.conclusion,url:item.details_url}:{name:names[i],status:"waiting"});
      return {ready:items.every(x=>x.result==="success"),items};
    },
    async commit(branch,head,files,id){
      const [owner,name]=repo.split("/");
      const {token}=await authorize("write");
      const result=await request("/graphql",token,{body:{
        query:`mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}`,
        variables:{input:{branch:{repositoryNameWithOwner:owner+"/"+name,branchName:branch},expectedHeadOid:head,
          message:{headline:"Ham_404 CMS "+id},fileChanges:{additions:files}}}
      }});
      const sha=result.data?.createCommitOnBranch?.commit?.oid;
      if(!shaPattern.test(sha??"")) throw new HttpError(409,"GitHub コミットを確定できません。ブランチと権限を確認してください。");
      return sha;
    },
  };
}

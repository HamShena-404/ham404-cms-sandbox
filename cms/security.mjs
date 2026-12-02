import {HttpError} from "./model.mjs";
const enc=new TextEncoder();
const decoder=new TextDecoder();
export function base64(bytes) {
  if(typeof bytes.toBase64==="function")return bytes.toBase64();
  let result="";
  for(let i=0;i<bytes.length;i+=12288) result+=btoa(String.fromCharCode(...bytes.subarray(i,i+12288)));
  return result;
}
export const unbase64=value=>Uint8Array.from(atob(value),x=>x.charCodeAt(0));
const b64url=bytes=>base64(bytes).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const urlBytes=value=>unbase64(value.replaceAll("-","+").replaceAll("_","/"));
export async function hash(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(b=>b.toString(16).padStart(2,"0")).join("");
}
let cachedKeys;
async function keys(issuer,fetcher,refresh=false) {
  if(!refresh&&cachedKeys?.issuer===issuer&&cachedKeys.exp>Date.now()) return cachedKeys.keys;
  const response=await fetcher(issuer+"/cdn-cgi/access/certs",{redirect:"manual"});
  if(!response.ok) throw new Error("Access keys unavailable");
  const result=(await response.json()).keys;
  if(!Array.isArray(result)) throw new Error("Invalid Access keys");
  cachedKeys={issuer,keys:result,exp:Date.now()+300000};
  return result;
}
export async function identity(request,env,fetcher=fetch) {
  try {
    const issuer=env.ACCESS_ISSUER;
    if(!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer??"")||!env.ACCESS_AUD||!env.OWNER_EMAIL) throw new Error();
    const token=request.headers.get("Cf-Access-Jwt-Assertion")??"";
    const [head,payload,signature,extra]=token.split(".");
    if(token.length>12000||extra!==undefined||!head||!payload||!signature) throw new Error();
    const header=JSON.parse(decoder.decode(urlBytes(head)));
    const claim=JSON.parse(decoder.decode(urlBytes(payload)));
    const now=Date.now()/1000;
    if(header.alg!=="RS256"||typeof header.kid!=="string"||claim.iss!==issuer||
       !Array.isArray(claim.aud)||!claim.aud.includes(env.ACCESS_AUD)||
       !Number.isFinite(claim.exp)||claim.exp<=now||
       (claim.nbf!==undefined&&(!Number.isFinite(claim.nbf)||claim.nbf>now))||
       typeof claim.sub!=="string"||!claim.sub||
       claim.email?.toLowerCase()!==env.OWNER_EMAIL.toLowerCase()) throw new Error();
    let jwk=(await keys(issuer,fetcher)).find(k=>k.kid===header.kid);
    if(!jwk) jwk=(await keys(issuer,fetcher,true)).find(k=>k.kid===header.kid);
    if(!jwk) throw new Error();
    const key=await crypto.subtle.importKey("jwk",jwk,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
    if(!await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,urlBytes(signature),enc.encode(head+"."+payload))) throw new Error();
    return claim;
  } catch { throw new HttpError(403,"CMS の閲覧権限を確認できません。"); }
}
export async function csrfToken(claim,env) {
  if(!env.CSRF_KEY||env.CSRF_KEY.length<32) throw new HttpError(503,"CMS の書き込み設定が未完了です。");
  const key=await crypto.subtle.importKey("raw",enc.encode(env.CSRF_KEY),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC",key,enc.encode(claim.sub+"\n"+claim.exp))));
}
export async function enforceWrite(request,claim,env) {
  const expected=await csrfToken(claim,env);
  const supplied=request.headers.get("X-CMS-CSRF")??"";
  let difference=expected.length^supplied.length;
  for(let i=0;i<expected.length;i++) difference|=expected.charCodeAt(i)^(supplied.charCodeAt(i)||0);
  if(difference||!env.CMS_ORIGIN||new URL(request.url).origin!==env.CMS_ORIGIN||
     request.headers.get("Origin")!==env.CMS_ORIGIN) throw new HttpError(403,"書き込み元を確認できません。");
}
export async function limitedBody(request,limit) {
  if(Number(request.headers.get("Content-Length"))>limit||!request.body) throw new HttpError(413,"送信サイズが上限を超えています。");
  const reader=request.body.getReader(),chunks=[];
  let length=0;
  while(true) {
    const {value,done}=await reader.read();
    if(done) break;
    length+=value.length;
    if(length>limit){ await reader.cancel();throw new HttpError(413,"送信サイズが上限を超えています。"); }
    chunks.push(value);
  }
  const data=new Uint8Array(length);
  let offset=0;
  for(const part of chunks){data.set(part,offset);offset+=part.length;}
  return data;
}
export async function appJWT(env) {
  const raw=env.GITHUB_APP_PRIVATE_KEY?.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,"");
  if(!raw||!env.GITHUB_APP_ID) throw new HttpError(503,"GitHub App の設定が未完了です。");
  const key=await crypto.subtle.importKey("pkcs8",unbase64(raw),{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["sign"]);
  const now=Math.floor(Date.now()/1000);
  const prefix=[{alg:"RS256",typ:"JWT"},{iat:now-30,exp:now+480,iss:env.GITHUB_APP_ID}]
    .map(value=>b64url(enc.encode(JSON.stringify(value)))).join(".");
  return prefix+"."+b64url(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5",key,enc.encode(prefix))));
}

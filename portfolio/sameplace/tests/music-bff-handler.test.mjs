// Exercise the production Next route and JSON/origin/allowlist helpers. Only the
// Firebase Admin port and upstream backend are synthetic; no cloud credentials.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,before,test} from "node:test";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const host=createRequire(resolve(root,"frontend/package.json"));
const ts=host("typescript");
const next=host("next/server");
const {NextRequest}=next;
const lab="frontend/lib/portfolio-lab/";
const origin="http://127.0.0.1:18080";
const cookie="fixture-only-session";
const proof={meeting_id:"a".repeat(32),connection_id:"b".repeat(32),membership_id:"c".repeat(32)};
const write=["rooms","friday","decor","local_music_v2"];
const read=["rooms","friday","decor","local_music_v2_page"];
const keys=["NODE_ENV","VERCEL","BACKEND_ORIGIN","SAMEPLACE_ENABLED","PORTFOLIO_LAB_ENABLED","PORTFOLIO_LAB_ORIGIN"];
const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
let server,route,requests=[],upstream,backendOrigin;

function compile(path,dependencies={}){
 const source=readFileSync(resolve(root,path),"utf8");
 const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS},reportDiagnostics:true});
 assert.equal(js.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
 const module={exports:{}};
 // Restrict imports to the explicitly identified production helpers and ports.
 const require=(name)=>{assert.ok(Object.hasOwn(dependencies,name),`Unexpected module dependency: ${name}`);return dependencies[name];};
 new Function("require","module","exports",js.outputText)(require,module,module.exports);
 return module.exports;
}
function fixtureRoute(){
 return compile("frontend/app/portfolio/sameplace/api/[...operation]/route.ts",{
  "next/server":next,
  "@sameplace":compile("portfolio/sameplace/frontend/src/room-transport.ts"),
  "../../../../../lib/portfolio-lab/firebase-server":{
   isLabEnabled:()=>process.env.PORTFOLIO_LAB_ENABLED==="true",
   LAB_SESSION_COOKIE:"portfolio_lab_session",LAB_SESSION_MAX_AGE_MS:432000000,
   getLabAdminAuth:()=>{throw Error("Unexpected Firebase access in music route");}
  },
  "../../../../../lib/portfolio-lab/session-origin":compile(lab+"session-origin.ts"),
  "../../../../../lib/portfolio-lab/request-json":compile(lab+"request-json.ts"),
  "../../../../../lib/portfolio-lab/session-policy":compile(lab+"session-policy.ts")
 });
}
before(async()=>{
 process.env.NODE_ENV="test";delete process.env.VERCEL;
 process.env.SAMEPLACE_ENABLED="true";process.env.PORTFOLIO_LAB_ENABLED="true";process.env.PORTFOLIO_LAB_ORIGIN=origin;
 server=createServer((req,res)=>{
  const chunks=[];req.on("data",c=>chunks.push(c));req.on("end",()=>{
   const body=Buffer.concat(chunks).toString("utf8");
   requests.push({url:req.url,method:req.method,auth:req.headers.authorization,body,contentType:req.headers["content-type"]});
   res.writeHead(upstream.status,{"Content-Type":"application/json",...upstream.headers});res.end(JSON.stringify(upstream.body));
  });
 });
 await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
 backendOrigin=`http://127.0.0.1:${server.address().port}`;process.env.BACKEND_ORIGIN=backendOrigin;
 route=fixtureRoute();
});
after(async()=>{
 for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}
 if(server){server.closeAllConnections();await new Promise(ok=>server.close(ok));}
});
function reset(status=200,body={revision:7},headers={}){requests=[];upstream={status,body,headers};}
async function call(parts=write,{method="POST",body=JSON.stringify({...proof,op:"command",action:"play",payload:{},revision:1,request_id:"d".repeat(32)}),headers={},query="",withCookie=true}={}){
 const h=new Headers({origin,"content-type":"application/json",...(withCookie?{cookie:`sameplace_session=${cookie}`}:{})});
 for(const [k,v] of Object.entries(headers)){if(v===null)h.delete(k);else h.set(k,v);}
 const req=new NextRequest(`${origin}/portfolio/sameplace/api/${parts.join("/")}${query}`,{method,headers:h,...(method==="GET"?{}:{body})});
 const res=await route[method](req,{params:Promise.resolve({operation:parts})});
 assert.equal(res.headers.get("cache-control"),"no-store");assert.equal(res.headers.get("referrer-policy"),"no-referrer");assert.equal(res.headers.get("x-content-type-options"),"nosniff");
 return {status:res.status,body:await res.json(),headers:res.headers};
}
const rejected=async(parts,options,status)=>{const n=requests.length;const r=await call(parts,options);assert.equal(r.status,status);assert.equal(requests.length,n,"Rejected request reached backend");return r;};

test("feature off, wrong method and non-allowlisted music routes never reach backend",async()=>{
 reset();for(const flag of ["SAMEPLACE_ENABLED","PORTFOLIO_LAB_ENABLED"]){process.env[flag]="false";try{await rejected(write,{},404);await rejected(read,{},404);}finally{process.env[flag]="true";}}
 await rejected(write,{method:"GET"},404);await rejected(read,{method:"GET"},404);
 await rejected([...write,"extra"],{},404);await rejected(["rooms","../bad","decor","local_music_v2"],{},404);
});
test("same-origin, query, content type, JSON and session checks precede forwarding",async()=>{
 reset();await rejected(write,{query:"?x=1"},400);await rejected(write,{headers:{origin:null}},403);await rejected(write,{headers:{origin:"https://example.invalid"}},403);
 await rejected(write,{headers:{"content-type":"text/plain"}},415);await rejected(write,{body:"[1]"},422);await rejected(write,{body:"{"},422);
 await rejected(write,{withCookie:false},401);await rejected(write,{headers:{cookie:"sameplace_session=signed-out; portfolio_lab_session=fixture"}},401);
 await rejected(write,{headers:{cookie:"sameplace_session="+"x".repeat(8193)}},401);
});
test("actual UTF-8 body byte boundaries for shared write, shared read and legacy routes",async()=>{
 reset();const bodyAt=n=>{const prefix=JSON.stringify({op:"append",text:""});const base=Buffer.byteLength(prefix);return JSON.stringify({op:"append",text:"\u00e9".repeat(Math.floor((n-base)/2))+"x".repeat((n-base)%2)});};
 for(const [parts,limit] of [[write,36*1024],[read,16*1024],[["rooms","friday","decor","local_music"],16*1024]]){
  const body=bodyAt(limit);assert.equal(Buffer.byteLength(body),limit);const n=requests.length;assert.equal((await call(parts,{body})).status,200);assert.equal(requests.length,n+1);assert.deepEqual(JSON.parse(requests.at(-1).body),JSON.parse(body));
  const over=bodyAt(limit+1);await rejected(parts,{body:over},413);await rejected(parts,{body:"{}",headers:{"content-length":String(limit+1)}},413);
 }
});
test("valid command uses exact BFF route, cookie-derived authorization and body only",async()=>{
 reset();const body={...proof,op:"command",action:"play",payload:{},revision:1,request_id:"d".repeat(32)};
 const r=await call(write,{body:JSON.stringify(body),headers:{authorization:"Bearer ignored"}});assert.equal(r.status,200);assert.deepEqual(r.body,{revision:7});
 assert.deepEqual(requests,[{url:"/api/sameplace/"+write.join("/"),method:"POST",auth:`FirebaseSession ${cookie}`,body:JSON.stringify(body),contentType:"application/json"}]);
 reset();const view=await call(read,{body:JSON.stringify({...proof,op:"view"}),headers:{cookie:"portfolio_lab_session=fixture-fallback"}});assert.equal(view.status,200);assert.equal(requests[0].auth,"FirebaseSession fixture-fallback");assert.equal(requests[0].url,"/api/sameplace/"+read.join("/"));
});
test("backend status and safe headers are forwarded; raw validation input is redacted",async()=>{
 reset(422,{detail:[{input:"fixture-private-value",msg:"invalid"}]},{"X-Request-ID":"fixture_123"});const r=await call(write);assert.equal(r.status,422);assert.deepEqual(r.body,{detail:"INVALID_REQUEST"});assert.equal(r.headers.get("x-request-id"),"fixture_123");
 for(const status of [403,404,409,429,503]){reset(status,{detail:"FIXTURE_ERROR"},{"Retry-After":"60"});const out=await call(write);assert.equal(out.status,status);assert.deepEqual(out.body,{detail:"FIXTURE_ERROR"});assert.equal(out.headers.get("retry-after"),"60");}
 reset(500,{detail:"private upstream failure"});const out=await call(write);assert.equal(out.status,502);assert.deepEqual(out.body,{detail:"UNAVAILABLE"});
});
test("invalid backend origin and redirects fail closed without following target",async()=>{
 reset();for(const bad of [backendOrigin+"/wrong",backendOrigin+"?x=1",backendOrigin+"#fragment",backendOrigin.replace("http://","http://fixture@")]){process.env.BACKEND_ORIGIN=bad;try{const r=await call(write);assert.equal(r.status,502);assert.deepEqual(r.body,{detail:"UNAVAILABLE"});assert.equal(requests.length,0);}finally{process.env.BACKEND_ORIGIN=backendOrigin;}}
 reset(302,{}, {Location:backendOrigin+"/unexpected"});const r=await call(write);assert.equal(r.status,502);assert.deepEqual(r.body,{detail:"UNAVAILABLE"});assert.equal(requests.length,1);assert.equal(requests[0].url,"/api/sameplace/"+write.join("/"));
});

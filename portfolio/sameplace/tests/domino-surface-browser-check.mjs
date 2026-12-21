// Isolated actual React surface + production geometry/dispatcher. Mock transport/media,
// not a room admission, Firestore, websocket or AV test. Uses only host dependencies.
import assert from "node:assert/strict";
import {readFileSync,mkdirSync,writeFileSync} from "node:fs";
import {createRequire} from "node:module";
import {resolve,join} from "node:path";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const host=createRequire(resolve(root,"frontend/package.json"));
const ts=host("typescript"),{chromium}=host("@playwright/test");
const src=resolve(root,"portfolio/sameplace/frontend/src/activities"),ui=join(src,"domino-ui");
let css=readFileSync(join(ui,"domino.module.css"),"utf8").replace("url('./kitchen.webp')",`url(data:image/webp;base64,${readFileSync(join(ui,"kitchen.webp")).toString("base64")})`).replace("url('../preferans-ui/materials/pine.jpg')",`url(data:image/jpeg;base64,${readFileSync(join(src,"preferans-ui/materials/pine.jpg")).toString("base64")})`)+"\n"+readFileSync(join(src,"game-chrome.module.css"),"utf8");
for(const [file,mime] of [["slate-natural.jpg","image/jpeg"],["leather-natural.jpg","image/jpeg"],["shuffle-hand.webp","image/webp"],["shuffle-shadow.webp","image/webp"],["shuffle-fingers.webp","image/webp"],["goat-trophy.webp","image/webp"]])css=css.replaceAll(`url('./${file}')`,`url(data:${mime};base64,${readFileSync(join(ui,file)).toString("base64")})`);
const fixture=JSON.parse(readFileSync(resolve(root,"portfolio/sameplace/tests/domino-geometry.fixture.json"),"utf8"));
const sample=fixture.find(x=>x.topology==="central_four"&&x.board.length>=15).board.slice(0,15);
// Tiny closed, static CJS bundler: no next server, no runtime fetching or new package.
// React and ReactDOM are the installed host versions. Only these packages' static
// require graph is traversed; project imports have an explicit allowlist.
const modules=new Map();
function define(id,code,deps={}){modules.set(id,{code,deps});return id;}
function packageModule(path){
  if(modules.has(path))return path;
  let code=readFileSync(path,"utf8");const deps={};define(path,code,deps);
  // Select only production paths in the package entrypoints; never run devtools.
  code=code.replace(/if\s*\(process\.env\.NODE_ENV\s*===\s*['"]production['"]\)\s*\{([\s\S]*?)\}\s*else\s*\{[\s\S]*?\}/g,"$1");
  modules.get(path).code=code;
  const requireHere=createRequire(path);
  for(const match of code.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)){
    const request=match[1];assert.ok(request.startsWith(".")||["react","react-dom","scheduler","react/jsx-runtime"].includes(request),`Unexpected package dependency ${request}`);
    deps[request]=packageModule(requireHere.resolve(request));
  }
  return path;
}
const react=packageModule(host.resolve("react")),jsx=packageModule(host.resolve("react/jsx-runtime")),client=packageModule(host.resolve("react-dom/client"));
function source(id,path,deps){const result=ts.transpileModule(readFileSync(path,"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true},reportDiagnostics:true,fileName:path});assert.ok(!result.diagnostics?.some(d=>d.category===ts.DiagnosticCategory.Error),path);return define(id,result.outputText,{"react":react,"react/jsx-runtime":jsx,...deps});}
const cls=Object.fromEntries([...css.matchAll(/\.([a-zA-Z_][\w-]*)/g)].map(m=>[m[1],m[1]]));
define("media",`const R=require('react');exports.VideoTile=function({stream}){const ref=R.useRef(null);R.useEffect(()=>{if(ref.current)ref.current.srcObject=stream;},[stream]);return R.createElement('video',{ref,autoPlay:true,muted:true,playsInline:true});};exports.AvatarMicControl=()=>null;`,{react});
define("transport",`exports.RoomRequestError=class RoomRequestError extends Error{constructor(status,code){super(code);this.status=status;this.code=code;}};exports.roomRequest=(path,body,signal)=>window.harness.request(path,body,signal);`);
define("helpers",`exports.failure=e=>String(e?.message??e);`);
for(const name of ["geometry","pointer-model","sound","scene-layout","rules-model","board-presentation"])source(name,join(ui,name+".ts"),{});
source("dispatcher",join(src,"reliable-command.ts"),{});
source("launch-defaults",join(src,"launch-defaults.ts"),{});
source("room-switch",join(src,"../design-system/RoomSwitch.tsx"),{});
define("room-icon",`exports.RoomIcon=()=>null;`);
define("media-i18n",`exports.createTranslator=()=>key=>key;`);
source("media-entry",join(src,"../media/MediaEntry.tsx"),{"../i18n/messages":"media-i18n","../social/RoomIcon":"room-icon","./media.module.css":"css"});
define("link",`module.exports=function Link({children,...props}){return require('react').createElement('a',props,children);};`,{react});
define("room-dialog",`exports.RoomDialog=()=>null;`);
source("chrome",join(src,"GameChrome.ru.tsx"),{"./game-chrome.module.css":"css","../design-system/RoomDialog":"room-dialog","../social/RoomIcon":"room-icon"});
source("rules",join(ui,"DominoRules.ru.tsx"),{"./rules-model":"rules-model","./domino.module.css":"css"});
source("table-motion",join(src,"preferans-ui/table-motion.ts"),{});
source("paper-lift",join(src,"preferans-ui/paper-lift.ts"),{"./table-motion":"table-motion"});
source("avatar-media",join(src,"ui/PlayerAvatarMedia.tsx"),{"../../media/MediaPanel":"media"});
source("thinking-clock",join(src,"ui/ThinkingClock.ru.tsx"),{});
source("auto-deal",join(ui,"use-auto-deal.ts"),{"./scene-layout":"scene-layout"});
source("board-animation",join(ui,"board-animation.ts"),{"./board-presentation":"board-presentation"});
source("animation-runtime",join(src,"animation-runtime.ts"),{});
source("goat-model",join(ui,"goat-model.ts"),{"./board-presentation":"board-presentation"});
source("goat-scene",join(ui,"goat-scene.ts"),{"../animation-runtime":"animation-runtime","./goat-model":"goat-model","./sound":"sound"});
source("surface",join(ui,"DominoSurface.ru.tsx"),{"../../media/MediaPanel":"media","../../design-system/RoomSwitch":"room-switch","../../rooms/client":"transport","../../social/helpers":"helpers","../reliable-command":"dispatcher","../launch-defaults":"launch-defaults","./geometry":"geometry","./pointer-model":"pointer-model","./sound":"sound","./scene-layout":"scene-layout","./board-presentation":"board-presentation","./board-animation":"board-animation","./goat-scene":"goat-scene","./use-auto-deal":"auto-deal","./DominoRules.ru":"rules","../GameChrome.ru":"chrome","../game-chrome.module.css":"css","../../social/RoomIcon":"room-icon","next/link":"link","../preferans-ui/paper-lift":"paper-lift","../ui/PlayerAvatarMedia":"avatar-media","../ui/ThinkingClock.ru":"thinking-clock","./domino.module.css":"css"});
// The trusted checkout's CJS bodies are parsed and wrapped as native ES modules.
// IDs, dependency mappings, CSS classes and test data travel as data, never code.
const factory=ts.factory,printer=ts.createPrinter();
const jsSource=(name,code)=>ts.createSourceFile(name,code,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
const printModule=(file,statements)=>printer.printFile(factory.updateSourceFile(file,statements));
const fixtureOrigin="http://localhost:8765";
const fixtureResponses=new Map(),entries=[],imports=[],identifiers=[];
for(const [id,m] of modules){
  const i=entries.length,name=`fixture-module-${i}.js`,file=jsSource(name,m.code);
  assert.equal(file.parseDiagnostics.length,0,`Invalid fixture module: ${id}`);
  const parameters=["module","exports","require","process"].map(p=>factory.createParameterDeclaration(undefined,undefined,p));
  const wrapper=factory.createFunctionDeclaration([factory.createModifier(ts.SyntaxKind.ExportKeyword),factory.createModifier(ts.SyntaxKind.DefaultKeyword)],undefined,undefined,undefined,parameters,undefined,factory.createBlock(file.statements,true));
  fixtureResponses.set(`${fixtureOrigin}/${name}`,{contentType:"text/javascript",body:printModule(file,[wrapper])});
  const identifier=factory.createIdentifier(`module${i}`);
  imports.push(factory.createImportDeclaration(undefined,factory.createImportClause(false,identifier,undefined),factory.createStringLiteral(`./${name}`)));
  identifiers.push(identifier);
  entries.push({id,deps:m.deps});
}
const entry=jsSource("fixture-modules.js","");
fixtureResponses.set(`${fixtureOrigin}/fixture-modules.js`,{contentType:"text/javascript",body:printModule(entry,[...imports,factory.createExportAssignment(undefined,false,factory.createArrayLiteralExpression(identifiers))])});
async function installModules({entries,classes,react,client}){
  const {default:factories}=await import("/fixture-modules.js");
  const definitions=new Map(entries.map((entry,i)=>[entry.id,{factory:factories[i],deps:entry.deps}]));
  const cache=new Map([["css",{exports:classes}]]),process={env:{NODE_ENV:"production"}};
  function load(id){
    if(cache.has(id))return cache.get(id).exports;
    const definition=definitions.get(id);
    if(!definition)throw Error("Unknown module "+id);
    const mod={exports:{}};cache.set(id,mod);
    definition.factory(mod,mod.exports,key=>{
      if(!Object.hasOwn(definition.deps,key))throw Error("Unexpected dependency "+key);
      return load(definition.deps[key]);
    },process);
    return mod.exports;
  }
  window.testModules={React:load(react),client:load(client),Surface:load("surface").default,MediaEntry:load("media-entry").MediaEntry,geometry:load("geometry")};
}
function installHarness(sample){const {React:R,client,Surface,geometry}=window.testModules;const container=client.createRoot(document.querySelector('#root'));const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;const ctx=canvas.getContext('2d');ctx.fillStyle='#746256';ctx.fillRect(0,0,320,180);ctx.fillStyle='#fff';ctx.font='25px sans-serif';ctx.fillText('Video fixture',75,95);const stream=canvas.captureStream(0);stream.getVideoTracks()[0].requestFrame();let current=null,epoch=0;const requests=[];let rejectCode=null;let recoveries=0;const moduleRef={module_id:'domino',module_version:'0.1.0',contract_version:1,state_schema_version:1,rules_schema_version:1};
function make(n,kind){const ids=Array.from({length:n},(_,i)=>'seat_'+i),seats=ids.map((id,i)=>({seat_id:id,order:i,participant_id:'p'+i,controller:'human'}));const board=kind==='opening'||kind==='deal'?[]:structuredClone(sample);const hand=kind==='opening'?['1:1','0:2']:kind==='deal'?[]:['0:0','0:1','0:2','1:3'].filter(t=>!board.some(r=>r.tile===t));const view={activity_id:'a'.repeat(32),module:moduleRef,revision:5,lifecycle:'running',role:'player',viewer_seat_id:ids[0],controller_generation:1,seats,actions:kind==='opening'?[{action:'place'}]:kind==='deal'?[{action:'deal_pick'}]:[{action:'score_adjust'}],view:{phase:kind==='opening'?'opening':kind==='deal'?'dealing':'playing',round:1,scores:Object.fromEntries(ids.map((id,i)=>[id,i*10])),teams:Object.fromEntries(ids.map(id=>[id,id])),active:ids,turn:ids[0],target:125,hand_counts:Object.fromEntries(ids.map(id=>[id,hand.length])),hand,stock_count:kind==='deal'?28:0,stock_slots:kind==='deal'?Array.from({length:28},(_,i)=>String(i)):[],board,opening_tile:kind==='opening'?'1:1':null,placements:[],notebook:[{id:1,kind:'adjustment',delta:{seat_0:3},reason:'recent correction'}],notebook_count:17}};const people=seats.map((s,i)=>({id:s.participant_id,self:i===0,nickname:i===1?'VeryLongParticipantNameWithoutSpaces'.repeat(3):'Player '+(i+1)}));const workspace={people,profiles:[],media:{local:stream,remote:Object.fromEntries(people.map(p=>[p.id,stream])),camera:true,state:{peers:people.map(p=>({id:p.id,camera:true}))}},leave:()=>{requests.push({path:'leave'})},recover:()=>{recoveries++;}};return {view,session:{activity_id:view.activity_id,module:moduleRef,revision:view.revision,lifecycle:'running',seats:seats.map(s=>({...s,ready:true})),organizer:people[0].id,can_organize:true,config:{topology:'central_four',target:125,max_doubles:4,direction:'clockwise'}},fresh:true,slug:'fixture',connection:'c'.repeat(32),onRefresh:()=>{},workspace};}
function draw(){container.render(R.createElement(Surface,{...current,key:epoch}));}
window.harness={requests,reset(n,kind='playing'){requests.length=0;rejectCode=null;recoveries=0;current=make(n,kind);epoch++;draw();},patch(change){current={...current,...change,view:{...current.view,...change.view,view:{...current.view.view,...change.view?.view}}};draw();},get:()=>current,failNext(code){rejectCode=code;},recoveries:()=>recoveries,request(path,body,signal){if(signal?.aborted)return Promise.reject(new DOMException('Aborted','AbortError'));requests.push({path,body});if(path.endsWith('/command')){const c=body.command;if(rejectCode){const code=rejectCode;rejectCode=null;return Promise.reject(Object.assign(new Error(code),{status:409,code}));}return Promise.resolve({activity_id:c.activity_id,request_id:c.request_id,revision:c.expected_revision+1,status:'committed'});}if(path.endsWith('/view')){const offset=body.notebook_offset,total=17,rows=Array.from({length:Math.min(8,total-offset)},(_,i)=>({id:offset+i+1,kind:'adjustment',delta:{seat_0:2},reason:'archived correction'}));return Promise.resolve({...current.view,view:{notebook_page:{exact:true,offset,total,rows,next_offset:offset+rows.length<total?offset+rows.length:null}}});}return Promise.reject(Error('Unexpected request '+path));},openingPoint(){const svg=document.querySelector('.board'),p=new DOMPoint(.5,.5).matrixTransform(svg.getScreenCTM());return {x:p.x,y:p.y};},tileWidth(){return document.querySelector('[data-domino-tile][data-ghost=false]').getBoundingClientRect().width;},videoNodes(){window.videos=[...document.querySelectorAll('video')];},sameVideos(){return window.videos.every(v=>v.isConnected);}};window.harness.reset(4);}
const errors=[];
fixtureResponses.set(`${fixtureOrigin}/`,{contentType:"text/html",body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div>'});
fixtureResponses.set(`${fixtureOrigin}/fixture.css`,{contentType:"text/css",body:"body{margin:0;font:16px system-ui;background:#20150e}#root{padding:8px;min-width:0}\n"+css});
let browser;const report={layoutCases:0,interactionChecks:0,failures:[]};const output=process.env.SAMEPLACE_DOMINO_BROWSER_REPORT_DIR;
try{
  browser=await chromium.launch({headless:true});const page=await browser.newPage({reducedMotion:"reduce",hasTouch:true});page.setDefaultTimeout(5000);page.on("pageerror",e=>errors.push(e.message));await page.route("**/*",route=>{const response=fixtureResponses.get(route.request().url());return response?route.fulfill(response):route.abort();});await page.goto(`${fixtureOrigin}/`);await page.evaluate(()=>{if(!crypto.randomUUID)Object.defineProperty(crypto,"randomUUID",{value:()=>{const a=crypto.getRandomValues(new Uint8Array(16));a[6]=(a[6]&15)|64;a[8]=(a[8]&63)|128;const s=Array.from(a,b=>b.toString(16).padStart(2,"0")).join("");return `${s.slice(0,8)}-${s.slice(8,12)}-${s.slice(12,16)}-${s.slice(16,20)}-${s.slice(20)}`;}});});await page.evaluate(installModules,{entries,classes:cls,react,client});await page.evaluate(installHarness,sample);await page.locator(".scene").waitFor();
  const wait=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const reset=async(n,kind)=>{await page.evaluate(([n,kind])=>window.harness.reset(n,kind),[n,kind]);await wait();};
  const button=name=>page.getByRole("button",{name,exact:true});
  const roomSwitch=name=>page.getByRole("switch",{name,exact:true});
  const settings=()=>button("\u0412\u0438\u0437\u0443\u0430\u043b\u0438\u0437\u0430\u0446\u0438\u044f");
  const cycle=async label=>{await settings().click();await button(label+": \u0441\u043b\u0435\u0434\u0443\u044e\u0449\u0438\u0439 \u0432\u0430\u0440\u0438\u0430\u043d\u0442").click();await settings().click();};
  const widths=[[1366,768],[1920,1080],[2560,1440],[2520,1080],[844,390],[390,844]];
  for(const [width,height] of widths){await page.setViewportSize({width,height});for(let n=2;n<=6;n++){await reset(n);await page.evaluate(()=>window.harness.videoNodes());for(const seating of ["around","row"]){if(seating==="row")await cycle("\u0420\u0430\u0441\u043f\u043e\u043b\u043e\u0436\u0435\u043d\u0438\u0435 \u0438\u0433\u0440\u043e\u043a\u043e\u0432");for(const mode of ["tilt","realistic","flat"]){if(mode!=="tilt"||seating==="row")await cycle("\u0418\u0433\u0440\u043e\u0432\u043e\u0435 \u043f\u043e\u043b\u0435");await wait();const measured=await page.evaluate(()=>{const q=s=>document.querySelector(s),r=e=>e.getBoundingClientRect(),board=r(q('.boardScroll')),scene=r(q('.scene')),avatars=[...document.querySelectorAll('.avatar')];const overlap=(a,b)=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>2&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>2;return {overflow:document.documentElement.scrollWidth-innerWidth,avatars:avatars.length,overlap:avatars.some(a=>overlap(r(a),board)),outside:avatars.some(a=>r(a).left<scene.left-2||r(a).right>scene.right+2),boardWidth:board.width,videoStable:window.harness.sameVideos(),requests:window.harness.requests.length,mode:q('.table').dataset.mode,seating:q('.scene').dataset.seating};});assert.ok(measured.overflow<=2&&!measured.overlap&&!measured.outside&&measured.avatars===n&&measured.videoStable&&measured.requests===0&&measured.boardWidth>100&&measured.mode===mode&&measured.seating===seating,JSON.stringify({width,height,n,seating,mode,measured}));report.layoutCases++;if(output&&width===1920&&n===6&&seating==="row"&&mode==="tilt"){mkdirSync(output,{recursive:true});await page.screenshot({path:join(output,"domino-1920-fixture.png"),fullPage:true});}}}}}
  await page.setViewportSize({width:1366,height:768});await reset(4);
  // C-R03: the prior constant-size assertion applies only while the board fits.
  // Verify the actual SVG frame against logical geometry, not just a smaller number.
  const boardScaleStats=async()=>{
    const stats=await page.evaluate(()=>{
      const svg=document.querySelector('.board'),viewport=document.querySelector('.boardViewport');
      const m=svg.getScreenCTM(),v=svg.viewBox.baseVal,r=viewport.getBoundingClientRect();
      const state=window.harness.get(),data=state.view.view,g=window.testModules.geometry;
      const extent=g.bounds(g.layoutBoard(data.board,state.session.config.topology,{},false,data.stock_count>0));
      const frame=[v.x,v.y,v.width,v.height],eps=1e-4,screenEps=1.5;
      // The viewport is NOT transformed. Tilt and realistic artwork compress the SVG
      // vertically by .90; that painted height is not the logical fitting height.
      const cell=Math.hypot(m.a,m.b),cellY=Math.hypot(m.c,m.d);
      const mode=document.querySelector('.table').dataset.mode,artY=mode==='flat'?1:.9;
      const screenCenter=new DOMPoint(.5,.5).matrixTransform(m);
      const corners=[0,1].flatMap(x=>[0,1].map(y=>new DOMPoint(extent[0]+x*extent[2],extent[1]+y*extent[3]).matrixTransform(m)));
      return {cell,cellY,width:r.width,height:r.height,paintedHeight:v.height*cellY,mode,extent,frame,
        fits:v.x<=extent[0]+eps&&v.y<=extent[1]+eps&&v.x+v.width>=extent[0]+extent[2]-eps&&v.y+v.height>=extent[1]+extent[3]-eps,
        centered:Math.abs(v.x+v.width/2-.5)<eps&&Math.abs(v.y+v.height/2-.5)<eps,
        projectedCentered:Math.abs(screenCenter.x-(r.left+r.width/2))<screenEps&&Math.abs(screenCenter.y-(r.top+r.height/2))<screenEps,
        projectedFits:corners.every(p=>p.x>=r.left-screenEps&&p.x<=r.right+screenEps&&p.y>=r.top-screenEps&&p.y<=r.bottom+screenEps),
        projectionValid:Number.isFinite(cell)&&cell>0&&Math.abs(cellY/cell-artY)<.005&&Math.abs(cell-Math.min(r.width/v.width,r.height/v.height))<.2};
    });
    assert.ok(stats.projectionValid&&stats.projectedCentered&&(!stats.fits||stats.projectedFits),JSON.stringify(stats));
    return stats;
  };
  const shortBoard=async()=>{await page.evaluate(()=>window.harness.patch({view:{view:{board:window.harness.get().view.view.board.slice(0,1)}}}));await wait();};
  const applyRoomScale=async(scale)=>{await page.evaluate(scale=>window.harness.patch({workspace:{...window.harness.get().workspace,scale}}),scale);await wait();};
  await shortBoard();const initial=await boardScaleStats();assert.ok(initial.fits&&initial.centered,JSON.stringify(initial));
  const expectedScale=(preferred,stats)=>Math.min(preferred,stats.width/stats.extent[2],stats.height/stats.extent[3]);
  await reset(4);const expanded=await boardScaleStats();
  assert.ok(expanded.fits&&expanded.centered&&Math.abs(expanded.cell-expectedScale(initial.cell,expanded))<.6&&expanded.cell<initial.cell-.5,JSON.stringify({initial,expanded}));report.interactionChecks++;
  // Room scaling leaves the preferred tile size unchanged unless actual viewport fit requires reduction.
  for(const scale of [70,100,160]){
    await reset(4);await applyRoomScale(scale);await shortBoard();const short=await boardScaleStats();
    assert.ok(short.fits&&short.centered&&Math.abs(short.cell-expectedScale(initial.cell,short))<.8,JSON.stringify({scale,initial,short}));
    await reset(4);await applyRoomScale(scale);const long=await boardScaleStats();
    assert.ok(long.fits&&long.centered&&Math.abs(long.cell-expectedScale(initial.cell,long))<.8,JSON.stringify({scale,initial,long}));report.interactionChecks++;
  }
  // Exercise the same fit contract in all artwork modes, not just default tilt.
  await reset(4);
  for(const mode of ["tilt","realistic","flat"]){
    if(mode!=="tilt")await cycle("\u0418\u0433\u0440\u043e\u0432\u043e\u0435 \u043f\u043e\u043b\u0435");
    const long=await boardScaleStats();
    assert.equal(long.mode,mode);
    assert.ok(long.fits&&long.centered&&Math.abs(long.cell-expectedScale(initial.cell,long))<.8,JSON.stringify({mode,initial,long}));
    report.interactionChecks++;
  }
  console.log("PASS C-R04: untransformed viewport fit, centered projected root, all artwork modes and independent preferred zoom");
  await reset(4);const existing=page.locator('.board [data-domino-tile][data-ghost=false]').first();
  const countBefore=await page.locator('.board [data-domino-tile][data-ghost=false]').count();
  await existing.evaluate(node=>{window.__boardTile=node;window.__boardRect=node.getBoundingClientRect().toJSON();});
  await page.evaluate(()=>{window.__handNodes=[...document.querySelectorAll('[data-hand-tile]')];window.__avatarNodes=[...document.querySelectorAll('.avatar')];window.harness.videoNodes();window.__videoStreams=window.videos.map(v=>v.srcObject);});
  await page.evaluate(()=>window.harness.patch({fresh:false,streamed:true}));await wait();
  assert.equal(await page.locator('.board [data-domino-tile][data-ghost=false]').count(),countBefore);
  assert.ok(await existing.evaluate(node=>window.__boardTile===node));
  assert.ok(await page.evaluate(()=>window.__handNodes.length>0&&window.__handNodes.every(n=>n.isConnected&&n.disabled)&&window.__avatarNodes.every(n=>n.isConnected)&&window.harness.sameVideos()&&window.videos.every((v,i)=>v.srcObject===window.__videoStreams[i])));
  assert.equal(await page.locator('.hand').count(),1);
  await page.evaluate(()=>window.harness.patch({fresh:true}));await wait();
  assert.ok(await existing.evaluate(node=>window.__boardTile===node));
  assert.equal(await page.locator('.boardViewport').evaluate(e=>getComputedStyle(e).overflow),"hidden");
  const beforeManualZoom=await boardScaleStats();
  await page.getByRole('button',{name:"\u0423\u0432\u0435\u043b\u0438\u0447\u0438\u0442\u044c \u0438\u0433\u0440\u043e\u0432\u043e\u0435 \u043f\u043e\u043b\u0435"}).click();await wait();
  const afterManualZoom=await boardScaleStats();
  assert.ok(await page.evaluate(()=>window.harness.tileWidth()>window.__boardRect.width*1.06));
  assert.ok(afterManualZoom.centered&&Math.abs(afterManualZoom.cell/beforeManualZoom.cell-1.1)<.03,JSON.stringify({beforeManualZoom,afterManualZoom}));
  const fitControl=page.getByRole('button',{name:"\u0412\u043c\u0435\u0441\u0442\u0438\u0442\u044c \u0432\u0441\u0435 \u043a\u043e\u0441\u0442\u044f\u0448\u043a\u0438"});
  assert.equal(await fitControl.isEnabled(),!afterManualZoom.fits);
  if(!afterManualZoom.fits){await fitControl.click();await wait();const fitted=await boardScaleStats();assert.ok(fitted.fits&&fitted.centered&&Math.abs(fitted.cell-beforeManualZoom.cell)<.6,JSON.stringify({beforeManualZoom,fitted}));}
  assert.ok(await existing.evaluate(node=>window.__boardTile===node));report.interactionChecks++;
  await reset(4,"deal");
  const depth=page.locator('.stock button .tileDepth').first();
  assert.equal(await depth.evaluate(e=>getComputedStyle(e).visibility),"visible");
  await cycle("\u0418\u0433\u0440\u043e\u0432\u043e\u0435 \u043f\u043e\u043b\u0435");await wait();
  assert.equal(await depth.evaluate(e=>getComputedStyle(e).visibility),"visible");
  await cycle("\u0418\u0433\u0440\u043e\u0432\u043e\u0435 \u043f\u043e\u043b\u0435");await wait();
  assert.equal(await depth.evaluate(e=>getComputedStyle(e).visibility),"hidden");
  report.interactionChecks++;
  const opening=()=>reset(4,"opening");const tile=()=>button("\u041a\u043e\u0441\u0442\u044f\u0448\u043a\u0430 1:1");const startDrag=async()=>{await tile().scrollIntoViewIfNeeded();const b=await tile().boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await page.mouse.move(b.x+b.width/2,b.y+b.height/2-10);};
  const dragToBoard=async()=>{await page.locator('.board').scrollIntoViewIfNeeded();const p=await page.evaluate(()=>window.harness.openingPoint());await page.mouse.move(p.x,p.y,{steps:8});};
  const requestCount=()=>page.evaluate(()=>window.harness.requests.length);
  // UX05A1: stable button, smaller lift, authority-fenced dimming and artwork-only gap.
  await opening();
  const legalTile=page.locator('[data-hand-tile="1:1"]'),otherTile=page.locator('[data-hand-tile="0:2"]');
  assert.equal(await legalTile.getAttribute("data-dimmed"),"false");
  assert.equal(await otherTile.getAttribute("data-dimmed"),"true");
  assert.equal(await otherTile.locator(".tileFront").evaluate(el=>getComputedStyle(el).opacity),"0.58");
  assert.equal(await legalTile.evaluate(el=>getComputedStyle(el,"::after").content),"none");
  await legalTile.scrollIntoViewIfNeeded();await wait();
  const measureHandTile=()=>legalTile.evaluate(el=>{const b=el.getBoundingClientRect(),a=el.querySelector('.tileFront').getBoundingClientRect();return {button:{x:b.x+window.scrollX,y:b.y+window.scrollY,width:b.width,height:b.height},art:{top:a.top-b.top,height:a.height}};});
  const beforeLift=await measureHandTile();
  await legalTile.click();await wait();
  const afterLift=await measureHandTile();
  for(const key of ["x","y","width","height"])assert.ok(Math.abs(afterLift.button[key]-beforeLift.button[key])<=1,JSON.stringify({key,beforeLift,afterLift}));
  const resting=await otherTile.evaluate(el=>el.querySelector('.tileFront').getBoundingClientRect().top-el.getBoundingClientRect().top);
  assert.ok(Math.abs(beforeLift.art.top-resting+beforeLift.art.height*.125)<1.5,JSON.stringify({resting,beforeLift}));
  assert.ok(Math.abs(afterLift.art.top-beforeLift.art.top)<1.5);
  assert.equal(await legalTile.locator('.tileFront').evaluate(el=>getComputedStyle(el).outlineStyle),'solid');
  assert.equal(await requestCount(),0);
  await page.evaluate(()=>window.harness.patch({view:{actions:[],view:{turn:"seat_1"}}}));await wait();
  assert.equal(await otherTile.getAttribute("data-dimmed"),"false");
  assert.ok(Math.abs((await measureHandTile()).art.top-resting)<1.5);
  await opening();await page.evaluate(()=>window.harness.patch({streamed:true,fresh:false}));await wait();
  assert.equal(await otherTile.getAttribute("data-dimmed"),"false");assert.equal(await otherTile.isDisabled(),true);
  await reset(4);
  const firstBone=page.locator('.board [data-domino-tile][data-ghost=false]').first();
  const art=await firstBone.evaluate(el=>{const hit=el.querySelector('[data-domino-hit]'),visual=el.querySelector('[data-domino-visual]'),h=hit.getBoundingClientRect(),v=visual.getBoundingClientRect();return {transform:visual.getAttribute("transform"),hit:[h.width,h.height],visual:[v.width,v.height]};});
  assert.equal(art.transform,"translate(1 .5) scale(0.98) translate(-1 -.5)");
  assert.ok(art.visual[0]<art.hit[0]&&art.visual[1]<art.hit[1],JSON.stringify(art));
  const label=page.locator('[data-board-zoom-value=true]');assert.equal(await label.textContent(),"100%");
  assert.ok(await label.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await page.getByRole('button',{name:"\u0423\u0432\u0435\u043b\u0438\u0447\u0438\u0442\u044c \u0438\u0433\u0440\u043e\u0432\u043e\u0435 \u043f\u043e\u043b\u0435"}).click();await wait();
  assert.equal(await label.textContent(),"110%");assert.ok(await label.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await label.click();await wait();assert.equal(await label.textContent(),"100%");
  assert.equal(await requestCount(),0);report.interactionChecks++;
  console.log("PASS UX05A1: stable hand hit target, advisory dimming, visual gap and zoom label");
  // UX05A2: actual surface, confirmed opening/playing turn, optional penalty indicator.
  await page.setViewportSize({width:1366,height:768});
  await page.emulateMedia({reducedMotion:"no-preference"});
  await opening();
  const focusedSeat=page.locator('.avatar[data-decision-active=true]'),hourglass=page.locator('.counterAlarm [data-counter-active=true]');
  const motionName=el=>el.evaluate(node=>getComputedStyle(node).animationName);
  const counterFixture=()=>page.evaluate(()=>window.harness.patch({view:{view:{counter:{target:"seat_0",initiator:"seat_1",remaining_ms:120000,charged:10},thinking_started_at_ms:Date.now()-1000}}}));
  assert.equal(await focusedSeat.count(),1);assert.equal(await focusedSeat.getAttribute("data-seat"),"seat_0");
  assert.equal(await motionName(focusedSeat),"domino-decision-glow");assert.equal(await hourglass.count(),0);
  assert.equal((await focusedSeat.locator('.avatarScore').textContent()).trim(),"0 / 125");
  await page.evaluate(()=>{window.harness.videoNodes();window.ux05a2Videos=window.videos.map(v=>v.srcObject);window.ux05a2Avatars=[...document.querySelectorAll('.avatar')];});
  await counterFixture();await wait();assert.equal(await hourglass.count(),1);assert.equal(await motionName(hourglass),"domino-hourglass-turn");
  assert.match(await focusedSeat.locator('[data-thinking-clock]').textContent(),/\u0428\u0442\u0440\u0430\u0444 \u0447\u0435\u0440\u0435\u0437 \d{2}:\d{2}.*\+10/);
  await page.emulateMedia({reducedMotion:"reduce"});assert.equal(await motionName(focusedSeat),"none");assert.equal(await motionName(hourglass),"none");assert.equal(await hourglass.count(),1);
  await page.emulateMedia({reducedMotion:"no-preference"});
  await settings().click();await roomSwitch("\u0410\u043d\u0438\u043c\u0430\u0446\u0438\u044f").click();await settings().click();await wait();
  assert.equal(await page.locator('.scene').getAttribute('data-animate'),"false");assert.equal(await motionName(focusedSeat),"none");assert.equal(await motionName(hourglass),"none");
  await settings().click();await roomSwitch("\u0410\u043d\u0438\u043c\u0430\u0446\u0438\u044f").click();await settings().click();await wait();
  assert.equal(await motionName(hourglass),"domino-hourglass-turn");
  // Paused lifecycle and stale projection retain information without animation.
  await page.evaluate(()=>window.harness.patch({view:{lifecycle:"paused"}}));await wait();assert.equal(await focusedSeat.count(),0);assert.equal(await motionName(hourglass),"none");assert.equal(await hourglass.getAttribute('data-ticking'),"false");
  await page.evaluate(()=>window.harness.patch({view:{lifecycle:"running",view:{vote:{kind:"undo_request",actor:"seat_1"}}}}));await wait();assert.equal(await focusedSeat.count(),0);assert.equal(await motionName(hourglass),"none");
  await page.evaluate(()=>window.harness.patch({streamed:true,fresh:false,view:{view:{vote:null}}}));await wait();assert.equal(await focusedSeat.count(),0);assert.equal(await motionName(hourglass),"none");
  await page.evaluate(()=>window.harness.patch({fresh:true,view:{view:{counter:null}}}));await wait();assert.equal(await hourglass.count(),0);assert.equal(await focusedSeat.count(),1);
  await page.evaluate(()=>window.harness.patch({view:{revision:6,view:{phase:"playing",turn:"seat_1",board:[{tile:"1:1",parent:null,closed:false}],first_player:"seat_0",counter:{target:"seat_1",initiator:"seat_0",remaining_ms:120000,charged:0}}}}));await wait();
  assert.equal(await focusedSeat.count(),1);assert.equal(await focusedSeat.getAttribute('data-seat'),"seat_1");assert.equal(await hourglass.count(),1);assert.equal(await motionName(hourglass),"domino-hourglass-turn");
  assert.equal(await page.locator('[data-seat="seat_0"] .firstTile').count(),1);assert.equal((await page.locator('[data-seat="seat_0"] .avatarScore').textContent()).trim(),"0 / 125");
  assert.ok(await page.evaluate(()=>window.ux05a2Avatars.every(a=>a.isConnected)&&window.harness.sameVideos()&&window.videos.every((v,i)=>v.srcObject===window.ux05a2Videos[i])));assert.equal(await requestCount(),0);report.interactionChecks++;
  // Existing server-authorized commands also work on the first move; no optimistic hourglass.
  await opening();await page.evaluate(()=>window.harness.patch({view:{actions:[{action:"counter_start"}],view:{turn:"seat_1",counter:null}}}));await wait();
  const counterButton=page.locator('[data-seat="seat_1"] .counterAlarm');assert.equal(await counterButton.isEnabled(),true);assert.equal(await hourglass.count(),0);
  await counterButton.click();await page.waitForFunction(()=>window.harness.requests.length===1);assert.deepEqual(await page.evaluate(()=>({action:window.harness.requests[0].body.command.action,payload:window.harness.requests[0].body.command.payload})),{action:"counter_start",payload:{}});assert.equal(await hourglass.count(),0);
  await page.evaluate(()=>window.harness.patch({view:{revision:6,actions:[{action:"counter_cancel"}],view:{counter:{target:"seat_1",initiator:"seat_0",remaining_ms:120000,charged:0}}}}));await wait();assert.equal(await hourglass.count(),1);assert.equal(await counterButton.isEnabled(),true);
  await counterButton.click();await page.waitForFunction(()=>window.harness.requests.length===2);assert.deepEqual(await page.evaluate(()=>({action:window.harness.requests[1].body.command.action,payload:window.harness.requests[1].body.command.payload})),{action:"counter_cancel",payload:{}});
  await page.evaluate(()=>window.harness.patch({view:{revision:7,actions:[{action:"counter_start"}],view:{counter:null}}}));await wait();assert.equal(await hourglass.count(),0);report.interactionChecks++;
  await page.emulateMedia({reducedMotion:"reduce"});await reset(4);
  console.log("PASS UX05A2: confirmed first/next turn, static reduced effects, counter commands and media identity");
  // DOMINO EXPERIENCE: real React, synthetic transport. No sleep/long soak.
  await page.setViewportSize({width:1366,height:768});await reset(4);
  const dimensions=()=>page.evaluate(()=>{const scene=document.querySelector('.scene'),toolbar=document.querySelector('.toolbar'),paper=document.querySelector('.paperMini'),sheet=document.querySelector('.notebook');const a=scene.getBoundingClientRect(),b=toolbar.getBoundingClientRect();return {top:b.top-a.top,width:b.width,sceneWidth:a.width,paper:[paper.offsetWidth,paper.offsetHeight],sheet:sheet?[sheet.offsetWidth,sheet.offsetHeight]:null};});
  const beforePaper=await dimensions();assert.ok(beforePaper.top<=2&&beforePaper.width<=beforePaper.sceneWidth&&beforePaper.paper[1]>0&&Math.abs(beforePaper.paper[0]/beforePaper.paper[1]-1.414)<.08,beforePaper);
  await page.evaluate(()=>window.harness.patch({view:{view:{notebook:[],notebook_count:0}}}));await wait();assert.deepEqual((await dimensions()).paper,beforePaper.paper);
  await page.getByRole('button',{name:"\u041e\u0442\u043a\u0440\u044b\u0442\u044c \u043b\u0438\u0441\u0442\u043e\u043a \u0441\u0447\u0451\u0442\u0430"}).click();await wait();const emptySheet=(await dimensions()).sheet;assert.ok(emptySheet&&emptySheet[1]>0&&Math.abs(emptySheet[0]/emptySheet[1]-1.414)<.04,emptySheet);
  await page.evaluate(()=>window.harness.patch({view:{view:{notebook:Array.from({length:12},(_,i)=>({id:i+1,kind:'adjustment',delta:{seat_0:2}})),notebook_count:1000}}}));await wait();assert.deepEqual((await dimensions()).sheet,emptySheet);assert.deepEqual((await dimensions()).paper,beforePaper.paper);assert.equal(await requestCount(),0);report.interactionChecks++;
  await page.setViewportSize({width:390,height:844});await reset(4);const narrow=await dimensions();assert.ok(narrow.top<=2&&narrow.width<=narrow.sceneWidth&&narrow.paper[1]>0,narrow);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));report.interactionChecks++;
  await page.setViewportSize({width:1366,height:768});
  const stockDraw=async()=>{await reset(3);await page.evaluate(()=>window.harness.patch({streamed:true,view:{actions:[{action:'draw'}],view:{phase:'playing',stock_count:3,stock_slots:['0','1','2'],stock_layout:['0','1','2']}}}));await wait();};
  // A committed receipt arrives before its new private projection. No duplicate.
  await stockDraw();await page.locator('[data-stock-slot="0"]').click();await page.waitForFunction(()=>window.harness.requests.length===1);await wait();assert.deepEqual(await page.evaluate(()=>window.harness.requests[0].body.command.payload),{slot:'0'});assert.ok(await page.locator('[data-stock-slot="1"]').isDisabled());
  await page.evaluate(()=>window.harness.patch({fresh:false}));await wait();await page.evaluate(()=>window.harness.patch({fresh:true}));await wait();assert.ok(await page.locator('[data-stock-slot="1"]').isDisabled());assert.equal(await requestCount(),1);
  await page.evaluate(()=>window.harness.patch({view:{revision:6,view:{stock_count:2,stock_slots:['1','2'],stock_layout:['1','2']}}}));await wait();assert.ok(await page.locator('[data-stock-slot="1"]').isEnabled());await page.locator('[data-stock-slot="1"]').click();await page.waitForFunction(()=>window.harness.requests.length===2);assert.equal(await page.evaluate(()=>window.harness.requests[1].body.command.expected_revision),6);report.interactionChecks++;
  // BFF RETRY_REALTIME can arrive after commit. Never guess or replay here.
  await stockDraw();await page.evaluate(()=>window.harness.failNext('RETRY_REALTIME'));await page.locator('[data-stock-slot="0"]').click();const recovery=page.getByRole('button',{name:'\u0412\u043e\u0441\u0441\u0442\u0430\u043d\u043e\u0432\u0438\u0442\u044c \u0441\u0432\u044f\u0437\u044c \u0441 \u0438\u0433\u0440\u043e\u0439'});await recovery.waitFor();assert.equal(await requestCount(),1);assert.ok(await page.locator('[data-stock-slot="1"]').isDisabled());
  await page.evaluate(()=>window.harness.patch({fresh:false}));await wait();await page.evaluate(()=>window.harness.patch({fresh:true}));await wait();assert.ok(await page.locator('[data-stock-slot="1"]').isDisabled());await recovery.click();assert.equal(await page.evaluate(()=>window.harness.recoveries()),1);assert.equal(await requestCount(),1);
  await page.evaluate(()=>window.harness.patch({view:{revision:6,view:{stock_count:2,stock_slots:['1','2'],stock_layout:['1','2']}}}));await wait();assert.ok(await page.locator('[data-stock-slot="1"]').isEnabled());assert.equal(await recovery.count(),0);await page.locator('[data-stock-slot="1"]').click();await page.waitForFunction(()=>window.harness.requests.length===2);assert.equal(await page.evaluate(()=>window.harness.requests[1].body.command.expected_revision),6);report.interactionChecks++;
  await opening();await tile().dblclick();await page.waitForFunction(()=>window.harness.requests.length===1);assert.deepEqual(await page.evaluate(()=>window.harness.requests[0].body.command.payload),{placements:[{tile:"1:1",end:null}],closed:false});report.interactionChecks++;
  await reset(4,"deal");await page.getByRole("button",{name:/^\u0412\u044b\u0431\u0440\u0430\u0442\u044c \u0430\u0432\u0442\u043e\u043c\u0430\u0442\u0438\u0447\u0435\u0441\u043a\u0438/}).click();await page.waitForFunction(()=>window.harness.requests.length===1);const autoSlots=await page.evaluate(()=>window.harness.requests[0].body.command.payload.slots);assert.equal(autoSlots.length,7);assert.equal(new Set(autoSlots).size,7);report.interactionChecks++;
  await opening();await startDrag();await page.mouse.move(2,2,{steps:5});await page.mouse.up();assert.equal(await requestCount(),0);report.interactionChecks++;
  await opening();await startDrag();await page.evaluate(()=>window.harness.patch({fresh:false}));await wait();await page.mouse.up();assert.equal(await requestCount(),0);assert.equal(await page.locator('.hand').count(),0);assert.equal(await page.locator('[data-domino-tile]').count(),0);report.interactionChecks++;
  await reset(4);await page.evaluate(()=>window.harness.patch({view:{actions:[{action:'place'}],view:{board:[{tile:'1:1',parent:null,closed:false},{tile:'1:2',parent:'1:1/0',closed:false},{tile:'2:3',parent:'1:2/0',closed:false},{tile:'1:3',parent:'2:3/0',closed:false}],hand:['1:6'],ends:{'1:1/1':1,'1:1/2':1,'1:1/3':1,'1:3/0':1},placements:[{tile:'1:6',end:'1:1/1'},{tile:'1:6',end:'1:1/2'},{tile:'1:6',end:'1:1/3'},{tile:'1:6',end:'1:3/0'}]}}}));await wait();
  await page.locator('[data-hand-tile="1:6"]').dblclick();await page.waitForFunction(()=>window.harness.requests.length===1);assert.equal(await page.evaluate(()=>window.harness.requests[0].body.command.payload.placements[0].tile),'1:6');
  await reset(4);await page.evaluate(()=>window.harness.patch({view:{actions:[{action:'place'}],view:{board:[{tile:'1:1',parent:null,closed:false},{tile:'1:2',parent:'1:1/0',closed:false},{tile:'1:5',parent:'1:1/1',closed:false}],hand:['2:5'],ends:{'1:2/0':2,'1:5/0':5},placements:[{tile:'2:5',end:'1:2/0'},{tile:'2:5',end:'1:5/0'}]}}}));await wait();
  await page.locator('[data-hand-tile="2:5"]').dblclick();await wait();assert.equal(await requestCount(),0);assert.equal(await page.locator('.gameStatus [role=alert]').count(),0);
  const tailHint=page.locator('.handActions [data-game-prompt=hint]');await tailHint.waitFor();await tailHint.waitFor({state:'detached',timeout:6000});assert.equal(await requestCount(),0);report.interactionChecks++;
  await opening();await startDrag();await dragToBoard();assert.equal(await requestCount(),0);assert.equal(await page.locator('.board [data-magnet="true"]').count(),1);await page.mouse.up();await page.waitForFunction(()=>window.harness.requests.length===1);const sent=await page.evaluate(()=>window.harness.requests[0].body.command);assert.deepEqual(sent.payload,{placements:[{tile:"1:1",end:null}],closed:false});assert.equal(sent.expected_revision,5);assert.equal(sent.controller_generation,1);assert.equal(sent.action,"place");report.interactionChecks++;
  await opening();await tile().focus();await page.keyboard.press("Enter");await wait();await page.locator('.board [data-ghost=true][role=button]').first().click();await page.waitForFunction(()=>window.harness.requests.length===1);report.interactionChecks++;
  await page.emulateMedia({reducedMotion:"no-preference"});
  await opening();
  await page.evaluate(()=>window.harness.patch({view:{revision:6,view:{board:[{tile:"1:1",parent:null,closed:false}],phase:"playing",last_player:"seat_0",turn:"seat_1",hand:[]}}}));
  const original=page.locator('.board [data-domino-tile="1:1"][data-ghost="false"]');
  await original.waitFor({state:"visible"});
  await page.locator('[data-domino-flight="1:1"]').waitFor({state:"detached"});
  await original.evaluate(node=>{window.__oldDomino=node;});
  await page.evaluate(()=>window.harness.patch({view:{revision:7,view:{board:[{tile:"1:1",parent:null,closed:false},{tile:"1:2",parent:"1:1/1",closed:false}],last_player:"seat_1",turn:"seat_2"}}}));
  await page.locator('[data-domino-flight="1:2"]').waitFor();
  assert.ok(await original.evaluate(node=>node===window.__oldDomino&&getComputedStyle(node).visibility==="visible"));
  await page.locator('[data-domino-flight="1:2"]').waitFor({state:"detached"});
  assert.ok(await original.evaluate(node=>node===window.__oldDomino));report.interactionChecks++;
  await page.emulateMedia({reducedMotion:"reduce"});
  await reset(4,"deal");
  const stableSlot=page.locator('[data-stock-slot="5"]');
  await stableSlot.evaluate(node=>{window.__stableStockNode=node;window.__stableStockStyle=node.getAttribute('style');});
  await page.evaluate(()=>window.harness.patch({fresh:false,streamed:true}));await wait();
  assert.equal(await page.locator('.stock button').count(),28);
  assert.ok(await stableSlot.isDisabled());
  assert.equal(await page.locator('.hand [data-hand-tile]').count(),0);
  assert.ok(await stableSlot.evaluate(node=>window.__stableStockNode===node));
  await page.evaluate(()=>window.harness.patch({fresh:true,view:{revision:6,view:{stock_count:27,stock_slots:Array.from({length:27},(_,i)=>String(i+1)),stock_layout:Array.from({length:27},(_,i)=>String(i+1))}}}));await wait();
  assert.equal(await page.locator('.stock button').count(),27);
  assert.ok(await stableSlot.evaluate(node=>window.__stableStockNode===node&&window.__stableStockStyle===node.getAttribute('style')));
  assert.equal(await requestCount(),0);report.interactionChecks++;
  await reset(4,"deal");const stock=page.locator('.stock button');await stock.nth(0).click();await stock.nth(1).click();assert.equal(await requestCount(),0);await page.getByRole('button',{name:/^\u0412\u0437\u044f\u0442\u044c \u0432\u044b\u0431\u0440\u0430\u043d\u043d\u044b\u0435/}).click();await page.waitForFunction(()=>window.harness.requests.length===1);assert.deepEqual(await page.evaluate(()=>window.harness.requests[0].body.command.payload),{slots:["0","1"]});report.interactionChecks++;
  await reset(4,"deal");
  await page.waitForTimeout(2200);
  assert.equal(await requestCount(),0);
  await page.evaluate(()=>window.harness.patch({view:{revision:6,view:{stock_count:27,stock_slots:Array.from({length:27},(_,i)=>String(i+1)),stock_layout:Array.from({length:27},(_,i)=>String(i+1))}}}));
  await page.waitForFunction(()=>window.harness.requests.length===1,{},{timeout:6500});
  assert.equal(await page.evaluate(()=>window.harness.requests[0].body.command.payload.slots.length),7);
  assert.ok(await page.evaluate(()=>window.harness.requests[0].body.command.payload.slots.every(s=>s!=="0")));
  report.interactionChecks++;
  await reset(4,"deal");await page.locator('.stock button').first().click();await page.waitForTimeout(7600);assert.equal(await requestCount(),0);report.interactionChecks++;
  await reset(4,"deal");assert.equal(await page.locator('.boardScroll .stock button').count(),28);assert.equal(await page.locator('.hand .tileButton').count(),0);await stock.first().dblclick();await page.waitForFunction(()=>window.harness.requests.length===1);assert.deepEqual(await page.evaluate(()=>window.harness.requests[0].body.command.payload),{slots:["0"]});assert.equal(await page.locator('.hand .tileButton').count(),0);await page.evaluate(()=>window.harness.patch({view:{revision:6,view:{hand:['2:4'],stock_slots:Array.from({length:27},(_,i)=>String(i+1)),stock_count:27}}}));await page.locator('.hand .tileButton[data-new=true]').waitFor();assert.equal(await page.locator('.hand .tileButton svg').first().getAttribute('viewBox'),"0 0 1.08 2");report.interactionChecks++;
  await reset(4,"deal");await stock.first().scrollIntoViewIfNeeded();const origin=await stock.first().boundingBox();await page.mouse.move(origin.x+origin.width/2,origin.y+origin.height/2);await page.mouse.down();await page.mouse.move(origin.x+origin.width/2,origin.y+origin.height/2+9);await page.locator('.hand').scrollIntoViewIfNeeded();const destHand=await page.locator('.hand').boundingBox();await page.mouse.move(destHand.x+destHand.width/2,destHand.y+destHand.height/2,{steps:10});await page.mouse.up();await page.waitForFunction(()=>window.harness.requests.length===1);assert.deepEqual(await page.evaluate(()=>window.harness.requests[0].body.command.payload),{slots:["0"]});report.interactionChecks++;
  await reset(4,"deal");await stock.first().scrollIntoViewIfNeeded();const cancelOrigin=await stock.first().boundingBox();await page.mouse.move(cancelOrigin.x+cancelOrigin.width/2,cancelOrigin.y+cancelOrigin.height/2);await page.mouse.down();await page.mouse.move(cancelOrigin.x+cancelOrigin.width/2,cancelOrigin.y+cancelOrigin.height/2+10);await page.mouse.move(2,2);await page.mouse.up();assert.equal(await requestCount(),0);report.interactionChecks++;
  // UX05A3: the history remains revision-fenced; reversal is explicit and requires a reason.
  const openPaper=()=>button("\u041e\u0442\u043a\u0440\u044b\u0442\u044c \u043b\u0438\u0441\u0442\u043e\u043a \u0441\u0447\u0451\u0442\u0430").click();
  const reversal=id=>page.locator(`[data-score-reversal-id="${id}"]`);
  const confirmDialog=page.locator('dialog[data-score-reversal][open]');
  const confirmReversal=confirmDialog.locator('button[type="submit"]');
  await reset(4);
  assert.equal(await page.locator('.paperMini .paperFoot').count(),0);
  assert.ok(await page.locator('.paperMini').evaluate(el=>{const table=el.querySelector('.miniTable');return !!table&&Math.abs(table.offsetLeft+table.offsetWidth/2-el.clientWidth/2)<=2;}));
  await openPaper();assert.equal(await requestCount(),0);
  assert.equal(await page.locator('.notebook h3').textContent(),"\u041b\u0438\u0441\u0442\u043e\u043a \u0441\u0447\u0451\u0442\u0430");
  assert.ok(await page.locator('.notebook').evaluate(el=>!!(el.querySelector('[data-notebook-history]').compareDocumentPosition(el.querySelector('.sheetScroll'))&Node.DOCUMENT_POSITION_FOLLOWING)));
  assert.equal(await page.locator('.notebook label input').count(),0);
  await button("\u041f\u043e\u043b\u043d\u0430\u044f \u0438\u0441\u0442\u043e\u0440\u0438\u044f").click();await page.waitForFunction(()=>document.querySelectorAll('.journalRow').length===8);
  await button("\u0412\u043f\u0435\u0440\u0451\u0434").click();await page.waitForFunction(()=>window.harness.requests.length===2);assert.equal(await page.evaluate(()=>window.harness.requests[1].body.notebook_offset),8);
  await reversal(9).waitFor();assert.equal(await reversal(9).textContent(),"");
  await reversal(9).click();await confirmDialog.waitFor();assert.equal(await confirmDialog.locator('input').inputValue(),"");assert.ok(await confirmReversal.isDisabled());
  await confirmDialog.locator('input').fill('   ');assert.ok(await confirmReversal.isDisabled());
  await confirmDialog.locator('input').fill('Discard this reason');await page.keyboard.press('Escape');await confirmDialog.waitFor({state:'detached'});assert.equal(await page.locator('.notebook').count(),1);assert.equal(await requestCount(),2);
  await reversal(9).click();await confirmDialog.waitFor();assert.equal(await confirmDialog.locator('input').inputValue(),"");await confirmDialog.locator('input').fill('  Fixture compensation  ');await confirmReversal.click();await page.waitForFunction(()=>window.harness.requests.length===3);assert.deepEqual(await page.evaluate(()=>window.harness.requests[2].body.command.payload),{delta:{seat_0:-2},reason:"Fixture compensation",reverses:9});report.interactionChecks++;
  await reset(4);await page.evaluate(()=>window.harness.patch({view:{view:{notebook:[{id:1,kind:'adjustment',delta:{seat_0:3},reason:'old'},{id:2,kind:'adjustment',delta:{seat_0:-3},reason:'reversed',reverses:1},{id:3,kind:'adjustment',delta:{seat_1:4},reason:'other'}]}}}));await wait();await openPaper();assert.equal(await reversal(1).count(),0);assert.equal(await reversal(2).count(),0);await reversal(3).click();await confirmDialog.waitFor();await confirmDialog.locator('input').fill('Not authorized now');await page.evaluate(()=>window.harness.patch({view:{actions:[]}}));await confirmDialog.waitFor({state:'detached'});assert.equal(await reversal(3).count(),0);assert.equal(await requestCount(),0);await page.evaluate(()=>window.harness.patch({view:{actions:[{action:'score_adjust'}]}}));await reversal(3).waitFor();assert.equal(await confirmDialog.count(),0);await reversal(3).click();await confirmDialog.waitFor();assert.equal(await confirmDialog.locator('input').inputValue(),'');await page.keyboard.press('Escape');await confirmDialog.waitFor({state:'detached'});assert.equal(await requestCount(),0);report.interactionChecks++;
  await reset(4);await openPaper();await reversal(1).click();await confirmDialog.waitFor();await page.evaluate(()=>window.harness.patch({view:{revision:6}}));await confirmDialog.waitFor({state:'detached'});assert.equal(await requestCount(),0);report.interactionChecks++;
  console.log("PASS UX05A3: centered score miniature, top history, scoped reversal dialog, archive and authority fences");
  await reset(4);await page.getByRole('button',{name:"\u041e\u0442\u043a\u0440\u044b\u0442\u044c \u043b\u0438\u0441\u0442\u043e\u043a \u0441\u0447\u0451\u0442\u0430"}).click();
  assert.equal(await page.locator('[data-paper-miniature]').evaluate(e=>getComputedStyle(e).visibility),"hidden");
  await reset(4);await page.evaluate(()=>window.harness.patch({view:{revision:6,actions:[{action:'vote'}],view:{vote:{kind:'undo_request',actor:'seat_1'}}}}));await wait();
  assert.equal(await page.locator('.votePrompt strong').count(),1);
  await page.evaluate(()=>window.harness.patch({view:{revision:7,actions:[],view:{vote:null,undo_feedback:{actor:'seat_0',approved:true,at_ms:12345}}}}));await wait();
  assert.equal(await page.locator('.undoFeedback').count(),1);
  await page.evaluate(()=>window.harness.patch({view:{revision:8,view:{phase:'completed',result:{final:true,winners:['seat_0'],places:{seat_0:1,seat_1:2}}}}}));await wait();
  assert.equal(await page.locator('.table dialog.finishCard[open]:not(:modal)').count(),1);assert.equal(await page.locator('.bottom .round').count(),0);report.interactionChecks++;
  await reset(6);await page.evaluate(()=>window.harness.patch({view:{role:'spectator',viewer_seat_id:null,controller_generation:null,actions:[],view:{hand:[],notebook:[],active:['seat_0','seat_1','seat_2','seat_3','seat_4','seat_5']}}}));await wait();assert.equal(await page.locator('.hand button').count(),0);assert.ok(await button("\u041e\u0442\u043a\u0440\u044b\u0442\u044c \u043b\u0438\u0441\u0442\u043e\u043a \u0441\u0447\u0451\u0442\u0430").isDisabled());assert.equal(await page.locator('.notebook').count(),0);assert.equal(await requestCount(),0);report.interactionChecks++;
  await reset(6);await page.evaluate(()=>window.harness.patch({view:{view:{active:['seat_0','seat_2','seat_4']}}}));await wait();assert.equal(await page.locator('.avatar').count(),3);report.interactionChecks++;
  // Real Chromium touch pointer capture and cancellation, not dispatchEvent simulation.
  await page.setViewportSize({width:844,height:640});const cdp=await page.context().newCDPSession(page);
  const touch=async(type,points=[])=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:points});
  const touchStart=async()=>{await tile().scrollIntoViewIfNeeded();const b=await tile().boundingBox(),p={x:b.x+b.width/2,y:b.y+b.height/2};assert.ok(p.y>=0&&p.y<640);await touch("touchStart",[p]);await touch("touchMove",[{x:p.x,y:p.y-10}]);};
  await opening();await touchStart();await touch("touchCancel");assert.equal(await requestCount(),0);report.interactionChecks++;
  await opening();await touchStart();const dest=await page.evaluate(()=>window.harness.openingPoint());assert.ok(dest.y>=0&&dest.y<640,JSON.stringify(dest));await touch("touchMove",[dest]);await touch("touchEnd");await page.waitForFunction(()=>window.harness.requests.length===1);assert.deepEqual(await page.evaluate(()=>window.harness.requests[0].body.command.payload),{placements:[{tile:"1:1",end:null}],closed:false});report.interactionChecks++;await cdp.detach();
  await page.setViewportSize({width:1366,height:768});await reset(4);await button("\u0420\u0430\u0437\u043c\u043e\u0442\u0430\u0442\u044c \u0432\u0435\u0442\u0432\u044c").click();await page.evaluate(()=>window.harness.patch({view:{view:{board:[{tile:"1:1",parent:null,closed:false},{tile:"1:2",parent:"1:1/1",closed:false},{tile:"2:3",parent:"1:2/0",closed:false},{tile:"3:4",parent:"2:3/0",closed:false},{tile:"4:5",parent:"3:4/0",closed:false},{tile:"5:6",parent:"4:5/0",closed:false}]}}}));await wait();const movable=await page.evaluate(()=>{const {geometry}=window.testModules,board=window.harness.get().view.view.board,layout=geometry.layoutBoard(board,"central_four");return board.find(r=>geometry.branchTargets(layout,board,r.tile,"central_four").some(c=>c.placed.direction!==layout.tiles.find(p=>p.row.tile===r.tile).direction))?.tile;});assert.ok(movable);const placed=page.locator(`[data-domino-tile="${movable}"][data-ghost=false]`),before=await placed.getAttribute("transform");await placed.focus();await page.keyboard.press("Enter");await wait();assert.notEqual(await placed.getAttribute("transform"),before);assert.equal(await requestCount(),0);report.interactionChecks++;
  await reset(4);await settings().click();await roomSwitch("\u0417\u0432\u0443\u043a\u0438 \u0438\u0433\u0440\u044b").click();await page.waitForFunction(()=>[...document.querySelectorAll('.menuSettings button')].some(b=>b.textContent==="\u0417\u0432\u0443\u043a\u0438 \u0438\u0433\u0440\u044b"&&b.getAttribute("aria-checked")==="false"));await settings().click();await page.evaluate(()=>window.harness.patch({view:{revision:6,actions:[],view:{phase:"review",last_round:{round:1,reason:"fish",fish:"seat_1",winners:["seat_2"],residuals:{seat_0:5,seat_1:7,seat_2:1,seat_3:8}},result:{final:true,winners:["seat_2"],places:{seat_2:1,seat_0:2,seat_1:3,seat_3:4}}}}}));await page.locator('.gameStatus').getByText(/\u0420\u044b\u0431\u0430!/).waitFor();assert.equal(await page.locator('dialog.finishCard[open]').count(),0);
  await page.evaluate(()=>window.harness.patch({view:{revision:7,view:{phase:"completed"}}}));
  await page.getByRole('dialog',{name:"\u0420\u0435\u0437\u0443\u043b\u044c\u0442\u0430\u0442 \u043f\u0430\u0440\u0442\u0438\u0438"}).waitFor();assert.equal(await requestCount(),0);report.interactionChecks++;
  await reset(4);await page.evaluate(()=>window.harness.patch({view:{actions:[{action:"place"}],view:{phase:"playing",turn:"seat_0",board:[{tile:"1:1",parent:null,closed:false},{tile:"1:2",parent:"1:1/1",closed:false},{tile:"1:3",parent:"1:1/3",closed:false}],hand:["2:2","3:3","4:6"],placements:[{tile:"2:2",end:"1:2/0"},{tile:"3:3",end:"1:3/0"}]}}}));await wait();
  await page.locator('[data-hand-tile="2:2"]').click();await page.locator('.board [data-ghost=true][role=button]').first().click();assert.equal(await requestCount(),0);
  await button("\u0414\u043e\u0431\u0430\u0432\u0438\u0442\u044c \u0435\u0449\u0451 \u0434\u0443\u0431\u043b\u044c").click();await page.locator('[data-hand-tile="3:3"]').click();await page.locator('.board [data-ghost=true][role=button]').first().click();assert.equal(await requestCount(),0);
  await button("\u0417\u0430\u043a\u0440\u044b\u0442\u044c \u043e\u0431\u0430 \u0434\u0443\u0431\u043b\u044f").click();await page.waitForFunction(()=>window.harness.requests.length===1);assert.deepEqual(await page.evaluate(()=>window.harness.requests[0].body.command.payload),{placements:[{tile:"2:2",end:"1:2/0"},{tile:"3:3",end:"1:3/0"}],closed:true});report.interactionChecks++;
  await reset(2,"opening");await page.evaluate(()=>window.harness.patch({view:{view:{previous_company_losers:["p0"]}}}));await wait();
  assert.equal((await page.locator(".statusPill").innerText()).trim(),"\u0412\u0430\u0448 \u0445\u043e\u0434");
  const trophyGeometry=await page.locator(".goatTrophy").evaluate(el=>{
    const trophy=el.getBoundingClientRect(),video=el.parentElement.getBoundingClientRect(),name=el.parentElement.querySelector(".avatarCaption strong").getBoundingClientRect();
    return {center:trophy.left+trophy.width/2-video.left-video.width/2,bottom:trophy.bottom-name.bottom};
  });
  assert.ok(Math.abs(trophyGeometry.center)<=1&&Math.abs(trophyGeometry.bottom)<=2,JSON.stringify(trophyGeometry));
  await page.evaluate(()=>window.harness.patch({view:{actions:[],view:{turn:"seat_1"}}}));await wait();
  assert.match((await page.locator(".statusPill").innerText()).trim(),/^\u0425\u043e\u0434\u0438\u0442: VeryLongParticipant/);
  await reset(2,"deal");await page.evaluate(()=>window.harness.patch({view:{actions:[{action:"swap_request"},{action:"shuffle_seats"}]}}));await wait();
  assert.equal(await page.getByRole("combobox",{name:"\u041e\u0431\u043c\u0435\u043d \u043c\u0435\u0441\u0442\u0430\u043c\u0438"}).count(),0);
  // SP-UX2-D: the server offers controls, clients only display the remaining time.
  await reset(2);await page.evaluate(()=>{window.harness.videoNodes();window.harness.patch({view:{revision:8,actions:[{action:"hold_auto_deal"},{action:"shuffle_now"}],view:{phase:"review",turn:null,round_auto_remaining_ms:5000}}});});await wait();
  assert.equal(await page.locator(".roundCountdown button").count(),2);
  await page.waitForFunction(()=>Number(document.querySelector('[role=timer]')?.textContent)<5);
  await button("\u041e\u0442\u043c\u0435\u043d\u0430 \u0430\u0432\u0442\u043e\u0440\u0430\u0437\u0434\u0430\u0447\u0438").click();await page.waitForFunction(()=>window.harness.requests.length===1);
  assert.equal(await page.evaluate(()=>window.harness.requests[0].body.command.action),"hold_auto_deal");
  await page.evaluate(()=>window.harness.patch({view:{revision:9,actions:[],view:{round_auto_remaining_ms:180000,round_hold_by:"seat_1"}}}));await wait();
  assert.equal(await page.locator(".roundCountdown button").count(),0);assert.match(await page.locator(".roundCountdown").innerText(),/VeryLongParticipantName/);
  await page.evaluate(()=>window.harness.patch({view:{revision:10,actions:[{action:"shuffle_now"}],view:{round_hold_by:"seat_0"}}}));await wait();
  assert.equal(await page.locator(".roundCountdown button").count(),1);await button("\u0420\u0430\u0437\u043c\u0435\u0448\u0430\u0442\u044c \u043a\u043e\u0441\u0442\u044f\u0448\u043a\u0438").click();await page.waitForFunction(()=>window.harness.requests.length===2);
  assert.equal(await page.evaluate(()=>window.harness.requests[1].body.command.action),"shuffle_now");
  await page.evaluate(()=>window.harness.patch({view:{revision:11,lifecycle:"completed",actions:[],view:{phase:"completed",result:{final:true,winners:["seat_0"],places:{seat_0:1,seat_1:2}}}}}));await wait();
  assert.ok(await page.evaluate(()=>window.harness.sameVideos()));assert.equal(await page.locator(".table dialog[open]:not(:modal)").count(),1);
  await reset(3);await page.evaluate(()=>window.harness.patch({view:{revision:7,actions:[{action:"cancel_vote"}],view:{vote:{kind:"undo_request",actor:"seat_0"}}}}));await wait();
  assert.equal(await page.getByText("\u0412\u044b \u043f\u043e\u043f\u0440\u043e\u0441\u0438\u043b\u0438 \u043f\u0435\u0440\u0435\u0445\u043e\u0434\u0438\u0442\u044c. \u0416\u0434\u0438\u0442\u0435 \u043e\u0442\u0432\u0435\u0442 \u043e\u0442 \u0441\u043e\u043f\u0435\u0440\u043d\u0438\u043a\u043e\u0432",{exact:true}).count(),1);
  await button("\u041e\u0442\u043e\u0437\u0432\u0430\u0442\u044c \u043f\u0440\u043e\u0441\u044c\u0431\u0443 \u043f\u0435\u0440\u0435\u0445\u043e\u0434\u0438\u0442\u044c").click();await page.waitForFunction(()=>window.harness.requests.length===1);assert.equal(await page.evaluate(()=>window.harness.requests[0].body.command.action),"cancel_vote");
  console.log("PASS SP-UX2-D: shared review controls, undo requester and nonmodal result with live videos");
  // UX05A4: local defaults, switch semantics, retained draft/media, and keyboard placement.
  await opening();await page.evaluate(()=>window.harness.patch({view:{view:{hand:['1:1','0:5','3:3']}}}));await wait();
  const settingsSnapshot=()=>page.evaluate(()=>{const scene=document.querySelector('.scene'),table=document.querySelector('.table'),menu=document.querySelector('.menuSettings');return {mode:scene.dataset.mode,seating:scene.dataset.seating,compact:scene.dataset.concentrate,animate:scene.dataset.animate,surface:table.dataset.surface,zoom:document.querySelector('[data-board-zoom-value]').textContent,vars:['--kitchen-dim','--table-opacity','--table-dim'].map(k=>scene.style.getPropertyValue(k)),hand:[...document.querySelectorAll('[data-hand-tile]')].map(n=>n.dataset.handTile),cycles:[...menu.querySelectorAll('[aria-live="polite"]')].map(n=>n.textContent),toggles:[...menu.querySelectorAll('[role="switch"]')].map(n=>n.getAttribute('aria-checked')),ranges:[...menu.querySelectorAll('input[type="range"]')].map(n=>n.value)};});
  await page.evaluate(()=>window.harness.videoNodes());await settings().click();const initialVisualization=await settingsSnapshot();
  assert.equal(await page.getByRole('button',{name:'\u0412\u044b\u0431\u043e\u0440 \u0445\u043e\u0434\u0430 \u0441 \u043a\u043b\u0430\u0432\u0438\u0430\u0442\u0443\u0440\u044b',exact:true}).count(),0);
  const doublesSwitch=page.getByRole('switch',{name:'\u0414\u0443\u0431\u043b\u0438 \u043f\u0435\u0440\u0432\u044b\u0435',exact:true});assert.equal(await doublesSwitch.getAttribute('aria-checked'),'false');await doublesSwitch.focus();await page.keyboard.press('Space');assert.equal(await doublesSwitch.getAttribute('aria-checked'),'true');
  for(const label of ['\u0418\u0433\u0440\u043e\u0432\u043e\u0435 \u043f\u043e\u043b\u0435','\u0420\u0430\u0441\u043f\u043e\u043b\u043e\u0436\u0435\u043d\u0438\u0435 \u0438\u0433\u0440\u043e\u043a\u043e\u0432','\u0426\u0432\u0435\u0442 \u043a\u043e\u0441\u0442\u044f\u0448\u0435\u043a','\u0421\u043e\u0440\u0442\u0438\u0440\u043e\u0432\u043a\u0430','\u0421\u0442\u0430\u0440\u0448\u0430\u044f \u043f\u043e\u043b\u043e\u0432\u0438\u043d\u0430','\u041f\u043e\u0432\u0435\u0440\u0445\u043d\u043e\u0441\u0442\u044c \u0441\u0442\u043e\u043b\u0430'])await button(label+': \u0441\u043b\u0435\u0434\u0443\u044e\u0449\u0438\u0439 \u0432\u0430\u0440\u0438\u0430\u043d\u0442').click();
  await roomSwitch('\u041a\u043e\u043c\u043f\u0430\u043a\u0442\u043d\u044b\u0435 \u0430\u0432\u0430\u0442\u0430\u0440\u044b').click();await roomSwitch('\u0410\u043d\u0438\u043c\u0430\u0446\u0438\u044f').click();await roomSwitch('\u0417\u0432\u0443\u043a\u0438 \u0438\u0433\u0440\u044b').click();await page.waitForFunction(()=>[...document.querySelectorAll('.menuSettings button')].some(b=>b.textContent==='\u0417\u0432\u0443\u043a\u0438 \u0438\u0433\u0440\u044b'&&b.getAttribute('aria-checked')==='false'));
  for(const range of await page.locator('.menuSettings input[type="range"]').all()){await range.focus();await page.keyboard.press('End');}
  assert.notDeepEqual(await settingsSnapshot(),initialVisualization);await settings().click();
  await button('\u0423\u0432\u0435\u043b\u0438\u0447\u0438\u0442\u044c \u0438\u0433\u0440\u043e\u0432\u043e\u0435 \u043f\u043e\u043b\u0435').click();await button('\u0420\u0430\u0437\u043c\u043e\u0442\u0430\u0442\u044c \u0432\u0435\u0442\u0432\u044c').click();
  const firstHand=page.locator('[data-hand-tile]').first();await firstHand.focus();await page.keyboard.press('Alt+ArrowRight');
  await tile().focus();await page.keyboard.press('Enter');await wait();assert.equal(await tile().getAttribute('aria-pressed'),'true');assert.equal(await requestCount(),0);
  await settings().click();await button('\u0412\u043e\u0441\u0441\u0442\u0430\u043d\u043e\u0432\u0438\u0442\u044c \u0438\u0441\u0445\u043e\u0434\u043d\u044b\u0435 \u043d\u0430\u0441\u0442\u0440\u043e\u0439\u043a\u0438').click();await wait();assert.deepEqual(await settingsSnapshot(),initialVisualization);assert.equal(await tile().getAttribute('aria-pressed'),'true');assert.equal(await button('\u0410\u0432\u0442\u043e\u043c\u0430\u0442\u0438\u0447\u0435\u0441\u043a\u043e\u0435 \u0432\u044b\u0440\u0430\u0432\u043d\u0438\u0432\u0430\u043d\u0438\u0435 \u043a\u043e\u0441\u0442\u044f\u0448\u0435\u043a \u043d\u0430 \u0441\u0442\u043e\u043b\u0435').getAttribute('aria-pressed'),'true');assert.equal(await button('\u0420\u0430\u0437\u043c\u043e\u0442\u0430\u0442\u044c \u0432\u0435\u0442\u0432\u044c').getAttribute('aria-pressed'),'false');assert.equal(await requestCount(),0);assert.ok(await page.evaluate(()=>window.harness.sameVideos()));
  await settings().click();const keyboardTarget=page.locator('.board [data-ghost=true][role=button]').first();await keyboardTarget.focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>window.harness.requests.length===1);assert.deepEqual(await page.evaluate(()=>window.harness.requests[0].body.command.payload),{placements:[{tile:'1:1',end:null}],closed:false});report.interactionChecks++;
  console.log("PASS UX05A4: local defaults, accessible switch, retained draft/media and keyboard placement");
  // UX05B: a local third appearance, full legacy round-trip and invariant authority.
  const switchAppearance=()=>cycle("\u0418\u0433\u0440\u043e\u0432\u043e\u0435 \u043f\u043e\u043b\u0435");
  await reset(4);
  await page.evaluate(()=>{window.harness.videoNodes();window.ux05bNodes=[...document.querySelectorAll('.avatar, .board, [data-hand-tile], [data-domino-tile][data-ghost=false]')];});
  const artworkSnapshot=()=>page.evaluate(()=>{const b=document.querySelector('.board'),tile=b.querySelector('[data-domino-tile][data-ghost=false]'),hit=tile.querySelector('[data-domino-hit]'),m=b.getScreenCTM(),r=hit.getBoundingClientRect();return {mode:document.querySelector('.scene').dataset.mode,art:tile.querySelector('[data-domino-visual]').innerHTML,hand:document.querySelector('[data-hand-tile] svg').innerHTML,transform:tile.getAttribute('transform'),frame:b.getAttribute('viewBox'),matrix:[m.a,m.b,m.c,m.d],hit:[r.width,r.height]};});
  const legacy=await artworkSnapshot();assert.equal(legacy.mode,'tilt');assert.equal(await page.locator('[data-tile-realistic]').count(),0);
  await switchAppearance();await wait();const real=await artworkSnapshot();assert.equal(real.mode,'realistic');assert.notEqual(real.art,legacy.art);assert.notEqual(real.hand,legacy.hand);
  for(const k of ['transform','frame','matrix','hit'])assert.deepEqual(real[k],legacy[k],k);
  assert.ok(await page.locator('.board [data-domino-tile][data-ghost=false] [data-tile-realistic]').count()>0);
  assert.ok(await page.locator('.hand [data-tile-realistic][data-tile-color="white"]').count()>0);
  assert.ok(await page.evaluate(()=>{const ids=[...document.querySelectorAll('[data-tile-realistic] defs [id]')].map(e=>e.id);return ids.length>0&&new Set(ids).size===ids.length;}));
  if(output){mkdirSync(output,{recursive:true});await page.screenshot({path:join(output,'domino-realistic-fixture.png'),fullPage:true});}
  await cycle("\u0426\u0432\u0435\u0442 \u043a\u043e\u0441\u0442\u044f\u0448\u0435\u043a");await wait();assert.ok(await page.locator('.hand [data-tile-realistic][data-tile-color="ivory"]').count()>0);
  await cycle("\u0426\u0432\u0435\u0442 \u043a\u043e\u0441\u0442\u044f\u0448\u0435\u043a");await switchAppearance();await wait();assert.equal((await artworkSnapshot()).mode,'flat');assert.equal(await page.locator('[data-tile-realistic]').count(),0);
  await switchAppearance();await wait();assert.deepEqual(await artworkSnapshot(),legacy);assert.ok(await page.evaluate(()=>window.ux05bNodes.every(n=>n.isConnected)&&window.harness.sameVideos()));assert.equal(await requestCount(),0);report.interactionChecks++;
  await opening();await tile().click();assert.equal(await tile().getAttribute('aria-pressed'),'true');await switchAppearance();await wait();assert.equal(await tile().getAttribute('aria-pressed'),'true');const realisticTarget=page.locator('.board [data-ghost=true][role=button]').first();assert.equal(await realisticTarget.locator('[data-tile-realistic]').count(),1);assert.equal(await requestCount(),0);await realisticTarget.focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>window.harness.requests.length===1);assert.deepEqual(await page.evaluate(()=>window.harness.requests[0].body.command.payload),{placements:[{tile:'1:1',end:null}],closed:false});report.interactionChecks++;
  await reset(4,'deal');await switchAppearance();await wait();assert.equal(await page.locator('.stock button [data-tile-realistic][data-tile-side="back"]').count(),28);assert.equal(await page.locator('.stock [data-realistic-pip]').count(),0);assert.equal(await requestCount(),0);report.interactionChecks++;
  console.log("PASS UX05B: optional material, legacy round-trip, stock privacy, geometry, draft and media identity");
  // UX06A: prompt presentation does not resize the board/hand or submit a command.
  for(const [width,height] of [[1366,768],[390,844],[844,390]]){
    await page.setViewportSize({width,height});await reset(4);
    await page.evaluate(()=>window.harness.patch({view:{actions:[{action:"place"}],view:{phase:"playing",turn:"seat_0",board:[{tile:"1:1",parent:null,closed:false},{tile:"1:2",parent:"1:1/1",closed:false},{tile:"1:3",parent:"1:1/3",closed:false}],hand:["2:2","3:3","4:6"],placements:[{tile:"2:2",end:"1:2/0"},{tile:"3:3",end:"1:3/0"}]}}}));await wait();
    const promptGeometry=()=>page.evaluate(()=>{const rect=selector=>{const r=document.querySelector(selector).getBoundingClientRect();return [r.x+scrollX,r.y+scrollY,r.width,r.height];};return {board:rect('.boardViewport'),hand:rect('.hand'),anchor:rect('.handActions')};});
    const before=await promptGeometry();
    await page.locator('[data-hand-tile="2:2"]').click();await page.locator('.board [data-ghost=true][role=button]').first().click();await wait();
    const prompt=page.locator('[data-game-prompt="action"].actionPrompt');await prompt.waitFor();assert.equal(await prompt.getAttribute('role'),'group');
    const after=await promptGeometry();for(const key of ['board','hand','anchor'])for(let i=0;i<4;i++)assert.ok(Math.abs(after[key][i]-before[key][i])<=1,JSON.stringify({width,height,key,before,after}));
    const layer=page.locator('[data-game-prompt-layer]');const shape=await layer.evaluate(el=>{const b=el.getBoundingClientRect(),h=document.querySelector('.hand').getBoundingClientRect(),a=document.querySelector('.handActions');return {position:getComputedStyle(el).position,pointer:getComputedStyle(el).pointerEvents,anchorOverflow:getComputedStyle(a).overflowY,above:b.bottom<=h.top+1,scroll:el.scrollHeight-el.clientHeight,horizontal:el.scrollWidth-el.clientWidth};});
    assert.equal(shape.position,'absolute');assert.equal(shape.pointer,'none');assert.equal(shape.anchorOverflow,'visible');assert.ok(shape.above&&shape.horizontal<=2,JSON.stringify({width,height,shape}));if(width===1366)assert.ok(shape.scroll<=2,JSON.stringify(shape));
    const controls=await prompt.getByRole('button').all();assert.ok(controls.length>=3);for(const control of controls)assert.ok(await control.isEnabled());assert.equal(await requestCount(),0);
    if(output&&width===1366){mkdirSync(output,{recursive:true});await page.screenshot({path:join(output,'domino-game-prompt-fixture.png'),fullPage:true});}
    await page.evaluate(()=>window.harness.patch({fresh:false,streamed:true}));await wait();assert.equal(await page.locator('[data-game-prompt-layer]').count(),0);assert.equal(await requestCount(),0);report.interactionChecks++;
  }
  await page.setViewportSize({width:1366,height:768});await reset(4,'deal');
  assert.equal(await page.locator('[data-game-prompt="action"].dealHint').count(),1);
  await reset(4);await page.evaluate(()=>window.harness.patch({view:{actions:[{action:'vote'}],view:{vote:{kind:'undo_request',actor:'seat_1'}}}}));await wait();assert.equal(await page.locator('[data-game-prompt="confirmation"].votePrompt').count(),1);assert.equal(await requestCount(),0);report.interactionChecks++;
  console.log("PASS UX06A: anchored prompt layer, stable geometry and stale authority fence");
  // UX06B: the add-first offer remains actionable during direct drag and hand reorder.
  const multiFixture=async()=>{
    await reset(4);await page.evaluate(()=>window.harness.patch({view:{actions:[{action:"place"}],view:{phase:"playing",turn:"seat_0",board:[{tile:"1:1",parent:null,closed:false},{tile:"1:2",parent:"1:1/1",closed:false},{tile:"1:3",parent:"1:1/3",closed:false}],hand:["2:2","3:3","4:6"],placements:[{tile:"2:2",end:"1:2/0"},{tile:"3:3",end:"1:3/0"}]}}}));await wait();
    await page.locator('[data-hand-tile="2:2"]').click();await page.locator('.board [data-ghost=true][role=button]').first().click();await wait();
  };
  const stagedCount=()=>page.locator('[data-hand-tile][data-staged=true]').count();
  const addDouble=button("\u0414\u043e\u0431\u0430\u0432\u0438\u0442\u044c \u0435\u0449\u0451 \u0434\u0443\u0431\u043b\u044c");
  const secondDouble=page.locator('[data-hand-tile="3:3"]');
  const ux06bOtherTile=page.locator('[data-hand-tile="4:6"]');
  const handOrder=()=>page.locator('[data-hand-tile]').evaluateAll(nodes=>nodes.map(n=>n.dataset.handTile));
  await multiFixture();assert.equal(await stagedCount(),1);assert.equal(await requestCount(),0);
  assert.equal(await page.locator('.actionPrompt .promptActions button').first().textContent(),await addDouble.textContent());
  assert.equal(await secondDouble.getAttribute('data-raised'),'true');assert.equal(await secondDouble.getAttribute('data-playable'),'true');assert.equal(await ux06bOtherTile.getAttribute('data-playable'),'false');
  // Real mouse reorder, with the offer still active and no placement request.
  await secondDouble.scrollIntoViewIfNeeded();const reorderFrom=await secondDouble.boundingBox(),reorderTo=await ux06bOtherTile.boundingBox(),oldHandOrder=await handOrder();
  await page.mouse.move(reorderFrom.x+reorderFrom.width/2,reorderFrom.y+reorderFrom.height/2);await page.mouse.down();await page.mouse.move(reorderTo.x+reorderTo.width/2,reorderTo.y+reorderTo.height/2,{steps:8});await page.mouse.up();await wait();
  assert.notDeepEqual(await handOrder(),oldHandOrder);assert.equal(await stagedCount(),1);assert.ok(await addDouble.isVisible());assert.equal(await requestCount(),0);
  // Drag directly, without pressing Add another double.
  await secondDouble.scrollIntoViewIfNeeded();const secondFrom=await secondDouble.boundingBox();await page.mouse.move(secondFrom.x+secondFrom.width/2,secondFrom.y+secondFrom.height/2);await page.mouse.down();await page.mouse.move(secondFrom.x+secondFrom.width/2,secondFrom.y+secondFrom.height/2-10);
  const secondGhost=page.locator('.board [data-ghost=true][role=button][data-domino-tile="3:3"]').first();await secondGhost.waitFor();await page.locator('.board').scrollIntoViewIfNeeded();const secondDest=await secondGhost.locator('[data-domino-hit]').boundingBox();await page.mouse.move(secondDest.x+secondDest.width/2,secondDest.y+secondDest.height/2,{steps:8});await page.mouse.up();await wait();
  assert.equal(await stagedCount(),2);assert.equal(await requestCount(),0);assert.equal(await addDouble.count(),0);
  await button("\u0417\u0430\u043a\u0440\u044b\u0442\u044c \u043e\u0431\u0430 \u0434\u0443\u0431\u043b\u044f").click();await page.waitForFunction(()=>window.harness.requests.length===1);assert.deepEqual(await page.evaluate(()=>window.harness.requests[0].body.command.payload),{placements:[{tile:'2:2',end:'1:2/0'},{tile:'3:3',end:'1:3/0'}],closed:true});report.interactionChecks++;
  // Cancellation and revocation never resurrect a staged group.
  await multiFixture();await button("\u041e\u0442\u043c\u0435\u043d\u0438\u0442\u044c \u0432\u044b\u0431\u043e\u0440").click();assert.equal(await stagedCount(),0);assert.equal(await requestCount(),0);report.interactionChecks++;
  await multiFixture();await page.evaluate(()=>window.harness.patch({view:{actions:[]}}));await wait();assert.equal(await stagedCount(),0);assert.equal(await addDouble.count(),0);await page.evaluate(()=>window.harness.patch({view:{actions:[{action:'place'}]}}));await wait();assert.equal(await stagedCount(),0);assert.equal(await addDouble.count(),0);assert.equal(await requestCount(),0);report.interactionChecks++;
  await multiFixture();await page.evaluate(()=>window.harness.patch({view:{revision:6}}));await wait();assert.equal(await stagedCount(),0);assert.equal(await addDouble.count(),0);assert.equal(await requestCount(),0);report.interactionChecks++;
  console.log("PASS UX06B: add-first, direct second-double drag, hand reorder and authority fencing");
  // UX06C: centered text shares the exact existing hand target and never steals input.
  for(const [width,height] of [[1366,768],[390,844],[844,390]]){
    await page.setViewportSize({width,height});await reset(4,'deal');
    const target=page.locator('.hand[data-deal-target=true]'),hint=target.locator('.dealTargetHint');
    await hint.waitFor();const measure=await hint.evaluate(el=>{const a=el.getBoundingClientRect(),b=el.parentElement.getBoundingClientRect();return {dx:Math.abs(a.x+a.width/2-b.x-b.width/2),dy:Math.abs(a.y+a.height/2-b.y-b.height/2),pointer:getComputedStyle(el).pointerEvents,outline:getComputedStyle(el.parentElement).outlineStyle,outlineWidth:getComputedStyle(el.parentElement).outlineWidth};});
    assert.ok(measure.dx<=2&&measure.dy<=2&&measure.pointer==='none'&&measure.outline==='solid'&&measure.outlineWidth==='2px',JSON.stringify(measure));
    if(width===1366){await page.emulateMedia({forcedColors:"active"});const outline=await target.evaluate(el=>({style:getComputedStyle(el).outlineStyle,width:getComputedStyle(el).outlineWidth}));assert.deepEqual(outline,{style:"solid",width:"2px"});await page.emulateMedia({forcedColors:"none"});}
    assert.equal(await requestCount(),0);await page.evaluate(()=>window.harness.patch({fresh:false,streamed:true}));await wait();assert.equal(await hint.count(),0);assert.equal(await target.count(),0);assert.equal(await requestCount(),0);report.interactionChecks++;
  }
  await page.setViewportSize({width:1366,height:768});
  console.log("PASS UX06C: centered non-interactive deal hint, real target and authority fence");
  // UX08: actual surface, committed pass chain, no synthetic game command.
  const goatFixture=async(reduced)=>{
    await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'});await opening();
    await page.evaluate(()=>window.harness.videoNodes());
    const committed=async(revision,kind,turn)=>{await page.evaluate(({revision,kind,turn})=>{const view=window.harness.get().view;window.harness.patch({events:[{activity_id:view.activity_id,revision,ordinal:0,kind,payload:{round_no:1}}],view:{revision,actions:[],view:{phase:'playing',turn,last_player:'seat_0',board:[{tile:'1:1',parent:null,closed:false}],hand:[],stock_count:0}}});},{revision,kind,turn});await wait();};
    await committed(6,'place','seat_1');await committed(7,'pass','seat_2');assert.equal(await page.locator('[data-goat-effect]').count(),0);await committed(8,'pass','seat_3');assert.equal(await page.locator('[data-goat-effect]').count(),0);await committed(9,'pass','seat_0');
    const effect=page.locator('[data-goat-effect]');await effect.waitFor();assert.equal(await effect.getAttribute('data-goat-reduced'),String(reduced));assert.equal(await effect.evaluate(el=>getComputedStyle(el).pointerEvents),'none');assert.equal(await effect.locator('[data-goat-sprite]').count(),reduced?0:1);assert.equal(await requestCount(),0);assert.ok(await page.evaluate(()=>window.harness.sameVideos()));
    await page.evaluate(()=>window.harness.patch({fresh:false,streamed:true}));await effect.waitFor({state:'detached'});await page.evaluate(()=>window.harness.patch({fresh:true}));await wait();assert.equal(await effect.count(),0);assert.equal(await requestCount(),0);report.interactionChecks++;
  };
  await goatFixture(false);await goatFixture(true);
  // SP-UX2-C: a server-confirmed final pass need not replay intermediate revisions.
  await page.emulateMedia({reducedMotion:"no-preference"});await opening();
  await page.evaluate(()=>{const v=window.harness.get().view;window.harness.patch({events:[{activity_id:v.activity_id,revision:9,ordinal:0,kind:"pass",payload:{round_no:1,deal_attempt:0,goat_mover:"seat_0"}}],view:{revision:9,actions:[],view:{phase:"playing",turn:"seat_0",last_player:"seat_0",board:[{tile:"1:1",parent:null,closed:false}],hand:[],stock_count:0}}});});await wait();
  await page.locator('[data-goat-effect]').waitFor();
  await page.evaluate(()=>window.harness.patch({events:[],view:{revision:10}}));await wait();
  assert.equal(await page.locator('[data-goat-effect]').count(),1,"ordinary revisions do not cancel the decorative goat");
  await page.evaluate(()=>window.harness.patch({fresh:false,streamed:true}));await page.locator('[data-goat-effect]').waitFor({state:"detached"});
  // Confirmed stock movement is face-down and does not issue game commands.
  await reset(4,"deal");
  await page.evaluate(()=>{const v=window.harness.get().view,slots=Array.from({length:27},(_,i)=>String(i+1));window.harness.patch({events:[{activity_id:v.activity_id,revision:6,ordinal:0,kind:"deal_pick",payload:{round_no:1,deal_attempt:0,stock_actor:"seat_0",stock_taken:1}}],view:{revision:6,view:{stock_count:27,stock_slots:slots,stock_layout:slots}}});});await wait();
  const stockFlight=page.locator('[data-stock-flight]');await stockFlight.first().waitFor();
  assert.equal(await stockFlight.first().evaluate(el=>getComputedStyle(el).pointerEvents),"none");
  assert.equal(await requestCount(),0);
  await page.evaluate(()=>window.harness.patch({events:[],view:{revision:7,actions:[],view:{phase:"opening",stock_slots:[]}}}));await wait();
  await page.locator('[data-stock-gather-hand]').waitFor();
  await page.evaluate(()=>window.harness.patch({fresh:false,streamed:true}));await page.locator('[data-stock-gather-hand]').waitFor({state:"detached"});
  assert.equal(await page.locator('[data-stock-flight]').count(),0);assert.equal(await requestCount(),0);
  report.interactionChecks+=3;
  console.log("PASS UX08: committed all-pass, non-blocking original sprite, reduced motion and stale cancellation");
  // SP-UX2-A: no actionable-turn claim until the new controller has legal actions.
  await opening();await page.evaluate(()=>window.harness.patch({view:{actions:[]}}));await wait();
  assert.match(await page.locator('.statusPill').innerText(),/\u0421\u0438\u043d\u0445\u0440\u043e\u043d\u0438\u0437\u0430\u0446\u0438\u044f/);
  assert.equal(await requestCount(),0);
  await page.evaluate(()=>window.harness.patch({view:{revision:6,controller_generation:2,actions:[{action:'place'}]}}));await wait();
  assert.match(await page.locator('.statusPill').innerText(),/\u0412\u0430\u0448 \u0445\u043e\u0434/);
  await tile().dblclick();await page.waitForFunction(()=>window.harness.requests.length===1);
  assert.equal(await page.evaluate(()=>window.harness.requests[0].body.command.controller_generation),2);report.interactionChecks++;
  // Real MediaEntry: declining local capture still joins; no toggle is called.
  await reset(4);
  await page.evaluate(()=>{const {React:R,client,MediaEntry}=window.testModules;const host=document.createElement('div');document.body.append(host);const root=client.createRoot(host),calls=[];const provider={current:{join(){calls.push('join');},toggle(kind){calls.push(kind);}}};const render=joined=>root.render(R.createElement(MediaEntry,{provider,view:{state:{joined,occupied:false,meeting_id:'fixture-meeting',muted:false},microphone:false,camera:false,restoring:false},audio:{microphone:'',camera:''}}));window.__entry={host,root,calls,render};render(false);});
  await page.getByRole('button',{name:'ui.media_later'}).click();
  assert.deepEqual(await page.evaluate(()=>window.__entry.calls),['join']);
  await page.evaluate(()=>window.__entry.render(true));await wait();assert.deepEqual(await page.evaluate(()=>window.__entry.calls),['join']);
  await page.evaluate(()=>{window.__entry.root.unmount();window.__entry.host.remove();delete window.__entry;});
  // Spectators are visible, not additional seats or hand recipients.
  await reset(4);await page.evaluate(()=>{const w=window.harness.get().workspace,m=w.media;window.harness.patch({workspace:{...w,people:[...w.people,{id:'spectator',nickname:'Observer',self:false}],media:{...m,remote:{...m.remote,spectator:m.local},state:{...m.state,peers:[...m.state.peers,{id:'spectator',camera:true}]}}}});});await wait();
  assert.equal(await page.locator('.avatar').count(),4);assert.equal(await page.locator('[data-spectator-avatar="spectator"] video').count(),1);assert.equal(await requestCount(),0);
  await page.evaluate(()=>{const w=window.harness.get().workspace;window.harness.patch({view:{role:'spectator',viewer_seat_id:null,controller_generation:null,actions:[],view:{hand:[]}},workspace:{...w,people:w.people.map(p=>({...p,self:p.id==='spectator'}))}});});await wait();
  assert.equal(await page.locator('[data-spectator-avatar="spectator"] video').count(),1);assert.equal(await page.locator('[data-hand-tile]').count(),0);assert.equal(await requestCount(),0);
  await page.evaluate(()=>{const w=window.harness.get().workspace;window.harness.patch({workspace:{...w,people:w.people.filter(p=>p.id!=='spectator')}});});await wait();assert.equal(await page.locator('[data-domino-spectators]').count(),0);report.interactionChecks++;
  console.log("PASS SP-UX2-A: authority status, receive-only entry, scoped spectator media");
  assert.deepEqual(errors,[]);console.log(`Domino React browser fixture: ${report.layoutCases} layouts, ${report.interactionChecks} interaction groups passed.`);
}catch(error){report.failures.push(String(error));throw error;}finally{if(output){mkdirSync(output,{recursive:true});writeFileSync(join(output,"domino-browser-report.json"),JSON.stringify({...report,pageErrors:errors},null,2));}await browser?.close();}

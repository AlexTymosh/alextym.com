import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,test} from "node:test";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const source=resolve(root,"portfolio/sameplace/frontend/src/activities/oligarch-ui");
const out=mkdtempSync(join(tmpdir(),"sameplace-oligarch-locale-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const host=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc");
execFileSync(process.execPath,[tsc,"--strict","--target","ES2020","--lib","ES2020,DOM","--module","commonjs","--rootDir",source,"--outDir",out,resolve(source,"localization.ts"),resolve(source,"presentation-preferences.ts"),resolve(source,"city-model.ts")],{stdio:"inherit"});
const local=createRequire(join(out,"entry.cjs"));
const ts=createRequire(tsc)(join(dirname(tsc),"../lib/typescript.js"));
const {MESSAGES}=local("./messages.ru.js");
const {LOCALES,DEFAULT_PREFERENCES,readPreferences,encodePreferences,preferenceKey,NUMBER_LOCALES}=local("./presentation-preferences.js");
const {translator,formatMoney,formatCompact,errorKey,journalKey}=local("./localization.js");
const {ZAPORIZHZHIA}=local("./zaporizhzhia.generated.js");
const {cellLabel}=local("./city-model.js");
const uiFiles=["OligarchSurface.ru.tsx","OligarchFinance.ru.tsx","OligarchAvatars.ru.tsx","OligarchEvents.ru.tsx"];
const parse=(name)=>ts.createSourceFile(name,readFileSync(resolve(source,name),"utf8"),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const cyrillic=/[\u0400-\u04ff]/u;

test("all three locale dictionaries cover every literal UI message",()=>{
  assert.ok(Object.keys(MESSAGES).length>=180);
  for(const [key,values] of Object.entries(MESSAGES)){
    assert.deepEqual(Object.keys(values).sort(),[...LOCALES].sort(),key);
    for(const locale of LOCALES){assert.equal(typeof values[locale],"string");assert.ok(values[locale].trim(),key);assert.equal(translator(locale)(key),values[locale]);}
    assert.ok(!cyrillic.test(values.en),key);
  }
  for(const file of uiFiles){const sf=parse(file);assert.equal(sf.parseDiagnostics.length,0,file);const visit=n=>{
    if(ts.isCallExpression(n)&&ts.isIdentifier(n.expression)&&n.expression.text==="tr"&&n.arguments.length===1&&ts.isStringLiteral(n.arguments[0]))assert.ok(Object.hasOwn(MESSAGES,n.arguments[0].text),`${file}: ${n.arguments[0].text}`);
    if((ts.isStringLiteral(n)||ts.isJsxText(n)||[ts.SyntaxKind.TemplateHead,ts.SyntaxKind.TemplateMiddle,ts.SyntaxKind.TemplateTail,ts.SyntaxKind.NoSubstitutionTemplateLiteral].includes(n.kind))&&cyrillic.test(n.text))assert.ok(["\u0420\u0443\u0441\u0441\u043a\u0438\u0439","\u0423\u043a\u0440\u0430\u0457\u043d\u0441\u044c\u043a\u0430"].includes(n.text.trim()),`${file}: untranslated literal ${n.text}`);
    ts.forEachChild(n,visit);
  };visit(sf);}
});
test("preferences normalize fields, reject unknown versions and bound storage input",()=>{
  for(const raw of [null,"", "{", "[]", "null", "true", "{\"version\":2}", "x".repeat(257)])assert.deepEqual(readPreferences(raw),DEFAULT_PREFERENCES);
  assert.deepEqual(readPreferences(JSON.stringify({version:1,locale:"fr",mode:"bad",zoom:"150",animate:1})),DEFAULT_PREFERENCES);
  for(const locale of LOCALES)for(const mode of ["top","isometric"])for(const zoom of [75,100,125,150])for(const animate of [true,false]){
    const p={version:1,locale,mode,zoom,animate};assert.deepEqual(readPreferences(encodePreferences(p)),p);
  }
});
test("saved data contains only bounded presentation settings; no private game fields",()=>{
  const input={version:1,locale:"en",mode:"isometric",zoom:125,animate:false,offers:["private"],activity_id:"secret",cash:123,token:"secret"};
  const raw=encodePreferences(input);assert.deepEqual(Object.keys(JSON.parse(raw)).sort(),["animate","locale","mode","version","zoom"]);assert.ok(!raw.includes("secret"));
});
test("settings keys use distinct verified public IDs, not display names or seats",()=>{
  const a="a".repeat(32),b="b".repeat(32);assert.notEqual(preferenceKey(a),preferenceKey(b));assert.ok(preferenceKey(a).endsWith(a));
  for(const id of [null,undefined,"", "seat_1", "Alice", "A".repeat(32),"/".repeat(32),"a".repeat(33),{}])assert.equal(preferenceKey(id),null);
});
test("money and city content follow selected locale, preserving exact numeric amounts",()=>{
  for(const locale of LOCALES){assert.equal(formatMoney(locale,150000,"UAH"),`${new Intl.NumberFormat(NUMBER_LOCALES[locale]).format(150000)} \u20b4`);assert.equal(formatMoney(locale,1234,"GBP"),`${new Intl.NumberFormat(NUMBER_LOCALES[locale]).format(1234)} GBP`);assert.ok(formatCompact(locale,150000));for(let i=0;i<ZAPORIZHZHIA.cells.length;i++)assert.equal(cellLabel(ZAPORIZHZHIA,i,locale),ZAPORIZHZHIA.cells[i].labels[locale]);for(const card of ZAPORIZHZHIA.cards)assert.ok(card.labels[locale]);}
});
test("journal and failure codes translate safely, without arbitrary remote messages",()=>{
  for(const kind of ["bank_credit","bank_debit","transfer","purchase","build","auction_build","sell_building","mortgage","redeem","liquidate_group","bankruptcy","auction_purchase","trade","counter_penalty"])assert.notEqual(journalKey(kind),"journal_unknown");
  for(const value of ["constructor","__proto__","secret",null,[]])assert.equal(journalKey(value),"journal_unknown");
  assert.equal(errorKey({code:"COMMAND_OUTCOME_UNKNOWN"}),"error_unknown");assert.equal(errorKey({code:"RETRY_REALTIME",status:409}),"error_unknown");assert.equal(errorKey({code:"STALE_VERSION"}),"error_stale");assert.equal(errorKey({status:403}),"error_denied");assert.equal(errorKey({status:422}),"error_invalid");assert.equal(errorKey({status:429}),"error_rate");assert.equal(errorKey({message:"private payload"}),"error_generic");
});
test("language/settings updates stay outside authority key and network commands",()=>{
  const s=readFileSync(resolve(source,"OligarchSurface.ru.tsx"),"utf8"),settings=readFileSync(resolve(source,"OligarchPreferences.tsx"),"utf8");
  assert.match(s,/key=JSON\.stringify\(\[slug,connection,view\.activity_id,view\.role,view\.viewer_seat_id,view\.controller_generation,view\.module\]\)/);
  assert.match(s,/OligarchLocaleContext\.Provider value=\{value\.locale\}/);
  assert.match(s,/updatePreferences\(\{locale:value\}\)/);
  assert.match(s,/new ReliableCommandDispatcher\(\)/);
  assert.doesNotMatch(settings,/roomRequest|fetch\(|WebSocket|Firestore/);
  assert.equal(parse("OligarchPreferences.tsx").parseDiagnostics.length,0);
});

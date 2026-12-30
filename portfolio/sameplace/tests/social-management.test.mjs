import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=path=>readFileSync(new URL(`../frontend/src/${path}`,import.meta.url),"utf8");
test("the existing notebook opens all authorized participants by default",()=>{
 const company=read("social/Company.tsx");
 assert.match(company,/\[directoryMode,setDirectoryMode\]=useState\(true\)/);
 assert.match(company,/onClick=\{allParticipants\}/);
 assert.match(company,/onClick=\{myContacts\}/);
 assert.match(company,/<NotebookTabsRail/);
 assert.doesNotMatch(company,/t\("company.available"\)/);
 assert.match(company,/person\.salutation!=="unset"/);
});
test("the profile sends only changed additive preferences and preserves legacy discovery",()=>{
 const form=read("social/SocialPanel.tsx");
 assert.match(form,/discoverable:data\.discoverable\?\?false/);
 assert.match(form,/directoryVisibility===\(data\.directory_visibility\?\?"listed"\)\?\{\}:\{directory_visibility:directoryVisibility\}/);
 assert.match(form,/salutation===\(data\.salutation\?\?"unset"\)\?\{\}:\{salutation\}/);
 assert.match(form,/data\.salutation,data\.directory_visibility,data\.discoverable/);
 assert.doesNotMatch(form,/localStorage|setInterval/);
});

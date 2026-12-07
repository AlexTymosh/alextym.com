import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const src=new URL("../frontend/src/",import.meta.url);
const read=p=>readFileSync(new URL(p,src),"utf8");
test("notebook contains its page rank and precedes search; refresh remains wired",()=>{
 const company=read("social/Company.tsx"),panel=read("social/SocialPanel.tsx");
 assert.ok(company.indexOf("<div className={styles.grid}>")<company.indexOf("<div className={styles.pageFooter}>"));
 assert.ok(company.indexOf("<div className={styles.pageFooter}>")<company.indexOf("<form className={styles.search}"));
 assert.doesNotMatch(company,/className=\{styles.notebookNav\}/);
 assert.match(company,/className=\{styles.pageNumber\} aria-live="polite"/);
 assert.match(company,/!notebookMode&&person&&<label className=\{styles.directoryPicker\}/);
 assert.match(company,/disabled=\{busy\|\|refreshPending\} onClick=\{refresh\}/);
 assert.match(panel,/mode!=="company"&&<div className=\{styles.profileRefresh\}/);
 assert.match(company,/aria-live="polite"/);assert.match(company,/myContacts/);assert.match(company,/allParticipants/);
});
test("friends-only layout and inactive tab styles are scoped",()=>{
 const room=read("rooms/RoomCore.tsx"),css=read("social/company.module.css"),panel=read("social/social.module.css");
 assert.match(room,/page==="friends"\?styles.friendsContent/);assert.match(room,/page!=="friends"&&<div className=\{styles.intro\}/);
 assert.match(panel,/\.panel\.companyPanel\{border:0/);
 assert.match(css,/\.contactStrip \.notebookTab\{width:max-content;max-width:100%/);
 assert.match(css,/\.notebookTab:not\(\[aria-pressed=true\]\)/);
});

test("r04 paper lip, quiet status, footer and overflow-only tab navigation",()=>{
 const css=read("social/company.module.css"),rail=read("social/notebook/NotebookTabsRail.tsx");
 assert.match(css,/--tab-overlap:calc\(var\(--book-width\) \* \.105\)/);
 assert.match(css,/--tab-root:calc\(var\(--book-width\) \* \.033\)/);
 assert.match(css,/\.presenceNote\{background:transparent/);
 assert.match(css,/\.contactStrip\[data-overflow=false\] button.tabArrow\{visibility:hidden\}/);
 assert.match(rail,/data-overflow=\{edges.before\|\|edges.after\}/);
 assert.match(rail,/scrollBy/);
 assert.doesNotMatch(rail,/roomRequest|fetch\(|setInterval/);
});

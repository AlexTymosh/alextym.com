import { expect, test } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// A deterministic geometry fixture using the production CSS modules. This intentionally
// tests the layout contract without credentials or a live WebRTC/Firebase service.
const root = existsSync(resolve(process.cwd(), "portfolio/sameplace/frontend/src"))
  ? resolve(process.cwd(), "portfolio/sameplace/frontend/src")
  : resolve(process.cwd(), "../portfolio/sameplace/frontend/src");
const sheets = ["rooms/rooms.module.css", "social/social.module.css", "media/media.module.css", "decor/decor.module.css", "social/company.module.css"];
const css = sheets.map((sheet, index) => readFileSync(resolve(root, sheet), "utf8")
  .replace(/\.([A-Za-z_][\w-]*)/g, (_, name: string) => `.m${index}_${name}`)).join("\n");
const header = `<header class="m0_topbar"><a class="m0_brand">ALEXTYM.COM</a><a class="m0_wordmark"><h1>Same Place</h1></a><nav><button>Locations</button><button>Friends</button><button>Games</button></nav><div class="m0_account"><button>100%</button></div></header>`;
const scene = `<svg viewBox="0 0 800 450"><rect width="800" height="450" fill="#536e65"/></svg>`;
const catalogue = `<section class="m0_shell">${header}<div class="m0_projectBody"><aside class="m0_projectRail"><button>Workshop</button></aside><div class="m0_content" id="content"><div class="m0_tiles m0_roomList"><article class="m0_tile"><a class="m0_tileLink"><div class="m0_thumbnail">${scene}</div><div class="m0_tileBody"><h2>Meeting room</h2><small>Architect: Owner</small><p>Friends are waiting</p><span class="m0_enter">Enter</span></div></a></article></div></div></div></section>`;
const person = `<div class="m1_person" style="grid-area:5 / 3"><div class="m1_mediaVisual"><div class="m1_avatarFrame"><span class="m1_avatar">AB</span></div></div><span class="m1_personName">Owner</span><div class="m1_selfControls"><button>MIC</button><button>CAM</button><button>GEAR</button></div></div>`;
const room = `<section class="m0_shell m0_roomShell" style="height:100dvh">${header}<div class="m1_meetingShell"><div class="m1_roomBody"><aside class="m1_rail"><button>Room</button></aside><div class="m1_roomMain"><a class="m1_exit">EXIT</a><div class="m3_workspace"><section class="m3_stage"><div class="m3_previewViewport"><div style="width:100%"><div class="m1_tableLayout m1_scenicLayout" data-seat-count="1"><div class="m1_backdrop">${scene}</div>${person}</div></div></div></section></div></div></div></div></section>`;

test("SamePlace geometry: cards, fixed menu zoom, avatar and landscape frame", async ({page}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of [[1920, 1080], [1280, 720], [390, 844], [360, 640]]) {
    await page.setViewportSize({width, height});
    await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1">${catalogue}`);
    await page.addStyleTag({content: `body{margin:0}${css}`});
    const original = await page.locator(".m0_topbar").boundingBox();
    expect(original).not.toBeNull();
    for (const scale of [80,100,140]) {
      await page.locator("#content").evaluate((element, value) => { element.style.zoom = String(value / 100); }, scale);
      const image = (await page.locator(".m0_thumbnail").boundingBox())!;
      const body = (await page.locator(".m0_tileBody").boundingBox())!;
      const bar = await page.locator(".m0_topbar").boundingBox();
      expect(bar).toEqual(original);
      expect(image.x + image.width <= body.x + 1 || image.y + image.height <= body.y + 1).toBeTruthy();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy();
    }
    await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1">${room}`);
    await page.addStyleTag({content: `body{margin:0}${css}`});
    const visual = (await page.locator(".m1_mediaVisual").boundingBox())!;
    const avatar = (await page.locator(".m1_avatar").boundingBox())!;
    const tile = (await page.locator(".m1_person").boundingBox())!;
    const stage = (await page.locator(".m3_previewViewport").boundingBox())!;
    expect(visual.width / visual.height).toBeCloseTo(16 / 9, 1);
    expect(avatar.height).toBeGreaterThan(0);
    expect(tile.y + tile.height).toBeLessThanOrEqual(stage.y + stage.height + 2);
  }
});

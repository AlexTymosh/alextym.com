import { expect, test } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// Deterministic CSS contract, no Firebase account or capture permission required.
const root = existsSync(resolve(process.cwd(), "portfolio/sameplace/frontend/src"))
  ? resolve(process.cwd(), "portfolio/sameplace/frontend/src")
  : resolve(process.cwd(), "../portfolio/sameplace/frontend/src");
const sheets = ["rooms/rooms.module.css", "social/social.module.css", "media/media.module.css", "decor/decor.module.css"];
const css = sheets.map((sheet, i) => readFileSync(resolve(root, sheet), "utf8")
  .replace(/\.([A-Za-z_][\w-]*)/g, (_, name: string) => `.m${i}_${name}`)).join("\n");
const header = `<header class="m0_topbar"><a class="m0_brand">ALEXTYM.COM</a><a class="m0_wordmark"><h1>Same Place</h1></a><nav><button>Locations</button><button>Friends</button><button>Games</button></nav><div class="m0_account"><button>100%</button></div></header>`;
const scene = `<svg viewBox="0 0 800 450"><rect width="800" height="450" fill="#536e65"/></svg>`;
const person = `<div class="m1_person"><div class="m1_mediaVisual"><div class="m1_avatarFrame"><span class="m1_avatar">AB</span></div></div><span class="m1_personName">Owner</span><div class="m1_selfControls"><button>MIC</button><button>CAM</button><button>GEAR</button></div></div>`;
for (const mode of ["conversation", "windows", "polaroid"]) {
  test(`SamePlace Modern Nostalgia ${mode} tiles and scene-relative EXIT`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const [width, height] of [[1920,1080], [1280,720], [390,844], [360,640]]) {
      await page.setViewportSize({ width, height });
      for (const count of [1, 2, 3, 4]) {
        for (const drawer of [false, true]) {
          const room = `<section class="m0_shell m0_roomShell" style="height:100dvh">${header}<div class="m1_meetingShell"><div class="m1_roomBody"><aside class="m1_rail"><button>Room</button></aside><div class="m1_roomMain"><div class="m3_workspace ${drawer ? "m3_withDrawer" : ""}"><section class="m3_stage"><div class="m3_stageToolbar"><a class="m1_exit">EXIT</a></div><div class="m3_previewViewport"><div style="width:100%"><div class="m1_tableLayout m1_scenicLayout m1_${mode}Layout" data-seat-count="${count}"><div class="m1_backdrop" style="opacity:.25">${scene}</div>${person.repeat(count)}</div></div></div></section><aside class="m3_inspector" ${drawer ? "" : "hidden"}>Settings</aside></div></div></div></div></section>`;
          await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1">${room}`);
          await page.addStyleTag({content: `body{margin:0}${css}`});
          const visual = (await page.locator(".m1_mediaVisual").first().boundingBox())!;
          const exit = (await page.locator(".m1_exit").boundingBox())!;
          const stage = (await page.locator(".m3_stage").boundingBox())!;
          expect(visual.width / visual.height).toBeCloseTo(16 / 9, 1);
          expect(exit.x + exit.width).toBeLessThanOrEqual(stage.x + stage.width + 2);
          if (drawer && width > 850) {
            const inspector = (await page.locator(".m3_inspector").boundingBox())!;
            expect(exit.x + exit.width).toBeLessThanOrEqual(inspector.x + 1);
          }
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy();
        }
      }
    }
  });
}

// Full-page screenshots of every page at 375 / 768 / 1440 px.
//   npx tsx scripts/design/shots.ts <outDir> [baseUrl]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
const out = process.argv[2]!;
const base = process.argv[3] ?? "https://precall-solana.vercel.app";
const exe = path.join(os.homedir(), ".cache/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-linux64/chrome-headless-shell");
const pages = (process.env.PAGES ?? "/,/call/VEd53YFWRnuGtTpmazMQVhxFiaXkL1kez4xPz8fwGUY,/desks,/my-calls,/traction,/how-it-works").split(",");
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: exe });
for (const w of [375, 768, 1440]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: w === 375 ? 812 : 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  for (const p of pages) {
    const name = (p === "/" ? "home" : p.slice(1).split("/")[0]) + `-${w}.png`;
    await page.goto(base + p, { waitUntil: "networkidle", timeout: 60_000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(out, name), fullPage: true });
    console.log(name);
  }
  await ctx.close();
}
await browser.close();

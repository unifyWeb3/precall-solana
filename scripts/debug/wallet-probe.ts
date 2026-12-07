// Drive a real wallet extension (unpacked under .cache/ext/<wallet>) in a persistent Chromium profile
// (.cache/wallet-profile-<wallet>) to capture the exact warning text a tester sees. One step per run;
// prints every open page's visible text and saves screenshots to research/wallet-warning/.
// Usage: CHROME_PATH=... npx tsx scripts/debug/wallet-probe.ts <wallet> '<json steps>'
//   steps: [{"goto":url}|{"click":text}|{"clickRole":[role,name]}|{"fill":[placeholder,value|"@key:<keys name>"]}|{"wait":ms}|{"ext":path}]
// "@key:<name>" fills the base58 secret of keys/<name>.json (never printed).
import fs from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright-core";
import { utils } from "@anchor-lang/core";

const [wallet, stepsJson = "[]", mode = ""] = process.argv.slice(2);
const NOSHOT = mode === "noshot"; // a run that fills a key never captures pages
const ROOT = path.resolve(import.meta.dirname, "../..");
const ext = path.join(ROOT, ".cache/ext", wallet!);
const out = path.join(ROOT, "../research/wallet-warning");
fs.mkdirSync(out, { recursive: true });
const ctx = await chromium.launchPersistentContext(path.join(ROOT, `.cache/wallet-profile-${wallet}`), {
  executablePath: process.env.CHROME_PATH,
  headless: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--headless=new"],
  viewport: { width: 1280, height: 900 },
});
let sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker", { timeout: 20000 }).catch(() => null));
const extId = sw ? new URL(sw.url()).host : "?";
console.log(`extension id ${extId}`);
const secret = (name: string) => utils.bytes.bs58.encode(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(ROOT, "keys", `${name}.json`), "utf8"))));
await new Promise((r) => setTimeout(r, 2500));
let page: Page = ctx.pages().at(-1) ?? (await ctx.newPage());
const steps = JSON.parse(stepsJson) as Record<string, unknown>[];
for (const s of steps) {
  page = ctx.pages().at(-1)!;
  if (s.goto) await page.goto(String(s.goto), { waitUntil: "domcontentloaded" });
  if (s.ext) {
    page = await ctx.newPage();
    await page.goto(`chrome-extension://${extId}/${s.ext}`);
  }
  if (s.click) await page.getByText(String(s.click), { exact: false }).first().click({ timeout: 15000 });
  if (s.clickRole) {
    const [role, name] = s.clickRole as [string, string];
    await page.getByRole(role as never, { name }).first().click({ timeout: 15000 });
  }
  if (s.fill) {
    const [ph, v] = s.fill as [string, string];
    const val = v.startsWith("@key:") ? secret(v.slice(5)) : v;
    await page.getByPlaceholder(ph, { exact: false }).first().fill(val, { timeout: 15000 });
  }
  if (s.press) await page.keyboard.press(String(s.press));
  if (s.xy) await page.mouse.click(...(s.xy as [number, number]));
  await page.waitForTimeout(Number(s.wait ?? 2500));
}
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
let i = 0;
for (const p of ctx.pages()) {
  const url = p.url();
  const text = (await p.locator("body").innerText().catch(() => "")).replace(/\n{2,}/g, "\n").slice(0, 1500);
  const shot = path.join(out, `${wallet}-${stamp}-${i++}.png`);
  if (!NOSHOT) await p.screenshot({ path: shot }).catch(() => {});
  console.log(`--- page ${url.replace(extId, "EXT")}\n${text}\n(screenshot ${path.relative(path.join(ROOT, ".."), shot)})`);
}
if (NOSHOT) console.log("(noshot: pages not captured)");
await ctx.close();

// QA pass on the live site: axe (WCAG 2.2 A/AA) at 375 and 1440 px, horizontal overflow at 375 px,
// and a keyboard-only pass (skip link first, visible focus on every stop, Escape closes popovers,
// wallet picker opens from the keyboard). Writes <outDir>/qa.json; exits 1 on any serious/critical
// axe issue, overflow or keyboard failure.
//   CHROME_PATH=... npx tsx scripts/design/qa.ts <outDir> [site]
import fs from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright-core";
import { AxeBuilder } from "@axe-core/playwright";

const [outDir, site = "https://precall-solana.vercel.app"] = process.argv.slice(2);
if (!outDir) throw new Error("usage: qa.ts <outDir> [site]");
const PAGES = ["/", "/call/2t4XFTgTNLPCnrfdA2QV4Sw4xt2d54DM5TCjoitiZAeb", "/call/VEd53YFWRnuGtTpmazMQVhxFiaXkL1kez4xPz8fwGUY", "/analysts", "/my-calls", "/traction", "/about", "/status"];
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const report: Record<string, unknown> = {};
let failures = 0;

// Browser-side code as strings: tsx would inject its __name helper into function bodies.
const FOCUS_INFO = `(() => { const e = document.activeElement; if (!e || e === document.body) return null;
  const s = getComputedStyle(e); const r = e.getBoundingClientRect();
  return { tag: e.tagName, text: (e.innerText || e.getAttribute("aria-label") || "").trim().slice(0, 40),
    ring: (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== "none", visible: r.width > 0 && r.height > 0 }; })()`;

async function keyboard(p: Page, route: string) {
  const stops: { tag: string; text: string; ring: boolean; visible: boolean }[] = [];
  for (let i = 0; i < 40; i++) {
    await p.keyboard.press("Tab");
    const f = (await p.evaluate(FOCUS_INFO)) as (typeof stops)[number] | null;
    if (!f) break;
    stops.push(f);
  }
  const noRing = stops.filter((s) => s.visible && !s.ring);
  const first = stops[0]?.text ?? "";
  return { stops: stops.length, first, skipLinkFirst: /skip/i.test(first), noVisibleFocus: noRing.map((s) => `${s.tag} ${s.text}`), route };
}

for (const route of PAGES) {
  const r: Record<string, unknown> = {};
  for (const w of [375, 1440]) {
    const ctx = await b.newContext({ viewport: { width: w, height: w === 375 ? 812 : 900 }, reducedMotion: "reduce" });
    const p = await ctx.newPage();
    await p.goto(site + route, { waitUntil: "networkidle" });
    await p.waitForTimeout(1500);
    const axe = await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    const bad = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    r[`axe${w}`] = { serious: bad.map((v) => `${v.id} (${v.nodes.length})`), minor: axe.violations.filter((v) => !bad.includes(v)).map((v) => `${v.id}:${v.impact} (${v.nodes.length})`) };
    failures += bad.length;
    if (w === 375) {
      const over = (await p.evaluate(`document.documentElement.scrollWidth - window.innerWidth`)) as number;
      r.overflow375 = over;
      if (over > 0) failures++;
      const k = await keyboard(p, route);
      r.keyboard = k;
      if (!k.skipLinkFirst || k.noVisibleFocus.length) failures++;
    }
    await ctx.close();
  }
  report[route] = r;
  console.log(route.padEnd(58), JSON.stringify(r).slice(0, 400));
}

// Popovers and the wallet picker by keyboard only.
{
  const ctx = await b.newContext({ viewport: { width: 375, height: 812 } });
  const p = await ctx.newPage();
  await p.goto(site + "/", { waitUntil: "networkidle" });
  const term = p.getByRole("button", { name: "AI analyst" }).first();
  await term.focus();
  await p.keyboard.press("Enter");
  const opened = (await term.getAttribute("aria-expanded")) === "true";
  await p.keyboard.press("Escape");
  const closed = (await term.getAttribute("aria-expanded")) === "false";
  const connect = p.getByRole("banner").getByRole("button", { name: "Connect wallet" });
  await connect.focus();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(3000);
  const picker = (await p.getByRole("banner").innerText()).includes("Solflare");
  await p.keyboard.press("Escape");
  await p.waitForTimeout(300);
  const pickerClosed = !(await p.getByRole("banner").innerText()).includes("Detected");
  report.popovers = { termOpensWithEnter: opened, termClosesWithEscape: closed, walletPickerOpensWithEnter: picker, walletPickerClosesWithEscape: pickerClosed };
  console.log("popovers", JSON.stringify(report.popovers));
  if (!opened || !closed || !picker || !pickerClosed) failures++;
  await ctx.close();
}
await b.close();
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "qa.json"), JSON.stringify({ site, at: new Date().toISOString(), failures, report }, null, 2) + "\n");
console.log(`failures: ${failures}`);
process.exit(failures ? 1 : 0);

// Smoke check after the lazy wallet change: the call page's action panel renders (not stuck on its
// skeleton), and the header Connect opens the picker. Usage: CHROME_PATH=... npx tsx scripts/design/check-wallet.ts [site]
import { chromium } from "playwright-core";
const site = process.argv[2] ?? "https://precall-solana.vercel.app";
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const p = await b.newPage({ viewport: { width: 375, height: 800 } });
const errs: string[] = [];
p.on("pageerror", (e) => errs.push(e.message));
await p.goto(`${site}/call/2t4XFTgTNLPCnrfdA2QV4Sw4xt2d54DM5TCjoitiZAeb`, { waitUntil: "networkidle" });
for (const t of ["Get funds", "Unlock", "Back the pick"]) console.log(`call panel has "${t}":`, (await p.getByText(t, { exact: false }).count()) > 0);
await p.goto(`${site}/`, { waitUntil: "networkidle" });
await p.getByRole("button", { name: "Connect wallet" }).first().click();
await p.waitForTimeout(2500);
console.log("picker opened:", (await p.getByRole("banner").innerText()).includes("Solflare"));
// Client-side navigation into wallet pages (no prefetch): the wallet stack still loads.
await p.goto(`${site}/about`, { waitUntil: "networkidle" });
await p.getByRole("link", { name: "My calls" }).click();
await p.waitForURL(/my-calls/);
await p.getByRole("main").getByRole("button", { name: "Connect wallet" }).first().waitFor({ timeout: 15000 });
console.log("about -> My calls via nav: wallet panel ready");
await p.goto(`${site}/`, { waitUntil: "networkidle" });
await p.getByRole("link", { name: /Practice/ }).first().click();
await p.waitForURL(/\/call\//);
await p.getByText("Back the pick").first().waitFor({ timeout: 15000 });
console.log("home -> practice call via card: action panel ready");
console.log("page errors:", errs.length ? errs : "none");
await b.close();

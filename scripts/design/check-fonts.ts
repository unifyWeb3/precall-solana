// Fonts render where intended: hero in Instrument Serif (Home, About), body in Inter, figures in mono.
import { chromium } from "playwright-core";
const site = process.argv[2] ?? "https://precall-solana.vercel.app";
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const p = await b.newPage({ viewport: { width: 375, height: 800 } });
for (const path of ["/", "/about", "/analysts"]) {
  await p.goto(site + path, { waitUntil: "networkidle" });
  // A string, not a function: tsx would inject its __name helper into a function body.
  const r = await p.evaluate(`(async () => {
    await document.fonts.ready;
    const fam = (sel) => { const e = document.querySelector(sel); return e ? getComputedStyle(e).fontFamily.split(",")[0] : "-"; };
    const loaded = [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/['"]/g, ""));
    return { h1: fam("h1"), body: fam("main p"), figure: fam(".figure"), loaded: [...new Set(loaded)] };
  })()`);
  console.log(path.padEnd(10), JSON.stringify(r));
}
await p.goto(site + "/traction", { waitUntil: "networkidle" });
await p.getByRole("button", { name: "Connect wallet" }).first().click();
await p.waitForTimeout(3000);
console.log("traction: picker opened after click:", (await p.getByRole("banner").innerText()).includes("Solflare"));
await b.close();

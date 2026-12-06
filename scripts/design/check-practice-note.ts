// The practice pick's panel shows the plain "needs our worker" line (rendered client-side after the wallet stack loads).
import { chromium } from "playwright-core";
const site = process.argv[2] ?? "https://precall-solana.vercel.app";
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const p = await b.newPage({ viewport: { width: 375, height: 800 } });
await p.goto(`${site}/call/2t4XFTgTNLPCnrfdA2QV4Sw4xt2d54DM5TCjoitiZAeb`, { waitUntil: "networkidle" });
const line = p.getByText("Claiming the practice result needs our worker", { exact: false });
await line.waitFor({ timeout: 15000 });
console.log("practice note:", (await line.innerText()).replace(/\s+/g, " "));
await b.close();

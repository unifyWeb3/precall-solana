// WCAG 2.x contrast check for the design tokens (AA: 4.5 normal text, 3.0 large text / UI parts).
//   node scripts/design/contrast.mjs   -> exits 1 if any required pair fails
const T = {
  paper: "#F6F4EE", surface: "#FFFFFF", ink: "#0F1B16", muted: "#5B665F", line: "#E3DFD3",
  pitch: "#0E7A55", stake: "#B7791F", stakeText: "#956216", loss: "#B3261E",
  pitchSoft: "#E7F3EE", stakeSoft: "#FAF1E1", lossSoft: "#FBEAE8",
  // stake (#B7791F, as specified) fails AA as text (3.64:1 on white), so it is used for borders and markers only;
  // stakeText is the same hue darkened until it passes 4.5:1 on paper and on white.
};
const override = JSON.parse(process.env.TOKENS ?? "{}");
Object.assign(T, override);
const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const L = (hex) => { const n = parseInt(hex.slice(1), 16); return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255); };
const ratio = (a, b) => { const [x, y] = [L(a), L(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// [fg, bg, minimum, use]
const pairs = [
  ["ink", "paper", 4.5, "body text"], ["ink", "surface", 4.5, "body text on cards"],
  ["muted", "paper", 4.5, "secondary text"], ["muted", "surface", 4.5, "secondary text on cards"],
  ["pitch", "surface", 4.5, "win / positive text, links"], ["pitch", "paper", 4.5, "positive text on paper"],
  ["surface", "pitch", 4.5, "text on green fill"], ["surface", "ink", 4.5, "primary button text"],
  ["stakeText", "surface", 4.5, "money-at-stake text"], ["stakeText", "paper", 4.5, "money-at-stake text on paper"],
  ["stake", "surface", 3.0, "money-at-stake border / marker (UI part)"], ["stake", "paper", 3.0, "money-at-stake marker on paper (UI part)"],
  ["loss", "surface", 4.5, "loss text"], ["loss", "paper", 4.5, "loss text on paper"],
  ["pitch", "pitchSoft", 4.5, "positive chip text"], ["stakeText", "stakeSoft", 4.5, "stake chip text"], ["loss", "lossSoft", 4.5, "loss chip text"],
  ["ink", "pitchSoft", 4.5, "text on positive tint"], ["ink", "stakeSoft", 4.5, "text on stake tint"],
  ["line", "surface", 1.0, "hairline (decorative, no minimum)"], ["muted", "surface", 3.0, "outlined button border (UI part)"],
];
let fail = 0;
for (const [f, b, min, use] of pairs) {
  const r = ratio(T[f], T[b]);
  const ok = r >= min;
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${f.padEnd(7)} ${T[f]} on ${b.padEnd(7)} ${T[b]}  ${r.toFixed(2)}:1 (needs ${min})  ${use}`);
}
process.exit(fail ? 1 : 0);

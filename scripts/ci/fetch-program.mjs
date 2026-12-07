// CI: write the Precall program bytes that are live on devnet to target/deploy/precall.so, so the
// LiteSVM tests run against the deployed binary (no SBF toolchain needed). The ProgramData account is
// a 45-byte header (state, slot, upgrade authority) followed by the ELF and zero padding.
// Usage: node scripts/ci/fetch-program.mjs [rpcUrl]
import fs from "node:fs";
const PROGRAM = "AS2gzTNLXT29wiY5BJX56rfeMHJWpsj6XWd4qizJYEhS";
const rpc = process.argv[2] ?? "https://api.devnet.solana.com";
const call = async (params) => {
  const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params }) });
  const j = await r.json();
  if (!j.result?.value) throw new Error(`account not found: ${params[0]}`);
  return j.result.value;
};
const prog = await call([PROGRAM, { encoding: "jsonParsed" }]);
const pd = prog.data.parsed.info.programData;
const raw = Buffer.from((await call([pd, { encoding: "base64" }])).data[0], "base64").subarray(45);
let end = raw.length;
while (end > 0 && raw[end - 1] === 0) end--;
fs.mkdirSync("target/deploy", { recursive: true });
fs.writeFileSync("target/deploy/precall.so", raw);
console.log(`precall.so from devnet ProgramData ${pd}: ${raw.length} bytes (${end} before zero padding)`);

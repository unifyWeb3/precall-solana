// Check: a request to a host that never answers is aborted after RPC_TIMEOUT_MS.
import http from "node:http";
const srv = http.createServer(() => {}).listen(0); // accepts, never responds
const port = (srv.address() as { port: number }).port;
process.env.RPC_URLS = `http://127.0.0.1:${port}`;
process.env.RPC_TIMEOUT_MS = "2000";
const { conn } = await import("../rpc.ts");
const t = Date.now();
try {
  await conn().getSlot();
  console.log("UNEXPECTED: answered");
} catch (e) {
  console.log(`aborted after ${Date.now() - t} ms: ${(e as Error).message.slice(0, 80)}`);
}
srv.close();
process.exit(0);

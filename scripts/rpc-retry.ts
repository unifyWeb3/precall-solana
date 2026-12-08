// fetch for web3.js Connection in the read-only scripts a judge may run without their own RPC URL
// (claims:verify, traction:report). The public devnet endpoint rate-limits hard and answers batched
// requests with "Too many requests" inside an HTTP 200 body, which web3.js's own 429 retry misses. So:
//   - every rate-limited answer is retried with backoff (1, 2, 4 ... 32 s);
//   - a JSON-RPC batch is sent as single requests, paced, and the answers are reassembled in order.
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const limited = (status: number, text: string) => status === 429 || /Too many requests/i.test(text);

async function once(input: string | URL | Request, init: RequestInit | undefined, body?: string): Promise<{ status: number; text: string; headers: Headers }> {
  let last = { status: 0, text: "", headers: new Headers() };
  for (let i = 0; i < 7; i++) {
    const r = await fetch(input, body === undefined ? init : { ...init, body });
    last = { status: r.status, text: await r.text(), headers: r.headers };
    if (!limited(last.status, last.text)) return last;
    await sleep(1000 * 2 ** Math.min(i, 5));
  }
  return last;
}

export async function retryingFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const body = typeof init?.body === "string" ? init.body : undefined;
  if (body?.trimStart().startsWith("[")) {
    const items = JSON.parse(body) as unknown[];
    const out: unknown[] = [];
    for (const item of items) {
      const r = await once(input, init, JSON.stringify(item));
      out.push(JSON.parse(r.text));
      await sleep(120);
    }
    return new Response(JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
  }
  const r = await once(input, init);
  return new Response(r.text, { status: r.status, headers: r.headers });
}

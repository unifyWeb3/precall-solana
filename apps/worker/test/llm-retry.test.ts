// Transient NVIDIA failures (5xx / 429 / timeout / dropped connection) are retried 3 times on the
// 5 s / 20 s / 60 s schedule; malformed JSON and 4xx are not transient; the run deadline stops retries.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpError, isTransient, TRANSIENT_RETRY_MS, withTransientRetry, type LlmRetry } from "../src/council/llm.ts";

const fakeSleep = (log: number[]) => async (ms: number) => void log.push(ms);
const timeout = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
const dropped = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_SOCKET" } });

test("classifies transient failures", () => {
  assert.equal(isTransient(new HttpError(503, "overloaded")), true);
  assert.equal(isTransient(new HttpError(502, "")), true);
  assert.equal(isTransient(new HttpError(429, "")), true);
  assert.equal(isTransient(timeout()), true);
  assert.equal(isTransient(dropped()), true);
  assert.equal(isTransient(new HttpError(400, "bad request")), false);
  assert.equal(isTransient(new HttpError(401, "unauthorized")), false);
  assert.equal(isTransient(new SyntaxError("Unexpected token")), false);
});

test("retries 503, timeout, dropped connection on 5/20/60 s, then succeeds", async () => {
  const slept: number[] = [];
  const retries: LlmRetry[] = [];
  const errs = [new HttpError(503, "overloaded"), timeout(), dropped()];
  let n = 0;
  const v = await withTransientRetry(async () => {
    if (n < errs.length) throw errs[n++];
    return "vote";
  }, { sleep: fakeSleep(slept), onRetry: (r) => retries.push(r) });
  assert.equal(v, "vote");
  assert.deepEqual(slept, [...TRANSIENT_RETRY_MS]);
  assert.deepEqual(slept, [5_000, 20_000, 60_000]);
  assert.equal(retries.length, 3);
});

test("gives up after 3 retries (4 requests)", async () => {
  const slept: number[] = [];
  let calls = 0;
  await assert.rejects(withTransientRetry(async () => { calls++; throw new HttpError(503, "overloaded"); }, { sleep: fakeSleep(slept) }), /NVIDIA 503/);
  assert.equal(calls, 4);
  assert.equal(slept.length, 3);
});

test("does not retry a non-transient error", async () => {
  let calls = 0;
  await assert.rejects(withTransientRetry(async () => { calls++; throw new HttpError(400, "bad"); }, { sleep: fakeSleep([]) }), /NVIDIA 400/);
  assert.equal(calls, 1);
});

test("never sleeps past the run deadline", async () => {
  const slept: number[] = [];
  let calls = 0;
  await assert.rejects(withTransientRetry(async () => { calls++; throw timeout(); }, { sleep: fakeSleep(slept), deadlineMs: Date.now() + 10_000 }), /past the run deadline/);
  assert.equal(calls, 2); // first retry (5 s) fits, the 20 s one does not
  assert.deepEqual(slept, [5_000]);
});

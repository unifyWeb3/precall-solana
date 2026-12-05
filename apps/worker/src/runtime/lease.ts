// Single-instance lease on a lockfile (no database in this deployment).
// File run/<name>.lease.json = { holder, pid, host, acquiredAt, expiresAt }. Every read-modify-write
// happens inside an mkdir mutex (atomic on POSIX), so two processes can never both take or renew
// the lease. A lease that is not renewed expires after TTL and can then be taken over.
// Scope: one machine. The worker runs on this laptop only (no VPS; decision 2026-12-05).
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const RUN_DIR = path.resolve(import.meta.dirname, "../../../../run");
export const LEASE_TTL_MS = 3 * 60_000;

interface LeaseFile {
  holder: string;
  pid: number;
  host: string;
  acquiredAt: string;
  expiresAt: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Lease {
  readonly holder = `${os.hostname()}:${process.pid}:${crypto.randomBytes(3).toString("hex")}`;
  private expiresAtMs = 0;
  private readonly file: string;
  private readonly mutex: string;
  constructor(readonly name: string, readonly ttlMs = LEASE_TTL_MS) {
    fs.mkdirSync(RUN_DIR, { recursive: true });
    this.file = path.join(RUN_DIR, `${name}.lease.json`);
    this.mutex = path.join(RUN_DIR, `${name}.lease.mutex`);
  }

  private async withMutex<T>(fn: () => T): Promise<T> {
    for (let i = 0; i < 50; i++) {
      try {
        fs.mkdirSync(this.mutex);
      } catch {
        // A mutex older than 30 s belongs to a process that died inside the critical section.
        try {
          if (Date.now() - fs.statSync(this.mutex).mtimeMs > 30_000) fs.rmdirSync(this.mutex);
        } catch {
          /* gone already */
        }
        await sleep(100);
        continue;
      }
      try {
        return fn();
      } finally {
        fs.rmdirSync(this.mutex);
      }
    }
    throw new Error(`lease ${this.name}: mutex busy`);
  }

  read(): LeaseFile | null {
    try {
      return JSON.parse(fs.readFileSync(this.file, "utf8")) as LeaseFile;
    } catch {
      return null;
    }
  }

  /** Take or renew the lease. Returns null on success, else the current holder's record. */
  async acquire(): Promise<LeaseFile | null> {
    return this.withMutex(() => {
      const cur = this.read();
      const now = Date.now();
      if (cur && cur.holder !== this.holder && Date.parse(cur.expiresAt) > now) {
        this.expiresAtMs = 0;
        return cur;
      }
      const next: LeaseFile = { holder: this.holder, pid: process.pid, host: os.hostname(), acquiredAt: cur?.holder === this.holder ? cur.acquiredAt : new Date(now).toISOString(), expiresAt: new Date(now + this.ttlMs).toISOString() };
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n");
      fs.renameSync(tmp, this.file);
      this.expiresAtMs = now + this.ttlMs;
      return null;
    });
  }

  /** True while our lease is unexpired (checked against the file, not only memory). */
  held(): boolean {
    const cur = this.read();
    return !!cur && cur.holder === this.holder && Date.parse(cur.expiresAt) > Date.now() && this.expiresAtMs > Date.now();
  }

  /** Call before sending any transaction. */
  assertHeld(): void {
    if (!this.held()) throw new Error(`lease ${this.name} not held by ${this.holder}; refusing to send transactions`);
  }

  async release(): Promise<void> {
    await this.withMutex(() => {
      if (this.read()?.holder === this.holder) fs.rmSync(this.file, { force: true });
    }).catch(() => undefined);
    this.expiresAtMs = 0;
  }
}

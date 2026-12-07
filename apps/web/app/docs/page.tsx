import Link from "next/link";
import { ENDPOINTS, SCRIPTS } from "@/lib/apiDocs";

export const metadata = { title: "Docs · Precall" };

export default function Docs() {
  return (
    <div className="max-w-3xl space-y-8">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">Docs</h1>
        <p className="mt-2 text-muted">
          Public endpoints and the scripts that check our claims. Solana devnet, test USDC. For agents: <Link className="underline" href="/llms.txt">/llms.txt</Link>. Source, architecture and security notes:{" "}
          <a className="underline" href="https://github.com/unifyWeb3/precall-solana">github.com/unifyWeb3/precall-solana</a>.
        </p>
      </header>
      <section aria-labelledby="ep-h" className="space-y-4">
        <h2 id="ep-h" className="text-xl font-semibold">
          Endpoints
        </h2>
        {ENDPOINTS.map((e) => (
          <div key={e.path} className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
            <p className="num text-sm font-semibold">
              {e.method} {e.path}
            </p>
            <p className="mt-1 text-sm text-muted">{e.what}</p>
            <pre className="mt-2 overflow-x-auto rounded-[var(--radius-control)] bg-paper p-3 text-xs">
              <code>{e.curl}</code>
            </pre>
          </div>
        ))}
      </section>
      <section aria-labelledby="sc-h" className="space-y-3">
        <h2 id="sc-h" className="text-xl font-semibold">
          Check it yourself
        </h2>
        <p className="text-sm text-muted">From a clone of the repository, after pnpm install.</p>
        {SCRIPTS.map((s) => (
          <div key={s.cmd}>
            <pre className="overflow-x-auto rounded-[var(--radius-control)] bg-paper p-3 text-xs">
              <code>{s.cmd}</code>
            </pre>
            <p className="mt-1 text-sm text-muted">{s.what}</p>
          </div>
        ))}
      </section>
    </div>
  );
}

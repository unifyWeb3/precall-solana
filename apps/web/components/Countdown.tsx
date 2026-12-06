"use client";
import { useEffect, useState } from "react";
import { dur } from "@/lib/status";

/** Live "in 3h 12m" until `ts` (unix seconds); `after` once it has passed. Server renders a static value. */
export function Countdown({ ts, before = "in", after }: { ts: number; before?: string; after: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Math.floor(Date.now() / 1000));
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  if (now === null) return <span className="num">{before} …</span>;
  return <span className="num">{now < ts ? `${before} ${dur(ts - now)}` : after}</span>;
}

/** A unix time in the reader's own time zone (client), UTC on the server render. */
export function LocalTime({ ts, withDate = true }: { ts: number; withDate?: boolean }) {
  const [s, setS] = useState(() => new Date(ts * 1000).toUTCString().slice(withDate ? 0 : 17, 22) + " UTC");
  useEffect(() => {
    setS(new Date(ts * 1000).toLocaleString(undefined, withDate ? { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" } : { hour: "2-digit", minute: "2-digit", timeZoneName: "short" }));
  }, [ts, withDate]);
  return (
    <time dateTime={new Date(ts * 1000).toISOString()} className="num" suppressHydrationWarning>
      {s}
    </time>
  );
}

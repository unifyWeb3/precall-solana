import { WorkerBanner } from "@/components/WorkerBanner";

export const dynamic = "force-dynamic";

export default function MyCallsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="space-y-6">
      <WorkerBanner />
      {children}
    </div>
  );
}

import { Suspense } from "react";
import { notFound } from "next/navigation";
import AutoDmApp from "@/components/autodm/AutoDmApp";
import { featureOn } from "@/lib/autodm/config";
import "./autodm.css";

export const metadata = { title: "자동 DM · 돈작가 사진 생성기" };

export default function Page() {
  if (!featureOn()) notFound();
  return (
    <main className="page">
      <Suspense>
        <AutoDmApp />
      </Suspense>
    </main>
  );
}

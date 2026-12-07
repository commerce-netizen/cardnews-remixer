import { Suspense } from "react";
import AutoDmApp from "@/components/autodm/AutoDmApp";
import "./autodm.css";

export const metadata = { title: "자동 DM · 돈작가 사진 생성기" };

export default function Page() {
  return (
    <main className="page">
      <Suspense>
        <AutoDmApp />
      </Suspense>
    </main>
  );
}

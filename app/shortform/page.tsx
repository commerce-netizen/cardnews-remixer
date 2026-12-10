import { Suspense } from "react";
import ShortformApp from "@/components/shortform/ShortformApp";
import "./shortform.css";

export const metadata = { title: "숏폼 영상 · 돈작가 사진 생성기" };

export default function Page() {
  return (
    <main className="page">
      <Suspense>
        <ShortformApp />
      </Suspense>
    </main>
  );
}

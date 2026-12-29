import { Suspense } from "react";
import { ForeverBoard } from "./forever-board";

export default function ForeverPage() {
  // ForeverBoard keeps the current view in the URL (useSearchParams).
  return (
    <Suspense>
      <ForeverBoard />
    </Suspense>
  );
}

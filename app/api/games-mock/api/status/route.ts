import { NextResponse } from "next/server";
import { getStatus } from "../../state";

export const dynamic = "force-dynamic";

export function GET() {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  return NextResponse.json(getStatus());
}

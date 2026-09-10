import { NextResponse } from "next/server";
import { startSwitch } from "../../state";

export const dynamic = "force-dynamic";

const TARGETS = ["valheim", "vrising", "stop"] as const;

export async function POST(req: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  let body: { target?: string; password?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON invalide" }, { status: 400 });
  }
  const target = TARGETS.find((t) => t === body.target);
  if (!target || typeof body.password !== "string") {
    return NextResponse.json({ error: "target invalide" }, { status: 400 });
  }
  const result = await startSwitch(target, body.password);
  if (result.status === 202) {
    return NextResponse.json({ job: result.job }, { status: 202 });
  }
  return NextResponse.json(
    { error: result.error, ...(result.job ? { job: result.job } : {}) },
    { status: result.status },
  );
}

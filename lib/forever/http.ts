import { ArmoryError } from "./armory";
import { StoreNotConfiguredError } from "./store";

export function error(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

export function failure(err: unknown) {
  if (err instanceof StoreNotConfiguredError) return error(err.message, 503);
  if (err instanceof ArmoryError) {
    return error(err.message, err.code === "not_found" ? 404 : 502);
  }
  console.error("forever:", err);
  return error("Erreur serveur.", 500);
}

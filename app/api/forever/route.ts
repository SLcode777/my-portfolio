import { fetchCharacter, parseArmoryUrl } from "@/lib/forever/armory";
import { error, failure } from "@/lib/forever/http";
import {
  deleteCharacter,
  listCharacters,
  saveCharacter,
} from "@/lib/forever/store";
import {
  characterId,
  type Character,
  type ForeverPayload,
} from "@/lib/forever/types";
import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

const MAX_CHARACTERS = 300;
const MAX_OWNER_LENGTH = 24;

/** Adding and deleting ask for FOREVER_PASSWORD, when it is set. */
function isProtected(): boolean {
  return Boolean(process.env.FOREVER_PASSWORD);
}

function authorized(request: NextRequest): boolean {
  const expected = process.env.FOREVER_PASSWORD;
  if (!expected) return true;
  const given = request.headers.get("x-forever-password") ?? "";
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

export async function GET() {
  try {
    const payload: ForeverPayload = {
      characters: await listCharacters(),
      protected: isProtected(),
    };
    return Response.json(payload, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return failure(err);
  }
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return error("Mot de passe incorrect.", 401);

  let body: { owner?: unknown; url?: unknown };
  try {
    body = await request.json();
  } catch {
    return error("Requête invalide.", 400);
  }

  const owner =
    typeof body.owner === "string" ? body.owner.trim().replace(/\s+/g, " ") : "";
  if (!owner || owner.length > MAX_OWNER_LENGTH) {
    return error("Indique un prénom (24 caractères max).", 400);
  }
  const ref = typeof body.url === "string" ? parseArmoryUrl(body.url) : null;
  if (!ref) {
    return error(
      "Lien non reconnu. Colle l'adresse de la page du perso sur worldofwarcraft.blizzard.com.",
      400,
    );
  }

  try {
    const id = characterId(ref);
    const existing = await listCharacters();
    const duplicate = existing.find((c) => c.id === id);
    if (duplicate) {
      return error(`${duplicate.name} est déjà dans la liste (${duplicate.owner}).`, 409);
    }
    if (existing.length >= MAX_CHARACTERS) {
      return error("La liste est pleine.", 409);
    }

    const data = await fetchCharacter(ref);
    const now = new Date().toISOString();
    const character: Character = {
      ...ref,
      ...data,
      id,
      owner,
      addedAt: now,
      fetchedAt: now,
      checkedAt: now,
    };
    await saveCharacter(character);
    return Response.json({ character }, { status: 201 });
  } catch (err) {
    return failure(err);
  }
}

export async function DELETE(request: NextRequest) {
  if (!authorized(request)) return error("Mot de passe incorrect.", 401);
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return error("Requête invalide.", 400);
  try {
    await deleteCharacter(id);
    return Response.json({ ok: true });
  } catch (err) {
    return failure(err);
  }
}

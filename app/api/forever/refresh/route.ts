import { fetchCharacter } from "@/lib/forever/armory";
import { failure } from "@/lib/forever/http";
import { listCharacters, saveCharacter } from "@/lib/forever/store";
import type { Character, ForeverPayload } from "@/lib/forever/types";

export const maxDuration = 60;

// Anyone can call this, so a character checked recently is left alone and a
// single call never hammers the armory.
const MIN_AGE_MS = 15 * 60_000;
const MAX_PER_CALL = 24;
const CONCURRENCY = 4;

async function refreshOne(character: Character): Promise<Character> {
  const now = new Date().toISOString();
  let next: Character;
  try {
    const data = await fetchCharacter(character);
    next = { ...character, ...data, fetchedAt: now, checkedAt: now };
  } catch {
    // Keep what we had: a character can vanish from the armory for a while.
    next = { ...character, checkedAt: now };
  }
  await saveCharacter(next);
  return next;
}

/** Re-reads from the armory the characters that have not been checked lately. */
export async function POST() {
  try {
    const characters = await listCharacters();
    const cutoff = Date.now() - MIN_AGE_MS;
    const queue = characters
      // `background` was added later: fetch it now for characters saved before.
      .filter((c) => Date.parse(c.checkedAt) < cutoff || c.background === undefined)
      .sort((a, b) => Date.parse(a.checkedAt) - Date.parse(b.checkedAt))
      .slice(0, MAX_PER_CALL);

    const refreshed = new Map<string, Character>();
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        for (let c = queue.shift(); c; c = queue.shift()) {
          refreshed.set(c.id, await refreshOne(c));
        }
      }),
    );

    const payload: ForeverPayload = {
      characters: characters.map((c) => refreshed.get(c.id) ?? c),
      protected: Boolean(process.env.FOREVER_PASSWORD),
    };
    return Response.json(payload);
  } catch (err) {
    return failure(err);
  }
}

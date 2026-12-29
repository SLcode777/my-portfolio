// Reads a character from the public WoW armory page. The page embeds its
// data as JSON (`characterProfileInitialState`), so no Battle.net API key is
// needed. If Blizzard changes the page, parseCharacterPage is the only thing
// to fix (or swap fetchCharacter for the official profile API).

import type { ArmoryData, CharacterRef, Region } from "./types";

const ARMORY_HOST = "worldofwarcraft.blizzard.com";
const LOCALE = "fr-fr";
const REGIONS: readonly string[] = ["eu", "us", "kr", "tw"];
const ACCEPTED_HOSTS = [
  "worldofwarcraft.blizzard.com",
  "worldofwarcraft.com",
  "raider.io",
];

export class ArmoryError extends Error {
  constructor(
    public code: "not_found" | "unavailable",
    message: string,
  ) {
    super(message);
    this.name = "ArmoryError";
  }
}

/**
 * Accepts the armory links people actually paste:
 *   /fr-fr/forever/eu/armory/character/lucy-silvermist   (WoW Forever)
 *   /fr-fr/character/eu/hyjal/nom
 *   /fr-fr/worldsoul/eu/armory/character/hyjal/nom
 *   raider.io/characters/eu/hyjal/nom
 */
export function parseArmoryUrl(input: string): CharacterRef | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "");
  if (!ACCEPTED_HOSTS.includes(host)) return null;

  let parts: string[];
  try {
    parts = url.pathname
      .split("/")
      .filter(Boolean)
      .map((p) => decodeURIComponent(p).toLowerCase());
  } catch {
    return null;
  }

  const at = parts.findIndex((p) => p === "character" || p === "characters");
  if (at === -1) return null;
  let rest = parts.slice(at + 1);
  let region = parts.slice(0, at).find((p) => REGIONS.includes(p));
  if (rest[0] && REGIONS.includes(rest[0])) {
    region = rest[0];
    rest = rest.slice(1);
  }
  if (!region) return null;

  // WoW Forever: no realm, the character is "firstname-surname".
  if (host !== "raider.io" && parts.slice(0, at).includes("forever")) {
    const slug = rest[0];
    if (!slug || !/^\p{L}+(-\p{L}+)*$/u.test(slug) || slug.length > 40) return null;
    return { game: "forever", region: region as Region, realmSlug: "", nameSlug: slug };
  }

  const [realmSlug, nameSlug] = rest;
  if (!realmSlug || !nameSlug) return null;
  if (!/^[a-z0-9-]{2,40}$/.test(realmSlug)) return null;
  if (!/^\p{L}{2,12}$/u.test(nameSlug)) return null;

  return { region: region as Region, realmSlug, nameSlug };
}

async function fetchPage(url: string): Promise<Response> {
  try {
    return await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
        "Accept-Language": "fr-FR,fr;q=0.9",
      },
    });
  } catch {
    throw new ArmoryError("unavailable", "L'armurerie ne répond pas.");
  }
}

export async function fetchCharacter(ref: CharacterRef): Promise<ArmoryData> {
  if (ref.game === "forever") {
    const res = await fetchPage(
      `https://${ARMORY_HOST}/${LOCALE}/forever/${ref.region}/armory/character/${encodeURIComponent(ref.nameSlug)}`,
    );
    return readResponse(res);
  }

  // The short form is the stable one: it redirects to wherever the armory
  // lives for the current expansion, but always lands on the en-us locale.
  const short = `https://${ARMORY_HOST}/${LOCALE}/character/${ref.region}/${ref.realmSlug}/${encodeURIComponent(ref.nameSlug)}`;
  let res = await fetchPage(short);

  if (res.ok) {
    const landed = new URL(res.url);
    if (landed.hostname !== ARMORY_HOST) {
      throw new ArmoryError("unavailable", "Réponse inattendue de l'armurerie.");
    }
    const localized = landed.pathname.replace(/^\/[a-z]{2}-[a-z]{2}\//, `/${LOCALE}/`);
    if (localized !== landed.pathname) {
      const french = await fetchPage(`https://${ARMORY_HOST}${localized}`).catch(() => null);
      if (french?.ok) res = french;
    }
  }

  return readResponse(res);
}

async function readResponse(res: Response): Promise<ArmoryData> {
  // The armory answers 500, not 404, for a character it does not know.
  if (res.status === 404 || res.status === 500) {
    throw new ArmoryError(
      "not_found",
      "Perso introuvable sur l'armurerie. Les persos de très bas niveau ou inactifs depuis longtemps n'y apparaissent pas.",
    );
  }
  if (!res.ok) {
    throw new ArmoryError("unavailable", `L'armurerie a répondu ${res.status}.`);
  }

  return parseCharacterPage(await res.text(), res.url);
}

interface Named {
  name?: string;
  enum?: string;
}

export function parseCharacterPage(html: string, pageUrl: string): ArmoryData {
  const marker = html.search(/characterProfileInitialState\s*=\s*\{/);
  const start = html.indexOf("{", marker);
  const end = html.indexOf("</script>", start);
  if (marker === -1 || end === -1) {
    throw new ArmoryError("unavailable", "Page d'armurerie illisible.");
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let c: any;
  try {
    const json = html.slice(start, end).trim().replace(/;$/, "");
    c = JSON.parse(json).character;
  } catch {
    throw new ArmoryError("unavailable", "Page d'armurerie illisible.");
  }
  if (!c || typeof c.name !== "string" || typeof c.level !== "number") {
    throw new ArmoryError("unavailable", "Page d'armurerie illisible.");
  }

  const str = (v: unknown): string | null =>
    typeof v === "string" && v ? v : null;
  const image = (v: unknown): string | null => {
    const s = str(v);
    return s && /^https:\/\/render\.worldofwarcraft\.com\//.test(s) ? s : null;
  };
  const cls: Named = c.class ?? {};
  const faction: Named = c.faction ?? {};
  const role: Named = c.spec?.role ?? {};
  // WoW Forever: a surname, a ruleset instead of a realm, and the active
  // talent tree instead of a spec.
  const surname = str(c.surname);
  const ruleset = str(c.ruleset?.name);
  const isForever = pageUrl.includes("/forever/");
  const activeTree = Array.isArray(c.specs)
    ? c.specs.find((s: { active?: boolean }) => s?.active)
    : null;

  return {
    url: pageUrl,
    name: surname ? `${c.name} ${surname}` : c.name,
    realm:
      str(c.realm?.name) ??
      (isForever ? ["Forever", ruleset].filter(Boolean).join(" · ") : ""),
    level: c.level,
    classEnum: str(cls.enum) ?? "UNKNOWN",
    className: str(cls.name) ?? "?",
    raceName: str(c.race?.name) ?? "?",
    factionEnum: str(faction.enum) ?? "NEUTRAL",
    factionName: str(faction.name) ?? "Neutre",
    specName: str(c.spec?.name) ?? str(activeTree?.name),
    roleEnum: str(role.enum),
    roleName: str(role.name),
    itemLevel: typeof c.averageItemLevel === "number" ? c.averageItemLevel : null,
    guild: str(c.guild?.name),
    avatar: image(c.avatar?.url ?? c.media?.avatar?.url),
    render: image(c.media?.["main-raw"]?.url),
    background: image(c.render?.background?.url),
  };
}

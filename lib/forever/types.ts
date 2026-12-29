// Shared between the /forever page and its API routes.

export type Region = "eu" | "us" | "kr" | "tw";

export interface CharacterRef {
  /**
   * Absent for the regular game. WoW Forever has its own armory: no realms,
   * and a character is a first name plus a surname ("lucy-silvermist").
   */
  game?: "forever";
  region: Region;
  /** empty for WoW Forever */
  realmSlug: string;
  /** lowercased character name, as it appears in the armory URL */
  nameSlug: string;
}

/** What we read from the armory page. */
export interface ArmoryData {
  url: string;
  name: string;
  /** realm name, or the ruleset ("Forever · JcJ") for WoW Forever */
  realm: string;
  level: number;
  /** Blizzard enum, e.g. "DEATH_KNIGHT". Used for colours, never displayed. */
  classEnum: string;
  className: string;
  raceName: string;
  /** "ALLIANCE" | "HORDE", or something else for a neutral pandaren */
  factionEnum: string;
  factionName: string;
  specName: string | null;
  /** "TANK" | "HEALER" | "DAMAGE" */
  roleEnum: string | null;
  roleName: string | null;
  itemLevel: number | null;
  guild: string | null;
  avatar: string | null;
  /** full-body transparent render */
  render: string | null;
  /**
   * The scenery the armory shows behind the character. Missing on characters
   * saved before this field existed, until their next refresh.
   */
  background?: string | null;
}

export interface Character extends CharacterRef, ArmoryData {
  /** `${region}/${realmSlug}/${nameSlug}`, or `forever/${region}/${nameSlug}` */
  id: string;
  /** first name of the friend who plays it */
  owner: string;
  /** ISO dates */
  addedAt: string;
  /** last successful read of the armory */
  fetchedAt: string;
  /** last attempt, successful or not */
  checkedAt: string;
}

export interface ForeverPayload {
  characters: Character[];
  /** true when adding and deleting need the shared password */
  protected: boolean;
}

export function characterId(ref: CharacterRef): string {
  if (ref.game === "forever") return `forever/${ref.region}/${ref.nameSlug}`;
  return `${ref.region}/${ref.realmSlug}/${ref.nameSlug}`;
}

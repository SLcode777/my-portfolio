"use client";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Character, ForeverPayload } from "@/lib/forever/types";
import { cn } from "@/lib/utils";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  Columns3Icon,
  LayoutGridIcon,
  ListIcon,
  Loader2Icon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

// ---------------------------------------------------------------------------
// Vocabulary

const VIEWS = [
  { id: "kanban", label: "Kanban", icon: Columns3Icon },
  { id: "liste", label: "Liste", icon: ListIcon },
  { id: "galerie", label: "Galerie", icon: LayoutGridIcon },
] as const;
type View = (typeof VIEWS)[number]["id"];

const GROUPS = [
  { id: "ami", label: "Par ami" },
  { id: "classe", label: "Par classe" },
  { id: "faction", label: "Par faction" },
  { id: "niveau", label: "Par niveau" },
  { id: "role", label: "Par rôle" },
] as const;
type GroupBy = (typeof GROUPS)[number]["id"];

/** The game's own class colours, keyed by Blizzard's enum without underscores. */
const CLASS_COLORS: Record<string, string> = {
  WARRIOR: "#C69B6D",
  PALADIN: "#F48CBA",
  HUNTER: "#AAD372",
  ROGUE: "#FFF468",
  PRIEST: "#E8E8E8",
  DEATHKNIGHT: "#C41E3A",
  SHAMAN: "#0070DD",
  MAGE: "#3FC7EB",
  WARLOCK: "#8788EE",
  MONK: "#00FF98",
  DRUID: "#FF7C0A",
  DEMONHUNTER: "#A330C9",
  EVOKER: "#33937F",
};

const FACTION_COLORS: Record<string, string> = {
  ALLIANCE: "#3b82f6",
  HORDE: "#dc2626",
};

const ROLE_ORDER = ["TANK", "HEALER", "DAMAGE"];

const AUTO_REFRESH_AFTER_MS = 6 * 60 * 60_000;
const PASSWORD_KEY = "forever-password";

function classColor(c: Character): string {
  return CLASS_COLORS[c.classEnum.replace(/[^A-Z]/g, "")] ?? "#8a8a8a";
}

function byLevelThenName(a: Character, b: Character): number {
  return b.level - a.level || a.name.localeCompare(b.name, "fr");
}

// ---------------------------------------------------------------------------
// Grouping (Kanban columns)

interface Group {
  key: string;
  label: string;
  /** sort position among groups: number, or text compared alphabetically */
  order: number | string;
  characters: Character[];
}

function groupOf(c: Character, by: GroupBy): Omit<Group, "characters"> {
  switch (by) {
    case "ami":
      return { key: c.owner.toLowerCase(), label: c.owner, order: c.owner };
    case "classe":
      return { key: c.classEnum, label: c.className, order: c.className };
    case "faction":
      return { key: c.factionEnum, label: c.factionName, order: c.factionName };
    case "niveau": {
      const low = Math.floor(c.level / 10) * 10;
      return {
        key: String(low),
        label: `Niveaux ${Math.max(low, 1)}–${low + 9}`,
        order: -low,
      };
    }
    case "role": {
      const position = ROLE_ORDER.indexOf(c.roleEnum ?? "");
      return {
        key: c.roleEnum ?? "NONE",
        label: c.roleName ?? "Sans spécialisation",
        order: position === -1 ? ROLE_ORDER.length : position,
      };
    }
  }
}

function groupCharacters(characters: Character[], by: GroupBy): Group[] {
  const groups = new Map<string, Group>();
  for (const c of characters) {
    const g = groupOf(c, by);
    const existing = groups.get(g.key);
    if (existing) existing.characters.push(c);
    else groups.set(g.key, { ...g, characters: [c] });
  }
  const list = [...groups.values()];
  for (const g of list) g.characters.sort(byLevelThenName);
  return list.sort((a, b) =>
    typeof a.order === "number" && typeof b.order === "number"
      ? a.order - b.order
      : String(a.order).localeCompare(String(b.order), "fr"),
  );
}

// ---------------------------------------------------------------------------
// API

class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function api<T>(
  path: string,
  init?: RequestInit & { password?: string },
): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (init?.password) headers["x-forever-password"] = init.password;
  const res = await fetch(path, { ...init, headers, cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.error ?? `Erreur ${res.status}`);
  return body as T;
}

// ---------------------------------------------------------------------------
// Board

export function ForeverBoard() {
  const searchParams = useSearchParams();
  const view: View =
    VIEWS.find((v) => v.id === searchParams.get("vue"))?.id ?? "kanban";
  const groupBy: GroupBy =
    GROUPS.find((g) => g.id === searchParams.get("groupe"))?.id ?? "ami";

  // The view lives in the URL so a link opens on the same view.
  function setParam(key: string, value: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set(key, value);
    window.history.replaceState(null, "", `?${params}`);
  }

  const [characters, setCharacters] = useState<Character[] | null>(null);
  const [isProtected, setIsProtected] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [password, setPassword] = useState("");
  const [query, setQuery] = useState("");
  const [pendingDelete, setPendingDelete] = useState<Character | null>(null);

  const refresh = useCallback(async (silent: boolean) => {
    setRefreshing(true);
    try {
      const payload = await api<ForeverPayload>("/api/forever/refresh", {
        method: "POST",
      });
      setCharacters(payload.characters);
      if (!silent) toast.success("Persos actualisés depuis l'armurerie.");
    } catch (err) {
      if (!silent) {
        toast.error(err instanceof Error ? err.message : "Actualisation impossible.");
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const payload = await api<ForeverPayload>("/api/forever");
      setCharacters(payload.characters);
      setIsProtected(payload.protected);
      setLoadError(null);
      setPassword(window.localStorage.getItem(PASSWORD_KEY) ?? "");
      // Levels move: re-read the armory when what we show is getting old.
      const oldest = Math.min(
        ...payload.characters.map((c) => Date.parse(c.checkedAt)),
      );
      // Same for characters saved before the gallery scenery existed.
      const incomplete = payload.characters.some((c) => c.background === undefined);
      if (incomplete || Date.now() - oldest > AUTO_REFRESH_AFTER_MS) void refresh(true);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Chargement impossible.");
    }
  }, [refresh]);

  useEffect(() => {
    void load();
  }, [load]);

  function rememberPassword(value: string) {
    setPassword(value);
    window.localStorage.setItem(PASSWORD_KEY, value);
  }

  async function addCharacter(owner: string, url: string): Promise<boolean> {
    try {
      const { character } = await api<{ character: Character }>("/api/forever", {
        method: "POST",
        body: JSON.stringify({ owner, url }),
        password,
      });
      setCharacters((prev) => [...(prev ?? []), character]);
      toast.success(`${character.name} rejoint la liste.`);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ajout impossible.");
      return false;
    }
  }

  async function confirmDelete() {
    const target = pendingDelete;
    if (!target) return;
    try {
      await api(`/api/forever?id=${encodeURIComponent(target.id)}`, {
        method: "DELETE",
        password,
      });
      setCharacters((prev) => prev?.filter((c) => c.id !== target.id) ?? prev);
      setPendingDelete(null);
      toast.success(`${target.name} retiré de la liste.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Suppression impossible.");
    }
  }

  const owners = useMemo(
    () =>
      [...new Map((characters ?? []).map((c) => [c.owner.toLowerCase(), c.owner])).values()].sort(
        (a, b) => a.localeCompare(b, "fr"),
      ),
    [characters],
  );

  // WoW Forever characters have no role: no point offering that grouping.
  const hasRoles = characters?.some((c) => c.roleEnum) ?? false;

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!characters || !needle) return characters ?? [];
    return characters.filter((c) =>
      [c.name, c.owner, c.className, c.raceName, c.realm, c.factionName, c.specName ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(needle),
    );
  }, [characters, query]);

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="forever-title text-4xl font-bold sm:text-5xl">Forever</h1>
        <div aria-hidden className="forever-rule max-w-md">
          <span />
        </div>
        <p className="text-sm text-muted-foreground">
          Nos persos WoW : qui joue quoi, et à quel niveau.
          {characters && characters.length > 0 && (
            <>
              {" "}
              {characters.length} perso{characters.length > 1 ? "s" : ""},{" "}
              {owners.length} joueur{owners.length > 1 ? "s" : ""}.
            </>
          )}
        </p>
      </div>

      <AddForm
        owners={owners}
        isProtected={isProtected}
        password={password}
        onPasswordChange={rememberPassword}
        onAdd={addCharacter}
      />

      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Vue" className="flex">
            {VIEWS.map((v) => (
              <Button
                key={v.id}
                variant={view === v.id ? "default" : "outline"}
                aria-pressed={view === v.id}
                onClick={() => setParam("vue", v.id)}
                className="-ml-px first:ml-0"
              >
                <v.icon />
                {v.label}
              </Button>
            ))}
          </div>

          {view === "kanban" && (
            <Select value={groupBy} onValueChange={(value) => setParam("groupe", value)}>
              <SelectTrigger aria-label="Regrouper les colonnes">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {GROUPS.filter((g) => g.id !== "role" || hasRoles).map((g) => (
                  <SelectItem key={g.id} value={g.id}>
                    {g.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrer : nom, ami, classe…"
            aria-label="Filtrer les persos"
            className="w-full sm:ml-auto sm:w-56"
          />
          <Button
            variant="outline"
            onClick={() => refresh(false)}
            disabled={refreshing || !characters?.length}
          >
            <RefreshCwIcon className={cn(refreshing && "animate-spin")} />
            Actualiser
          </Button>
        </div>

        {loadError ? (
          <div className="border border-dashed p-8 text-center text-sm">
            <p className="text-muted-foreground">{loadError}</p>
            <Button variant="outline" className="mt-4" onClick={() => load()}>
              Réessayer
            </Button>
          </div>
        ) : characters === null ? (
          <p className="flex items-center gap-2 p-8 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" /> Chargement des persos…
          </p>
        ) : characters.length === 0 ? (
          <p className="border border-dashed p-8 text-center text-sm text-muted-foreground">
            Aucun perso pour l&apos;instant. Colle un lien d&apos;armurerie
            ci-dessus pour ajouter le premier.
          </p>
        ) : visible.length === 0 ? (
          <p className="border border-dashed p-8 text-center text-sm text-muted-foreground">
            Aucun perso ne correspond à « {query.trim()} ».
          </p>
        ) : view === "kanban" ? (
          <KanbanView characters={visible} groupBy={groupBy} onDelete={setPendingDelete} />
        ) : view === "liste" ? (
          <ListView characters={visible} onDelete={setPendingDelete} />
        ) : (
          <GalleryView characters={visible} onDelete={setPendingDelete} />
        )}
      </div>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Retirer {pendingDelete?.name} ?</AlertDialogTitle>
            <AlertDialogDescription>
              Le perso de {pendingDelete?.owner} disparaîtra de la liste pour
              tout le monde. Il pourra être ajouté à nouveau avec son lien.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {isProtected && (
            <div className="space-y-1.5">
              <Label htmlFor="forever-delete-password">Mot de passe</Label>
              <Input
                id="forever-delete-password"
                type="password"
                value={password}
                onChange={(e) => rememberPassword(e.target.value)}
              />
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <Button variant="destructive" onClick={confirmDelete}>
              Retirer
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Add form

function AddForm({
  owners,
  isProtected,
  password,
  onPasswordChange,
  onAdd,
}: {
  owners: string[];
  isProtected: boolean;
  password: string;
  onPasswordChange: (value: string) => void;
  onAdd: (owner: string, url: string) => Promise<boolean>;
}) {
  const [owner, setOwner] = useState("");
  const [url, setUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    // The first name stays, so someone can paste their alts one after another.
    if (await onAdd(owner, url)) setUrl("");
    setSubmitting(false);
  }

  return (
    <form
      onSubmit={submit}
      className="forever-frame flex flex-col gap-3 border bg-card p-4 sm:flex-row sm:items-end"
    >
      <div className="space-y-1.5 sm:w-40">
        <Label htmlFor="forever-owner">Prénom</Label>
        <Input
          id="forever-owner"
          value={owner}
          onChange={(e) => setOwner(e.target.value)}
          list="forever-owners"
          maxLength={24}
          required
          autoComplete="given-name"
        />
      </div>
      <datalist id="forever-owners">
        {owners.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
      <div className="flex-1 space-y-1.5">
        <Label htmlFor="forever-url">Lien d&apos;armurerie du perso</Label>
        <Input
          id="forever-url"
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://worldofwarcraft.blizzard.com/fr-fr/forever/eu/armory/character/…"
          required
        />
      </div>
      {isProtected && (
        <div className="space-y-1.5 sm:w-40">
          <Label htmlFor="forever-password">Mot de passe</Label>
          <Input
            id="forever-password"
            type="password"
            value={password}
            onChange={(e) => onPasswordChange(e.target.value)}
            required
          />
        </div>
      )}
      <Button type="submit" disabled={submitting}>
        {submitting ? <Loader2Icon className="animate-spin" /> : <PlusIcon />}
        Ajouter
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Shared bits

type DeleteHandler = (character: Character) => void;

function Avatar({ character, className }: { character: Character; className?: string }) {
  const frame = cn("shrink-0 border bg-muted", className);
  if (!character.avatar) {
    return (
      <div aria-hidden className={cn(frame, "grid place-items-center text-sm text-muted-foreground")}>
        {character.name.charAt(0)}
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={character.avatar}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      className={cn(frame, "object-cover")}
    />
  );
}

function Faction({ character }: { character: Character }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span
        aria-hidden
        className="size-2 rounded-full"
        style={{ background: FACTION_COLORS[character.factionEnum] ?? "#8a8a8a" }}
      />
      {character.factionName}
    </span>
  );
}

function ClassLabel({ character }: { character: Character }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span aria-hidden className="size-2" style={{ background: classColor(character) }} />
      {character.className}
    </span>
  );
}

/** Shown when the last armory check failed and we display older data. */
function StaleMark({ character }: { character: Character }) {
  if (character.fetchedAt === character.checkedAt) return null;
  const label = "Introuvable sur l'armurerie à la dernière vérification";
  return (
    <span title={label} className="text-amber-600 dark:text-amber-400">
      <TriangleAlertIcon aria-hidden className="size-3" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

function DeleteButton({
  character,
  onDelete,
  className,
}: {
  character: Character;
  onDelete: DeleteHandler;
  className?: string;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={`Retirer ${character.name}`}
      onClick={() => onDelete(character)}
      className={cn("text-muted-foreground hover:text-destructive", className)}
    >
      <Trash2Icon />
    </Button>
  );
}

// ---------------------------------------------------------------------------
// Kanban

function KanbanView({
  characters,
  groupBy,
  onDelete,
}: {
  characters: Character[];
  groupBy: GroupBy;
  onDelete: DeleteHandler;
}) {
  const groups = useMemo(() => groupCharacters(characters, groupBy), [characters, groupBy]);

  return (
    <div className="-mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-4 sm:mx-0 sm:px-0">
      {groups.map((group) => (
        <section
          key={group.key}
          aria-label={group.label}
          className="flex w-[21rem] max-w-[88vw] shrink-0 snap-start flex-col gap-2 bg-muted/40 p-2"
        >
          <header className="mb-1 flex items-baseline justify-between border-b px-1 py-1.5">
            <h2 className="forever-display forever-gold text-sm font-bold">{group.label}</h2>
            <span className="text-xs tabular-nums text-muted-foreground">
              {group.characters.length}
            </span>
          </header>
          {group.characters.map((c) => (
            <article
              key={c.id}
              className="forever-frame flex gap-3 border border-l-[3px] bg-card p-3"
              style={{ borderLeftColor: classColor(c) }}
            >
              <Avatar character={c} className="size-14" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-baseline justify-between gap-2">
                  <a
                    href={c.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm font-semibold break-words hover:underline"
                  >
                    {c.name}
                  </a>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    niv.{" "}
                    <span className="forever-display forever-gold text-base font-bold tabular-nums">
                      {c.level}
                    </span>
                  </span>
                </div>
                {/* One piece of information per line: nothing gets cut off. */}
                <p className="text-xs text-muted-foreground">
                  {c.raceName} · {c.className}
                </p>
                {c.specName && (
                  <p className="text-xs text-muted-foreground">{c.specName}</p>
                )}
                <div className="flex items-center gap-2 pt-0.5 text-xs text-muted-foreground">
                  <Faction character={c} />
                  {groupBy !== "ami" && <span className="truncate">· {c.owner}</span>}
                  <StaleMark character={c} />
                  <DeleteButton character={c} onDelete={onDelete} className="-my-1 ml-auto" />
                </div>
              </div>
            </article>
          ))}
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// List

const COLUMNS = [
  { key: "name", label: "Perso", value: (c: Character) => c.name },
  { key: "owner", label: "Ami", value: (c: Character) => c.owner },
  { key: "level", label: "Niveau", value: (c: Character) => c.level, numeric: true },
  { key: "class", label: "Classe", value: (c: Character) => c.className },
  { key: "race", label: "Race", value: (c: Character) => c.raceName },
  { key: "faction", label: "Faction", value: (c: Character) => c.factionName },
  { key: "realm", label: "Royaume", value: (c: Character) => c.realm },
  { key: "ilvl", label: "ilvl", value: (c: Character) => c.itemLevel ?? 0, numeric: true },
] as const;
type SortKey = (typeof COLUMNS)[number]["key"];

function ListView({
  characters,
  onDelete,
}: {
  characters: Character[];
  onDelete: DeleteHandler;
}) {
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>({
    key: "level",
    descending: true,
  });

  const rows = useMemo(() => {
    const column = COLUMNS.find((c) => c.key === sort.key) ?? COLUMNS[0];
    return [...characters].sort((a, b) => {
      const x = column.value(a);
      const y = column.value(b);
      const order =
        typeof x === "number" && typeof y === "number"
          ? x - y
          : String(x).localeCompare(String(y), "fr");
      return (sort.descending ? -order : order) || byLevelThenName(a, b);
    });
  }, [characters, sort]);

  function toggle(key: SortKey, numeric: boolean) {
    setSort((prev) =>
      prev.key === key
        ? { key, descending: !prev.descending }
        : { key, descending: numeric },
    );
  }

  // WoW Forever characters have no item level: drop the empty column.
  const hasItemLevels = characters.some((c) => c.itemLevel !== null);
  const columns = COLUMNS.filter((c) => c.key !== "ilvl" || hasItemLevels);

  return (
    <div className="forever-frame overflow-x-auto border bg-card">
      <table className="w-full text-left text-xs">
        <thead className="forever-display border-b bg-muted/40 text-muted-foreground">
          <tr>
            {columns.map((column) => {
              const numeric = "numeric" in column;
              const active = sort.key === column.key;
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={active ? (sort.descending ? "descending" : "ascending") : undefined}
                  className={cn("p-0 font-medium", numeric && "text-right")}
                >
                  <button
                    type="button"
                    onClick={() => toggle(column.key, numeric)}
                    className={cn(
                      "inline-flex w-full items-center gap-1 px-3 py-2 hover:text-foreground",
                      numeric && "justify-end",
                      active && "text-foreground",
                    )}
                  >
                    {column.label}
                    {active &&
                      (sort.descending ? (
                        <ArrowDownIcon className="size-3" />
                      ) : (
                        <ArrowUpIcon className="size-3" />
                      ))}
                  </button>
                </th>
              );
            })}
            <th scope="col" className="w-8">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id} className="border-b last:border-b-0 hover:bg-muted/30">
              <td className="px-3 py-2">
                <div className="flex items-center gap-2.5">
                  <Avatar character={c} className="size-8" />
                  <a
                    href={c.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm font-semibold hover:underline"
                  >
                    {c.name}
                  </a>
                  <StaleMark character={c} />
                </div>
              </td>
              <td className="px-3 py-2">{c.owner}</td>
              <td className="forever-display forever-gold px-3 py-2 text-right text-sm font-bold tabular-nums">
                {c.level}
              </td>
              <td className="px-3 py-2">
                <ClassLabel character={c} />
                {c.specName && (
                  <span className="text-muted-foreground"> · {c.specName}</span>
                )}
              </td>
              <td className="px-3 py-2 whitespace-nowrap">{c.raceName}</td>
              <td className="px-3 py-2">
                <Faction character={c} />
              </td>
              <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{c.realm}</td>
              {hasItemLevels && (
                <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                  {c.itemLevel ?? "–"}
                </td>
              )}
              <td className="px-1 py-2">
                <DeleteButton character={c} onDelete={onDelete} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Gallery

function GalleryView({
  characters,
  onDelete,
}: {
  characters: Character[];
  onDelete: DeleteHandler;
}) {
  const sorted = useMemo(() => [...characters].sort(byLevelThenName), [characters]);

  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {sorted.map((c) => {
        const color = classColor(c);
        return (
          // Always dark, whatever the theme: the renders are made for it.
          // Behind the character: the armory's scenery, or a gradient in the
          // class colour when there is none.
          <article
            key={c.id}
            className="relative aspect-[3/4] overflow-hidden border bg-cover bg-[position:30%_50%] text-white"
            style={{
              backgroundColor: "#0c0c12",
              backgroundImage: c.background
                ? `url("${c.background}")`
                : `linear-gradient(165deg, color-mix(in oklab, ${color} 42%, #0c0c12), #0c0c12 72%)`,
            }}
          >
            {(c.render ?? c.avatar) && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={c.render ?? c.avatar ?? undefined}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
                // The render is a small figure centred in a 4:3 canvas: zoom in.
                className={cn(
                  "absolute inset-0 size-full object-cover",
                  c.render && "origin-[50%_70%] scale-[1.4]",
                )}
              />
            )}
            <div className="absolute inset-x-0 top-0 flex items-start justify-between p-2">
              <span className="bg-black/60 px-1.5 py-0.5 text-xs">
                niv.{" "}
                <span className="forever-display text-sm font-bold tabular-nums text-amber-300">
                  {c.level}
                </span>
              </span>
              <DeleteButton
                character={c}
                onDelete={onDelete}
                className="bg-black/60 text-white/80 hover:bg-black/80 hover:text-white dark:hover:bg-black/80"
              />
            </div>
            <div className="absolute inset-x-0 bottom-0 space-y-0.5 bg-gradient-to-t from-black/90 via-black/70 to-transparent p-3 pt-10">
              <a
                href={c.url}
                target="_blank"
                rel="noreferrer"
                className="forever-display block truncate text-sm font-bold hover:underline"
                style={{ borderBottom: `2px solid ${color}`, paddingBottom: 2 }}
              >
                {c.name}
              </a>
              <p className="truncate pt-1 text-xs text-white/80">
                {c.raceName} · {c.className}
              </p>
              <p className="flex items-center gap-2 truncate text-xs text-white/80">
                <Faction character={c} /> · {c.owner}
                <StaleMark character={c} />
              </p>
            </div>
          </article>
        );
      })}
    </div>
  );
}

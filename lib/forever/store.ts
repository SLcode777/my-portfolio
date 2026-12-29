// Where the /forever characters live.
//
// Production: a Redis database from Vercel > Storage. Both kinds work:
//   - "Redis" (Redis Cloud) sets REDIS_URL, a regular Redis connection;
//   - "Upstash" sets KV_REST_API_URL / KV_REST_API_TOKEN (or, outside Vercel,
//     UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN), an HTTP API.
// Either way the characters are one hash: field = character id, value = JSON.
//
// Development without those variables: a JSON file in .data/ (gitignored).

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createClient } from "redis";
import type { Character } from "./types";

const KEY = "forever:characters";
const FILE = path.join(process.cwd(), ".data", "forever.json");

export class StoreNotConfiguredError extends Error {
  constructor() {
    super(
      "Stockage non configuré : il manque REDIS_URL (ou KV_REST_API_URL et KV_REST_API_TOKEN).",
    );
    this.name = "StoreNotConfiguredError";
  }
}

// --- Regular Redis connection (REDIS_URL) ----------------------------------

function connect(url: string) {
  const client = createClient({ url });
  client.on("error", (err) => console.error("forever redis:", err));
  return client.connect();
}
type RedisClient = Awaited<ReturnType<typeof connect>>;

// One connection per server instance, reused across requests (and across hot
// reloads in development).
const shared = globalThis as { foreverRedis?: Promise<RedisClient> };

function redisClient(): Promise<RedisClient> | null {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  shared.foreverRedis ??= connect(url).catch((err) => {
    shared.foreverRedis = undefined;
    throw err;
  });
  return shared.foreverRedis;
}

// --- Upstash HTTP API ------------------------------------------------------

function redisConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

async function redis<T>(command: string[]): Promise<T> {
  const config = redisConfig();
  if (!config) throw new StoreNotConfiguredError();
  const res = await fetch(config.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
    cache: "no-store",
  });
  const body: { result?: T; error?: string } = await res.json();
  if (!res.ok || body.error) {
    throw new Error(`Redis: ${body.error ?? res.status}`);
  }
  return body.result as T;
}

// --- Local file (development) ----------------------------------------------

function storedInFile(): boolean {
  if (process.env.REDIS_URL || redisConfig()) return false;
  if (process.env.NODE_ENV === "production") throw new StoreNotConfiguredError();
  return true;
}

async function readAllFromFile(): Promise<Record<string, Character>> {
  try {
    return JSON.parse(await readFile(FILE, "utf8"));
  } catch {
    return {};
  }
}

async function writeAllToFile(all: Record<string, Character>) {
  await mkdir(path.dirname(FILE), { recursive: true });
  await writeFile(FILE, JSON.stringify(all, null, 2));
}

// A change is "read the whole file, edit, write it back". Two at once would
// overwrite each other (a refresh updates several characters in parallel), so
// they run one after the other.
let fileQueue: Promise<unknown> = Promise.resolve();

function changeFile(edit: (all: Record<string, Character>) => void): Promise<void> {
  const run = fileQueue.then(async () => {
    const all = await readAllFromFile();
    edit(all);
    await writeAllToFile(all);
  });
  fileQueue = run.catch(() => {});
  return run;
}

export async function listCharacters(): Promise<Character[]> {
  if (storedInFile()) return Object.values(await readAllFromFile());
  const client = await redisClient();
  if (client) {
    return Object.values(await client.hGetAll(KEY)).map((json) => JSON.parse(json));
  }
  // HGETALL comes back as a flat [field, value, field, value, ...] array.
  const flat = await redis<string[]>(["HGETALL", KEY]);
  const characters: Character[] = [];
  for (let i = 1; i < flat.length; i += 2) {
    characters.push(JSON.parse(flat[i]));
  }
  return characters;
}

export async function saveCharacter(character: Character): Promise<void> {
  if (storedInFile()) {
    return changeFile((all) => {
      all[character.id] = character;
    });
  }
  const client = await redisClient();
  if (client) {
    await client.hSet(KEY, character.id, JSON.stringify(character));
    return;
  }
  await redis(["HSET", KEY, character.id, JSON.stringify(character)]);
}

export async function deleteCharacter(id: string): Promise<void> {
  if (storedInFile()) {
    return changeFile((all) => {
      delete all[id];
    });
  }
  const client = await redisClient();
  if (client) {
    await client.hDel(KEY, id);
    return;
  }
  await redis(["HDEL", KEY, id]);
}

// In-memory mock of the game servers API, for local development only.
// Scenarios (see games-api.md):
//   password "test"   -> nominal: job runs ~8 s then "done"
//   password "refuse" -> refusal: job runs ~5 s then "error" (people still playing)
//   anything else     -> 401 after 1 s
import type { Job, ServerName, Status, SwitchTarget } from "@/app/(games)/games/api";

const NOMINAL_PASSWORD = "test";
const REFUSE_PASSWORD = "refuse";
const BOOT_UNKNOWN_MS = 20_000;
const COOLDOWN_MS = 30_000;

interface MockState {
  running: ServerName | null;
  /** when the running server started, to simulate players: null while booting */
  startedAt: number;
  job: Job | null;
  lastSwitchAt: number;
  timer: ReturnType<typeof setTimeout> | null;
}

// Survive Next.js dev hot reloads by hanging the state off globalThis.
const g = globalThis as unknown as { __gamesMock?: MockState };
const state: MockState = (g.__gamesMock ??= {
  running: "valheim",
  startedAt: Date.now() - 60_000,
  job: null,
  lastSwitchAt: 0,
  timer: null,
});

function nowSec() {
  return Date.now() / 1000;
}

export function getStatus(): Status {
  const booting = Date.now() - state.startedAt < BOOT_UNKNOWN_MS;
  const server = (name: ServerName, players: number, names: string[]) => {
    const running = state.running === name;
    return {
      name,
      installed: true,
      running,
      players: running ? (booting ? null : players) : null,
      player_names: running && !booting ? names : [],
    };
  };
  return {
    servers: [
      server("vrising", 2, ["Lucy", "Bob"]),
      server("valheim", 3, []),
    ],
    memory: {
      total_mb: 7945,
      available_mb: state.running ? 3200 : 7100,
    },
    job: state.job,
  };
}

export type SwitchResult =
  | { status: 202; job: Job }
  | { status: 401 | 409 | 429; error: string; job?: Job };

export async function startSwitch(
  target: SwitchTarget,
  password: string,
): Promise<SwitchResult> {
  if (password !== NOMINAL_PASSWORD && password !== REFUSE_PASSWORD) {
    await new Promise((r) => setTimeout(r, 1000));
    return { status: 401, error: "mauvais mot de passe" };
  }
  if (state.job?.state === "running") {
    return { status: 409, error: "bascule déjà en cours", job: state.job };
  }
  const since = Date.now() - state.lastSwitchAt;
  if (since < COOLDOWN_MS) {
    const left = Math.ceil((COOLDOWN_MS - since) / 1000);
    return { status: 429, error: `trop tôt, réessaie dans ${left} s` };
  }

  const refuse = password === REFUSE_PASSWORD && state.running !== null;
  const job: Job = {
    target,
    state: "running",
    started: nowSec(),
    finished: null,
    message: "",
  };
  state.job = job;
  state.lastSwitchAt = Date.now();

  if (state.timer) clearTimeout(state.timer);
  state.timer = setTimeout(
    () => {
      if (refuse) {
        state.job = {
          ...job,
          state: "error",
          finished: nowSec(),
          message: "Arrêt annulé. Relance avec -f pour couper quand même.",
        };
      } else {
        state.running = target === "stop" ? null : target;
        state.startedAt = Date.now();
        state.job = {
          ...job,
          state: "done",
          finished: nowSec(),
          message: target === "stop" ? "stopped" : `${target} started`,
        };
      }
      state.timer = null;
    },
    refuse ? 5000 : 8000,
  );

  return { status: 202, job };
}

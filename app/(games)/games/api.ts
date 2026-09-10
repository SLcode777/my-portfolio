// Client for the game servers API described in games-api.md.
// In development the calls go to the local mock (app/api/games-mock) unless
// NEXT_PUBLIC_GAMES_API_URL is set; in production they go to the real server.

export type ServerName = "vrising" | "valheim";
export type SwitchTarget = ServerName | "stop";
export type JobState = "running" | "done" | "error";

export interface ServerStatus {
  name: ServerName;
  installed: boolean;
  running: boolean;
  /** null = unknown yet (server still booting), NOT zero */
  players: number | null;
  /** always empty for valheim by design */
  player_names: string[];
}

export interface Job {
  target: SwitchTarget;
  state: JobState;
  /** unix seconds, float */
  started: number;
  finished: number | null;
  /** last command output line, empty while running */
  message: string;
}

export interface Status {
  servers: ServerStatus[];
  memory: { total_mb: number; available_mb: number };
  job: Job | null;
}

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_GAMES_API_URL ??
  (process.env.NODE_ENV === "development"
    ? "/api/games-mock"
    : "https://games.stellam.dev");

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public job?: Job,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function parseError(res: Response): Promise<ApiError> {
  let body: { error?: string; job?: Job } = {};
  try {
    body = await res.json();
  } catch {
    // non-JSON body, fall through to a generic message
  }
  return new ApiError(res.status, body.error ?? `HTTP ${res.status}`, body.job);
}

export async function fetchStatus(signal?: AbortSignal): Promise<Status> {
  const res = await fetch(`${API_BASE_URL}/api/status`, {
    cache: "no-store",
    signal,
  });
  if (!res.ok) throw await parseError(res);
  return res.json();
}

export async function requestSwitch(
  target: SwitchTarget,
  password: string,
): Promise<Job> {
  const res = await fetch(`${API_BASE_URL}/api/switch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target, password }),
  });
  if (!res.ok) throw await parseError(res);
  const body: { job: Job } = await res.json();
  return body.job;
}

/** The server refuses to stop a game while people are playing. */
export function isRefusal(job: Job): boolean {
  return job.state === "error" && /-f|annul|refus|abort/i.test(job.message);
}

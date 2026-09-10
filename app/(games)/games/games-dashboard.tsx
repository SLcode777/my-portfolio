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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { Loader2Icon, PowerIcon, UsersIcon } from "lucide-react";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ApiError,
  fetchStatus,
  isRefusal,
  requestSwitch,
  type Job,
  type ServerStatus,
  type Status,
  type SwitchTarget,
} from "./api";

const IDLE_POLL_MS = 20_000;
const BUSY_POLL_MS = 3_000;

const LABELS: Record<SwitchTarget, string> = {
  vrising: "V Rising",
  valheim: "Valheim",
  stop: "everything",
};

function label(target: SwitchTarget) {
  return LABELS[target];
}

function otherServer(status: Status, target: SwitchTarget): string {
  const running = status.servers.find((s) => s.running && s.name !== target);
  return running ? label(running.name) : "the current server";
}

export function GamesDashboard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [apiDown, setApiDown] = useState(false);
  const [pendingTarget, setPendingTarget] = useState<SwitchTarget | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // Job we last announced a result for, so a finished job that keeps coming
  // back in /api/status is not toasted again on every poll.
  const announcedJobRef = useRef<number | null>(null);
  // Only announce results for jobs that started while this page was open.
  // A job already finished on first load is shown as history, silently.
  const initialLoadRef = useRef(true);

  const busy = status?.job?.state === "running";

  const announce = useCallback((job: Job, current: Status) => {
    if (job.started === announcedJobRef.current) return;
    announcedJobRef.current = job.started;
    if (job.state === "done") {
      toast.success(
        job.target === "stop"
          ? "All servers stopped."
          : `${label(job.target)} is up.`,
      );
    } else if (isRefusal(job)) {
      toast.warning(
        `Can't switch, people are still playing on ${otherServer(current, job.target)}. Try again later.`,
        { duration: 10_000 },
      );
    } else {
      toast.error(`Switch to ${label(job.target)} failed.`, {
        description: job.message || undefined,
        duration: 10_000,
      });
    }
  }, []);

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const next = await fetchStatus(signal);
        setStatus(next);
        setApiDown(false);
        if (next.job && next.job.state !== "running") {
          if (initialLoadRef.current) {
            announcedJobRef.current = next.job.started;
          } else {
            announce(next.job, next);
          }
        }
        initialLoadRef.current = false;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setApiDown(true);
      }
    },
    [announce],
  );

  // Polling: fast while a job runs, slow otherwise.
  useEffect(() => {
    const controller = new AbortController();
    refresh(controller.signal);
    const id = setInterval(
      () => refresh(controller.signal),
      busy ? BUSY_POLL_MS : IDLE_POLL_MS,
    );
    return () => {
      controller.abort();
      clearInterval(id);
    };
  }, [busy, refresh]);

  async function submitSwitch(password: string) {
    if (!pendingTarget) return;
    setSubmitting(true);
    setPasswordError(null);
    try {
      const job = await requestSwitch(pendingTarget, password);
      setStatus((prev) => (prev ? { ...prev, job } : prev));
      setPendingTarget(null);
      toast.info(`Switching to ${label(job.target)}, this takes up to 3 minutes.`);
    } catch (err) {
      if (!(err instanceof ApiError)) {
        setPasswordError("Network error, please retry.");
        return;
      }
      switch (err.status) {
        case 401:
          setPasswordError("Wrong password.");
          break;
        case 409:
          setPendingTarget(null);
          if (err.job) setStatus((prev) => (prev ? { ...prev, job: err.job! } : prev));
          toast.info("A switch is already in progress.");
          break;
        case 429:
          setPendingTarget(null);
          toast.warning(err.message);
          break;
        case 503:
          setPendingTarget(null);
          setApiDown(true);
          break;
        default:
          setPasswordError(err.message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  const servers = status?.servers.filter((s) => s.installed) ?? [];
  const anyRunning = servers.some((s) => s.running);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <div>
        <h1 className="text-lg font-medium">Game servers</h1>
        <p className="text-xs text-muted-foreground">
          One VPS, 8 GB of RAM, so only one server runs at a time.
        </p>
      </div>

      {apiDown && (
        <div className="border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          The server status is unavailable right now. Retrying…
        </div>
      )}

      {status?.job?.state === "running" && <JobBanner job={status.job} />}

      {!status && !apiDown ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2Icon className="size-3 animate-spin" /> Loading…
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {servers.map((server) => (
            <ServerCard
              key={server.name}
              server={server}
              disabled={busy || !status}
              onSwitch={() => setPendingTarget(server.name)}
            />
          ))}
        </div>
      )}

      {status && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            RAM available: {formatGb(status.memory.available_mb)} /{" "}
            {formatGb(status.memory.total_mb)} GB
          </span>
          <Button
            variant="ghost"
            size="xs"
            disabled={busy || !anyRunning}
            onClick={() => setPendingTarget("stop")}
          >
            <PowerIcon data-icon="inline-start" /> Stop everything
          </Button>
        </div>
      )}

      {status?.job && status.job.state !== "running" && (
        <LastJob job={status.job} />
      )}

      {/* keyed on the target so the input state is thrown away on every close */}
      <PasswordDialog
        key={pendingTarget ?? "closed"}
        target={pendingTarget}
        submitting={submitting}
        error={passwordError}
        onCancel={() => {
          setPendingTarget(null);
          setPasswordError(null);
        }}
        onSubmit={submitSwitch}
      />
    </div>
  );
}

function ServerCard({
  server,
  disabled,
  onSwitch,
}: {
  server: ServerStatus;
  disabled: boolean;
  onSwitch: () => void;
}) {
  return (
    <Card className="h-full">
      <Image
        src={`/img/games/${server.name}.webp`}
        alt=""
        width={460}
        height={215}
        priority
        className={cn(
          "w-full object-cover transition-opacity",
          !server.running && "opacity-50 grayscale",
        )}
      />
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span
            className={cn(
              "inline-block size-2 rounded-full",
              server.running ? "bg-primary" : "bg-muted-foreground/40",
            )}
          />
          {label(server.name)}
        </CardTitle>
        <CardDescription>
          {server.running ? (
            <Badge>running</Badge>
          ) : (
            <Badge variant="outline">stopped</Badge>
          )}
        </CardDescription>
      </CardHeader>
      {/* flex-1 + min height: the footer stays put whether or not names are listed */}
      <CardContent className="flex-1 min-h-14">
        <Players server={server} />
      </CardContent>
      <CardFooter>
        <Button
          size="sm"
          className="w-full"
          disabled={disabled || server.running}
          onClick={onSwitch}
        >
          {server.running ? "Currently up" : `Switch to ${label(server.name)}`}
        </Button>
      </CardFooter>
    </Card>
  );
}

function Players({ server }: { server: ServerStatus }) {
  if (!server.running) {
    return <p className="text-xs text-muted-foreground">Offline.</p>;
  }
  if (server.players === null) {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2Icon className="size-3 animate-spin" /> Starting up…
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <p className="flex items-center gap-2 text-xs">
        <UsersIcon className="size-3" />
        {server.players === 0
          ? "Nobody online"
          : `${server.players} ${server.players === 1 ? "player" : "players"} online`}
      </p>
      {/* Valheim never sends names, only V Rising does. */}
      {server.player_names.length > 0 && (
        <ul className="flex flex-wrap gap-1">
          {server.player_names.map((name) => (
            <li key={name}>
              <Badge variant="secondary">{name}</Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function JobBanner({ job }: { job: Job }) {
  return (
    <div className="flex flex-col gap-2 border border-primary/40 bg-primary/10 px-3 py-2 text-xs">
      <p className="flex items-center gap-2">
        <Loader2Icon className="size-3 animate-spin" />
        {job.target === "stop"
          ? "Stopping all servers"
          : `Switching to ${label(job.target)}`}
        , this can take up to 3 minutes…
      </p>
      <div className="h-1 w-full overflow-hidden bg-primary/20">
        <div className="h-full w-1/3 animate-indeterminate bg-primary" />
      </div>
    </div>
  );
}

function LastJob({ job }: { job: Job }) {
  const refused = isRefusal(job);
  const when = job.finished
    ? new Date(job.finished * 1000).toLocaleString("en-GB")
    : "";
  return (
    <p className="text-xs text-muted-foreground">
      Last switch ({label(job.target)}, {when}):{" "}
      {job.state === "done"
        ? "succeeded"
        : refused
          ? "refused, people were still playing"
          : `failed (${job.message})`}
    </p>
  );
}

function PasswordDialog({
  target,
  submitting,
  error,
  onCancel,
  onSubmit,
}: {
  target: SwitchTarget | null;
  submitting: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (password: string) => void;
}) {
  const [password, setPassword] = useState("");
  const open = target !== null;

  // The password only lives in this input while the dialog is open.
  function close() {
    setPassword("");
    onCancel();
  }

  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && !submitting && close()}>
      <AlertDialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (password) onSubmit(password);
          }}
          className="grid gap-4"
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {target === "stop"
                ? "Stop all servers?"
                : `Switch to ${target ? label(target) : ""}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {target === "stop"
                ? "The running server will save and shut down."
                : "The running server will save and shut down first, then the new one starts. Takes 2 to 3 minutes, and won't happen if someone is still playing."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="games-password">Password</Label>
            <Input
              id="games-password"
              type="password"
              autoComplete="off"
              autoFocus
              value={password}
              disabled={submitting}
              aria-invalid={error ? true : undefined}
              onChange={(e) => setPassword(e.target.value)}
            />
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel
              type="button"
              disabled={submitting}
              onClick={close}
            >
              Cancel
            </AlertDialogCancel>
            <Button type="submit" disabled={submitting || !password}>
              {submitting && <Loader2Icon className="animate-spin" />}
              {target === "stop" ? "Stop" : "Switch"}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function formatGb(mb: number) {
  return (mb / 1024).toFixed(1);
}

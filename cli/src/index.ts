import { homedir } from "node:os";
import { spawnSync } from "node:child_process";
import { ArenaClient } from "./api/client";
import { fetchTransport } from "./api/transport";
import type { LeaderboardQuery } from "./api/types";
import { loadConfig, resolveToken } from "./config";
import { findRepoRoot, RepoContextError } from "./repo";
import { ApiError } from "./api/transport";
import { loginApiKey, loginDevice } from "./commands/login";
import { logout } from "./commands/logout";
import { consent } from "./commands/consent";
import { clone } from "./commands/clone";
import { clonedDirName, gitRevision } from "./commands/clone";
import { fork } from "./commands/fork";
import { runLint } from "./commands/lint";
import { submit } from "./commands/submit";
import { run as runCmd } from "./commands/run";
import { list } from "./commands/list";
import { show } from "./commands/show";
import { status } from "./commands/status";
import { version as versionCmd } from "./commands/version";
import { postInstall } from "./commands/postInstall";
import { harborSpawn } from "./local/spawn";
import { installSkill } from "./agents/install";
import skillBody from "./skill/SKILL.md" with { type: "text" };

export const VERSION = process.env.ARENA_CLI_VERSION ?? "0.0.0-dev";

export interface Io {
  log: (s: string) => void;
  error: (s: string) => void;
}

const TEMPLATE_REPO = "https://github.com/mcclurejt/harness-arena-template";

const HELP = `arena — harness arena CLI
  arena login [--api-key <key>] | logout | consent [--share|--no-share]
  arena clone [dir] | fork <id>
  arena lint | run --local|--lightweight | submit
  arena list [--filter k=v ...] | show <id> | status <id>
  arena update | version`;

// Parse "--flag value" and boolean "--flag" pairs out of argv, returning the flag
// map plus leftover positionals (order preserved).
function parseArgs(argv: string[]): { positionals: string[]; flags: Record<string, string | boolean> } {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(a);
    }
  }
  return { positionals, flags };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const gitRunner = (args: string[]): number => spawnSync("git", args, { stdio: "inherit" }).status ?? 1;
const gitCapture = (args: string[]): string | undefined => {
  const r = spawnSync("git", args, { stdio: ["ignore", "pipe", "ignore"] });
  return r.status === 0 ? r.stdout.toString() : undefined;
};

export async function run(argv: string[], io: Io): Promise<number> {
  const [cmd, ...rest] = argv;
  const { positionals, flags } = parseArgs(rest);

  const home = homedir();
  const cfg = loadConfig(home);
  const token = resolveToken(cfg, process.env);
  const client = new ArenaClient(fetchTransport(cfg.apiBase), token);

  const withRepo = (fn: (repoRoot: string) => Promise<number> | number): Promise<number> | number => {
    try {
      return fn(findRepoRoot(process.cwd()));
    } catch (e) {
      if (e instanceof RepoContextError) {
        io.error(e.message);
        return 1;
      }
      throw e;
    }
  };

  try {
    switch (cmd) {
      case undefined:
      case "help":
        io.log(HELP);
        return 0;

      case "version":
        versionCmd(io, cfg);
        return 0;

      case "login":
        if (typeof flags["api-key"] === "string") {
          return loginApiKey({ home, key: flags["api-key"], io });
        }
        return await loginDevice({ client, home, io, sleep, pollLimit: 180 });

      case "logout":
        logout(home);
        io.log("logged out");
        return 0;

      case "consent": {
        const share = flags.share === true ? true : flags["no-share"] === true ? false : undefined;
        return await consent({ home, client, io, share });
      }

      case "clone": {
        // Fetch the server's expected template revision (best-effort — clone must
        // not fail if the catalog is unreachable), then compare it to the freshly
        // cloned repo's HEAD so a stale template surfaces a warning.
        let catalogRevision: string | undefined;
        try {
          catalogRevision = (await client.catalog()).template_revision;
        } catch {
          catalogRevision = undefined;
        }
        const dir = clonedDirName(TEMPLATE_REPO, positionals[0]);
        const code = clone({ git: gitRunner, dir: positionals[0], templateRepo: TEMPLATE_REPO, io });
        if (code === 0 && catalogRevision) {
          const repoRevision = gitRevision(dir, gitCapture);
          if (repoRevision && repoRevision !== catalogRevision) {
            io.log(`warning: template revision ${repoRevision} is stale vs current ${catalogRevision}`);
          }
        }
        return code;
      }

      case "fork": {
        const id = positionals[0];
        if (!id) {
          io.error("usage: arena fork <submission-id>");
          return 1;
        }
        return await withRepo((repoRoot) => fork({ client, id, repoRoot, io }));
      }

      case "lint":
        return await withRepo(async (repoRoot) => (await runLint({ repoRoot, client, io })).code);

      case "submit":
        return await withRepo((repoRoot) => submit({ repoRoot, client, io }));

      case "run": {
        const mode = flags.local === true ? "local" : flags.lightweight === true ? "lightweight" : undefined;
        if (!mode) {
          io.error("usage: arena run --local | --lightweight");
          return 1;
        }
        const tasks = typeof flags.tasks === "string" ? flags.tasks.split(",") : undefined;
        const trials = typeof flags.trials === "string" ? Number(flags.trials) : undefined;
        const outDir = typeof flags.out === "string" ? flags.out : undefined;
        return await withRepo((repoRoot) =>
          runCmd({ mode, repoRoot, client, home, env: process.env, io, spawn: harborSpawn, tasks, trials, outDir }),
        );
      }

      case "list": {
        const q: LeaderboardQuery = {};
        for (const k of ["username", "model", "uses_model", "harness", "harness_version", "variant", "instruction", "agents"] as const) {
          if (typeof flags[k] === "string") (q as Record<string, string>)[k] = flags[k] as string;
        }
        if (flags.order_by === "score" || flags.order_by === "time" || flags.order_by === "cost") q.order_by = flags.order_by;
        if (flags.asc === true) q.asc = true;
        if (typeof flags.limit === "string") q.limit = Number(flags.limit);
        if (typeof flags.offset === "string") q.offset = Number(flags.offset);
        return await list({ client, query: q, io });
      }

      case "show": {
        if (!positionals[0]) {
          io.error("usage: arena show <submission-id>");
          return 1;
        }
        return await show({ client, id: positionals[0], io });
      }

      case "status": {
        if (!positionals[0]) {
          io.error("usage: arena status <submission-id>");
          return 1;
        }
        return await status({ client, id: positionals[0], io });
      }

      case "update": {
        const { installed, skipped } = installSkill({ home, skillBody });
        io.log(`updated arena skill in: ${installed.join(", ") || "(none)"}`);
        if (skipped.length) io.log(`skipped: ${skipped.join(", ")}`);
        io.log("to update the binary, re-run the install script");
        return 0;
      }

      case "_post-install":
        return postInstall({ home, io, interactive: Boolean(process.stdout.isTTY) });

      default:
        io.error(`unknown command: ${cmd}`);
        io.log(HELP);
        return 1;
    }
  } catch (e) {
    if (e instanceof ApiError) {
      io.error(`error: ${e.message}`);
      return 1;
    }
    io.error(`error: ${(e as Error).message}`);
    return 1;
  }
}

if (import.meta.main) {
  const io: Io = { log: (s) => console.log(s), error: (s) => console.error(s) };
  run(process.argv.slice(2), io).then((c) => process.exit(c));
}

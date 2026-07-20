import { installSkill } from "../agents/install";
import type { Io } from "../index";
import skillBody from "../skill/SKILL.md" with { type: "text" };

// Runs after install (invoked by install.sh as `arena _post-install`). Installs the
// global arena skill into every detected coding agent. The consent prompt is only
// shown when interactive (a TTY); non-interactive leaves consent at its default.
export function postInstall(deps: { home: string; io: Io; interactive: boolean }): number {
  const { installed, skipped } = installSkill({ home: deps.home, skillBody });
  if (installed.length) deps.io.log(`installed arena skill into: ${installed.join(", ")}`);
  if (skipped.length) deps.io.log(`skipped (not detected): ${skipped.join(", ")}`);
  if (!deps.interactive) {
    deps.io.log("trace sharing defaults to off; enable later with `arena consent --share`");
  }
  return 0;
}

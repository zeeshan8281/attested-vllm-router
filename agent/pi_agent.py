"""
Harbor agent adapter for the pi coding agent (WP2, spec §6.2).

The one Python component in the system (D19): Harbor loads it in-process via
`--agent-import-path agent.pi_agent:PiAgent`. It stays self-contained — no imports
from `pipeline/`; everything it needs arrives via env set by `runner.ts`:

    OPENROUTER_API_KEY   per-run capped key (inference; injected only in-container)
    PI_VENDOR_TARBALL    host path to the vendored pi npm tarball (D20)
    PI_VENDOR_SHA256     expected sha256 of that tarball (checksum gate, §6.2)
    PI_AGENT_ECHO=1      dry-run: skip the model call, emit a stub transcript
                         (key-free end-to-end plumbing test — WP2 acceptance)
    PI_AGENT_RAW_EVENTS=1 local diagnostic: retain pi's unfiltered JSON events

Forked from badlogic/pi-terminal-bench; the substantive change is D20 compliance:
pi is installed from the vendored tarball only, never fetched from the npm registry.

Compatible with Harbor 0.18.0. The adapter uses its ``install`` / async ``run``
interface rather than the retired ``ExecInput`` command list, while retaining the
vendored-pi checksum gate.
"""

import hashlib
import json
import os
import shlex
from pathlib import Path

from harbor.agents.installed.base import BaseInstalledAgent, with_prompt_template
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext
from harbor.models.trial.paths import EnvironmentPaths

# Inference provider keys forwarded into the task container. The competition only
# uses OPENROUTER_API_KEY; the rest are kept so the adapter also works for local
# ad-hoc runs against other providers.
_PROVIDER_KEYS = (
    "OPENROUTER_API_KEY",
    "ANTHROPIC_OAUTH_TOKEN",
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "GEMINI_API_KEY",
)

_CONTAINER_TARBALL = "/installed-agent/pi.tgz"
_CONTAINER_EVENT_FILTER = "/installed-agent/filter-pi-output.mjs"


class PiAgent(BaseInstalledAgent):
    """Runs pi headless (`pi --print --mode json`) against a Harbor task container."""

    @staticmethod
    def name() -> str:
        return "pi"

    async def install(self, environment: BaseEnvironment) -> None:
        """Upload the vendored pi tarball (checksum-gated) before the install script
        runs, so install.sh can `npm install -g` from it with no registry fetch (D20).

        Fail CLOSED: without a configured PI_VENDOR_TARBALL + PI_VENDOR_SHA256 we
        refuse to proceed rather than install an unverified artifact (SEC C2b)."""
        tarball = os.environ.get("PI_VENDOR_TARBALL")
        if not tarball:
            raise ValueError(
                "PI_VENDOR_TARBALL is not set; refusing to run pi without a "
                "checksum-verified vendored tarball (D20 / SEC C2b fail-closed)."
            )
        expected = self._verify_vendored_pi(tarball)
        await environment.upload_file(
            source_path=Path(tarball),
            target_path=_CONTAINER_TARBALL,
        )
        await environment.upload_file(
            source_path=Path(__file__).parent / "filter-pi-output.mjs",
            target_path=_CONTAINER_EVENT_FILTER,
        )
        # Harbor 0.18 delegates installation to this method rather than rendering a
        # subclass template itself. Render the one checksum value explicitly so the
        # shell has an independent verification gate before npm can read the tarball.
        script = self._install_agent_template_path.read_text().replace(
            "{{ vendor_sha256 }}", expected
        )
        await self.exec_as_root(
            environment,
            command=f"printf %s {shlex.quote(script)} | bash",
        )

    @property
    def _install_agent_template_path(self) -> Path:
        return Path(__file__).parent / "install-pi.sh.j2"

    @staticmethod
    def _verify_vendored_pi(tarball: str) -> str:
        """Verify the vendored tarball against PI_VENDOR_SHA256. Fail CLOSED: a
        missing/blank checksum RAISES rather than skipping the gate (SEC C2b) —
        an unverified tarball must never reach `npm install -g`."""
        expected = (os.environ.get("PI_VENDOR_SHA256") or "").strip()
        if not expected:
            raise ValueError(
                "PI_VENDOR_SHA256 is not set; refusing to install an unverified "
                "vendored pi tarball (D20 / SEC C2b fail-closed). Pin the sha256 "
                "in the eval-runner env / competition.toml."
            )
        actual = hashlib.sha256(Path(tarball).read_bytes()).hexdigest()
        if actual != expected:
            raise ValueError(
                f"vendored pi checksum mismatch: expected {expected}, got {actual}"
            )
        return expected

    @with_prompt_template
    async def run(
        self, instruction: str, environment: BaseEnvironment, context: AgentContext
    ) -> None:
        """Run pi in the task container through Harbor's current async agent API."""
        escaped = shlex.quote(instruction)
        env = {k: value for k in _PROVIDER_KEYS if (value := self._get_env(k))}

        model_args = ""
        if self.model_name:
            provider, model = self._parse_model_name(self.model_name)
            model_args = f"--provider {provider} --model {model}"

        out = EnvironmentPaths.agent_dir
        session = out / "session.jsonl"
        json_out = out / "pi-output.jsonl"

        if os.environ.get("PI_AGENT_ECHO") == "1":
            # Dry run: no model call, no key required. Emit one stub assistant event so
            # populate_context_post_run and the downstream plumbing have real input.
            run = (
                "printf '%s\\n' "
                + shlex.quote(
                    json.dumps(
                        {
                            "type": "message_end",
                            "message": {
                                "role": "assistant",
                                "usage": {"input": 0, "output": 0, "cost": {"total": 0.0}},
                            },
                        }
                    )
                )
                + f" > {json_out}"
            )
        else:
            # Some TerminalBench instructions begin with a hyphen. Pi's CLI parser
            # has no "--" end-of-options separator (it would swallow the prompt and
            # error "Unknown option: --"), and any argv token starting with "-" is
            # rejected as an unknown flag. Feed the instruction on stdin instead:
            # with --print, piped (non-TTY) stdin is read verbatim as the prompt,
            # bypassing argv parsing entirely so leading hyphens are safe.
            pi = f"printf '%s' {escaped} | pi --print --mode json --session {session} {model_args} 2>&1"
            if os.environ.get("PI_AGENT_RAW_EVENTS") == "1":
                # Opt-in local diagnostic only. The raw stream contains cumulative
                # message snapshots and can grow quadratically for long responses.
                run = f"{pi} | tee {json_out}"
            else:
                # Production default: keep the logical session transcript separately
                # and retain only bounded ledger/failure metadata in pi-output.jsonl.
                run = f"{pi} | node {_CONTAINER_EVENT_FILTER} | tee {json_out}"

        # The install script uses nvm because task images do not consistently ship
        # Node. Source it again for this fresh execution shell before invoking pi.
        nvm = 'export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"; [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"; '
        await self.exec_as_agent(
            environment, command=f"mkdir -p {out}", env=env
        )
        # tee must not turn a pi/provider failure into a successful agent step.
        await self.exec_as_agent(
            environment, command=nvm + "set -o pipefail; " + run, env=env
        )

    def _parse_model_name(self, model_name: str) -> tuple[str, str]:
        """Harbor `provider/model` -> pi (provider, model). Split once, so
        `openrouter/z-ai/glm-5.2` -> ('openrouter', 'z-ai/glm-5.2')."""
        if "/" in model_name:
            provider, model = model_name.split("/", 1)
            return provider, model
        return "anthropic", model_name

    def populate_context_post_run(self, context: AgentContext) -> None:
        """Best-effort token/cost from pi's own JSONL. NOTE: the competition scores
        OpenRouter's billed generation records (pipeline/ledger.ts), not this — these
        numbers are only a convenience signal for local iteration."""
        json_out = self.logs_dir / "pi-output.jsonl"
        if not json_out.exists():
            return

        n_in = n_out = n_cache = 0
        cost = 0.0
        with json_out.open() as lines:
            for line in lines:
                line = line.strip()
                if not line:
                    continue
                try:
                    event = json.loads(line)
                except json.JSONDecodeError:
                    continue
                msg = event.get("message", {})
                if event.get("type") == "message_end" and msg.get("role") == "assistant":
                    usage = msg.get("usage", {})
                    n_in += usage.get("input", 0)
                    n_out += usage.get("output", 0)
                    n_cache += usage.get("cacheRead", 0) + usage.get("cacheWrite", 0)
                    cost += usage.get("cost", {}).get("total", 0.0)

        context.n_input_tokens = n_in
        context.n_output_tokens = n_out
        context.n_cache_tokens = n_cache
        context.cost_usd = cost or None

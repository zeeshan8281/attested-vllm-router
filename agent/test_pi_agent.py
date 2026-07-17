"""Offline tests for the pi Harbor adapter (no Docker, no key).

Covers the pure logic: model parsing, run-command shape, provider-key passthrough,
echo/dry-run switch, D20 install-template content, and the checksum gate. The
in-container upload path (setup) needs live Docker + a real vendored tarball and is
validated separately — see README.md.
"""

import asyncio
import json
import subprocess
from pathlib import Path

import pytest

from pi_agent import PiAgent

HERE = Path(__file__).parent


def _agent(tmp_path, model_name=None):
    return PiAgent(logs_dir=tmp_path, model_name=model_name)


def test_name():
    assert PiAgent.name() == "pi"


def test_parse_model_name(tmp_path):
    a = _agent(tmp_path)
    assert a._parse_model_name("openrouter/z-ai/glm-5.2") == ("openrouter", "z-ai/glm-5.2")
    assert a._parse_model_name("openrouter/openai/gpt-oss-120b") == (
        "openrouter",
        "openai/gpt-oss-120b",
    )
    assert a._parse_model_name("glm-5.2") == ("anthropic", "glm-5.2")  # default provider


class _ExecResult:
    return_code = 0
    stdout = ""
    stderr = ""


class _Environment:
    def __init__(self):
        self.calls = []
        self.uploads = []

    async def exec(self, **kwargs):
        self.calls.append(kwargs)
        return _ExecResult()

    async def upload_file(self, **kwargs):
        self.uploads.append(kwargs)


def test_run_command_shape(tmp_path, monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-test")
    monkeypatch.delenv("PI_AGENT_ECHO", raising=False)
    a = _agent(tmp_path, model_name="openrouter/z-ai/glm-5.2")
    env = _Environment()
    asyncio.run(a.run("fix the failing test; be terse", env, None))
    run = env.calls[-1]
    assert "pi --print --mode json" in run["command"]
    assert "--provider openrouter --model z-ai/glm-5.2" in run["command"]
    assert "fix the failing test" in run["command"]  # instruction passed through (quoted)
    assert run["env"].get("OPENROUTER_API_KEY") == "sk-test"
    assert "set -o pipefail" in run["command"]
    assert "/installed-agent/filter-pi-output.mjs" in run["command"]
    assert "| tee /logs/agent/pi-output.jsonl" in run["command"]
    assert "/logs/artifacts/pi-output.jsonl" not in run["command"]


def test_run_feeds_hyphen_prefixed_instruction_on_stdin(tmp_path, monkeypatch):
    # Pi's CLI has no "--" separator and rejects any argv token starting with "-".
    # The instruction must be piped in on stdin so leading hyphens are read as the
    # prompt, not parsed as flags.
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-test")
    monkeypatch.delenv("PI_AGENT_ECHO", raising=False)
    a = _agent(tmp_path, model_name="openrouter/z-ai/glm-5.2")
    env = _Environment()
    asyncio.run(a.run("- You are given a broken model", env, None))
    run = env.calls[-1]["command"]
    # instruction goes to stdin via printf, before pi, and is never an argv token
    assert "printf '%s' '- You are given a broken model' | pi --print" in run
    assert " -- " not in run


def test_echo_mode_needs_no_model_or_key(tmp_path, monkeypatch):
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.setenv("PI_AGENT_ECHO", "1")
    a = _agent(tmp_path, model_name="openrouter/z-ai/glm-5.2")
    env = _Environment()
    asyncio.run(a.run("anything", env, None))
    run = env.calls[-1]["command"]
    assert "pi --print" not in run          # no real agent invocation
    assert "message_end" in run             # emits a stub transcript event
    assert "pi-output.jsonl" in run         # still writes the ledger file plumbing


def test_raw_event_mode_is_explicit_opt_in(tmp_path, monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-test")
    monkeypatch.setenv("PI_AGENT_RAW_EVENTS", "1")
    a = _agent(tmp_path, model_name="openrouter/z-ai/glm-5.2")
    env = _Environment()
    asyncio.run(a.run("anything", env, None))
    run = env.calls[-1]["command"]
    assert "filter-pi-output.mjs" not in run
    assert "| tee /logs/agent/pi-output.jsonl" in run


def test_event_filter_keeps_only_bounded_ledger_and_diagnostics():
    events = [
        json.dumps(
            {
                "type": "message_update",
                "message": {"role": "assistant", "content": "x" * 100_000},
            }
        ),
        json.dumps(
            {
                "type": "message_end",
                "message": {
                    "role": "assistant",
                    "responseId": "gen-1",
                    "provider": "openrouter",
                    "model": "z-ai/glm-5.2",
                    "usage": {"input": 12, "output": 3},
                    "content": "must not be retained",
                },
            }
        ),
        "provider failed before emitting json",
    ]
    result = subprocess.run(
        ["node", str(HERE / "filter-pi-output.mjs")],
        input="\n".join(events) + "\n",
        text=True,
        capture_output=True,
        check=True,
    )
    retained = [json.loads(line) for line in result.stdout.splitlines()]
    assert retained == [
        {
            "type": "message_end",
            "message": {
                "role": "assistant",
                "responseId": "gen-1",
                "provider": "openrouter",
                "model": "z-ai/glm-5.2",
                "usage": {"input": 12, "output": 3},
            },
        },
        {
            "type": "diagnostic",
            "source_type": "non-json",
            "text": "provider failed before emitting json",
            "truncated": False,
        },
    ]


def test_install_template_is_vendored_only():
    tpl = (HERE / "install-pi.sh.j2").read_text()
    assert "npm install -g /installed-agent/pi.tgz" in tpl   # D20: from vendored tarball
    assert "pi-coding-agent" not in tpl                      # no registry fetch of pi
    assert "@latest" not in tpl                              # no floating version
    assert "sha256sum -c" in tpl                             # SEC C2b: shell re-verifies


def test_install_template_verifies_sha256(tmp_path):
    """SEC C2b: the rendered install script must checksum the tarball (fail-closed)
    before npm install — and install() renders the value only after the Python
    checksum gate has accepted it."""
    template = (HERE / "install-pi.sh.j2").read_text()
    assert "{{ vendor_sha256 }}" in template


def test_install_uses_verified_checksum(tmp_path, monkeypatch):
    blob = tmp_path / "pi.tgz"
    blob.write_bytes(b"pretend-tarball")
    import hashlib

    expected = hashlib.sha256(blob.read_bytes()).hexdigest()
    monkeypatch.setenv("PI_VENDOR_TARBALL", str(blob))
    monkeypatch.setenv("PI_VENDOR_SHA256", expected)
    env = _Environment()

    asyncio.run(_agent(tmp_path).install(env))

    assert env.uploads[0]["source_path"] == blob
    assert env.uploads[1]["source_path"].name == "filter-pi-output.mjs"
    assert env.uploads[1]["target_path"] == "/installed-agent/filter-pi-output.mjs"
    assert expected in env.calls[-1]["command"]
    assert "{{ vendor_sha256 }}" not in env.calls[-1]["command"]


def test_checksum_gate(tmp_path, monkeypatch):
    blob = tmp_path / "pi.tgz"
    blob.write_bytes(b"pretend-tarball")
    import hashlib

    good = hashlib.sha256(b"pretend-tarball").hexdigest()

    monkeypatch.setenv("PI_VENDOR_SHA256", good)
    assert PiAgent._verify_vendored_pi(str(blob)) == good

    monkeypatch.setenv("PI_VENDOR_SHA256", "0" * 64)
    with pytest.raises(ValueError, match="checksum mismatch"):
        PiAgent._verify_vendored_pi(str(blob))

    # SEC C2b: fail CLOSED. A missing OR blank checksum must RAISE, never skip —
    # an unverified tarball must never reach `npm install -g`.
    monkeypatch.delenv("PI_VENDOR_SHA256", raising=False)
    with pytest.raises(ValueError, match="PI_VENDOR_SHA256 is not set"):
        PiAgent._verify_vendored_pi(str(blob))

    monkeypatch.setenv("PI_VENDOR_SHA256", "   ")  # blank/whitespace also fails closed
    with pytest.raises(ValueError, match="PI_VENDOR_SHA256 is not set"):
        PiAgent._verify_vendored_pi(str(blob))


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-v"]))

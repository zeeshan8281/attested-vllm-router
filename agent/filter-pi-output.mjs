#!/usr/bin/env node
// Reduce pi's verbose JSON event stream to bounded ledger evidence.
//
// `message_update` events contain the complete assistant message-so-far on every
// token. Retaining them makes output grow quadratically for long responses. The
// logical transcript remains available in pi's `--session` JSONL; this stream is
// only the independently retained metadata needed for OpenRouter reconciliation
// and early-failure diagnostics.
import { createInterface } from "node:readline";

const MAX_DIAGNOSTIC_CHARS = 8192;

function diagnostic(value, sourceType = "non-json") {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return {
    type: "diagnostic",
    source_type: sourceType,
    text: text.slice(0, MAX_DIAGNOSTIC_CHARS),
    truncated: text.length > MAX_DIAGNOSTIC_CHARS,
  };
}

function ledgerEvent(event) {
  if (event?.type !== "message_end" || event?.message?.role !== "assistant") return null;
  const message = event.message;
  return {
    type: "message_end",
    message: {
      role: "assistant",
      ...(typeof message.responseId === "string" ? { responseId: message.responseId } : {}),
      ...(message.provider != null ? { provider: message.provider } : {}),
      ...(message.model != null ? { model: message.model } : {}),
      ...(message.stopReason != null ? { stopReason: message.stopReason } : {}),
      ...(message.timestamp != null ? { timestamp: message.timestamp } : {}),
      ...(message.usage != null ? { usage: message.usage } : {}),
    },
  };
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of lines) {
  if (!line.trim()) continue;
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    process.stdout.write(`${JSON.stringify(diagnostic(line))}\n`);
    continue;
  }

  const retained = ledgerEvent(event);
  if (retained) {
    process.stdout.write(`${JSON.stringify(retained)}\n`);
  } else if (event?.type === "error" || event?.error != null) {
    process.stdout.write(`${JSON.stringify(diagnostic(event.error ?? event, event.type ?? "error"))}\n`);
  }
}

"use client";
import { useState } from "react";
import type { HarnessFile } from "@/lib/arena";

// The actual harness — every file this entry added on top of vanilla pi, rendered inline
// so anyone can read exactly what they did. Click a file to expand its contents.
export default function HarnessFiles({ files }: { files: HarnessFile[] }) {
  const [open, setOpen] = useState<string | null>(files[0]?.path ?? null);
  if (!files.length) return <p className="muted">This entry ships vanilla pi — no added files.</p>;

  return (
    <div className="harness">
      {files.map((f) => (
        <div className="harness__file" key={f.path}>
          <button className="harness__name" onClick={() => setOpen(open === f.path ? null : f.path)}>
            <span className="harness__chev">{open === f.path ? "▾" : "▸"}</span>
            <code>{f.path}</code>
            {f.lang && <span className="harness__lang">{f.lang}</span>}
          </button>
          {open === f.path && <pre className="harness__code">{f.content}</pre>}
        </div>
      ))}
    </div>
  );
}

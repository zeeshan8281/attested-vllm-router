import { usd, type TaskResult } from "@/lib/arena";

// Where the compute went: which allowlisted models the harness routed to, how many
// tasks each handled, and the tokens + billed cost per model.
export default function ModelUsage({ tasks }: { tasks: TaskResult[] }) {
  const withModel = tasks.filter((t) => t.model);
  if (!withModel.length) return null;

  const byModel = new Map<string, { n: number; cost: number; input: number; output: number }>();
  for (const t of withModel) {
    const m = byModel.get(t.model!) ?? { n: 0, cost: 0, input: 0, output: 0 };
    m.n += 1;
    m.cost += t.cost_usd ?? 0;
    m.input += t.input_tokens ?? 0;
    m.output += t.output_tokens ?? 0;
    byModel.set(t.model!, m);
  }
  const rows = [...byModel.entries()].sort((a, b) => b[1].cost - a[1].cost);

  return (
    <table className="usage">
      <thead>
        <tr><th>model</th><th className="num">tasks</th><th className="num">in / out tokens</th><th className="num">billed</th></tr>
      </thead>
      <tbody>
        {rows.map(([model, m]) => (
          <tr key={model}>
            <td><code>{model}</code></td>
            <td className="num">{m.n}</td>
            <td className="num">{fmt(m.input)} / {fmt(m.output)}</td>
            <td className="num metric-strong">{usd(m.cost)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const fmt = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(0)}k` : String(n));

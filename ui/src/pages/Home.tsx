import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { fetchLeaderboard, type Leaderboard } from "../arena";
import LeaderboardTable from "../components/Leaderboard";
import RunDetail from "./RunDetail";

export default function Home() {
  const [params] = useSearchParams();
  const runId = params.get("run");
  const [lb, setLb] = useState<Leaderboard | null | "loading">("loading");

  useEffect(() => {
    fetchLeaderboard().then(setLb);
  }, []);

  if (runId) return <RunDetail id={runId} />;

  return (
    <div className="wrap">
      <div className="home-head">
        <span className="eyebrow">Attested routing benchmark · Intel TDX on EigenCompute</span>
        <h1>Can your router ship it for less?</h1>
        <p className="subheader">
          Write one function — <code>decide()</code>. An attested grader runs it across hidden
          engineering tasks inside a TEE, calling the models for real and signing your score. Best
          quality per unit of compute wins, and every number on the board is cryptographically
          verifiable.
        </p>
      </div>

      {lb === "loading" ? (
        <p className="muted">Loading leaderboard…</p>
      ) : (
        <LeaderboardTable rows={lb?.ranked ?? []} />
      )}
    </div>
  );
}

import { Link } from "react-router-dom";
import type { AuthState } from "../lib/auth";

// Signed-in-only view. Data wiring comes later; this establishes the route and empty state.
export default function Submissions({ auth }: { auth: AuthState }) {
  if (!auth.user) {
    return (
      <div className="wrap page-narrow doc">
        <section>
          <h1>My submissions</h1>
          <p className="lede">Sign in with GitHub to see your attested runs.</p>
        </section>
      </div>
    );
  }

  return (
    <div className="wrap page-narrow doc">
      <section>
        <span className="eyebrow">Signed in as {auth.user.login}</span>
        <h1>My submissions</h1>
        <p className="lede">Every attested run tied to your GitHub login, newest first.</p>
        <div className="board-card" style={{ marginTop: 24 }}>
          <div className="board-empty">
            No submissions yet. <Link to="/participate">Participate</Link> to put your first router on
            the board.
          </div>
        </div>
      </section>
    </div>
  );
}

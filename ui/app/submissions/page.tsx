import Link from "next/link";
import { auth } from "@/auth";

// Signed-in-only view (server-side session). Data wiring comes later; this establishes the
// route + empty state and the signed-in identity.
export default async function Submissions() {
  const session = await auth();
  const user = session?.user as { login?: string; name?: string | null } | undefined;

  if (!user) {
    return (
      <div className="wrap page-narrow doc">
        <section>
          <h1>My submissions</h1>
          <p className="lede">Sign in with GitHub to see your harness runs.</p>
        </section>
      </div>
    );
  }

  return (
    <div className="wrap page-narrow doc">
      <section>
        <span className="eyebrow">Signed in as {user.login ?? user.name}</span>
        <h1>My submissions</h1>
        <p className="lede">Every scored run tied to your GitHub login, newest first.</p>
        <div className="board-card" style={{ marginTop: 24 }}>
          <div className="board-empty">
            No submissions yet. <Link href="/participate">Participate</Link> to put your first harness
            on the board.
          </div>
        </div>
      </section>
    </div>
  );
}

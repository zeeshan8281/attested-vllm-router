// Single source of truth for the docs section — drives the sidebar and prev/next links.
export const DOCS_NAV: { href: string; label: string; blurb: string }[] = [
  { href: "/docs", label: "Overview", blurb: "What Harness Arena is and why the harness is the lever" },
  { href: "/docs/rules", label: "The rules", blurb: "What you can and can't change" },
  { href: "/docs/benchmark", label: "The benchmark", blurb: "Terminal-Bench 2.1 and the bounded scoring protocol" },
  { href: "/docs/models", label: "Models", blurb: "The allowlist, the baseline, and routing" },
  { href: "/docs/scoring", label: "Scoring", blurb: "How billed dollars become a rank" },
  { href: "/docs/pipeline", label: "Submission pipeline", blurb: "arena submit → judge → queue → scored run" },
  { href: "/docs/integrity", label: "Integrity & anti-abuse", blurb: "Why the numbers can be trusted" },
  { href: "/docs/reading", label: "Reading the site", blurb: "Leaderboard, frontier, heatmap, run detail" },
  { href: "/docs/iterate", label: "Iterating locally", blurb: "The fast local loop before you submit" },
  { href: "/docs/referrals", label: "Referrals", blurb: "Invite people, earn iteration budget" },
  { href: "/docs/faq", label: "FAQ", blurb: "Common questions" },
];

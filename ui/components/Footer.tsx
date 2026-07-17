const REPO = "https://github.com/mcclurejt/harness-arena";
const TBENCH = "https://github.com/laude-institute/terminal-bench-2";

export default function Footer() {
  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <img src="/eigen-labs-wordmark.png" alt="Eigen Labs" />
        <span>An Eigen Labs project · harness-efficiency competition · scored on{" "}
          <a href={TBENCH} target="_blank" rel="noreferrer noopener">Terminal-Bench 2.x ↗</a>.
        </span>
        <span className="site-footer__links">
          <a href="/how-it-works">How it works</a>
          <a href="/analytics">Analytics</a>
          <a href={REPO} target="_blank" rel="noreferrer noopener">Source ↗</a>
        </span>
      </div>
    </footer>
  );
}

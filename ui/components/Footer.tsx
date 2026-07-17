const REPO = "https://github.com/mcclurejt/harness-arena";
const TBENCH = "https://github.com/laude-institute/terminal-bench-2";

export default function Footer() {
  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <img src="/eigen-wordmark.svg" alt="Eigen Labs" />
        <span>An EigenCompute project · harness-efficiency competition · scored on{" "}
          <a href={TBENCH} target="_blank" rel="noreferrer noopener">Terminal-Bench 2.x ↗</a>.
        </span>
        <span style={{ marginLeft: "auto" }}>
          <a href={REPO}>Source ↗</a>
        </span>
      </div>
    </footer>
  );
}

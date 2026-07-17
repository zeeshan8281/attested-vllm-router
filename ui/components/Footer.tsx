const REPO = "https://github.com/mcclurejt/harness-arena";

export default function Footer() {
  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <img src="/eigen-wordmark.svg" alt="Eigen Labs" />
        <span>An EigenCompute project · harness-efficiency competition · scored on Terminal-Bench 2.x.</span>
        <span style={{ marginLeft: "auto" }}>
          <a href={REPO}>Source ↗</a>
        </span>
      </div>
    </footer>
  );
}

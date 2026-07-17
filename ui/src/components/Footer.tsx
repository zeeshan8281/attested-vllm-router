const REPO = "https://github.com/mcclurejt/harness-arena";

export default function Footer() {
  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <img src="/eigen-wordmark.svg" alt="Eigen Labs" />
        <span>An EigenCompute project · grader runs in Intel TDX · every score enclave-signed.</span>
        <span style={{ marginLeft: "auto" }}>
          <a href={REPO}>Source ↗</a>
        </span>
      </div>
    </footer>
  );
}

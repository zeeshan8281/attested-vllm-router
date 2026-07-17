// Compact three-step explainer for newcomers — how the competition is scored. Server component;
// no state. Sits at the bottom of the home page so the leaderboard stays up top.
export default function HowItWorks() {
  return (
    <section className="hiw">
      <h2 className="hiw__title">How it works</h2>
      <div className="hiw__steps">
        <div className="hiw__step">
          <span className="hiw__n">1</span>
          <h3>Same agent for everyone</h3>
          <p>Every entry runs a vanilla <code>pi</code> CLI on OpenRouter. The model isn&apos;t the variable — the harness is.</p>
        </div>
        <div className="hiw__step">
          <span className="hiw__n">2</span>
          <h3>Tune the harness</h3>
          <p>Add skills, profiles, config — anything but the model source — to solve the 89 Terminal-Bench tasks your way.</p>
        </div>
        <div className="hiw__step">
          <span className="hiw__n">3</span>
          <h3>Cheapest wins</h3>
          <p>Match the GLM&nbsp;5.2 baseline&apos;s pass count, then the fewest billed OpenRouter dollars takes the top spot.</p>
        </div>
      </div>
    </section>
  );
}

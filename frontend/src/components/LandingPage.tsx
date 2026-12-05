import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowDown, ArrowRight, ArrowUpRight, Check, ChevronDown, CandlestickChart, CirclePause, FileCheck2,
  FlaskConical, Landmark, Menu, Play, Radio, Settings2, ShieldCheck, Users, X,
} from 'lucide-react'
import './LandingPage.css'

const MODES = {
  paper: {
    title: 'Automatic paper copy',
    description: 'Follow a host and simulate eligible new fills with virtual capital. No broker connection is needed for paper copying.',
    destination: 'Your paper record',
    detail: 'Paper copies use a market quote. The simulation excludes fees and funding, so results can differ from live execution.',
    icon: FlaskConical,
  },
  live: {
    title: 'Automatic live copy',
    description: 'Connect your own Delta account, choose Live and enable automatic copying for a host. Eligible new fills can then submit real orders.',
    destination: 'Your Delta account',
    detail: 'Real capital is at risk. Orders may fill partially, expire or fail; your execution and returns can differ from the host.',
    icon: Landmark,
  },
}

const CONTROLS = [
  { icon: Settings2, title: 'Set your order size', body: 'Choose contracts per copied fill and a daily order limit for each host.' },
  { icon: ShieldCheck, title: 'Bound the entry price', body: 'Live copy orders use your slippage tolerance to set a limit price. A fill is not guaranteed.' },
  { icon: CirclePause, title: 'Pause new copies', body: 'Pause copying and skip pending signals. Existing orders and positions still need your attention.' },
  { icon: FileCheck2, title: 'Review each outcome', body: 'See copy status and broker-confirmed fills. An order submission is not the same as an execution.' },
]

const FAQS = [
  { question: 'Does following a host automatically place trades?', answer: 'No. Following and copying are separate. Start paper copy or enable copying in your subscriber desk, then choose manual approval or automatic mode. Live copying also requires your own connected Delta account and an explicit Live setting.' },
  { question: 'What does broker verification tell me?', answer: 'It indicates that a host has connected a broker account. It is not an independent audit, an endorsement of the host, or proof that every displayed metric is broker-derived. Check the source, available history and update time of each record.' },
  { question: 'Can I approve copies individually?', answer: 'Yes. Choose manual mode to review and approve eligible new host fills. Automatic mode processes eligible new fills under your saved settings without asking you to approve each one.' },
  { question: 'Will paper and live results match?', answer: "No. Paper copying simulates execution using a market quote. Live copying depends on liquidity, fees, latency and broker execution. Neither paper results nor a host's past performance guarantees future returns." },
  { question: 'Can I purchase a subscription now?', answer: 'No. The $99 monthly and $999 annual prices are proposed plans. Checkout is not available here, and creating an account does not purchase a plan. Final availability, features and billing terms will be confirmed before purchase.' },
]

const sampleCloses = [27, 32, 29, 37, 42, 39, 48, 46, 44, 50, 60, 57, 51, 54, 48, 43, 52, 55, 51, 63, 66, 74, 71, 78]

function WorkspacePreview() {
  const [mode, setMode] = useState<'paper' | 'live'>('paper')
  const [result, setResult] = useState(false)
  const changeMode = (next: typeof mode) => {
    setMode(next)
    setResult(false)
  }

  return (
    <div className="th-demo-frame">
      <figure className="th-preview" aria-label="Interactive copy trading demo">
        <figcaption>
          <span><CandlestickChart aria-hidden="true" /> Copy trading demo</span>
          <small>Sample data</small>
        </figcaption>
        <div className="th-preview-market">
          <div><strong>BTCUSD</strong><small>Bitcoin perpetual</small></div>
          <div className="th-demo-switch" role="group" aria-label="Preview copy mode">
            <button type="button" aria-pressed={mode === 'paper'} onClick={() => changeMode('paper')}>Paper</button>
            <button type="button" aria-pressed={mode === 'live'} onClick={() => changeMode('live')}>Live</button>
          </div>
        </div>
        <div className="th-preview-chart" aria-hidden="true">
          {sampleCloses.map((close, index) => {
            const open = sampleCloses[index - 1] ?? 24
            return <div className="th-preview-candle" key={index} data-down={close < open}>
              <i style={{ bottom: `${Math.min(open, close) - 5}%`, height: `${Math.abs(close - open) + 11}%` }} />
              <b style={{ bottom: `${Math.min(open, close)}%`, height: `${Math.max(2, Math.abs(close - open))}%` }} />
            </div>
          })}
          {result && <span className="th-demo-fill-marker" />}
        </div>
        <div className="th-preview-time" aria-hidden="true"><span>09:00</span><span>10:30</span><span>12:00</span><span>13:30</span><span>15:00</span></div>
        <div className="th-preview-flow">
          <div className="th-demo-outcome" aria-live="polite">
            <strong>{result ? mode === 'paper' ? 'Paper copy recorded' : 'Limit order previewed' : mode === 'paper' ? 'Host fill → paper copy' : 'Host fill → Delta order'}</strong>
            <small>{result ? mode === 'paper' ? 'Virtual capital used in this example' : 'A live order may fill, partially fill or expire' : 'Try a sample fill. No real order is sent.'}</small>
          </div>
          <button className="th-demo-run" type="button" onClick={() => setResult(value => !value)}>
            {result ? <Check aria-hidden="true" /> : <Play aria-hidden="true" />}
            {result ? 'Reset' : 'Run demo'}
          </button>
        </div>
      </figure>
      <Link className="th-demo-link" to="/markets">Open markets <ArrowUpRight aria-hidden="true" /></Link>
    </div>
  )
}

export default function LandingPage() {
  const [mode, setMode] = useState<'paper' | 'live'>('paper')
  const [menuOpen, setMenuOpen] = useState(false)
  const selectedMode = MODES[mode]
  const ModeIcon = selectedMode.icon

  return (
    <div className="landing-page th-landing">
      <a className="th-skip" href="#landing-main">Skip to content</a>
      <header className="th-header">
        <nav className="th-container th-nav" aria-label="Main navigation" onKeyDown={(event) => {
          if (event.key === 'Escape') {
            setMenuOpen(false)
            event.currentTarget.querySelector<HTMLButtonElement>('.th-menu-toggle')?.focus()
          }
        }}>
          <Link className="th-brand" to="/" aria-label="PaisaKo home">
            <img src="/brand/paisako-wordmark.webp" alt="PaisaKo" width="760" height="201" />
          </Link>
          <div className="th-nav-links">
            <a href="#platform">Platform</a>
            <a href="#pricing">Pricing</a>
            <a href="#risk">Risk</a>
            <Link to="/discover">App</Link>
          </div>
          <div className="th-nav-actions">
            <Link className="th-desktop-login" to="/dashboard?mode=login">Log in</Link>
            <Link className="th-button th-button-primary th-signup" to="/dashboard?role=subscriber">Sign up <ArrowRight aria-hidden="true" /></Link>
            <button className="th-menu-toggle" type="button" aria-label={menuOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={menuOpen} aria-controls="landing-mobile-nav" onClick={() => setMenuOpen(!menuOpen)}>
              {menuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
            </button>
          </div>
          <div className="th-mobile-nav" id="landing-mobile-nav" hidden={!menuOpen} onClick={() => setMenuOpen(false)}>
            <a href="#platform">Platform</a>
            <a href="#pricing">Pricing</a>
            <a href="#risk">Risk</a>
            <Link to="/discover">App</Link>
            <Link to="/dashboard?mode=login">Log in</Link>
            <Link to="/dashboard?role=host">Host login</Link>
          </div>
        </nav>
      </header>

      <main id="landing-main" tabIndex={-1}>
        <section className="th-hero" aria-labelledby="landing-title">
          <div className="th-container th-hero-layout">
            <div className="th-hero-copy">
              <p className="th-eyebrow">Copy trading with PaisaKo</p>
              <h1 id="landing-title">Their trade.<br /><span>Your call.</span></h1>
              <p className="th-hero-description">Find traders whose approach you understand. Practise copying their trades on paper, then decide what to copy in your own Delta account.</p>
              <div className="th-actions">
                <Link className="th-button th-button-primary" to="/discover">Explore hosts <ArrowRight aria-hidden="true" /></Link>
                <a className="th-button th-button-secondary" href="#platform">How copying works <ArrowDown aria-hidden="true" /></a>
              </div>
            </div>
            <WorkspacePreview />
          </div>
        </section>

        <div className="th-principles">
          <div className="th-container th-principles-grid">
            <p><Users aria-hidden="true" /><span>Find a host<small>Explore broker-connected traders</small></span></p>
            <p><FlaskConical aria-hidden="true" /><span>Practise on paper<small>Follow fills with virtual capital</small></span></p>
            <p><Settings2 aria-hidden="true" /><span>Set your rules<small>Choose sizing, limits and approvals</small></span></p>
          </div>
        </div>

        <section className="th-section th-container" id="platform" aria-labelledby="platform-title">
          <div className="th-section-heading">
            <h2 id="platform-title">One host. Two ways to copy.</h2>
            <p>Start with simulation. Enable live copying when you choose, with separate settings for each host.</p>
          </div>
          <fieldset className="th-mode-switch">
            <legend className="th-sr-only">Explore how each copy mode works</legend>
            {(['paper', 'live'] as const).map((value) => {
              const Icon = MODES[value].icon
              return (
                <label key={value}>
                  <input type="radio" name="landing-copy-mode" value={value} checked={mode === value} onChange={() => setMode(value)} aria-controls="landing-mode-explanation" />
                  <span><Icon aria-hidden="true" />{value === 'paper' ? 'Paper copy' : 'Live copy'}</span>
                </label>
              )
            })}
          </fieldset>
          <div id="landing-mode-explanation" className={`th-mode-content th-mode-${mode}`} aria-live="polite" aria-atomic="true">
            <div className="th-mode-intro">
              <h3>{selectedMode.title}</h3>
              <p>{selectedMode.description}</p>
            </div>
            <ol className="th-copy-flow" aria-label={`${mode === 'paper' ? 'Paper' : 'Live'} automatic copy workflow`}>
              <li><Users aria-hidden="true" /><div><h4>Host fill</h4><p>A new eligible trade from a followed host.</p></div><ArrowRight className="th-flow-arrow" aria-hidden="true" /></li>
              <li><Settings2 aria-hidden="true" /><div><h4>Your copy settings</h4><p>Automatic mode, quantity and daily order limit.</p></div><ArrowRight className="th-flow-arrow" aria-hidden="true" /></li>
              <li><ModeIcon aria-hidden="true" /><div><h4>{selectedMode.destination}</h4><p>{mode === 'paper' ? 'A simulated copy, with no real order.' : 'A real limit order, subject to broker execution.'}</p></div></li>
            </ol>
            <p className="th-mode-note">{selectedMode.detail}</p>
          </div>
          <div className="th-platform-footer">
            <p>Prefer to review each trade? Manual approval is available in both modes.</p>
            <Link className="th-text-link" to="/paper-copy">Open paper copy <ArrowRight aria-hidden="true" /></Link>
          </div>
        </section>

        <section className="th-trust th-section" aria-labelledby="trust-title">
          <div className="th-container">
            <div className="th-section-heading">
              <p className="th-eyebrow">Trust starts with the source</p>
              <h2 id="trust-title">A connected broker.<br />A record you can question.</h2>
              <p>Broker-backed host activity gives you context for a decision. A verification badge alone does not establish trading skill.</p>
            </div>
            <dl className="th-evidence">
              <div><dt><Landmark aria-hidden="true" />Broker connection</dt><dd>Host verification reflects a linked broker account. It is not an independent performance audit.</dd></div>
              <div><dt><FileCheck2 aria-hidden="true" />Record source</dt><dd>Check whether results come from broker activity, paper trades or backtests. These are different kinds of evidence.</dd></div>
              <div><dt><Radio aria-hidden="true" />History and freshness</dt><dd>Review the available history and last update. Missing or stale records leave gaps in what you can assess.</dd></div>
            </dl>
            <Link className="th-text-link" to="/discover">Review host profiles <ArrowRight aria-hidden="true" /></Link>
          </div>
        </section>

        <section className="th-section th-container" id="risk" aria-labelledby="risk-title">
          <div className="th-section-heading">
            <h2 id="risk-title">Automation with decisions you own.</h2>
            <p>Set how new trades are copied. These controls manage order behavior; they cannot eliminate trading losses.</p>
          </div>
          <div className="th-controls">
            {CONTROLS.map(({ icon: Icon, title, body }) => (
              <article key={title}><Icon aria-hidden="true" /><h3>{title}</h3><p>{body}</p></article>
            ))}
          </div>
          <p className="th-risk-note">Live copying can lose capital. Pausing copies does not close open positions or cancel orders already sent to your broker.</p>
        </section>

        <section className="th-pricing th-section" id="pricing" aria-labelledby="pricing-title">
          <div className="th-container">
            <div className="th-section-heading">
              <h2 id="pricing-title">Planned subscription pricing.</h2>
              <p>Two proposed billing options. Checkout is not available yet, and signing up does not purchase a subscription.</p>
            </div>
            <div className="th-plans">
              <article className="th-plan">
                <div className="th-plan-heading"><h3>Monthly Desk</h3><span>Planned</span></div>
                <p className="th-price">$99<span>USD / month</span></p>
                <p>A proposed monthly subscription for your trading workspace.</p>
                <p className="th-plan-term"><Check aria-hidden="true" />Monthly billing proposed</p>
              </article>
              <article className="th-plan">
                <div className="th-plan-heading"><h3>Annual Desk</h3><span>Planned</span></div>
                <p className="th-price">$999<span>USD / year</span></p>
                <p>A proposed annual subscription for the same workspace.</p>
                <p className="th-plan-term"><Check aria-hidden="true" />Annual billing proposed</p>
              </article>
            </div>
            <p className="th-pricing-note">Final features, availability and billing terms will be confirmed before purchase. Subscription prices do not represent trading capital or expected returns.</p>
            <Link className="th-text-link" to="/dashboard?role=subscriber">Create an account <ArrowRight aria-hidden="true" /></Link>
          </div>
        </section>

        <section className="th-section th-container th-faq" aria-labelledby="faq-title">
          <h2 id="faq-title">Before you start.</h2>
          <div className="th-faq-list">
            {FAQS.map(({ question, answer }) => (
              <details key={question}><summary>{question}<ChevronDown aria-hidden="true" /></summary><p>{answer}</p></details>
            ))}
          </div>
        </section>

        <section className="th-host-band" aria-labelledby="host-title">
          <div className="th-container">
            <div><h2 id="host-title">Bring your trading record.</h2><p>Connect your broker as a host and let followers assess your activity.</p></div>
            <Link className="th-button th-button-secondary" to="/dashboard?role=host">Host login <ArrowRight aria-hidden="true" /></Link>
          </div>
        </section>
      </main>

      <footer className="th-footer th-container">
        <Link className="th-brand" to="/"><img src="/brand/paisako-wordmark.webp" alt="PaisaKo" width="760" height="201" /></Link>
        <div><p>Trading involves risk, including loss of capital. Use broker and market data responsibly.</p><p>Past performance and simulated results do not guarantee future returns.</p></div>
        <a href="#landing-title">Back to top</a>
      </footer>
    </div>
  )
}

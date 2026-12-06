import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, ArrowUpRight, BadgeCheck, Check, ChevronDown, FlaskConical, Landmark, Menu, SlidersHorizontal, TriangleAlert, X } from 'lucide-react'
import './LandingPage.css'
import BrandLogo from './BrandLogo'
import { getDiscoverTraders } from '../api/social'
import { Avatar, Sparkline } from './ui'
import CopyRelay from './landing/CopyRelay'
import Journey from './landing/Journey'
import RecordAnatomy from './landing/RecordAnatomy'
import ControlsBento from './landing/ControlsBento'
import Reveal from './landing/Reveal'
import { SAMPLE_HOSTS, pct, pickFeatured, toHostSummary, type HostSummary } from './landing/hosts'

const NAV = [
  { href: '#platform', label: 'How it works' },
  { href: '#records', label: 'Records' },
  { href: '#risk', label: 'Controls' },
  { href: '#pricing', label: 'Pricing' },
]

const FACTS = [
  { icon: FlaskConical, title: 'Paper copy needs no broker', body: 'Follow a host with virtual capital from day one.' },
  { icon: Landmark, title: 'Live orders stay in your account', body: 'Copies go to your own Delta account, never a pooled one.' },
  { icon: SlidersHorizontal, title: 'Rules are set per host', body: 'Size, limits and approval mode for each trader you copy.' },
]

const MODES = [
  {
    key: 'paper',
    title: 'Paper copy',
    lead: 'Simulated fills with virtual capital.',
    points: ['No broker connection needed', 'Priced at a market quote when the host fills', 'Fees and funding are not included'],
  },
  {
    key: 'live',
    title: 'Live copy',
    lead: 'Real orders in your own Delta account.',
    points: ['You switch each host to Live yourself', 'Limit orders bounded by your price tolerance', 'Orders can fill partly, expire or fail'],
  },
]

const FAQS = [
  { question: 'Does following a host place trades automatically?', answer: 'No. Following and copying are separate. Start paper copy or enable copying in your desk, then choose manual approval or automatic mode. Live copying also needs your own connected Delta account and an explicit Live setting.' },
  { question: 'What does broker verification tell me?', answer: 'That a host has connected a broker account. It is not an independent audit, an endorsement, or proof that every number shown is broker-derived. Check the source, history and update time of each record.' },
  { question: 'Can I approve copies one by one?', answer: 'Yes. Manual mode asks you to approve each eligible new fill. Automatic mode processes new fills under your saved settings without asking each time.' },
  { question: 'Will paper and live results match?', answer: "No. Paper copying simulates execution at a market quote. Live copying depends on liquidity, fees, latency and broker execution. Neither paper results nor a host's past performance guarantees future returns." },
  { question: 'Can I buy a subscription now?', answer: 'Not yet. The $99 monthly and $999 annual prices are proposed. Checkout is not available, and creating an account does not purchase a plan. Final features and billing terms will be confirmed before purchase.' },
]

const primary = 'inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-brand px-6 text-sm font-semibold text-white shadow-brand transition hover:bg-brand-strong active:scale-[0.98]'
const secondary = 'inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-white px-6 text-sm font-semibold text-ink shadow-card ring-1 ring-line transition hover:ring-line-strong active:scale-[0.98]'
const container = 'mx-auto w-full max-w-6xl px-5 sm:px-8'
const eyebrow = 'text-xs font-semibold uppercase tracking-[0.14em] text-brand'
const h2 = '[text-wrap:balance] text-3xl font-semibold leading-[1.1] tracking-[-0.03em] text-ink md:text-[42px]'

function useHosts() {
  const [hosts, setHosts] = useState<HostSummary[]>([])
  useEffect(() => {
    let alive = true
    getDiscoverTraders({ sort: 'return30d' })
      .then((data) => { if (alive) setHosts(data.traders.map(toHostSummary)) })
      .catch(() => {})
    return () => { alive = false }
  }, [])
  return hosts
}

function HostTile({ host }: { host: HostSummary }) {
  return (
    <Link
      to={`/trader/${host.handle}`}
      className="group flex w-72 shrink-0 snap-start flex-col rounded-card border border-white bg-card p-5 shadow-card ring-1 ring-line/50 transition hover:-translate-y-0.5 hover:shadow-lift md:w-auto"
    >
      <div className="flex items-center gap-3">
        <Avatar name={host.name} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate font-semibold text-ink">
            {host.name}
            {host.verified && <BadgeCheck size={15} className="shrink-0 text-brand" aria-label="Broker verified" />}
          </p>
          <p className="truncate text-xs text-ink-muted">{host.style}</p>
        </div>
        <ArrowUpRight size={18} className="text-ink-subtle transition group-hover:text-brand" aria-hidden />
      </div>
      <div className="mt-5 flex items-end justify-between gap-3">
        {host.winRate != null && host.trades ? (
          <div>
            <p className="text-2xl font-semibold tabular-nums text-ink">{pct(host.winRate, 0)}</p>
            <p className="text-xs text-ink-muted">win rate over {Math.round(host.trades)} trades</p>
          </div>
        ) : (
          <div>
            <p className="text-base font-semibold text-ink-muted">No trades recorded yet</p>
            <p className="text-xs text-ink-subtle">Follow to see their first fills</p>
          </div>
        )}
        {host.equity.length > 1 && <Sparkline data={host.equity} width={96} height={36} />}
      </div>
      <p className="mt-4 border-t border-line pt-3 text-xs text-ink-muted">
        {host.followers} follower{host.followers === 1 ? '' : 's'}
        <span className={`ml-2 ${host.freshness === 'FRESH' ? 'text-profit' : 'text-warn'}`}>{host.freshness === 'FRESH' ? 'Fresh record' : 'Stale record'}</span>
      </p>
    </Link>
  )
}

export default function LandingPage() {
  const [menuOpen, setMenuOpen] = useState(false)
  const hosts = useHosts()
  const featured = pickFeatured(hosts)
  const journeyHosts = hosts.length ? hosts : SAMPLE_HOSTS

  return (
    <div className="min-h-[100dvh] font-ui text-ink antialiased">
      <a className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:text-brand focus:shadow-card" href="#landing-main">Skip to content</a>

      <header className="sticky top-0 z-40 px-3 pt-3">
        <nav
          className={`${container} relative flex h-16 items-center justify-between gap-6 rounded-full border border-white bg-white/80 !px-3 shadow-card ring-1 ring-line/50 backdrop-blur-xl sm:!px-4`}
          aria-label="Main navigation"
          onKeyDown={(event) => { if (event.key === 'Escape') setMenuOpen(false) }}
        >
          <Link to="/" aria-label="PaisaKo home" className="pl-2"><BrandLogo /></Link>
          <div className="hidden items-center gap-1 md:flex">
            {NAV.map((item) => (
              <a key={item.href} href={item.href} className="rounded-full px-3.5 py-2 text-sm font-medium text-ink-muted transition hover:bg-canvas hover:text-ink">{item.label}</a>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Link to="/dashboard?mode=login" className="hidden rounded-full px-4 py-2 text-sm font-medium text-ink-muted hover:text-ink sm:inline-flex">Log in</Link>
            <Link to="/dashboard?role=subscriber" className="inline-flex h-10 items-center gap-1.5 rounded-full bg-brand px-4 text-sm font-semibold text-white shadow-brand transition hover:bg-brand-strong active:scale-[0.98]">
              Sign up <ArrowRight size={15} aria-hidden />
            </Link>
            <button
              type="button"
              className="flex h-10 w-10 items-center justify-center rounded-full text-ink ring-1 ring-line md:hidden"
              aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
              aria-expanded={menuOpen}
              aria-controls="landing-mobile-nav"
              onClick={() => setMenuOpen(!menuOpen)}
            >
              {menuOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
          <div
            id="landing-mobile-nav"
            onClick={() => setMenuOpen(false)}
            className={`absolute inset-x-0 top-[calc(100%+8px)] grid-cols-2 gap-1 rounded-3xl border border-white bg-white p-3 shadow-lift ring-1 ring-line/50 md:hidden ${menuOpen ? 'grid' : 'hidden'}`}
          >
            {NAV.map((item) => <a key={item.href} href={item.href} className="rounded-xl px-3 py-2.5 text-sm font-medium text-ink">{item.label}</a>)}
            <Link to="/dashboard?mode=login" className="rounded-xl px-3 py-2.5 text-sm font-medium text-ink">Log in</Link>
            <Link to="/dashboard?role=host" className="rounded-xl px-3 py-2.5 text-sm font-medium text-ink">Host login</Link>
          </div>
        </nav>
      </header>

      <main id="landing-main" tabIndex={-1} className="outline-none">
        <section className={`${container} grid items-center gap-12 pb-16 pt-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-16 lg:pb-24 lg:pt-20`} aria-labelledby="landing-title">
          <div className="lp-rise">
            <h1 id="landing-title" className="max-w-[13ch] text-[44px] font-semibold leading-[1.04] tracking-[-0.04em] text-ink sm:text-6xl lg:text-[68px]">
              Copy traders you can <span className="text-brand">check first.</span>
            </h1>
            <p className="mt-6 max-w-[44ch] text-lg leading-relaxed text-ink-muted">
              Study a host's record, practise copying on paper, then choose what reaches your own Delta account.
            </p>
            <div className="mt-9 flex flex-wrap gap-3">
              <Link to="/discover" className={primary}>Explore traders <ArrowRight size={16} aria-hidden /></Link>
              <a href="#platform" className={secondary}>How it works</a>
            </div>
          </div>
          <div className="lp-rise [animation-delay:120ms]">
            <CopyRelay host={featured} />
          </div>
        </section>

        <section className={container} aria-label="Key facts">
          <div className="grid gap-px overflow-hidden rounded-card bg-line/70 shadow-card ring-1 ring-line/50 md:grid-cols-3">
            {FACTS.map(({ icon: Icon, title, body }, index) => (
              <Reveal key={title} delay={index * 70} className="flex gap-4 bg-white/95 p-6">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand"><Icon size={18} /></span>
                <div>
                  <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
                  <p className="mt-1 text-sm leading-relaxed text-ink-muted">{body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </section>

        <section id="platform" className={`${container} scroll-mt-28 py-20 lg:py-28`} aria-labelledby="platform-title">
          <Reveal className="mb-10 max-w-3xl">
            <p className={eyebrow}>How copying works</p>
            <h2 id="platform-title" className={`${h2} mt-3`}>From first look to live order.</h2>
            <p className="mt-4 max-w-[60ch] text-ink-muted">Nothing is copied until you say so. Try each step below.</p>
          </Reveal>
          <Journey hosts={journeyHosts} />
        </section>

        <section className={`${container} pb-20 lg:pb-28`} aria-labelledby="modes-title">
          <Reveal className="mb-10 max-w-3xl">
            <h2 id="modes-title" className={h2}>One host, two ways to copy.</h2>
            <p className="mt-4 max-w-[60ch] text-ink-muted">Start with simulation. Each host you follow can stay on paper or move to live, separately.</p>
          </Reveal>
          <div className="grid gap-4 md:grid-cols-2">
            {MODES.map((mode, index) => {
              const live = mode.key === 'live'
              return (
                <Reveal
                  key={mode.key}
                  delay={index * 90}
                  className={`relative overflow-hidden rounded-card p-7 shadow-card sm:p-9 ${live ? 'bg-[#111A2E] text-white' : 'border border-white bg-tint-blue ring-1 ring-line/50'}`}
                >
                  {live && <div className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-brand/30 blur-3xl" aria-hidden />}
                  <div className="relative">
                    <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${live ? 'bg-live/20 text-[#FF8A80]' : 'bg-white text-paper ring-1 ring-line'}`}>
                      {live ? <TriangleAlert size={13} /> : <FlaskConical size={13} />}
                      {live ? 'Real money' : 'Simulated'}
                    </span>
                    <h3 className="mt-5 text-2xl font-semibold tracking-[-0.02em]">{mode.title}</h3>
                    <p className={`mt-1.5 ${live ? 'text-white/70' : 'text-ink-muted'}`}>{mode.lead}</p>
                    <ul className="mt-6 space-y-3">
                      {mode.points.map((point) => (
                        <li key={point} className="flex items-start gap-3 text-sm">
                          <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${live ? 'bg-white/10 text-white' : 'bg-brand text-white'}`}><Check size={12} /></span>
                          <span className={live ? 'text-white/85' : 'text-ink'}>{point}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </Reveal>
              )
            })}
          </div>
          <p className="mt-5 text-sm text-ink-muted">Prefer to review each trade? Manual approval works in both modes.</p>
        </section>

        <section id="records" className="scroll-mt-28 border-y border-white/80 bg-white/55 py-20 backdrop-blur-sm lg:py-28" aria-labelledby="records-title">
          <div className={container}>
            <Reveal className="mx-auto mb-14 max-w-2xl text-center">
              <h2 id="records-title" className={h2}>How to read a trader's record.</h2>
              <p className="mx-auto mt-4 max-w-[58ch] text-ink-muted">Four things to check on every profile before you copy anyone.</p>
            </Reveal>
            <RecordAnatomy host={featured} />
          </div>
        </section>

        <section id="risk" className={`${container} scroll-mt-28 py-20 lg:py-28`} aria-labelledby="risk-title">
          <Reveal className="mb-10 max-w-3xl">
            <p className={eyebrow}>Your controls</p>
            <h2 id="risk-title" className={`${h2} mt-3`}>Automation, with decisions you own.</h2>
            <p className="mt-4 max-w-[60ch] text-ink-muted">These controls shape how orders are placed. They cannot remove the risk of loss.</p>
          </Reveal>
          <ControlsBento />
          <p className="mt-6 flex items-start gap-2.5 rounded-2xl bg-warn-soft px-4 py-3 text-sm text-warn">
            <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
            Live copying can lose capital. Pausing does not close open positions or cancel orders already sent to your broker.
          </p>
        </section>

        {hosts.length > 0 && (
          <section className="pb-20 lg:pb-28" aria-labelledby="hosts-title">
            <div className={`${container} mb-8 flex flex-wrap items-end justify-between gap-4`}>
              <Reveal>
                <h2 id="hosts-title" className={h2}>Hosts you can study today.</h2>
                <p className="mt-3 text-ink-muted">Live profiles from PaisaKo, with their record status.</p>
              </Reveal>
              <Link to="/discover" className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand hover:underline">Explore traders <ArrowRight size={15} /></Link>
            </div>
            <div className={`${container} flex snap-x gap-4 overflow-x-auto pb-4 md:grid md:grid-cols-3 md:overflow-visible`}>
              {hosts.slice(0, 3).map((host) => <HostTile key={host.handle} host={host} />)}
            </div>
          </section>
        )}

        <section id="pricing" className={`${container} scroll-mt-28 pb-20 lg:pb-28`} aria-labelledby="pricing-title">
          <Reveal className="mx-auto mb-10 max-w-2xl text-center">
            <h2 id="pricing-title" className={h2}>Planned pricing.</h2>
            <p className="mx-auto mt-4 max-w-[56ch] text-ink-muted">Two proposed plans. Checkout is not open yet, and signing up does not buy a subscription.</p>
          </Reveal>
          <div className="mx-auto grid max-w-3xl gap-4 md:grid-cols-2">
            <Reveal className="rounded-card border border-white bg-card p-8 shadow-card ring-1 ring-line/50">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-ink">Monthly Desk</h3>
                <span className="rounded-full bg-canvas px-2.5 py-1 text-xs font-medium text-ink-muted ring-1 ring-line">Planned</span>
              </div>
              <p className="mt-6 flex items-baseline gap-2"><span className="text-5xl font-semibold tracking-[-0.03em] tabular-nums text-ink">$99</span><span className="text-sm text-ink-muted">USD a month</span></p>
              <p className="mt-4 text-sm text-ink-muted">Your full copy trading workspace, billed monthly.</p>
            </Reveal>
            <Reveal delay={90} className="relative rounded-card bg-[linear-gradient(150deg,#2F7BF5,#1C62D8)] p-8 text-white shadow-brand">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">Annual Desk</h3>
                <span className="rounded-full bg-white/15 px-2.5 py-1 text-xs font-medium ring-1 ring-white/25">Planned</span>
              </div>
              <p className="mt-6 flex items-baseline gap-2"><span className="text-5xl font-semibold tracking-[-0.03em] tabular-nums">$999</span><span className="text-sm text-white/75">USD a year</span></p>
              <p className="mt-4 text-sm text-white/80">The same workspace, $189 less than twelve monthly payments.</p>
            </Reveal>
          </div>
          <p className="mx-auto mt-6 max-w-2xl text-center text-xs leading-relaxed text-ink-muted">Final features, availability and billing terms will be confirmed before purchase. Subscription prices are not trading capital or expected returns.</p>
        </section>

        <section className={`${container} grid gap-10 pb-20 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:pb-28`} aria-labelledby="faq-title">
          <Reveal>
            <p className={eyebrow}>Questions</p>
            <h2 id="faq-title" className={`${h2} mt-3`}>Before you start.</h2>
            <p className="mt-4 max-w-[40ch] text-ink-muted">You can browse every host without an account.</p>
          </Reveal>
          <div className="space-y-3">
            {FAQS.map(({ question, answer }) => (
              <details key={question} className="group rounded-2xl border border-white bg-white/80 px-5 shadow-card ring-1 ring-line/50 open:bg-white">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-[15px] font-semibold text-ink [&::-webkit-details-marker]:hidden">
                  {question}
                  <ChevronDown size={18} className="shrink-0 text-ink-subtle transition group-open:rotate-180" aria-hidden />
                </summary>
                <p className="pb-5 text-sm leading-relaxed text-ink-muted">{answer}</p>
              </details>
            ))}
          </div>
        </section>

        <section className={`${container} pb-16`} aria-labelledby="cta-title">
          <Reveal className="relative grid overflow-hidden rounded-[32px] border border-white bg-hero shadow-lift md:grid-cols-2">
            <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-white/60 blur-3xl" aria-hidden />
            <div className="relative p-8 sm:p-12">
              <h2 id="cta-title" className="text-3xl font-semibold tracking-[-0.03em] text-ink">Start on paper today.</h2>
              <p className="mt-3 max-w-[38ch] text-ink-muted">Pick a host, copy with virtual capital and learn how they trade before risking anything.</p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Link to="/discover" className={primary}>Explore traders <ArrowRight size={16} aria-hidden /></Link>
                <Link to="/dashboard?role=subscriber" className={secondary}>Sign up</Link>
              </div>
            </div>
            <div className="relative border-t border-white/70 bg-white/40 p-8 backdrop-blur sm:p-12 md:border-l md:border-t-0">
              <h2 className="text-xl font-semibold tracking-[-0.02em] text-ink">Trade well? Bring your record.</h2>
              <p className="mt-3 max-w-[38ch] text-sm text-ink-muted">Connect your broker as a host so followers can study your activity.</p>
              <Link to="/dashboard?role=host" className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-brand hover:underline">Host login <ArrowRight size={15} /></Link>
            </div>
          </Reveal>
        </section>
      </main>

      <footer className={`${container} flex flex-col gap-6 border-t border-line py-10 md:flex-row md:items-start md:justify-between`}>
        <div className="max-w-md">
          <Link to="/" aria-label="PaisaKo home"><BrandLogo /></Link>
          <p className="mt-4 text-xs leading-relaxed text-ink-muted">Trading involves risk, including loss of capital. Past performance and simulated results do not guarantee future returns.</p>
        </div>
        <nav className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-muted" aria-label="Footer">
          <Link to="/discover" className="hover:text-ink">Traders</Link>
          <Link to="/markets" className="hover:text-ink">Markets</Link>
          <Link to="/dashboard?role=host" className="hover:text-ink">Host login</Link>
          <a href="#landing-title" className="hover:text-ink">Back to top</a>
        </nav>
      </footer>
    </div>
  )
}

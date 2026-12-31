import Link from "next/link";
import { BrandLogo } from "@/components/brand-logo";
export default function Home() {
  return <main className="shell">
    <header className="topbar"><Link href="/" style={{ display: "inline-flex", alignItems: "center" }}><BrandLogo height={32} /></Link><div className="row"><Link href="/accept-invitation">Accept invite</Link><Link href="/login">Log in</Link><Link className="btn" href="/register">Create workspace</Link></div></header>
    <section className="container" style={{ paddingTop: "11vh" }}>
      <div style={{ maxWidth: 760 }}>
        <span className="pill">THE OPERATING SYSTEM FOR WORK</span>
        <h1 style={{ fontSize: "clamp(42px,7vw,76px)", lineHeight: 1.04, margin: "24px 0" }}>Bring every team, task and project into focus.</h1>
        <p className="muted" style={{ fontSize: 19, lineHeight: 1.7, maxWidth: 650 }}>ORFFICE gives growing organisations one secure place to coordinate people, manage execution and understand how work is progressing.</p>
        <div className="row" style={{ justifyContent: "flex-start", marginTop: 30 }}><Link href="/register" className="btn">Create your organisation</Link><Link href="/accept-invitation" className="btn secondary">Join with invite</Link><Link href="/login" className="btn secondary">Sign in</Link></div>
      </div>
    </section>
  </main>;
}

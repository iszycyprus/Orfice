"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { registerUser } from "@/lib/firebase/auth";
import { acceptInvitation } from "@/lib/firebase/callables";
import { configured } from "@/lib/firebase/client";
import { PasswordInput } from "@/components/password-input";
import { BrandLogo } from "@/components/brand-logo";

export default function RegisterPage() {
    const router = useRouter(); const [mode, setMode] = useState<"tenant" | "employee">("tenant"); const [name, setName] = useState(""); const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [inviteToken, setInviteToken] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
    async function submit(e: React.FormEvent) {
        e.preventDefault(); setBusy(true); setError("");
        try {
            await registerUser(name, email, password);
            if (mode === "employee" && inviteToken.trim()) {
                const cleanToken = inviteToken.includes("token=") ? new URLSearchParams(inviteToken.split("?")[1]).get("token") || inviteToken.trim() : inviteToken.trim();
                await acceptInvitation({ token: cleanToken });
                router.push("/app");
            } else {
                router.push(mode === "employee" ? "/accept-invitation" : "/onboarding");
            }
        } catch (err: any) { setError(err.message || "Unable to create account."); } finally { setBusy(false); }
    }
    return <main className="shell"><div className="auth-card"><Link href="/" style={{display:"inline-flex",alignItems:"center"}}><BrandLogo height={34} /></Link><h1>Create your account</h1><p className="muted">{mode === "tenant" ? "Register to set up a new company workspace on ORFFICE." : "Register with your invited email to join your company workspace."}</p>
        {!configured && <div className="error">Firebase is not configured. Add your Firebase web app settings to .env.local.</div>}
        <div className="row" style={{ margin: "16px 0 8px" }}>
            <button type="button" className={mode === "tenant" ? "btn" : "btn secondary"} style={{ flex: 1 }} onClick={() => setMode("tenant")}>Create organisation</button>
            <button type="button" className={mode === "employee" ? "btn" : "btn secondary"} style={{ flex: 1 }} onClick={() => setMode("employee")}>Join as employee</button>
        </div>
        <form onSubmit={submit}><div className="field"><label>Full name</label><input required value={name} onChange={e => setName(e.target.value)} autoComplete="name" /></div><div className="field"><label>Work email</label><input type="email" required value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" /></div><div className="field"><label>Password (minimum 8 characters)</label><PasswordInput minLength={8} required value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" /></div>
            {mode === "employee" && <div className="field"><label>Invitation link or token (optional)</label><input value={inviteToken} onChange={e => setInviteToken(e.target.value)} placeholder="Paste your invite link or token" /></div>}
            {error && <p className="error">{error}</p>}<button className="btn" disabled={busy || !configured} style={{ width: "100%" }}>{busy ? "Creating account…" : mode === "tenant" ? "Continue to workspace setup" : "Create account & join"}</button></form><p className="muted" style={{ fontSize: 14, marginTop: 22 }}>Already registered? <Link href="/login">Sign in</Link> · <Link href="/accept-invitation">Accept invite</Link></p></div></main>;
}

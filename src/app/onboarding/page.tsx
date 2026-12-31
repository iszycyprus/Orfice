"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createOrganization } from "@/lib/firebase/callables";
import { auth, configured } from "@/lib/firebase/client";
import { onAuthStateChanged } from "firebase/auth";
import { useEffect } from "react";
import { BrandLogo } from "@/components/brand-logo";

export default function OnboardingPage() {
    const router = useRouter(); const [user, setUser] = useState<any>(null); const [loading, setLoading] = useState(true); const [name, setName] = useState(""); const [slug, setSlug] = useState(""); const [industry, setIndustry] = useState(""); const [size, setSize] = useState("1-10"); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
    useEffect(() => { if (!auth) return; return onAuthStateChanged(auth, u => { setUser(u); setLoading(false); if (!u) router.replace("/login"); }); }, [router]);
    function updateName(v: string) { setName(v); setSlug(v.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")); }
    async function submit(e: React.FormEvent) { e.preventDefault(); setBusy(true); setError(""); try { const res = await createOrganization({ name, slug, industry, size }); if (res.organizationId) window.localStorage.setItem("orfice.activeOrgId", res.organizationId); router.push("/app"); } catch (err: any) { setError(err.message || "Could not create organisation."); } finally { setBusy(false); } }
    if (loading) return <div className="container">Loading…</div>;
    return <main className="shell"><div className="auth-card" style={{ width: "min(560px,calc(100% - 32px))" }}><div style={{marginBottom:16}}><BrandLogo height={32} /></div><span className="pill">WORKSPACE SETUP · 1 OF 1</span><h1>Create your organisation</h1><p className="muted">This creates your private company workspace. You will become its Organisation Owner.</p>
        <form onSubmit={submit}><div className="field"><label>Organisation name</label><input required minLength={2} value={name} onChange={e => updateName(e.target.value)} placeholder="e.g. Fire Hive Technologies" /></div><div className="field"><label>Workspace address</label><input required pattern="[a-z0-9]+(-[a-z0-9]+)*" value={slug} onChange={e => setSlug(e.target.value.toLowerCase())} /><small className="muted">orfice.ucomp.online/{slug || "your-company"}</small></div><div className="field"><label>Industry (optional)</label><input value={industry} onChange={e => setIndustry(e.target.value)} placeholder="e.g. Technology" /></div><div className="field"><label>Organisation size</label><select value={size} onChange={e => setSize(e.target.value)}><option>1-10</option><option>11-50</option><option>51-200</option><option>201-500</option><option>501-1000</option><option>1000+</option></select></div>
            {error && <p className="error">{error}</p>}<button className="btn" disabled={busy || !configured || !user} style={{ width: "100%" }}>{busy ? "Creating workspace…" : "Create workspace"}</button></form></div></main>;
}

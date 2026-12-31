"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth, configured } from "@/lib/firebase/client";
import { loginUser, logoutUser, registerUser, resetPassword } from "@/lib/firebase/auth";
import { acceptInvitation } from "@/lib/firebase/callables";
import { PasswordInput } from "@/components/password-input";
import { BrandLogo } from "@/components/brand-logo";

interface InvitePreview {
  organizationName: string;
  email: string;
  role: string;
  jobTitle: string;
}

function extractToken(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes("token=")) {
    try {
      const url = new URL(trimmed);
      return url.searchParams.get("token")?.trim() || trimmed;
    } catch {
      return new URLSearchParams(trimmed.split("?")[1] || "").get("token")?.trim() || trimmed;
    }
  }
  return trimmed;
}

function AcceptInvitationInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialToken = searchParams.get("token") || "";

  const [tokenInput, setTokenInput] = useState(initialToken);
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [authTab, setAuthTab] = useState<"register" | "login">("register");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const cleanToken = extractToken(tokenInput);

  useEffect(() => {
    if (!auth) {
      setAuthReady(true);
      return;
    }
    return onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
  }, []);

  useEffect(() => {
    if (!cleanToken) {
      setPreview(null);
      setPreviewError("");
      return;
    }
    let cancelled = false;
    fetch("/api/invitations/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: cleanToken }),
    })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          setPreview(null);
          setPreviewError(body?.error?.message || "Invalid invitation.");
          return;
        }
        setPreviewError("");
        setPreview(body.data as InvitePreview);
        if (body.data?.email) setEmail(body.data.email);
      })
      .catch(() => {
        if (!cancelled) setPreviewError("Could not verify invitation.");
      });
    return () => {
      cancelled = true;
    };
  }, [cleanToken]);

  async function completeAcceptance() {
    if (!cleanToken) throw new Error("Enter your invitation token or link first.");
    const res = await acceptInvitation({ token: cleanToken });
    if (res.organizationId) {
      window.localStorage.setItem("orfice.activeOrgId", res.organizationId);
    }
    router.push("/app");
  }

  async function handleSignedInAccept() {
    setBusy(true);
    setError("");
    try {
      await completeAcceptance();
    } catch (err: any) {
      setError(err?.message || "Could not accept invitation.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAuthAndAccept(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (authTab === "register") {
        await registerUser(name, email, password);
      } else {
        await loginUser(email, password);
      }
      await completeAcceptance();
    } catch (err: any) {
      setError(err?.message || "Could not complete invitation.");
    } finally {
      setBusy(false);
    }
  }

  async function handleForgotPassword() {
    setError("");
    setNotice("");
    if (!email.trim()) {
      setError("Enter your email address first so we can send a reset link.");
      return;
    }
    setBusy(true);
    try {
      await resetPassword(email);
      setNotice(`Password reset email sent to ${email.trim().toLowerCase()}.`);
    } catch (err: any) {
      setError(err?.message || "Could not send password reset email.");
    } finally {
      setBusy(false);
    }
  }

  const emailMismatch =
    Boolean(user?.email && preview?.email) &&
    user!.email!.toLowerCase() !== preview!.email.toLowerCase();

  return (
    <main className="shell">
      <div className="auth-card" style={{ width: "min(520px, calc(100% - 32px))" }}>
        <Link href="/" style={{ display: "inline-flex", alignItems: "center" }}><BrandLogo height={34} /></Link>
        <h1>{preview ? `Join ${preview.organizationName}` : "Accept your invitation"}</h1>
        <p className="muted">
          {preview
            ? `You were invited as ${preview.role.replaceAll("_", " ")}${preview.jobTitle ? ` (${preview.jobTitle})` : ""} for ${preview.email}.`
            : "Paste your invitation link or token to join your organisation."}
        </p>

        {!configured && (
          <div className="error">Firebase is not configured. Check .env.local.</div>
        )}

        {!initialToken && (
          <div className="field">
            <label>Invitation link or token</label>
            <input
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Paste full invite URL or token"
            />
          </div>
        )}

        {previewError && <p className="error">{previewError}</p>}

        {!authReady ? (
          <p className="muted">Checking session…</p>
        ) : user ? (
          <div style={{ marginTop: 16 }}>
            <p className="muted" style={{ fontSize: 14 }}>
              Signed in as <b>{user.email}</b>
            </p>
            {emailMismatch && (
              <p className="error">
                This invitation is for <b>{preview?.email}</b>. Sign out and sign in or register with that email.
              </p>
            )}
            {error && <p className="error">{error}</p>}
            <div className="row" style={{ marginTop: 14 }}>
              <button
                className="btn"
                style={{ flex: 1 }}
                disabled={busy || !cleanToken || emailMismatch || Boolean(previewError)}
                onClick={handleSignedInAccept}
              >
                {busy ? "Joining workspace…" : "Accept & join workspace"}
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() => logoutUser()}
              >
                Switch account
              </button>
            </div>
          </div>
        ) : (
          <div style={{ marginTop: 14 }}>
            <div className="row" style={{ marginBottom: 10 }}>
              <button
                type="button"
                className={authTab === "register" ? "btn" : "btn secondary"}
                style={{ flex: 1 }}
                onClick={() => { setAuthTab("register"); setError(""); }}
              >
                New account
              </button>
              <button
                type="button"
                className={authTab === "login" ? "btn" : "btn secondary"}
                style={{ flex: 1 }}
                onClick={() => { setAuthTab("login"); setError(""); }}
              >
                Existing account
              </button>
            </div>

            <form onSubmit={handleAuthAndAccept}>
              {authTab === "register" && (
                <div className="field">
                  <label>Full name</label>
                  <input required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
                </div>
              )}
              <div className="field">
                <label>Invited work email</label>
                <input
                  type="email"
                  required
                  value={email}
                  readOnly={Boolean(preview?.email)}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                />
              </div>
              <div className="field">
                <div className="row" style={{ marginBottom: 0 }}>
                  <label style={{ margin: 0 }}>
                    {authTab === "register" ? "Create password (min 8 chars)" : "Password"}
                  </label>
                  {authTab === "login" && (
                    <button
                      type="button"
                      onClick={handleForgotPassword}
                      style={{ background: "transparent", border: 0, padding: 0, color: "var(--blue)", fontSize: 13, fontWeight: 600 }}
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <PasswordInput
                  required
                  minLength={authTab === "register" ? 8 : undefined}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={authTab === "register" ? "new-password" : "current-password"}
                />
              </div>
              {error && <p className="error">{error}</p>}
              {notice && <p className="success">{notice}</p>}
              <button
                className="btn"
                style={{ width: "100%" }}
                disabled={busy || !configured || !cleanToken || Boolean(previewError)}
              >
                {busy
                  ? "Joining workspace…"
                  : authTab === "register"
                    ? "Create account & join"
                    : "Sign in & join"}
              </button>
            </form>
          </div>
        )}

        <p className="muted" style={{ marginTop: 22, fontSize: 14 }}>
          Want to create a new company instead? <Link href="/register">Create workspace</Link>
        </p>
      </div>
    </main>
  );
}

export default function AcceptInvitationPage() {
  return (
    <Suspense fallback={<main className="shell"><div className="container">Loading invitation…</div></main>}>
      <AcceptInvitationInner />
    </Suspense>
  );
}

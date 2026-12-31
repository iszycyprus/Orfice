"use client";

import Link from "next/link";
import { WifiOff, RefreshCw } from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";

export default function OfflinePage() {
  return (
    <main className="shell" style={{ display: "grid", placeItems: "center", minHeight: "100vh", padding: 24 }}>
      <div className="panel" style={{ maxWidth: 460, width: "100%", textAlign: "center", padding: 36 }}>
        <div
          style={{
            width: 56,
            height: 56,
            borderRadius: 16,
            background: "#eef2ff",
            color: "#4263eb",
            display: "grid",
            placeItems: "center",
            margin: "0 auto 18px",
          }}
        >
          <WifiOff size={26} />
        </div>
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 10 }}>
          <BrandLogo height={32} />
        </div>
        <h1 style={{ fontSize: 26, margin: "12px 0 8px" }}>You are currently offline</h1>
        <p className="muted" style={{ lineHeight: 1.6, margin: "0 0 24px" }}>
          ORFFICE requires an active network connection to sync workspace tasks, team updates, and media uploads.
        </p>
        <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn"
            onClick={() => window.location.reload()}
            style={{ display: "inline-flex", alignItems: "center", gap: 8 }}
          >
            <RefreshCw size={16} />
            Try again
          </button>
          <Link href="/app" className="btn secondary">
            Go to Workspace
          </Link>
        </div>
      </div>
    </main>
  );
}

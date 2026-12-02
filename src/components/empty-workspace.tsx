"use client";

import Link from "next/link";

interface EmptyWorkspaceProps {
  visible: boolean;
}

/** Displayed when a signed-in user opens a workspace tab before any organisation is selected/created. */
export function EmptyWorkspace({ visible }: EmptyWorkspaceProps) {
  if (!visible) return null;
  return (
    <div className="panel" style={{ marginBottom: 18, borderColor: "#fecdca", background: "#fffbfa" }}>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <div>
          <strong>No organisation workspace selected</strong>
          <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
            Create your first organisation or accept an invitation before using this module.
          </div>
        </div>
        <div className="row">
          <Link className="btn" href="/onboarding">Set up organisation</Link>
          <Link className="btn secondary" href="/accept-invitation">Accept invite</Link>
        </div>
      </div>
    </div>
  );
}

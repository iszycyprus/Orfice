"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { Bell, BellRing, CheckCheck } from "lucide-react";
import { auth, db } from "@/lib/firebase/client";
import { markNotificationRead } from "@/lib/firebase/callables";
import {
  disableDevicePushNotifications,
  enableDevicePushNotifications,
  getPushStatus,
} from "@/lib/firebase/push";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";
import type { OrgNotification } from "@/lib/types";

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [orgId, setOrgId] = useState("");
  const [items, setItems] = useState<OrgNotification[]>([]);
  const [pushReady, setPushReady] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    let unsub: (() => void) | null = null;

    async function subscribe() {
      if (!db || !auth?.currentUser) return;
      const { orgId: resolvedOrgId } = await resolveActiveOrganization();
      if (!active || !resolvedOrgId) return;
      setOrgId(resolvedOrgId);

      const uid = auth.currentUser.uid;
      const q = query(
        collection(db, "organizations", resolvedOrgId, "notifications"),
        where("recipientUid", "in", [uid, "__all__"])
      );
      unsub = onSnapshot(
        q,
        (snap) => {
          const rows = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<OrgNotification, "id">) }))
            .sort((a: any, b: any) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
            .slice(0, 30);
          setItems(rows);
        },
        () => {
          // Ignore transient permission errors while workspace switches
        }
      );
    }

    subscribe().catch(() => { });

    const onWorkspaceChanged = () => {
      if (unsub) {
        unsub();
        unsub = null;
      }
      subscribe().catch(() => { });
    };
    window.addEventListener("orfice:workspace-changed", onWorkspaceChanged);
    window.addEventListener("storage", onWorkspaceChanged);

    return () => {
      active = false;
      if (unsub) unsub();
      window.removeEventListener("orfice:workspace-changed", onWorkspaceChanged);
      window.removeEventListener("storage", onWorkspaceChanged);
    };
  }, []);

  useEffect(() => {
    getPushStatus()
      .then((s) => {
        setPushReady(s.supported && s.configured);
        setPushSubscribed(s.subscribed);
      })
      .catch(() => { });
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  const myUid = auth?.currentUser?.uid || "";
  const unreadCount = items.filter((n) => !Array.isArray(n.readBy) || !n.readBy.includes(myUid)).length;

  async function handleMarkRead(notificationId?: string) {
    if (!orgId) return;
    await markNotificationRead(
      notificationId ? { organizationId: orgId, notificationId } : { organizationId: orgId, markAll: true }
    ).catch(() => { });
  }

  async function handleTogglePush() {
    setPushBusy(true);
    setPushMsg("");
    try {
      if (pushSubscribed) {
        await disableDevicePushNotifications();
        setPushSubscribed(false);
        setPushMsg("Device push alerts turned off.");
      } else {
        await enableDevicePushNotifications();
        setPushSubscribed(true);
        setPushMsg("Device push alerts enabled.");
      }
    } catch (err: any) {
      setPushMsg(err?.message || "Could not update push notifications.");
    } finally {
      setPushBusy(false);
    }
  }

  return (
    <div ref={containerRef} style={{ position: "relative" }}>
      <button
        type="button"
        className="btn secondary"
        aria-label={`Notifications (${unreadCount} unread)`}
        onClick={() => setOpen((v) => !v)}
        style={{ position: "relative", padding: "9px 11px", display: "inline-flex", alignItems: "center", gap: 6 }}
      >
        <Bell size={16} />
        {unreadCount > 0 && (
          <span
            style={{
              background: "#4263eb",
              color: "#fff",
              borderRadius: 99,
              padding: "1px 6px",
              fontSize: 11,
              fontWeight: 800,
              lineHeight: 1.4,
            }}
          >
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className="panel"
          style={{
            position: "absolute",
            right: 0,
            top: "calc(100% + 8px)",
            width: "min(360px, 90vw)",
            maxHeight: 420,
            overflowY: "auto",
            padding: 16,
            zIndex: 55,
            boxShadow: "0 18px 50px #14213d22",
          }}
        >
          <div className="row" style={{ marginBottom: 10 }}>
            <strong style={{ fontSize: 15 }}>Notifications</strong>
            <div className="row" style={{ gap: 6 }}>
              {pushReady && (
                <button
                  type="button"
                  className="btn secondary"
                  disabled={pushBusy}
                  onClick={handleTogglePush}
                  style={{ padding: "5px 9px", fontSize: 11.5, display: "inline-flex", alignItems: "center", gap: 4 }}
                  title={pushSubscribed ? "Turn off browser/device push alerts" : "Receive browser/device push alerts"}
                >
                  <BellRing size={12} />
                  {pushBusy ? "…" : pushSubscribed ? "Push on ✓" : "Enable push"}
                </button>
              )}
              {unreadCount > 0 && (
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => handleMarkRead()}
                  style={{ padding: "5px 9px", fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4 }}
                >
                  <CheckCheck size={13} />
                  Mark all read
                </button>
              )}
            </div>
          </div>
          {pushMsg && <p className="muted" style={{ fontSize: 11.5, margin: "0 0 8px" }}>{pushMsg}</p>}

          {items.length === 0 && <p className="muted" style={{ fontSize: 13, margin: "8px 0" }}>No notifications yet.</p>}

          {items.slice(0, 15).map((n) => {
            const isUnread = !Array.isArray(n.readBy) || !n.readBy.includes(myUid);
            return (
              <div
                key={n.id}
                style={{
                  padding: "10px 8px",
                  borderRadius: 10,
                  background: isUnread ? "#f4f7ff" : "transparent",
                  borderBottom: "1px solid var(--line)",
                  marginBottom: 4,
                }}
              >
                <div className="row" style={{ alignItems: "flex-start", gap: 8 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: isUnread ? 700 : 600, fontSize: 13 }}>{n.title}</div>
                    <div className="muted" style={{ fontSize: 12, marginTop: 2, lineHeight: 1.4 }}>{n.message}</div>
                  </div>
                  {isUnread && (
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 99,
                        background: "#4263eb",
                        marginTop: 5,
                        flexShrink: 0,
                      }}
                    />
                  )}
                </div>
                <div className="row" style={{ justifyContent: "flex-start", marginTop: 6, gap: 10 }}>
                  {n.link && (
                    <Link
                      href={n.link}
                      onClick={() => {
                        if (isUnread) handleMarkRead(n.id);
                        setOpen(false);
                      }}
                      style={{ fontSize: 12, fontWeight: 700, color: "#4263eb", textDecoration: "none" }}
                    >
                      Open
                    </Link>
                  )}
                  {isUnread && (
                    <button
                      type="button"
                      onClick={() => handleMarkRead(n.id)}
                      style={{
                        border: 0,
                        background: "transparent",
                        padding: 0,
                        fontSize: 12,
                        color: "var(--muted)",
                      }}
                    >
                      Mark read
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          <div style={{ marginTop: 8, textAlign: "center" }}>
            <Link
              href="/app/payroll"
              onClick={() => setOpen(false)}
              style={{ fontSize: 12, fontWeight: 700, color: "#4263eb", textDecoration: "none" }}
            >
              Open Payroll, Letters & Notifications →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

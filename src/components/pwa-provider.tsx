"use client";

import { useEffect, useRef, useState } from "react";
import { Download, RefreshCw, Share, WifiOff, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const DISMISS_KEY = "orfice.pwa.installDismissedAt";
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

function isDismissedRecently(): boolean {
  try {
    const raw = window.localStorage.getItem(DISMISS_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    return Number.isFinite(ts) && Date.now() - ts < SNOOZE_MS;
  } catch {
    return false;
  }
}

function rememberDismissal(): void {
  try {
    window.localStorage.setItem(DISMISS_KEY, String(Date.now()));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function PwaProvider() {
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosTip, setShowIosTip] = useState(false);
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const refreshingRef = useRef(false);

  useEffect(() => {
    setIsOnline(navigator.onLine);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;

    const ua = navigator.userAgent || "";
    const isIos = /iPad|iPhone|iPod/.test(ua) && !(window as Window & { MSStream?: unknown }).MSStream;
    const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|Chrome/.test(ua);
    if (!isStandalone && isIos && isSafari && !isDismissedRecently()) {
      setShowIosTip(true);
    }

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      if (isStandalone || isDismissedRecently()) return;
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };

    const onAppInstalled = () => {
      setInstallPrompt(null);
      setShowIosTip(false);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);

    let onControllerChange: (() => void) | null = null;
    if ("serviceWorker" in navigator) {
      onControllerChange = () => {
        if (refreshingRef.current) {
          window.location.reload();
        }
      };
      navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);

      navigator.serviceWorker
        .register("/sw.js", { scope: "/" })
        .then((registration) => {
          if (registration.waiting) {
            setWaitingWorker(registration.waiting);
          }
          registration.addEventListener("updatefound", () => {
            const nextWorker = registration.installing;
            if (!nextWorker) return;
            nextWorker.addEventListener("statechange", () => {
              if (nextWorker.state === "installed" && navigator.serviceWorker.controller) {
                setWaitingWorker(nextWorker);
              }
            });
          });
        })
        .catch(() => {
          // Registration errors should not interrupt app startup
        });
    }

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
      if ("serviceWorker" in navigator && onControllerChange) {
        navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      }
    };
  }, []);

  async function handleInstall() {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === "dismissed") {
      rememberDismissal();
    }
    setInstallPrompt(null);
  }

  function handleDismissInstall() {
    rememberDismissal();
    setInstallPrompt(null);
    setShowIosTip(false);
  }

  function handleApplyUpdate() {
    if (!waitingWorker) return;
    refreshingRef.current = true;
    waitingWorker.postMessage({ type: "SKIP_WAITING" });
  }

  if (isOnline && !installPrompt && !showIosTip && !waitingWorker) {
    return null;
  }

  return (
    <div className="pwa-stack no-print" aria-live="polite">
      {!isOnline && (
        <div className="pwa-toast pwa-toast-warn" role="status">
          <WifiOff size={16} />
          <span>You are offline. Reconnect to sync workspace updates.</span>
        </div>
      )}

      {waitingWorker && (
        <div className="pwa-toast" role="status">
          <div className="pwa-toast-copy">
            <strong>Update available</strong>
            <span className="muted">Refresh to load the latest ORFFICE release.</span>
          </div>
          <div className="pwa-toast-actions">
            <button type="button" className="btn" onClick={handleApplyUpdate} style={{ padding: "8px 12px", fontSize: 13 }}>
              <RefreshCw size={14} style={{ marginRight: 6, verticalAlign: "text-bottom" }} />
              Refresh
            </button>
            <button
              type="button"
              className="pwa-icon-btn"
              onClick={() => setWaitingWorker(null)}
              aria-label="Dismiss update notice"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      {installPrompt && (
        <div className="pwa-toast" role="dialog" aria-label="Install ORFFICE app">
          <div className="pwa-toast-copy">
            <strong>Install ORFFICE</strong>
            <span className="muted">Launch faster from your desktop or home screen.</span>
          </div>
          <div className="pwa-toast-actions">
            <button type="button" className="btn" onClick={handleInstall} style={{ padding: "8px 12px", fontSize: 13 }}>
              <Download size={14} style={{ marginRight: 6, verticalAlign: "text-bottom" }} />
              Install
            </button>
            <button
              type="button"
              className="pwa-icon-btn"
              onClick={handleDismissInstall}
              aria-label="Dismiss install prompt"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      {!installPrompt && showIosTip && (
        <div className="pwa-toast" role="dialog" aria-label="Install ORFFICE on iOS">
          <div className="pwa-toast-copy">
            <strong>Install ORFFICE</strong>
            <span className="muted">
              Tap <Share size={13} style={{ display: "inline", verticalAlign: "-2px" }} /> Share then{" "}
              <strong>Add to Home Screen</strong>.
            </span>
          </div>
          <button
            type="button"
            className="pwa-icon-btn"
            onClick={handleDismissInstall}
            aria-label="Dismiss iOS install tip"
          >
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}

"use client";

import { removePushSubscription, savePushSubscription } from "./callables";

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replaceAll("-", "+").replaceAll("_", "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window
  );
}

export async function getPushStatus(): Promise<{
  supported: boolean;
  configured: boolean;
  subscribed: boolean;
  permission: NotificationPermission | "unsupported";
}> {
  if (!isPushSupported()) {
    return { supported: false, configured: false, subscribed: false, permission: "unsupported" };
  }

  let configured = Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim());
  try {
    const res = await fetch("/api/push/vapid-key");
    if (res.ok) {
      const json = await res.json();
      configured = Boolean(json?.data?.configured);
    }
  } catch {
    // ignore network failure
  }

  const reg = await navigator.serviceWorker.getRegistration("/").catch(() => null);
  const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
  return {
    supported: true,
    configured,
    subscribed: Boolean(sub),
    permission: Notification.permission,
  };
}

export async function enableDevicePushNotifications(): Promise<void> {
  if (!isPushSupported()) {
    throw new Error("Push notifications are not supported on this browser/device.");
  }

  let publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || "";
  if (!publicKey) {
    const res = await fetch("/api/push/vapid-key");
    const json = await res.json().catch(() => ({}));
    publicKey = json?.data?.publicKey || "";
  }
  if (!publicKey) {
    throw new Error("Web Push VAPID key is not configured on the server yet.");
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("Notification permission was not granted.");
  }

  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;

  let subscription = await reg.pushManager.getSubscription();
  if (!subscription) {
    const keyBytes = urlBase64ToUint8Array(publicKey);
    subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes.buffer as ArrayBuffer,
    });
  }

  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh || "";
  const authKey = json.keys?.auth || "";
  if (!json.endpoint || !p256dh || !authKey) {
    throw new Error("Browser returned an incomplete push subscription.");
  }

  await savePushSubscription({
    endpoint: json.endpoint,
    keys: { p256dh, auth: authKey },
    userAgent: navigator.userAgent.slice(0, 240),
  });
}

export async function disableDevicePushNotifications(): Promise<void> {
  if (!isPushSupported()) return;
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  if (!sub) return;
  const endpoint = sub.endpoint;
  await sub.unsubscribe().catch(() => {});
  await removePushSubscription({ endpoint }).catch(() => {});
}

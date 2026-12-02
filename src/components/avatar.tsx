"use client";

interface AvatarProps {
  name?: string | null;
  email?: string | null;
  photoURL?: string | null;
  size?: number;
}

/** Circular staff avatar with photoURL preview and initials fallback. */
export function Avatar({ name, email, photoURL, size = 34 }: AvatarProps) {
  const label = (name || email || "U").trim();
  const initials = label
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("") || "U";

  if (photoURL) {
    return (
      <img
        src={photoURL}
        alt={label}
        width={size}
        height={size}
        style={{
          width: size,
          height: size,
          borderRadius: "50%",
          objectFit: "cover",
          border: "1px solid var(--line)",
          flexShrink: 0,
        }}
      />
    );
  }

  return (
    <span
      aria-label={label}
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        background: "#eef2ff",
        color: "#3855c7",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: Math.max(11, Math.round(size * 0.36)),
        fontWeight: 700,
        flexShrink: 0,
      }}
    >
      {initials}
    </span>
  );
}

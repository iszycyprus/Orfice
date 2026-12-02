import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "ORFFICE — The Operating System for Work",
    short_name: "ORFFICE",
    description: "Enterprise work management and business operations.",
    start_url: "/app",
    scope: "/",
    display: "standalone",
    background_color: "#f6f8fb",
    theme_color: "#14213d",
    orientation: "any",
    categories: ["business", "productivity"],
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icons/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
    ],
    shortcuts: [
      {
        name: "Overview",
        short_name: "Overview",
        description: "Open the ORFFICE workspace overview",
        url: "/app",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
      {
        name: "Tasks",
        short_name: "Tasks",
        description: "Manage team tasks and deliverables",
        url: "/app/tasks",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
      {
        name: "Projects",
        short_name: "Projects",
        description: "Track project milestones and risks",
        url: "/app/projects",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
      {
        name: "Operations",
        short_name: "Operations",
        description: "Attendance, leave, and expenses",
        url: "/app/operations",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
  };
}

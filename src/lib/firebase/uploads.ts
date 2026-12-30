import { auth } from "./client";

export interface UploadedMedia {
  url: string;
  publicId: string;
  fileName: string;
  resourceType: string;
  bytes: number;
}

/** Uploads a single image, PDF, or file directly to Cloudinary using server-authorized parameters. */
export async function uploadMediaToCloudinary(
  file: File,
  folder: string,
  options?: { private?: boolean }
): Promise<UploadedMedia> {
  const user = auth?.currentUser;
  if (!user) throw new Error("Sign in is required before uploading files.");

  const idToken = await user.getIdToken();
  const signRes = await fetch("/api/uploads/sign", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ folder, private: Boolean(options?.private) }),
  });

  const signBody = await signRes.json().catch(() => ({}));
  if (!signRes.ok) {
    throw new Error(signBody?.error?.message || "Could not prepare Cloudinary upload.");
  }

  const cfg = signBody.data;
  const formData = new FormData();
  formData.append("file", file);
  formData.append("folder", cfg.folder);

  if (cfg.mode === "unsigned") {
    formData.append("upload_preset", cfg.uploadPreset);
  } else {
    formData.append("api_key", cfg.apiKey);
    formData.append("timestamp", String(cfg.timestamp));
    formData.append("signature", cfg.signature);
    if (cfg.deliveryType === "authenticated") formData.append("type", "authenticated");
    if (cfg.uploadPreset) formData.append("upload_preset", cfg.uploadPreset);
  }

  const uploadRes = await fetch(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/auto/upload`, {
    method: "POST",
    body: formData,
  });
  const uploaded = await uploadRes.json().catch(() => ({}));
  if (!uploadRes.ok || !uploaded?.secure_url) {
    throw new Error(uploaded?.error?.message || "Cloudinary upload failed.");
  }

  return {
    url: uploaded.secure_url as string,
    publicId: (uploaded.public_id as string) || "",
    fileName: file.name,
    resourceType: (uploaded.resource_type as string) || "auto",
    bytes: file.size,
  };
}

/** Uploads multiple selected files to Cloudinary in parallel (max 5 per batch). */
export async function uploadFilesToCloudinary(
  files: FileList | File[],
  folder: string
): Promise<UploadedMedia[]> {
  const list = Array.from(files).slice(0, 5);
  return Promise.all(list.map((file) => uploadMediaToCloudinary(file, folder)));
}

/** Requests a short-lived signed Cloudinary delivery URL for private assets. */
export async function getSignedAssetViewUrl(publicId: string, resourceType = "image"): Promise<string> {
  const user = auth?.currentUser;
  if (!user) throw new Error("Sign in is required.");
  const idToken = await user.getIdToken();
  const res = await fetch(
    `/api/uploads/view?publicId=${encodeURIComponent(publicId)}&resourceType=${encodeURIComponent(resourceType)}`,
    { headers: { Authorization: `Bearer ${idToken}` } }
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body?.data?.url) {
    throw new Error(body?.error?.message || "Could not generate signed view URL.");
  }
  return body.data.url as string;
}

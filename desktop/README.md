# ORFFICE Desktop (Tauri v2)

Thin native Windows desktop wrapper around the hosted ORFFICE web app (`https://orfice.ucomp.online/app`).

Because all server API routes (`/api/actions/*`, `/api/billing/*`, Firebase Admin SDK) remain hosted on your server:
- Every web deploy updates desktop users immediately.
- App Check / reCAPTCHA domains stay valid without custom-scheme mismatches.
- Installers are small (~5–15 MB) using Windows WebView2.

## Features included
- Single-instance desktop window (`1280×820`, min `900×620`)
- System tray icon with quick navigation: **Open ORFFICE**, **Tasks**, **Billing**, **Quit**
- Closing the window hides it to the system tray (left-click tray icon to restore)
- Offline/loading fallback page in `ui/index.html`
- Automated Windows `.exe` (NSIS) & `.msi` builds via GitHub Actions

## Option A: Build the installer in the cloud (recommended, no Rust needed)
1. Push a tag or run the workflow manually in GitHub:
   ```bash
   git tag desktop-v1.0.0
   git push origin desktop-v1.0.0
   ```
   Or go to **GitHub → Actions → Build ORFFICE Desktop (Windows) → Run workflow**.
2. Download the `.exe` / `.msi` installer from the workflow artifacts (or the generated GitHub Release for tag pushes).

## Option B: Build locally on Windows
1. Install Rust via [rustup.rs](https://rustup.rs/) and ensure **Microsoft Edge WebView2** and **Visual Studio C++ Build Tools** are installed.
2. From `desktop/`:
   ```bash
   npm install
   npm run icons   # generates .ico / .icns / .png from ../public/icons/icon-512.png
   npm run build   # outputs installers under src-tauri/target/release/bundle/
   ```
3. To run in development mode:
   ```bash
   npm run dev
   ```

## Changing the target URL
Update `"url"` in `src-tauri/tauri.conf.json` and `APP_BASE_URL` in `src-tauri/src/lib.rs` (for example, to test against a staging domain).

## Next steps for production distribution
- **Code signing**: Add a Windows code-signing certificate (or Azure Trusted Signing) in the GitHub Actions workflow so Windows SmartScreen does not warn users.
- **Auto-updater**: Add `tauri-plugin-updater` pointing to GitHub Releases `latest.json` so installed clients self-update.
- **macOS / Linux**: Duplicate the job in `.github/workflows/desktop-release.yml` with `macos-latest` and `ubuntu-22.04`.

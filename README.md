# Recall Studio (PWA)

A clean, minimalist light-theme Progressive Web App for saving URLs from YouTube, Instagram, LinkedIn, and the web into organized personal or team knowledge stored in **Google Drive**, with one-click **Excel (`.xlsx`) export** and zero paid APIs or subscriptions.

## 5-Minute Deployment on GitHub Pages (Free)

1. **Create a GitHub repository** (public) and upload all files from this folder to the root of the `main` branch.
2. **Enable GitHub Pages:** In your repository, go to **Settings → Pages → Source**, choose **GitHub Actions** (the included `.github/workflows/deploy-pages.yml` deploys automatically on push), or choose **Deploy from a branch (`main` / root)**.
3. **Create a free Google OAuth Web Client ID:**
   - Open [Google Cloud Console](https://console.cloud.google.com/), create a project named `Recall Studio`, and enable **Google Drive API**.
   - Configure **Google Auth platform → Branding / Audience** as **External** in **Testing** mode, add your Gmail (and teammates' Gmail addresses) as Test Users, and add the non-sensitive `https://www.googleapis.com/auth/drive.file` scope under **Data Access**.
   - Create an **OAuth 2.0 Client ID** (Application type: **Web application**) and add your GitHub Pages origin (e.g., `https://<username>.github.io`) under **Authorized JavaScript origins**.
4. **Connect Recall Studio:** Open your live Recall Studio URL, click **Setup**, paste your Client ID, and click **Sign in with Google**. *(Optional: you can also hardcode `GOOGLE_CLIENT_ID` in `config.js` so teammates don't have to paste it.)*

## Mobile Share-to-App Setup

- **Android (Chrome):** Open your deployed Recall Studio URL in Chrome and tap **Install app**. Recall Studio will automatically appear in Android's native Share Sheet (`share_target`).
- **iPhone (Safari):** Open the URL in Safari → **Share → Add to Home Screen**. For Share Sheet saving, create a 2-step Apple Shortcut: **Receive URLs from Share Sheet → Open URL** `https://<your-site>/?share_url=[Shortcut Input]`.

## Team Workspaces & Permissions

- Go to the **Workspaces & Permissions** tab to create a Team Workspace (which creates a folder in Google Drive).
- Click **Share in Drive**, invite teammates as **Viewer** (read-only) or **Editor** (full add/delete access), and share the Folder ID.
- Teammates paste that Folder ID into **Join Shared Team Workspace**—Recall Studio checks Google Drive's `capabilities.canEdit` flag automatically.

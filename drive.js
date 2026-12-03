// Google Identity Services (OAuth 2.0 Token Model) + Google Drive API v3 Client
import { APP_CONFIG } from "./config.js";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";

export class DriveService {
  constructor() {
    this.tokenClient = null;
    this.accessToken = null;
    this.tokenExpiresAt = 0;
    this.user = null;
    this.gisLoaded = false;
  }

  getClientId() {
    const saved = localStorage.getItem("recall_studio_client_id") || "";
    return (saved || APP_CONFIG.GOOGLE_CLIENT_ID || "").trim();
  }

  setClientId(clientId) {
    localStorage.setItem("recall_studio_client_id", (clientId || "").trim());
    this.tokenClient = null;
  }

  isSignedIn() {
    return Boolean(this.accessToken && Date.now() < this.tokenExpiresAt - 15000);
  }

  async ensureGisLoaded() {
    if (this.gisLoaded && window.google?.accounts?.oauth2) return;
    await new Promise((resolve, reject) => {
      if (window.google?.accounts?.oauth2) {
        this.gisLoaded = true;
        resolve();
        return;
      }
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = () => {
        this.gisLoaded = true;
        resolve();
      };
      script.onerror = () => reject(new Error("Could not load Google Identity Services script."));
      document.head.appendChild(script);
    });
  }

  async signIn({ prompt = "consent" } = {}) {
    const clientId = this.getClientId();
    if (!clientId) {
      throw new Error("MISSING_CLIENT_ID");
    }
    await this.ensureGisLoaded();

    const tokenResp = await new Promise((resolve, reject) => {
      this.tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: APP_CONFIG.GOOGLE_SCOPES,
        callback: (resp) => {
          if (resp.error) {
            reject(new Error(resp.error_description || resp.error));
          } else {
            resolve(resp);
          }
        },
        error_callback: (err) => {
          reject(new Error(err?.message || "Google sign-in popup was closed or blocked."));
        }
      });
      this.tokenClient.requestAccessToken({ prompt });
    });

    this.accessToken = tokenResp.access_token;
    this.tokenExpiresAt = Date.now() + Number(tokenResp.expires_in || 3500) * 1000;
    this.user = await this.fetchUserProfile();
    return this.user;
  }

  signOut() {
    if (this.accessToken && window.google?.accounts?.oauth2) {
      try {
        window.google.accounts.oauth2.revoke(this.accessToken, () => {});
      } catch {
        // Ignore revoke errors
      }
    }
    this.accessToken = null;
    this.tokenExpiresAt = 0;
    this.user = null;
  }

  async authFetch(url, options = {}) {
    if (!this.isSignedIn()) {
      throw new Error("AUTH_EXPIRED");
    }
    const headers = new Headers(options.headers || {});
    headers.set("Authorization", `Bearer ${this.accessToken}`);
    const res = await fetch(url, { ...options, headers });
    if (res.status === 401) {
      this.accessToken = null;
      throw new Error("AUTH_EXPIRED");
    }
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Google Drive error (${res.status}): ${txt.slice(0, 180)}`);
    }
    return res;
  }

  async fetchUserProfile() {
    const res = await this.authFetch("https://www.googleapis.com/oauth2/v3/userinfo");
    return res.json();
  }

  async findFolder(name, parentId = null) {
    const escaped = name.replace(/'/g, "\'");
    let q = `mimeType='application/vnd.google-apps.folder' and name='${escaped}' and trashed=false`;
    if (parentId) q += ` and '${parentId}' in parents`;
    const url = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink,capabilities/canEdit)&pageSize=10`;
    const res = await this.authFetch(url);
    const data = await res.json();
    return data.files?.[0] || null;
  }

  async createFolder(name, parentId = null) {
    const metadata = {
      name,
      mimeType: "application/vnd.google-apps.folder",
      ...(parentId ? { parents: [parentId] } : {})
    };
    const res = await this.authFetch(
      `${DRIVE_API}/files?fields=id,name,webViewLink,capabilities/canEdit`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(metadata)
      }
    );
    return res.json();
  }

  async getOrCreateFolder(name, parentId = null) {
    const existing = await this.findFolder(name, parentId);
    if (existing) return existing;
    return this.createFolder(name, parentId);
  }

  async getFolderMetadata(folderId) {
    const url = `${DRIVE_API}/files/${encodeURIComponent(folderId)}?fields=id,name,webViewLink,capabilities/canEdit,shared`;
    const res = await this.authFetch(url);
    return res.json();
  }

  async ensurePersonalWorkspace() {
    const root = await this.getOrCreateFolder(APP_CONFIG.ROOT_FOLDER_NAME);
    const personal = await this.getOrCreateFolder("Personal Workspace", root.id);
    return {
      id: personal.id,
      name: "Personal",
      type: "personal",
      folderId: personal.id,
      webViewLink: personal.webViewLink || `https://drive.google.com/drive/folders/${personal.id}`,
      canEdit: personal.capabilities?.canEdit !== false
    };
  }

  async createTeamWorkspace(workspaceName) {
    const root = await this.getOrCreateFolder(APP_CONFIG.ROOT_FOLDER_NAME);
    const folder = await this.createFolder(`Team — ${workspaceName}`, root.id);
    return {
      id: folder.id,
      name: workspaceName,
      type: "team",
      folderId: folder.id,
      webViewLink: folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`,
      canEdit: true
    };
  }

  async findDataFile(folderId) {
    const q = `name='${APP_CONFIG.DATA_FILE_NAME}' and '${folderId}' in parents and trashed=false`;
    const url = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name,modifiedTime,capabilities/canEdit)&pageSize=5`;
    const res = await this.authFetch(url);
    const data = await res.json();
    return data.files?.[0] || null;
  }

  async loadWorkspaceItems(folderId) {
    const file = await this.findDataFile(folderId);
    if (!file) {
      return { fileId: null, items: [] };
    }
    const res = await this.authFetch(`${DRIVE_API}/files/${file.id}?alt=media`);
    const payload = await res.json();
    return {
      fileId: file.id,
      items: Array.isArray(payload?.items) ? payload.items : []
    };
  }

  async saveWorkspaceItems(folderId, existingFileId, items) {
    const payload = JSON.stringify(
      {
        schemaVersion: 1,
        updatedAt: new Date().toISOString(),
        items
      },
      null,
      2
    );

    if (existingFileId) {
      const res = await this.authFetch(
        `${DRIVE_UPLOAD_API}/files/${existingFileId}?uploadType=media&fields=id,modifiedTime`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: payload
        }
      );
      const data = await res.json();
      return data.id;
    }

    const boundary = "recall_studio_boundary_" + Date.now();
    const metadata = {
      name: APP_CONFIG.DATA_FILE_NAME,
      mimeType: "application/json",
      parents: [folderId]
    };
    const body =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: application/json\r\n\r\n` +
      `${payload}\r\n` +
      `--${boundary}--`;

    const res = await this.authFetch(
      `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,modifiedTime`,
      {
        method: "POST",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body
      }
    );
    const data = await res.json();
    return data.id;
  }

  async uploadAttachment(workspaceFolderId, file) {
    const attFolder = await this.getOrCreateFolder(
      APP_CONFIG.ATTACHMENTS_FOLDER_NAME,
      workspaceFolderId
    );
    const metadata = {
      name: file.name,
      parents: [attFolder.id]
    };
    const form = new FormData();
    form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
    form.append("file", file);

    const res = await this.authFetch(
      `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink`,
      {
        method: "POST",
        body: form
      }
    );
    return res.json();
  }
}

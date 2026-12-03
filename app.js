// Recall Studio Main Application Controller
import { APP_CONFIG } from "./config.js";
import {
  extractUrls,
  detectPlatform,
  titleFromUrl,
  fetchFreeMetadata,
  autoOrganize,
  evaluateProcessingStatus
} from "./parser.js";
import { DriveService } from "./drive.js";
import { exportItemsToExcel, formatStatusLabel } from "./exporter.js";

const drive = new DriveService();

const STORAGE_KEYS = {
  WORKSPACES: "recall_studio_workspaces_v1",
  ACTIVE_WS: "recall_studio_active_ws_v1",
  LOCAL_ITEMS_PREFIX: "recall_studio_items_"
};

const state = {
  workspaces: [],
  activeWorkspaceId: "local-personal",
  activeDriveFileId: null,
  items: [],
  pendingFiles: [],
  activeTab: "items",
  filters: {
    search: "",
    platform: "All",
    category: "All",
    status: "All"
  }
};

// DOM references
const $ = (id) => document.getElementById(id);

function init() {
  populateCategorySelects();
  loadSavedWorkspaces();
  loadActiveWorkspaceItemsLocal();
  bindEvents();
  handleIncomingShareTarget();
  registerServiceWorker();
  renderAll();
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

function populateCategorySelects() {
  const catInput = $("categoryInput");
  catInput.innerHTML = `<option value="Auto">Auto-detect category</option>` +
    APP_CONFIG.DEFAULT_CATEGORIES.map((c) => `<option value="${c}">${c}</option>`).join("");

  const catFilter = $("categoryFilter");
  catFilter.innerHTML = `<option value="All">All Categories</option>` +
    APP_CONFIG.DEFAULT_CATEGORIES.map((c) => `<option value="${c}">${c}</option>`).join("");
}

function loadSavedWorkspaces() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.WORKSPACES);
    state.workspaces = raw ? JSON.parse(raw) : [];
  } catch {
    state.workspaces = [];
  }
  if (!state.workspaces.length) {
    state.workspaces = [
      {
        id: "local-personal",
        name: "Personal (Local)",
        type: "personal",
        folderId: null,
        webViewLink: "",
        canEdit: true
      }
    ];
  }
  const savedActive = localStorage.getItem(STORAGE_KEYS.ACTIVE_WS);
  state.activeWorkspaceId = state.workspaces.some((w) => w.id === savedActive)
    ? savedActive
    : state.workspaces[0].id;
}

function persistWorkspaces() {
  localStorage.setItem(STORAGE_KEYS.WORKSPACES, JSON.stringify(state.workspaces));
  localStorage.setItem(STORAGE_KEYS.ACTIVE_WS, state.activeWorkspaceId);
}

function getActiveWorkspace() {
  return state.workspaces.find((w) => w.id === state.activeWorkspaceId) || state.workspaces[0];
}

function loadActiveWorkspaceItemsLocal() {
  const ws = getActiveWorkspace();
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.LOCAL_ITEMS_PREFIX + ws.id);
    state.items = raw ? JSON.parse(raw) : [];
  } catch {
    state.items = [];
  }
}

function saveActiveWorkspaceItemsLocal() {
  const ws = getActiveWorkspace();
  localStorage.setItem(STORAGE_KEYS.LOCAL_ITEMS_PREFIX + ws.id, JSON.stringify(state.items));
}

async function syncWorkspaceFromDrive() {
  const ws = getActiveWorkspace();
  if (!drive.isSignedIn() || !ws?.folderId) {
    loadActiveWorkspaceItemsLocal();
    renderAll();
    return;
  }
  try {
    setSyncStatus("Syncing...", "Loading workspace from Google Drive...", true);
    const meta = await drive.getFolderMetadata(ws.folderId);
    ws.canEdit = meta.capabilities?.canEdit !== false;
    ws.webViewLink = meta.webViewLink || ws.webViewLink;
    persistWorkspaces();

    const { fileId, items } = await drive.loadWorkspaceItems(ws.folderId);
    state.activeDriveFileId = fileId;
    state.items = items;
    saveActiveWorkspaceItemsLocal();
    setSyncStatus("Synced with Google Drive", `${drive.user?.email || "Connected"}`, true);
    renderAll();
  } catch (err) {
    showToast(err.message || "Could not sync from Google Drive.");
    setSyncStatus("Sync Issue", err.message, false);
  }
}

async function persistActiveItems() {
  saveActiveWorkspaceItemsLocal();
  const ws = getActiveWorkspace();
  if (drive.isSignedIn() && ws?.folderId && ws.canEdit) {
    try {
      setSyncStatus("Saving...", "Updating items.json in Google Drive...", true);
      state.activeDriveFileId = await drive.saveWorkspaceItems(
        ws.folderId,
        state.activeDriveFileId,
        state.items
      );
      setSyncStatus("Synced with Google Drive", `Saved at ${new Date().toLocaleTimeString()}`, true);
    } catch (err) {
      showToast("Saved locally, Drive sync failed: " + err.message);
    }
  }
}

function bindEvents() {
  // Capture form submit
  $("captureForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    await handleSaveUrls();
  });

  // Attachment selection
  $("attachmentInput").addEventListener("change", (e) => {
    state.pendingFiles = Array.from(e.target.files || []);
    renderPendingFiles();
  });

  // Workspace switcher
  $("workspaceSelect").addEventListener("change", async (e) => {
    state.activeWorkspaceId = e.target.value;
    state.activeDriveFileId = null;
    persistWorkspaces();
    await syncWorkspaceFromDrive();
  });

  // Auth button
  $("authBtn").addEventListener("click", async () => {
    if (drive.isSignedIn()) {
      drive.signOut();
      setSyncStatus("Local Mode", "Signed out of Google Drive.", false);
      renderAll();
      showToast("Signed out.");
      return;
    }
    try {
      const user = await drive.signIn();
      showToast(`Signed in as ${user.name || user.email}`);
      const personalWs = await drive.ensurePersonalWorkspace();
      // Replace local-personal or upsert
      const idx = state.workspaces.findIndex((w) => w.id === "local-personal" || w.id === personalWs.id);
      if (idx >= 0) {
        state.workspaces[idx] = personalWs;
      } else {
        state.workspaces.unshift(personalWs);
      }
      state.activeWorkspaceId = personalWs.id;
      persistWorkspaces();
      await syncWorkspaceFromDrive();
    } catch (err) {
      if (err.message === "MISSING_CLIENT_ID") {
        openSettingsModal();
        showToast("Enter your free Google OAuth Client ID first.");
      } else {
        showToast(err.message);
      }
    }
  });

  // Export Excel
  $("exportExcelBtn").addEventListener("click", () => {
    const ws = getActiveWorkspace();
    const filtered = getFilteredItems();
    const fmt = exportItemsToExcel(filtered.length ? filtered : state.items, ws.name);
    showToast(`Exported ${fmt.toUpperCase()} for ${ws.name}.`);
  });

  // Settings Modal
  $("settingsBtn").addEventListener("click", openSettingsModal);
  $("closeSettingsBtn").addEventListener("click", closeSettingsModal);
  $("settingsModal").addEventListener("click", (e) => {
    if (e.target === $("settingsModal")) closeSettingsModal();
  });
  $("saveSettingsBtn").addEventListener("click", () => {
    drive.setClientId($("clientIdInput").value);
    closeSettingsModal();
    showToast("Client ID saved. Click 'Sign in with Google' to connect Drive.");
  });
  $("copyOriginBtn").addEventListener("click", () => {
    navigator.clipboard.writeText(window.location.origin);
    showToast("Origin copied to clipboard.");
  });

  // Tabs (Desktop + Mobile)
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeTab = btn.dataset.tab;
      renderTabs();
    });
  });

  // Filters
  $("searchInput").addEventListener("input", (e) => {
    state.filters.search = e.target.value;
    renderItems();
  });
  $("platformFilter").addEventListener("change", (e) => {
    state.filters.platform = e.target.value;
    renderItems();
  });
  $("categoryFilter").addEventListener("change", (e) => {
    state.filters.category = e.target.value;
    renderItems();
  });
  $("statusFilter").addEventListener("change", (e) => {
    state.filters.status = e.target.value;
    renderItems();
  });

  // Team Workspace actions
  $("createTeamBtn").addEventListener("click", handleCreateTeamWorkspace);
  $("joinTeamBtn").addEventListener("click", handleJoinTeamWorkspace);

  // Keyboard shortcut: "/" focuses search
  window.addEventListener("keydown", (e) => {
    if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
      e.preventDefault();
      $("searchInput").focus();
    }
  });
}

function handleIncomingShareTarget() {
  const params = new URLSearchParams(window.location.search);
  const sharedUrl = params.get("url") || params.get("share_url") || "";
  const sharedText = params.get("text") || "";
  const sharedTitle = params.get("title") || "";

  const detected = extractUrls(`${sharedUrl} ${sharedText}`);
  if (detected.length) {
    $("urlsInput").value = detected.join("\n");
    const extraNote = [sharedTitle, sharedText].filter(Boolean).join(" — ").trim();
    if (extraNote && !detected.includes(extraNote)) {
      $("notesInput").value = extraNote;
    }
    showToast("Shared link loaded — review and tap Save & Organize.");
    window.history.replaceState({}, document.title, window.location.pathname);
  }
}

async function handleSaveUrls() {
  const ws = getActiveWorkspace();
  if (!ws.canEdit) {
    showToast("This workspace is view-only.");
    return;
  }

  const rawUrls = $("urlsInput").value;
  const urls = extractUrls(rawUrls);
  if (!urls.length) {
    showToast("Please paste at least one valid URL.");
    return;
  }

  const saveBtn = $("saveBtn");
  saveBtn.disabled = true;
  saveBtn.textContent = "Organizing...";

  try {
    const notes = $("notesInput").value.trim();
    const explicitCategory = $("categoryInput").value;
    const explicitTags = $("tagsInput").value.split(",").map((s) => s.trim()).filter(Boolean);

    // Upload attachments once (if signed in to Drive)
    const uploadedAttachments = [];
    for (const file of state.pendingFiles) {
      if (drive.isSignedIn() && ws.folderId) {
        const uploaded = await drive.uploadAttachment(ws.folderId, file);
        uploadedAttachments.push({
          id: uploaded.id,
          name: uploaded.name,
          webViewLink: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`
        });
      } else {
        uploadedAttachments.push({
          id: "local-" + Date.now(),
          name: file.name + " (sign in to upload)",
          webViewLink: ""
        });
      }
    }

    for (const url of urls) {
      const platformInfo = detectPlatform(url);
      const metadata = await fetchFreeMetadata(url, platformInfo);
      const title = metadata?.title || titleFromUrl(url, platformInfo.platform);
      const org = autoOrganize({ url, title, notes, explicitCategory, explicitTags });
      const proc = evaluateProcessingStatus({
        platformInfo,
        metadata,
        notes,
        extractedPrompts: org.extractedPrompts
      });

      state.items.unshift({
        id: "item_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7),
        url,
        title,
        author: metadata?.author || "",
        thumbnail: metadata?.thumbnail || "",
        platform: platformInfo.platform,
        category: org.category,
        tags: org.tags,
        notes,
        extractedPrompts: org.extractedPrompts,
        status: proc.status,
        aiReason: proc.aiReason,
        attachments: uploadedAttachments,
        createdAt: new Date().toISOString()
      });
    }

    await persistActiveItems();

    $("captureForm").reset();
    state.pendingFiles = [];
    renderPendingFiles();
    renderAll();
    showToast(`Saved ${urls.length} item${urls.length > 1 ? "s" : ""}.`);
  } catch (err) {
    showToast("Save error: " + err.message);
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = "Save & Organize";
  }
}

async function handleCreateTeamWorkspace() {
  if (!drive.isSignedIn()) {
    showToast("Sign in with Google first to create a shared Drive Team Workspace.");
    return;
  }
  const name = $("newWorkspaceName").value.trim();
  if (!name) {
    showToast("Enter a name for the team workspace.");
    return;
  }
  try {
    const ws = await drive.createTeamWorkspace(name);
    state.workspaces.push(ws);
    state.activeWorkspaceId = ws.id;
    state.activeDriveFileId = null;
    persistWorkspaces();
    $("newWorkspaceName").value = "";
    await syncWorkspaceFromDrive();
    showToast(`Created Team Workspace "${name}". Share its Drive folder with teammates.`);
  } catch (err) {
    showToast(err.message);
  }
}

async function handleJoinTeamWorkspace() {
  if (!drive.isSignedIn()) {
    showToast("Sign in with Google first to join a shared Team Workspace.");
    return;
  }
  const raw = $("joinFolderId").value.trim();
  if (!raw) return;
  const match = raw.match(/folders\/([a-zA-Z0-9_-]+)/);
  const folderId = match ? match[1] : raw;

  try {
    const meta = await drive.getFolderMetadata(folderId);
    const ws = {
      id: meta.id,
      name: meta.name.replace(/^Team —\s*/i, ""),
      type: "team",
      folderId: meta.id,
      webViewLink: meta.webViewLink || `https://drive.google.com/drive/folders/${meta.id}`,
      canEdit: meta.capabilities?.canEdit !== false
    };
    if (!state.workspaces.some((w) => w.id === ws.id)) {
      state.workspaces.push(ws);
    }
    state.activeWorkspaceId = ws.id;
    state.activeDriveFileId = null;
    persistWorkspaces();
    $("joinFolderId").value = "";
    await syncWorkspaceFromDrive();
    showToast(`Joined "${ws.name}" (${ws.canEdit ? "Editor" : "Viewer"}).`);
  } catch (err) {
    showToast("Could not access folder. Make sure it is shared with your Google account.");
  }
}

function getFilteredItems() {
  const q = state.filters.search.trim().toLowerCase();
  return state.items.filter((item) => {
    if (state.filters.platform !== "All" && item.platform !== state.filters.platform) return false;
    if (state.filters.category !== "All" && item.category !== state.filters.category) return false;
    if (state.filters.status !== "All" && item.status !== state.filters.status) return false;
    if (!q) return true;
    const hay = [
      item.title,
      item.url,
      item.notes,
      item.category,
      item.platform,
      ...(item.tags || []),
      ...(item.extractedPrompts || [])
    ].join(" ").toLowerCase();
    return hay.includes(q);
  });
}

function renderAll() {
  renderTopbar();
  renderKpis();
  renderTabs();
  renderItems();
  renderPrompts();
  renderAiQueue();
  renderWorkspaces();
}

function renderTopbar() {
  const ws = getActiveWorkspace();
  $("workspaceSelect").innerHTML = state.workspaces
    .map((w) => `<option value="${w.id}" ${w.id === ws.id ? "selected" : ""}>${escapeHtml(w.name)}</option>`)
    .join("");

  const roleBadge = $("workspaceRoleBadge");
  roleBadge.textContent = ws.canEdit ? (ws.type === "team" ? "Editor" : "Owner") : "Viewer";
  roleBadge.className = "role-tag" + (ws.canEdit ? "" : " readonly");

  $("readonlyNotice").classList.toggle("hidden", ws.canEdit);
  $("saveBtn").disabled = !ws.canEdit;

  const authBtn = $("authBtn");
  authBtn.textContent = drive.isSignedIn() ? `Sign out (${drive.user?.given_name || "Google"})` : "Sign in with Google";
  authBtn.className = drive.isSignedIn() ? "btn" : "btn btn-primary";

  if (ws.webViewLink && drive.isSignedIn()) {
    $("driveFolderLinkWrap").classList.remove("hidden");
    $("driveFolderLink").href = ws.webViewLink;
  } else {
    $("driveFolderLinkWrap").classList.add("hidden");
  }
}

function renderKpis() {
  const total = state.items.length;
  const parsed = state.items.filter((i) => i.status === "parsed").length;
  const needsAi = state.items.filter((i) => i.status === "needs_ai").length;
  const prompts = state.items.reduce((acc, i) => acc + (i.extractedPrompts?.length || 0), 0);

  $("kpiTotal").textContent = total;
  $("kpiParsed").textContent = parsed;
  $("kpiNeedsAi").textContent = needsAi;
  $("kpiPrompts").textContent = prompts;
}

function renderTabs() {
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === state.activeTab);
  });
  ["items", "prompts", "ai", "workspaces"].forEach((tab) => {
    $(`view-${tab}`).classList.toggle("hidden", state.activeTab !== tab);
  });
}

function renderPendingFiles() {
  $("attachmentCount").textContent = state.pendingFiles.length
    ? `${state.pendingFiles.length} file(s) ready`
    : "";
  $("pendingAttachments").innerHTML = state.pendingFiles
    .map((f) => `<span class="tag-pill">${escapeHtml(f.name)}</span>`)
    .join("");
}

function renderItems() {
  const grid = $("itemsGrid");
  const ws = getActiveWorkspace();
  const filtered = getFilteredItems();

  if (!filtered.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">No saved items match your current filter. Paste a YouTube, Instagram, LinkedIn, or web URL above to start building your library.</div>`;
    return;
  }

  grid.innerHTML = filtered.map((item) => `
    <article class="item-card">
      <div class="item-top">
        <span class="badge badge-${item.platform.toLowerCase()}">${escapeHtml(item.platform)}</span>
        <span class="badge badge-${item.status}">${formatStatusLabel(item.status)}</span>
      </div>
      ${item.thumbnail ? `<img class="item-thumb" src="${escapeHtml(item.thumbnail)}" alt="" loading="lazy" />` : ""}
      <h3 class="item-title"><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a></h3>
      <div class="item-url">${escapeHtml(item.url)}</div>
      ${item.notes ? `<p class="item-notes">${escapeHtml(item.notes)}</p>` : ""}
      ${item.extractedPrompts?.length ? item.extractedPrompts.map((p) => `
        <div class="prompt-box">
          <strong>Prompt:</strong> ${escapeHtml(p)}
        </div>
      `).join("") : ""}
      ${item.aiReason ? `<div class="ai-note">${escapeHtml(item.aiReason)}</div>` : ""}
      <div class="pills">
        <span class="tag-pill">${escapeHtml(item.category)}</span>
        ${(item.tags || []).map((t) => `<span class="tag-pill">#${escapeHtml(t)}</span>`).join("")}
        ${(item.attachments || []).map((a) =>
          a.webViewLink
            ? `<a class="tag-pill" href="${escapeHtml(a.webViewLink)}" target="_blank" rel="noopener">📎 ${escapeHtml(a.name)}</a>`
            : `<span class="tag-pill">📎 ${escapeHtml(a.name)}</span>`
        ).join("")}
      </div>
      <div class="item-footer">
        <span>${new Date(item.createdAt).toLocaleDateString()}</span>
        <div class="item-actions">
          <a class="btn btn-sm" href="${escapeHtml(item.url)}" target="_blank" rel="noopener">Open ↗</a>
          ${ws.canEdit ? `<button class="btn btn-sm btn-danger" data-delete="${item.id}">Delete</button>` : ""}
        </div>
      </div>
    </article>
  `).join("");

  grid.querySelectorAll("[data-delete]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.items = state.items.filter((i) => i.id !== btn.dataset.delete);
      await persistActiveItems();
      renderAll();
      showToast("Item deleted.");
    });
  });
}

function renderPrompts() {
  const grid = $("promptsGrid");
  const allPrompts = [];
  for (const item of state.items) {
    for (const text of item.extractedPrompts || []) {
      allPrompts.push({ text, item });
    }
  }
  if (!allPrompts.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">No prompts extracted yet. Add a line starting with <strong>Prompt:</strong> or wrap text in triple backticks inside any saved item's notes.</div>`;
    return;
  }
  grid.innerHTML = allPrompts.map((entry, idx) => `
    <article class="item-card">
      <div class="item-top">
        <span class="badge badge-${entry.item.platform.toLowerCase()}">${escapeHtml(entry.item.platform)}</span>
        <span class="tag-pill">${escapeHtml(entry.item.category)}</span>
      </div>
      <div class="prompt-box">${escapeHtml(entry.text)}</div>
      <div class="item-footer">
        <a href="${escapeHtml(entry.item.url)}" target="_blank" rel="noopener">${escapeHtml(entry.item.title.slice(0, 36))} ↗</a>
        <button class="btn btn-sm" data-copy-prompt="${idx}">Copy Prompt</button>
      </div>
    </article>
  `).join("");

  grid.querySelectorAll("[data-copy-prompt]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = allPrompts[Number(btn.dataset.copyPrompt)];
      navigator.clipboard.writeText(p.text);
      showToast("Prompt copied to clipboard.");
    });
  });
}

function renderAiQueue() {
  const grid = $("aiQueueGrid");
  const queue = state.items.filter((i) => i.status === "needs_ai");
  if (!queue.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">All saved items are organized! Items from login-walled platforms (Instagram/LinkedIn) or YouTube videos without notes appear here when AI enrichment would help.</div>`;
    return;
  }
  grid.innerHTML = queue.map((item) => `
    <article class="item-card">
      <div class="item-top">
        <span class="badge badge-${item.platform.toLowerCase()}">${escapeHtml(item.platform)}</span>
        <span class="badge badge-needs_ai">Needs AI</span>
      </div>
      <h3 class="item-title"><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a></h3>
      <div class="ai-note">${escapeHtml(item.aiReason)}</div>
      <div class="item-footer">
        <a class="btn btn-sm" href="${escapeHtml(item.url)}" target="_blank" rel="noopener">Open ↗</a>
        <button class="btn btn-sm btn-primary" data-ai-copy="${item.id}">Copy AI Prompt</button>
      </div>
    </article>
  `).join("");

  grid.querySelectorAll("[data-ai-copy]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = queue.find((i) => i.id === btn.dataset.aiCopy);
      const prompt = `Summarize the key actionable insights, 3 tags, and any reusable AI prompts from this ${item.platform} link: ${item.url}`;
      navigator.clipboard.writeText(prompt);
      showToast("Analysis prompt copied — paste into any AI chat.");
    });
  });
}

function renderWorkspaces() {
  const list = $("workspaceList");
  list.innerHTML = state.workspaces.map((ws) => `
    <article class="item-card">
      <div class="item-top">
        <strong>${escapeHtml(ws.name)}</strong>
        <span class="role-tag ${ws.canEdit ? "" : "readonly"}">${ws.canEdit ? (ws.type === "team" ? "Editor" : "Owner") : "Viewer"}</span>
      </div>
      <div class="item-url">Type: ${ws.type === "team" ? "Shared Team Workspace" : "Personal Workspace"}</div>
      ${ws.folderId ? `<div class="item-url">Drive Folder ID: <span class="code-inline">${escapeHtml(ws.folderId)}</span></div>` : ""}
      <div class="item-footer">
        ${ws.webViewLink ? `<a href="${escapeHtml(ws.webViewLink)}" target="_blank" rel="noopener">Share in Drive ↗</a>` : `<span>Local only</span>`}
        ${ws.folderId ? `<button class="btn btn-sm" data-copy-folder="${escapeHtml(ws.folderId)}">Copy ID</button>` : ""}
      </div>
    </article>
  `).join("");

  list.querySelectorAll("[data-copy-folder]").forEach((btn) => {
    btn.addEventListener("click", () => {
      navigator.clipboard.writeText(btn.dataset.copyFolder);
      showToast("Drive Folder ID copied — share it with teammates.");
    });
  });
}

function openSettingsModal() {
  $("clientIdInput").value = drive.getClientId();
  $("currentOriginDisplay").textContent = window.location.origin;
  $("iosShortcutUrl").textContent = `${window.location.origin}${window.location.pathname}?share_url=[Shortcut Input]`;
  $("settingsModal").classList.add("open");
}

function closeSettingsModal() {
  $("settingsModal").classList.remove("open");
}

function setSyncStatus(label, detail, online) {
  $("syncStatusLabel").textContent = label;
  $("syncStatusDetail").textContent = " — " + detail;
  $("syncDot").classList.toggle("online", Boolean(online));
}

let toastTimer;
function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

init();

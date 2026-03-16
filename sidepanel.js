const elements = {
  backButton: document.querySelector("#back-button"),
  cancelButton: document.querySelector("#cancel-button"),
  editorDialog: document.querySelector("#editor-dialog"),
  editorForm: document.querySelector("#editor-form"),
  editorTitle: document.querySelector("#editor-title"),
  kindInput: document.querySelector("#kind-input"),
  locationLabel: document.querySelector("#location-label"),
  newBookmarkButton: document.querySelector("#new-bookmark-button"),
  newFolderButton: document.querySelector("#new-folder-button"),
  parentInput: document.querySelector("#parent-input"),
  refreshButton: document.querySelector("#refresh-button"),
  resetButton: document.querySelector("#reset-button"),
  searchInput: document.querySelector("#search-input"),
  statusMessage: document.querySelector("#status-message"),
  submitButton: document.querySelector("#submit-button"),
  titleInput: document.querySelector("#title-input"),
  treeRoot: document.querySelector("#tree-root"),
  urlField: document.querySelector("#url-field"),
  urlInput: document.querySelector("#url-input")
};

const state = {
  currentFolderId: "",
  editingNodeId: null,
  folderNodes: [],
  lastParentId: "",
  nodeMap: new Map(),
  rootNodes: [],
  searchQuery: ""
};

let pendingStatusTimeout = null;
let renderToken = 0;

document.addEventListener("DOMContentLoaded", async () => {
  bindEvents();
  await loadPreferences();
  await refreshTree({ announce: false });
  registerBookmarkListeners();
});

function bindEvents() {
  elements.backButton.addEventListener("click", navigateBack);
  elements.newBookmarkButton.addEventListener("click", () =>
    openCreateForm("bookmark", getDefaultCreateParentId())
  );
  elements.newFolderButton.addEventListener("click", () =>
    openCreateForm("folder", getDefaultCreateParentId())
  );
  elements.refreshButton.addEventListener("click", () => {
    refreshTree();
  });
  elements.cancelButton.addEventListener("click", closeEditor);
  elements.resetButton.addEventListener("click", handleResetEditor);
  elements.kindInput.addEventListener("change", updateEditorKindState);
  elements.searchInput.addEventListener(
    "input",
    debounce((event) => {
      state.searchQuery = event.target.value.trim();
      renderCurrentView();
    }, 120)
  );
  elements.editorForm.addEventListener("submit", handleSubmit);
  elements.treeRoot.addEventListener("click", handleTreeClick);
  document.addEventListener("click", handleDocumentClick);
}

function registerBookmarkListeners() {
  const refreshSoon = debounce(() => {
    refreshTree({ announce: false });
  }, 120);

  chrome.bookmarks.onCreated.addListener(refreshSoon);
  chrome.bookmarks.onChanged.addListener(refreshSoon);
  chrome.bookmarks.onChildrenReordered.addListener(refreshSoon);
  chrome.bookmarks.onImportEnded.addListener(refreshSoon);
  chrome.bookmarks.onMoved.addListener(refreshSoon);
  chrome.bookmarks.onRemoved.addListener(refreshSoon);
}

async function loadPreferences() {
  const { currentFolderId = "", lastParentId = "" } = await chrome.storage.local.get([
    "currentFolderId",
    "lastParentId"
  ]);

  state.currentFolderId = currentFolderId;
  state.lastParentId = lastParentId;
}

async function refreshTree({ announce = true } = {}) {
  try {
    const tree = await chrome.bookmarks.getTree();
    const root = tree[0];

    state.rootNodes = root?.children ?? [];
    rebuildIndexes(root);
    ensureCurrentFolder();
    populateParentOptions();
    await renderCurrentView();

    if (announce) {
      showStatus("Bookmark library refreshed.");
    }
  } catch (error) {
    console.error("Unable to refresh bookmarks.", error);
    showStatus("Unable to load bookmarks.", "warning");
  }
}

function rebuildIndexes(root) {
  state.nodeMap = new Map();
  state.folderNodes = [];

  traverseTree(root, (node) => {
    state.nodeMap.set(node.id, node);
    if (!node.url) {
      state.folderNodes.push(node);
    }
  });
}

function traverseTree(node, visit) {
  if (!node) {
    return;
  }

  visit(node);
  for (const child of node.children ?? []) {
    traverseTree(child, visit);
  }
}

function ensureCurrentFolder() {
  const validFolder = state.nodeMap.get(state.currentFolderId);
  if (validFolder && !validFolder.url) {
    return;
  }

  state.currentFolderId = state.nodeMap.has("0")
    ? "0"
    : state.rootNodes.find((node) => !node.url)?.id ?? "";
}

function populateParentOptions(excludedNodeId = null) {
  const blockedIds = excludedNodeId ? collectDescendantIds(excludedNodeId) : new Set();
  if (excludedNodeId) {
    blockedIds.add(excludedNodeId);
  }

  const folderOptions = state.folderNodes
    .filter((node) => node.id !== "0" && !blockedIds.has(node.id))
    .sort((left, right) => getFolderPath(left.id).localeCompare(getFolderPath(right.id)));

  elements.parentInput.innerHTML = folderOptions
    .map(
      (node) =>
        `<option value="${escapeHtml(node.id)}">${escapeHtml(getFolderPath(node.id))}</option>`
    )
    .join("");

  if (folderOptions.length === 0) {
    elements.parentInput.innerHTML = '<option value="">No folders available</option>';
    elements.parentInput.disabled = true;
    return;
  }

  elements.parentInput.disabled = false;
  const preferredParentId = resolveParentId(
    excludedNodeId ? state.nodeMap.get(excludedNodeId)?.parentId : state.currentFolderId || state.lastParentId,
    folderOptions
  );
  elements.parentInput.value = preferredParentId;
}

function resolveParentId(candidateId, folderOptions) {
  if (candidateId && folderOptions.some((node) => node.id === candidateId)) {
    return candidateId;
  }

  if (state.lastParentId && folderOptions.some((node) => node.id === state.lastParentId)) {
    return state.lastParentId;
  }

  return folderOptions[0]?.id ?? "";
}

function getDefaultCreateParentId() {
  if (state.currentFolderId && state.currentFolderId !== "0") {
    return state.currentFolderId;
  }

  if (state.lastParentId) {
    return state.lastParentId;
  }

  return state.rootNodes.find((node) => !node.url)?.id ?? "";
}

function collectDescendantIds(nodeId) {
  const descendantIds = new Set();
  const node = state.nodeMap.get(nodeId);
  if (!node) {
    return descendantIds;
  }

  const queue = [...(node.children ?? [])];
  while (queue.length > 0) {
    const current = queue.shift();
    descendantIds.add(current.id);
    queue.push(...(current.children ?? []));
  }

  return descendantIds;
}

function getSelectableFolders(excludedNodeId = null) {
  const blockedIds = excludedNodeId ? collectDescendantIds(excludedNodeId) : new Set();
  if (excludedNodeId) {
    blockedIds.add(excludedNodeId);
  }

  return state.folderNodes.filter((node) => node.id !== "0" && !blockedIds.has(node.id));
}

function openCreateForm(kind, parentId = state.currentFolderId || state.lastParentId) {
  state.editingNodeId = null;
  elements.editorForm.dataset.mode = "create";
  elements.kindInput.disabled = false;
  elements.kindInput.value = kind;
  elements.titleInput.value = "";
  elements.urlInput.value = "";
  elements.editorTitle.textContent = kind === "folder" ? "Create folder" : "Create bookmark";
  populateParentOptions();
  if (parentId) {
    elements.parentInput.value = resolveParentId(parentId, getSelectableFolders());
  }
  updateEditorKindState();
  openEditorDialog();
  elements.titleInput.focus();
}

function openEditForm(node) {
  if (isProtectedFolder(node)) {
    showStatus("Chrome's built-in root folders can only be managed from inside, not renamed here.", "warning");
    return;
  }

  state.editingNodeId = node.id;
  elements.editorForm.dataset.mode = "edit";
  elements.kindInput.value = node.url ? "bookmark" : "folder";
  elements.kindInput.disabled = true;
  elements.titleInput.value = node.title ?? "";
  elements.urlInput.value = node.url ?? "";
  elements.editorTitle.textContent = node.url ? "Edit bookmark" : "Edit folder";
  populateParentOptions(node.id);
  if (node.parentId && !elements.parentInput.disabled) {
    elements.parentInput.value = resolveParentId(node.parentId, getSelectableFolders(node.id));
  }
  updateEditorKindState();
  openEditorDialog();
  elements.titleInput.focus();
}

function closeEditor() {
  state.editingNodeId = null;
  elements.editorForm.dataset.mode = "create";
  elements.kindInput.disabled = false;
  elements.editorForm.reset();
  elements.kindInput.value = "bookmark";
  elements.editorTitle.textContent = "Create bookmark";
  populateParentOptions();
  updateEditorKindState();
  if (elements.editorDialog.open) {
    elements.editorDialog.close();
  }
}

function openEditorDialog() {
  if (!elements.editorDialog.open) {
    elements.editorDialog.showModal();
  }
}

function handleResetEditor() {
  if (state.editingNodeId) {
    const node = state.nodeMap.get(state.editingNodeId);
    if (node) {
      openEditForm(node);
      return;
    }
  }

  openCreateForm(elements.kindInput.value || "bookmark", state.currentFolderId);
}

function updateEditorKindState() {
  const isFolder = elements.kindInput.value === "folder";
  elements.urlField.hidden = isFolder;
  elements.urlInput.required = !isFolder;
  elements.submitButton.textContent =
    elements.editorForm.dataset.mode === "edit" ? "Update" : "Save";
}

async function handleSubmit(event) {
  event.preventDefault();

  const mode = elements.editorForm.dataset.mode;
  const kind = elements.kindInput.value;
  const title = elements.titleInput.value.trim();
  const parentId = elements.parentInput.value;
  const urlValue = elements.urlInput.value.trim();

  if (!title) {
    showStatus("Give the item a title first.", "warning");
    elements.titleInput.focus();
    return;
  }

  if (!parentId) {
    showStatus("Choose a parent folder first.", "warning");
    return;
  }

  try {
    if (mode === "create") {
      const createdNode = await chrome.bookmarks.create({
        parentId,
        title,
        ...(kind === "bookmark" ? { url: normalizeUrl(urlValue) } : {})
      });

      state.lastParentId = parentId;
      await chrome.storage.local.set({ lastParentId: parentId });
      await refreshTree({ announce: false });
      closeEditor();
      revealNode(createdNode.id);
      showStatus(kind === "folder" ? "Folder created." : "Bookmark created.");
      return;
    }

    const editingNode = state.nodeMap.get(state.editingNodeId);
    if (!editingNode) {
      showStatus("That item no longer exists.", "warning");
      await refreshTree({ announce: false });
      closeEditor();
      return;
    }

    await chrome.bookmarks.update(state.editingNodeId, {
      title,
      ...(editingNode.url ? { url: normalizeUrl(urlValue) } : {})
    });

    if (editingNode.parentId !== parentId) {
      await chrome.bookmarks.move(state.editingNodeId, { parentId });
    }

    state.lastParentId = parentId;
    await chrome.storage.local.set({ lastParentId: parentId });
    await refreshTree({ announce: false });
    closeEditor();
    revealNode(state.editingNodeId);
    showStatus(editingNode.url ? "Bookmark updated." : "Folder updated.");
  } catch (error) {
    console.error("Unable to save bookmark data.", error);
    showStatus(error.message || "Unable to save the bookmark.", "warning");
  }
}

function normalizeUrl(value) {
  if (!value.trim()) {
    throw new Error("Add a URL for this bookmark.");
  }

  try {
    return new URL(value).toString();
  } catch (error) {
    return new URL(`https://${value}`).toString();
  }
}

function handleDocumentClick(event) {
  if (!event.target.closest(".item-menu")) {
    closeAllMenus();
  }
}

function handleTreeClick(event) {
  const menuSummary = event.target.closest(".item-menu summary");
  if (menuSummary) {
    event.preventDefault();
    event.stopPropagation();

    const menu = menuSummary.parentElement;
    const nextState = !menu.open;
    closeAllMenus();
    menu.open = nextState;
    return;
  }

  const actionTarget = event.target.closest("[data-action]");
  if (actionTarget) {
    const { action, nodeId, kind } = actionTarget.dataset;
    if (!action || !nodeId) {
      return;
    }

    const node = state.nodeMap.get(nodeId);
    if (!node) {
      showStatus("That bookmark no longer exists.", "warning");
      refreshTree({ announce: false });
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    const openMenu = actionTarget.closest(".item-menu");
    if (openMenu?.open) {
      openMenu.open = false;
    }

    if (action === "open" && node.url) {
      window.open(node.url, "_blank", "noopener,noreferrer");
      return;
    }

    if (action === "open-folder" && !node.url) {
      navigateToFolder(node.id, { clearSearch: true });
      return;
    }

    if (action === "show-folder" && node.url) {
      navigateToFolder(node.parentId, { clearSearch: true, focusNodeId: node.id });
      return;
    }

    if (action === "edit") {
      openEditForm(node);
      return;
    }

    if (action === "create-inside") {
      openCreateForm(kind || "bookmark", node.id);
      return;
    }

    if (action === "delete") {
      deleteNode(node);
      return;
    }

    if (action === "reveal") {
      revealNode(node.id, { fromSearch: true });
    }

    return;
  }

  const row = event.target.closest("[data-node-id]");
  if (!row || event.target.closest(".item-menu")) {
    return;
  }

  const node = state.nodeMap.get(row.dataset.nodeId);
  if (!node) {
    return;
  }

  if (node.url) {
    window.open(node.url, "_blank", "noopener,noreferrer");
    return;
  }

  navigateToFolder(node.id, { clearSearch: Boolean(state.searchQuery) });
}

function closeAllMenus() {
  elements.treeRoot.querySelectorAll(".item-menu[open]").forEach((menu) => {
    menu.open = false;
  });
}

async function deleteNode(node) {
  if (isProtectedFolder(node)) {
    showStatus("Chrome's built-in root folders can't be deleted from the extension.", "warning");
    return;
  }

  const noun = node.url ? "bookmark" : "folder";
  const confirmed = window.confirm(`Delete this ${noun}: "${node.title || "Untitled"}"?`);
  if (!confirmed) {
    return;
  }

  try {
    if (node.url) {
      await chrome.bookmarks.remove(node.id);
    } else {
      await chrome.bookmarks.removeTree(node.id);
    }

    await refreshTree({ announce: false });
    showStatus(noun === "folder" ? "Folder deleted." : "Bookmark deleted.");
    if (state.editingNodeId === node.id) {
      closeEditor();
    }
  } catch (error) {
    console.error("Unable to delete bookmark item.", error);
    showStatus(`Unable to delete the ${noun}.`, "warning");
  }
}

async function renderCurrentView() {
  const token = ++renderToken;
  const query = state.searchQuery.trim();

  updateLocationLabel(query);

  if (!query) {
    renderFolderPage();
    return;
  }

  try {
    const results = await chrome.bookmarks.search(query);
    if (token !== renderToken) {
      return;
    }

    renderSearchResults(results.filter((node) => node.id !== "0"));
  } catch (error) {
    console.error("Unable to search bookmarks.", error);
    showStatus("Unable to search bookmarks.", "warning");
  }
}

function renderFolderPage() {
  const currentFolder = state.nodeMap.get(state.currentFolderId);
  const children = currentFolder?.children ?? [];

  if (!currentFolder) {
    elements.treeRoot.innerHTML = `
      <div class="empty-state">
        <p>No bookmark folders are available yet.</p>
      </div>
    `;
    return;
  }

  if (children.length === 0) {
    elements.treeRoot.innerHTML = `
      <div class="empty-state">
        <p>This folder is empty.</p>
      </div>
    `;
    return;
  }

  elements.treeRoot.innerHTML = children.map((node) => renderFolderPageNode(node)).join("");
}

function renderFolderPageNode(node) {
  if (node.url) {
    return renderBookmark(node);
  }

  const protectedFolder = isProtectedFolder(node);
  return `
    <article class="folder-row" data-node-id="${escapeHtml(node.id)}">
      <div class="folder-copy">
        <div class="folder-main">
          <span class="folder-title">${escapeHtml(node.title || "Untitled folder")}</span>
        </div>
      </div>
      ${renderMenu([
        {
          action: "open-folder",
          label: "Open folder",
          nodeId: node.id
        },
        {
          action: "create-inside",
          label: "Add bookmark",
          nodeId: node.id,
          kind: "bookmark"
        },
        {
          action: "create-inside",
          label: "Add folder",
          nodeId: node.id,
          kind: "folder"
        },
        ...(
          protectedFolder
            ? []
            : [
                {
                  action: "edit",
                  label: "Rename",
                  nodeId: node.id
                },
                {
                  action: "delete",
                  label: "Delete",
                  nodeId: node.id,
                  tone: "danger"
                }
              ]
        )
      ])}
    </article>
  `;
}

function renderBookmark(node) {
  return `
    <article class="bookmark-row" data-node-id="${escapeHtml(node.id)}">
      <div class="bookmark-copy">
        <div class="bookmark-main">
          <span class="bookmark-title">${escapeHtml(node.title || "Untitled bookmark")}</span>
        </div>
        <span class="bookmark-url">${escapeHtml(node.url || "")}</span>
      </div>
      ${renderMenu([
        {
          action: "open",
          label: "Open",
          nodeId: node.id
        },
        {
          action: "show-folder",
          label: "Show folder",
          nodeId: node.id
        },
        {
          action: "edit",
          label: "Edit",
          nodeId: node.id
        },
        {
          action: "delete",
          label: "Delete",
          nodeId: node.id,
          tone: "danger"
        }
      ])}
    </article>
  `;
}

function renderSearchResults(results) {
  if (results.length === 0) {
    elements.treeRoot.innerHTML = `
      <div class="empty-state">
        <p>No bookmarks or folders match that search.</p>
      </div>
    `;
    return;
  }

  const sortedResults = [...results].sort((left, right) =>
    getFullPath(left.id).localeCompare(getFullPath(right.id))
  );

  elements.treeRoot.innerHTML = sortedResults
    .map((node) => {
      const isBookmark = Boolean(node.url);
      const path = isBookmark ? getFolderPath(node.parentId) : getFolderPath(node.id);
      const protectedFolder = isProtectedFolder(node);

      return `
        <article class="search-row" data-node-id="${escapeHtml(node.id)}">
          <div class="search-copy">
            <div class="${isBookmark ? "bookmark-main" : "folder-main"}">
              <span class="bookmark-title">${escapeHtml(node.title || (isBookmark ? "Untitled bookmark" : "Untitled folder"))}</span>
            </div>
            <span class="item-path">${escapeHtml(path)}</span>
            ${isBookmark ? `<span class="bookmark-url">${escapeHtml(node.url)}</span>` : ""}
          </div>
          ${renderMenu([
            ...(isBookmark
              ? [
                  {
                    action: "open",
                    label: "Open",
                    nodeId: node.id
                  },
                  {
                    action: "show-folder",
                    label: "Show folder",
                    nodeId: node.id
                  }
                ]
              : [
                  {
                    action: "open-folder",
                    label: "Open folder",
                    nodeId: node.id
                  },
                  {
                    action: "create-inside",
                    label: "Add bookmark",
                    nodeId: node.id,
                    kind: "bookmark"
                  },
                  {
                    action: "create-inside",
                    label: "Add folder",
                    nodeId: node.id,
                    kind: "folder"
                  }
                ]),
            ...(
              protectedFolder
                ? []
                : [
                    {
                      action: "edit",
                      label: "Edit",
                      nodeId: node.id
                    },
                    {
                      action: "delete",
                      label: "Delete",
                      nodeId: node.id,
                      tone: "danger"
                    }
                  ]
            )
          ])}
        </article>
      `;
    })
    .join("");
}

function revealNode(nodeId, { fromSearch = false } = {}) {
  const targetNode = state.nodeMap.get(nodeId);
  if (!targetNode) {
    return;
  }

  const targetFolderId = targetNode.url ? targetNode.parentId : targetNode.id;
  navigateToFolder(targetFolderId, { clearSearch: fromSearch, focusNodeId: nodeId });
}

function navigateToFolder(folderId, { clearSearch = false, focusNodeId = null } = {}) {
  if (!folderId || !state.nodeMap.has(folderId)) {
    return;
  }

  state.currentFolderId = folderId;
  chrome.storage.local.set({ currentFolderId: folderId });

  if (clearSearch) {
    renderToken += 1;
    state.searchQuery = "";
    elements.searchInput.value = "";
  }

  closeAllMenus();
  renderCurrentView();

  if (focusNodeId) {
    requestAnimationFrame(() => {
      const target = elements.treeRoot.querySelector(`[data-node-id="${CSS.escape(focusNodeId)}"]`);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }
}

function navigateBack() {
  const currentFolder = state.nodeMap.get(state.currentFolderId);
  if (!currentFolder?.parentId) {
    return;
  }

  navigateToFolder(currentFolder.parentId);
}

function updateLocationLabel(query) {
  if (query) {
    elements.locationLabel.textContent = "Search results";
    elements.backButton.hidden = true;
    return;
  }

  const currentFolder = state.nodeMap.get(state.currentFolderId);
  elements.locationLabel.textContent = currentFolder ? getFolderPath(currentFolder.id) : "Bookmarks";
  elements.backButton.hidden = !currentFolder?.parentId;
}

function getFolderPath(folderId) {
  const parts = [];
  let currentId = folderId;

  while (currentId && currentId !== "0") {
    const node = state.nodeMap.get(currentId);
    if (!node) {
      break;
    }

    if (!node.url) {
      parts.unshift(node.title || "Untitled folder");
    }
    currentId = node.parentId;
  }

  return parts.join(" / ") || "Bookmarks";
}

function getFullPath(nodeId) {
  const node = state.nodeMap.get(nodeId);
  if (!node) {
    return "";
  }

  if (node.url) {
    return `${getFolderPath(node.parentId)} / ${node.title || "Untitled bookmark"}`;
  }

  return getFolderPath(node.id);
}

function isProtectedFolder(node) {
  return Boolean(node && !node.url && node.parentId === "0");
}

function showStatus(message, tone = "info") {
  if (pendingStatusTimeout) {
    window.clearTimeout(pendingStatusTimeout);
  }

  elements.statusMessage.textContent = message;
  elements.statusMessage.dataset.tone = tone;
  elements.statusMessage.classList.add("is-visible");

  pendingStatusTimeout = window.setTimeout(() => {
    elements.statusMessage.classList.remove("is-visible");
  }, 2400);
}

function debounce(callback, delay) {
  let timeoutId = null;

  return (...args) => {
    if (timeoutId) {
      window.clearTimeout(timeoutId);
    }

    timeoutId = window.setTimeout(() => {
      callback(...args);
    }, delay);
  };
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderMenu(items) {
  return `
    <details class="item-menu">
      <summary aria-label="More actions">
        <span class="menu-dots">⋮</span>
      </summary>
      <div class="menu-popover">
        ${items
          .map(
            ({ action, kind, label, nodeId, tone }) => `
              <button
                class="menu-item"
                type="button"
                data-action="${escapeHtml(action)}"
                data-node-id="${escapeHtml(nodeId)}"
                ${kind ? `data-kind="${escapeHtml(kind)}"` : ""}
                ${tone ? `data-tone="${escapeHtml(tone)}"` : ""}
              >
                ${escapeHtml(label)}
              </button>
            `
          )
          .join("")}
      </div>
    </details>
  `;
}

// The options page: browse, edit and delete bindings by scope. Changes go to
// the service worker (see core/store.js), which applies them one at a time.

import { COMMANDS } from "../core/commands.js";
import { LEADER, originalDefault } from "../core/defaults.js";
import { formatHotkey, hotkeyFromEvent, isModifierKey, sameHotkey } from "../core/hotkey.js";
import { MODES, actionLabel, convertAction, convertibleTypes, modeOf } from "../core/schema.js";
import { ALL_PAGES } from "../core/scope.js";
import { deleteBinding, importBackup, loadBindings, onBindingsChange, putBinding, resetDefault, setDefault, storageGet, storageSet } from "../core/storage.js";
import { resolveTheme } from "../core/themes.js";

const BUILTIN_SCOPE = "__builtin__";

const TYPE_LABELS = {
  click: "click",
  toggle: "toggle",
  autoClick: "auto click",
  emulate: "emulate key",
  hint: "hint",
  builtin: "command",
};

const state = {
  bindings: [],
  overrides: {},
  defaults: [],
  selectedScope: null,
  editingId: null,
  note: null, // { id, text } shown under the edit panel after a save
};

const $ = (id) => document.getElementById(id);

function applyTheme(name) {
  const theme = resolveTheme(name);
  const el = document.documentElement;
  const vars = { "--bg": "bg", "--bg-deep": "bgDeep", "--text": "text", "--muted": "muted", "--accent": "accent", "--accent-glow": "accentGlow", "--highlight": "highlight" };
  el.classList.toggle("bindy-theme-arc", theme.name === "Arc");
  for (const [prop, key] of Object.entries(vars)) {
    if (theme.name === "Arc") el.style.removeProperty(prop);
    else el.style.setProperty(prop, theme[key]);
  }
}

// --- Init ---

async function init() {
  const prefs = await storageGet({ theme: "Skeletor", layout: "sidebar" });
  applyTheme(prefs.theme);
  const themeSelect = $("theme-select");
  const layoutSelect = $("layout-select");
  themeSelect.value = prefs.theme;
  layoutSelect.value = prefs.layout;
  themeSelect.addEventListener("change", () => {
    storageSet({ theme: themeSelect.value });
    applyTheme(themeSelect.value);
  });
  layoutSelect.addEventListener("change", () => storageSet({ layout: layoutSelect.value }));

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.theme) {
      themeSelect.value = changes.theme.newValue;
      applyTheme(changes.theme.newValue);
    }
    if (changes.layout) layoutSelect.value = changes.layout.newValue;
  });

  onBindingsChange(setState);
  setUpBackup();
  setUpLeader();

  document.addEventListener("click", (e) => {
    if (!state.editingId) return;
    if (!e.target.closest(".binding-row") && !e.target.closest("#edit-panel")) closeEditPanel();
  });

  setState(await loadBindings());
  const firstUser = sortedScopes().find((s) => s !== BUILTIN_SCOPE);
  selectScope(firstUser || BUILTIN_SCOPE);
}

function setState({ bindings, overrides, defaults }) {
  Object.assign(state, { bindings, overrides, defaults });
  renderLeader();
  if (state.selectedScope && state.selectedScope !== BUILTIN_SCOPE && !bindingsIn(state.selectedScope).length) {
    state.selectedScope = sortedScopes().find((s) => s !== BUILTIN_SCOPE) || BUILTIN_SCOPE;
  }
  if (state.editingId && !findEditing()) state.editingId = null;
  renderScopeList();
  renderBindings();
  renderEditPanel();
}

function bindingsIn(scope) {
  if (scope === BUILTIN_SCOPE) return state.defaults;
  return state.bindings.filter((b) => b.scope === scope);
}

function findEditing() {
  return [...state.defaults, ...state.bindings].find((b) => b.id === state.editingId) || null;
}

// --- Scope list ---

function sortedScopes() {
  const scopes = [...new Set(state.bindings.map((b) => b.scope))].sort((a, b) => {
    if (a === ALL_PAGES) return -1;
    if (b === ALL_PAGES) return 1;
    return a.localeCompare(b);
  });
  return [BUILTIN_SCOPE, ...scopes];
}

function scopeLabel(scope) {
  if (scope === BUILTIN_SCOPE) return "Bindy Defaults";
  if (scope === ALL_PAGES) return "All pages";
  return scope;
}

function scopeHint(scope) {
  if (scope === BUILTIN_SCOPE) return "Default keybinds — active on every page";
  if (scope === ALL_PAGES) return "Active on every page";
  return `Active on ${scope} and the pages below it`;
}

function renderScopeList() {
  const list = $("scope-list");
  list.textContent = "";
  for (const scope of sortedScopes()) {
    const item = document.createElement("div");
    item.className = "scope-item" + (scope === state.selectedScope ? " scope-item--active" : "");
    const label = document.createElement("span");
    label.className = "scope-label";
    label.textContent = scopeLabel(scope);
    const badge = document.createElement("span");
    badge.className = "scope-badge";
    badge.textContent = bindingsIn(scope).length;
    item.append(label, badge);
    item.addEventListener("click", () => selectScope(scope));
    list.appendChild(item);
  }
}

function selectScope(scope) {
  state.selectedScope = scope;
  state.editingId = null;
  renderScopeList();
  renderBindings();
  renderEditPanel();
}

// --- Bindings table ---

function typeLabel(b) {
  return b.action.type === "builtin" || b.action.type === "emulate"
    ? actionLabel(b.action)
    : TYPE_LABELS[b.action.type] || b.action.type;
}

function renderBindings() {
  const scope = state.selectedScope;
  const placeholder = $("bindings-placeholder");
  const table = $("bindings-table");
  if (!scope) {
    placeholder.textContent = "Select a page from the sidebar";
    placeholder.style.display = "";
    table.style.display = "none";
    $("scope-title").textContent = "Select a page";
    $("scope-hint").textContent = "";
    return;
  }

  const isBuiltin = scope === BUILTIN_SCOPE;
  const bindings = bindingsIn(scope);
  $("scope-title").textContent = scopeLabel(scope);
  $("scope-hint").textContent = scopeHint(scope);
  const tbody = $("bindings-body");
  tbody.textContent = "";

  if (!bindings.length) {
    placeholder.textContent = "No bindings for this scope";
    placeholder.style.display = "";
    table.style.display = "none";
    return;
  }
  placeholder.style.display = "none";
  table.style.display = "";

  for (const b of bindings) {
    const row = tbody.insertRow();
    row.className = "binding-row";
    row.dataset.id = b.id;
    if (b.id === state.editingId) row.classList.add("binding-row--active");
    if (!b.enabled) row.classList.add("binding-row--disabled");

    const hotkeyTd = row.insertCell();
    hotkeyTd.className = "col-hotkey";
    const chip = document.createElement("span");
    chip.className = "hotkey-chip";
    chip.textContent = formatHotkey(b.hotkey);
    hotkeyTd.appendChild(chip);

    const nameTd = row.insertCell();
    nameTd.className = "col-name";
    nameTd.textContent = b.name;

    row.insertCell().textContent = typeLabel(b);
    row.cells[2].className = "col-type";
    row.insertCell().textContent = modeOf(b).label.toLowerCase();
    row.cells[3].className = "col-mode";
    row.insertCell().textContent = isBuiltin ? "all pages" : b.scope;
    row.cells[4].className = "col-scope";

    const delTd = row.insertCell();
    delTd.className = "col-del";
    if (!isBuiltin) {
      const delBtn = document.createElement("button");
      delBtn.className = "del-btn";
      delBtn.textContent = "×";
      delBtn.title = "Delete";
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteBinding(b.id);
      });
      delTd.appendChild(delBtn);
    }
    row.addEventListener("click", () => openEditPanel(b.id));
  }
}

// --- Edit panel ---

function openEditPanel(id) {
  state.editingId = id;
  state.note = null;
  renderBindings();
  renderEditPanel();
}

function closeEditPanel() {
  state.editingId = null;
  state.note = null;
  renderBindings();
  renderEditPanel();
}

function conflictNote(res) {
  if (!res?.ok) return `Not saved: ${res?.error || "unknown error"}`;
  if (!res.conflicts?.length) return null;
  const names = res.conflicts.map((c) => `"${c.name}" (${scopeLabel(c.scope)})`).join(", ");
  return `Also bound: ${names}. On pages where both apply, the more specific scope wins.`;
}

function renderEditPanel() {
  const panel = $("edit-panel");
  const body = $("edit-panel-body");
  // Don't rebuild while the user is typing in a field of this panel.
  if (panel.contains(document.activeElement) && document.activeElement.tagName === "INPUT" && panel.dataset.id === state.editingId) {
    return;
  }
  const b = findEditing();
  body.textContent = "";
  panel.dataset.id = b ? b.id : "";
  if (!b) {
    panel.style.display = "none";
    return;
  }
  panel.style.display = "";

  const isBuiltin = !!b.builtin;
  async function save(patch) {
    let res;
    if (isBuiltin) res = await setDefault(b.action.name, patch);
    // Start from the stored binding: an earlier field may have changed it.
    else res = await putBinding({ ...(findEditing() || b), ...patch });
    state.note = { id: b.id, text: conflictNote(res) };
    renderEditPanel();
  }

  if (!isBuiltin) {
    body.appendChild(field("Name", () => {
      const input = document.createElement("input");
      input.type = "text";
      input.value = b.name;
      input.addEventListener("change", () => save({ name: input.value.trim() || b.name }));
      return input;
    }));
  }

  body.appendChild(field("Hotkey", () => hotkeyCapture(b.hotkey, (hotkey) => save({ hotkey })), "Click, then press the new key"));
  const isLeader = isBuiltin && b.action.name === LEADER;

  if (!isBuiltin) {
    body.appendChild(field("Type", () => {
      const sel = document.createElement("select");
      for (const t of convertibleTypes(b.action)) {
        const opt = new Option(TYPE_LABELS[t] || t, t, false, t === b.action.type);
        sel.appendChild(opt);
      }
      sel.disabled = sel.options.length < 2;
      sel.addEventListener("change", () => save({ action: convertAction(b.action, sel.value) }));
      return sel;
    }, "Other types need a new binding"));
  }

  if (!isBuiltin && b.action.type === "builtin") {
    body.appendChild(field("Command", () => {
      const sel = document.createElement("select");
      const groups = new Map();
      for (const c of COMMANDS.filter((c) => !c.hidden || c.name === b.action.name)) {
        if (!groups.has(c.group)) groups.set(c.group, sel.appendChild(Object.assign(document.createElement("optgroup"), { label: c.group })));
        groups.get(c.group).appendChild(new Option(c.label, c.name, false, c.name === b.action.name));
      }
      sel.addEventListener("change", () => save({ action: { type: "builtin", name: sel.value } }));
      return sel;
    }));
  }

  if (!isLeader) body.appendChild(field("Mode", () => {
    const sel = document.createElement("select");
    const current = modeOf(b);
    MODES.forEach((m, i) => sel.appendChild(new Option(`${m.label} · ${m.hint}`, String(i), false, m === current)));
    sel.addEventListener("change", () => {
      const m = MODES[Number(sel.value)];
      save({ trigger: m.trigger, show: m.show });
    });
    return sel;
  }));

  if (!isBuiltin) {
    body.appendChild(field("Scope", () => {
      const input = document.createElement("input");
      input.type = "text";
      input.value = b.scope;
      input.addEventListener("change", async () => {
        const scope = input.value.trim();
        if (!scope || scope === b.scope) return;
        await save({ scope });
        selectScope(scope);
        openEditPanel(b.id);
      });
      return input;
    }, "/ for every page, host/ for a site, or host/path"));
  }

  if (!isLeader) body.appendChild(field("Enabled", () => {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = b.enabled;
    box.addEventListener("change", () => save({ enabled: box.checked }));
    return box;
  }));

  if (state.note?.id === b.id && state.note.text) {
    const n = document.createElement("div");
    n.className = "conflict-note";
    n.textContent = state.note.text;
    body.appendChild(n);
  }

  const actions = document.createElement("div");
  actions.className = "edit-actions";
  if (isBuiltin) {
    const original = originalDefault(b.action.name);
    const overridden = state.overrides[b.action.name] && (
      !sameHotkey(original.hotkey, b.hotkey) || original.trigger !== b.trigger || original.show !== b.show || original.enabled !== b.enabled
    );
    if (overridden) {
      actions.appendChild(button(`Reset to ${formatHotkey(original.hotkey)}`, () => resetDefault(b.action.name)));
    }
  } else {
    actions.appendChild(button("Delete binding", () => deleteBinding(b.id)));
  }
  body.appendChild(actions);
}

// --- Leader key ---

function leaderBinding() {
  return state.defaults.find((d) => d.action.name === LEADER);
}

function renderLeader() {
  const slot = $("leader-capture");
  const leader = leaderBinding();
  if (!leader || slot.dataset.capturing) return;
  slot.replaceChildren(hotkeyCapture(leader.hotkey, async (hotkey) => {
    const res = await setDefault(LEADER, { hotkey });
    $("leader-status").textContent = conflictNote(res) || "";
  }, slot));
}

async function setUpLeader() {
  // A browser shortcut can only be assigned by the user, on Chrome's page.
  $("leader-browser-btn").addEventListener("click", () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }));
  const refresh = async () => {
    const commands = await chrome.commands.getAll();
    const shortcut = commands.find((c) => c.name === "open-layer")?.shortcut;
    $("leader-browser").textContent = shortcut ? `Browser shortcut: ${shortcut}` : "Browser shortcut: not set";
  };
  refresh();
  // Pick up a shortcut set in the other tab when the user comes back.
  window.addEventListener("focus", refresh);
}

// --- Backup ---

function setUpBackup() {
  const status = $("backup-status");
  const fileInput = $("import-file");

  $("export-btn").addEventListener("click", async () => {
    const data = await storageGet({ bindings: {}, defaultOverrides: {}, theme: "Skeletor", layout: "sidebar" });
    const blob = new Blob([JSON.stringify({ bindy: "export", ...data }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `bindy-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    status.textContent = `Exported ${Object.keys(data.bindings).length} bindings`;
  });

  $("import-btn").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    fileInput.value = "";
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      status.textContent = "That file isn't valid JSON";
      return;
    }
    const res = await importBackup(data);
    if (!res.ok) {
      status.textContent = `Not imported: ${res.error}`;
      return;
    }
    const parts = [`Imported ${res.added} binding${res.added === 1 ? "" : "s"}`];
    if (res.skipped) parts.push(`${res.skipped} already here`);
    if (res.invalid) parts.push(`${res.invalid} unreadable`);
    status.textContent = parts.join(" · ");
  });
}

// `owner` (optional) is marked while capturing, so re-renders leave it alone.
function hotkeyCapture(initial, onKey, owner) {
  const capture = document.createElement("div");
  capture.className = "hotkey-capture";
  capture.textContent = formatHotkey(initial);
  capture.tabIndex = 0;
  let capturing = false;

  function stop(text) {
    capturing = false;
    if (owner) delete owner.dataset.capturing;
    capture.classList.remove("hotkey-capture--capturing");
    capture.textContent = text;
    document.removeEventListener("keydown", onKeydown, true);
  }

  function onKeydown(e) {
    e.preventDefault();
    e.stopPropagation();
    if (isModifierKey(e.key)) return;
    if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) return stop(formatHotkey(initial));
    const hotkey = hotkeyFromEvent(e);
    stop(formatHotkey(hotkey));
    onKey(hotkey);
  }

  function start() {
    if (capturing) return;
    capturing = true;
    if (owner) owner.dataset.capturing = "1";
    capture.classList.add("hotkey-capture--capturing");
    capture.textContent = "press key…";
    document.addEventListener("keydown", onKeydown, true);
  }

  capture.addEventListener("click", start);
  capture.addEventListener("keydown", (e) => {
    if (!capturing && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      start();
    }
  });
  return capture;
}

function button(text, onClick) {
  const btn = document.createElement("button");
  btn.className = "btn btn--danger";
  btn.textContent = text;
  btn.addEventListener("click", onClick);
  return btn;
}

function field(label, inputFn, hint) {
  const f = document.createElement("div");
  f.className = "field";
  const lbl = document.createElement("div");
  lbl.className = "field-label";
  lbl.textContent = label;
  f.append(lbl, inputFn());
  if (hint) {
    const h = document.createElement("div");
    h.className = "field-hint";
    h.textContent = hint;
    f.appendChild(h);
  }
  return f;
}

init();

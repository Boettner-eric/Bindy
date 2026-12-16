// The on-page flows for creating and editing bindings, built on the wizard in
// modal.js. Each returns when it's done; storage writes go to the worker.

import { openWizard } from "./modal.js";
import { browserKeys, platformOf } from "../core/browser-keys.js";
import { COMMANDS } from "../core/commands.js";
import { LEADER, originalDefault } from "../core/defaults.js";
import { formatHotkey, hasMainModifier, sameHotkey } from "../core/hotkey.js";
import { browserClash, browserClashText } from "../core/keymap.js";
import { MODES, convertAction, convertibleTypes, makeBinding, modeOf } from "../core/schema.js";
import { ALL_PAGES, pageUrlOf, siteScopeOf } from "../core/scope.js";
import { deleteBinding, putBinding, resetDefault, setDefault } from "../core/storage.js";

const ELEMENT_TYPES = ["click", "toggle", "autoClick"];

const BROWSER_KEYS = browserKeys(platformOf(navigator));

const NEW_TYPES = [
  { type: "click", label: "Click element" },
  { type: "toggle", label: "Toggle element" },
  { type: "autoClick", label: "Auto click" },
  { type: "emulate", label: "Emulate key" },
  { type: "hint", label: "Hint (display only)" },
  { type: "action", label: "Browser or Bindy action" },
];

const TYPE_LABELS = {
  click: "Click element",
  toggle: "Toggle element",
  autoClick: "Auto click",
  emulate: "Emulate key",
  hint: "Hint (display only)",
};

// Every command but the palette itself, which has its own default key.
const PICKABLE_COMMANDS = COMMANDS.filter((c) => !c.hidden);

const modeLabel = (m) => `${m.label} · ${m.hint}`;

async function scopeStep(w, current) {
  const page = pageUrlOf(window.location);
  const site = siteScopeOf(window.location);
  const options = [
    { label: `This page — ${page}`, value: page },
    { label: `This site — ${site}`, value: site },
    { label: "All pages", value: ALL_PAGES },
    { label: "Custom path", value: null },
  ];
  const selected = Math.max(0, options.findIndex((o) => o.value === current));
  const i = await w.list("Where should this work?", options.map((o) => o.label), { selected });
  if (i === null) return null;
  if (options[i].value !== null) return options[i].value;
  return w.text("Host and path", {
    placeholder: "e.g. www.youtube.com/watch",
    value: current && current !== ALL_PAGES ? current : site,
    hint: "Works on that path and the pages below it · Enter to confirm",
  });
}

async function modeStep(w, current) {
  const selected = current ? MODES.indexOf(modeOf(current)) : 0;
  const i = await w.list("How should it behave?", MODES.map(modeLabel), { selected });
  return i === null ? null : { trigger: MODES[i].trigger, show: MODES[i].show };
}

function describeConflicts(res) {
  if (!res?.ok) return res?.error ? `Not saved: ${res.error}` : "Not saved";
  const notes = [];
  if (res.conflicts?.length) notes.push(`the same key also runs ${res.conflicts.map((c) => `"${c.name}"`).join(", ")}; the most specific page wins`);
  const browser = res.binding && browserClash(res.binding.hotkey, res.binding.trigger, BROWSER_KEYS);
  if (browser) notes.push(`[${formatHotkey(res.binding.hotkey)}] ${browserClashText(browser)}`);
  return notes.length ? `Saved · ${notes.join(" · ")}` : null;
}

// ctx: { pickElement(text), activate(element), notify(text) }
// pickElement resolves to { selector, iframe?, element? } or null.
export async function newBindingFlow(ctx) {
  const w = openWizard("New binding");
  try {
    const t = await w.list("New binding", NEW_TYPES.map((x) => x.label));
    if (t === null) return;
    const type = NEW_TYPES[t].type;
    let action;
    let name = null;

    if (ELEMENT_TYPES.includes(type)) {
      w.hide();
      const el = await ctx.pickElement("Click an element · Esc to cancel");
      if (!el) return;
      action = { type, selector: el.selector };
      if (el.iframe) action.iframe = el.iframe;
      if (type === "toggle") {
        // Open the first element so the user can click the one it reveals.
        ctx.activate(el);
        const alt = await ctx.pickElement("Now click the element it reveals · Esc to cancel");
        if (!alt) return;
        action.selectorAlt = alt.selector;
        if (alt.iframe) action.selectorAltIframe = alt.iframe;
      }
      if (type === "autoClick") action.active = false;
      w.show();
    } else if (type === "emulate") {
      action = { type: "emulate" };
    } else if (type === "hint") {
      action = { type: "hint" };
    } else {
      const i = await w.list("Pick an action", PICKABLE_COMMANDS.map((c) => `${c.group} · ${c.label}`), {
        hint: "j/k to move · Enter to select · Esc to cancel · the palette (leader k) finds them faster",
      });
      if (i === null) return;
      const c = PICKABLE_COMMANDS[i];
      action = { type: "builtin", name: c.name };
      name = c.label[0].toLowerCase() + c.label.slice(1);
    }

    if (name === null) {
      name = await w.text("Name this binding", { placeholder: "e.g. Open menu" });
      if (name === null) return;
    }
    const hotkey = await w.key(`Hotkey for "${name}"`);
    if (!hotkey) return;
    if (action.type === "emulate") {
      action.hotkey = await w.key(`Key to send for "${name}"`, { hint: "Press the key to emulate · Esc to cancel" });
      if (!action.hotkey) return;
    }
    const scope = await scopeStep(w, pageUrlOf(window.location));
    if (scope === null) return;
    const mode = await modeStep(w, null);
    if (!mode) return;

    w.close();
    const res = await putBinding(makeBinding({ name, hotkey, scope, action, ...mode }));
    const note = describeConflicts(res);
    if (note) ctx.notify(note);
  } finally {
    w.close();
  }
}

function sortForEdit(items) {
  const modeRank = (b) => MODES.indexOf(modeOf(b));
  return [...items].sort(
    (a, b) =>
      modeRank(a) - modeRank(b) ||
      hasMainModifier(a.hotkey) - hasMainModifier(b.hotkey) ||
      formatHotkey(a.hotkey).localeCompare(formatHotkey(b.hotkey)),
  );
}

// ctx: { bindings (this page's), defaults, notify(text) }
export async function editFlow(ctx) {
  const w = openWizard("Edit binding");
  try {
    const items = sortForEdit([...ctx.defaults, ...ctx.bindings]);
    if (!items.length) {
      await w.message("No bindings on this page");
      return;
    }
    const labels = items.map((b) => `[${formatHotkey(b.hotkey)}] ${b.name}${b.builtin ? " (default)" : ""}`);
    const i = await w.list("Edit binding", labels);
    if (i === null) return;
    const b = items[i];
    const res = b.builtin ? await editDefault(w, b) : await editUser(w, b);
    w.close();
    const note = describeConflicts(res);
    if (res && note) ctx.notify(note);
  } finally {
    w.close();
  }
}

async function editUser(w, b) {
  const header = `[${formatHotkey(b.hotkey)}] ${b.name}`;
  const types = convertibleTypes(b.action).filter((t) => t !== b.action.type);
  const choices = [
    ["Edit name", async () => {
      const name = await w.text("Name this binding", { value: b.name });
      return name && { ...b, name };
    }],
    ["Edit hotkey", async () => {
      const hotkey = await w.key(`New hotkey for "${b.name}"`);
      return hotkey && { ...b, hotkey };
    }],
    ...(types.length
      ? [["Change type", async () => {
          const j = await w.list("Change type", types.map((t) => TYPE_LABELS[t] || t));
          return j === null ? null : { ...b, action: convertAction(b.action, types[j]) };
        }]]
      : []),
    ["Edit scope", async () => {
      const scope = await scopeStep(w, b.scope);
      return scope && { ...b, scope };
    }],
    ["Edit mode", async () => {
      const mode = await modeStep(w, b);
      return mode && { ...b, ...mode };
    }],
    ["Delete", async () => {
      const ok = await w.message(`Delete "${b.name}"?`, { hint: "Enter to delete · Esc to cancel" });
      if (ok) await deleteBinding(b.id);
      return null;
    }],
  ];
  const j = await w.list(header, choices.map((c) => c[0]));
  if (j === null) return null;
  const updated = await choices[j][1]();
  if (!updated) return null;
  return putBinding(updated);
}

async function editDefault(w, b) {
  const name = b.action.name;
  const original = originalDefault(name);
  const overridden =
    !sameHotkey(original.hotkey, b.hotkey) || original.trigger !== b.trigger || original.show !== b.show;
  const choices = [
    ["Edit hotkey", async () => {
      const hotkey = await w.key(name === LEADER ? "New leader key" : `New hotkey for "${b.name}"`);
      return hotkey && setDefault(name, { hotkey });
    }],
  ];
  // The leader always works and only its key can change.
  if (name !== LEADER) {
    choices.push(["Edit mode", async () => {
      const mode = await modeStep(w, b);
      return mode && setDefault(name, mode);
    }]);
  }
  if (overridden) {
    choices.push([`Reset to [${formatHotkey(original.hotkey)}]`, () => resetDefault(name)]);
  }
  const j = await w.list(`[${formatHotkey(b.hotkey)}] ${b.name} (default)`, choices.map((c) => c[0]));
  if (j === null) return null;
  return choices[j][1]();
}

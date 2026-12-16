// Builds the extension into dist/. Load dist/ unpacked in chrome://extensions.
//   node build.mjs           one build
//   node build.mjs --watch   rebuild on change
import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";

const root = import.meta.dirname;
const src = path.join(root, "src");
const out = path.join(root, "dist");
const watch = process.argv.includes("--watch");

// Files copied as they are.
const STATIC = ["manifest.json", "settings.html", "styles.css", "fonts", "icons"];

function copyStatic() {
  for (const name of STATIC) {
    fs.cpSync(path.join(src, name), path.join(out, name), { recursive: true });
  }
}

const copyPlugin = {
  name: "copy-static",
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length) return;
      copyStatic();
      if (watch) console.log(`[${new Date().toLocaleTimeString()}] built dist/`);
    });
  },
};

const options = {
  entryPoints: {
    background: path.join(src, "background.js"),
    frame: path.join(src, "content/frame.js"),
    top: path.join(src, "content/top.js"),
    settings: path.join(src, "settings/settings.js"),
  },
  outdir: out,
  bundle: true,
  // Content scripts can't be ES modules, so each entry is a self-contained script.
  format: "iife",
  target: "chrome120",
  loader: { ".css": "text" },
  // Kept readable: the store reviews unminified code faster, and size doesn't matter locally.
  minify: false,
  sourcemap: watch ? "inline" : false,
  logLevel: "warning",
  plugins: [copyPlugin],
};

fs.rmSync(out, { recursive: true, force: true });
if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log("watching src/ …");
} else {
  await esbuild.build(options);
  console.log("built dist/");
}

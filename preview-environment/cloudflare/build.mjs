import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile, copyFile, mkdtemp } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const preview = dirname(here);
const repo = dirname(preview);
const output = join(here, "dist");
const production = "https://hamshena-404.github.io/ham404-cms-sandbox";
const expectedBranch = "feature/preview-environment";
const mode = process.argv[2];

function git(...args) {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trimEnd();
}

function configuredOrigin(key) {
  const url = new URL(process.env[key] ?? "");
  if (url.protocol !== "https:" || !url.hostname.endsWith(".workers.dev") ||
      url.href !== url.origin + "/") {
    throw new Error(`${key} must be the HTTPS origin of the corresponding Worker.`);
  }
  return url.origin;
}

function attribute(text) {
  return text.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

const digest = (text) => "'sha256-" + createHash("sha256").update(text).digest("base64") + "'";

async function buildControl(path, site, branch) {
  const style = (await readFile(join(preview, "style.css"), "utf8"))
    .replace(/(\/fonts\/(?:VaporPixel|MakinasFlat))"/g, '$1.otf"');
  const script = await readFile(join(preview, "app.js"), "utf8");
  const template = await readFile(join(preview, "index.html"), "utf8");
  const config = attribute(JSON.stringify({ site, production, defaultBranch: branch, managed: true }));
  const page = template.replace("<!-- preview-config -->", () => config)
    .replace("<!-- preview-style -->", () => `<style>${style}</style>`)
    .replace("<!-- preview-script -->", () => `<script>${script}</script>`);
  const csp = [
    "default-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
    `frame-src ${production}/ ${site}`, `style-src 'self' ${digest(style)}`,
    `script-src 'self' ${digest(script)}`, "font-src 'self'",
  ].join("; ");
  await writeFile(join(path, "index.html"), page);
  await writeFile(join(path, "_headers"), [
    "/*", `  Content-Security-Policy: ${csp}`, "  Cache-Control: no-store",
    "  Referrer-Policy: no-referrer", "  X-Content-Type-Options: nosniff",
    "  X-Robots-Tag: noindex, nofollow", "",
  ].join("\n"));
  const source = await readFile(join(repo, "index.html"), "utf8");
  await mkdir(join(path, "fonts"));
  for (const name of ["VaporPixel", "MakinasFlat"]) {
    const font = source.match(new RegExp(`font-family:\\s*${name};\\s*src:\\s*url\\(data:font/otf;base64,([A-Za-z0-9+/=]+)`));
    if (font) await writeFile(join(path, "fonts", name + ".otf"), Buffer.from(font[1], "base64"));
  }
}

async function buildSite(path) {
  const extensions = new Set([".html", ".css", ".js", ".json", ".txt", ".png", ".jpg",
    ".jpeg", ".webp", ".gif", ".svg", ".ico", ".woff", ".woff2", ".otf", ".ttf"]);
  for (const file of git("ls-files", "-z").split("\0").filter(Boolean)) {
    const parts = file.split("/");
    if (parts.some(part => part.startsWith(".") || part === "preview-environment" || part === "cms" ||
        part === "__ham404" || part === "node_modules") ||
        !extensions.has(extname(file).toLowerCase())) continue;
    const source = join(repo, file);
    if (!(await lstat(source)).isFile() ||
        !(await Promise.all(parts.slice(0, -1).map((_, i) =>
          lstat(join(repo, ...parts.slice(0, i + 1)))))).every(stat => stat.isDirectory())) continue;
    const destination = join(path, file);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(source, destination);
  }
  if (!(await lstat(join(path, "index.html"))).isFile()) throw new Error("Missing site index.html.");
  await writeFile(join(path, "_headers"), [
    "/*", "  X-Robots-Tag: noindex, nofollow", "  X-Content-Type-Options: nosniff", "",
  ].join("\n"));
}

if (!["control", "site"].includes(mode)) throw new Error("Expected control or site.");
const control = configuredOrigin("HAM404_CONTROL_ORIGIN");
const site = configuredOrigin("HAM404_SITE_ORIGIN");
if (control === site) throw new Error("Use different Worker origins.");
const branch = process.env.WORKERS_CI_BRANCH ?? git("branch", "--show-current");
const sha = git("rev-parse", "HEAD");
if (branch !== expectedBranch || (process.env.WORKERS_CI_COMMIT_SHA ?? sha) !== sha) {
  throw new Error("Build the configured preview branch at its checked-out commit.");
}
await mkdir(output, { recursive: true });
const temp = await mkdtemp(join(output, ".build-"));
try {
  if (mode === "control") await buildControl(temp, site, branch);
  else await buildSite(temp);
  await rm(join(output, mode), { recursive: true, force: true });
  await rename(temp, join(output, mode));
  if (mode === "site") {
    const report = JSON.stringify({ type: "ham404-revision", branch, sha });
    const reporter = `if (window.parent !== window) window.parent.postMessage({...${report}, navigation: new URL(location.href).searchParams.get("preview")}, ${JSON.stringify(control)});`;
    await writeFile(join(output, "site-config.mjs"),
      `export const controlOrigin = ${JSON.stringify(control)};\nexport const reporter = ${JSON.stringify(reporter)};\n`);
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}

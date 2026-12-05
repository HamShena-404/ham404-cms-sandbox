"use strict";

const byId = (id) => document.getElementById(id);
const source = byId("source");
const branch = byId("branch");
const preset = byId("preset");
const width = byId("width");
const height = byId("height");
const viewport = byId("viewport");
const frame = byId("preview");
const scaled = byId("scaled");
const direct = byId("direct");
const fallback = byId("embed-fallback");
const status = byId("status");
const fit = byId("fit");
const refresh = byId("refresh");
const branchOption = source.querySelector('[value="branch"]');
const compact = matchMedia("(max-width: 550px)");
const sizes = { width: 1440, height: 900 };
let automatic = true;
let zoom = 1;
let config;
let snapshot;
let revisionTimer;
let managedNavigation = 0;

function draw() {
  const style = getComputedStyle(viewport);
  const availableWidth = viewport.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const availableHeight = viewport.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  if (automatic) {
    zoom = Math.max(0.01, Math.min(1, availableWidth / sizes.width, availableHeight / sizes.height));
  }
  frame.style.width = `${sizes.width}px`;
  frame.style.height = `${sizes.height}px`;
  frame.style.transform = `scale(${zoom})`;
  scaled.style.width = `${sizes.width * zoom}px`;
  scaled.style.height = `${sizes.height * zoom}px`;
  byId("zoom").value = `${Math.round(zoom * 100)}%`;
  fit.setAttribute("aria-pressed", automatic);
}

function setSize(w, h, custom = true) {
  sizes.width = w;
  sizes.height = h;
  width.value = w;
  height.value = h;
  if (custom) preset.value = "custom";
  draw();
}

function updateSource({ reload = false } = {}) {
  if (!config) return;
  clearTimeout(revisionTimer);
  fallback.hidden = true;
  scaled.hidden = false;
  const work = source.value === "branch" && config.site && (config.managed || snapshot);
  const url = work
    ? (config.managed ? `${config.site}/` : `${config.site}/s/${snapshot.sha}/`)
    : `${config.production}/`;
  const origin = new URL(url).origin;
  frame.allow = `clipboard-write ${origin}; fullscreen ${origin}`;
  const frameUrl = work && config.managed ? `${url}?preview=${++managedNavigation}` : url;
  if (reload || frame.getAttribute("src") !== frameUrl) frame.src = frameUrl;
  direct.href = url;
  byId("fallback-link").href = url;
  direct.hidden = false;
  if (!work) {
    byId("revision").textContent = "本番サイト / GitHub Pages";
  } else if (config.managed) {
    byId("revision").textContent = `制作ブランチ / ${config.defaultBranch} / SHA 確認中…`;
    revisionTimer = setTimeout(() => {
      byId("revision").textContent = `制作ブランチ / ${config.defaultBranch} / SHA 未確認`;
      scaled.hidden = true;
      fallback.hidden = false;
    }, 8000);
  } else {
    byId("revision").textContent = `制作ブランチ / ${snapshot.branch} / ${snapshot.sha}`;
  }
}

window.addEventListener("message", (event) => {
  if (!config?.managed || source.value !== "branch" ||
      event.origin !== config.site || event.source !== frame.contentWindow) return;
  const report = event.data;
  if (report?.type !== "ham404-revision" || report.branch !== config.defaultBranch ||
      report.navigation !== String(managedNavigation) ||
      typeof report.sha !== "string" || !/^[0-9a-f]{40}$/.test(report.sha)) return;
  clearTimeout(revisionTimer);
  fallback.hidden = true;
  scaled.hidden = false;
  draw();
  byId("revision").textContent = `制作ブランチ / ${report.branch} / ${report.sha}`;
  status.textContent = "";
});

byId("retry-embed").addEventListener("click", () => {
  updateSource({ reload: true });
  direct.focus();
});

preset.addEventListener("change", () => {
  if (preset.value !== "custom") setSize(...preset.value.split(",").map(Number), false);
});
for (const input of [width, height]) {
  input.addEventListener("input", () => {
    if (width.value && height.value && width.validity.valid && height.validity.valid) {
      sizes.width = width.valueAsNumber;
      sizes.height = height.valueAsNumber;
      preset.value = "custom";
      draw();
    }
  });
  input.addEventListener("change", () => {
    input.value = sizes[input.id];
  });
}
byId("rotate").addEventListener("click", () => setSize(sizes.height, sizes.width));

function adjustZoom(delta) {
  if (automatic) zoom = Math.round(zoom * 100) / 100;
  automatic = false;
  zoom = Math.max(0.05, Math.min(3, zoom + delta));
  draw();
}

byId("less").addEventListener("click", () => adjustZoom(-0.1));
byId("more").addEventListener("click", () => adjustZoom(0.1));
fit.addEventListener("click", () => {
  automatic = true;
  draw();
});
source.addEventListener("change", () => {
  status.textContent = "";
  updateSource();
});
new ResizeObserver(draw).observe(viewport);

byId("branch-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!config?.site || refresh.disabled) return;
  if (config.managed) {
    status.textContent = "";
    updateSource({ reload: true });
    return;
  }
  refresh.disabled = true;
  status.textContent = "GitHub から取得中…";
  try {
    const response = await fetch("/api/snapshot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ branch: branch.value.trim() }),
    });
    if (!response.headers.get("Content-Type")?.includes("application/json")) {
      throw new Error(`取得先から JSON が返りませんでした（HTTP ${response.status}）。`);
    }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    snapshot = result.snapshot;
    source.value = "branch";
    updateSource();
    status.textContent = "取得しました。";
  } catch (error) {
    status.textContent = `${error.message} 前回の表示を保持しました。`;
  } finally {
    refresh.disabled = false;
  }
});

function initialize() {
  refresh.disabled = true;
  if (compact.matches) {
    preset.value = "390,844";
    setSize(390, 844, false);
    byId("controls").open = false;
  }
  try {
    config = JSON.parse(document.body.dataset.previewConfig);
    snapshot = config.snapshot;
    branch.value = snapshot?.branch ?? config.defaultBranch;
    branchOption.disabled = !config.site;
    branch.disabled = !config.site;
    refresh.disabled = !config.site;
    if (config.site && (config.managed || snapshot)) source.value = "branch";
    if (config.managed) {
      branch.readOnly = true;
      refresh.textContent = "再読み込み";
    }
    if (!config.site) status.textContent = "制作ブランチ用の認証付き HTTP プレビューが未設定です。";
    updateSource();
  } catch {
    status.textContent = "プレビューの設定を取得できませんでした。ページを再読み込みしてください。";
  }
}

initialize();

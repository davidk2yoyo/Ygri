// Every deploy renames the app's hashed files and removes the old ones. A tab left open on the previous build then
// fails on its next lazy import ("Failed to fetch dynamically imported module", e.g. the Excel exporter).
// Two safety nets:
//  1) when such an import fails, offer to reload instead of showing a cryptic error;
//  2) when the tab comes back to the front, notice a newer build and show a small "Reload" banner.

export const bundleFromHtml = (html) => (String(html || "").match(/\/assets\/index-[A-Za-z0-9_-]+\.js/) || [null])[0];

let reloading = false;
let bannerShown = false;
let lastCheck = 0;

window.addEventListener("vite:preloadError", (event) => {
  if (reloading) { event.preventDefault(); return; }
  if (window.confirm("Hay una versión nueva de la aplicación. Para continuar hay que recargar la página (lo que no hayas guardado se perderá).\n\n¿Recargar ahora?")) {
    reloading = true;
    event.preventDefault();
    window.location.reload();
  }
});

function showBanner() {
  if (bannerShown) return;
  bannerShown = true;
  const bar = document.createElement("div");
  bar.setAttribute("role", "status");
  bar.style.cssText = "position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:99999;display:flex;align-items:center;gap:12px;padding:10px 14px;border-radius:14px;background:#0f172a;color:#fff;font:500 13px system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.25);max-width:92vw";
  bar.innerHTML = '<span>Hay una versión nueva disponible.</span>' +
    '<button style="background:#2563eb;color:#fff;border:0;border-radius:9px;padding:6px 12px;font:600 13px system-ui,sans-serif;cursor:pointer">Recargar</button>' +
    '<button aria-label="Cerrar" style="background:transparent;color:#94a3b8;border:0;font-size:18px;line-height:1;cursor:pointer">×</button>';
  const [reload, close] = bar.querySelectorAll("button");
  reload.onclick = () => { reloading = true; window.location.reload(); };
  close.onclick = () => bar.remove();
  document.body.appendChild(bar);
}

async function checkForNewBuild() {
  const mine = document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute("src");
  if (!mine || bannerShown) return;                       // dev server: no hashed bundle to compare
  if (Date.now() - lastCheck < 60000) return;
  lastCheck = Date.now();
  try {
    const res = await fetch("/", { cache: "no-store" });
    const latest = bundleFromHtml(await res.text());
    if (latest && latest !== mine.replace(window.location.origin, "")) showBanner();
  } catch { /* offline: try again later */ }
}

document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkForNewBuild(); });
setInterval(checkForNewBuild, 10 * 60 * 1000);

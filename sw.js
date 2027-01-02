// ------------------------------------------------------------------
// sw.js — service worker for the website build.
//
// Bump CACHE_VERSION on every deploy that changes any cached file. The
// shell cache is wiped on activate, so this is the lever that controls
// "did the browser notice something changed."
//
// Three caches, three jobs:
//   notely-shell-<version>  the app itself (HTML, JS, CSS). Replaced on
//                           every version bump so a fix always lands.
//   notely-runtime-v1       fonts and images from the network. Survives
//                           version bumps, so a deploy never makes
//                           people re-download fonts or screenshots.
//
// Strategies:
//   - Pages (navigations): network-first with a short timeout, so a
//     fresh deploy is picked up, a slow connection falls back to the
//     cached copy after 4 s, and a dead connection shows offline.html.
//   - App JS/CSS/JSON: stale-while-revalidate. Instant from cache,
//     refreshed in the background for the next load.
//   - Fonts: cache-first (they never change), kept in the runtime cache.
//   - Images: stale-while-revalidate in the runtime cache, trimmed so it
//     can't grow without limit.
//   - API calls and anything cross-origin we don't know: never touched.
// ------------------------------------------------------------------

const CACHE_VERSION = "v0.0.9.1";
const SHELL_CACHE = `notely-shell-${CACHE_VERSION}`;
const RUNTIME_CACHE = "notely-runtime-v1";
const MAX_RUNTIME_ENTRIES = 120;
const NAVIGATION_TIMEOUT_MS = 4000;

const PRECACHE_URLS = [
    "./",
    "index.html",
    "app.html",
    "share.html",
    "offline.html",
    "landing.js",
    "landing.css",
    "services/theme.js",
    "api/config.js",
    "utils/file-compression.js",
    "services/session.js",
    "services/cache.js",
    "api/http.js",
    "services/storage.js",
    "api/auth.js",
    "api/schools.js",
    "api/classes.js",
    "api/spaces.js",
    "api/storage-usage.js",
    "api/subjects.js",
    "api/users.js",
    "api/notes.js",
    "api/stars.js",
    "api/sharing.js",
    "utils/dom.js",
    "utils/optimistic.js",
    "utils/recent-docs.js",
    "utils/scanner/docscan.js",
    "utils/scanner/jobs.js",
    "utils/scanner/worker.js",
    "utils/scanner/pdf.js",
    "utils/scanner/scanner.js",
    "utils/scanner/scanner.css",
    "utils/pdf-viewer.js",
    "utils/pdf-viewer.css",
    "utils/format.js",
    "utils/entity-cache.js",
    "services/toast.js",
    "services/sheet.js",
    "services/router.js",
    "services/membership.js",
    "components/avatar.js",
    "components/empty-state.js",
    "components/storage-meter.js",
    "components/storage-meter.css",
    "components/confirm.js",
    "components/tiny-menu.js",
    "components/member-list.js",
    "styles/school.css",
    "pages/schools/panel.js",
    "pages/setup/setup.js",
    "assets/data/india.json",
    "components/profile-preview.js",
    "components/bottom-nav.js",
    "pages/home/home.js",
    "pages/home/home.css",
    "pages/spaces/spaces.js",
    "pages/spaces/spaces.css",
    "pages/notes/notes.js",
    "pages/notes/notes.css",
    "pages/schools/subjects.js",
    "pages/schools/schools.js",
    "pages/schools/schools.css",
    "pages/profile/profile.js",
    "pages/profile/profile.css",
    "pages/policies/policies.js",
    "app.js",
    "styles/variables.css",
    "styles/global.css",
    "styles/app.css",
    "styles/desktop.css",
    "assets/images/logo.png",
    "assets/images/icon-192.png",
    "manifest.json",
];

self.addEventListener("install", event => {
    event.waitUntil((async () => {
        const cache = await caches.open(SHELL_CACHE);
        // One missing file must not abort the whole install (cache.addAll
        // is all-or-nothing). "reload" skips the browser's HTTP cache so a
        // new version never precaches yesterday's copy of a file.
        await Promise.allSettled(PRECACHE_URLS.map(async url => {
            const res = await fetch(new Request(url, { cache: "reload" }));
            if (res.ok) await cache.put(url, await cleanResponse(res));
        }));
        await self.skipWaiting();
    })());
});

self.addEventListener("activate", event => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(keys
            .filter(key => key !== SHELL_CACHE && key !== RUNTIME_CACHE)
            .map(key => caches.delete(key)));
        // Lets the browser start the network request for a page while the
        // worker is still booting, which removes the worker's startup delay.
        if (self.registration.navigationPreload) await self.registration.navigationPreload.enable().catch(() => {});
        await self.clients.claim();
    })());
});

self.addEventListener("message", event => {
    if (event.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", event => {
    const req = event.request;
    if (req.method !== "GET") return; // never cache writes

    const url = new URL(req.url);
    const sameOrigin = url.origin === self.location.origin;

    // Live data is never cached here.
    if (sameOrigin && (url.pathname.startsWith("/storage/") || url.pathname.includes("/api/") || req.headers.get("accept")?.includes("application/json"))) {
        return;
    }

    if (req.mode === "navigate") {
        event.respondWith(handleNavigation(event));
        return;
    }

    if (url.hostname === "fonts.gstatic.com") {
        event.respondWith(cacheFirst(req, RUNTIME_CACHE));
        return;
    }

    if (url.hostname === "fonts.googleapis.com") {
        event.respondWith(staleWhileRevalidate(req, RUNTIME_CACHE));
        return;
    }

    if (sameOrigin && req.destination === "image") {
        event.respondWith(staleWhileRevalidate(req, RUNTIME_CACHE, MAX_RUNTIME_ENTRIES));
        return;
    }

    if (sameOrigin || url.hostname === "cdn.jsdelivr.net") {
        event.respondWith(staleWhileRevalidate(req, SHELL_CACHE));
    }
});

// ---------------- strategies ----------------

// A response that came through a redirect can't be handed back to a page
// navigation by a service worker (the browser rejects it), and Cloudflare
// Pages redirects /app.html to /app. Re-wrapping the body strips that flag.
async function cleanResponse(res) {
    if (!res.redirected) return res;
    return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
}

async function handleNavigation(event) {
    const req = event.request;
    const cache = await caches.open(SHELL_CACHE);

    const network = (async () => {
        const preload = await event.preloadResponse;
        const res = preload || await fetch(req);
        if (res && res.ok && !res.redirected && res.type === "basic") cache.put(req, res.clone());
        return res;
    })();

    try {
        // Fast network: use it. Slow network: fall back to the cached page
        // after a few seconds instead of leaving the visitor staring.
        const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), NAVIGATION_TIMEOUT_MS));
        return await Promise.race([network, timeout]);
    } catch {
        const cached = await cache.match(req) || await cache.match(new URL(req.url).pathname + ".html");
        if (cached) {
            network.catch(() => {}); // let the real request finish quietly
            return cached;
        }
        try { return await network; } catch { /* offline and nothing cached */ }
        return (await cache.match("offline.html")) || Response.error();
    }
}

async function staleWhileRevalidate(req, cacheName, maxEntries) {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(req);
    const networkFetch = fetch(req).then(fresh => {
        if (fresh && (fresh.ok || fresh.type === "opaque")) {
            cache.put(req, fresh.clone()).then(() => maxEntries && trimCache(cacheName, maxEntries));
        }
        return fresh;
    }).catch(() => null);
    return cached || (await networkFetch) || Response.error();
}

async function cacheFirst(req, cacheName) {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(req);
    if (cached) return cached;
    const fresh = await fetch(req);
    if (fresh && (fresh.ok || fresh.type === "opaque")) cache.put(req, fresh.clone());
    return fresh;
}

// Oldest entries go first once a cache passes its limit.
async function trimCache(cacheName, maxEntries) {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxEntries) {
        await Promise.all(keys.slice(0, keys.length - maxEntries).map(k => cache.delete(k)));
    }
}

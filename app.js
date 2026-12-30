// ------------------------------------------------------------------
// app.js — entry point for the post-login shell (app.html)
// ------------------------------------------------------------------

// Registers sw.js for instant repeat loads + add-to-homescreen
// support (see sw.js and manifest.json for the caching strategy).
if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
}

(async function bootstrap() {
    // Policies are public. A logged-out visitor who lands on an in-app
    // policies URL gets the standalone policy page instead of the app
    // shell (its nav buttons need a login and would just fail).
    const bootHash = location.hash.replace(/^#\/?/, "");
    if (bootHash.startsWith("policies") && !(await Session.isLoggedIn())) {
        const doc = bootHash.split("/")[1] || "terms";
        location.replace(`policy.html?doc=${encodeURIComponent(doc)}`);
        return;
    }

    // Not logged in -> straight to the auth flow. Per spec §7, a 401
    // from any API call also routes here (see Session.forceLogout).
    if (!(await Session.isLoggedIn())) {
        location.href = "auth/login.html";
        return;
    }

    // Register the shell immediately. We do not make the user wait for a
    // chain of secondary requests before the UI can render. Auth is restored
    // first, then the cache and secondary API warm-up continue in the
    // background.
    Router.register("home", (c) => HomePage.render(c));
    Router.register("spaces", (c, p) => SpacesPage.render(c, p));
    // Chat was removed in v1.2; old installed PWAs may still hold links
    // like #/messages/... — swap them for #/home (replace, so back doesn't
    // bounce through dead links).
    Router.register("messages", () => location.replace("#/home"));
    Router.register("notes", (c, p) => NotesPage.render(c, p));
    Router.register("schools", (c, p) => SchoolsPage.render(c, p));
    Router.register("profile", (c, p) => ProfilePage.render(c, p));
    Router.register("policies", (c, p) => PoliciesPage.render(c, p));
    Router.register("setup", (c) => SetupPage.render(c));

    // Paint immediately from whatever local user/cache state exists.
    // Token refresh, /auth/me reconciliation and secondary API warm-up
    // all happen after first paint instead of holding the splash/shell hostage.
    Router.start();

    window.addEventListener(CACHE_EVENT, event => {
        if (event.detail?.path === "/auth/me" && event.detail.data) {
            Session.setUser(event.detail.data).catch(() => {});
        }
    });

    try {
        await Session.ensureAccessToken();
        await AuthApi.me();
    } catch {
        if (!(await Session.isLoggedIn())) {
            location.href = "auth/login.html";
            return;
        }
    }

    // Admins and Teachers without a school are taken to the setup step.
    const me = await Session.getUser();
    const role = (me?.role || "").toLowerCase();
    if ((role === "admin" || role === "teacher") && /^#?\/?(home)?$/.test(location.hash)) {
        SchoolsApi.onboardingStatus()
            .then(status => { if (SetupPage.needsSetup(status)) Router.go("setup"); })
            .catch(() => {});
    }

    // Secondary data warm-up runs independent of first paint.
    CacheService.prefetch([
        "/auth/me",
        "/school/dashboard",
        "/stars",
        "/student/space/me",
    ]).catch(() => {});
})();

// ------------------------------------------------------------------
// Tapped cards/buttons must not keep focus after the gesture ends:
// on Android WebView a focused element can still paint a stray dark
// outline even with `outline:none` in CSS. Dropping focus right after
// the tap (never for text inputs, which need to keep the keyboard)
// guarantees the "lit border" can't linger on a card.
// ------------------------------------------------------------------
document.addEventListener("pointerup", () => {
    const el = document.activeElement;
    if (!el || el === document.body) return;
    if (el.matches("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return;
    if (typeof el.blur === "function") el.blur();
}, true);

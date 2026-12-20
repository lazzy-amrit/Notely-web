// ------------------------------------------------------------------
// landing.js — tiny script shared by every public page.
// ------------------------------------------------------------------
// The "already signed in? go to the app" redirect now lives inline in
// index.html's <head>, so it runs before anything paints and the page
// content is never hidden from visitors or search engines.
//
// This file only:
//   1. registers the service worker, so the app shell is precached from
//      the very first visit (see sw.js for the caching strategy);
//   2. keeps the footer year current.
// ------------------------------------------------------------------

if ("serviceWorker" in navigator) {
    // Wait for the page to finish loading so registering the worker never
    // competes with the first paint.
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
}

const yearEl = document.getElementById("year");
if (yearEl) yearEl.textContent = new Date().getFullYear();

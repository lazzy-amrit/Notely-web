// ------------------------------------------------------------------
// utils/recent-docs.js — what was opened on this device, and how far.
// ------------------------------------------------------------------
// Powers "Continue reading" and "Recently viewed" on Home. It is kept
// in localStorage per user; nothing here is sent to the server.
// An entry only holds what is needed to open the document again through
// the normal, permission-checked paths.
// ------------------------------------------------------------------

const RECENT_EVENT = "notely:recent-changed";

const RecentDocs = {
    MAX: 12,

    _key() { return `notely_recent_v1:${CacheService._userScope()}`; },

    list() {
        try {
            const items = JSON.parse(localStorage.getItem(this._key()) || "[]");
            return Array.isArray(items) ? items.filter(e => e && e.key && e.name) : [];
        } catch { return []; }
    },

    _save(items) {
        try { localStorage.setItem(this._key(), JSON.stringify(items.slice(0, this.MAX))); } catch { /* storage full */ }
        window.dispatchEvent(new CustomEvent(RECENT_EVENT));
    },

    keyFor({ storageId, spaceId, fileId }) {
        return storageId ? `s${storageId}` : `f${spaceId}-${fileId}`;
    },

    // Move to the front, keeping anything already known (page, where).
    touch(entry) {
        const key = this.keyFor(entry);
        const items = this.list();
        const old = items.find(e => e.key === key) || {};
        const known = Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== undefined && v !== null && v !== ""));
        this._save([{ ...old, ...known, key, at: Date.now() }, ...items.filter(e => e.key !== key)]);
        return key;
    },

    progress(key, page, count) {
        const items = this.list();
        const item = items.find(e => e.key === key);
        if (!item || (item.page === page && item.count === count)) return;
        item.page = page;
        item.count = count;
        this._save(items);
    },

    removeWhere(test) {
        const items = this.list();
        const kept = items.filter(e => !test(e));
        if (kept.length !== items.length) this._save(kept);
    },

    clear() { this._save([]); },

    // The latest multi-page document that hasn't reached its last page.
    unfinished() {
        return this.list().find(e => e.count > 1 && e.page < e.count - 1) || null;
    },
};

window.RecentDocs = RecentDocs;
window.RECENT_EVENT = RECENT_EVENT;

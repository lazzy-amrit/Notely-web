// ------------------------------------------------------------------
// components/storage-meter.js — everything that shows storage usage.
// ------------------------------------------------------------------
// One shared store, three faces:
//   StorageMeter.sidebar()   compact Drive-style widget at the bottom of
//                            the desktop sidebar (hidden on phones)
//   StorageMeter.card(user)  full card on the Profile page
//   StorageMeter.load()      raw data, used by the Home dashboard
//
// The router rebuilds the sidebar on every page change, so the numbers
// live in ONE place (memory + a saved snapshot): a new widget paints
// instantly from it and only asks the server when the data is older than
// STALE_MS. Anything that uploads or deletes calls StorageMeter.touch()
// (api/http.js does this after every successful write), which refreshes
// every widget that is on screen.
//
// Level colours:  under 70% ok · 70-89% warn · 90-99% critical · 100% full
// ------------------------------------------------------------------

const StorageMeter = {
    SUPPORT_EMAIL: "notely.team@gmail.com",
    STALE_MS: 30 * 1000,

    _info: null,
    _at: 0,
    _inflight: null,
    _listeners: new Set(),
    _touchTimer: 0,

    // ---------------- shared store ----------------

    _snapKey() {
        const scope = window.CacheService?._userScope ? CacheService._userScope() : "anon";
        return `notely_storage_snapshot:${scope}`;
    },

    current() {
        if (this._info) return this._info;
        try {
            const raw = localStorage.getItem(this._snapKey());
            if (raw) this._info = JSON.parse(raw);
        } catch { /* no snapshot, widgets show a skeleton */ }
        return this._info;
    },

    // Resolves with fresh-enough data. Concurrent callers share one request.
    load({ force = false } = {}) {
        const fresh = this._info && Date.now() - this._at < this.STALE_MS;
        if (!force && fresh) return Promise.resolve(this._info);
        if (this._inflight) return this._inflight;

        this._inflight = StorageUsageApi.me()
            .then(info => {
                this._info = info;
                this._at = Date.now();
                try { localStorage.setItem(this._snapKey(), JSON.stringify(info)); } catch { /* storage full */ }
                this._listeners.forEach(fn => fn(info));
                return info;
            })
            .finally(() => { this._inflight = null; });
        return this._inflight;
    },

    // Called after uploads/deletes. Debounced so a burst of writes
    // (e.g. deleting a folder) causes one refresh, not twenty.
    touch() {
        clearTimeout(this._touchTimer);
        this._touchTimer = setTimeout(() => { this.load({ force: true }).catch(() => {}); }, 1200);
    },

    // el: the widget's root element. The listener removes itself once the
    // element leaves the page, so rebuilt sidebars never pile up.
    _subscribe(el, paint) {
        const listener = info => {
            if (!el.isConnected) { this._listeners.delete(listener); return; }
            paint(info);
        };
        this._listeners.add(listener);
    },

    _level(info) {
        const pct = info.percent_used || 0;
        if (info.remaining_bytes <= 0 || pct >= 100) {
            return { key: "full", label: "Storage full", icon: "cloud_off", note: "You can't add new files until you free up space." };
        }
        if (pct >= 90) {
            return { key: "critical", label: "Almost full", icon: "warning", note: "Delete files you don't need, or ask us for more space." };
        }
        if (pct >= 70) {
            return { key: "warn", label: "Running low", icon: "cloud_queue", note: "You've used most of your space." };
        }
        return { key: "ok", label: "Plenty of space", icon: "cloud_done", note: "Notes, scans and documents all count toward this." };
    },

    _pct(info) {
        const pct = Math.max(0, Math.min(100, info.percent_used || 0));
        // A tiny but non-zero amount should still show a sliver.
        return info.used_bytes > 0 ? Math.max(pct, 2) : 0;
    },

    _mailto(user, info) {
        const subject = "Notely storage request";
        const body = [
            "Hi Notely team,",
            "",
            "I'd like to request more storage.",
            "",
            `Username: @${user?.username || ""}`,
            `Current usage: ${formatBytes(info.used_bytes)} of ${formatBytes(info.quota_bytes)}`,
            "",
            "Reason:",
        ].join("\n");
        return `mailto:${this.SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    },

    // ---------------- sidebar widget (desktop) ----------------

    sidebar() {
        const el = h("div", { className: "sm-side" });
        let user = null;

        const paint = info => {
            if (info && info.enabled === false) { el.style.display = "none"; return; }
            el.style.display = "";
            if (!info) {
                mount(el, h("div", { className: "skeleton sm-side-skeleton" }));
                return;
            }
            const level = this._level(info);
            el.className = `sm-side sm-${level.key}`;

            const link = h("a", { className: "sm-side-btn", href: this._mailto(user, info) }, "Get more storage");
            mount(el,
                h("button", { className: "sm-side-head", type: "button", onClick: () => Router.go("profile") }, [
                    h("span", { className: "material-symbols-rounded" }, level.key === "ok" ? "cloud" : level.icon),
                    h("strong", {}, level.key === "full" ? "Storage full" : level.key === "critical" ? "Almost full" : "Storage"),
                ]),
                h("div", { className: "sm-side-bar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(info.percent_used || 0)) }, [
                    h("span", { style: `width:${this._pct(info)}%` }),
                ]),
                h("p", { className: "sm-side-text" }, [
                    h("b", {}, formatBytes(info.used_bytes)),
                    ` of ${formatBytes(info.quota_bytes)} used`,
                ]),
                link
            );
        };

        paint(this.current());
        this._subscribe(el, paint);
        Session.getUser().then(u => { user = u; if (this._info) paint(this._info); }).catch(() => {});
        this.load().catch(() => {});
        return el;
    },

    // ---------------- Profile card ----------------

    card(user) {
        const card = h("div", { className: "card sm-card" });

        const paint = info => {
            if (info && info.enabled === false) { card.style.display = "none"; return; }
            card.style.display = "";
            if (!info) {
                mount(card, this._head("ok", null), h("div", { className: "sm-skeleton" }, [
                    h("div", { className: "skeleton skeleton-line", style: "height:34px;width:55%;flex:none" }),
                    h("div", { className: "skeleton skeleton-line", style: "height:12px;border-radius:999px;flex:none" }),
                    h("div", { className: "skeleton skeleton-line", style: "height:58px;flex:none" }),
                ]));
                return;
            }
            const level = this._level(info);
            card.className = `card sm-card sm-${level.key}`;

            const needsMore = level.key !== "ok";
            mount(card,
                this._head(level.key, level.label),
                h("span", { className: "badge badge-success student-offer" }, `Student offer: ${formatBytes(info.quota_bytes)} free`),
                h("div", { className: "sm-usage" }, [
                    h("strong", {}, formatBytes(info.used_bytes)),
                    h("span", {}, `of ${formatBytes(info.quota_bytes)} used`),
                ]),
                h("div", {
                    className: "sm-bar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100",
                    "aria-valuenow": String(Math.round(info.percent_used || 0)),
                    "aria-label": `Storage ${Math.round(info.percent_used || 0)} percent used`,
                }, [
                    h("span", { className: "sm-bar-fill", style: `width:${this._pct(info)}%` }),
                    h("i", { className: "sm-tick sm-tick-70" }),
                    h("i", { className: "sm-tick sm-tick-90" }),
                ]),
                h("div", { className: "sm-stats" }, [
                    this._stat("Free", formatBytes(info.remaining_bytes)),
                    this._stat("Files", String(info.file_count)),
                    this._stat("Used", `${Math.round(info.percent_used || 0)}%`),
                ]),
                h("p", { className: "sm-note" }, [
                    h("span", { className: "material-symbols-rounded" }, level.icon),
                    h("span", {}, level.note),
                ]),
                h("a", {
                    className: needsMore ? "btn btn-primary btn-block sm-cta" : "btn btn-ghost btn-block sm-cta",
                    href: this._mailto(user, info),
                }, [
                    h("span", { className: "material-symbols-rounded" }, needsMore ? "add_circle" : "mail"),
                    needsMore ? "Request more storage" : "Need more space? Contact us",
                ])
            );
        };

        paint(this.current());
        this._subscribe(card, paint);
        this.load({ force: true }).catch(() => {
            if (!this._info) {
                mount(card, this._head("ok", null), h("div", { className: "sm-error" }, [
                    h("span", { className: "material-symbols-rounded" }, "cloud_off"),
                    h("p", {}, "Couldn't load your storage right now."),
                    h("button", {
                        className: "btn btn-ghost btn-sm", type: "button",
                        onClick: () => { paint(null); this.load({ force: true }).catch(() => paint(null)); },
                    }, "Try again"),
                ]));
            }
        });
        return card;
    },

    _head(stateKey, label) {
        return h("div", { className: "sm-head" }, [
            h("div", { className: "sm-title" }, [
                h("span", { className: "sm-icon material-symbols-rounded" }, "cloud"),
                h("strong", {}, "Storage"),
            ]),
            label ? h("span", { className: `sm-pill sm-pill-${stateKey}` }, label) : null,
        ]);
    },

    _stat(label, value) {
        return h("div", { className: "sm-stat" }, [
            h("strong", {}, value),
            h("span", {}, label),
        ]);
    },
};

window.StorageMeter = StorageMeter;

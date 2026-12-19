// ------------------------------------------------------------------
// components/storage-meter.js — the storage card on the Profile page.
// ------------------------------------------------------------------
// StorageMeter.card(user) returns a card straight away (skeleton inside),
// then fills itself in once /storage/me answers. Colours and the status
// pill follow how full the account is:
//   under 70%  -> ok        70-89%  -> warn
//   90-99%     -> critical  100%    -> full
// ------------------------------------------------------------------

const StorageMeter = {
    SUPPORT_EMAIL: "notely.team@gmail.com",
    RING_RADIUS: 52,

    card(user) {
        const card = h("div", { className: "card sm-card" });
        this._load(card, user);
        return card;
    },

    async _load(card, user) {
        mount(card, this._head("ok", null), h("div", { className: "sm-skeleton" }, [
            h("div", { className: "skeleton sm-skeleton-ring" }),
            h("div", { className: "sm-skeleton-lines" }, [
                h("div", { className: "skeleton skeleton-line" }),
                h("div", { className: "skeleton skeleton-line", style: "width:60%;flex:none" }),
            ]),
        ]));

        try {
            const info = await StorageUsageApi.me();
            this._paint(card, info, user);
        } catch (err) {
            mount(card, this._head("ok", null), h("div", { className: "sm-error" }, [
                h("span", { className: "material-symbols-rounded" }, "cloud_off"),
                h("p", {}, "Couldn't load your storage right now."),
                h("button", { className: "btn btn-ghost btn-sm", type: "button", onClick: () => this._load(card, user) }, "Try again"),
            ]));
        }
    },

    // ---------------- state ----------------

    _state(info) {
        const pct = info.percent_used || 0;
        if (info.remaining_bytes <= 0 || pct >= 100) return { key: "full", label: "Storage full", icon: "cloud_off", note: "You can't add new files until you free up space." };
        if (pct >= 90) return { key: "critical", label: "Almost full", icon: "warning", note: "Delete files you don't need, or ask us for more space." };
        if (pct >= 70) return { key: "warn", label: "Running low", icon: "cloud_queue", note: "You've used most of your space." };
        return { key: "ok", label: "Plenty of space", icon: "cloud_done", note: "Notes, scans and documents all count toward this." };
    },

    // ---------------- paint ----------------

    _paint(card, info, user) {
        const state = this._state(info);
        const pct = Math.max(0, Math.min(100, info.percent_used || 0));
        // A tiny but non-zero amount should still show a sliver of ring.
        const shownPct = info.used_bytes > 0 ? Math.max(pct, 2) : 0;

        const percentEl = h("span", { className: "sm-percent-num" }, "0");
        const usedEl = h("strong", { className: "sm-used" }, formatBytes(0));

        const ring = h("div", {
            className: "sm-ring",
            role: "progressbar",
            "aria-valuemin": "0",
            "aria-valuemax": "100",
            "aria-valuenow": String(Math.round(pct)),
            "aria-label": `Storage ${Math.round(pct)} percent used`,
        }, [
            h("div", { html: this._ringSvg() }),
            h("div", { className: "sm-ring-center" }, [
                h("div", { className: "sm-percent" }, [percentEl, h("small", {}, "%")]),
                h("span", { className: "sm-ring-label" }, "used"),
            ]),
        ]);

        const details = h("div", { className: "sm-details" }, [
            h("div", { className: "sm-usage-line" }, [
                usedEl,
                h("span", {}, `of ${formatBytes(info.quota_bytes)}`),
            ]),
            h("div", { className: "sm-stats" }, [
                this._stat("Free", formatBytes(info.remaining_bytes)),
                this._stat("Files", String(info.file_count)),
            ]),
        ]);

        const note = h("p", { className: "sm-note" }, [
            h("span", { className: "material-symbols-rounded" }, state.icon),
            h("span", {}, state.note),
        ]);

        const needsMore = state.key !== "ok";
        const request = h("a", {
            className: needsMore ? "btn btn-primary btn-block sm-cta" : "sm-link",
            href: this._mailto(user, info),
        }, needsMore
            ? [h("span", { className: "material-symbols-rounded" }, "add_circle"), "Request more storage"]
            : [h("span", {}, "Need more space? "), h("strong", {}, "Contact us")]);

        card.className = `card sm-card sm-${state.key}`;
        mount(card,
            this._head(state.key, state.label),
            h("div", { className: "sm-main" }, [ring, details]),
            note,
            request
        );

        this._animate(card, ring, percentEl, usedEl, shownPct, pct, info.used_bytes);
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
            h("span", {}, label),
            h("strong", {}, value),
        ]);
    },

    _ringSvg() {
        const c = 2 * Math.PI * this.RING_RADIUS;
        return `<svg class="sm-ring-svg" viewBox="0 0 120 120" aria-hidden="true">
            <defs>
                <linearGradient id="sm-grad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" style="stop-color:var(--sm-a)"/>
                    <stop offset="1" style="stop-color:var(--sm-b)"/>
                </linearGradient>
            </defs>
            <circle class="sm-ring-track" cx="60" cy="60" r="${this.RING_RADIUS}"/>
            <circle class="sm-ring-fill" cx="60" cy="60" r="${this.RING_RADIUS}" stroke="url(#sm-grad)"
                stroke-dasharray="${c}" stroke-dashoffset="${c}"/>
        </svg>`;
    },

    // Ring sweeps in and the numbers count up. Skipped for people who
    // asked their device for reduced motion.
    _animate(card, ring, percentEl, usedEl, shownPct, pct, usedBytes) {
        const fill = qs(".sm-ring-fill", ring);
        const circumference = 2 * Math.PI * this.RING_RADIUS;
        const target = circumference * (1 - shownPct / 100);
        const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

        if (reduce) {
            fill.style.transition = "none";
            fill.style.strokeDashoffset = String(target);
            percentEl.textContent = String(Math.round(pct));
            usedEl.textContent = formatBytes(usedBytes);
            return;
        }

        requestAnimationFrame(() => requestAnimationFrame(() => {
            fill.style.strokeDashoffset = String(target);
        }));

        const duration = 900;
        const start = performance.now();
        const tick = now => {
            if (!card.isConnected) return;
            const t = Math.min((now - start) / duration, 1);
            const eased = 1 - Math.pow(1 - t, 3);
            percentEl.textContent = String(Math.round(pct * eased));
            usedEl.textContent = formatBytes(usedBytes * eased);
            if (t < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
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
};

// ------------------------------------------------------------------
// pages/home/home.js — dashboard
// ------------------------------------------------------------------
// Top to bottom: top bar -> greeting -> quick actions -> continue
// reading -> one hero card (the most useful next step) -> stat tiles ->
// storage glance -> recently viewed -> your schools -> more starred items.
// The hero is built from real data only: a starred note, subject or
// class first, then your first school, then a "join a school" prompt.
// ------------------------------------------------------------------

const HomePage = {
    async render(container) {
        const user = await Session.getUser();
        const firstName = (user?.name || user?.username || "there").split(" ")[0];

        const topBar = h("div", { className: "app-header home-topbar" }, [
            h("div", { className: "home-brand" }, [
                h("img", { src: "assets/images/logo.png", alt: "" }),
                h("span", {}, "Notely"),
            ]),
            h("button", {
                className: "home-me", type: "button", "aria-label": "Open your profile",
                onClick: () => Router.go("profile"),
            }, [Avatar(user?.name || user?.username, user?.profile_pic, "sm")]),
        ]);

        const greeting = h("div", { className: "home-greeting" }, [
            h("span", { className: "home-date" }, this._dateLabel()),
            h("h1", {}, `${this._greeting()}, ${firstName}`),
        ]);

        const searchBar = this._searchBar();
        const searchInput = qs("input", searchBar.el);

        const quick = h("div", { className: "home-quick" }, [
            this._quickAction("star", "Starred", "starred", () => Router.go("notes")),
            isStudentAccount() ? this._quickAction("folder_shared", "Spaces", "space", () => Router.go("spaces")) : null,
            this._quickAction("school", "Schools", "class", () => Router.go("schools")),
            this._quickAction("menu_book", "Notes", "note", () => Router.go("notes")),
            this._quickAction("person", "Profile", "plain", () => Router.go("profile")),
        ]);

        const body = h("div", { id: "home-body" });
        mount(container, topBar, greeting, searchBar.el, quick, body);

        // Stale-while-revalidate for the whole dashboard:
        //  1. paint instantly from the last snapshot we saved on this device
        //     (survives cache invalidation after mutations, unlike the
        //     per-request cache), so nothing waits on the network;
        //  2. fire the requests independently — each one updates just
        //     its own part of the screen the moment it lands;
        //  3. also listen for background cache refreshes, so data that was
        //     served stale gets swapped in when the fresh copy arrives.
        const snap = this._loadSnapshot();
        const state = {
            // An empty saved list is not proof of "no schools" (you may
            // have just joined one), so wait for the server in that case.
            schools: snap?.schools?.length ? snap.schools : null,
            stars: snap?.stars ?? null,
            storage: snap?.storage ?? null,
            search: "",
        };
        const failed = {};
        const retry = () => this.render(container);
        const alive = () => body.isConnected;
        const persist = () => this._saveSnapshot(state);

        let raf = 0;
        const schedule = () => {
            if (raf) return;
            raf = requestAnimationFrame(() => {
                raf = 0;
                if (alive()) this._paint(body, state, failed, retry);
            });
        };

        // Debounced search across notes, subjects, classes and spaces.
        let searchTimer = null;
        searchInput.addEventListener("input", (e) => {
            const q = e.target.value.trim();
            state.search = q;
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => schedule(), 150);
        });

        const sources = {
            schools: { path: "/school/dashboard", load: () => SchoolsApi.dashboard() },
            stars:   { path: "/stars",            load: () => StarsApi.list() },
            storage: { path: "/storage/me",       load: () => StorageMeter.load({ force: true }) },
        };

        const apply = (key, value) => {
            delete failed[key];
            if (state[key] !== null && JSON.stringify(state[key]) === JSON.stringify(value)) return;
            state[key] = value;
            persist();
            schedule();
        };

        const onCache = (event) => {
            if (!alive()) { window.removeEventListener(CACHE_EVENT, onCache); return; }
            const path = event.detail?.path;
            const key = Object.keys(sources).find(k => sources[k].path === path);
            if (key && event.detail.data) apply(key, event.detail.data);
        };
        window.addEventListener(CACHE_EVENT, onCache);

        // keep "Continue reading" current while the viewer is open on top
        const onRecent = () => {
            if (!alive()) { window.removeEventListener(RECENT_EVENT, onRecent); return; }
            schedule();
        };
        window.addEventListener(RECENT_EVENT, onRecent);

        schedule();

        Object.entries(sources).forEach(([key, src]) => {
            src.load()
                .then(value => apply(key, value))
                .catch(() => {
                    // Keep whatever we already showed. With nothing to show,
                    // say so: never pretend the list is empty.
                    // (Storage is a bonus card — if it fails it just stays hidden.)
                    if (key === "storage") return;
                    if (state[key] === null) { failed[key] = true; schedule(); }
                });
        });
    },

    // ---- Greeting ----
    _greeting() {
        const hour = new Date().getHours();
        if (hour >= 5 && hour < 12) return "Good morning";
        if (hour >= 12 && hour < 17) return "Good afternoon";
        return "Good evening";
    },

    _dateLabel() {
        return new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
    },

    // ---- Dashboard snapshot (last good data, shown instantly next visit) ----
    _snapKey() {
        return `${APP_CACHE_VERSION}:home_snapshot:${CacheService._userScope()}`;
    },

    _loadSnapshot() {
        try {
            const raw = localStorage.getItem(this._snapKey());
            return raw ? JSON.parse(raw) : null;
        } catch { return null; }
    },

    _saveSnapshot(state) {
        try {
            localStorage.setItem(this._snapKey(), JSON.stringify(state));
        } catch { /* storage full — the screen still works without a snapshot */ }
    },

    // ---- Paint ----
    _paint(body, state, failed, retry) {
        const continuing = this._continueCard(RecentDocs.unfinished());
        if (state.schools === null && state.stars === null && !failed.schools && !failed.stars) {
            mount(body,
                ...(continuing ? [continuing] : []),
                h("div", { className: "skeleton home-hero-skeleton" }),
                h("div", { className: "home-stats" }, [1, 2, 3].map(() => h("div", { className: "skeleton home-stat-skeleton" }))),
                h("div", { className: "skeleton skeleton-line", style: "margin-top:12px;height:58px;border-radius:18px;flex:none" })
            );
            return;
        }

        const schools = state.schools;
        const stars = state.stars || { classes: [], subjects: [], notes: [] };
        const items = this._starItems(stars);
        const heroItem = stars.notes?.length ? items.find(i => i.kind === "note") : (stars.subjects?.length ? items.find(i => i.kind === "subject") : items[0]);

        const parts = [continuing];

        // Search results take priority when a query is active.
        if (state.search) {
            parts.push(this._searchResults(stars, schools, state.search));
        }

        // Hero: waits for stars so it doesn't flip from "school" to "starred" a moment later,
        // and for schools before it may suggest joining one.
        const starsPending = state.stars === null && !failed.stars;
        if (starsPending || (!heroItem && schools === null && !failed.schools)) {
            parts.push(h("div", { className: "skeleton home-hero-skeleton" }));
        } else if (!heroItem && schools === null) {
            parts.push(this._heroCard({
                eyebrow: "No connection to Notely", title: "Couldn't load, try again",
                sub: "Check your internet, or give the server a moment.",
                art: "cloud_off", label: "Try again", onClick: retry,
            }));
        } else {
            parts.push(this._hero(heroItem, schools));
        }

        const starredTotal = (stars.classes?.length || 0) + (stars.subjects?.length || 0) + (stars.notes?.length || 0);
        parts.push(h("div", { className: "home-stats" }, [
            this._stat("school", "class", schools ? schools.length : "–", "Schools", () => Router.go("schools")),
            this._stat("star", "starred", state.stars ? starredTotal : "–", "Starred", () => Router.go("notes")),
            this._stat("picture_as_pdf", "note", state.stars ? (stars.notes?.length || 0) : "–", "Starred notes", () => Router.go("notes")),
        ]));

        if (state.storage && state.storage.enabled !== false) parts.push(this._storageGlance(state.storage));

        // Continue reading: notes the user has started but not finished.
        parts.push(this._startedNotes(stars));

        // Recently viewed (whatever is already in "Continue reading" is left out)
        const current = RecentDocs.unfinished();
        const recent = RecentDocs.list().filter(e => e.key !== current?.key).slice(0, 4);
        if (recent.length) {
            parts.push(this._sectionHead("Recently viewed", true, () => RecentDocs.clear(), "Clear"));
            parts.push(h("div", { className: "home-list" }, recent.map(e => this._recentRow(e))));
        }

        // Your schools
        if (schools && schools.length) {
            parts.push(this._sectionHead("Your schools", true, () => Router.go("schools")));
            const list = h("div", { className: "home-list" });
            schools.slice(0, 4).forEach(s => list.appendChild(h("div", {
                className: "home-row", onClick: () => Router.go(`schools/${s.id}`),
            }, [
                Avatar(s.name, s.profile_pic, "sm"),
                h("div", { className: "home-row-text" }, [h("div", { className: "home-row-title" }, s.name)]),
                h("span", { className: "home-chip" }, roleName(s.role)),
                h("span", { className: "material-symbols-rounded home-chev" }, "chevron_right"),
            ])));
            parts.push(list);
        } else if (schools === null && !failed.schools) {
            parts.push(h("div", { className: "skeleton skeleton-line", style: "margin-top:26px;height:120px;border-radius:20px;flex:none" }));
        }

        // Starred
        if (state.stars !== null) {
            const rest = items.filter(i => i !== heroItem);
            if (rest.length) {
                parts.push(this._sectionHead(heroItem ? "Also starred" : "Starred", true, () => Router.go("notes")));
                const list = h("div", { className: "home-list" });
                rest.slice(0, 5).forEach(i => list.appendChild(this._starRow(i)));
                parts.push(list);
            } else if (!heroItem) {
                parts.push(this._sectionHead("Starred", false));
                parts.push(h("div", { className: "home-hint" }, [
                    h("span", { className: "material-symbols-rounded" }, "star"),
                    h("p", {}, "Star a class, subject or note and it shows up here for one-tap access."),
                ]));
            }
        }

        mount(body, ...parts.filter(Boolean));
    },

    // ---- Hero ----
    _hero(item, schools) {
        if (item) {
            return this._heroCard({
                eyebrow: `Starred ${item.tag.toLowerCase()}`, title: item.title, sub: item.subtitle,
                art: item.art, label: "Open", onClick: item.go,
            });
        }
        if (schools && schools.length) {
            const s = schools[0];
            return this._heroCard({
                eyebrow: "Your school", title: s.name, sub: s.status === "approved" ? `You're ${s.role === "Owner" ? "the School Admin" : `a ${String(s.role || "member").toLowerCase()}`} here` : "Under review",
                art: "school", label: "Open school", onClick: () => Router.go(`schools/${s.id}`),
            });
        }
        return this._heroCard({
            eyebrow: "Get started", title: "Join your school",
            sub: "Use the join code from your school.",
            art: "school", label: "Go to Schools", onClick: () => Router.go("schools"),
        });
    },

    _heroCard({ eyebrow, title, sub, art, label, onClick }) {
        return h("div", { className: "home-hero", onClick }, [
            h("span", { className: "material-symbols-rounded home-hero-art", "aria-hidden": "true" }, art),
            h("div", { className: "home-hero-eyebrow" }, eyebrow),
            h("div", { className: "home-hero-title" }, title),
            sub ? h("div", { className: "home-hero-sub" }, sub) : null,
            h("button", { className: "home-hero-btn", type: "button" }, [
                h("span", {}, label),
                h("span", { className: "material-symbols-rounded" }, "arrow_forward"),
            ]),
        ]);
    },

    // ---- Continue reading / Recently viewed (utils/recent-docs.js) ----
    _openRecent(e) {
        if (e.kind === "file") SpacesPage._openPdfFile(e.spaceId, { id: e.fileId, storage_id: e.storageId, name: e.name });
        else NotesPage._openNote({ id: e.noteId, storage_id: e.storageId, name: e.name });
    },

    _when(at) {
        const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86400000);
        if (days <= 0) return "Today";
        if (days === 1) return "Yesterday";
        return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
    },

    _continueCard(e) {
        if (!e) return null;
        const percent = Math.round(((e.page + 1) / e.count) * 100);
        return h("button", { className: "home-continue", type: "button", onClick: () => this._openRecent(e) }, [
            h("span", { className: "home-type home-type-note material-symbols-rounded" }, "auto_stories"),
            h("div", { className: "home-continue-text" }, [
                h("div", { className: "home-continue-eyebrow" }, "Continue reading"),
                h("div", { className: "home-row-title" }, e.name),
                h("div", { className: "home-row-sub" }, `Page ${e.page + 1} of ${e.count} · ${this._when(e.at)}`),
                h("div", { className: "home-continue-bar" }, [h("span", { style: `width:${percent}%` })]),
            ]),
            h("span", { className: "material-symbols-rounded home-chev" }, "chevron_right"),
        ]);
    },

    _recentRow(e) {
        const sub = [e.where, this._when(e.at)].filter(Boolean).join(" · ");
        return h("div", { className: "home-row", onClick: () => this._openRecent(e) }, [
            h("span", { className: `home-type home-type-${e.kind === "file" ? "subject" : "note"} material-symbols-rounded` }, e.kind === "file" ? "folder_shared" : "picture_as_pdf"),
            h("div", { className: "home-row-text" }, [
                h("div", { className: "home-row-title" }, e.name),
                h("div", { className: "home-row-sub" }, sub),
            ]),
            h("span", { className: "material-symbols-rounded home-chev" }, "chevron_right"),
        ]);
    },

    // ---- Storage glance (full meter lives on Profile) ----
    _storageGlance(info) {
        const pct = Math.max(0, Math.min(100, info.percent_used || 0));
        const level = info.remaining_bytes <= 0 ? "full" : pct >= 90 ? "critical" : pct >= 70 ? "warn" : "ok";
        const shown = info.used_bytes > 0 ? Math.max(pct, 2) : 0;

        return h("button", {
            className: `home-storage home-storage-${level}`, type: "button", onClick: () => Router.go("profile"),
        }, [
            h("span", { className: "home-storage-icon material-symbols-rounded" }, level === "ok" ? "cloud" : level === "warn" ? "cloud_queue" : "warning"),
            h("div", { className: "home-storage-text" }, [
                h("div", { className: "home-storage-top" }, [
                    h("strong", {}, level === "full" ? "Storage full" : level === "critical" ? "Almost full" : "Storage"),
                    h("span", {}, `${formatBytes(info.used_bytes)} of ${formatBytes(info.quota_bytes)}`),
                ]),
                h("div", { className: "home-storage-bar" }, [h("span", { style: `width:${shown}%` })]),
            ]),
            h("span", { className: "material-symbols-rounded home-chev" }, "chevron_right"),
        ]);
    },

    // ---- Quick actions (the row of shortcuts under the greeting) ----
    _quickAction(icon, label, kind, onClick) {
        return h("button", { className: `home-qa home-qa-${kind}`, type: "button", onClick }, [
            h("span", { className: "home-qa-icon material-symbols-rounded" }, icon),
            h("span", {}, label),
        ]);
    },

    // ---- Stat tile ----
    _stat(icon, kind, num, label, onClick) {
        return h("button", { className: "home-stat", type: "button", onClick }, [
            h("span", { className: `home-stat-icon home-qa-${kind} material-symbols-rounded` }, icon),
            h("div", { className: "home-stat-num" }, String(num)),
            h("div", { className: "home-stat-label" }, label),
        ]);
    },

    _sectionHead(title, showLink, onLink, linkText = "See all") {
        return h("div", { className: "home-section-head" }, [
            h("h2", {}, title),
            showLink ? h("button", { className: "home-link", type: "button", onClick: onLink }, linkText) : null,
        ]);
    },

    // ---- Search bar (debounced, client-side across starred items) ----
    _searchBar() {
        const searchInput = h("input", {
            className: "home-search-input", type: "search",
            placeholder: "Search notes, subjects, classes, spaces",
            autocomplete: "off",
        });
        const clearBtn = h("button", {
            className: "home-search-clear", type: "button", title: "Clear", style: "display:none",
            onClick: (e) => { e.stopPropagation(); searchInput.value = ""; searchInput.dispatchEvent(new Event("input")); },
        }, [h("span", { className: "material-symbols-rounded" }, "close")]);
        const wrap = h("div", { className: "home-search-wrap" }, [
            h("span", { className: "material-symbols-rounded home-search-icon" }, "search"),
            searchInput,
            clearBtn,
        ]);
        searchInput.addEventListener("input", () => {
            clearBtn.style.display = searchInput.value.trim() ? "grid" : "none";
        });
        return { el: wrap, input: searchInput };
    },

    // ---- Starred items (shared by the hero and the list) ----
    // Routing mirrors the Notes tab (see NotesPage._starGroups); a starred
    // note opens straight in the viewer.
    _starItems(stars) {
        const where = x => [x.school_name, `${x.class_name} ${x.section}`.trim()].filter(Boolean).join(" • ");

        const classes = (stars.classes || []).map(x => ({
            kind: "class", tag: "Class", icon: "school", art: "school",
            title: `${x.class_name}${x.section ? ` ${x.section}` : ""}`, subtitle: x.school_name || "",
            go: () => Router.go(`notes/school/${x.school_id}/class/${encodeURIComponent(x.class_name)}/${encodeURIComponent(x.section)}`),
        }));

        const subjects = (stars.subjects || []).map(x => ({
            kind: "subject", tag: "Subject", icon: "auto_stories", art: "auto_stories",
            title: x.name, subtitle: where(x),
            go: () => Router.go(`notes/subject/${x.school_id}/${encodeURIComponent(x.class_name)}/${encodeURIComponent(x.section)}/${x.id}/${encodeURIComponent(x.name)}`),
        }));

        const notes = (stars.notes || []).map(x => ({
            kind: "note", tag: "Note", icon: "picture_as_pdf", art: "description",
            title: x.name, subtitle: where(x),
            go: () => NotesPage._openNote(x),
        }));

        return [...classes, ...subjects, ...notes];
    },

    _starRow(item) {
        return h("div", { className: "home-row", onClick: item.go }, [
            h("span", { className: `home-type home-type-${item.kind} material-symbols-rounded` }, item.icon),
            h("div", { className: "home-row-text" }, [
                h("div", { className: "home-row-title" }, item.title),
                h("div", { className: "home-row-sub" }, item.subtitle),
            ]),
            h("span", { className: "home-tag" }, item.tag),
        ]);
    },

    // ---- Search results (client-side across starred items + schools) ----
    _match(item, q) {
        const haystack = [
            item.title, item.subtitle, item.tag,
            item.school_name || "", item.class_name || "", item.section || "",
            item.description || "", item.name || "",
        ].join(" ").toLowerCase();
        return haystack.includes(q);
    },

    _searchResults(stars, schools, q) {
        const query = q.trim().toLowerCase();
        if (!query) return null;

        const items = this._starItems(stars);
        const schoolItems = (schools || []).map(s => ({
            kind: "school", tag: "School", icon: "school", art: "school",
            title: s.name, subtitle: (s.role && roleName(s.role)) || s.description || "",
            go: () => Router.go(`schools/${s.id}`),
        }));
        const matches = [...items, ...schoolItems].filter(i => this._match(i, query));

        if (!matches.length) {
            return h("div", { className: "home-section-head" }, [
                h("h2", {}, "Search results"),
                h("p", { className: "home-hint", style: "margin:0;padding:14px;border:none;background:none;box-shadow:none" },
                    [h("span", { className: "material-symbols-rounded" }, "search"), " No matches found"]),
            ]);
        }

        const list = h("div", { className: "home-list" });
        matches.slice(0, 8).forEach(item => list.appendChild(h("div", { className: "home-row", onClick: item.go }, [
            h("span", { className: `home-type home-type-${item.kind} material-symbols-rounded` }, item.icon),
            h("div", { className: "home-row-text", style: "flex:1;min-width:0" }, [
                h("div", { className: "home-row-title" }, item.title),
                h("div", { className: "home-row-sub" }, item.subtitle || ""),
            ]),
            h("span", { className: "material-symbols-rounded home-chev" }, "chevron_right"),
        ])));

        return h("div", {}, [
            h("div", { className: "home-section-head" }, [h("h2", {}, "Search results")]),
            list,
        ]);
    },

    // ---- Continue reading / started notes ----
    // Shows notes the user has started (status "Under_progress") with the
    // page they last reached, so they can resume reading in one tap.
    _startedNotes(stars) {
        const started = (stars.notes || []).filter(n => n.status === "Under_progress");
        if (!started.length) return null;

        const current = RecentDocs.unfinished();
        const rows = started.map(n => {
            const recent = (RecentDocs.list() || []).find(e => e.storageId === n.storage_id);
            const page = recent ? recent.page : 0;
            const count = recent ? Math.max(recent.count, 1) : 1;
            const percent = count > 1 ? Math.round(((page + 1) / count) * 100) : 0;
            const go = () => NotesPage._openNote({ ...n, storage_id: n.storage_id });
            return h("div", { className: "home-row", onClick: go }, [
                h("span", { className: "home-type home-type-note material-symbols-rounded" }, "picture_as_pdf"),
                h("div", { className: "home-row-text", style: "flex:1;min-width:0" }, [
                    h("div", { className: "home-row-title" }, n.name),
                    h("div", { className: "home-row-sub" },
                        recent ? `Page ${page + 1} of ${count} · ${this._when(recent.at)}` : "Not opened yet"),
                    h("div", { className: "home-continue-bar", style: "margin-top:6px" }, [
                        h("span", { style: `width:${percent}%` }),
                    ]),
                ]),
                h("span", { className: "material-symbols-rounded home-chev" }, "chevron_right"),
            ]);
        });

        return h("div", {}, [
            h("div", { className: "home-section-head" }, [h("h2", {}, "Continue reading")]),
            h("div", { className: "home-list" }, ...rows),
        ]);
    },
};

window.HomePage = HomePage;

// ------------------------------------------------------------------
// utils/pdf-viewer.js — full-screen document viewer (PDF + images).
// ------------------------------------------------------------------
//   PdfViewer.open(blob, { name, storageId })      PDF, or a single image
//   PdfViewer.openImages(blobs, { name, start, onDelete })
//
// PDFs are drawn with PDF.js onto <canvas>, images go through the same
// canvas pipeline, so page turning, zoom and rotate behave the same for
// both. This module never fetches a file or receives a server URL:
// callers pass an already authorised Blob.
//
// Rotation and night mode only change how the file is shown. Nothing is
// written back to the stored file.
// ------------------------------------------------------------------

const PdfViewer = {
    _PDFJS_VERSION: "3.11.174",
    _workerReady: false,
    _MIN: 1,
    _MAX: 5,

    _ensureWorker() {
        if (this._workerReady || !window.pdfjsLib) return;
        pdfjsLib.GlobalWorkerOptions.workerSrc =
            `https://cdn.jsdelivr.net/npm/pdfjs-dist@${this._PDFJS_VERSION}/legacy/build/pdf.worker.min.js`;
        this._workerReady = true;
    },

    _pref(key, value) {
        try {
            if (value === undefined) return localStorage.getItem(`notely_viewer_${key}`);
            localStorage.setItem(`notely_viewer_${key}`, value);
        } catch { /* private mode: preferences just aren't remembered */ }
        return null;
    },

    async _isPdf(blob) {
        const head = await blob.slice(0, 1024).text();
        return head.includes("%PDF-");
    },

    // What kind of picture this really is, read from its first bytes (the
    // server may label a download only as "application/octet-stream").
    async _imageType(blob) {
        if (blob.type.startsWith("image/")) return blob.type;
        const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
        if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
        if (b[0] === 0x47 && b[1] === 0x49) return "image/gif";
        if (b[0] === 0x52 && b[8] === 0x57) return "image/webp";
        return "image/jpeg";
    },

    // ---------------- sources: what a "page" is ----------------

    async _pdfSource(blob) {
        this._ensureWorker();
        if (!window.pdfjsLib) throw Object.assign(new Error("no pdfjs"), { name: "NoViewer" });
        const doc = await pdfjsLib.getDocument({ data: await blob.arrayBuffer() }).promise;
        const pages = new Map();
        const get = (i) => {
            if (!pages.has(i)) pages.set(i, doc.getPage(i + 1));
            return pages.get(i);
        };
        const viewport = (page, scale, rotation) =>
            page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 });
        return {
            kind: "pdf",
            count: doc.numPages,
            async size(i, rotation) {
                const v = viewport(await get(i), 1, rotation);
                return { w: v.width, h: v.height };
            },
            // Returns { promise, cancel } so a stale render can be stopped.
            render(i, canvas, width, rotation) {
                let task = null, cancelled = false;
                const promise = (async () => {
                    const page = await get(i);
                    if (cancelled) return false;
                    const base = viewport(page, 1, rotation);
                    const v = viewport(page, width / base.width, rotation);
                    canvas.width = Math.floor(v.width);
                    canvas.height = Math.floor(v.height);
                    task = page.render({ canvasContext: canvas.getContext("2d"), viewport: v });
                    try { await task.promise; } catch { return false; }
                    return !cancelled;
                })();
                return { promise, cancel: () => { cancelled = true; task?.cancel(); } };
            },
            destroy: () => doc.destroy(),
        };
    },

    async _imageSource(blobs) {
        const load = (blob) => new Promise((resolve, reject) => {
            const url = URL.createObjectURL(blob);
            const img = new Image();
            img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
            img.onerror = () => { URL.revokeObjectURL(url); reject(Object.assign(new Error("bad image"), { name: "BadImage" })); };
            img.src = url;
        });
        const images = await Promise.all(blobs.map(load));
        return {
            kind: "image",
            count: images.length,
            async size(i, rotation) {
                const img = images[i], side = rotation % 180 !== 0;
                return side
                    ? { w: img.naturalHeight, h: img.naturalWidth }
                    : { w: img.naturalWidth, h: img.naturalHeight };
            },
            render(i, canvas, width, rotation) {
                const img = images[i], side = rotation % 180 !== 0;
                const w = side ? img.naturalHeight : img.naturalWidth;
                const h_ = side ? img.naturalWidth : img.naturalHeight;
                const scale = Math.min(1, width / w);   // never upscale the bitmap
                canvas.width = Math.max(1, Math.floor(w * scale));
                canvas.height = Math.max(1, Math.floor(h_ * scale));
                const ctx = canvas.getContext("2d");
                ctx.translate(canvas.width / 2, canvas.height / 2);
                ctx.rotate(rotation * Math.PI / 180);
                ctx.drawImage(img, -img.naturalWidth * scale / 2, -img.naturalHeight * scale / 2,
                    img.naturalWidth * scale, img.naturalHeight * scale);
                return { promise: Promise.resolve(true), cancel() {} };
            },
            destroy() {},
        };
    },

    // ---------------- public ----------------

    async open(blob, meta = {}) {
        const isPdf = await this._isPdf(blob);
        if (!isPdf) blob = new Blob([blob], { type: await this._imageType(blob) });
        return this._show({
            name: meta.name || "Document",
            blobs: [blob],
            storageId: meta.storageId,
            onPage: meta.onPage,
            load: () => isPdf ? this._pdfSource(blob) : this._imageSource([blob]),
            isPdf,
            viewOnly: meta.viewOnly === true,
        });
    },

    openImages(blobs, meta = {}) {
        return this._show({
            name: meta.name || "Photo",
            blobs,
            load: () => this._imageSource(blobs),
            isPdf: false,
            start: meta.start || 0,
            onDelete: meta.onDelete,
        });
    },

    // ---------------- viewer ----------------

    async _show(opts) {
        const self = this;
        const icon = (name) => h("span", { className: "material-symbols-rounded", "aria-hidden": "true" }, name);
        const button = (iconName, label, onClick, className = "dv-btn", text = null) => {
            const el = h("button", { className, type: "button", title: label, "aria-label": label },
                [icon(iconName), text ? h("span", { className: "dv-btn-text" }, text) : null].filter(Boolean));
            el.addEventListener("click", onClick);
            return el;
        };

        const st = {
            source: null, sizes: [], closed: false,
            page: opts.start || 0,
            zoom: 1,
            rotation: 0,
            mode: opts.isPdf && self._pref("mode") === "scroll" ? "scroll" : "page",
            night: opts.isPdf && self._pref("night") === "1",
            slots: [],           // { el, i, task, key }
            viewOnly: opts.viewOnly === true,
        };
        const memoryKey = opts.storageId ? `page_${opts.storageId}` : null;

        // ----- chrome
        const title = h("div", { className: "dv-title" }, opts.name);
        const subtitle = h("div", { className: "dv-subtitle" }, "Opening…");
        const zoomLabel = h("button", { className: "dv-zoom-label", type: "button", title: "Fit to screen" }, "100%");
        const desktopTools = h("div", { className: "dv-tools-wide" }, [
            button("remove", "Zoom out", () => setZoom(st.zoom / 1.25)),
            zoomLabel,
            button("add", "Zoom in", () => setZoom(st.zoom * 1.25)),
            h("span", { className: "dv-sep" }),
            button("rotate_right", "Rotate", () => rotate()),
            opts.isPdf ? button("view_agenda", "Scroll or page view", () => toggleMode()) : null,
            opts.isPdf ? button("dark_mode", "Night reading", () => toggleNight()) : null,
            button("fullscreen", "Full screen", () => fullscreen()),
        ].filter(Boolean));
        const canShareFiles = !st.viewOnly && !!navigator.share && navigator.canShare?.({ files: [currentBlob()] });
        const header = h("header", { className: "dv-top" }, [
            button("arrow_back", "Back", () => close()),
            h("div", { className: "dv-heading" }, [title, subtitle]),
            desktopTools,
            opts.onDelete
                ? button("delete", "Remove photo", () => { const i = st.page; close(); opts.onDelete(i); })
                : canShareFiles && button("ios_share", "Share", () => share()),
            opts.onDelete ? null : !st.viewOnly && button("download", "Download", () => download()),
        ].filter(Boolean));

        const content = h("div", { className: "dv-content" });
        const stage = h("div", { className: "dv-stage", tabindex: "-1" }, [content]);
        const stateEl = h("div", { className: "dv-state" }, [h("div", { className: "spinner" }), h("p", {}, "Opening…")]);
        const thumbs = h("aside", { className: "dv-thumbs", "aria-label": "Pages" });

        const prevBtn = button("chevron_left", "Previous page", () => go(st.page - 1));
        const nextBtn = button("chevron_right", "Next page", () => go(st.page + 1));
        const slider = h("input", { className: "dv-slider", type: "range", min: "1", max: "1", value: "1", "aria-label": "Page" });
        const pageInput = h("input", { className: "dv-page-input", type: "text", inputmode: "numeric", value: "1", "aria-label": "Go to page" });
        const pageTotal = h("span", { className: "dv-page-total" }, "/ 1");
        const pager = h("div", { className: "dv-pager" }, [
            prevBtn, slider, h("label", { className: "dv-page-box" }, [pageInput, pageTotal]), nextBtn,
        ]);

        const tool = (iconName, text, onClick) => button(iconName, text, onClick, "dv-tool", text);
        const thumbTool = tool("grid_view", "Pages", () => toggleThumbs());
        const modeTool = tool("view_agenda", "Scroll", () => toggleMode());
        const nightTool = tool("dark_mode", "Night", () => toggleNight());
        const toolbar = h("nav", { className: "dv-toolbar" }, [
            thumbTool,
            tool("rotate_right", "Rotate", () => rotate()),
            opts.isPdf ? modeTool : null,
            tool("zoom_in", "Zoom", () => setZoom(st.zoom >= 3 ? 1 : st.zoom < 1.5 ? 2 : 3)),
            opts.isPdf ? nightTool : null,
            tool("fullscreen", "Full", () => fullscreen()),
        ].filter(Boolean));

        const bottom = h("footer", { className: "dv-bottom" }, [pager, toolbar]);
        const main = h("div", { className: "dv-main" }, [thumbs, stage, stateEl]);
        const panel = h("div", { className: "dv-panel" }, [header, main, bottom]);
        panel.classList.toggle("dv-night", st.night);
        panel.classList.toggle("dv-loading", true);

        // ----- open / close (phone Back button closes the viewer first)
        let observer = null, thumbObserver = null, resizeTimer = null;
        const onKey = (e) => handleKey(e);
        const onPop = () => close(true);
        const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => layout(), 120); };

        function close(fromHistory = false) {
            if (st.closed) return;
            st.closed = true;
            window.removeEventListener("keydown", onKey);
            window.removeEventListener("popstate", onPop);
            window.removeEventListener("resize", onResize);
            observer?.disconnect();
            st.slots.forEach(s => s.task?.cancel());
            st.source?.destroy();
            if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
            Sheet.close();
            if (!fromHistory && history.state?.notelyViewer) history.back();
        }

        Sheet.open(panel, { kind: "fullscreen", dismissible: false });
        history.pushState({ notelyViewer: true }, "");
        window.addEventListener("popstate", onPop);
        window.addEventListener("keydown", onKey);
        window.addEventListener("resize", onResize);

        // ----- load
        const fail = (message) => {
            mount(stateEl, icon("error_outline"), h("p", {}, message));
            subtitle.textContent = "Couldn't open";
        };
        try {
            st.source = await opts.load();
            if (st.closed) { st.source.destroy(); return; }
            const saved = memoryKey ? Number(self._pref(memoryKey)) : 0;
            if (saved > 0 && saved < st.source.count) st.page = saved;
            await measure();
        } catch (err) {
            console.error("PdfViewer: could not open", err);
            if (st.closed) return;
            if (err?.name === "PasswordException") fail("This PDF is password-protected and can't be opened here.");
            else if (err?.name === "InvalidPDFException" || err?.name === "MissingPDFException" || err?.name === "BadImage") {
                // Probably a broken download: drop the cached copy so the next open re-fetches it.
                if (opts.storageId) StorageService?.clear?.(opts.storageId);
                fail("This file is damaged and couldn't be opened. Try opening it again.");
            } else fail("The viewer couldn't load. Check your connection and try again.");
            return;
        }
        if (st.closed) return;

        const many = st.source.count > 1;
        stateEl.remove();
        panel.classList.remove("dv-loading");
        panel.classList.toggle("dv-single", !many);
        thumbTool.disabled = !many;
        slider.max = String(st.source.count);
        pageTotal.textContent = `/ ${st.source.count}`;
        if (window.matchMedia("(min-width: 900px)").matches && many) panel.classList.add("dv-thumbs-open");
        build();
        buildThumbs();
        bindGestures();
        stage.focus({ preventScroll: true });

        // ----- sizing
        async function measure() {
            st.sizes = await Promise.all(Array.from({ length: st.source.count }, (_, i) => st.source.size(i, st.rotation)));
        }

        // CSS size of a page at the current zoom. 100% = fit: the whole page
        // in page view, the page width in scroll view.
        function boxSize(i) {
            const { w, h: ph } = st.sizes[i];
            const pad = 24;
            const maxW = Math.max(80, stage.clientWidth - pad);
            const maxH = Math.max(80, stage.clientHeight - pad);
            const fit = st.mode === "page"
                ? Math.min(maxW / w, maxH / ph)
                : Math.min(maxW, 900) / w;
            return { w: Math.floor(w * fit * st.zoom), h: Math.floor(ph * fit * st.zoom) };
        }

        function makeSlot(i) {
            return { i, el: h("div", { className: "dv-page", dataset: { page: String(i) } }), task: null, key: "" };
        }

        function build() {
            observer?.disconnect();
            st.slots.forEach(s => s.task?.cancel());
            const list = st.mode === "page"
                ? [st.page]
                : Array.from({ length: st.source.count }, (_, i) => i);
            st.slots = list.map(makeSlot);
            content.className = `dv-content dv-mode-${st.mode}`;
            mount(content, ...st.slots.map(s => s.el));
            st.slots.forEach(size);
            if (st.mode === "scroll") {
                observer = new IntersectionObserver((entries) => entries.forEach((entry) => {
                    const slot = st.slots[Number(entry.target.dataset.page)];
                    if (!slot) return;
                    slot.near = entry.isIntersecting;
                    if (entry.isIntersecting) draw(slot);
                    else release(slot);
                }), { root: stage, rootMargin: "800px 0px" });
                st.slots.forEach(s => observer.observe(s.el));
                scrollToPage(st.page);
            } else {
                stage.scrollTo(0, 0);
                draw(st.slots[0]);
            }
            sync();
        }

        function size(slot) {
            const { w, h: ph } = boxSize(slot.i);
            slot.el.style.width = `${w}px`;
            slot.el.style.height = `${ph}px`;
        }

        // Render off-screen and swap, so zooming never flashes a blank page.
        function draw(slot) {
            if (st.closed) return;
            const cssW = parseFloat(slot.el.style.width), cssH = parseFloat(slot.el.style.height);
            let px = cssW * Math.min(window.devicePixelRatio || 1, 2.5);
            const maxPixels = 9e6;   // phones refuse very large canvases
            const pixels = px * px * (cssH / cssW);
            if (pixels > maxPixels) px *= Math.sqrt(maxPixels / pixels);
            const key = `${Math.round(px)}:${st.rotation}`;
            if (slot.key === key) return;
            slot.task?.cancel();
            slot.key = key;
            const canvas = document.createElement("canvas");
            slot.task = st.source.render(slot.i, canvas, px, st.rotation);
            slot.task.promise.then((ok) => {
                if (ok && !st.closed) mount(slot.el, canvas);
            }).catch(() => { slot.key = ""; });
        }

        // Scroll view: free memory for pages far off screen.
        function release(slot) {
            slot.task?.cancel();
            slot.key = "";
            clear(slot.el);
        }

        function layout() {
            if (st.closed || !st.source) return;
            st.slots.forEach(size);
            st.slots.forEach(s => { if (st.mode === "page" || s.near) draw(s); });
            sync();
        }

        // ----- actions
        function sync() {
            const n = st.source.count, p = st.page + 1;
            subtitle.textContent = opts.isPdf
                ? `PDF · page ${p} of ${n}`
                : (n > 1 ? `Photo ${p} of ${n}` : "Image");
            slider.value = String(p);
            slider.style.setProperty("--dv-progress", `${n > 1 ? (st.page / (n - 1)) * 100 : 0}%`);
            if (document.activeElement !== pageInput) pageInput.value = String(p);
            prevBtn.disabled = st.page <= 0;
            nextBtn.disabled = st.page >= n - 1;
            zoomLabel.textContent = `${Math.round(st.zoom * 100)}%`;
            modeTool.classList.toggle("active", st.mode === "scroll");
            nightTool.classList.toggle("active", st.night);
            thumbTool.classList.toggle("active", panel.classList.contains("dv-thumbs-open"));
            thumbs.querySelectorAll(".dv-thumb").forEach((el, i) => el.classList.toggle("active", i === st.page));
            if (panel.classList.contains("dv-thumbs-open")) {
                const active = thumbs.children[st.page];
                if (active && (active.offsetTop < thumbs.scrollTop || active.offsetTop + active.offsetHeight > thumbs.scrollTop + thumbs.clientHeight))
                    thumbs.scrollTop = active.offsetTop - 12;
            }
            if (memoryKey) self._pref(memoryKey, String(st.page));
            opts.onPage?.(st.page, st.source.count);
        }

        function go(i, direction) {
            const next = Math.max(0, Math.min(st.source.count - 1, i));
            if (next === st.page) return;
            const dir = direction || Math.sign(next - st.page);
            st.page = next;
            if (st.mode === "page") {
                st.zoom = 1;
                build();
                content.classList.add(dir > 0 ? "dv-from-right" : "dv-from-left");
            } else {
                scrollToPage(next);
                sync();
            }
        }

        function scrollToPage(i) {
            const el = st.slots[i]?.el;
            if (el) stage.scrollTop = el.offsetTop - 12;
        }

        // Zoom around a point on screen (defaults to the middle).
        function setZoom(value, cx, cy) {
            if (!st.source) return;
            const zoom = Math.max(self._MIN, Math.min(self._MAX, value));
            const box = stage.getBoundingClientRect();
            const x = (cx ?? box.left + box.width / 2), y = (cy ?? box.top + box.height / 2);
            const target = st.slots.find(s => s.el.getBoundingClientRect().bottom >= y) || st.slots[st.slots.length - 1];
            const before = target.el.getBoundingClientRect();
            const fx = (x - before.left) / before.width, fy = (y - before.top) / before.height;
            st.zoom = Math.abs(zoom - 1) < 0.04 ? 1 : zoom;
            st.slots.forEach(size);
            const after = target.el.getBoundingClientRect();
            stage.scrollLeft += after.left + fx * after.width - x;
            stage.scrollTop += after.top + fy * after.height - y;
            st.slots.forEach(s => { if (st.mode === "page" || s.near) draw(s); });
            sync();
        }

        async function rotate() {
            if (!st.source) return;
            st.rotation = (st.rotation + 90) % 360;
            st.zoom = 1;
            await measure();
            build();
            thumbs.querySelectorAll(".dv-thumb").forEach(el => { el.dataset.done = ""; thumbObserver.unobserve(el); thumbObserver.observe(el); });
        }

        function toggleMode() {
            if (!st.source || !opts.isPdf) return;
            st.mode = st.mode === "page" ? "scroll" : "page";
            st.zoom = 1;
            self._pref("mode", st.mode);
            build();
            Toast.show(st.mode === "scroll" ? "Scroll view" : "Page by page");
        }

        function toggleNight() {
            st.night = !st.night;
            panel.classList.toggle("dv-night", st.night);
            self._pref("night", st.night ? "1" : "0");
            if (st.source) sync();
        }

        function toggleThumbs(force) {
            panel.classList.toggle("dv-thumbs-open", force);
            sync();
            if (window.matchMedia("(min-width: 900px)").matches) setTimeout(layout, 220);
        }

        function fullscreen() {
            if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
            if (panel.requestFullscreen) panel.requestFullscreen().catch(() => panel.classList.toggle("dv-immersive"));
            else panel.classList.toggle("dv-immersive");   // iPhone: hide the bars instead
        }

        // ----- thumbnails
        function buildThumbs() {
            thumbObserver = new IntersectionObserver((entries) => entries.forEach((entry) => {
                const el = entry.target;
                if (!entry.isIntersecting || el.dataset.done === "1") return;
                el.dataset.done = "1";
                const canvas = document.createElement("canvas");
                st.source.render(Number(el.dataset.page), canvas, 220, st.rotation).promise
                    .then((ok) => { if (ok) mount(el.firstChild, canvas); })
                    .catch(() => { el.dataset.done = ""; });
            }), { root: thumbs, rootMargin: "200px" });
            for (let i = 0; i < st.source.count; i++) {
                const item = h("button", { className: "dv-thumb", type: "button", "aria-label": `Page ${i + 1}`, dataset: { page: String(i) } },
                    [h("span", { className: "dv-thumb-art" }), h("span", { className: "dv-thumb-num" }, String(i + 1))]);
                item.addEventListener("click", () => {
                    go(i);
                    if (!window.matchMedia("(min-width: 900px)").matches) toggleThumbs(false);
                });
                thumbs.appendChild(item);
                thumbObserver.observe(item);
            }
            sync();
        }

        // ----- files
        function fileName() {
            const clean = opts.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "note";
            const type = opts.blobs[opts.blobs.length > 1 ? st.page : 0].type;
            const ext = opts.isPdf ? "pdf" : (type.split("/")[1] || "jpg").replace("jpeg", "jpg");
            return clean.toLowerCase().endsWith(`.${ext}`) ? clean : `${clean}.${ext}`;
        }
        function currentBlob() { return opts.blobs[opts.blobs.length > 1 ? st.page : 0]; }
        function download() {
            if (st.viewOnly) return;
            const url = URL.createObjectURL(currentBlob());
            const a = h("a", { href: url, download: fileName(), style: "display:none" });
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
        }
        async function share() {
            const file = new File([currentBlob()], fileName(), { type: opts.isPdf ? "application/pdf" : currentBlob().type });
            if (!navigator.canShare?.({ files: [file] })) { download(); Toast.show("File sharing isn't available on this browser — downloaded instead."); return; }
            try { await navigator.share({ files: [file], title: opts.name }); }
            catch (err) { if (err?.name !== "AbortError") Toast.error("Couldn't share this file."); }
        }

        // ----- input
        slider.addEventListener("input", () => go(Number(slider.value) - 1));
        pageInput.addEventListener("focus", () => pageInput.select());
        pageInput.addEventListener("change", () => { const n = parseInt(pageInput.value, 10); if (n) go(n - 1); pageInput.blur(); if (st.source) sync(); });
        pageInput.addEventListener("keydown", (e) => { if (e.key === "Enter") pageInput.blur(); });
        zoomLabel.addEventListener("click", () => setZoom(1));
        content.addEventListener("animationend", () => content.classList.remove("dv-from-right", "dv-from-left"));

        let frame = 0;
        stage.addEventListener("scroll", () => {
            if (st.mode !== "scroll" || frame) return;
            frame = requestAnimationFrame(() => {
                frame = 0;
                if (st.closed) return;
                const atEnd = stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 2;
                const mid = stage.scrollTop + stage.clientHeight / 2;
                const found = atEnd ? st.slots.length - 1 : st.slots.findIndex(s => s.el.offsetTop + s.el.offsetHeight >= mid);
                if (found >= 0 && found !== st.page) { st.page = found; sync(); }
            });
        }, { passive: true });

        function handleKey(e) {
            if (!st.source || e.target.tagName === "INPUT" || e.ctrlKey || e.metaKey || e.altKey) {
                if (e.key === "Escape") close();
                return;
            }
            const pageView = st.mode === "page" && st.zoom === 1;
            const actions = {
                Escape: () => panel.classList.contains("dv-immersive") ? panel.classList.remove("dv-immersive") : close(),
                ArrowRight: () => st.zoom === 1 ? go(st.page + 1) : (stage.scrollLeft += 80),
                ArrowLeft: () => st.zoom === 1 ? go(st.page - 1) : (stage.scrollLeft -= 80),
                PageDown: () => go(st.page + 1),
                PageUp: () => go(st.page - 1),
                ArrowDown: () => pageView ? go(st.page + 1) : (stage.scrollTop += 80),
                ArrowUp: () => pageView ? go(st.page - 1) : (stage.scrollTop -= 80),
                Home: () => go(0),
                End: () => go(st.source.count - 1),
                "+": () => setZoom(st.zoom * 1.25),
                "=": () => setZoom(st.zoom * 1.25),
                "-": () => setZoom(st.zoom / 1.25),
                "0": () => setZoom(1),
                r: () => rotate(),
                f: () => fullscreen(),
            };
            if (actions[e.key]) { e.preventDefault(); actions[e.key](); }
        }

        function bindGestures() {
            let pinch = null, swipe = null, lastTap = 0, tapTimer = null, lastTouch = 0;
            const spread = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
            const toggleBars = () => panel.classList.toggle("dv-immersive");

            stage.addEventListener("touchstart", (e) => {
                lastTouch = Date.now();
                if (e.touches.length === 2) {
                    const x = (e.touches[0].clientX + e.touches[1].clientX) / 2;
                    const y = (e.touches[0].clientY + e.touches[1].clientY) / 2;
                    const box = content.getBoundingClientRect();
                    pinch = { start: spread(e.touches), x, y, ratio: 1 };
                    content.style.transformOrigin = `${x - box.left}px ${y - box.top}px`;
                    swipe = null;
                    clearTimeout(tapTimer);
                } else if (e.touches.length === 1) {
                    swipe = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
                }
            }, { passive: true });

            stage.addEventListener("touchmove", (e) => {
                if (!pinch || e.touches.length !== 2) return;
                e.preventDefault();
                const raw = spread(e.touches) / pinch.start;
                pinch.ratio = Math.max(self._MIN / st.zoom, Math.min(self._MAX / st.zoom, raw));
                content.style.transform = `scale(${pinch.ratio})`;
            }, { passive: false });

            stage.addEventListener("touchend", (e) => {
                lastTouch = Date.now();
                if (pinch) {
                    if (e.touches.length < 2) {
                        content.style.transform = "";
                        setZoom(st.zoom * pinch.ratio, pinch.x, pinch.y);
                        pinch = null;
                    }
                    return;
                }
                if (!swipe || e.touches.length) return;
                const end = e.changedTouches[0];
                const dx = end.clientX - swipe.x, dy = end.clientY - swipe.y, dt = Date.now() - swipe.t;
                swipe = null;
                if (st.mode === "page" && st.zoom === 1 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                    go(st.page + (dx < 0 ? 1 : -1));
                    return;
                }
                if (Math.abs(dx) > 10 || Math.abs(dy) > 10 || dt > 300) return;
                // tap: double = zoom, single = show / hide the bars
                if (Date.now() - lastTap < 300) {
                    clearTimeout(tapTimer);
                    lastTap = 0;
                    setZoom(st.zoom > 1 ? 1 : 2.5, end.clientX, end.clientY);
                } else {
                    lastTap = Date.now();
                    tapTimer = setTimeout(toggleBars, 300);
                }
            });
            stage.addEventListener("touchcancel", () => { pinch = null; swipe = null; content.style.transform = ""; });

            stage.addEventListener("dblclick", (e) => {
                if (Date.now() - lastTouch < 800) return;
                setZoom(st.zoom > 1 ? 1 : 2.5, e.clientX, e.clientY);
            });
            stage.addEventListener("wheel", (e) => {
                if (!e.ctrlKey && !e.metaKey) return;
                e.preventDefault();
                setZoom(st.zoom * Math.exp(-e.deltaY / 300), e.clientX, e.clientY);
            }, { passive: false });

            // mouse drag to pan when zoomed
            let drag = null;
            stage.addEventListener("pointerdown", (e) => {
                if (e.pointerType !== "mouse" || e.button !== 0 || st.zoom === 1) return;
                drag = { x: e.clientX, y: e.clientY, l: stage.scrollLeft, t: stage.scrollTop };
                stage.setPointerCapture(e.pointerId);
            });
            stage.addEventListener("pointermove", (e) => {
                if (!drag) return;
                stage.scrollLeft = drag.l - (e.clientX - drag.x);
                stage.scrollTop = drag.t - (e.clientY - drag.y);
            });
            stage.addEventListener("pointerup", () => { drag = null; });
        }
    },
};

window.PdfViewer = PdfViewer;

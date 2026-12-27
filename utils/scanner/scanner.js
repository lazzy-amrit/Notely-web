// ------------------------------------------------------------------
// utils/scanner/scanner.js — full-screen document scanner.
// ------------------------------------------------------------------
//   const result = await Scanner.open({ name, source: "camera"|"import", files, pages })
//   result: null (cancelled) or { file: File(pdf), pages }  — keep `pages` to reopen and edit.
//
// Camera (live outline + auto capture) -> crop -> review -> PDF.
// Photos never leave the device here; only the finished PDF is uploaded
// by the caller.
// ------------------------------------------------------------------

const Scanner = {
    MAX_PAGES: 50,
    FILTERS: [["original", "Original"], ["auto", "Auto"], ["color", "Color"], ["gray", "Gray"], ["bw", "B & W"], ["board", "Board"]],
    _worker: null,
    _jobs: new Map(),
    _jobId: 0,

    // ---------------- processing (worker, with main-thread fallback) ----------------
    _run(op, args, transfer = []) {
        if (this._worker === null) {
            try {
                this._worker = new Worker("utils/scanner/worker.js");
                this._worker.onmessage = (e) => {
                    const job = this._jobs.get(e.data.id);
                    if (!job) return;
                    this._jobs.delete(e.data.id);
                    e.data.error ? job.reject(new Error(e.data.error)) : job.resolve(e.data.result);
                };
                this._worker.onerror = () => {
                    this._worker = false;
                    this._jobs.forEach(j => j.reject(new Error("Scanner stopped. Please try again.")));
                    this._jobs.clear();
                };
            } catch { this._worker = false; }
        }
        if (!this._worker) return new Promise(r => setTimeout(r, 0)).then(() => ScanJobs[op](args));
        const id = ++this._jobId;
        return new Promise((resolve, reject) => {
            this._jobs.set(id, { resolve, reject });
            this._worker.postMessage({ id, op, args }, transfer);
        });
    },

    // ---------------- image helpers ----------------
    _canvas(w, h) { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; },

    async _decode(blob) {
        try { return await createImageBitmap(blob, { imageOrientation: "from-image" }); }
        catch {
            const url = URL.createObjectURL(blob);
            try {
                const img = new Image();
                img.src = url;
                await img.decode();
                return img;
            } finally { URL.revokeObjectURL(url); }
        }
    },

    _pixels(source, maxSide) {
        const sw = source.videoWidth || source.naturalWidth || source.width;
        const sh = source.videoHeight || source.naturalHeight || source.height;
        const k = Math.min(1, maxSide / Math.max(sw, sh));
        const c = this._canvas(Math.max(1, Math.round(sw * k)), Math.max(1, Math.round(sh * k)));
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(source, 0, 0, c.width, c.height);
        return { canvas: c, image: ctx.getImageData(0, 0, c.width, c.height) };
    },

    _jpeg(canvas, quality) {
        return new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error("Couldn't save the image.")), "image/jpeg", quality));
    },

    _toCanvas(image) {
        const c = this._canvas(image.width, image.height);
        c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
        return c;
    },

    // A photo becomes a page: shrunk to a safe size, then the sheet is found.
    async _makePage(source, filter) {
        const bitmap = source instanceof Blob ? await this._decode(source) : source;
        const { canvas, image } = this._pixels(bitmap, 2400);
        bitmap.close?.();
        const blob = await this._jpeg(canvas, 0.9);
        const size = { width: canvas.width, height: canvas.height };
        const found = await this._run("detect", { image: { ...size, data: image.data } }, [image.data.buffer]);
        canvas.width = canvas.height = 1;
        return { blob, ...size, corners: found.corners, auto: found.corners, unsure: found.lowConfidence, filter, rotate: 0, cache: null };
    },

    async _render(page, maxSide, filter = page.filter) {
        const bitmap = await this._decode(page.blob);
        // a small render does not need the full photo
        const limit = maxSide < 600 ? 800 : 2400;
        const { canvas, image } = this._pixels(bitmap, limit);
        bitmap.close?.();
        const k = canvas.width / page.width;
        canvas.width = canvas.height = 1;
        const corners = page.corners.map(p => ({ x: p.x * k, y: p.y * k }));
        const result = await this._run("page", {
            image: { width: image.width, height: image.height, data: image.data }, corners, filter, rotate: page.rotate, maxSide,
        }, [image.data.buffer]);
        return result.image;
    },

    // Finished page, ready for the PDF. Cached until the page is edited.
    async _finished(page) {
        const key = JSON.stringify([page.corners, page.filter, page.rotate]);
        if (page.cache?.key === key) return page.cache;
        const bilevel = page.filter === "bw" && typeof CompressionStream !== "undefined";
        const image = await this._render(page, bilevel ? 2000 : 1700);
        const canvas = this._toCanvas(image);
        const preview = await this._jpeg(canvas, page.filter === "original" ? 0.75 : 0.66);
        const bytes = bilevel ? await ScanPdf.deflate(ScanPdf.pack(image)) : new Uint8Array(await preview.arrayBuffer());
        canvas.width = canvas.height = 1;
        if (page.cache) URL.revokeObjectURL(page.cache.url);
        page.cache = { key, bytes, bilevel, width: image.width, height: image.height, url: URL.createObjectURL(preview) };
        return page.cache;
    },

    _size(n) { return n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`; },

    _defaultName() {
        const d = new Date();
        return `Scan ${d.getDate()} ${d.toLocaleString("en", { month: "short" })}`;
    },

    // ---------------- the screens ----------------
    open({ name = "", source = "camera", files = [], pages: existing = [] } = {}) {
        return new Promise((resolve) => this._session({ name, source, files, existing }, resolve));
    },

    _session(opts, resolve) {
        const self = this;
        const st = {
            pages: opts.existing.map(p => ({ ...p, cache: null })),
            index: 0, screen: "", done: false,
            name: opts.name || self._defaultName(),
            mode: "auto",                 // filter given to new pages ("board" in board mode)
            free: null,
        };
        const icon = (n) => h("span", { className: "material-symbols-rounded", "aria-hidden": "true" }, n);
        const button = (className, iconName, label, onClick, text) => {
            const b = h("button", { className, type: "button", "aria-label": label, title: label },
                [iconName ? icon(iconName) : null, text ? h("span", {}, text) : null]);
            b.addEventListener("click", onClick);
            return b;
        };
        const root = h("div", { className: "scan" });
        const busy = h("div", { className: "scan-busy", role: "status" }, [h("div", { className: "spinner" }), h("p", {}, "")]);
        const setBusy = (text) => { busy.querySelector("p").textContent = text || ""; busy.classList.toggle("on", !!text); };

        let cleanupScreen = () => {};
        function show(screen, ...nodes) {
            cleanupScreen();
            cleanupScreen = () => {};
            st.screen = screen;
            root.dataset.screen = screen;
            mount(root, ...nodes, busy);
        }

        // ----- leaving (the phone's Back button walks back through the screens)
        const onPop = () => { history.pushState({ notelyScan: true }, ""); back(); };
        function finish(result) {
            if (st.done) return;
            st.done = true;
            cleanupScreen();
            window.removeEventListener("popstate", onPop);
            st.pages.forEach(p => { if (p.cache) URL.revokeObjectURL(p.cache.url); });
            Sheet.close();
            if (history.state?.notelyScan) history.back();
            resolve(result);
        }
        function ask(title, text, yes, onYes) {
            const box = h("div", { className: "scan-ask" }, [h("div", { className: "scan-ask-card" }, [
                h("h3", {}, title), h("p", {}, text),
                h("div", { className: "scan-ask-row" }, [
                    button("scan-pill", null, "Keep", () => box.remove(), "Keep"),
                    button("scan-pill danger", null, yes, () => { box.remove(); onYes(); }, yes),
                ]),
            ])]);
            root.appendChild(box);
        }
        function leave() {
            if (!st.pages.length) return finish(null);
            ask("Discard this scan?", `${st.pages.length} page${st.pages.length > 1 ? "s" : ""} will be lost.`, "Discard", () => finish(null));
        }
        let cropBack = null;
        function back() {
            const q = root.querySelector(".scan-ask");
            if (q) return q.remove();
            if (st.screen === "crop" && cropBack) return cropBack();
            if (st.screen === "camera" && st.pages.length) return review();
            leave();
        }

        Sheet.open(root, { kind: "fullscreen", dismissible: false });
        history.pushState({ notelyScan: true }, "");
        window.addEventListener("popstate", onPop);
        window.StorageUsageApi?.me?.().then(u => { st.free = u?.remaining_bytes ?? null; }).catch(() => {});

        // ----- adding photos
        async function addFiles(list, replaceAt = null) {
            const incoming = Array.from(list || []).filter(f => f.type.startsWith("image/") || /\.(jpe?g|png|webp)$/i.test(f.name || ""));
            const room = replaceAt === null ? self.MAX_PAGES - st.pages.length : 1;
            if (incoming.length > room) Toast.error(`A scan can have ${self.MAX_PAGES} pages.`);
            const take = incoming.slice(0, Math.max(0, room));
            const before = st.pages.length;
            for (let i = 0; i < take.length; i++) {
                setBusy(take.length > 1 ? `Finding page ${i + 1} of ${take.length}…` : "Finding the page…");
                try {
                    const page = await self._makePage(take[i], st.mode);
                    replaceAt === null ? st.pages.push(page) : (st.pages[replaceAt] = page);
                }
                catch (err) { console.error(err); Toast.error(`Couldn't read ${take[i].name || "that photo"}.`); }
                if (st.done) return;
            }
            setBusy("");
            if (replaceAt !== null) { st.index = replaceAt; return review(); }
            if (st.pages.length > before) {
                st.index = before;
                if (take.length === 1 && st.pages[before].unsure) return crop(before, review);
                review();
            } else if (!st.pages.length) finish(null);
        }
        function pickPhotos(capture, replaceAt = null) {
            const input = h("input", { type: "file", accept: "image/*", style: "display:none" });
            if (capture) input.setAttribute("capture", "environment");
            else input.setAttribute("multiple", "true");
            input.addEventListener("change", () => { const f = Array.from(input.files || []); input.remove(); addFiles(f, replaceAt); });
            input.addEventListener("cancel", () => { input.remove(); if (!st.pages.length && !st.screen) finish(null); });
            root.appendChild(input);
            input.click();
        }

        // ================= CAMERA =================
        async function camera(replaceAt = null) {
            const video = h("video", { className: "scan-video", playsinline: "true", muted: "true", autoplay: "true" });
            const overlay = self._canvas(1, 1);
            overlay.className = "scan-overlay";
            const status = h("div", { className: "scan-status" }, "Starting camera…");
            const flash = h("div", { className: "scan-flash" });
            let auto = localStorage.getItem("notely_scan_auto") !== "0";
            let torch = false, stream = null, alive = true, timer = null, shooting = false;
            let track = [], last = null, lastPrint = null, stable = 0, latest = null;

            const autoBtn = button("scan-chip", "motion_photos_auto", "Auto capture", () => {
                auto = !auto;
                try { localStorage.setItem("notely_scan_auto", auto ? "1" : "0"); } catch {}
                paint();
            }, "Auto");
            const torchBtn = button("scan-icon", "flash_off", "Flash", async () => {
                torch = !torch;
                try { await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch }] }); } catch { torch = false; }
                paint();
            });
            torchBtn.style.visibility = "hidden";
            const modes = [["auto", "Document"], ["board", "Board"]].map(([value, label]) =>
                button("scan-mode", null, label, () => { st.mode = value; paint(); }, label));
            const count = h("span", { className: "scan-count" }, "");
            const thumb = button("scan-thumb", null, "Review pages", () => st.pages.length && review());
            const shutter = button("scan-shutter", null, "Take photo", () => shoot());
            function paint() {
                autoBtn.classList.toggle("on", auto);
                torchBtn.firstChild.textContent = torch ? "flash_on" : "flash_off";
                modes.forEach((m, i) => m.classList.toggle("on", (i === 1) === (st.mode === "board")));
                const p = st.pages[st.pages.length - 1];
                clear(thumb);
                if (p) {
                    const img = h("img", { alt: "" });
                    self._finished(p).then(c => { img.src = c.url; }).catch(() => {});
                    count.textContent = String(st.pages.length);
                    thumb.append(img, count);
                }
                thumb.classList.toggle("empty", !p);
            }

            show("camera",
                h("header", { className: "scan-top" }, [
                    button("scan-icon", "close", "Close scanner", () => back()),
                    autoBtn,
                    torchBtn,
                ]),
                h("div", { className: "scan-view" }, [video, overlay, status, flash]),
                h("footer", { className: "scan-bottom" }, [
                    h("div", { className: "scan-modes" }, modes),
                    h("div", { className: "scan-controls" }, [
                        button("scan-icon big", "photo_library", "Import photos", () => pickPhotos(false)),
                        shutter,
                        thumb,
                    ]),
                    h("p", { className: "scan-privacy" }, "Photos stay on your phone until you upload."),
                ]));
            paint();

            cleanupScreen = () => {
                alive = false;
                clearTimeout(timer);
                stream?.getTracks().forEach(t => t.stop());
            };

            try {
                stream = await navigator.mediaDevices.getUserMedia({
                    audio: false,
                    video: { facingMode: { ideal: "environment" }, width: { ideal: 2560 }, height: { ideal: 1920 } },
                });
            } catch {
                // no permission or no camera API: hand over to the phone's own camera app
                if (!alive) return;
                status.textContent = "Camera preview isn't available. Use the button below to take a photo.";
                shutter.onclick = () => pickPhotos(true, replaceAt);
                return;
            }
            if (!alive) { stream.getTracks().forEach(t => t.stop()); return; }
            video.srcObject = stream;
            await video.play().catch(() => {});
            if (stream.getVideoTracks()[0].getCapabilities?.().torch) torchBtn.style.visibility = "";

            function draw(points, ready) {
                const box = overlay.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
                overlay.width = box.width * dpr; overlay.height = box.height * dpr;
                const ctx = overlay.getContext("2d");
                ctx.clearRect(0, 0, overlay.width, overlay.height);
                if (!points || !video.videoWidth) return;
                const k = Math.min(overlay.width / video.videoWidth, overlay.height / video.videoHeight);
                const ox = (overlay.width - video.videoWidth * k) / 2, oy = (overlay.height - video.videoHeight * k) / 2;
                ctx.beginPath();
                points.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](ox + p.x * video.videoWidth * k, oy + p.y * video.videoHeight * k));
                ctx.closePath();
                ctx.fillStyle = ready ? "rgba(52,211,153,.24)" : "rgba(123,97,255,.22)";
                ctx.strokeStyle = ready ? "#34d399" : "#a99bff";
                ctx.lineWidth = 3 * dpr;
                ctx.lineJoin = "round";
                ctx.fill(); ctx.stroke();
            }

            // a tiny fingerprint of the page, so auto capture doesn't shoot the same sheet twice
            function fingerprint(points) {
                const c = self._canvas(16, 16), ctx = c.getContext("2d", { willReadFrequently: true });
                const xs = points.map(p => p.x), ys = points.map(p => p.y);
                const x = Math.min(...xs) * video.videoWidth, y = Math.min(...ys) * video.videoHeight;
                ctx.drawImage(video, x, y, Math.max(1, Math.max(...xs) * video.videoWidth - x), Math.max(1, Math.max(...ys) * video.videoHeight - y), 0, 0, 16, 16);
                const d = ctx.getImageData(0, 0, 16, 16).data, g = [];
                for (let i = 0; i < d.length; i += 4) g.push(d[i] + d[i + 1] + d[i + 2]);
                const mean = g.reduce((a, b) => a + b, 0) / g.length;
                return g.map(v => (v - mean) / 3);
            }
            const same = (a, b) => a && b && a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length < 9;

            async function look() {
                if (!alive) return;
                const started = performance.now();
                if (!shooting && video.videoWidth && !root.querySelector(".scan-ask")) {
                    const { image } = self._pixels(video, 640);
                    const { width, height } = image;
                    let r = null;
                    try { r = await self._run("detect", { image: { width, height, data: image.data }, options: { refineSize: 640 } }, [image.data.buffer]); }
                    catch (err) { console.error(err); }
                    if (!alive || shooting) return;
                    if (r && !r.lowConfidence) {
                        const q = r.corners.map(p => ({ x: p.x / width, y: p.y / height }));
                        const moved = last ? Math.max(...q.map((p, i) => Math.hypot(p.x - last[i].x, p.y - last[i].y))) : 1;
                        last = q;
                        track = moved < 0.05 && track.length ? track.map((p, i) => ({ x: p.x * 0.4 + q[i].x * 0.6, y: p.y * 0.4 + q[i].y * 0.6 })) : q;
                        stable = moved < 0.022 ? stable + 1 : 0;
                        latest = track;
                        const repeat = same(lastPrint, fingerprint(track));
                        status.textContent = repeat ? "Captured. Show the next page" : auto ? (stable ? "Hold steady…" : "Page found") : "Page found. Tap the button";
                        draw(track, stable >= 2 && !repeat);
                        if (auto && stable >= 4 && !repeat && replaceAt === null && st.pages.length < self.MAX_PAGES) shoot();
                    } else {
                        last = null; stable = 0; latest = null; track = [];
                        lastPrint = null;
                        status.textContent = "Looking for a page…";
                        draw(null);
                    }
                }
                timer = setTimeout(look, Math.max(80, 220 - (performance.now() - started)));
            }
            look();

            async function shoot() {
                if (shooting || !video.videoWidth) return;
                if (replaceAt === null && st.pages.length >= self.MAX_PAGES) return Toast.error(`A scan can have ${self.MAX_PAGES} pages.`);
                shooting = true;
                shutter.disabled = true;
                flash.classList.remove("on"); void flash.offsetWidth; flash.classList.add("on");
                navigator.vibrate?.(30);
                status.textContent = "Capturing…";
                try {
                    if (latest) lastPrint = fingerprint(latest);
                    const frame = self._canvas(video.videoWidth, video.videoHeight);
                    frame.getContext("2d").drawImage(video, 0, 0);
                    const page = await self._makePage(frame, st.mode);
                    if (!alive) return;
                    if (replaceAt !== null) { st.pages[replaceAt] = page; st.index = replaceAt; return page.unsure ? crop(replaceAt, review) : review(); }
                    st.pages.push(page);
                    st.index = st.pages.length - 1;
                    if (page.unsure) return crop(st.index, () => camera());
                    paint();
                    thumb.classList.remove("pop"); void thumb.offsetWidth; thumb.classList.add("pop");
                } catch (err) {
                    console.error(err);
                    Toast.error("Couldn't take that photo. Please try again.");
                } finally {
                    shooting = false;
                    shutter.disabled = false;
                    stable = 0;
                }
            }
        }

        // ================= CROP =================
        async function crop(index, then) {
            const page = st.pages[index];
            let points = page.corners.map(p => ({ ...p }));
            const photo = h("img", { className: "scan-crop-img", alt: "Photo", draggable: "false" });
            const url = URL.createObjectURL(page.blob);
            const NS = "http://www.w3.org/2000/svg";
            const svg = document.createElementNS(NS, "svg");
            svg.setAttribute("class", "scan-crop-svg");
            const shade = document.createElementNS(NS, "path"), outline = document.createElementNS(NS, "path");
            shade.setAttribute("class", "shade"); outline.setAttribute("class", "outline");
            svg.append(shade, outline);
            const handles = Array.from({ length: 8 }, (_, i) =>
                h("div", { className: `scan-handle ${i < 4 ? "corner" : "side"}`, dataset: { i: String(i) }, "aria-label": i < 4 ? "Drag corner" : "Drag side" }));
            const loupe = self._canvas(240, 240);
            loupe.className = "scan-loupe";
            const stage = h("div", { className: "scan-crop-stage" }, [photo, svg, ...handles, loupe]);
            let box = null;

            function layout() {
                const r = stage.getBoundingClientRect(), pad = 22;
                const k = Math.min((r.width - pad * 2) / page.width, (r.height - pad * 2) / page.height);
                box = { k, x: (r.width - page.width * k) / 2, y: (r.height - page.height * k) / 2, W: r.width, H: r.height };
                Object.assign(photo.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${page.width * k}px`, height: `${page.height * k}px` });
                paint();
            }
            const toScreen = (p) => ({ x: box.x + p.x * box.k, y: box.y + p.y * box.k });
            function paint() {
                const s = points.map(toScreen);
                const d = `M${s.map(p => `${p.x},${p.y}`).join("L")}Z`;
                outline.setAttribute("d", d);
                shade.setAttribute("d", `M0,0H${box.W}V${box.H}H0Z ${d}`);
                handles.forEach((el, i) => {
                    const a = s[i % 4], b = s[(i + 1) % 4];
                    const p = i < 4 ? a : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
                    el.style.transform = `translate(${p.x}px, ${p.y}px)` + (i < 4 ? "" : ` rotate(${Math.atan2(b.y - a.y, b.x - a.x)}rad)`);
                });
            }
            function magnify(p, el) {
                const ctx = loupe.getContext("2d");
                const span = 120 / box.k;           // photo pixels shown across the loupe: 2x the screen
                ctx.fillStyle = "#000";
                ctx.fillRect(0, 0, 240, 240);
                ctx.drawImage(photo, p.x - span / 2, p.y - span / 2, span, span, 0, 0, 240, 240);
                ctx.strokeStyle = "#a99bff"; ctx.lineWidth = 2;
                ctx.beginPath(); ctx.moveTo(120, 90); ctx.lineTo(120, 150); ctx.moveTo(90, 120); ctx.lineTo(150, 120); ctx.stroke();
                const s = toScreen(p);
                loupe.classList.add("on");
                loupe.classList.toggle("right", s.x < box.W / 2);
            }
            handles.forEach((el, i) => {
                let start = null;
                el.addEventListener("pointerdown", (e) => {
                    e.preventDefault();
                    el.setPointerCapture(e.pointerId);
                    start = { x: e.clientX, y: e.clientY, pts: points.map(p => ({ ...p })) };
                    if (i < 4) magnify(points[i], el);
                });
                el.addEventListener("pointermove", (e) => {
                    if (!start) return;
                    const dx = (e.clientX - start.x) / box.k, dy = (e.clientY - start.y) / box.k;
                    const move = (j) => ({
                        x: Math.max(0, Math.min(page.width, start.pts[j].x + dx)),
                        y: Math.max(0, Math.min(page.height, start.pts[j].y + dy)),
                    });
                    if (i < 4) { points[i] = move(i); magnify(points[i]); }
                    else { const a = i - 4, b = (a + 1) % 4; points[a] = move(a); points[b] = move(b); }
                    paint();
                });
                const end = () => { start = null; loupe.classList.remove("on"); };
                el.addEventListener("pointerup", end);
                el.addEventListener("pointercancel", end);
            });

            const done = () => {
                page.corners = points;
                page.unsure = false;
                cleanup();
                st.index = index;
                then();
            };
            cropBack = () => { cleanup(); st.index = index; then(); };
            const cleanup = () => { cropBack = null; URL.revokeObjectURL(url); window.removeEventListener("resize", layout); };

            show("crop",
                h("header", { className: "scan-top" }, [
                    button("scan-icon", "arrow_back", "Back", () => cropBack()),
                    h("div", { className: "scan-title" }, page.unsure ? "Check the edges" : "Adjust edges"),
                    h("span", { className: "scan-icon" }),
                ]),
                stage,
                h("footer", { className: "scan-bottom" }, [
                    h("div", { className: "scan-tools" }, [
                        button("scan-tool", "replay", "Retake", () => { cleanup(); camera(index); }, "Retake"),
                        button("scan-tool", "crop_free", "Whole photo", () => {
                            points = [{ x: 0, y: 0 }, { x: page.width, y: 0 }, { x: page.width, y: page.height }, { x: 0, y: page.height }];
                            paint();
                        }, "Whole photo"),
                        button("scan-tool", "auto_fix_high", "Auto detect", () => { points = page.auto.map(p => ({ ...p })); paint(); }, "Auto"),
                        button("scan-tool primary", "check", "Done", done, "Done"),
                    ]),
                ]));
            window.addEventListener("resize", layout);
            cleanupScreen = () => window.removeEventListener("resize", layout);
            photo.src = url;
            await photo.decode().catch(() => {});
            if (st.screen === "crop") layout();
        }

        // ================= REVIEW =================
        function review() {
            if (!st.pages.length) return camera();
            st.index = Math.max(0, Math.min(st.index, st.pages.length - 1));
            const nameInput = h("input", { className: "scan-name", value: st.name, maxlength: "80", "aria-label": "Document name" });
            nameInput.addEventListener("input", () => { st.name = nameInput.value; });
            const meta = h("div", { className: "scan-meta" }, "");
            const sheet = h("img", { className: "scan-page", alt: "Scanned page" });
            const spinner = h("div", { className: "spinner" });
            const stage = h("div", { className: "scan-review-stage" }, [spinner, sheet]);
            const pager = h("div", { className: "scan-pager" }, "");
            const strip = h("div", { className: "scan-strip" });
            const filters = h("div", { className: "scan-filters" });
            let token = 0;

            async function select(i) {
                st.index = i;
                const page = st.pages[i], mine = ++token;
                pager.textContent = `${i + 1} / ${st.pages.length}`;
                strip.querySelectorAll(".scan-strip-item").forEach((el, j) => el.classList.toggle("on", j === i));
                strip.children[i]?.scrollIntoView({ block: "nearest", inline: "nearest" });
                left.disabled = i === 0;
                right.disabled = i === st.pages.length - 1;
                stage.classList.add("loading");
                try {
                    const c = await self._finished(page);
                    if (mine !== token) return;
                    sheet.src = c.url;
                    const img = strip.children[i]?.querySelector("img");
                    if (img) img.src = c.url;
                } catch (err) { console.error(err); Toast.error("Couldn't process this page."); }
                if (mine === token) stage.classList.remove("loading");
                estimate();
                if (filters.classList.contains("on")) paintFilters();
            }
            function estimate() {
                const ready = st.pages.filter(p => p.cache);
                if (!ready.length) return;
                const bytes = ready.reduce((s, p) => s + p.cache.bytes.length, 0) / ready.length * st.pages.length;
                const free = st.free === null ? "" : ` · ${self._size(st.free)} free`;
                meta.textContent = `${st.pages.length} page${st.pages.length > 1 ? "s" : ""} · about ${self._size(bytes)}${free}`;
                meta.classList.toggle("over", st.free !== null && bytes > st.free);
            }
            async function paintFilters() {
                const page = st.pages[st.index], mine = token;
                const items = self.FILTERS.map(([value, label]) => {
                    const img = h("img", { alt: "" });
                    const item = h("button", { className: `scan-filter${page.filter === value ? " on" : ""}`, type: "button", dataset: { filter: value } }, [img, h("span", {}, label)]);
                    item.addEventListener("click", () => { page.filter = value; select(st.index); });
                    return item;
                });
                const all = button("scan-filter all", "done_all", "Use on all pages", () => {
                    st.pages.forEach(p => { p.filter = page.filter; });
                    Toast.success("Filter set on all pages");
                    renderStrip();
                }, "All pages");
                mount(filters, ...items, all);
                for (const [i, [value]] of self.FILTERS.entries()) {
                    try {
                        const image = await self._render(page, 150, value);
                        if (mine !== token || st.screen !== "review") return;
                        items[i].firstChild.src = self._toCanvas(image).toDataURL("image/jpeg", 0.7);
                    } catch { return; }
                }
            }
            function renderStrip() {
                mount(strip, ...st.pages.map((p, i) => {
                    const img = h("img", { alt: `Page ${i + 1}` });
                    const item = h("button", { className: "scan-strip-item", type: "button" }, [img, h("span", {}, String(i + 1))]);
                    if (p.unsure) item.appendChild(icon("error"));
                    item.addEventListener("click", () => select(i));
                    return item;
                }), button("scan-strip-add", "add_a_photo", "Add page", () => camera(), "Add"));
                select(st.index).then(async () => {
                    for (let i = 0; i < st.pages.length; i++) {      // one at a time: kind to small phones
                        if (st.screen !== "review" || !strip.isConnected) return;
                        const p = st.pages[i];
                        try {
                            const c = await self._finished(p);
                            const img = strip.children[i]?.querySelector("img");
                            if (img && st.pages[i] === p) img.src = c.url;
                        } catch {}
                        estimate();
                    }
                });
            }
            function move(step) {
                const i = st.index, j = i + step;
                if (j < 0 || j >= st.pages.length) return;
                [st.pages[i], st.pages[j]] = [st.pages[j], st.pages[i]];
                st.index = j;
                renderStrip();
            }
            const left = button("scan-icon", "arrow_back_ios_new", "Move page earlier", () => move(-1));
            const right = button("scan-icon", "arrow_forward_ios", "Move page later", () => move(1));

            async function save(btn) {
                btn.disabled = true;
                try {
                    const out = [];
                    for (let i = 0; i < st.pages.length; i++) {
                        setBusy(`Preparing page ${i + 1} of ${st.pages.length}…`);
                        out.push(await self._finished(st.pages[i]));
                    }
                    const blob = ScanPdf.build(out);
                    const clean = (st.name || "").replace(/[\\/:*?"<>|]+/g, " ").trim() || self._defaultName();
                    const pages = st.pages.map(p => ({ ...p, cache: null }));
                    finish({ file: new File([blob], `${clean}.pdf`, { type: "application/pdf" }), name: clean, pages });
                } catch (err) {
                    console.error(err);
                    setBusy("");
                    btn.disabled = false;
                    Toast.error("Couldn't build the PDF. Try removing a page.");
                }
            }

            // swipe between pages
            let sx = null;
            stage.addEventListener("pointerdown", (e) => { sx = e.clientX; });
            stage.addEventListener("pointerup", (e) => {
                if (sx === null) return;
                const dx = e.clientX - sx; sx = null;
                if (Math.abs(dx) > 50) select(Math.max(0, Math.min(st.pages.length - 1, st.index + (dx < 0 ? 1 : -1))));
            });

            const saveBtn = button("scan-pill primary", "picture_as_pdf", "Save PDF", () => save(saveBtn), "Save PDF");
            const filterBtn = button("scan-tool", "auto_awesome", "Filters", () => {
                filters.classList.toggle("on");
                filterBtn.classList.toggle("active");
                if (filters.classList.contains("on")) paintFilters();
            }, "Filters");
            show("review",
                h("header", { className: "scan-top" }, [
                    button("scan-icon", "close", "Discard", () => leave()),
                    h("div", { className: "scan-heading" }, [nameInput, meta]),
                    saveBtn,
                ]),
                stage,
                h("div", { className: "scan-order" }, [left, pager, right]),
                filters,
                strip,
                h("footer", { className: "scan-bottom" }, [h("div", { className: "scan-tools" }, [
                    button("scan-tool", "crop", "Crop", () => crop(st.index, review), "Crop"),
                    button("scan-tool", "rotate_right", "Rotate", () => { const p = st.pages[st.index]; p.rotate = (p.rotate + 1) % 4; select(st.index); }, "Rotate"),
                    filterBtn,
                    button("scan-tool", "replay", "Retake", () => camera(st.index), "Retake"),
                    button("scan-tool", "delete", "Delete page", () => ask("Delete this page?", `Page ${st.index + 1} will be removed.`, "Delete", () => {
                        const [gone] = st.pages.splice(st.index, 1);
                        if (gone.cache) URL.revokeObjectURL(gone.cache.url);
                        st.pages.length ? (st.index = Math.min(st.index, st.pages.length - 1), renderStrip()) : camera();
                    }), "Delete"),
                ])]));
            renderStrip();
        }

        // ----- start
        if (st.pages.length) review();
        else if (opts.files.length) { show("review"); addFiles(opts.files); }
        else if (opts.source === "import") { show("review", h("div", { className: "scan-empty" }, [
            button("scan-pill primary", "photo_library", "Choose photos", () => pickPhotos(false), "Choose photos"),
            button("scan-pill", null, "Cancel", () => finish(null), "Cancel"),
        ])); pickPhotos(false); }
        else camera();
    },
};

window.Scanner = Scanner;

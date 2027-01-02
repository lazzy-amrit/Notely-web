// ------------------------------------------------------------------
// pages/schools/panel.js — School Admin panel and Teacher panel.
// ------------------------------------------------------------------

const SchoolPanelPage = {
    async render(container, schoolId) {
        const title = h("h1", {}, "Panel");
        const header = h("div", { className: "app-header" }, [
            h("button", { className: "back-btn", type: "button", onClick: () => Router.goBack(`schools/${schoolId}`) },
                [h("span", { className: "material-symbols-rounded" }, "arrow_back")]),
            title,
        ]);
        mount(container, header, h("div", { className: "skeleton-row" }, [h("div", { className: "skeleton skeleton-line" })]));

        let data;
        try { data = await SchoolsApi.panel(schoolId); }
        catch (err) {
            mount(container, header, EmptyState({ icon: "lock", title: "Couldn't open the panel", subtitle: err.message }));
            return;
        }

        const isAdmin = data.role === "Owner";
        title.textContent = isAdmin ? "School Admin panel" : "Teacher panel";
        const reload = () => this.render(container, schoolId);

        const stat = (label, value) => h("div", { className: "panel-stat" }, [h("strong", {}, value), h("span", {}, label)]);
        const s = data.stats;
        const stats = h("div", { className: "panel-stats" }, isAdmin
            ? [stat("Students", s.students), stat("Teachers", s.teachers), stat("Helpers", s.helpers),
               stat("Admins", s.admins), stat("All members", s.members), stat("Classes", s.classes),
               stat("Subjects", s.subjects), stat("Notes", s.notes)]
            : [stat("My classes", s.classes), stat("Students", s.students), stat("Subjects", s.subjects), stat("Notes", s.notes)]);

        const blocks = [h("p", { className: "panel-school" }, data.school.name), stats];
        const section = text => h("div", { className: "section-label" }, [h("span", {}, text)]);

        if (isAdmin) {
            if (data.requests.length) {
                blocks.push(section(`Requests (${data.requests.length})`),
                    h("div", { className: "member-group" }, data.requests.map(r => this.requestRow(schoolId, r, reload))));
            }
            blocks.push(section("Storage"), this.storageCard(data));
            blocks.push(section("Join code"), h("button", {
                className: "card panel-code", type: "button",
                onClick: async () => { if (await copyToClipboard(data.school.join_code)) Toast.success("Join code copied"); },
            }, [h("strong", {}, data.school.join_code), h("span", { className: "material-symbols-rounded" }, "content_copy")]));
            blocks.push(h("button", {
                className: "btn btn-primary btn-block", type: "button",
                onClick: () => Router.go(`schools/${schoolId}/members`),
            }, [h("span", { className: "material-symbols-rounded" }, "manage_accounts"), " Members & roles"]));
        }

        blocks.push(section(isAdmin ? "Classes" : "My classes"));
        blocks.push(data.classes.length
            ? h("div", { className: "member-group" }, data.classes.map(c => {
                const base = `schools/${schoolId}/class/${encodeURIComponent(c.name)}/${encodeURIComponent(c.section)}`;
                return h("div", { className: "member-row", role: "button", tabindex: "0", onClick: () => Router.go(base) }, [
                    h("div", { className: "member-row-copy" }, [
                        h("strong", {}, `${c.name} ${c.section}`),
                        h("span", {}, `${c.students} students · ${c.subjects} subjects · ${c.notes} notes`),
                    ]),
                    h("button", {
                        className: "entity-row-action", type: "button", title: "Class members",
                        onClick: e => { e.stopPropagation(); Router.go(`${base}/members`); },
                    }, [h("span", { className: "material-symbols-rounded" }, "group")]),
                ]);
            }))
            : h("p", { className: "field-hint" }, isAdmin
                ? "No classes yet. Add them from the school page."
                : "Your School Admin hasn't assigned you to a class yet."));

        if (!isAdmin) {
            blocks.push(h("button", {
                className: "btn btn-ghost btn-block", type: "button",
                onClick: () => Router.go(`schools/${schoolId}`),
            }, "Open school page"));
        }

        mount(container, header, ...blocks);
    },

    storageCard(data) {
        const u = data.storage;
        const subject = `Notely storage request: ${data.school.name} (${data.school.school_code || "no code"})`;
        const body = `School: ${data.school.name}\nSchool code: ${data.school.school_code || ""}\nUsed: ${formatBytes(u.used_bytes)} of ${formatBytes(u.quota_bytes)}\n`;
        return h("div", { className: "card panel-storage" }, [
            h("p", {}, [h("strong", {}, formatBytes(u.used_bytes)), ` of ${formatBytes(u.quota_bytes)} used · ${u.file_count} files`]),
            h("div", { className: "panel-bar" }, [h("span", { style: `width:${Math.min(u.percent_used, 100)}%` })]),
            h("a", {
                className: "btn btn-ghost btn-block",
                href: `mailto:notely.team@gmail.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`,
            }, "Need more storage? Email us"),
        ]);
    },

    requestRow(schoolId, request, reload) {
        const what = request.kind === "teacher" ? "wants to be a teacher" : "wants to be a School Admin";
        const decide = async approve => {
            try {
                await SchoolsApi.decideRequest(schoolId, request.id, approve);
                Toast.success(approve ? "Approved" : "Rejected");
                reload();
            } catch (err) { Toast.fromApiError(err); }
        };
        const button = (icon, label, onClick) => h("button", { className: "entity-row-action", type: "button", title: label, "aria-label": label, onClick },
            [h("span", { className: "material-symbols-rounded" }, icon)]);
        return h("div", { className: "member-row" }, [
            Avatar(request.name, request.profile_pic, "md"),
            h("div", { className: "member-row-copy" }, [
                h("strong", {}, request.name),
                h("span", {}, `@${request.username} ${what}`),
            ]),
            request.has_proof ? button("badge", "View ID card", async () => {
                try {
                    const { url } = await SchoolsApi.proofUrl(schoolId, request.id);
                    Sheet.open(h("div", {}, [
                        h("div", { className: "sheet-handle" }),
                        h("h3", {}, `${request.name}'s ID card`),
                        h("img", { className: "proof-image", src: url, alt: "Teacher ID card", referrerpolicy: "no-referrer" }),
                    ]));
                } catch (err) { Toast.fromApiError(err); }
            }) : null,
            button("close", "Reject", () => confirmAction({
                title: `Reject ${request.name}?`, message: "Their ID photo will be deleted.", confirmLabel: "Reject",
                onConfirm: () => decide(false),
            })),
            button("check", "Approve", () => confirmAction({
                title: `Approve ${request.name}?`,
                message: request.kind === "admin" ? "They will have full control of the school." : "They will become a teacher.",
                confirmLabel: "Approve", danger: false, onConfirm: () => decide(true),
            })),
        ]);
    },
};

window.SchoolPanelPage = SchoolPanelPage;

// ------------------------------------------------------------------
// pages/setup/setup.js — the step after sign-up for Admins (register
// the school) and Teachers (join with an ID card photo).
// ------------------------------------------------------------------

const SetupPage = {
    _places: null,

    async places() {
        if (!this._places) {
            const res = await fetch("assets/data/india.json");
            if (!res.ok) throw new Error("Couldn't load the list of places.");
            this._places = await res.json();
        }
        return this._places;
    },

    // True when this account still has to finish setting up.
    needsSetup(status) {
        if (status.role !== "admin" && status.role !== "teacher") return false;
        if (status.requests.some(r => r.status === "pending")) return true;
        return !status.schools.some(s => s.status === "approved");
    },

    async render(container) {
        const header = h("div", { className: "app-header" }, [
            h("button", { className: "back-btn", type: "button", onClick: () => Router.go("home") },
                [h("span", { className: "material-symbols-rounded" }, "arrow_back")]),
            h("h1", {}, "School setup"),
        ]);
        mount(container, header, h("div", { className: "skeleton-row" }, [h("div", { className: "skeleton skeleton-line" })]));

        let status;
        try { status = await SchoolsApi.onboardingStatus(); }
        catch (err) {
            mount(container, header, EmptyState({ icon: "school", title: "Couldn't load setup", subtitle: err.message }));
            return;
        }

        const reload = () => this.render(container);
        const notice = (icon, title, text, button) => h("div", { className: "card setup-notice" }, [
            h("span", { className: "material-symbols-rounded" }, icon),
            h("h3", {}, title),
            h("p", { className: "profile-meta" }, text),
            button || null,
        ]);
        const withdraw = request => h("button", {
            className: "btn btn-ghost btn-block", type: "button",
            onClick: () => confirmAction({
                title: "Withdraw request?", message: "You can send a new one later.", confirmLabel: "Withdraw",
                onConfirm: async () => { await SchoolsApi.withdrawRequest(request.id); setTimeout(reload, 0); },
            }),
        }, "Withdraw request");
        const open = school => h("button", {
            className: "btn btn-primary btn-block", type: "button",
            onClick: () => Router.go(`schools/${school.id}`),
        }, "Open school");

        const blocks = [];
        const pending = status.requests.find(r => r.status === "pending");
        const approved = status.schools.find(s => s.status === "approved");
        const waiting = status.schools.find(s => s.status === "pending");
        const rejected = status.schools.find(s => s.status === "rejected");

        if (pending) {
            blocks.push(notice("hourglass_top", "Waiting for your School Admin",
                pending.kind === "teacher"
                    ? `${pending.school_name} is checking your ID card.`
                    : `The admins of ${pending.school_name} have been asked to add you.`,
                withdraw(pending)));
        } else if (approved) {
            blocks.push(notice("verified", approved.name, "Your school is ready.", open(approved)));
            if (status.role === "teacher") blocks.push(this.teacherForm(reload, "Join another school"));
        } else if (waiting) {
            blocks.push(notice("hourglass_top", "Your school is under review",
                `${waiting.name} was sent to the Notely team. We may call the school to confirm.`));
        } else if (status.role === "admin") {
            if (rejected) {
                blocks.push(notice("error", "Application not approved",
                    "Check the details and send it again, or email notely.team@gmail.com."));
            }
            blocks.push(await this.adminForm(reload));
        } else if (status.role === "teacher") {
            blocks.push(this.teacherForm(reload));
        } else {
            const last = status.requests[0];
            blocks.push(notice("school", "Join your school",
                last?.status === "rejected"
                    ? `${last.school_name} did not approve your teacher request. You are a member there.`
                    : "Use the join code from your school.",
                h("button", { className: "btn btn-primary btn-block", type: "button", onClick: () => Router.go("schools") }, "Go to Schools")));
        }
        mount(container, header, ...blocks);
    },

    field(label, input) {
        return h("div", { className: "field" }, [h("label", {}, label), input]);
    },

    async adminForm(done) {
        let places;
        try { places = await this.places(); }
        catch (err) { return EmptyState({ icon: "cloud_off", title: err.message }); }

        const code = h("input", { placeholder: "School / affiliation code", autocomplete: "off" });
        const name = h("input", { placeholder: "e.g. Greenwood Public School" });
        const email = h("input", { type: "email", placeholder: "office@school.in", maxlength: "254" });
        const phone = h("input", { type: "tel", placeholder: "School phone number", maxlength: "20" });
        const students = h("input", { type: "number", min: "1", max: "100000", placeholder: "e.g. 450", inputmode: "numeric" });
        const state = h("select", {}, [h("option", { value: "" }, "Choose a state"),
            ...Object.keys(places).sort().map(s => h("option", { value: s }, s))]);
        const cities = h("datalist", { id: "setup-cities" });
        const city = h("input", { placeholder: "City or village", list: "setup-cities" });
        state.addEventListener("change", () => {
            city.value = "";
            mount(cities, ...(places[state.value] || []).map(c => h("option", { value: c })));
        });

        const button = h("button", { className: "btn btn-primary btn-block", type: "submit" }, "Send for review");
        return h("form", {
            className: "card setup-form",
            onSubmit: async e => {
                e.preventDefault();
                const data = {
                    school_code: code.value.trim(), name: name.value.trim(), email: email.value.trim(),
                    phone: phone.value.trim(), student_count: Number(students.value),
                    state: state.value, city: city.value.trim(),
                };
                if (Object.values(data).some(v => !v)) { Toast.error("Please fill in every field"); return; }
                button.disabled = true;
                try {
                    const result = await SchoolsApi.register(data);
                    Toast.success(result.message);
                    done();
                } catch (err) { Toast.fromApiError(err); button.disabled = false; }
            },
        }, [
            h("h3", {}, "Register your school"),
            h("p", { className: "field-hint" }, "India only. If your school is already on Notely, its admin will be asked to add you."),
            this.field("School code", code), this.field("School name", name),
            this.field("Official email", email), this.field("Phone number", phone),
            this.field("Number of students", students), this.field("State", state),
            this.field("City", city), cities, button,
        ]);
    },

    teacherForm(done, title = "Join as a teacher") {
        const code = h("input", { placeholder: "e.g. ABC-123", maxlength: "8", style: "text-transform:uppercase" });
        const photo = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp" });
        const button = h("button", { className: "btn btn-primary btn-block", type: "submit" }, "Send to School Admin");
        return h("form", {
            className: "card setup-form",
            onSubmit: async e => {
                e.preventDefault();
                const file = photo.files?.[0];
                if (!code.value.trim() || !file) { Toast.error("Add the join code and a photo of your ID card"); return; }
                button.disabled = true; button.textContent = "Uploading...";
                try {
                    const result = await SchoolsApi.joinAsTeacher(code.value.trim(), file);
                    Toast.success(result.message);
                    done();
                } catch (err) {
                    Toast.fromApiError(err);
                    button.disabled = false; button.textContent = "Send to School Admin";
                }
            },
        }, [
            h("h3", {}, title),
            this.field("Join code", code),
            this.field("Photo of your teacher ID card", photo),
            h("p", { className: "field-hint" }, "Only your School Admins can see it. It is deleted after they decide."),
            button,
        ]);
    },
};

window.SetupPage = SetupPage;

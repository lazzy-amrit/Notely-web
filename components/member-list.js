// ------------------------------------------------------------------
// components/member-list.js — the one member list used by schools,
// classes and student spaces (grouped by role, avatar, three dots),
// and the profile card that opens on tap.
//
// member: { id, name, username, profile_pic, bio, role, isSelf,
//           actions: [{ icon, label, danger, onSelect }] }
// ------------------------------------------------------------------

const ROLE_ORDER = ["Owner", "Teacher", "Helper", "Member"];

// "Owner" is the database value; people see "School Admin".
function roleName(role) {
    return role === "Owner" ? "School Admin" : (role || "Member");
}

function roleBadge(role) {
    const tone = role === "Owner" ? "badge-owner" : role === "Member" ? "badge-role" : "badge-success";
    return h("span", { className: `badge ${tone}` }, roleName(role));
}

function openMemberProfile(member) {
    const name = member.name || member.username || "Notely user";
    Sheet.open(h("div", { className: "profile-preview member-profile" }, [
        h("div", { className: "sheet-handle" }),
        Avatar(name, member.profile_pic, "xl"),
        h("h2", {}, name),
        h("p", { className: "profile-username" }, `@${member.username || "user"}`),
        roleBadge(member.role || "Member"),
        h("div", { className: "member-about" }, [
            h("span", {}, "About"),
            h("p", {}, member.bio || "No bio yet"),
        ]),
        ...(member.actions || []).map(action => h("button", {
            className: `btn ${action.danger ? "btn-outline-danger" : "btn-soft"} btn-block`, type: "button",
            onClick: () => { Sheet.close(); action.onSelect(); },
        }, [h("span", { className: "material-symbols-rounded" }, action.icon), ` ${action.label}`])),
    ]));
}

function MemberList(members, { labels } = {}) {
    if (!members.length) return EmptyState({ icon: "group", title: "No members found" });

    const row = member => {
        const name = member.name || member.username || "Notely user";
        const open = () => openMemberProfile(member);
        return h("div", {
            className: "member-row", role: "button", tabindex: "0",
            onClick: open,
            onKeydown: e => { if (e.key === "Enter") open(); },
        }, [
            Avatar(name, member.profile_pic, "md"),
            h("div", { className: "member-row-copy" }, [
                h("strong", {}, member.isSelf ? `${name} (you)` : name),
                h("span", {}, member.bio || `@${member.username || "user"}`),
            ]),
            member.actions?.length ? h("button", {
                className: "entity-row-action", type: "button", title: "Member options", "aria-label": `Options for ${name}`,
                onClick: e => { e.stopPropagation(); TinyMenu.open(e.currentTarget, e, member.actions); },
            }, [h("span", { className: "material-symbols-rounded" }, "more_vert")]) : null,
        ]);
    };

    const groups = ROLE_ORDER
        .map(role => [role, members.filter(m => (m.role || "Member") === role)])
        .filter(([, list]) => list.length);

    return h("div", { className: "member-groups" }, groups.map(([role, list]) => h("section", {}, [
        h("div", { className: "member-group-title" }, `${labels?.[role] || roleName(role)} — ${list.length}`),
        h("div", { className: "member-group" }, list.map(row)),
    ])));
}

window.roleName = roleName;
window.MemberList = MemberList;
window.openMemberProfile = openMemberProfile;

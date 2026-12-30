// ------------------------------------------------------------------
// components/bottom-nav.js
// ------------------------------------------------------------------

const NAV_ITEMS = [
    { route: "home", icon: "home", label: "Home" },
    { route: "spaces", icon: "folder_shared", label: "Spaces" },
    { route: "notes", icon: "menu_book", label: "Notes" },
    { route: "schools", icon: "school", label: "Schools" },
    { route: "profile", icon: "person", label: "Profile" },
];

function isStudentAccount() {
    try {
        const role = (JSON.parse(localStorage.getItem("notely_user"))?.role || "").toLowerCase();
        return !role || role === "student";
    } catch { return true; }
}

function BottomNav(activeRoute) {
    const nav = h("nav", { className: "bottom-nav" }, [
        // Only visible in the desktop sidebar layout (styles/desktop.css)
        // — on mobile this collapses to nothing via the bottom-nav flex
        // row, so no separate mobile/desktop markup branch is needed.
        h("div", { className: "nav-brand" }, [
            h("img", { src: "assets/images/logo.png", alt: "" }),
            h("span", {}, "Notely"),
        ]),
        ...NAV_ITEMS.filter(item => item.route !== "spaces" || isStudentAccount()).map(item => h("button", {
            className: `nav-item ${activeRoute === item.route ? "active" : ""}`,
            onClick: () => { if (activeRoute !== item.route) Router.go(item.route); },
        }, [
            h("span", { className: "material-symbols-rounded" }, item.icon),
            h("span", {}, item.label),
        ])),
        // Drive-style storage widget, pinned to the bottom of the desktop
        // sidebar. Hidden on phones by CSS (components/storage-meter.css).
        window.StorageMeter ? StorageMeter.sidebar() : null,
    ]);
    return nav;
}

window.BottomNav = BottomNav;

// ------------------------------------------------------------------
// tools/build-public-pages.js
// ------------------------------------------------------------------
// Builds every PUBLIC, search-engine-facing page from one place:
//   index.html, for-students.html, for-teachers.html, for-schools.html,
//   free-notes-storage.html, about.html, terms.html, privacy.html,
//   rules.html, support.html, policy.html (redirect), 404.html,
//   offline.html, sitemap.xml, robots.txt
//
//   Run from the Notely-web folder:   node tools/build-public-pages.js
//
// Why a script: the nav, footer, SEO tags and structured data are the
// same on every page. Editing them here and re-running keeps all pages
// consistent. Legal pages are built from pages/policies/policies.js, so
// the text search engines see is the same text the app shows.
//
// Moving to a custom domain later? Change ORIGIN below and run again:
// canonical links, social tags, sitemap and robots.txt all follow.
// ------------------------------------------------------------------

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const ORIGIN = "https://notely-edu.pages.dev";
const SUPPORT_EMAIL = "notely.team@gmail.com";
const TODAY = "2026-12-20";
const OG_IMAGE = `${ORIGIN}/assets/images/og-image.jpg`;

// ---------------- helpers ----------------

const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const plain = html => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const icon = name => `<span class="material-symbols-rounded" aria-hidden="true">${name}</span>`;
const url = p => ORIGIN + p;

const usedIcons = new Set();
const ic = name => { usedIcons.add(name); return icon(name); };

// ---------------- shared content ----------------

const FAQ_HOME = [
    ["What is Notely?",
     "Notely, also known as Notely Edu, is a free notes app for schools. It organizes a school's classes, sections, subjects and chapters so teachers can share notes and PDFs, and students can find them in seconds."],
    ["Is Notely really free?",
     `Yes. Creating an account is free, and students get 100 MB of storage. If you need more space you can <a href="/free-notes-storage">read how storage works</a> or contact us.`],
    ["How do students join their school?",
     "Ask your teacher for the school's join code, create a free Notely account, enter the code, and then join your class section. Joining a section is always something you choose to do."],
    ["Who can create a school on Notely?",
     "School Admins. A School Admin registers the school, and it opens after the Notely team has checked it. Teachers and students join with the school code and can't register schools."],
    ["What kind of notes can I upload?",
     "PDF notes, or photos that Notely turns into a clean PDF for you. Notes are filed under the right class, subject and chapter, so they stay easy to find."],
    ["How much storage do students get?",
     "Students get 100 MB free. Teachers and School Admins work with the school's shared 500 MB. Your usage shows in the sidebar on desktop and on your profile on phones. You can delete files to free up space, or contact us if you need more."],
    ["Does Notely work on phones?",
     "Yes. Notely is a web app that works in any modern browser on phones, tablets and computers, and you can add it to your home screen like an app. It also has a dark mode."],
    ["Is my data safe?",
     `You sign in to your own account, and school content is organized by school, class and role. Read our <a href="/privacy">Privacy Policy</a> for the details of what we store and why.`],
    ["How do I contact the Notely team?",
     `Email <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> or visit the <a href="/support">support page</a>.`],
];

const NAV = [
    ["Features", "/#features"],
    ["For students", "/for-students"],
    ["For teachers", "/for-teachers"],
    ["For schools", "/for-schools"],
    ["Storage", "/free-notes-storage"],
    ["FAQ", "/#faq"],
];

const FOOTER_COLS = [
    ["Product", [["Features", "/#features"], ["How it works", "/#how-it-works"], ["Free storage", "/free-notes-storage"], ["FAQ", "/#faq"]]],
    ["Who it's for", [["Students", "/for-students"], ["Teachers", "/for-teachers"], ["Schools", "/for-schools"]]],
    ["Company", [["About Notely", "/about"], ["Support", "/support"], ["Terms", "/terms"], ["Privacy", "/privacy"], ["Community rules", "/rules"]]],
];

// ---------------- page chrome ----------------

function faqHtml(items) {
    return `<div class="faq">${items.map(([q, a]) => `
        <details>
            <summary><span>${esc(q)}</span>${ic("add")}</summary>
            <div class="answer"><p>${a}</p></div>
        </details>`).join("")}
    </div>`;
}

function faqSchema(items) {
    return {
        "@type": "FAQPage",
        mainEntity: items.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: plain(a) } })),
    };
}

function breadcrumbSchema(crumbs) {
    return {
        "@type": "BreadcrumbList",
        itemListElement: crumbs.map(([name, p], i) => ({ "@type": "ListItem", position: i + 1, name, item: url(p) })),
    };
}

const ORG = {
    "@type": "Organization", "@id": `${ORIGIN}/#organization`, name: "Notely", alternateName: ["Notely Edu", "Notely Education"],
    url: `${ORIGIN}/`, logo: { "@type": "ImageObject", url: `${ORIGIN}/assets/images/icon-512.png`, width: 512, height: 512 },
    email: SUPPORT_EMAIL,
    contactPoint: { "@type": "ContactPoint", contactType: "customer support", email: SUPPORT_EMAIL, availableLanguage: ["English"] },
};
const WEBSITE = { "@type": "WebSite", "@id": `${ORIGIN}/#website`, url: `${ORIGIN}/`, name: "Notely", alternateName: "Notely Edu", inLanguage: "en-IN", publisher: { "@id": `${ORIGIN}/#organization` } };
const APP = {
    "@type": "SoftwareApplication", "@id": `${ORIGIN}/#app`, name: "Notely", alternateName: "Notely Edu",
    applicationCategory: "EducationalApplication", operatingSystem: "Any (web browser, installable on phones and desktops)",
    softwareVersion: "1.6", url: `${ORIGIN}/`, image: OG_IMAGE, inLanguage: "en-IN",
    description: "A free notes app for schools: classes, sections, subjects, chapters and PDF notes in one place, with free storage for students.",
    featureList: ["Notes and PDFs organized by school, class and subject", "Chapter progress tracking", "Starred classes, subjects and notes", "Student spaces for personal and group files", "100 MB free storage for students", "Dark mode and installable web app"],
    offers: { "@type": "Offer", price: "0", priceCurrency: "INR" },
    publisher: { "@id": `${ORIGIN}/#organization` },
};

function head({ title, description, p, schema, extraHead = "", index = true, ogType = "website", fontIcons }) {
    return `<!DOCTYPE html>
<html lang="en-IN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${url(p)}">
<meta name="robots" content="${index ? "index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1" : "noindex,follow"}">
<meta name="format-detection" content="telephone=no">

<meta property="og:type" content="${ogType}">
<meta property="og:site_name" content="Notely">
<meta property="og:locale" content="en_IN">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${url(p)}">
<meta property="og:image" content="${OG_IMAGE}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Notely: every class note, finally in one place">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${OG_IMAGE}">
<meta name="twitter:image:alt" content="Notely: every class note, finally in one place">

<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" type="image/png" sizes="48x48" href="/assets/images/favicon-48.png">
<link rel="icon" type="image/png" sizes="192x192" href="/assets/images/icon-192.png">
<link rel="apple-touch-icon" href="/assets/images/apple-touch-icon.png">
<link rel="manifest" href="/manifest.json">
<meta name="theme-color" content="#7B61FF">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0E0E14">

<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800&amp;display=swap" rel="stylesheet">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@24,500,0,0&amp;icon_names=${fontIcons}&amp;display=block">
${extraHead}
<link rel="stylesheet" href="/landing.css">
<script src="/services/theme.js"></script>

<script type="application/ld+json">
${JSON.stringify({ "@context": "https://schema.org", "@graph": schema }, null, 2)}
</script>
</head>`;
}

function nav() {
    return `<a class="skip-link" href="#main">Skip to content</a>
<header class="site-nav">
    <div class="wrap">
        <a class="brand" href="/" aria-label="Notely home">
            <img src="/assets/images/icon-96.png" alt="" width="34" height="34">
            Notely
        </a>
        <nav class="nav-links" aria-label="Main">
            ${NAV.map(([l, h]) => `<a href="${h}">${l}</a>`).join("\n            ")}
        </nav>
        <div class="nav-actions">
            <a class="btn btn-ghost" href="/auth/login">Log in</a>
            <a class="btn btn-primary" href="/auth/register">Get started</a>
        </div>
    </div>
</header>`;
}

function footer() {
    return `<footer class="site-footer">
    <div class="wrap">
        <div class="footer-grid">
            <div class="footer-brand">
                <a class="brand" href="/" aria-label="Notely home"><img src="/assets/images/icon-96.png" alt="" width="34" height="34">Notely</a>
                <p>Notely (Notely Edu) is a free notes app that keeps a school's classes, subjects and notes in one place.</p>
            </div>
            ${FOOTER_COLS.map(([title, links]) => `<div class="footer-col">
                <h2>${title}</h2>
                <ul>${links.map(([l, h]) => `<li><a href="${h}">${l}</a></li>`).join("")}</ul>
            </div>`).join("\n            ")}
        </div>
        <div class="footer-base">
            <span>&copy; <span id="year">2026</span> Notely. All rights reserved.</span>
            <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>
        </div>
    </div>
</footer>
<script defer src="/landing.js"></script>
</body>
</html>
`;
}

function ctaBand(title = "Ready to get your class organized?", text = "Create a free account in a couple of minutes.") {
    return `<section class="wrap" aria-labelledby="cta-title">
    <div class="cta-band">
        <h2 id="cta-title">${esc(title)}</h2>
        <p>${esc(text)}</p>
        <a class="btn btn-light btn-lg" href="/auth/register">Create your free account</a>
    </div>
</section>`;
}

// ---------------- home page ----------------

function homeBody() {
    return `<main id="main">
    <section class="hero" id="top">
        <div class="wrap hero-grid">
            <div class="hero-copy">
                <span class="eyebrow"><span class="dot"></span>Notely Edu &middot; built for schools</span>
                <h1>Every class note, <span class="grad">finally in one place.</span></h1>
                <p class="lede">Notely is a free school notes app. Teachers share notes and PDFs by class and subject, chapters show what's been covered, and students find everything in seconds, with free storage for students.</p>
                <div class="hero-ctas">
                    <a class="btn btn-primary btn-lg" href="/auth/register">${ic("arrow_forward")} Get started free</a>
                    <a class="btn btn-ghost btn-lg" href="/auth/login">I already have an account</a>
                </div>
                <ul class="hero-points">
                    <li>${ic("check_circle")} Free to start</li>
                    <li>${ic("check_circle")} Student offer: 100 MB free</li>
                    <li>${ic("check_circle")} Phone, tablet &amp; desktop</li>
                </ul>
            </div>
            <div class="hero-art">
                <div class="phone phone-a"><img src="/assets/images/shots/app-home.webp" width="540" height="1080" alt="Notely home screen with quick actions, a starred note, school list and storage meter" fetchpriority="high"></div>
                <div class="phone phone-b"><img src="/assets/images/shots/app-notes.webp" width="540" height="1080" alt="Notely notes screen listing starred classes, subjects and notes with completion status"></div>
            </div>
        </div>
    </section>

    <section class="strip" aria-label="What Notely gives you">
        <div class="wrap">
            <div class="strip-item">${ic("school")}<div><b>Real school structure</b><span>Classes, sections, subjects</span></div></div>
            <div class="strip-item">${ic("menu_book")}<div><b>PDF notes</b><span>Filed where they belong</span></div></div>
            <div class="strip-item">${ic("fact_check")}<div><b>Chapter progress</b><span>See what's covered</span></div></div>
            <div class="strip-item">${ic("cloud")}<div><b>Student offer</b><span>100 MB free</span></div></div>
        </div>
    </section>

    <section class="section" id="how-it-works" aria-labelledby="how-title">
        <div class="wrap">
            <div class="section-head">
                <span class="eyebrow">How it works</span>
                <h2 id="how-title">From scattered files to one organized school in three steps</h2>
                <p>No more notes lost in group chats, photo galleries and five different apps.</p>
            </div>
            <div class="steps">
                <div class="step"><h3>Create or join a school</h3><p>A School Admin registers the school. Teachers and students join with its code, and students pick their class section.</p></div>
                <div class="step"><h3>Share notes by subject</h3><p>Upload PDFs, or turn photos into a clean PDF, and file them under the right class, subject and chapter.</p></div>
                <div class="step"><h3>Find, star and track</h3><p>Students open the right note in seconds, star what they need again and see which chapters are done.</p></div>
            </div>
        </div>
    </section>

    <section class="section section-alt" id="features" aria-labelledby="features-title">
        <div class="wrap">
            <div class="section-head">
                <span class="eyebrow">Features</span>
                <h2 id="features-title">Everything a class needs, nothing it doesn't</h2>
                <p>Built around how a school really works: school, class, section, subject, chapter, note.</p>
            </div>
            <div class="bento">
                <article class="bento-card has-shot b-wide tint">
                    <div class="bento-copy">
                        <div class="bento-icon">${ic("menu_book")}</div>
                        <h3>Notes filed by class and subject</h3>
                        <p>Every class has its sections, every section its subjects, every subject its chapters. Notes land exactly where students expect them.</p>
                    </div>
                    <div class="bento-shot"><div class="phone"><img src="/assets/images/shots/app-school.webp" width="540" height="1080" loading="lazy" decoding="async" alt="A school in Notely showing its classes as a grid, with the join code for teachers"></div></div>
                </article>
                <article class="bento-card b-narrow">
                    <div class="bento-icon teal">${ic("fact_check")}</div>
                    <h3>Chapters with real progress</h3>
                    <p>Mark each chapter complete or in progress so the whole class knows where you are.</p>
                </article>
                <article class="bento-card b-third">
                    <div class="bento-icon amber">${ic("star")}</div>
                    <h3>Star what matters</h3>
                    <p>Pin classes, subjects and notes for one-tap access, right from your home screen.</p>
                </article>
                <article class="bento-card b-third">
                    <div class="bento-icon blue">${ic("folder_shared")}</div>
                    <h3>Student Spaces</h3>
                    <p>Your own spaces for revision or study groups, with folders and files you control.</p>
                </article>
                <article class="bento-card b-third">
                    <div class="bento-icon coral">${ic("cloud")}</div>
                    <h3>Free storage, always visible</h3>
                    <p>100 MB free for every student, with a Drive-style meter so you always know what's left.</p>
                </article>
                <article class="bento-card b-half">
                    <div class="bento-icon">${ic("devices")}</div>
                    <h3>Works like an app, everywhere</h3>
                    <p>Phone, tablet or computer: one account, always in sync. Add it to your home screen and it opens like a native app.</p>
                </article>
                <article class="bento-card b-half">
                    <div class="bento-icon teal">${ic("dark_mode")}</div>
                    <h3>Easy on the eyes</h3>
                    <p>A clean light theme and a proper dark mode for late-night revision. It follows your device automatically.</p>
                </article>
            </div>
        </div>
    </section>

    <section class="section" aria-labelledby="aud-title">
        <div class="wrap">
            <div class="section-head">
                <span class="eyebrow">Who it's for</span>
                <h2 id="aud-title">Built for both sides of the classroom, and the school itself</h2>
            </div>
            <div class="audience">
                <article class="aud-card">
                    <div class="aud-art"><img src="/assets/images/student.png" width="409" height="610" loading="lazy" decoding="async" alt="A student with a backpack holding notebooks"></div>
                    <h3>For students</h3>
                    <p>Stop hunting through apps for the one PDF you need.</p>
                    <ul>
                        <li>${ic("check_circle")}Find notes by class and subject, instantly</li>
                        <li>${ic("check_circle")}Star what you'll need again</li>
                        <li>${ic("check_circle")}See which chapters are covered</li>
                    </ul>
                    <a class="aud-link" href="/for-students">See how students use Notely ${ic("arrow_forward")}</a>
                </article>
                <article class="aud-card">
                    <div class="aud-art"><img src="/assets/images/teacher.png" width="409" height="610" loading="lazy" decoding="async" alt="A teacher pointing at a board while holding a book"></div>
                    <h3>For teachers</h3>
                    <p>Share notes once, with the class they're meant for.</p>
                    <ul>
                        <li>${ic("check_circle")}Post notes and PDFs straight to a subject</li>
                        <li>${ic("check_circle")}Track chapter progress for the class</li>
                        <li>${ic("check_circle")}Keep every subject's material organized</li>
                    </ul>
                    <a class="aud-link" href="/for-teachers">See how teachers use Notely ${ic("arrow_forward")}</a>
                </article>
                <article class="aud-card">
                    <div class="aud-art">${ic("school")}</div>
                    <h3>For schools</h3>
                    <p>A shared notes workspace that mirrors how your school works.</p>
                    <ul>
                        <li>${ic("check_circle")}School, class, section and subject structure</li>
                        <li>${ic("check_circle")}Roles for School Admins, teachers and helpers</li>
                        <li>${ic("check_circle")}Students join with a simple code</li>
                    </ul>
                    <a class="aud-link" href="/for-schools">See Notely for schools ${ic("arrow_forward")}</a>
                </article>
            </div>
        </div>
    </section>

    <section class="section" style="padding-top:0" aria-labelledby="storage-title">
        <div class="wrap">
            <div class="storage-panel">
                <div>
                    <span class="eyebrow"><span class="dot"></span>Free notes storage</span>
                    <h2 id="storage-title">100 MB of free storage for students</h2>
                    <p>Keep your school notes, PDFs and study files in one place. No credit card, no trial that expires.</p>
                    <ul>
                        <li>${ic("check_circle")}See used and remaining space at any time</li>
                        <li>${ic("check_circle")}Free up space by deleting files you don't need</li>
                        <li>${ic("check_circle")}Need more? Just contact us</li>
                    </ul>
                    <a class="btn btn-light" href="/free-notes-storage">How storage works</a>
                </div>
                <div class="meter-mock" aria-hidden="true">
                    <div class="meter-mock-head"><div>${ic("cloud")}Storage</div><span class="meter-mock-pill">Plenty of space</span></div>
                    <div class="meter-mock-usage">23.4 MB<span>of 100 MB used</span></div>
                    <div class="meter-mock-bar"><i></i></div>
                    <div class="meter-mock-stats"><div><b>76.6 MB</b><span>Free</span></div><div><b>9</b><span>Files</span></div><div><b>23%</b><span>Used</span></div></div>
                </div>
            </div>
        </div>
    </section>

    <section class="section section-alt" id="faq" aria-labelledby="faq-title">
        <div class="wrap">
            <div class="section-head">
                <span class="eyebrow">FAQ</span>
                <h2 id="faq-title">Questions, answered</h2>
                <p>Everything people ask before they get started with Notely.</p>
            </div>
            ${faqHtml(FAQ_HOME)}
        </div>
    </section>

    ${ctaBand()}
</main>`;
}

// ---------------- audience pages ----------------

const card = (iconName, tone, title, text) => `<div class="mini-card"><div class="bento-icon ${tone}">${ic(iconName)}</div><h3>${title}</h3><p>${text}</p></div>`;

const AUDIENCE_PAGES = [
    {
        file: "for-students.html", path: "/for-students", name: "For students",
        title: "Notely for Students: Class Notes & PDFs in One Place",
        description: "Find your school notes by class and subject, star what matters, track chapters and keep your own files with free storage. Free for students.",
        eyebrow: "Notely for students", h1: "A better way to keep every class note",
        lede: "Notely gives students one place for the whole school's notes: organized by class and subject, quick to search and always on your phone.",
        body: () => `
            <h2>Stop hunting for that one PDF</h2>
            <p>Class notes end up in group chats, photo galleries and half a dozen apps. When exam week comes, nobody can find the right chapter. Notely keeps every note under the class, subject and chapter it belongs to, so <strong>you open the note you need in a few taps</strong>.</p>
            <h2>What you can do as a student</h2>
            <div class="card-grid three">
                ${card("menu_book", "", "Find notes fast", "Browse by class, section and subject. Every note sits in the chapter it belongs to.")}
                ${card("star", "amber", "Star what matters", "Pin classes, subjects and notes you'll need again and reach them from your home screen.")}
                ${card("fact_check", "teal", "See chapter progress", "Know which chapters your teacher has completed and which are still in progress.")}
                ${card("folder_shared", "blue", "Keep your own files", "Student Spaces give you folders for revision material, or for a study group.")}
                ${card("cloud", "coral", "Free storage", "Students get 100 MB free, with a meter that shows what's left.")}
                ${card("devices", "", "Phone first", "Works in any browser, can be added to your home screen, and has a dark mode.")}
            </div>
            <h2>Get started in three steps</h2>
            <ul>
                <li><strong>Create a free account</strong> with your email.</li>
                <li><strong>Join your school</strong> using the join code your school shares.</li>
                <li><strong>Pick your class section</strong> and open your subjects.</li>
            </ul>
            <div class="hero-ctas"><a class="btn btn-primary btn-lg" href="/auth/register">Create your free account</a></div>
            <div class="related"><a href="/for-teachers">For teachers ${ic("chevron_right")}</a><a href="/for-schools">For schools ${ic("chevron_right")}</a><a href="/free-notes-storage">Free storage ${ic("chevron_right")}</a></div>`,
        faq: [
            ["Do I need my teacher to set things up first?", "Your school needs to be on Notely first. A School Admin registers it and sets up the classes. Once you have the join code, you can sign up and join in under a minute."],
            ["Is Notely free for students?", "Yes. Notely is free to use and students get 100 MB of storage."],
            ["Can I use Notely on my phone?", "Yes. It works in any modern phone browser and can be added to your home screen like an app."],
        ],
    },
    {
        file: "for-teachers.html", path: "/for-teachers", name: "For teachers",
        title: "Notely for Teachers: Share Class Notes & PDFs Easily",
        description: "Join your school on Notely, organize your classes, subjects and chapters, and share notes and PDFs with your students in one place. Free for teachers.",
        eyebrow: "Notely for teachers", h1: "Share class notes with your students, without the chaos",
        lede: "Upload a note once and it reaches the right class, filed under the right subject and chapter, instead of living in a dozen chats.",
        body: () => `
            <h2>Built around how you already teach</h2>
            <p>Notely mirrors a real school: <strong>school, classes, sections, subjects, chapters, notes</strong>. You don't have to invent a folder system. Your School Admin sets up the classes and assigns them to you, then you add notes as you teach.</p>
            <h2>What you can do as a teacher</h2>
            <div class="card-grid three">
                ${card("school", "", "Join your school", "Sign up as a teacher and send a photo of your ID card. Your School Admin approves you.")}
                ${card("upload_file", "coral", "Upload notes and PDFs", "Post PDFs straight to a subject, or turn photos of handwritten notes into a clean PDF.")}
                ${card("fact_check", "teal", "Track chapter progress", "Mark chapters complete or in progress so students always know where the class is.")}
                ${card("groups", "blue", "Your teacher panel", "See your classes, their students and notes, and manage class roles in one place.")}
                ${card("menu_book", "amber", "Stay organized", "Every subject's material stays in one predictable place, term after term.")}
                ${card("cloud", "", "School storage", "Class notes go into your school's shared 500 MB, so they never use a personal limit.")}
            </div>
            <h2>Get your class set up</h2>
            <ul>
                <li><strong>Create a free teacher account</strong> and enter your school's join code with a photo of your ID card.</li>
                <li><strong>Wait for approval.</strong> Your School Admin checks your ID and assigns your classes.</li>
                <li><strong>Add subjects</strong> to your classes and let students join their section.</li>
                <li><strong>Upload your first note</strong> and mark the chapter as in progress.</li>
            </ul>
            <div class="hero-ctas"><a class="btn btn-primary btn-lg" href="/auth/register">Create your free account</a></div>
            <div class="related"><a href="/for-students">For students ${ic("chevron_right")}</a><a href="/for-schools">For schools ${ic("chevron_right")}</a><a href="/free-notes-storage">Free storage ${ic("chevron_right")}</a></div>`,
        faq: [
            ["Can a teacher register a school?", "No. Only a School Admin account can register a school. Teachers join with the school code, and a teacher account can't be turned into a School Admin."],
            ["What file types can I upload?", "PDF notes are the main format. You can also upload photos and Notely converts them into a PDF."],
            ["How do students get into my class?", "Students enter your school's join code, then join their class section themselves."],
        ],
    },
    {
        file: "for-schools.html", path: "/for-schools", name: "For schools",
        title: "Notely for Schools: A Digital Notes Workspace",
        description: "Give your whole school one organized place for class notes. Notely mirrors school, class, section and subject, with roles for School Admins, teachers and helpers.",
        eyebrow: "Notely for schools", h1: "A shared notes workspace for your whole school",
        lede: "Notely turns scattered class material into one organized library that follows your school's own structure.",
        body: () => `
            <h2>Structured like your school</h2>
            <p>Every school on Notely follows the same simple hierarchy: <strong>School &rarr; Classes &rarr; Sections &rarr; Subjects &rarr; Chapters &rarr; Notes</strong>. Staff and students already think this way, so there is nothing new to learn.</p>
            <div class="card-grid three">
                ${card("account_tree", "", "Familiar structure", "Classes, sections, subjects and chapters mirror the way timetables and syllabi are organized.")}
                ${card("groups", "blue", "Clear roles", "School Admin, Teacher, Helper and Member roles keep the right people in charge of the right things.")}
                ${card("key", "amber", "Join with a code", "Students join using a school code and then choose their own class section.")}
                ${card("menu_book", "coral", "One library", "Notes stay with the school, organized by subject, instead of disappearing into personal devices.")}
                ${card("cloud", "teal", "Storage that's clear", "500 MB of shared storage for class notes, with a visible meter. Email us if you need more.")}
                ${card("devices", "", "Any device", "Works in a browser on phones, tablets and computers. Nothing to install or maintain.")}
            </div>
            <h2>Start small, grow when it works</h2>
            <p>A School Admin registers the school with its code, name, official email, phone number, student count and location. The Notely team checks the details, and may call, before it opens. Schools in India only for now. Then add a class, approve your teachers and invite the students.</p>
            <p>Have questions about rolling Notely out at your school? Email <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> and we'll help you get set up.</p>
            <div class="hero-ctas"><a class="btn btn-primary btn-lg" href="/auth/register">Set up your school</a><a class="btn btn-ghost btn-lg" href="/support">Talk to us</a></div>
            <div class="related"><a href="/for-teachers">For teachers ${ic("chevron_right")}</a><a href="/for-students">For students ${ic("chevron_right")}</a><a href="/about">About Notely ${ic("chevron_right")}</a></div>`,
        faq: [
            ["What does a school need to get started?", "A free School Admin account and the school's details. After the Notely team approves the school, the admin adds classes and sections and shares the join code."],
            ["Can several teachers share one school?", "Yes. A school can have several teachers, helpers and School Admins, each with their own role."],
            ["Where can we ask about a school-wide rollout?", `Email <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>. We're happy to help.`],
        ],
    },
    {
        file: "free-notes-storage.html", path: "/free-notes-storage", name: "Free notes storage",
        title: "Free Notes Storage for Students | Notely",
        description: "Students get 100 MB of free storage on Notely, and each school gets 500 MB for class notes. See what counts and how to check your usage.",
        eyebrow: "Free notes storage", h1: "Free storage for students",
        lede: "Student offer: 100 MB of free storage for your own PDFs and study files. No payment details, no expiry.",
        body: () => `
            <h2>What you get</h2>
            <p>Every student gets <strong>100 MB of free storage</strong>. As a rough guide, that's about one hundred 1 MB PDFs, and text-based PDFs are usually much smaller than scanned pages. Teachers and School Admins don't have personal storage. Each school has <strong>500 MB of shared storage</strong> for class notes.</p>
            <h2>What counts toward your storage</h2>
            <ul>
                <li><strong>Your own storage:</strong> files in your Student Spaces, such as revision material.</li>
                <li><strong>Your school's storage:</strong> notes and PDFs uploaded to its classes and subjects.</li>
                <li>Profile pictures, school logos and teacher ID photos do <strong>not</strong> count.</li>
            </ul>
            <h2>See how much you've used</h2>
            <p>On a computer, a storage meter sits at the bottom of the sidebar, like a cloud drive. On a phone, open your <strong>Profile</strong> to see used space, free space and your file count. The meter turns amber when you're running low and red when you're almost full.</p>
            <h2>Make your 100 MB last</h2>
            <ul>
                <li>Delete old or duplicate files. Space is freed straight away.</li>
                <li>Prefer text-based PDFs over photos of pages where you can.</li>
                <li>Keep one clean copy of each note instead of several versions.</li>
            </ul>
            <h2>Need more space?</h2>
            <p>If you run out, use the <strong>Get more storage</strong> button in the app, or email <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> with your username and tell us what you need. School Admins can email us from the school panel.</p>
            <div class="hero-ctas"><a class="btn btn-primary btn-lg" href="/auth/register">Get 100 MB free</a></div>
            <div class="related"><a href="/for-students">For students ${ic("chevron_right")}</a><a href="/for-teachers">For teachers ${ic("chevron_right")}</a><a href="/#faq">FAQ ${ic("chevron_right")}</a></div>`,
        faq: [
            ["Is the 100 MB limit per school or per person?", "The 100 MB is per student. The school's 500 MB for class notes is separate."],
            ["What happens when my storage is full?", "You can't upload new files until you delete some or ask us for more space. Everything you've already stored stays available."],
            ["Does deleting a file give the space back?", "Yes. Deleting a file frees its space straight away and the meter updates."],
        ],
    },
];

function innerPage(p) {
    const crumbs = [["Home", "/"], [p.name, p.path]];
    const schema = [ORG, WEBSITE,
        { "@type": "WebPage", "@id": `${url(p.path)}#webpage`, url: url(p.path), name: p.title, description: p.description, inLanguage: "en-IN", isPartOf: { "@id": `${ORIGIN}/#website` }, primaryImageOfPage: { "@type": "ImageObject", url: OG_IMAGE } },
        breadcrumbSchema(crumbs), ...(p.faq ? [faqSchema(p.faq)] : [])];
    const body = `${nav()}
<main id="main">
    <div class="wrap">
        <nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li aria-current="page">${esc(p.name)}</li></ol></nav>
        <section class="page-hero">
            <span class="eyebrow"><span class="dot"></span>${esc(p.eyebrow)}</span>
            <h1>${esc(p.h1)}</h1>
            <p class="lede">${esc(p.lede)}</p>
        </section>
        <div class="prose-wrap"><div class="prose">${p.body()}</div></div>
        ${p.faq ? `<section class="section" style="padding-bottom:20px" aria-labelledby="faq-title"><div class="section-head" style="margin-bottom:26px"><h2 id="faq-title">Common questions</h2></div>${faqHtml(p.faq)}</section>` : ""}
    </div>
    ${ctaBand()}
</main>`;
    return { schema, body, meta: { title: p.title, description: p.description, p: p.path } };
}

// ---------------- legal pages (from policies.js) ----------------

function loadPolicies() {
    const code = fs.readFileSync(path.join(ROOT, "pages/policies/policies.js"), "utf8");
    const sandbox = { window: {}, document: {}, console };
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);
    return sandbox.window.POLICY_CONTENT;
}

const LEGAL = [
    ["about", "/about", "about.html", "About Notely: the Notes App Built for Schools", "Learn what Notely (Notely Edu) is, how a school is organized in the app from classes to chapters, and where to find our policies and support."],
    ["terms", "/terms", "terms.html", "Terms & Conditions | Notely", "Read the Notely terms and conditions: how accounts, acceptable use, content you upload and responsibilities work for students, teachers and schools."],
    ["privacy", "/privacy", "privacy.html", "Privacy Policy | Notely", "Read the Notely privacy policy: what account, school and notes data we store, why we store it, who can see it and the choices you have."],
    ["rules", "/rules", "rules.html", "Community Rules | Notely", "The Notely community rules: how students, teachers and schools keep notes, classes and shared spaces safe, respectful and useful for everyone."],
    ["support", "/support", "support.html", "Support & Contact | Notely", "Get help with Notely: contact the team by email, ask about free storage or more space, report a problem or get your school set up on Notely."],
];

function legalPage(key, content) {
    const [, p, , title, description] = LEGAL.find(l => l[0] === key);
    const data = content[key];
    const crumbs = [["Home", "/"], [data.title, p]];
    const schema = [ORG, WEBSITE,
        { "@type": key === "about" ? "AboutPage" : "WebPage", "@id": `${url(p)}#webpage`, url: url(p), name: title, description, inLanguage: "en-IN", isPartOf: { "@id": `${ORIGIN}/#website` } },
        breadcrumbSchema(crumbs)];

    const sections = (data.sections || []).map(sec => `
            <section class="legal-section">
                <h2>${esc(sec.heading)}</h2>
                ${sec.body ? `<p>${esc(sec.body)}</p>` : ""}
                ${sec.bullets && sec.bullets.length ? `<ul>${sec.bullets.map(b => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}
            </section>`).join("");

    const body = `${nav()}
<main id="main">
    <div class="wrap">
        <nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li aria-current="page">${esc(data.title)}</li></ol></nav>
        <div class="legal-layout">
            <nav class="legal-nav" aria-label="Notely policies">
                ${LEGAL.map(([k, lp]) => `<a href="${lp}"${k === key ? ' aria-current="page"' : ""}>${esc(content[k].title)}</a>`).join("\n                ")}
            </nav>
            <article class="legal-card">
                <h1>${esc(data.title)}</h1>
                <p class="legal-updated">Last updated: 30 December 2026</p>
                ${data.intro ? `<p class="legal-intro">${esc(data.intro)}</p>` : ""}
                ${sections}
            </article>
        </div>
    </div>
</main>`;
    return { schema, body, meta: { title, description, p } };
}

// ---------------- special pages ----------------

function policyRedirect() {
    return `<!DOCTYPE html>
<html lang="en-IN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Notely policies</title>
<meta name="robots" content="noindex,follow">
<link rel="canonical" href="${url("/terms")}">
<script>
// Old links looked like policy.html?doc=privacy. Send them to the real page.
(function () {
    var map = { terms: "/terms", privacy: "/privacy", rules: "/rules", support: "/support", about: "/about" };
    var doc = new URLSearchParams(location.search).get("doc") || "terms";
    location.replace(map[doc] || "/terms");
})();
</script>
</head>
<body>
<p><a href="/terms">Terms</a> &middot; <a href="/privacy">Privacy</a> &middot; <a href="/rules">Community rules</a> &middot; <a href="/support">Support</a> &middot; <a href="/about">About</a></p>
</body>
</html>
`;
}

function notFound(fontIcons) {
    return head({ title: "Page not found | Notely", description: "This page doesn't exist. Head back to Notely.", p: "/404", index: false, schema: [ORG], fontIcons }) + `
<body>
${nav()}
<main id="main" class="nf"><div><h1>Page not found</h1><p>The page you're looking for doesn't exist or has moved.</p><a class="btn btn-primary btn-lg" href="/">Back to Notely</a></div></main>
` + footer().replace(/^<footer/, "<footer");
}

function offlinePage() {
    return `<!DOCTYPE html>
<html lang="en-IN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>You're offline | Notely</title>
<meta name="robots" content="noindex">
<meta name="theme-color" content="#7B61FF">
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;text-align:center;padding:24px;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#F6F7FC;color:#17171C}
  @media (prefers-color-scheme:dark){body{background:#0E0E14;color:#F2F2F7}}
  h1{margin:0 0 8px;font-size:1.6rem} p{margin:0 0 22px;color:#777;line-height:1.5}
  button{border:0;border-radius:999px;padding:13px 26px;font:inherit;font-weight:700;color:#fff;background:#7B61FF;cursor:pointer}
</style>
</head>
<body>
<main><h1>You're offline</h1><p>Notely needs a connection to load your notes.<br>Check your internet and try again.</p><button type="button" onclick="location.reload()">Try again</button></main>
</body>
</html>
`;
}

// ---------------- build ----------------

function assemble(parts, fontIcons, { index = true, extraHead = "" } = {}) {
    return head({ ...parts.meta, schema: parts.schema, fontIcons, index, extraHead }) + `\n<body>\n${parts.body}\n` + footer();
}

function build() {
    const policies = loadPolicies();
    const pages = [];

    // home (also carries the redirect for visitors who are already logged in)
    const homeCrumbs = [["Home", "/"]];
    const homeSchema = [ORG, WEBSITE, APP,
        { "@type": "WebPage", "@id": `${ORIGIN}/#webpage`, url: `${ORIGIN}/`, name: "Notely: Free School Notes App", inLanguage: "en-IN", isPartOf: { "@id": `${ORIGIN}/#website` }, about: { "@id": `${ORIGIN}/#app` }, primaryImageOfPage: { "@type": "ImageObject", url: OG_IMAGE } },
        faqSchema(FAQ_HOME)];
    const loginRedirect = `<script>
// Already signed in? Go straight to the app before anything paints.
// (Search engines have no session, so they always see the full page.)
(function () {
    try {
        if (localStorage.getItem("notely_access_token") || localStorage.getItem("notely_token")) location.replace("app.html");
    } catch (e) {}
})();
</script>
<link rel="preload" as="image" href="/assets/images/shots/app-home.webp" type="image/webp" fetchpriority="high">`;
    pages.push({
        file: "index.html", extraHead: loginRedirect,
        parts: { schema: homeSchema, body: `${nav()}\n${homeBody()}`, meta: { title: "Notely: Free School Notes App for Classes, Subjects & PDFs", description: "Notely (Notely Edu) is a free school notes app. Teachers share class notes and PDFs by subject, students find them fast, and students get free storage.", p: "/" } },
    });
    AUDIENCE_PAGES.forEach(p => pages.push({ file: p.file, parts: innerPage(p) }));
    LEGAL.forEach(([key, , file]) => pages.push({ file, parts: legalPage(key, policies) }));

    // Pass 1 renders to collect icons, pass 2 injects the exact font subset.
    const render = fontIcons => pages.map(pg => [pg.file, assemble(pg.parts, fontIcons, { extraHead: pg.extraHead || "" })]);
    render("x");
    const used = [...usedIcons, "arrow_forward", "add"].filter((v, i, a) => a.indexOf(v) === i).sort();
    const fontIcons = used.join(",");

    // Rebuild bodies now that usedIcons is complete (bodies were built in pass 1).
    const out = render(fontIcons);
    out.forEach(([file, html]) => fs.writeFileSync(path.join(ROOT, file), html));
    fs.writeFileSync(path.join(ROOT, "404.html"), notFound(fontIcons));
    fs.writeFileSync(path.join(ROOT, "policy.html"), policyRedirect());
    fs.writeFileSync(path.join(ROOT, "offline.html"), offlinePage());

    // sitemap + robots (indexable pages only; clean URLs without .html)
    const urls = [["/", "1.0", "weekly"], ["/for-students", "0.9", "monthly"], ["/for-teachers", "0.9", "monthly"], ["/for-schools", "0.9", "monthly"],
        ["/free-notes-storage", "0.8", "monthly"], ["/about", "0.6", "monthly"], ["/support", "0.6", "monthly"], ["/privacy", "0.4", "yearly"], ["/terms", "0.4", "yearly"], ["/rules", "0.4", "yearly"], ["/auth/register", "0.7", "monthly"]];
    fs.writeFileSync(path.join(ROOT, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([p, pr, cf]) => `    <url>
        <loc>${url(p)}</loc>
        <lastmod>${TODAY}</lastmod>
        <changefreq>${cf}</changefreq>
        <priority>${pr}</priority>
    </url>`).join("\n")}
</urlset>
`);
    fs.writeFileSync(path.join(ROOT, "robots.txt"), `User-agent: *
Allow: /
Disallow: /app
Disallow: /app.html
Disallow: /archive/
Disallow: /tools/

Sitemap: ${ORIGIN}/sitemap.xml
`);

    console.log(`Built ${out.length} pages + 404, policy redirect, offline, sitemap, robots.`);
    console.log(`Icon subset (${used.length}): ${fontIcons}`);
}

build();

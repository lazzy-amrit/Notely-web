// ----------------------------------
// First-time Google sign-up onboarding (google-onboard.html).
//
// Flow (replaces the cramped bottom sheet the login page used to show):
//   1. Welcome step — greets the user by their Google name/picture,
//      then reuses the role-card picker from the normal register flow.
//   2. POST /auth/google {credential, role} creates the account.
//      Teachers and Admins finish on the setup screen inside the app.
//
// The pending Google credential arrives via Memory ("google_onboard"),
// set by auth/js/google.js right after the backend says needs_role.
// ----------------------------------

(() => {
  const ctx = Memory.get("google_onboard");

  // Deep-linked here without a pending Google credential — nothing to
  // onboard. Send them back to the normal entry point.
  if (!ctx?.credential) {
    window.location.replace("login.html");
    return;
  }

  // -----------------------------
  // Elements
  // -----------------------------

  const stepRole = document.getElementById("stepRole");

  const welcomeTitle = document.getElementById("welcomeTitle");
  const googlePic = document.getElementById("googlePic");

  const cards = document.querySelectorAll(".card");
  const continueBtn = document.getElementById("continueBtn");

  const backToLogin = document.getElementById("backToLogin");
  const onboardError = document.getElementById("onboardError");

  let selectedRole = null;
  let busy = false;

  // -----------------------------
  // Welcome copy
  // -----------------------------

  const firstName = (ctx.name || "").trim().split(/\s+/)[0];

  welcomeTitle.textContent = firstName ? `Hi, ${firstName} 👋` : "Welcome!";

  if (ctx.picture) {
    googlePic.src = ctx.picture;
    googlePic.addEventListener("load", () => googlePic.classList.remove("hidden"));
    // A failed load just leaves the avatar hidden — the logo above it
    // is enough of a welcome on its own.
  }

  // -----------------------------
  // Role selection
  // -----------------------------

  cards.forEach((card) => {
    card.addEventListener("click", () => {
      cards.forEach((c) => c.classList.remove("selected"));
      card.classList.add("selected");
      selectedRole = card.dataset.role;
      continueBtn.disabled = false;
      continueBtn.classList.add("active");
      if (navigator.vibrate) navigator.vibrate(12);
    });
  });

  continueBtn.addEventListener("click", () => {
    if (selectedRole && !busy) finish(selectedRole);
  });

  backToLogin.addEventListener("click", () => {
    if (busy) return;
    Memory.remove("google_onboard");
    window.location.href = "login.html";
  });

  // -----------------------------
  // Create the account
  // -----------------------------

  function setError(msg) {
    onboardError.textContent = msg || "";
  }

  async function finish(role) {
    if (busy) return;
    busy = true;
    setError("");

    continueBtn.disabled = true;
    continueBtn.textContent = "Setting up…";

    try {
      const response = await fetch(`${CONFIG.API_HOST}/auth/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential: ctx.credential, role }),
      });

      let data = null;
      try {
        data = await response.json();
      } catch {}

      if (!response.ok) {
        throw new Error(
          response.status === 429
            ? "Too many attempts. Please wait a moment and try again."
            : (typeof data?.detail === "string" && data.detail) ||
                "We couldn't create your account. Please try again.",
        );
      }

      await Session.setTokens(data);

      Memory.remove("google_onboard");
      window.location.href = "../app.html";
    } catch (err) {
      setError(err.message);
      continueBtn.textContent = "Continue →";
      continueBtn.disabled = !selectedRole;
      busy = false;
    }
  }
})();

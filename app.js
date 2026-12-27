const SUPABASE_URL = "https://gpbqnhkajuftlktttrwe.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_trDZoqscL-PiZYFc8zQVKw_IY_800at";

const sbReady =
  SUPABASE_URL.startsWith("https://") &&
  !SUPABASE_URL.includes("YOUR_") &&
  !SUPABASE_ANON_KEY.includes("YOUR_");

const db = sbReady
  ? window.supabase.createClient(
      SUPABASE_URL,
      SUPABASE_ANON_KEY
    )
  : null;

/* 2. GENERAL VARIABLES */

const $ = (id) => document.getElementById(id);

const authDialog = $("auth-dialog");
const paymentDialog = $("payment-dialog");
const movieDialog = $("movie-dialog");

let currentUser = null;
let isAdmin = false;
let currentPlan = null;
let movies = [];
let hasAccess = false;

const plans = {
  two_days: {
    name: "2 Days",
    amount: 1000,
    duration: 2
  },

  three_days: {
    name: "3 Days",
    amount: 1500,
    duration: 3
  },

  one_week: {
    name: "1 Week",
    amount: 3000,
    duration: 7
  }
};

/* 3. NOTIFICATIONS */

function toast(message) {
  const el = $("toast");

  if (!el) return;

  el.textContent = message;
  el.classList.add("show");

  setTimeout(() => {
    el.classList.remove("show");
  }, 3000);
}

function notice(id, message, error = false) {
  const el = $(id);

  if (!el) return;

  el.textContent = message;
  el.classList.remove("hidden", "error");

  if (error) {
    el.classList.add("error");
  }
}

function hideNotice(id) {
  const el = $(id);

  if (el) {
    el.classList.add("hidden");
  }
}

/* 4. HTML SECURITY */

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

/* 5. VIDEO URL HELPERS */

// Recognize YouTube video URLs.
function getYouTubeId(url) {
  try {
    const parsed = new URL(url);

    const host = parsed.hostname.replace(/^www\./, "");

    if (host === "youtu.be") {
      return parsed.pathname.split("/")[1] || null;
    }

    if (
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "youtube-nocookie.com"
    ) {
      if (parsed.pathname === "/watch") {
        return parsed.searchParams.get("v");
      }

      const parts = parsed.pathname.split("/");

      if (
        ["embed", "shorts", "live"].includes(parts[1])
      ) {
        return parts[2] || null;
      }
    }

    return null;

  } catch {
    return null;
  }
}

function isValidHttpUrl(value) {
  try {
    const url = new URL(value);

    return (
      url.protocol === "https:" ||
      url.protocol === "http:"
    );

  } catch {
    return false;
  }
}

/* 6. UGANDA PHONE NUMBER */

function normalizeUgPhone(value) {
  let p = String(value).replace(/[\s()+-]/g, "");

  if (p.startsWith("0")) {
    p = "256" + p.slice(1);
  }

  if (p.startsWith("7")) {
    p = "256" + p;
  }

  if (!/^256(7[0-9]{8})$/.test(p)) {
    throw new Error(
      "Enter a valid Ugandan mobile number, e.g. 0771234567."
    );
  }

  return p;
}

/* 7. USER SESSION */

async function refreshSession() {
  if (!db) {
    toast(
      "Add your Supabase URL and anon key in app.js first."
    );
    return;
  }

  const {
    data: { session },
    error
  } = await db.auth.getSession();

  if (error) {
    console.error(error);
    return;
  }

  currentUser = session?.user || null;

  if ($("user-label")) {
    $("user-label").textContent = currentUser
      ? currentUser.email || "Signed in"
      : "Not signed in";
  }

  $("auth-open")?.classList.toggle(
    "hidden",
    !!currentUser
  );

  $("logout-btn")?.classList.toggle(
    "hidden",
    !currentUser
  );

  if (currentUser) {
    const { data: profile, error: profileError } =
      await db
        .from("profiles")
        .select("is_admin")
        .eq("id", currentUser.id)
        .maybeSingle();

    if (profileError) {
      console.error("Profile error:", profileError);
    }

    isAdmin = profile?.is_admin === true;

    await refreshAccess();
    await loadMovies();

    $("admin-section")?.classList.toggle(
      "hidden",
      !isAdmin
    );

  } else {
    isAdmin = false;
    hasAccess = false;
    movies = [];

    $("admin-section")?.classList.add("hidden");

    if ($("access-status")) {
      $("access-status").textContent =
        "Sign in to check access";

      $("access-status").classList.remove("active");
    }

    renderMovies();
  }
}

/* 8. SUBSCRIPTION ACCESS */

async function refreshAccess() {
  if (!currentUser || !db) {
    hasAccess = false;
    return;
  }

  const { data, error } = await db
    .from("subscriptions")
    .select("expires_at,status")
    .eq("user_id", currentUser.id)
    .eq("status", "active")
    .gt("expires_at", new Date().toISOString())
    .order("expires_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  hasAccess = !error && !!data;

  if ($("access-status")) {
    $("access-status").textContent = hasAccess
      ? `Access active until ${new Date(
          data.expires_at
        ).toLocaleString()}`
      : "No active package";

    $("access-status").classList.toggle(
      "active",
      hasAccess
    );
  }
}

/* 9. LOAD MOVIES FROM SUPABASE */

async function loadMovies() {
  if (!db) return;

  const { data, error } = await db
    .from("movies")
    .select(
      "id, title, genre, description, poster_url, video_url, created_at"
    )
    .eq("is_published", true)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Movie loading error:", error);

    if ($("movie-grid")) {
      $("movie-grid").innerHTML =
        '<div class="empty-state">Could not load movies. Check your Supabase setup.</div>';
    }

    return;
  }

  movies = data || [];

  renderMovies();
}

/* 10. DISPLAY MOVIES */

function renderMovies() {
  const grid = $("movie-grid");

  if (!grid) return;

  const query = ($("movie-search")?.value || "")
    .toLowerCase()
    .trim();

  const list = movies.filter(m =>
    (m.title + " " + (m.genre || ""))
      .toLowerCase()
      .includes(query)
  );

  if (!currentUser) {
    grid.innerHTML =
      '<div class="empty-state">Please sign in to browse movies.</div>';

    return;
  }

  if (!list.length) {
    grid.innerHTML =
      '<div class="empty-state">No movies found yet. Check back soon.</div>';

    return;
  }

  grid.innerHTML = list.map(m => `
    <article class="movie-card" data-id="${escapeHtml(m.id)}">

      <div class="movie-poster">

        ${m.poster_url
          ? `<img
              src="${escapeHtml(m.poster_url)}"
              alt="${escapeHtml(m.title)} poster"
              loading="lazy"
              onerror="this.remove()"
            >`
          : '<div class="movie-placeholder">CV</div>'}

      </div>

      <h3>${escapeHtml(m.title)}</h3>

      <p>${escapeHtml(m.genre || "Movie")}</p>

    </article>
  `).join("");

  document.querySelectorAll(".movie-card").forEach(card => {
    card.addEventListener("click", () => {
      openMovie(card.dataset.id);
    });
  });
}

/* 11. OPEN MOVIE DETAILS */

async function openMovie(id) {
  const movie = movies.find(
    m => String(m.id) === String(id)
  );

  if (!movie) return;

  $("movie-detail").innerHTML = `
    <div class="movie-detail">

      ${
        movie.poster_url
          ? `<img
              src="${escapeHtml(movie.poster_url)}"
              alt="${escapeHtml(movie.title)}"
            >`
          : '<div class="movie-poster movie-placeholder">CV</div>'
      }

      <div>

        <span class="eyebrow">
          ${escapeHtml(movie.genre || "MOVIE")}
        </span>

        <h2>${escapeHtml(movie.title)}</h2>

        <p>
          ${escapeHtml(
            movie.description || "No description available."
          )}
        </p>

        <div id="movie-action-area">

          ${
            hasAccess
              ? '<button id="play-movie" class="btn btn-primary">Watch / Download</button>'
              : `
                <p>
                  Your account needs an active package
                  to watch or download this movie.
                </p>

                <a
                  class="btn btn-primary"
                  href="#plans"
                  id="movie-plans"
                >
                  View packages
                </a>
              `
          }

        </div>

      </div>

    </div>
  `;

  movieDialog.showModal();

  $("play-movie")?.addEventListener("click", () => {
    playMovie(movie);
  });

  $("movie-plans")?.addEventListener("click", () => {
    movieDialog.close();
  });
}

/* 12. PLAY MOVIE USING SAVED VIDEO URL */

async function playMovie(movie) {
  const button = $("play-movie");

  if (!hasAccess) {
    toast("An active subscription is required.");
    return;
  }

  const videoUrl = String(movie.video_url || "").trim();

  if (!videoUrl) {
    toast("This movie does not have a video URL.");
    return;
  }

  if (!isValidHttpUrl(videoUrl)) {
    toast("This movie has an invalid video URL.");
    return;
  }

  if (button) {
    button.disabled = true;
    button.textContent = "Loading movie...";
  }

  const actionArea = $("movie-action-area");

  try {
    const youtubeId = getYouTubeId(videoUrl);

    if (youtubeId) {

      // YouTube embedded player.

      actionArea.innerHTML = `
        <div class="movie-player">

          <iframe
            src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtubeId)}?autoplay=1"
            title="${escapeHtml(movie.title)}"
            width="100%"
            height="260"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowfullscreen
            referrerpolicy="strict-origin-when-cross-origin"
          ></iframe>

        </div>

        <p class="fine-print">
          This movie is playing through YouTube.
        </p>

        <a
          class="btn btn-outline"
          href="${escapeHtml(videoUrl)}"
          target="_blank"
          rel="noopener noreferrer"
        >
          Open on YouTube
        </a>
      `;

    } else {

      // Direct video URL player.

      actionArea.innerHTML = `
        <video
          controls
          playsinline
          preload="metadata"
          src="${escapeHtml(videoUrl)}"
          style="width:100%;max-width:100%;border-radius:12px;"
        >
          Your browser does not support video playback.
        </video>

        <a
          class="btn btn-outline"
          style="margin-top:12px"
          href="${escapeHtml(videoUrl)}"
          target="_blank"
          rel="noopener noreferrer"
        >
          Open video link
        </a>

        <a
          class="btn btn-primary"
          style="margin-top:12px"
          href="${escapeHtml(videoUrl)}"
          download="${escapeHtml(
            (movie.title || "movie").replace(
              /[^a-z0-9-_]/gi,
              "_"
            )
          )}"
        >
          Download movie
        </a>

        <p class="fine-print">
          Download availability depends on the video hosting provider.
        </p>
      `;

      const video = actionArea.querySelector("video");

      video.addEventListener("error", () => {
        toast(
          "This video URL cannot play directly. Check that it is a direct video-file URL."
        );
      });
    }

  } catch (error) {
    console.error(error);

    toast(error.message || "Unable to play movie.");

  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Watch / Download";
    }
  }
}

/* 13. AUTHENTICATION */

function openAuth(mode = "login") {
  $("auth-title").textContent =
    mode === "login" ? "Sign in" : "Create account";

  $("auth-submit").textContent =
    mode === "login" ? "Sign in" : "Create account";

  $("name-field")?.classList.toggle(
    "hidden",
    mode === "login"
  );

  $("switch-copy").textContent =
    mode === "login" ? "New here?" : "Already registered?";

  $("switch-auth").textContent =
    mode === "login"
      ? "Create an account"
      : "Sign in";

  $("auth-form").dataset.mode = mode;

  hideNotice("auth-message");

  authDialog.showModal();
}

$("auth-open").addEventListener("click", () => {
  openAuth();
});

$("auth-close").addEventListener("click", () => {
  authDialog.close();
});

$("switch-auth").addEventListener("click", () => {
  openAuth(
    $("auth-form").dataset.mode === "login"
      ? "register"
      : "login"
  );
});

/* 14. LOGIN AND REGISTRATION */

$("auth-form").addEventListener("submit", async e => {
  e.preventDefault();

  if (!db) {
    return toast("Configure Supabase first.");
  }

  const form = new FormData(e.currentTarget);

  const email = form.get("email");
  const password = form.get("password");
  const mode = e.currentTarget.dataset.mode;

  try {

    if (mode === "register") {

      const { error } = await db.auth.signUp({
        email,
        password,

        options: {
          data: {
            full_name: form.get("full_name") || ""
          }
        }
      });

      if (error) throw error;

      notice(
        "auth-message",
        "Account created. If email confirmation is enabled, verify your email before signing in."
      );

    } else {

      const { error } = await db.auth.signInWithPassword({
        email,
        password
      });

      if (error) throw error;

      authDialog.close();

      e.currentTarget.reset();

      await refreshSession();

      toast("Signed in successfully.");
    }

  } catch (err) {

    notice(
      "auth-message",
      err.message || "Authentication failed.",
      true
    );

  }
});

/* 15. LOG OUT */

$("logout-btn").addEventListener("click", async () => {
  if (!db) return;

  const { error } = await db.auth.signOut();

  if (error) {
    toast(error.message);
    return;
  }

  await refreshSession();

  toast("You have signed out.");
});

/* 16. PAYMENT PACKAGE SELECTION */

document.querySelectorAll(".plan-select").forEach(btn => {

  btn.addEventListener("click", () => {

    if (!currentUser) {
      openAuth();

      toast("Sign in before choosing a package.");

      return;
    }

    currentPlan = plans[btn.dataset.plan];

    if (!currentPlan) {
      toast("Invalid package selected.");
      return;
    }

    $("selected-plan").textContent =
      `${currentPlan.name} — UGX ${currentPlan.amount.toLocaleString()}`;

    hideNotice("payment-message");

    paymentDialog.showModal();

  });

});

/* 17. PAYMENT DIALOG */

$("payment-close").addEventListener("click", () => {
  paymentDialog.close();
});

/* 18. REQUEST PAYMENT */

$("payment-form").addEventListener("submit", async e => {
  e.preventDefault();

  if (!currentUser) {
    return openAuth();
  }

  const form = new FormData(e.currentTarget);
  const button = e.currentTarget.querySelector("button");

  try {

    const phone = normalizeUgPhone(
      String(form.get("phone") || "")
    );

    button.disabled = true;
    button.textContent = "Sending request...";

    const planId = Object.keys(plans).find(
      key => plans[key] === currentPlan
    );

    if (!planId) {
      throw new Error("Please select a valid package.");
    }

    const { data, error } = await db.functions.invoke(
      "create-payment",
      {
        body: {
          plan_id: planId,
          provider_code: form.get("provider"),
          phone
        }
      }
    );

    if (error) throw error;

    notice(
      "payment-message",
      data?.message ||
      "Payment request sent. Approve the prompt on your phone. Access activates after payment confirmation."
    );

  } catch (err) {

    notice(
      "payment-message",
      err.message || "Payment request failed.",
      true
    );

  } finally {

    button.disabled = false;
    button.textContent = "Request payment";

  }
});

/* 19. MOVIE SEARCH */

$("movie-search").addEventListener(
  "input",
  renderMovies
);

$("movie-close").addEventListener(
  "click",
  () => movieDialog.close()
);

/* 20. ADMIN - ADD MOVIE USING VIDEO URL */

$("movie-form").addEventListener("submit", async e => {

  e.preventDefault();

  if (!isAdmin || !currentUser) {
    return toast("Admin access required.");
  }

  const form = e.currentTarget;
  const fd = new FormData(form);

  const title = String(fd.get("title") || "").trim();

  const genre = String(fd.get("genre") || "").trim();

  const description = String(
    fd.get("description") || ""
  ).trim();

  const posterUrl = String(
    fd.get("poster_url") || ""
  ).trim();

  const videoUrl = String(
    fd.get("video_url") || ""
  ).trim();

  try {

    if (!title) {
      throw new Error("Enter the movie title.");
    }

    if (!videoUrl) {
      throw new Error("Please enter a movie video URL.");
    }

    if (!isValidHttpUrl(videoUrl)) {
      throw new Error("Enter a valid HTTP or HTTPS video URL.");
    }

    if (
      posterUrl &&
      !isValidHttpUrl(posterUrl)
    ) {
      throw new Error("Enter a valid poster image URL.");
    }

    notice(
      "admin-message",
      "Saving movie..."
    );

    const { error } = await db
      .from("movies")
      .insert({
        title: title,
        genre: genre || null,
        description: description || null,
        poster_url: posterUrl || null,
        video_url: videoUrl,
        is_published: true
      });

    if (error) throw error;

    form.reset();

    notice(
      "admin-message",
      "Movie saved and published successfully!"
    );

    await loadMovies();

  } catch (err) {

    console.error("Movie save error:", err);

    notice(
      "admin-message",
      err.message || "Could not save movie.",
      true
    );

  }

});

/* 21. CURRENT YEAR */

if ($("year")) {
  $("year").textContent = new Date().getFullYear();
}

/* 22. SUPABASE AUTH SESSION LISTENER */

if (db) {

  db.auth.onAuthStateChange(() => {
    setTimeout(() => {
      refreshSession();
    }, 0);
  });

}

async function canWatchMovie() {

    const {
        data: { user },
        error
    } = await supabase.auth.getUser();

    if (error || !user) {
        return false;
    }

    const { data: profile, error: profileError } =
        await supabase
            .from("profiles")
            .select("role")
            .eq("id", user.id)
            .single();

    if (profileError || !profile) {
        return false;
    }

    // Admin watches for free
    if (profile.role === "admin") {
        return true;
    }

    // Normal users must have an active subscription
    return await checkActiveSubscription(user.id);
}
/* 23. START APPLICATION */

refreshSession();

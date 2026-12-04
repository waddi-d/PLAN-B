
/* =========================================================
   CINEMAVAULT - COMPLETE MAIN APPLICATION SCRIPT
   Supabase Authentication
   Admin Free Streaming & Downloads
   Paid User Subscriptions
   Movie Management
   Mobile Money Payments
========================================================= */


/* 1. SUPABASE CONFIGURATION */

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
let currentPlanId = null;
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
  $(id)?.classList.add("hidden");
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

function getYouTubeId(value) {
  try {
    const parsed = new URL(value);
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

      if (["embed", "shorts", "live"].includes(parts[1])) {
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


/* 7. ADMINISTRATOR ACCESS */

async function checkAdminStatus() {
  if (!currentUser || !db) {
    isAdmin = false;
    return false;
  }

  const { data: profile, error } = await db
    .from("profiles")
    .select("is_admin")
    .eq("id", currentUser.id)
    .maybeSingle();

  if (error) {
    console.error("Administrator verification failed:", error);
    isAdmin = false;
    return false;
  }

  isAdmin = profile?.is_admin === true;

  return isAdmin;
}


/* 8. SUBSCRIPTION ACCESS */

async function refreshAccess() {
  if (!currentUser || !db) {
    hasAccess = false;
    return;
  }

  // Administrators receive free access.
  if (isAdmin) {
    hasAccess = true;

    if ($("access-status")) {
      $("access-status").textContent =
        "Administrator access — Free streaming and downloads";

      $("access-status").classList.add("active");
    }

    return;
  }

  // Normal users need an active subscription.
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

  if (error) {
    console.error("Subscription check failed:", error);
  }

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


/* 9. USER SESSION */

async function refreshSession() {
  if (!db) {
    toast("Configure your Supabase URL and anon key first.");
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
    await checkAdminStatus();

    await refreshAccess();

    $("admin-section")?.classList.toggle(
      "hidden",
      !isAdmin
    );

    await loadMovies();

    if (isAdmin) {
      toast("Administrator account detected. Free access enabled.");
    }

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


/* 10. LOAD MOVIES FROM SUPABASE */

async function loadMovies() {
  if (!db) return;

  const { data, error } = await db
    .from("movies")
    .select(`
      id,
      title,
      genre,
      description,
      poster_url,
      created_at
    `)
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


/* 11. DISPLAY MOVIES */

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
    <article
      class="movie-card"
      data-id="${escapeHtml(m.id)}"
    >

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


/* 12. OPEN MOVIE DETAILS */

async function openMovie(id) {
  const movie = movies.find(
    m => String(m.id) === String(id)
  );

  if (!movie) return;

  if (!currentUser) {
    openAuth();
    return;
  }

  // Refresh permissions before displaying movie actions.
  await refreshAccess();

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
              ? `
                <button
                  id="play-movie"
                  class="btn btn-primary"
                >
                  Watch / Download
                </button>
              `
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

  movieDialog?.showModal();

  $("play-movie")?.addEventListener("click", () => {
    playMovie(movie);
  });

  $("movie-plans")?.addEventListener("click", () => {
    movieDialog?.close();
  });
}


/* 13. SECURE MOVIE URL REQUEST */

async function getAuthorizedMovieUrl(movieId, download = false) {
  if (!db || !currentUser) {
    throw new Error("Please sign in first.");
  }

  const { data, error } = await db.functions.invoke(
    "get-movie-url",
    {
      body: {
        movie_id: String(movieId),
        download: download === true
      }
    }
  );

  if (error) {
    throw new Error(
      data?.error || error.message || "Movie authorization failed."
    );
  }

  if (!data?.url) {
    throw new Error(data?.error || "Movie URL unavailable.");
  }

  return data.url;
}


/* 14. PLAY MOVIE */

async function playMovie(movie) {
  const button = $("play-movie");
  const actionArea = $("movie-action-area");

  if (!currentUser) {
    openAuth();
    return;
  }

  if (!hasAccess) {
    toast("An active subscription is required.");
    return;
  }

  if (!db || !actionArea) return;

  try {
    if (button) {
      button.disabled = true;
      button.textContent = "Loading movie...";
    }

    // The Edge Function checks admin or subscription access.
    const videoUrl = await getAuthorizedMovieUrl(
      movie.id,
      false
    );

    const youtubeId = getYouTubeId(videoUrl);

    if (youtubeId) {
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
          Downloading is not available through CinemaVault.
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

        <button
          type="button"
          id="download-movie"
          class="btn btn-primary"
          style="margin-top:12px"
        >
          Download movie
        </button>

        <p class="fine-print">
          Download availability depends on the video hosting provider.
        </p>
      `;

      const downloadButton = $("download-movie");

      downloadButton?.addEventListener("click", async () => {
        try {
          downloadButton.disabled = true;
          downloadButton.textContent = "Preparing download...";

          // Request a separate download authorization.
          const downloadUrl = await getAuthorizedMovieUrl(
            movie.id,
            true
          );

          const link = document.createElement("a");

          link.href = downloadUrl;

          link.download =
            (movie.title || "movie").replace(
              /[^a-z0-9-_]/gi,
              "_"
            ) + ".mp4";

          link.target = "_blank";
          link.rel = "noopener noreferrer";

          document.body.appendChild(link);
          link.click();
          link.remove();

        } catch (error) {
          console.error("Download error:", error);

          toast(error.message || "Download failed.");

        } finally {
          downloadButton.disabled = false;
          downloadButton.textContent = "Download movie";
        }
      });

      const video = actionArea.querySelector("video");

      video?.addEventListener("error", () => {
        toast(
          "This video cannot play directly. Check its video URL."
        );
      });
    }

  } catch (error) {
    console.error("Movie playback error:", error);

    toast(error.message || "Unable to play movie.");

  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Watch / Download";
    }
  }
}


/* 15. AUTHENTICATION DIALOG */

function openAuth(mode = "login") {
  if (!authDialog) return;

  $("auth-title").textContent =
    mode === "login" ? "Sign in" : "Create account";

  $("auth-submit").textContent =
    mode === "login" ? "Sign in" : "Create account";

  $("name-field")?.classList.toggle(
    "hidden",
    mode === "login"
  );

  if ($("switch-copy")) {
    $("switch-copy").textContent =
      mode === "login" ? "New here?" : "Already registered?";
  }

  $("switch-auth").textContent =
    mode === "login"
      ? "Create an account"
      : "Sign in";

  $("auth-form").dataset.mode = mode;

  hideNotice("auth-message");

  authDialog.showModal();
}


/* 16. AUTHENTICATION BUTTONS */

$("auth-open")?.addEventListener("click", () => {
  openAuth();
});

$("auth-close")?.addEventListener("click", () => {
  authDialog?.close();
});

$("switch-auth")?.addEventListener("click", () => {
  openAuth(
    $("auth-form").dataset.mode === "login"
      ? "register"
      : "login"
  );
});


/* 17. LOGIN AND REGISTRATION */

$("auth-form")?.addEventListener("submit", async e => {
  e.preventDefault();

  if (!db) {
    toast("Configure Supabase first.");
    return;
  }

  const form = new FormData(e.currentTarget);

  const email = String(form.get("email") || "").trim();
  const password = String(form.get("password") || "");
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

      authDialog?.close();

      e.currentTarget.reset();

      await refreshSession();

      toast("Signed in successfully.");
    }

  } catch (err) {
    console.error(err);

    notice(
      "auth-message",
      err.message || "Authentication failed.",
      true
    );
  }
});


/* 18. LOG OUT */

$("logout-btn")?.addEventListener("click", async () => {
  if (!db) return;

  const { error } = await db.auth.signOut();

  if (error) {
    toast(error.message);
    return;
  }

  await refreshSession();

  toast("You have signed out.");
});


/* 19. PAYMENT PACKAGE SELECTION */

document.querySelectorAll(".plan-select").forEach(btn => {

  btn.addEventListener("click", () => {

    if (!currentUser) {
      openAuth();
      toast("Sign in before choosing a package.");
      return;
    }

    if (isAdmin) {
      toast("Your administrator account already has free access.");
      return;
    }

    currentPlanId = btn.dataset.plan;
    currentPlan = plans[currentPlanId];

    if (!currentPlan) {
      toast("Invalid package selected.");
      return;
    }

    $("selected-plan").textContent =
      `${currentPlan.name} — UGX ${currentPlan.amount.toLocaleString()}`;

    hideNotice("payment-message");

    paymentDialog?.showModal();
  });

});


/* 20. PAYMENT DIALOG */

$("payment-close")?.addEventListener("click", () => {
  paymentDialog?.close();
});


/* 21. REQUEST MOBILE MONEY PAYMENT */

$("payment-form")?.addEventListener("submit", async e => {
  e.preventDefault();

  if (!currentUser) {
    openAuth();
    return;
  }

  if (isAdmin) {
    toast("Administrators do not need to pay.");
    paymentDialog?.close();
    return;
  }

  const form = new FormData(e.currentTarget);
  const button = e.currentTarget.querySelector("button");

  try {
    const phone = normalizeUgPhone(
      String(form.get("phone") || "")
    );

    if (!currentPlanId || !plans[currentPlanId]) {
      throw new Error("Please select a valid package.");
    }

    button.disabled = true;
    button.textContent = "Sending request...";

    const { data, error } = await db.functions.invoke(
      "create-payment",
      {
        body: {
          plan_id: currentPlanId,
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
    console.error("Payment error:", err);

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


/* 22. MOVIE SEARCH */

$("movie-search")?.addEventListener(
  "input",
  renderMovies
);

$("movie-close")?.addEventListener(
  "click",
  () => movieDialog?.close()
);


/* 23. ADMIN ADD MOVIE */
const movieForm = $("movie-form");

if (movieForm) {
  movieForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    if (!db || !currentUser || !isAdmin) {
      toast("Only administrators can add movies.", "error");
      return;
    }

    const formData = new FormData(movieForm);

    const movie = {
      title: String(formData.get("title") || "").trim(),
      genre: String(formData.get("genre") || "").trim(),
      description: String(formData.get("description") || "").trim(),
      poster_url: String(formData.get("poster_url") || "").trim(),
      video_url: String(formData.get("video_url") || "").trim(),
      is_published: true
    };

    if (!movie.title || !movie.video_url) {
      toast("Enter the movie title and video URL.", "error");
      return;
    }

    if (!isValidHttpUrl(movie.video_url)) {
      toast("Enter a valid video URL.", "error");
      return;
    }

    const message = $("admin-message");

    try {
      if (message) message.textContent = "Saving movie...";

      const { error } = await db
        .from("movies")
        .insert(movie);

      if (error) throw error;

      movieForm.reset();

      if (message) message.textContent = "Movie added successfully.";

      toast("Movie added successfully.", "success");

      await loadMovies();

    } catch (error) {
      console.error("Add movie error:", error);

      if (message) {
        message.textContent = error.message || "Could not add movie.";
      }

      toast(error.message || "Could not add movie.", "error");
    }
  });
}

/* 24. CURRENT YEAR */
if ($("year")) {
  $("year").textContent = new Date().getFullYear();
}

/* 25. SUPABASE AUTH SESSION LISTENER */
if (db) {
  db.auth.onAuthStateChange((event, session) => {
    setTimeout(() => {
      refreshSession();
    }, 0);
  });
}

/* 26. START CINEMAVAULT */
if (db) {
  refreshSession();
} else {
  console.error(
    "CinemaVault: Add your Supabase URL and anon key."
  );
}

/* =====================================================
   WADDI PRO CINEMA
   COMPLETE APP.JS
   Supabase + Pesapal + Movie Genres + Subscriptions
===================================================== */


/* 1. SUPABASE CONFIGURATION */

// Keep your existing Supabase values here.
const SUPABASE_URL = "https://gpbqnhkajuftlktttrwe.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_trDZoqscL-PiZYFc8zQVKw_IY_800at";

const sbReady =
  SUPABASE_URL.startsWith("https://") &&
  !SUPABASE_URL.includes("YOUR_") &&
  !SUPABASE_ANON_KEY.includes("YOUR_");

const db = sbReady && window.supabase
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


/* 3. MOVIE GENRES */

const MOVIE_GENRES = [
  "Action",
  "Adventure",
  "Comedy",
  "Drama",
  "Horror",
  "Romance",
  "Sci-Fi",
  "Thriller",
  "Animation",
  "Documentary",
  "Other"
];

let selectedGenre = "All";

function normalizeGenre(value) {
  const genre = String(value || "")
    .trim()
    .toLowerCase();

  const aliases = {
    "science fiction": "Sci-Fi",
    "sci fi": "Sci-Fi",
    "sci-fi": "Sci-Fi",
    "romantic": "Romance",
    "cartoon": "Animation",
    "documentaries": "Documentary"
  };

  if (aliases[genre]) {
    return aliases[genre];
  }

  const match = MOVIE_GENRES.find(
    item => item.toLowerCase() === genre
  );

  return match || "Other";
}


/* 4. NOTIFICATIONS */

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
    el.classList.remove("error");
  }
}


/* 5. HTML SECURITY */

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}


/* 6. VIDEO URL HELPERS */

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


/* 7. GENRE FILTER AND ADMIN DROPDOWN */

function setupGenreSystem() {
  const grid = $("movie-grid");

  if (grid && !$("genre-filters")) {
    const filterContainer = document.createElement("div");

    filterContainer.id = "genre-filters";
    filterContainer.className = "genre-filters";

    filterContainer.innerHTML = `
      <button
        type="button"
        class="genre-btn active"
        data-genre="All"
      >
        All
      </button>

      ${MOVIE_GENRES.map(genre => `
        <button
          type="button"
          class="genre-btn"
          data-genre="${escapeHtml(genre)}"
        >
          ${escapeHtml(genre)}
        </button>
      `).join("")}
    `;

    grid.insertAdjacentElement(
      "beforebegin",
      filterContainer
    );

    filterContainer.addEventListener("click", event => {
      const button = event.target.closest(".genre-btn");

      if (!button) return;

      selectedGenre = button.dataset.genre;

      filterContainer
        .querySelectorAll(".genre-btn")
        .forEach(btn => {
          btn.classList.toggle(
            "active",
            btn === button
          );
        });

      renderMovies();
    });
  }

  const genreField = document.querySelector(
    '#movie-form [name="genre"]'
  );

  if (genreField && genreField.tagName !== "SELECT") {
    const select = document.createElement("select");

    select.name = "genre";
    select.id = genreField.id || "movie-genre";
    select.required = true;

    select.innerHTML = `
      <option value="">Choose movie genre</option>

      ${MOVIE_GENRES.map(genre => `
        <option value="${escapeHtml(genre)}">
          ${escapeHtml(genre)}
        </option>
      `).join("")}
    `;

    genreField.replaceWith(select);

  } else if (genreField) {
    genreField.innerHTML = `
      <option value="">Choose movie genre</option>

      ${MOVIE_GENRES.map(genre => `
        <option value="${escapeHtml(genre)}">
          ${escapeHtml(genre)}
        </option>
      `).join("")}
    `;
  }
}


/* 8. USER SESSION */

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
    console.error("Session error:", error);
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


/* 9. SUBSCRIPTION ACCESS */

async function refreshAccess() {
  if (!currentUser || !db) {
    hasAccess = false;
    return;
  }

  if (isAdmin) {
    hasAccess = true;

    if ($("access-status")) {
      $("access-status").textContent =
        "Administrator — unlimited access";

      $("access-status").classList.add("active");
    }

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


/* 10. LOAD MOVIES FROM SUPABASE */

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


/* 11. DISPLAY AND FILTER MOVIES */

function renderMovies() {
  const grid = $("movie-grid");

  if (!grid) return;

  const query = ($("movie-search")?.value || "")
    .toLowerCase()
    .trim();

  const list = movies.filter(movie => {
    const title = String(movie.title || "").toLowerCase();
    const genre = String(movie.genre || "").toLowerCase();
    const description = String(
      movie.description || ""
    ).toLowerCase();

    const matchesSearch =
      title.includes(query) ||
      genre.includes(query) ||
      description.includes(query);

    const movieGenre = normalizeGenre(movie.genre);

    const matchesGenre =
      selectedGenre === "All" ||
      movieGenre === selectedGenre;

    return matchesSearch && matchesGenre;
  });

  if (!currentUser) {
    grid.innerHTML = `
      <div class="empty-state">
        Please sign in to browse movies.
      </div>
    `;

    return;
  }

  if (!list.length) {
    grid.innerHTML = `
      <div class="empty-state">
        No movies found in this category.
      </div>
    `;

    return;
  }

  grid.innerHTML = list.map(movie => `
    <article
      class="movie-card"
      data-id="${escapeHtml(movie.id)}"
    >

      <div class="movie-poster">

        ${movie.poster_url
          ? `
            <img
              src="${escapeHtml(movie.poster_url)}"
              alt="${escapeHtml(movie.title)} poster"
              loading="lazy"
              onerror="this.remove()"
            >
          `
          : `
            <div class="movie-placeholder">
              WADDI
            </div>
          `
        }

      </div>

      <h3>${escapeHtml(movie.title)}</h3>

      <p class="movie-genre">
        ${escapeHtml(normalizeGenre(movie.genre))}
      </p>

    </article>
  `).join("");

  grid.querySelectorAll(".movie-card").forEach(card => {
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

  const canWatch = isAdmin || hasAccess;

  $("movie-detail").innerHTML = `
    <div class="movie-detail">

      ${
        movie.poster_url
          ? `<img
              src="${escapeHtml(movie.poster_url)}"
              alt="${escapeHtml(movie.title)}"
            >`
          : '<div class="movie-poster movie-placeholder">WADDI</div>'
      }

      <div>

        <span class="eyebrow">
          ${escapeHtml(normalizeGenre(movie.genre))}
        </span>

        <h2>${escapeHtml(movie.title)}</h2>

        <p>
          ${escapeHtml(
            movie.description || "No description available."
          )}
        </p>

        <div id="movie-action-area">

          ${
            canWatch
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


/* 13. PLAY MOVIE */

async function playMovie(movie) {
  const button = $("play-movie");

  if (!(isAdmin || hasAccess)) {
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


/* 14. AUTHENTICATION */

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


/* 15. LOGIN AND REGISTRATION */

$("auth-form")?.addEventListener("submit", async e => {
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


/* 16. LOG OUT */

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


/* 17. PAYMENT PACKAGE SELECTION */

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

    paymentDialog?.showModal();

  });

});


/* 18. PAYMENT DIALOG */

$("payment-close")?.addEventListener("click", () => {
  paymentDialog?.close();
});


/* 19. INTESAPAY PAYMENT CHECKOUT */

const intesaPayButton = $("pesapal-pay-btn");

if (intesaPayButton) {

  intesaPayButton.textContent = "Continue to Payment";

  intesaPayButton.addEventListener("click", async () => {

    if (!currentUser) {
      openAuth();
      return;
    }

    if (!db) {
      return notice(
        "payment-message",
        "Supabase is not configured.",
        true
      );
    }

    const planId = Object.keys(plans).find(
      key => plans[key] === currentPlan
    );

    if (!planId) {
      return notice(
        "payment-message",
        "Select a valid subscription package.",
        true
      );
    }

    const phone = $("payment-phone")?.value.trim();

    if (!phone) {
      return notice(
        "payment-message",
        "Enter your Mobile Money phone number.",
        true
      );
    }

    try {

      intesaPayButton.disabled = true;
      intesaPayButton.textContent = "Starting payment...";

      const { data, error } = await db.functions.invoke(
        "create-intesapay-payment",
        {
          body: {
            plan_id: planId,
            phone_number: phone
          }
        }
      );

      if (error) throw error;

      if (!data?.success || !data?.reference) {
        throw new Error(
          data?.error || "Payment request failed."
        );
      }

      notice(
        "payment-message",
        "Payment request created. Follow the Mobile Money payment instructions."
      );

      currentPaymentReference = data.reference;

    } catch (err) {

      console.error("IntesaPay error:", err);

      notice(
        "payment-message",
        err.message || "Unable to start payment.",
        true
      );

    } finally {

      intesaPayButton.disabled = false;
      intesaPayButton.textContent = "Continue to Payment";

    }

  });

}


/* 20. MOVIE SEARCH AND DIALOG */

$("movie-search")?.addEventListener(
  "input",
  renderMovies
);

$("movie-close")?.addEventListener(
  "click",
  () => movieDialog?.close()
);


/* 21. ADMIN - ADD MOVIE */

$("movie-form")?.addEventListener("submit", async e => {

  e.preventDefault();

  if (!isAdmin || !currentUser) {
    return toast("Admin access required.");
  }

  if (!db) {
    return toast("Supabase is not configured.");
  }

  const form = e.currentTarget;
  const fd = new FormData(form);

  const title = String(fd.get("title") || "").trim();

  const genre = normalizeGenre(
    fd.get("genre")
  );

  const description = String(
    fd.get("description") || ""
  ).trim();

  const posterUrl = String(
    fd.get("poster_url") || ""
  ).trim();

  const videoUrl = String(
    fd.get("video_url") || ""
  )
.trim();

  try {

    if (!title) {
      throw new Error("Enter the movie title.");
    }

    if (!fd.get("genre")) {
      throw new Error("Choose a movie genre.");
    }

    if (!videoUrl) {
      throw new Error("Please enter a movie video URL.");
    }

    if (!isValidHttpUrl(videoUrl)) {
      throw new Error(
        "Enter a valid HTTP or HTTPS video URL."
      );
    }

    if (posterUrl && !isValidHttpUrl(posterUrl)) {
      throw new Error(
        "Enter a valid poster image URL."
      );
    }

    notice("admin-message", "Saving movie...");

    const { error } = await db
      .from("movies")
      .insert({
        title,
        genre,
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


/* 22. ADMIN MOVIE ACCESS CHECK */

async function canWatchMovie() {

  if (!currentUser || !db) {
    return false;
  }

  if (isAdmin) {
    return true;
  }

  await refreshAccess();

  return hasAccess;
}


/* 23. PAYMENT RETURN HANDLING */

async function handlePaymentReturn() {

  const params = new URLSearchParams(
    window.location.search
  );

  const trackingId = params.get("OrderTrackingId");
  const paymentReturn = params.get("payment");

  if (!trackingId && paymentReturn !== "return") {
    return;
  }

  if (!currentUser || !db) {
    toast("Sign in to check your payment status.");
    return;
  }

  if (trackingId) {

    try {

      toast("Checking your payment status...");

      const { data, error } = await db.functions.invoke(
        "pesapal-verify-payment",
        {
          body: {
            order_tracking_id: trackingId
          }
        }
      );

      if (error) throw error;

      if (data?.status === "completed") {

        await refreshAccess();

        toast(
          "Payment confirmed! Your package is active."
        );

      } else if (data?.status === "failed") {

        toast("Payment failed. Please try again.");

      } else {

        toast(
          "Payment is still being processed. Check again shortly."
        );

      }

    } catch (err) {

      console.error(
        "Payment verification error:",
        err
      );

      toast(
        "Could not verify payment yet. Please try again."
      );

    }

  } else {

    toast(
      "Payment return received. Your payment is awaiting confirmation."
    );

  }

  window.history.replaceState(
    {},
    document.title,
    window.location.pathname
  );
}


/* 24. CURRENT YEAR */

if ($("year")) {
  $("year").textContent = new Date().getFullYear();
}


/* 25. SUPABASE AUTH SESSION LISTENER */

if (db) {

  db.auth.onAuthStateChange(() => {

    setTimeout(async () => {

      await refreshSession();

      await handlePaymentReturn();

    }, 0);

  });

}


/* 26. START APPLICATION */

async function startApp() {

  setupGenreSystem();

  await refreshSession();

  await handlePaymentReturn();

}

startApp();


/* ============================================
   WADDI PRO CINEMA
   COMPLETE APPLICATION JAVASCRIPT
   FULL-SCREEN MOVIE DETAILS UPDATE
============================================ */


/* ============================================
   1. SUPABASE CONNECTION
============================================ */

// These values must be defined before this file,
// either in config.js or above this section.

const SUPABASE_URL = "https://gpbqnhkajuftlktttrwe.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_trDZoqscL-PiZYFc8zQVKw_IY_800at";&&
  SUPABASE_URL.startsWith("https://") &&
  !SUPABASE_URL.includes("YOUR_") &&
  !SUPABASE_ANON_KEY.includes("YOUR_");

const db = sbReady && window.supabase
  ? window.supabase.createClient(
      SUPABASE_URL,
      SUPABASE_ANON_KEY
    )
  : null;


/* ============================================
   2. GENERAL VARIABLES
============================================ */

const $ = id => document.getElementById(id);

const authDialog = $("auth-dialog");
const paymentDialog = $("payment-dialog");
const movieDialog = $("movie-dialog");

let currentUser = null;
let isAdmin = false;
let currentPlan = null;
let currentPaymentReference = null;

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


/* ============================================
   3. MOVIE GENRES
============================================ */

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


/* ============================================
   4. NOTIFICATIONS
============================================ */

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


/* ============================================
   5. HTML SECURITY
============================================ */

function escapeHtml(value = "") {

  return String(value).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));

}


/* ============================================
   6. VIDEO URL HELPERS
============================================ */

function getYouTubeId(url) {

  try {

    const parsed = new URL(url);

    const host = parsed.hostname.replace(
      /^www\./,
      ""
    );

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


/* ============================================
   7. GENRE FILTER AND ADMIN DROPDOWN
============================================ */

function setupGenreSystem() {

  const grid = $("movie-grid");

  if (grid && !$("genre-filters")) {

    const filterContainer =
      document.createElement("div");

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

    filterContainer.addEventListener(
      "click",
      event => {

        const button = event.target.closest(
          ".genre-btn"
        );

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

      }
    );

  }


  const genreField = document.querySelector(
    '#movie-form [name="genre"]'
  );

  if (
    genreField &&
    genreField.tagName !== "SELECT"
  ) {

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


/* ============================================
   8. USER SESSION
============================================ */

async function refreshSession() {

  if (!db) {

    toast(
      "Configure your Supabase URL and anon key first."
    );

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

    const {
      data: profile,
      error: profileError
    } = await db
      .from("profiles")
      .select("is_admin")
      .eq("id", currentUser.id)
      .maybeSingle();

    if (profileError) {
      console.error(
        "Profile error:",
        profileError
      );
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


/* ============================================
   9. SUBSCRIPTION ACCESS
============================================ */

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


/* ============================================
   10. LOAD MOVIES FROM SUPABASE
============================================ */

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

    console.error(
      "Movie loading error:",
      error
    );

    if ($("movie-grid")) {

      $("movie-grid").innerHTML = `
        <div class="empty-state">
          Could not load movies.
          Check your Supabase setup.
        </div>
      `;

    }

    return;
  }

  movies = data || [];

  renderMovies();

}


/* ============================================
   11. DISPLAY AND FILTER MOVIES
============================================ */

function renderMovies() {

  const grid = $("movie-grid");

  if (!grid) return;

  const query = (
    $("movie-search")?.value || ""
  ).toLowerCase().trim();


  const list = movies.filter(movie => {

    const title = String(
      movie.title || ""
    ).toLowerCase();

    const genre = String(
      movie.genre || ""
    ).toLowerCase();

    const description = String(
      movie.description || ""
    ).toLowerCase();

    const matchesSearch =
      title.includes(query) ||
      genre.includes(query) ||
      description.includes(query);

    const movieGenre = normalizeGenre(
      movie.genre
    );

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

        ${
          movie.poster_url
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

      <h3>
        ${escapeHtml(movie.title)}
      </h3>

      <p class="movie-genre">
        ${escapeHtml(
          normalizeGenre(movie.genre)
        )}
      </p>

    </article>

  `).join("");


  grid.querySelectorAll(".movie-card")
    .forEach(card => {

      card.addEventListener("click", () => {

        openMovie(card.dataset.id);

      });

    });

}


/* ============================================
   12. MOVIE BOOKMARK SYSTEM
============================================ */

function getSavedMovies() {

  try {

    return JSON.parse(
      localStorage.getItem("waddi_bookmarks") || "[]"
    );

  } catch {

    return [];

  }

}


function isBookmarked(movieId) {

  return getSavedMovies().some(
    id => String(id) === String(movieId)
  );

}


function toggleBookmark(movieId) {

  let saved = getSavedMovies();

  if (isBookmarked(movieId)) {

    saved = saved.filter(
      id => String(id) !== String(movieId)
    );

    toast("Removed from bookmarks.");

  } else {

    saved.push(movieId);

    toast("Movie added to bookmarks.");

  }


  localStorage.setItem(
    "waddi_bookmarks",
    JSON.stringify(saved)
  );


  const button = $("bookmark-movie");

  if (button) {

    const active = isBookmarked(movieId);

    button.textContent = active
      ? "★ Saved"
      : "☆ Bookmark";

    button.classList.toggle(
      "saved",
      active
    );

  }

}


/* ============================================
   13. SHARE MOVIE
============================================ */

async function shareMovie(movie) {

  const shareData = {

    title: movie.title,

    text:
      `Watch ${movie.title} on WADDI PRO CINEMA.`,

    url: window.location.href

  };


  try {

    if (navigator.share) {

      await navigator.share(shareData);

    } else if (navigator.clipboard?.writeText) {

      await navigator.clipboard.writeText(
        `${shareData.text} ${shareData.url}`
      );

      toast("Movie link copied.");

    } else {

      toast(
        "Sharing is not supported on this browser."
      );

    }

  } catch (error) {

    if (error.name !== "AbortError") {

      toast("Unable to share this movie.");

    }

  }

}


/* ============================================
   14. OPEN FULL-SCREEN MOVIE DETAILS
============================================ */

async function openMovie(id) {

  const movie = movies.find(
    item => String(item.id) === String(id)
  );

  if (!movie) {

    toast("Movie not found.");

    return;
  }


  const canWatch = isAdmin || hasAccess;

  const poster = movie.poster_url

    ? `
      <img
        class="detail-poster-image"
        src="${escapeHtml(movie.poster_url)}"
        alt="${escapeHtml(movie.title)}"
        onerror="this.style.display='none'"
      >
    `

    : `
      <div class="detail-poster-placeholder">
        WADDI
      </div>
    `;


  const bookmarked = isBookmarked(movie.id);

  const videoUrl = String(
    movie.video_url || ""
  ).trim();

  const downloadable =
    videoUrl &&
    isValidHttpUrl(videoUrl) &&
    !getYouTubeId(videoUrl);


  $("movie-detail").innerHTML = `

    <div class="cinema-detail-page">

      <!-- MOVIE POSTER -->

      <div class="cinema-preview">

        ${poster}

        <div class="cinema-poster-overlay"></div>

        ${
          canWatch
            ? `
              <button
                type="button"
                id="play-movie"
                class="cinema-play-button"
                aria-label="Play movie"
              >
                ▶
              </button>
            `
            : `
              <div class="cinema-locked">
                <span>
                  SUBSCRIPTION REQUIRED
                </span>
              </div>
            `
        }

      </div>


      <!-- MOVIE INFORMATION -->

      <div class="cinema-information">

        <span class="cinema-genre">
          ${escapeHtml(
            normalizeGenre(movie.genre)
          )}
        </span>

        <h1 class="cinema-movie-title">
          ${escapeHtml(movie.title)}
        </h1>

        <p class="cinema-description">
          ${escapeHtml(
            movie.description ||
            "No description available."
          )}
        </p>


        <!-- MOVIE ACTIONS -->

        <div class="cinema-actions">

          ${
            canWatch
              ? `
                <button
                  type="button"
                  id="watch-movie"
                  class="cinema-watch-button"
                >
                  ▶ &nbsp; Watch Movie
                </button>
              `
              : `
                <a
                  href="#plans"
                  id="movie-plans"
                  class="cinema-watch-button"
                >
                  View Packages
                </a>
              `
          }


          ${
            canWatch && downloadable
              ? `
                <a
                  class="cinema-action-button"
                  href="${escapeHtml(videoUrl)}"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  ↓ Download
                </a>
              `
              : ""
          }


          <button
            type="button"
            id="share-movie"
            class="cinema-action-button"
          >
            ↗ Share
          </button>


          <button
            type="button"
            id="bookmark-movie"
            class="cinema-action-button ${
              bookmarked ? "saved" : ""
            }"
          >
            ${bookmarked ? "★ Saved" : "☆ Bookmark"}
          </button>

        </div>


        <!-- GENRE -->

        <div class="cinema-extra-info">

          <span>GENRE</span>

          <span class="cinema-tag">
            ${escapeHtml(
              normalizeGenre(movie.genre)
            )}
          </span>

        </div>


        ${
          !canWatch
            ? `
              <p class="cinema-access-message">
                Choose a subscription package to
                watch this movie.
              </p>
            `
            : ""
        }

      </div>


      <!-- VIDEO PLAYER -->

      <div
        id="movie-action-area"
        class="cinema-video-area"
      ></div>

    </div>

  `;


  movieDialog?.showModal();


  $("play-movie")?.addEventListener(
    "click",
    () => playMovie(movie)
  );


  $("watch-movie")?.addEventListener(
    "click",
    () => playMovie(movie)
  );


  $("share-movie")?.addEventListener(
    "click",
    () => shareMovie(movie)
  );


  $("bookmark-movie")?.addEventListener(
    "click",
    () => toggleBookmark(movie.id)
  );


  $("movie-plans")?.addEventListener(
    "click",
    () => movieDialog?.close()
  );

}


/* ============================================
   15. PLAY MOVIE
============================================ */

async function playMovie(movie) {

  if (!(isAdmin || hasAccess)) {

    toast(
      "An active subscription is required."
    );

    return;
  }


  const videoUrl = String(
    movie.video_url || ""
  ).trim();


  if (
    !videoUrl ||
    !isValidHttpUrl(videoUrl)
  ) {

    toast(
      "This movie has an invalid video URL."
    );

    return;
  }


  const actionArea = $("movie-action-area");

  if (!actionArea) return;


  actionArea.innerHTML = `
    <div class="cinema-loading">
      Loading movie...
    </div>
  `;


  try {

    const youtubeId = getYouTubeId(videoUrl);


    if (youtubeId) {

      actionArea.innerHTML = `

        <div class="cinema-player-heading">
          NOW PLAYING:
          ${escapeHtml(movie.title)}
        </div>

        <div class="movie-player cinema-player">

          <iframe
            src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtubeId)}?autoplay=1"
            title="${escapeHtml(movie.title)}"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowfullscreen
            referrerpolicy="strict-origin-when-cross-origin"
          ></iframe>

        </div>

        <a
          class="cinema-action-button"
          href="${escapeHtml(videoUrl)}"
          target="_blank"
          rel="noopener noreferrer"
        >
          Open on YouTube
        </a>

      `;

    } else {

         actionArea.innerHTML = `
      <div class="cinema-video-wrapper">
        <video
          class="cinema-video-player"
          controls
          autoplay
          playsinline
          controlsList="nodownload"
        >
          <source src="${escapeHtml(videoUrl)}">
          Your browser does not support HTML5 video.
        </video>
      </div>

      <a
        class="cinema-action-button"
        href="${escapeHtml(videoUrl)}"
        target="_blank"
        rel="noopener noreferrer"
      >
        Open video in new tab
      </a>
    `;
  }

  actionArea.scrollIntoView({
    behavior: "smooth",
    block: "center"
  });
}


/* =====================================
   10. CHECK MOVIE ACCESS
===================================== */

async function canWatchMovie() {
  if (!currentUser) {
    openAuth();
    return false;
  }

  await refreshAccess();

  if (!hasAccess) {
    if ($("payment-dialog")) {
      $("payment-dialog").showModal();
    }

    notice(
      "payment-message",
      "Choose a subscription plan to watch movies.",
      true
    );

    return false;
  }

  return true;
}


/* =====================================
   11. PAYMENT RETURN VERIFICATION
===================================== */

async function handlePaymentReturn() {
  const params = new URLSearchParams(window.location.search);

  const reference =
    params.get("OrderTrackingId") ||
    params.get("order_tracking_id") ||
    params.get("reference");

  if (!reference) return;

  if (!db) {
    console.error("Supabase is not configured.");
    return;
  }

  try {
    toast("Checking your payment...");

    const { data, error } = await db.functions.invoke(
      "pesapal-verify-payment",
      {
        body: {
          reference: reference,
          order_tracking_id: reference
        }
      }
    );

    if (error) throw error;

    if (data?.success) {
      toast("Payment verified successfully!");

      await refreshAccess();

      if (hasAccess) {
        toast("Your movie access is now active.");
      }
    } else {
      toast(
        data?.message || "Payment is still being verified."
      );
    }

  } catch (error) {
    console.error("Payment verification error:", error);

    toast(
      "Could not verify payment. Please contact support."
    );

  } finally {
    const cleanUrl =
      window.location.origin +
      window.location.pathname;

    window.history.replaceState({}, document.title, cleanUrl);
  }
}


/* =====================================
   12. DISPLAY CURRENT YEAR
===================================== */

const yearElement = $("year");

if (yearElement) {
  yearElement.textContent = new Date().getFullYear();
}


/* =====================================
   13. SUPABASE AUTH STATE LISTENER
===================================== */

if (db) {
  db.auth.onAuthStateChange(async (event, session) => {
    currentUser = session?.user || null;

    if (event === "SIGNED_IN") {
      await refreshSession();
      await refreshAccess();

      toast("Welcome back!");

    } else if (event === "SIGNED_OUT") {
      currentUser = null;
      isAdmin = false;
      hasAccess = false;

      updateAuthUI();
      updateAccessUI();
    }
  });
}


/* =====================================
   14. START APPLICATION
===================================== */

async function startApp() {
  try {
    if (!db) {
      console.error(
        "Supabase is not configured. Check SUPABASE_URL and SUPABASE_ANON_KEY."
      );

      toast("Website configuration error.");
      return;
    }

    setupGenreSystem();

    await refreshSession();

    await refreshAccess();

    await loadMovies();

    await handlePaymentReturn();

    updateAuthUI();

    updateAccessUI();

    console.log("WADDI PRO Cinema started successfully.");

  } catch (error) {
    console.error("Application startup error:", error);

    toast("Something went wrong while loading the website.");
  }
}


/* =====================================
   15. RUN APPLICATION
===================================== */

document.addEventListener("DOMContentLoaded", () => {
  startApp();
});
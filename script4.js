
/* =====================================================
   WADDI PRO CINEMA
   APP3.JS — COMPLETE APPLICATION
   ===================================================== */


/* =====================================================
   SECTION 1: SUPABASE CONFIGURATION
   ===================================================== */



  const SUPABASE_URL = "https://gpbqnhkajuftlktttrwe.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_trDZoqscL-PiZYFc8zQVKw_IY_800at";

const sbReady =
  SUPABASE_URL.startsWith("https://") &&
  !SUPABASE_URL.includes("YOUR_") &&
  !SUPABASE_ANON_KEY.includes("YOUR_");

const db = sbReady && window.supabase
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;


/* =====================================================
   SECTION 2: GENERAL VARIABLES
   ===================================================== */

const $ = (id) => document.getElementById(id);

const authDialog = $("auth-dialog");
const paymentDialog = $("payment-dialog");
const movieDialog = $("movie-dialog");

let currentUser = null;
let isAdmin = false;
let currentPlan = null;
let movies = [];
let hasAccess = false;
let posterPreviewUrl = null;
let currentPaymentReference = null;

const POSTER_BUCKET = "movie-posters";
const MAX_POSTER_SIZE = 5 * 1024 * 1024;


/* =====================================================
   SECTION 3: SUBSCRIPTION PACKAGES
   ===================================================== */

const plans = {
  two_days: { name: "2 Days", amount: 1000, duration: 2 },
  three_days: { name: "3 Days", amount: 1500, duration: 3 },
  one_week: { name: "1 Week", amount: 3000, duration: 7 }
};

/* =========================================
   VIEW PACKAGES BUTTON
========================================= */

const viewPackagesBtn = document.getElementById("view-packages-btn");
const plansSection = document.getElementById("plans");

if (viewPackagesBtn && plansSection) {

  viewPackagesBtn.addEventListener("click", () => {

    plansSection.hidden = false;

    plansSection.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });

  });

}
/* =====================================================
   SECTION 4: MOVIE GENRES
   ===================================================== */

const MOVIE_GENRES = [
  "Action", "Adventure",
  "Romance", "Sci-Fi",
  "Series", "Other"
];

let selectedGenre = "All";

function normalizeGenre(value) {
  const genre = String(value || "").trim().toLowerCase();

  const aliases = {
    "science fiction": "Sci-Fi",
    "sci fi": "Sci-Fi",
    "sci-fi": "Sci-Fi",
    "romantic": "Romance",
    
  };

  if (aliases[genre]) return aliases[genre];

  return MOVIE_GENRES.find(
    item => item.toLowerCase() === genre
  ) || "Other";
}


/* =====================================================
   SECTION 5: GENERAL HELPER FUNCTIONS
   ===================================================== */

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function toast(message) {
  const el = $("toast");
  if (!el) return;

  el.textContent = message;
  el.classList.add("show");

  setTimeout(() => el.classList.remove("show"), 3000);
}

function notice(id, message, error = false) {
  const el = $(id);
  if (!el) return;

  el.textContent = message;
  el.classList.remove("hidden", "error");

  if (error) el.classList.add("error");
}

function hideNotice(id) {
  const el = $(id);
  if (el) el.classList.add("hidden");
}

function getYouTubeId(value) {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.replace(/^www\./, "");

    if (host === "youtu.be") {
      return parsed.pathname.split("/")[1] || null;
    }

    if (
      ["youtube.com", "m.youtube.com", "youtube-nocookie.com"]
        .includes(host)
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


/* =====================================================
   SECTION 6: GENRE FILTER SYSTEM
   ===================================================== */

function setupGenreSystem() {
  const grid = $("movie-grid");

  if (grid && !$("genre-filters")) {
    const container = document.createElement("div");

    container.id = "genre-filters";
    container.className = "genre-filters";

    container.innerHTML = `
      <button type="button"
        class="genre-btn active"
        data-genre="All">All</button>

      ${MOVIE_GENRES.map(genre =>
        `<button type="button"
          class="genre-btn"
          data-genre="${escapeHtml(genre)}">
          ${escapeHtml(genre)}
        </button>`
      ).join("")}
    `;

    grid.insertAdjacentElement("beforebegin", container);

    container.addEventListener("click", event => {
      const button = event.target.closest(".genre-btn");
      if (!button) return;

      selectedGenre = button.dataset.genre;

      container.querySelectorAll(".genre-btn").forEach(btn => {
        btn.classList.toggle("active", btn === button);
      });

      renderMovies();
    });
  }
}


/* =====================================================
   SECTION 7: USER SESSION AND AUTHENTICATION STATE
   ===================================================== */

async function refreshSession() {
  if (!db) {
    toast("Add your Supabase URL and anon key in app3.js.");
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

  $("auth-open")?.classList.toggle("hidden", !!currentUser);
  $("logout-btn")?.classList.toggle("hidden", !currentUser);

  if (currentUser) {
    const { data: profile, error: profileError } = await db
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

    $("admin-section")?.classList.toggle("hidden", !isAdmin);

  } else {
    isAdmin = false;
    hasAccess = false;
    movies = [];

    $("admin-section")?.classList.add("hidden");

    if ($("access-status")) {
      $("access-status").textContent = "Sign in to check access";
      $("access-status").classList.remove("active");
    }

    renderMovies();
  }
}


/* =====================================================
   SECTION 8: SUBSCRIPTION ACCESS CHECK
   ===================================================== */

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
      ? `Access active until ${new Date(data.expires_at).toLocaleString()}`
      : "No active package";

    $("access-status").classList.toggle("active", hasAccess);
  }
}


/* =====================================================
   SECTION 9: LOAD MOVIES FROM SUPABASE
   ===================================================== */

async function loadMovies() {
  if (!db) return;

  const { data, error } = await db
    .from("movies")
    .select(
      "id,title,genre,description,poster_url,video_url,created_at"
    )
    .eq("is_published", true)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Movie loading error:", error);

    if ($("movie-grid")) {
      $("movie-grid").innerHTML = `
        <div class="empty-state">
          Could not load movies. Check your Supabase setup.
        </div>
      `;
    }

    return;
  }

  movies = data || [];

  renderMovies();
}


/* =====================================================
   SECTION 10: DISPLAY MOVIES
   ===================================================== */

function renderMovies() {
  const grid = $("movie-grid");
  if (!grid) return;

  const query = (
    $("movie-search")?.value || ""
  ).toLowerCase().trim();

  const list = movies.filter(movie => {
    const title = String(movie.title || "").toLowerCase();
    const genre = String(movie.genre || "").toLowerCase();
    const description = String(movie.description || "").toLowerCase();

    const matchesSearch =
      title.includes(query) ||
      genre.includes(query) ||
      description.includes(query);

    const matchesGenre =
      selectedGenre === "All" ||
      normalizeGenre(movie.genre) === selectedGenre;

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
    <article class="movie-card"
      data-id="${escapeHtml(movie.id)}">

      <div class="movie-poster">
        ${movie.poster_url
          ? `<img
              src="${escapeHtml(movie.poster_url)}"
              alt="${escapeHtml(movie.title)} poster"
              loading="lazy"
              onerror="this.style.display='none'">`
          : '<div class="movie-placeholder">WADDI</div>'}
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


/* =====================================================
   SECTION 11: OPEN MOVIE DETAILS
   ===================================================== */

async function openMovie(id) {
  const movie = movies.find(
    item => String(item.id) === String(id)
  );

  if (!movie) return;

  const canWatch = isAdmin || hasAccess;

  $("movie-detail").innerHTML = `
    <div class="movie-detail">

      ${movie.poster_url
        ? `<img
            src="${escapeHtml(movie.poster_url)}"
            alt="${escapeHtml(movie.title)}">`
        : '<div class="movie-poster movie-placeholder">WADDI</div>'}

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

          ${canWatch
            ? `<button id="play-movie"
                class="btn btn-primary"
                type="button">
                Watch / Download
              </button>`

            : `<p>
                Your account needs an active package
                to watch this movie.
              </p>

              <a class="btn btn-primary"
                href="#plans"
                id="movie-plans">
                View packages
              </a>`}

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


/* =====================================================
   SECTION 12: MOVIE VIDEO PLAYER
   ===================================================== */

async function playMovie(movie) {
  const button = $("play-movie");

  if (!(isAdmin || hasAccess)) {
    return toast("An active subscription is required.");
  }

  const videoUrl = String(movie.video_url || "").trim();

  if (!videoUrl || !isValidHttpUrl(videoUrl)) {
    return toast("This movie has a missing or invalid video URL.");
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
            allowfullscreen>
          </iframe>

        </div>

        <p class="fine-print">
          This movie is playing through YouTube.
        </p>

        <a class="btn btn-outline"
          href="${escapeHtml(videoUrl)}"
          target="_blank"
          rel="noopener noreferrer">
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
          style="width:100%;max-width:100%;border-radius:12px;">

          Your browser does not support video playback.

        </video>

        <a class="btn btn-outline"
          style="margin-top:12px"
          href="${escapeHtml(videoUrl)}"
          target="_blank"
          rel="noopener noreferrer">
          Open video link
        </a>

        <p class="fine-print">
          Download availability depends on the video hosting provider.
        </p>
      `;

      actionArea.querySelector("video")?.addEventListener(
        "error",
        () => toast(
          "This video URL cannot play directly. Check the video hosting URL."
        )
      );
    }

  } catch (error) {
    console.error(error);
    toast(error.message || "Unable to play movie.");
  }
}


/* =====================================================
   SECTION 13: AUTHENTICATION DIALOG
   ===================================================== */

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
    mode === "login" ? "Create an account" : "Sign in";

  $("auth-form").dataset.mode = mode;

  hideNotice("auth-message");

  authDialog?.showModal();
}


/* =====================================================
   SECTION 14: AUTHENTICATION BUTTON EVENTS
   ===================================================== */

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


/* =====================================================
   SECTION 15: SIGN UP AND SIGN IN
   ===================================================== */

$("auth-form")?.addEventListener("submit", async event => {
  event.preventDefault();

  if (!db) {
    return notice(
      "auth-message",
      "Configure Supabase URL and anon key in app3.js.",
      true
    );
  }

  const form = new FormData(event.currentTarget);

  const email = String(form.get("email") || "").trim();
  const password = String(form.get("password") || "");
  const mode = event.currentTarget.dataset.mode;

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
        "Account created. Check your email if confirmation is enabled."
      );

    } else {
      const { error } = await db.auth.signInWithPassword({
        email,
        password
      });

      if (error) throw error;

      authDialog?.close();

      event.currentTarget.reset();

      await refreshSession();

      toast("Signed in successfully.");
    }

  } catch (error) {
    notice(
      "auth-message",
      error.message || "Authentication failed.",
      true
    );
  }
});


/* =====================================================
   SECTION 16: SIGN OUT
   ===================================================== */

$("logout-btn")?.addEventListener("click", async () => {
  if (!db) return;

  const { error } = await db.auth.signOut();

  if (error) {
    return toast(error.message);
  }

  await refreshSession();

  toast("You have signed out.");
});


/* =====================================================
   SECTION 17: SELECT SUBSCRIPTION PACKAGE
   ===================================================== */

document.querySelectorAll(".plan-select").forEach(button => {
  button.addEventListener("click", () => {

    if (!currentUser) {
      openAuth();
      toast("Sign in before choosing a package.");
      return;
    }

    currentPlan = plans[button.dataset.plan];

    if (!currentPlan) {
      return toast("Invalid package selected.");
    }

    $("selected-plan").textContent =
      `${currentPlan.name} — UGX ${currentPlan.amount.toLocaleString()}`;

    hideNotice("payment-message");

    paymentDialog?.showModal();
  });
});


/* =====================================================
   SECTION 18: PAYMENT DIALOG
   ===================================================== */

$("payment-close")?.addEventListener("click", () => {
  paymentDialog?.close();
});


/* =====================================================
   SECTION 19: INTESAPAY PAYMENT INITIATION
   ===================================================== */

// Keep this existing HTML ID for compatibility.
const paymentButton = $("pesapal-pay-btn");

paymentButton?.addEventListener("click", async () => {

  if (!currentUser) {
    paymentDialog?.close();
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
      "Select a valid package.",
      true
    );
  }

  const phone = $("payment-phone")?.value.trim() || "";

  if (!phone) {
    return notice(
      "payment-message",
      "Enter your Mobile Money phone number.",
      true
    );
  }

  try {
    paymentButton.disabled = true;
    paymentButton.textContent = "Starting payment...";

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

    currentPaymentReference = data.reference;

    notice(
      "payment-message",
      "Payment request created. Follow the payment instructions."
    );

  } catch (error) {
    console.error("Payment initiation error:", error);

    notice(
      "payment-message",
      error.message || "Unable to start payment.",
      true
    );

  } finally {
    paymentButton.disabled  = false;
    paymentButton.textContent = "Continue to Payment";
  }
});


/* =====================================================
   SECTION 20: SEARCH AND MOVIE DIALOG EVENTS
   ===================================================== */

$("movie-search")?.addEventListener(
  "input",
  renderMovies
);

$("movie-close")?.addEventListener("click", () => {
  movieDialog?.close();
});


/* =====================================================
   SECTION 21: POSTER FILE PREVIEW
   ===================================================== */

function clearPosterPreview() {
  const input = $("movie-poster");
  const preview = $("poster-preview");
  const container = $("poster-preview-container");

  if (posterPreviewUrl) {
    URL.revokeObjectURL(posterPreviewUrl);
    posterPreviewUrl = null;
  }

  if (preview) {
    preview.removeAttribute("src");
  }

  container?.classList.add("hidden");

  if (input) {
    input.value = "";
  }
}

$("movie-poster")?.addEventListener("change", event => {
  const file = event.target.files?.[0];

  if (!file) {
    clearPosterPreview();
    return;
  }

  const allowed = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif"
  ];

  if (!allowed.includes(file.type)) {
    clearPosterPreview();

    return notice(
      "admin-message",
      "Choose a JPG, PNG, WebP or GIF image.",
      true
    );
  }

  if (file.size > MAX_POSTER_SIZE) {
    clearPosterPreview();

    return notice(
      "admin-message",
      "Poster must be 5 MB or smaller.",
      true
    );
  }

  hideNotice("admin-message");

  if (posterPreviewUrl) {
    URL.revokeObjectURL(posterPreviewUrl);
  }

  posterPreviewUrl = URL.createObjectURL(file);

  $("poster-preview").src = posterPreviewUrl;

  $("poster-preview-container")?.classList.remove("hidden");
});

$("poster-remove")?.addEventListener(
  "click",
  clearPosterPreview
);


/* =====================================================
   SECTION 22: UPLOAD POSTER TO SUPABASE STORAGE
   ===================================================== */

async function uploadMoviePoster(file) {
  if (!db || !currentUser) {
    throw new Error(
      "You must be signed in to upload a poster."
    );
  }

  const extensionMap = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif"
  };

  const extension = extensionMap[file.type];

  if (!extension) {
    throw new Error("Unsupported poster image type.");
  }

  if (file.size > MAX_POSTER_SIZE) {
    throw new Error("Poster must be 5 MB or smaller.");
  }

  const safeName = `${crypto.randomUUID()}.${extension}`;
  const filePath = `${currentUser.id}/${safeName}`;

  const { error: uploadError } = await db.storage
    .from(POSTER_BUCKET)
    .upload(filePath, file, {
      cacheControl: "3600",
      contentType: file.type,
      upsert: false
    });

  if (uploadError) throw uploadError;

  const { data } = db.storage
    .from(POSTER_BUCKET)
    .getPublicUrl(filePath);

  if (!data?.publicUrl) {
    throw new Error(
      "Could not get the uploaded poster URL."
    );
  }

  return data.publicUrl;
}


/* =====================================================
   SECTION 23: ADMIN — ADD MOVIE
   ===================================================== */

$("movie-form")?.addEventListener("submit", async event => {
  event.preventDefault();

  if (!isAdmin || !currentUser) {
    return toast("Admin access required.");
  }

  if (!db) {
    return toast("Supabase is not configured.");
  }

  const form = event.currentTarget;
  const fd = new FormData(form);

  const title = String(
    fd.get("title") || ""
  ).trim();

  const genreValue = String(
    fd.get("genre") || ""
  );

  const genre = normalizeGenre(genreValue);

  const description = String(
    fd.get("description") || ""
  ).trim();

  const videoUrl = String(
    fd.get("video_url") || ""
  ).trim();

  const posterFile = $("movie-poster")?.files?.[0];

  try {
    if (!title) {
      throw new Error("Enter the movie title.");
    }

    if (!genreValue) {
      throw new Error("Choose a movie genre.");
    }

    if (!videoUrl || !isValidHttpUrl(videoUrl)) {
      throw new Error(
        "Enter a valid HTTP or HTTPS movie video URL."
      );
    }

    if (!posterFile) {
      throw new Error("Choose a movie poster image.");
    }

    const addButton = $("add-movie-btn");

    if (addButton) {
      addButton.disabled = true;
      addButton.textContent = "Uploading poster...";
    }

    notice(
      "admin-message",
      "Uploading poster to Supabase Storage..."
    );

    const posterUrl = await uploadMoviePoster(posterFile);

    if (addButton) {
      addButton.textContent = "Saving movie...";
    }

    const { error } = await db
      .from("movies")
      .insert({
        title,
        genre,
        description: description || null,
        poster_url: posterUrl,
        video_url: videoUrl,
        is_published: true
      });

    if (error) throw error;

    form.reset();
    clearPosterPreview();

    notice(
      "admin-message",
      "Movie and poster saved and published successfully!"
    );

    await loadMovies();

  } catch (error) {
    console.error("Movie save error:", error);

    notice(
      "admin-message",
      error.message || "Could not save movie.",
      true
    );

  } finally {
    const addButton = $("add-movie-btn");

    if (addButton) {
      addButton.disabled = false;
      addButton.textContent = "Add Movie";
    }
  }
});


/* =====================================================
   SECTION 24: CHECK MOVIE ACCESS
   ===================================================== */

async function canWatchMovie() {
  if (!currentUser || !db) return false;

  if (isAdmin) return true;

  await refreshAccess();

  return hasAccess;
}


/* =====================================================
   SECTION 25: PAYMENT RETURN VERIFICATION
   ===================================================== */

/*
 IMPORTANT:
 This section still uses the old Pesapal verification
 function. It is not yet connected to IntesaPay.

 Do not rely on this section to activate IntesaPay
 subscriptions until the IntesaPay verification
 Edge Function is connected.
*/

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

    } catch (error) {
      console.error(
        "Payment verification error:",
        error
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


/* =====================================================
   SECTION 26: UPDATE COPYRIGHT YEAR
   ===================================================== */

if ($("year")) {
  $("year").textContent = new Date().getFullYear();
}


/* =====================================================
   SECTION 27: AUTHENTICATION STATE LISTENER
   ===================================================== */

if (db) {
  db.auth.onAuthStateChange(() => {
    setTimeout(async () => {
      await refreshSession();
      await handlePaymentReturn();
    }, 0);
  });
}


/* =====================================================
   SECTION 28: START APPLICATION
   ===================================================== */

async function startApp() {
  setupGenreSystem();

  if (!db) {
    console.warn(
      "Supabase is not configured. Update SUPABASE_URL and SUPABASE_ANON_KEY in app3.js."
    );

    return;
  }

  await refreshSession();
  await handlePaymentReturn();
}

startApp();


/* =====================================================
   END OF WADDI PRO CINEMA APP3.JS
   ===================================================== */
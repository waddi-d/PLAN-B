
// ============================================================
// WADDI PRO CINEMA
// app3.js — UPDATED COMPLETE JAVASCRIPT
// ============================================================


// ============================================================
// 1. SUPABASE CONFIGURATION
// ============================================================

const SUPABASE_URL = "https://gpbqnhkajuftlktttrwe.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_trDZoqscL-PiZYFc8zQVKw_IY_800at";

const sbReady =
  SUPABASE_URL.startsWith("https://") &&
  !SUPABASE_ANON_KEY.includes("PASTE_") &&
  !SUPABASE_ANON_KEY.includes("YOUR_");

const db = sbReady && window.supabase
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;


// ============================================================
// 2. GENERAL VARIABLES
// ============================================================

const $ = (id) => document.getElementById(id);

const authDialog = $("auth-dialog");
const paymentDialog = $("payment-dialog");
const movieDialog = $("movie-dialog");

let currentUser = null;
let isAdmin = false;
let currentPlan = null;
let movies = [];
let hasAccess = false;
let currentPaymentReference = null;
let posterPreviewUrl = null;
let selectedGenre = "All";

const POSTER_BUCKET = "movie-posters";
const MAX_POSTER_SIZE = 5 * 1024 * 1024;

const PLANS = {
  two_days: {
    name: "2 Days",
    price: 1000,
    duration: 2
  },
  three_days: {
    name: "3 Days",
    price: 1500,
    duration: 3
  },
  one_week: {
    name: "1 Week",
    price: 3000,
    duration: 7
  }
};

const MOVIE_GENRES = [
  "Action",
  "Adventure",
  "Horror",
  "Romance",
  "Sci-Fi",
  "Series",
  "Other"
];


// ============================================================
// 3. GENERAL UTILITIES
// ============================================================

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

function showToast(message) {
  const toast = $("toast");

  if (!toast) {
    console.log(message);
    return;
  }

  toast.textContent = message;
  toast.classList.add("show");

  clearTimeout(showToast.timer);

  showToast.timer = setTimeout(() => {
    toast.classList.remove("show");
  }, 3500);
}

function showMessage(element, message, type = "info") {
  if (!element) return;

  element.textContent = message;
  element.className = `message ${type}`;
}

function hideMessage(element) {
  if (!element) return;

  element.textContent = "";
  element.className = "message";
}

function openDialog(dialog) {
  if (!dialog) return;

  if (typeof dialog.showModal === "function") {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.classList.add("active");
    dialog.style.display = "block";
  }
}

function closeDialog(dialog) {
  if (!dialog) return;

  if (typeof dialog.close === "function" && dialog.open) {
    dialog.close();
  } else {
    dialog.classList.remove("active");
    dialog.style.display = "";
  }
}

function isValidHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function getYouTubeId(url) {
  try {
    const parsed = new URL(url);

    if (parsed.hostname.includes("youtu.be")) {
      return parsed.pathname.slice(1);
    }

    if (parsed.hostname.includes("youtube.com")) {
      if (parsed.pathname === "/watch") {
        return parsed.searchParams.get("v");
      }

      if (parsed.pathname.startsWith("/embed/")) {
        return parsed.pathname.split("/")[2];
      }

      if (parsed.pathname.startsWith("/shorts/")) {
        return parsed.pathname.split("/")[2];
      }
    }
  } catch {
    return null;
  }

  return null;
}

function normalizeGenre(genre) {
  const value = String(genre || "").trim().toLowerCase();

  const match = MOVIE_GENRES.find(
    item => item.toLowerCase() === value
  );

  return match || "Other";
}

function formatUGX(amount) {
  return `UGX ${Number(amount || 0).toLocaleString("en-UG")}`;
}


// ============================================================
// 4. VIEW PACKAGES BUTTON
// Packages remain hidden until the user clicks the button.
// ============================================================

function setupPackagesVisibility() {
  const button = $("view-packages-btn");
  const content = $("plans-content");

  if (!button || !content) return;

  // Keep packages hidden when the website first loads.
  content.classList.add("hidden");

  button.textContent = "View Packages";

  button.addEventListener("click", () => {
    const isHidden = content.classList.contains("hidden");

    content.classList.toggle("hidden");

    if (isHidden) {
      button.textContent = "Hide Packages";

      $("plans")?.scrollIntoView({
        behavior: "smooth",
        block: "start"
      });
    } else {
      button.textContent = "View Packages";
    }
  });
}


// ============================================================
// 5. GENRE FILTER SYSTEM
// ============================================================

function setupGenreSystem() {
  const movieGrid = $("movie-grid");

  if (!movieGrid) return;

  let container = $("genre-filters");

  if (!container) {
    container = document.createElement("div");
    container.id = "genre-filters";
    container.className = "genre-filters";

    movieGrid.parentNode.insertBefore(container, movieGrid);
  }

  renderGenreButtons();
}

function renderGenreButtons() {
  const container = $("genre-filters");

  if (!container) return;

  const genres = ["All", ...MOVIE_GENRES];

  container.innerHTML = genres.map(genre => `
    <button
      type="button"
      class="genre-btn ${selectedGenre === genre ? "active" : ""}"
      data-genre="${escapeHtml(genre)}"
    >
      ${escapeHtml(genre)}
    </button>
  `).join("");

  container.querySelectorAll(".genre-btn").forEach(button => {
    button.addEventListener("click", () => {
      selectedGenre = button.dataset.genre;

      renderGenreButtons();
      renderMovies();
    });
  });
}


// ============================================================
// 6. AUTHENTICATION DIALOG
// ============================================================

function openAuth(mode = "login") {
  const title = $("auth-title");
  const nameField = $("name-field");
  const submit = $("auth-submit");
  const switchCopy = $("switch-copy");

  if (mode === "register") {
    if (title) title.textContent = "Create Account";
    if (nameField) nameField.style.display = "";
    if (submit) submit.textContent = "Create Account";
    if (switchCopy) switchCopy.textContent = "Already have an account?";
  } else {
    if (title) title.textContent = "Sign In";
    if (nameField) nameField.style.display = "none";
    if (submit) submit.textContent = "Sign In";
    if (switchCopy) switchCopy.textContent = "Don't have an account?";
  }

  hideMessage($("auth-message"));

  if ($("auth-form")) {
    $("auth-form").dataset.mode = mode;
  }

  openDialog(authDialog);
}

$("auth-open")?.addEventListener("click", () => openAuth("login"));

$("auth-close")?.addEventListener("click", () => {
  closeDialog(authDialog);
});

$("switch-auth")?.addEventListener("click", () => {
  const mode = $("auth-form")?.dataset.mode;

  openAuth(mode === "login" ? "register" : "login");
});

$("auth-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (!db) {
    showMessage(
      $("auth-message"),
      "Supabase is not configured. Check your keys.",
      "error"
    );
    return;
  }

  const mode = $("auth-form").dataset.mode || "login";
  const email = $("auth-email")?.value.trim();
  const password = $("auth-password")?.value;
  const name = $("auth-name")?.value.trim();

  const submit = $("auth-submit");

  if (!email || !password) {
    showMessage(
      $("auth-message"),
      "Enter your email and password.",
      "error"
    );
    return;
  }

  if (submit) {
    submit.disabled = true;
    submit.textContent = "Please wait...";
  }

  try {
    let result;

    if (mode === "register") {
      result = await db.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: name }
        }
      });
    } else {
      result = await db.auth.signInWithPassword({
        email,
        password
      });
    }

    if (result.error) throw result.error;

    if (mode === "register" && !result.data.session) {
      showMessage(
        $("auth-message"),
        "Account created. Check your email to confirm your account.",
        "success"
      );
      return;
    }

    closeDialog(authDialog);
    showToast(mode === "register" ? "Account created!" : "Welcome back!");

    await refreshSession();

  } catch (error) {
    console.error("Authentication error:", error);

    showMessage(
      $("auth-message"),
      error.message || "Authentication failed.",
      "error"
    );
  } finally {
    if (submit) {
      submit.disabled = false;
      submit.textContent =
        mode === "register" ? "Create Account" : "Sign In";
    }
  }
});

$("logout-btn")?.addEventListener("click", async () => {
  if (!db) return;

  const { error } = await db.auth.signOut();

  if (error) {
    showToast(error.message);
    return;
  }

  showToast("Signed out.");
  await refreshSession();
});


// ============================================================
// 7. SESSION AND USER PROFILE
// ============================================================

async function refreshSession() {
  if (!db) {
    console.error("Supabase is not configured.");
    showToast("Check your Supabase configuration.");
    return;
  }

  const { data, error } = await db.auth.getSession();

  if (error) {
    console.error(error);
    return;
  }

  currentUser = data.session?.user || null;

  if (!currentUser) {
    isAdmin = false;
    hasAccess = false;

    if ($("user-label")) {
      $("user-label").textContent = "Guest";
    }

    if ($("auth-open")) $("auth-open").style.display = "";
    if ($("logout-btn")) $("logout-btn").style.display = "none";
    if ($("admin-section")) $("admin-section").style.display = "none";

    updateAccessStatus();
    renderMovies();
    return;
  }

  if ($("user-label")) {
    $("user-label").textContent =
      currentUser.user_metadata?.full_name ||
      currentUser.email ||
      "User";
  }

  if ($("auth-open")) $("auth-open").style.display = "none";
  if ($("logout-btn")) $("logout-btn").style.display = "";

  await loadProfile();
  await refreshAccess();
  await loadMovies();
}

async function loadProfile() {
  if (!db || !currentUser) return;

  const { data, error } = await db
    .from("profiles")
    .select("is_admin")
    .eq("id", currentUser.id)
    .maybeSingle();

  if (error) {
    console.error("Profile error:", error);
    isAdmin = false;
  } else {
    isAdmin = data?.is_admin === true;
  }

  if ($("admin-section")) {
    $("admin-section").style.display = isAdmin ? "" : "none";
  }
}


// ============================================================
// 8. SUBSCRIPTION ACCESS
// ============================================================

async function refreshAccess() {
  if (!currentUser || !db) {
    hasAccess = false;
    updateAccessStatus();
    return;
  }

  if (isAdmin) {
    hasAccess = true;
    updateAccessStatus();
    return;
  }

  const now = new Date().toISOString();

  const { data, error } = await db
    .from("subscriptions")
    .select("id,status,expires_at")
    .eq("user_id", currentUser.id)
    .eq("status", "active")
    .gt("expires_at", now)
    .order("expires_at", { ascending: false })
    .limit(1);

  if (error) {
    console.error("Subscription error:", error);
    hasAccess = false;
  } else {
    hasAccess = Array.isArray(data) && data.length > 0;
  }

  updateAccessStatus();
}

function updateAccessStatus() {
  const status = $("access-status");

  if (!status) return;

  if (!currentUser) {
    status.textContent = "Sign in to access your movie library.";
  } else if (isAdmin) {
    status.textContent = "Administrator — unlimited access";
  } else if (hasAccess) {
    status.textContent = "Your subscription is active.";
  } else {
    status.textContent = "You need an active subscription to watch movies.";
  }
}


// ============================================================
// 9. LOAD AND DISPLAY MOVIES
// ============================================================

async function loadMovies() {
  if (!db) return;

  const { data, error } = await db
    .from("movies")
    .select("id,title,genre,description,poster_url,video_url,created_at")
    .eq("is_published", true)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Movie loading error:", error);
    showToast("Could not load movies.");
    return;
  }

  movies = data || [];
  renderMovies();
}

function renderMovies() {
  const grid = $("movie-grid");

  if (!grid) return;

  const search = ($("movie-search")?.value || "").toLowerCase().trim();

  const filtered = movies.filter(movie => {
    const matchesSearch =
      String(movie.title || "").toLowerCase().includes(search) ||
      String(movie.genre || "").toLowerCase().includes(search);

    const matchesGenre =
      selectedGenre === "All" ||
      normalizeGenre(movie.genre) === selectedGenre;

    return matchesSearch && matchesGenre;
  });

  if (!filtered.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <p>No movies found.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map(movie => `
    <article class="movie-card" data-movie-id="${escapeHtml(movie.id)}">
      <div class="movie-poster">
        ${
          movie.poster_url
            ? `<img src="${escapeHtml(movie.poster_url)}"
                    alt="${escapeHtml(movie.title)}"
                    loading="lazy">`
            : `<div class="poster-placeholder">WADDI</div>`
        }
      </div>

      <div class="movie-card-info">
        <h3>${escapeHtml(movie.title)}</h3>
        <span class="movie-genre">${escapeHtml(normalizeGenre(movie.genre))}</span>
        <button type="button" class="movie-open-btn">
          View Details
        </button>
      </div>
    </article>
  `).join("");

  grid.querySelectorAll(".movie-card").forEach(card => {
    card.addEventListener("click", () => {
      const movie = movies.find(
        item => String(item.id) === card.dataset.movieId
      );

      if (movie) openMovie(movie);
    });
  });
}

$("movie-search")?.addEventListener("input", renderMovies);


// ============================================================
// 10. MOVIE DETAILS AND PLAYBACK
// ============================================================

function canWatchMovie() {
  return Boolean(currentUser && (isAdmin || hasAccess));
}

function openMovie(movie) {
  const detail = $("movie-detail");

  if (!detail) return;

  const allowed = canWatchMovie();

  detail.innerHTML = `
    <div class="movie-detail-content">

      ${
        movie.poster_url
          ? `<img class="movie-detail-poster"
                  src="${escapeHtml(movie.poster_url)}"
                  alt="${escapeHtml(movie.title)}">`
          : ""
      }

      <div class="movie-detail-info">
        <h2>${escapeHtml(movie.title)}</h2>

        <p class="movie-genre">
          ${escapeHtml(normalizeGenre(movie.genre))}
        </p>

        <p>${escapeHtml(movie.description || "No description available.")}</p>

        ${
          allowed
            ? `<button type="button" id="watch-movie-btn">
                 Watch Now
               </button>`
            : `
              <p>Sign in and subscribe to watch this movie.</p>
              <button type="button" id="movie-packages-btn">
                View Packages
              </button>
            `
        }

      </div>
    </div>

    <div id="movie-player-container"></div>
  `;

  $("watch-movie-btn")?.addEventListener("click", () => {
    playMovie(movie);
  });

  $("movie-packages-btn")?.addEventListener("click", () => {
    closeDialog(movieDialog);

    if (!currentUser) {
      openAuth("login");
      return;
    }

    const content = $("plans-content");
    const button = $("view-packages-btn");

    if (content) content.classList.remove("hidden");
    if (button) button.textContent = "Hide Packages";

    $("plans")?.scrollIntoView({
      behavior: "smooth"
    });
  });

  openDialog(movieDialog);
}

function playMovie(movie) {
  if (!canWatchMovie()) {
    showToast("An active subscription is required.");
    return;
  }

  const container = $("movie-player-container");

  if (!container) return;

  const videoUrl = movie.video_url;

  if (!videoUrl || !isValidHttpUrl(videoUrl)) {
    showToast("This movie does not have a valid video URL.");
    return;
  }

  const youtubeId = getYouTubeId(videoUrl);

  if (youtubeId) {
    container.innerHTML = `
      <div class="video-container">
        <iframe
          src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtubeId)}"
          title="${escapeHtml(movie.title)}"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowfullscreen>
        </iframe>
      </div>
    `;
  } else {
    container.innerHTML = `
      <div class="video-container">
        <video controls autoplay playsinline>
          <source src="${escapeHtml(videoUrl)}">
          Your browser does not support video playback.
        </video>
      </div>
    `;
  }
}

$("movie-close")?.addEventListener("click", () => {
  closeDialog(movieDialog);

  const player = $("movie-player-container");
  if (player) player.innerHTML = "";
});


// ============================================================
// 11. SUBSCRIPTION PACKAGES
// ============================================================

document.querySelectorAll(".plan-select").forEach(button => {
  button.addEventListener("click", () => {
    const planId = button.dataset.plan;

    if (!PLANS[planId]) {
      showToast("Invalid subscription package.");
      return;
    }

    if (!currentUser) {
      openAuth("login");
      return;
    }

    currentPlan = planId;

    const plan = PLANS[planId];

    if ($("selected-plan")) {
      $("selected-plan").textContent =
        `${plan.name} — ${formatUGX(plan.price)}`;
    }

    hideMessage($("payment-message"));
    openDialog(paymentDialog);
  });
});

$("payment-close")?.addEventListener("click", () => {
  closeDialog(paymentDialog);
});


// ============================================================
// 12. INTESAPAY PAYMENT INITIATION
// Edge Function: create-intesapay-payment
// ============================================================

$("pesapal-pay-btn")?.addEventListener("click", async () => {
  if (!db || !currentUser) {
    showToast("Please sign in first.");
    openAuth("login");
    return;
  }

  if (!currentPlan || !PLANS[currentPlan]) {
    showMessage(
      $("payment-message"),
      "Please select a subscription package.",
      "error"
    );
    return;
  }

  const phone = $("payment-phone")?.value.trim();

  if (!phone) {
    showMessage(
      $("payment-message"),
      "Enter your Mobile Money phone number.",
      "error"
    );
    return;
  }

  const button = $("pesapal-pay-btn");

  if (button) {
    button.disabled = true;
    button.textContent = "Sending request...";
  }

  try {
    const { data, error } = await db.functions.invoke(
      "create-intesapay-payment",
      {
        body: {
          plan_id: currentPlan,
          phone_number: phone
        }
      }
    );

    if (error) throw error;

    if (!data || data.success !== true || !data.reference) {
      throw new Error(
        data?.message || "IntesaPay payment request was not created."
      );
    }

    currentPaymentReference = data
.reference;

    showMessage(
      $("payment-message"),
      "Payment request created. Follow the Mobile Money payment instructions on your phone.",
      "success"
    );

    showToast("Payment request sent.");

    checkIntesaPayPayment(currentPaymentReference);

  } catch (error) {
    console.error("IntesaPay payment error:", error);

    showMessage(
      $("payment-message"),
      error.message || "Could not start payment.",
      "error"
    );

  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Pay Now";
    }
  }
});


// ============================================================
// 13. INTESAPAY PAYMENT VERIFICATION
// ============================================================

let paymentCheckTimer = null;

async function checkIntesaPayPayment(reference) {
  if (!db || !reference) return;

  clearTimeout(paymentCheckTimer);

  try {
    const { data, error } = await db.functions.invoke(
      "verify-intesapay-payment",
      {
        body: {
          reference: reference
        }
      }
    );

    if (error) throw error;

    const status = String(
      data?.status || data?.payment_status || ""
    ).toLowerCase();

    if (
      data?.success === true &&
      ["completed", "successful", "success", "paid"].includes(status)
    ) {
      showMessage(
        $("payment-message"),
        "Payment confirmed. Updating your subscription...",
        "success"
      );

      await refreshAccess();

      showToast("Payment confirmation received.");

      clearTimeout(paymentCheckTimer);
      return;
    }

    if (
      ["failed", "cancelled", "canceled", "rejected"].includes(status)
    ) {
      showMessage(
        $("payment-message"),
        "Payment was not completed. You can try again.",
        "error"
      );

      clearTimeout(paymentCheckTimer);
      return;
    }

    showMessage(
      $("payment-message"),
      "Waiting for payment confirmation...",
      "info"
    );

    paymentCheckTimer = setTimeout(() => {
      checkIntesaPayPayment(reference);
    }, 10000);

  } catch (error) {
    console.error("Payment verification error:", error);

    showMessage(
      $("payment-message"),
      "Could not verify payment yet. Please try again.",
      "error"
    );
  }
}


// ============================================================
// 14. POSTER PREVIEW
// ============================================================

function clearPosterPreview() {
  const preview = $("poster-preview");
  const container = $("poster-preview-container");
  const input = $("movie-poster");

  if (preview) preview.src = "";
  if (container) container.style.display = "none";
  if (input) input.value = "";

  if (posterPreviewUrl) {
    URL.revokeObjectURL(posterPreviewUrl);
    posterPreviewUrl = null;
  }
}

$("movie-poster")?.addEventListener("change", (event) => {
  const file = event.target.files?.[0];

  if (!file) return;

  const allowedTypes = [
    "image/jpeg",
    "image/png",
    "image/webp"
  ];

  if (!allowedTypes.includes(file.type)) {
    showToast("Choose a JPG, PNG or WEBP image.");
    clearPosterPreview();
    return;
  }

  if (file.size > MAX_POSTER_SIZE) {
    showToast("Poster must be 5MB or smaller.");
    clearPosterPreview();
    return;
  }

  if (posterPreviewUrl) {
    URL.revokeObjectURL(posterPreviewUrl);
  }

  posterPreviewUrl = URL.createObjectURL(file);

  if ($("poster-preview")) {
    $("poster-preview").src = posterPreviewUrl;
  }

  if ($("poster-preview-container")) {
    $("poster-preview-container").style.display = "";
  }
});

$("poster-remove")?.addEventListener("click", clearPosterPreview);


// ============================================================
// 15. UPLOAD MOVIE POSTER TO SUPABASE
// ============================================================

async function uploadMoviePoster(file) {
  if (!db || !currentUser) {
    throw new Error("You must sign in to upload a poster.");
  }

  if (!file) return null;

  if (file.size > MAX_POSTER_SIZE) {
    throw new Error("Poster must be 5MB or smaller.");
  }

  const extensions = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp"
  };

  const extension = extensions[file.type];

  if (!extension) {
    throw new Error("Unsupported poster format.");
  }

  const uniqueId =
    window.crypto?.randomUUID?.() ||
    `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  const filePath =
    `${currentUser.id}/${uniqueId}.${extension}`;

  const { error } = await db.storage
    .from(POSTER_BUCKET)
    .upload(filePath, file, {
      cacheControl: "3600",
      upsert: false,
      contentType: file.type
    });

  if (error) throw error;

  const { data } = db.storage
    .from(POSTER_BUCKET)
    .getPublicUrl(filePath);

  return data.publicUrl;
}


// ============================================================
// 16. ADMIN ADD MOVIE
// ============================================================

$("movie-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (!db || !currentUser || !isAdmin) {
    showToast("Administrator access required.");
    return;
  }

  const title = $("movie-title")?.value.trim();
  const genre = $("movie-genre")?.value;
  const description = $("movie-description")?.value.trim();
  const videoUrl = $("movie-video")?.value.trim();
  const posterFile = $("movie-poster")?.files?.[0];

  const submitButton = $("add-movie-btn");

  if (!title || !genre || !videoUrl) {
    showMessage(
      $("admin-message"),
      "Enter the movie title, genre and video URL.",
      "error"
    );
    return;
  }

  if (!isValidHttpUrl(videoUrl)) {
    showMessage(
      $("admin-message"),
      "Enter a valid video URL.",
      "error"
    );
    return;
  }

  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Saving movie...";
  }

  try {
    let posterUrl = null;

    if (posterFile) {
      posterUrl = await uploadMoviePoster(posterFile);
    }

    const { error } = await db
      .from("movies")
      .insert({
        title: title,
        genre: normalizeGenre(genre),
        description: description,
        poster_url: posterUrl,
        video_url: videoUrl,
        is_published: true
      });

    if (error) throw error;

    showMessage(
      $("admin-message"),
      "Movie added successfully!",
      "success"
    );

    $("movie-form").reset();
    clearPosterPreview();

    await loadMovies();

  } catch (error) {
    console.error("Movie save error:", error);

    showMessage(
      $("admin-message"),
      error.message || "Could not save movie.",
      "error"
    );

  } finally {
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = "Add Movie";
    }
  }
});


// ============================================================
// 17. APPLICATION STARTUP
// ============================================================

async function startApp() {
  if ($("year")) {
    $("year").textContent = new Date().getFullYear();
  }

  setupPackagesVisibility();
  setupGenreSystem();

  if (!db) {
    console.error("Supabase configuration is missing.");
    showToast("Check your Supabase configuration.");
    return;
  }

  await refreshSession();

  db.auth.onAuthStateChange(() => {
    setTimeout(() => {
      refreshSession();
    }, 0);
  });
}

document.addEventListener("DOMContentLoaded", startApp);


// ============================================================
// END OF SCRIPT
// ============================================================


import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("SITE_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const authorization = req.headers.get("Authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return json({ error: "Sign in required." }, 401);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anon = Deno.env.get("SUPABASE_ANON_KEY");
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!url || !anon || !service) {
      throw new Error("Supabase environment variables are missing.");
    }

    const userClient = createClient(url, anon, {
      global: {
        headers: { Authorization: authorization },
      },
    });

    const {
      data: { user },
      error: userErr,
    } = await userClient.auth.getUser();

    if (userErr || !user) {
      return json({ error: "Invalid session." }, 401);
    }

    const body = await req.json();

    const movie_id = body?.movie_id;
    const download = body?.download === true;

    if (
      typeof movie_id !== "string" ||
      !movie_id.trim()
    ) {
      return json({ error: "Invalid movie." }, 400);
    }

    const admin = createClient(url, service);

    // 1. Check administrator status.
    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("is_admin")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError) {
      console.error("Admin check failed:", profileError);
      throw new Error("Could not verify account permissions.");
    }

    const isAdmin = profile?.is_admin === true;

    // 2. Only normal users need an active subscription.
    if (!isAdmin) {
      const { data: sub, error: subError } = await admin
        .from("subscriptions")
        .select("expires_at,status")
        .eq("user_id", user.id)
        .eq("status", "active")
        .gt("expires_at", new Date().toISOString())
        .order("expires_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (subError) {
        console.error("Subscription check failed:", subError);
        throw new Error("Could not verify your subscription.");
      }

      if (!sub) {
        return json({
          error: "Your movie access has expired. Choose a package to continue.",
        }, 403);
      }
    }

    // 3. Get the published movie.
    const { data: movie, error: movieErr } = await admin
      .from("movies")
      .select("id,title,storage_path,video_url")
      .eq("id", movie_id)
      .eq("is_published", true)
      .maybeSingle();

    if (movieErr || !movie) {
      return json({ error: "Movie not found." }, 404);
    }

    // 4. Use private Supabase Storage when storage_path exists.
    if (movie.storage_path) {
      const filename = `${String(movie.title || "movie")
        .replace(/[^a-z0-9-_]/gi, "_")}.mp4`;

      const { data: signed, error: signedError } = await admin
        .storage
        .from("movie-files")
        .createSignedUrl(
          movie.storage_path,
          60 * 15,
          {
            download: download ? filename : false,
          }
        );

      if (signedError || !signed?.signedUrl) {
        console.error("Signed URL error:", signedError);
        throw new Error("Could not create secure movie URL.");
      }

      return json({
        url: signed.signedUrl,
        expires_in: 900,
        is_admin: isAdmin,
        download,
      });
    }

    // 5. Fall back to the saved video_url.
    if (movie.video_url) {
      try {
        const parsed = new URL(movie.video_url);

        if (!["https:", "http:"].includes(parsed.protocol)) {
          return json({ error: "Invalid movie URL." }, 400);
        }
      } catch {
        return json({ error: "Invalid movie URL." }, 400);
      }

      return json({
        url: movie.video_url,
        expires_in: null,
        is_admin: isAdmin,
        download,
      });
    }

    return json({
      error: "No video file or video URL is saved for this movie.",
    }, 404);

  } catch (e) {
    console.error("get-movie-url error:", e);

    return json({
      error: e instanceof Error
        ? e.message
        : "Could not load movie.",
    }, 500);
  }
});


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

    if (!authorization) {
      return json({ error: "Sign in required." }, 401);
    }

    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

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

    const { movie_id } = await req.json();

    if (typeof movie_id !== "string") {
      return json({ error: "Invalid movie." }, 400);
    }

    const admin = createClient(url, service);

    const { data: sub } = await admin
      .from("subscriptions")
      .select("expires_at,status")
      .eq("user_id", user.id)
      .eq("status", "active")
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();

    if (!sub) {
      return json({
        error: "Your movie access has expired. Choose a package to continue.",
      }, 403);
    }

    const { data: movie, error: movieErr } = await admin
      .from("movies")
      .select("storage_path")
      .eq("id", movie_id)
      .eq("is_published", true)
      .single();

    if (movieErr || !movie) {
      return json({ error: "Movie not found." }, 404);
    }

    const { data: signed, error } = await admin
      .storage
      .from("movie-files")
      .createSignedUrl(movie.storage_path, 60 * 15, {
        download: false,
      });

    if (error || !signed?.signedUrl) {
      throw error ?? new Error("Could not create secure movie URL.");
    }

    return json({
      url: signed.signedUrl,
      expires_in: 900,
    });

  } catch (e) {
    console.error(e);

    return json({
      error: e instanceof Error ? e.message : "Could not load movie.",
    }, 500);
  }
});

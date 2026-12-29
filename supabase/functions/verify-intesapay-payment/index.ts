
import { createClient } from
  "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const authorization = req.headers.get("Authorization");

    if (!authorization) {
      return json({ error: "Authentication required" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get(
      "SUPABASE_SERVICE_ROLE_KEY"
    )!;

    const apiKey = Deno.env.get("INTESAPAY_API_KEY");

    if (!apiKey) {
      return json({
        error: "IntesaPay API configuration missing",
      }, 500);
    }

    // Authenticate customer.
    const authClient = createClient(
      supabaseUrl,
      anonKey,
      {
        global: {
          headers: { Authorization: authorization },
        },
      }
    );

    const {
      data: { user },
      error: authError,
    } = await authClient.auth.getUser();

    if (authError || !user) {
      return json({ error: "Invalid authentication" }, 401);
    }

    const body = await req.json();
    const reference = String(body.reference || "").trim();

    if (!reference) {
      return json({
        error: "Payment reference is required",
      }, 400);
    }

    const db = createClient(supabaseUrl, serviceKey);

    // Find payment belonging to this customer.
    const { data: attempt, error: lookupError } = await db
      .from("payment_attempts")
      .select("*")
      .eq("provider_reference", reference)
      .eq("user_id", user.id)
      .maybeSingle();

    if (lookupError || !attempt) {
      return json({
        error: "Payment record not found",
      }, 404);
    }

    // TEST environment verification.
    const verifyResponse = await fetch(
      `https://api-test.intesapay.io/api/v1/payments/${encodeURIComponent(reference)}`,
      {
        method: "GET",
        headers: {
          "X-API-Key": apiKey,
          "Accept": "application/json",
        },
      }
    );

    const payment = await verifyResponse.json();

    if (!verifyResponse.ok) {
      return json({
        error: "Could not verify payment with IntesaPay",
        details: payment,
      }, 502);
    }

    const allowedStatuses = [
      "SUCCESSFUL",
      "FAILED",
      "CANCELLED",
      "PENDING",
      "PROCESSING",
    ];

    if (!allowedStatuses.includes(payment.status)) {
      return json({
        error: "Unknown payment status",
      }, 400);
    }

    // Verify amount and currency before updating.
    if (
      Number(payment.amount) !== Number(attempt.amount) ||
      payment.currency !== attempt.currency
    ) {
      return json({
        error: "Payment amount or currency mismatch",
      }, 409);
    }

    // Never downgrade an already successful payment.
    if (
      attempt.status !== "SUCCESSFUL" ||
      payment.status === "SUCCESSFUL"
    ) {
      const { error: updateError } = await db
        .from("payment_attempts")
        .update({
          status: payment.status,
          updated_at: new Date().toISOString(),
        })
        .eq("id", attempt.id)
        .eq("user_id", user.id);

      if (updateError) {
        return json({
          error: "Could not update payment record",
        }, 500);
      }
    }

    return json({
      success: true,
      reference,
      payment_status: payment.status,
      amount: attempt.amount,
      currency: attempt.currency,
      subscription_activated: false,
      message:
        "Payment status verified. Subscription activation requires the separate entitlement workflow.",
    });

  } catch (error) {
    return json({
      error: error instanceof Error
        ? error.message
        : "Unexpected verification error",
    }, 500);
  }
});


import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://waddiprocinema.vercel.app",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });

async function getToken(baseUrl: string) {
  const response = await fetch(
    `${baseUrl}/api/Auth/RequestToken`,
    {
      method: "POST",
      headers: {
        "Accept": "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        consumer_key: Deno.env.get("PESAPAL_CONSUMER_KEY"),
        consumer_secret: Deno.env.get("PESAPAL_CONSUMER_SECRET")
      })
    }
  );

  const data = await response.json();

  if (!response.ok || !data.token) {
    throw new Error("Pesapal authentication failed.");
  }

  return data.token;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey =
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const baseUrl = Deno.env.get("PESAPAL_BASE_URL")!;

    const authorization =
      req.headers.get("Authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return json({ error: "Authentication required." }, 401);
    }

    const userClient = createClient(
      supabaseUrl,
      anonKey,
      {
        global: {
          headers: {
            Authorization: authorization
          }
        }
      }
    );

    const {
      data: { user },
      error: authError
    } = await userClient.auth.getUser();

    if (authError || !user) {
      return json({ error: "Invalid session." }, 401);
    }

    const body = await req.json();

    const trackingId = String(
      body.order_tracking_id || ""
    ).trim();

    if (!trackingId) {
      return json({
        error: "Transaction tracking ID is required."
      }, 400);
    }

    const admin = createClient(
      supabaseUrl,
      serviceKey
    );

    // Only the owner of this payment can request verification.

    const { data: payment, error: lookupError } =
      await admin
        .from("cinema_payments")
        .select("*")
        .eq("order_tracking_id", trackingId)
        .eq("user_id", user.id)
        .maybeSingle();

    if (lookupError || !payment) {
      return json({
        error: "Payment not found for this account."
      }, 404);
    }

    const token = await getToken(baseUrl);

    const response = await fetch(
      `${baseUrl}/api/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(trackingId)}`,
      {
        headers: {
          "Authorization": `Bearer ${token}`,
          "Accept": "application/json"
        }
      }
    );

    const result = await response.json();

    if (!response.ok || result.status !== "200") {
      throw new Error("Pesapal verification failed.");
    }

    if (
      result.order_tracking_id !== trackingId ||
      result.merchant_reference !== payment.merchant_reference ||
      result.currency !== "UGX" ||
      Number(result.amount) !== Number(payment.amount)
    ) {
      throw new Error("Transaction details do not match.");
    }

    if (result.status_code === 1) {

      const { error: updateError } = await admin
        .from("cinema_payments")
        .update({ status: "completed" })
        .eq("id", payment.id);

      if (updateError) throw updateError;

      const { error: activationError } = await admin.rpc(
        "activate_cinema_payment",
        {
          p_tracking_id: trackingId
        }
      );

      if (activationError) {
        throw new Error("Subscription activation failed.");
      }

      return json({
        success: true,
        payment_status: "completed",
        message: "Payment confirmed. Subscription activated."
      });

    }

    if (result.status_code === 2) {
      await admin
        .from("cinema_payments")
        .update({ status: "failed" })
        .eq("id", payment.id);

      return json({
        success: false,
        payment_status: "failed",
        message: "Payment was not successful."
      });
    }

    if (result.status_code === 3) {
      await admin
        .from("cinema_payments")
        .update({ status: "reversed" })
        .eq("id", payment.id);

      return json({
        success: false,
        payment_status: "reversed",
        message: "Payment was reversed."
      });
    }

    return json({
      success: false,
      payment_status: "pending",
      message: "Payment is still being processed."
    });

  } catch (error) {
    console.error("Payment verification error:", error);

    return json({
      error: error instanceof Error
        ? error.message
        : "Could not verify payment."
    }, 400);
  }
});

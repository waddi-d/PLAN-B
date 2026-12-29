
import { createClient } from
  "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const plans: Record<string, number> = {
  two_days: 1000,
  three_days: 1500,
  one_week: 3000,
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
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const apiKey = Deno.env.get("INTESAPAY_API_KEY");
    const accountId = Deno.env.get("INTESAPAY_ACCOUNT_ID");

    if (!apiKey || !accountId) {
      return json({ error: "Payment configuration missing" }, 500);
    }

    const authorization = req.headers.get("Authorization");

    if (!authorization) {
      return json({ error: "Authentication required" }, 401);
    }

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
      return json({ error: "Invalid login" }, 401);
    }

    const db = createClient(supabaseUrl, serviceKey);

    const body = await req.json();

    const planId = body.plan_id;
    const phone = String(body.phone_number || "").trim();
    const customerName = String(
      body.customer_name || "WADDI Cinema Customer"
    ).slice(0, 100);

    if (!plans[planId]) {
      return json({ error: "Invalid subscription plan" }, 400);
    }

    const digits = phone.replace(/\D/g, "");

    let msisdn = "";

    if (/^256\d{9}$/.test(digits)) {
      msisdn = "+" + digits;
    } else if (/^0\d{9}$/.test(digits)) {
      msisdn = "+256" + digits.slice(1);
    } else if (/^7\d{8}$/.test(digits)) {
      msisdn = "+256" + digits;
    } else {
      return json({ error: "Invalid Uganda phone number" }, 400);
    }

    const amount = plans[planId];
    const idempotencyKey = crypto.randomUUID();

    // Save a pending payment attempt first.
    const { data: attempt, error: insertError } =
      await db.from("payment_attempts")
        .insert({
          user_id: user.id,
          plan_id: planId,
          amount,
          phone_number: msisdn,
          idempotency_key: idempotencyKey,
          status: "PENDING",
        })
        .select()
        .single();

    if (insertError) {
      throw new Error("Could not create payment record");
    }

    // TEST API only. Do not change to LIVE here.
    const paymentResponse = await fetch(
      "https://api-test.intesapay.io/api/v1/payments/mobile-money/collect",
      {
        method: "POST",
        headers: {
          "X-API-Key": apiKey,
          "Idempotency-Key": idempotencyKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          externalMerchantId: accountId,
          amount,
          currency: "UGX",
          msisdn,
          customerName,
          description: `WADDI Cinema ${planId}`,
        }),
      }
    );

    const result = await paymentResponse.json();

    if (!paymentResponse.ok || !result.reference) {
      await db.from("payment_attempts")
        .update({ status: "FAILED" })
        .eq("id", attempt.id);

      return json({
        error: "IntesaPay payment request failed",
        details: result,
      }, 400);
    }

    const { error: updateError } = await db
      .from("payment_attempts")
      .update({
        provider_reference: result.reference,
        status: result.status || "PENDING",
        updated_at: new Date().toISOString(),
      })
      .eq("id", attempt.id);

    if (updateError) {
      return json({
        error: "Payment started but its record needs reconciliation",
        reference: result.reference,
      }, 500);
    }

    return json({
      success: true,
      message: "Payment request created",
      reference: result.reference,
      status: result.status,
      amount,
      currency: "UGX",
    });

  } catch (error) {
    return json({
      error: error instanceof Error
        ? error.message
        : "Unexpected server error",
    }, 500);
  }
});

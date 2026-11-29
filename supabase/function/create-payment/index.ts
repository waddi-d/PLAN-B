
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

const plans: Record<
  string,
  { amount: number; days: number; name: string }
> = {
  two_days: { amount: 1000, days: 2, name: "2 Days" },
  three_days: { amount: 1500, days: 3, name: "3 Days" },
  one_week: { amount: 3000, days: 7, name: "1 Week" },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  let admin: ReturnType<typeof createClient> | null = null;
  let paymentId: string | null = null;

  try {
    // 1. Authenticate the CinemaVault customer.
    const authHeader = req.headers.get("Authorization");

    if (!authHeader) {
      return json({ error: "Please sign in first." }, 401);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anon = Deno.env.get("SUPABASE_ANON_KEY");
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!url || !anon || !service) {
      throw new Error("Supabase configuration is incomplete.");
    }

    const userClient = createClient(url, anon, {
      global: {
        headers: { Authorization: authHeader },
      },
    });

    const {
      data: { user },
      error: userError,
    } = await userClient.auth.getUser();

    if (userError || !user) {
      return json({ error: "Invalid session. Please sign in again." }, 401);
    }

    // 2. Read and validate the selected package.
    const body = await req.json();

    const planId = String(body.plan_id ?? "");
    const plan = plans[planId];

    if (!plan) {
      return json({ error: "Invalid subscription package." }, 400);
    }

    const phone = String(body.phone ?? "");

    if (!/^2567[0-9]{8}$/.test(phone)) {
      return json({
        error: "Enter a valid Ugandan phone number.",
      }, 400);
    }

    // MarzPay detects MTN or Airtel from the phone number.
    const selectedProvider = String(body.provider_code ?? "");

    if (
      !["mtn_momo_ug", "airtel_money_ug"].includes(selectedProvider)
    ) {
      return json({
        error: "Choose MTN or Airtel Money.",
      }, 400);
    }

    // 3. Read MarzPay credentials securely.
    const apiKey = Deno.env.get("MARZPAY_API_KEY");
    const apiSecret = Deno.env.get("MARZPAY_API_SECRET");

    if (!apiKey || !apiSecret) {
      throw new Error("MarzPay API credentials are not configured.");
    }

    // 4. Create the Supabase admin client.
    admin = createClient(url, service);

    // Generate a UUID v4 for MarzPay's required unique reference.
    paymentId = crypto.randomUUID();

    // 5. Save a pending payment before requesting collection.
    const { error: insertError } = await admin
      .from("payments")
      .insert({
        id: paymentId,
        user_id: user.id,
        plan_id: planId,
        amount_ugx: plan.amount,
        provider_code: selectedProvider,
        phone_number: phone,
        status: "pending",
        merchant_reference: paymentId,
        provider_message: "Preparing MarzPay payment request.",
      });

    if (insertError) throw insertError;

    // 6. Prepare MarzPay authentication.
    const credentials = btoa(`${apiKey}:${apiSecret}`);

    const callbackUrl =
      `${url}/functions/v1/marzpay-webhook`;

    // 7. Request mobile money collection from MarzPay.
    const response = await fetch(
      "https://wallet.wearemarz.com/api/v1/collect-money",
      {
        method: "POST",
        headers: {
          "Authorization": `Basic ${credentials}`,
          "Content-Type": "application/json",
          "Accept": "application/json",
        },
        body: JSON.stringify({
          amount: plan.amount,
          phone_number: `+${phone}`,
          country: "UG",
          reference: paymentId,
          description: `CinemaVault ${plan.name} movie access`,
          callback_url: callbackUrl,
          metadata: [
            { orderId: paymentId },
            { customerId: user.id },
          ],
        }),
      }
    );

    const result = await response.json();

    const transaction = result?.data?.transaction;

    if (
      !response.ok ||
      result?.status !== "success" ||
      !transaction?.uuid ||
      transaction.reference !== paymentId
    ) {
      const message =
        result?.message || "MarzPay could not initialize payment.";

      await admin
        .from("payments")
        .update({
          status: "failed",
          provider_message: message,
        })
        .eq("id", paymentId)
        .eq("status", "pending");

      return json({ error: message }, 502);
    }

    // 8. Save the MarzPay transaction reference.
    const { error: updateError } = await admin
      .from("payments")
      .update({
        internal_reference: transaction.uuid,
        merchant_reference: paymentId,
        provider_message: "MarzPay payment request sent. Awaiting confirmation.",
      })
      .eq("id", paymentId)
      .eq("status", "pending");

    if (updateError) throw updateError;

    // 9. Tell CinemaVault that the payment request was sent.
    return json({
      ok: true,
      payment_id: paymentId,
      message:
        `A UGX ${plan.amount.toLocaleString("en-UG")} payment request ` +
        `has been sent to ${phone}. Approve the prompt on your phone. ` +
        "Your movie access activates after MarzPay confirms payment.",
    });

  } catch (error) {
    console.error("MarzPay create-payment error:", error);

    // Mark an existing unfinished payment as failed.
    if (admin && paymentId) {
      const { error: updateError } = await admin
        .from("payments")
        .update({
          status: "failed",
          provider_message: "Payment initialization failed.",
        })
        .eq("id", paymentId)
        .eq("status", "pending");

      if (updateError) {
        console.error("Could not update failed payment:", updateError);
      }
    }

    return json({
      error: error instanceof Error
        ? error.message
        : "Payment request failed.",
    }, 500);
  }
});

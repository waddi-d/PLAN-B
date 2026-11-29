
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// CinemaVault - MarzPay Payment Webhook

const plans: Record<string, { amount: number; days: number }> = {
  two_days: { amount: 1000, days: 2 },
  three_days: { amount: 1500, days: 3 },
  one_week: { amount: 3000, days: 7 },
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;

  let result = 0;

  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }

  return result === 0;
}

async function verifySignature(
  rawBody: string,
  timestamp: string,
  signatureHeader: string,
  secret: string
): Promise<boolean> {
  if (!timestamp || !signatureHeader || !secret) return false;

  const timestampNumber = Number(timestamp);

  if (
    !Number.isFinite(timestampNumber) ||
    Math.abs(Date.now() / 1000 - timestampNumber) > 300
  ) {
    return false;
  }

  const match = signatureHeader.match(/(?:^|,)v1=([a-f0-9]{64})(?:,|$)/i);

  if (!match) return false;

  const signatureTimestamp = signatureHeader.match(
    /(?:^|,)t=(\d+)(?:,|$)/
  );

  if (signatureTimestamp && signatureTimestamp[1] !== timestamp) {
    return false;
  }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signedData = `${timestamp}.${rawBody}`;

  const expectedBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(signedData)
  );

  return safeEqual(toHex(expectedBuffer), match[1].toLowerCase());
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    // Read the original request body for signature verification.
    const rawBody = await req.text();

    const signingSecret = Deno.env.get("MARZPAY_WEBHOOK_SECRET");

    if (!signingSecret) {
      console.error("MARZPAY_WEBHOOK_SECRET is missing.");
      return json({ error: "Webhook is not configured." }, 500);
    }

    const timestamp = req.headers.get("X-MarzPay-Timestamp") ?? "";
    const signature = req.headers.get("X-MarzPay-Signature") ?? "";

    const validSignature = await verifySignature(
      rawBody,
      timestamp,
      signature,
      signingSecret
    );

    if (!validSignature) {
      return json({ error: "Invalid webhook signature." }, 401);
    }

    const payload = JSON.parse(rawBody);

    // Supports direct callbacks and dashboard webhook envelopes.
    const event = payload.data ?? payload;

    const eventType = payload.event_type ?? event.event_type;
    const transaction = event.transaction;

    if (!transaction?.reference || !transaction?.status) {
      return json({ error: "Invalid transaction data." }, 400);
    }

    // Ignore unrelated transaction types.
    if (!String(eventType || "").startsWith("collection.")) {
      return json({ received: true, ignored: true });
    }

    const reference = String(transaction.reference);
    const transactionStatus = String(transaction.status).toLowerCase();

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !serviceKey) {
      throw new Error("Supabase environment variables are missing.");
    }

    const admin = createClient(supabaseUrl, serviceKey);

    // Find the original payment using the reference supplied
    // when creating the MarzPay collection.
    const { data: payment, error: paymentError } = await admin
      .from("payments")
      .select("id,user_id,plan_id,amount_ugx,status")
      .eq("id", reference)
      .maybeSingle();

    if (paymentError) throw paymentError;

    if (!payment) {
      console.error("Payment reference not found:", reference);
      return json({ error: "Payment not found." }, 404);
    }

    // Check that the callback amount and currency match the order.
    const receivedAmount = Number(transaction.amount?.raw);
    const currency = String(transaction.amount?.currency ?? "");

    if (
      !Number.isFinite(receivedAmount) ||
      receivedAmount !== Number(payment.amount_ugx) ||
      currency !== "UGX"
    ) {
      console.error("Payment amount or currency mismatch:", reference);
      return json({ error: "Payment details do not match." }, 400);
    }

    // Handle failed and cancelled payments.
    if (
      transactionStatus === "failed" ||
      transactionStatus === "cancelled"
    ) {
      if (payment.status === "completed") {
        return json({ received: true, alreadyCompleted: true });
      }

      const { error } = await admin
        .from("payments")
        .update({
          status: "failed",
          provider_message: `MarzPay payment ${transactionStatus}`,
        })
        .eq("id", payment.id)
        .in("status", ["pending", "processing"]);

      if (error) throw error;

      return json({ received: true, status: "failed" });
    }

    // Only completed collections can activate subscriptions.
    if (
      transactionStatus !== "completed" ||
      eventType !== "collection.completed"
    ) {
      return json({ received: true, ignored: true });
    }

    // Prevent duplicate callbacks from activating access twice.
    if (payment.status === "completed") {
      return json({ received: true, alreadyCompleted: true });
    }

    if (payment.status !== "pending") {
      return json({
        received: true,
        message: "Payment is already being processed.",
      });
    }

    // Claim the pending payment before activating access.
    const { data: claimed, error: claimError } = await admin
      .from("payments")
      .update({ status: "processing" })
      .eq("id", payment.id)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();

    if (claimError) throw claimError;

    if (!claimed) {
      return json({ received: true, alreadyProcessing: true });
    }

    const plan = plans[payment.plan_id];

    if (!plan || plan.amount !== Number(payment.amount_ugx)) {
      await admin
        .from("payments")
        .update({ status: "pending" })
        .eq("id", payment.id)
        .eq("status", "processing");

      throw new Error("Invalid subscription package.");
    }

    try {
      // Extend from the current expiry if the customer
      // already has active access.
      const { data: existing, error: existingError } = await admin
        .from("subscriptions")
        .select("expires_at")
        .eq("user_id", payment.user_id)
        .eq("status", "active")
        .order("expires_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (existingError) throw existingError;

      const now = Date.now();

      const existingExpiry = existing?.expires_at
        ? new Date(existing.expires_at).getTime()
        : 0;

      const startTime = Math.max(now, existingExpiry);

      const expiresAt = new Date(
        startTime + plan.days * 24 * 60 * 60 * 1000
      ).toISOString();

      // Activate the subscription.
      const { error: subscriptionError } = await admin
        .from("subscriptions")
        .insert({
          user_id: payment.user_id,
          status: "active",
          expires_at: expiresAt,
        });

      if (subscriptionError) throw subscriptionError;

      // Record the successful payment.
      const { error: updateError } = await admin
        .from("payments")
        .update({
          status: "completed",
          internal_reference: String(transaction.uuid ?? ""),
          provider_message: "Payment confirmed by MarzPay.",
        })
        .eq("id", payment.id)
        .eq("status", "processing");

      if (updateError) throw updateError;

      console.log("CinemaVault subscription activated:", payment.user_id);

      return json({
        received: true,
        success: true,
        message: "Payment verified and subscription activated.",
      });

    } catch (error) {
      // Allow a retry if activation failed before completion.
      await admin
        .from("payments")
        .update({ status: "pending" })
        .eq("id", payment.id)
        .eq("status", "processing");

      throw error;
    }

  } catch (error) {
    console.error("MarzPay webhook error:", error);

    return json({
      error: error instanceof Error
        ? error.message
        : "Webhook processing failed.",
    }, 500);
  }
});

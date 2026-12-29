
import { createClient } from
  "https://esm.sh/@supabase/supabase-js@2";

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function verifySignature(
  rawBody: string,
  signature: string,
  secret: string
): Promise<boolean> {
  try {
    const parts = Object.fromEntries(
      signature.split(",").map((part) => part.split("="))
    );

    const timestamp = parts.t;
    const received = parts.v1;

    if (!timestamp || !received) return false;

    const time = Number(timestamp);

    if (
      !Number.isFinite(time) ||
      Math.abs(Date.now() / 1000 - time) > 300
    ) {
      return false;
    }

    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );

    const signed = await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`${timestamp}.${rawBody}`)
    );

    const expected = Array.from(
      new Uint8Array(signed)
    ).map((b) => b.toString(16).padStart(2, "0")).join("");

    if (expected.length !== received.length) return false;

    let difference = 0;

    for (let i = 0; i < expected.length; i++) {
      difference |= expected.charCodeAt(i) ^
        received.toLowerCase().charCodeAt(i);
    }

    return difference === 0;
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return response({ error: "Method not allowed" }, 405);
  }

  try {
    const apiKey = Deno.env.get("INTESAPAY_API_KEY");
    const webhookSecret = Deno.env.get(
      "INTESAPAY_WEBHOOK_SECRET"
    );

    if (!apiKey || !webhookSecret) {
      return response({ error: "Missing configuration" }, 500);
    }

    const rawBody = await req.text();

    const signature = req.headers.get("IntesaPay-Signature");

    if (!signature) {
      return response({ error: "Missing signature" }, 401);
    }

    const valid = await verifySignature(
      rawBody,
      signature,
      webhookSecret
    );

    if (!valid) {
      return response({ error: "Invalid signature" }, 401);
    }

    const event = JSON.parse(rawBody);
    const reference = event.data?.reference;

    if (!reference) {
      return response({ error: "Missing payment reference" }, 400);
    }

    const deliveryId =
      req.headers.get("IntesaPay-Delivery") || event.id;

    if (!deliveryId) {
      return response({ error: "Missing delivery ID" }, 400);
    }

    // Confirm the payment with IntesaPay.
    const check = await fetch(
      `https://api-test.intesapay.io/api/v1/payments/${encodeURIComponent(reference)}`,
      {
        headers: {
          "X-API-Key": apiKey,
        },
      }
    );

    if (!check.ok) {
      return response({ error: "Payment verification failed" }, 502);
    }

    const payment = await check.json();

    const allowedStatuses = [
      "SUCCESSFUL",
      "FAILED",
      "CANCELLED",
      "PENDING",
      "PROCESSING",
    ];

    if (!allowedStatuses.includes(payment.status)) {
      return response({ error: "Unknown payment status" }, 400);
    }

    const db = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: attempt, error: lookupError } = await db
      .from("payment_attempts")
      .select("id,status")
      .eq("provider_reference", reference)
      .maybeSingle();

    if (lookupError || !attempt) {
      return response({ error: "Payment record not found" }, 404);
    }

    // Do not downgrade a previously successful payment.
    if (attempt.status === "SUCCESSFUL" &&
        payment.status !== "SUCCESSFUL") {
      return response({ received: true, unchanged: true });
    }

    const { error: updateError } = await db
      .from("payment_attempts")
      .update({
        status: payment.status,
        updated_at: new Date().toISOString(),
      })
      .eq("id", attempt.id);

    if (updateError) {
      return response({ error: "Database update failed" }, 500);
    }

    return response({
      received: true,
      reference,
      status: payment.status,
      delivery_id: deliveryId,
    });

  } catch {
    return response({ error: "Webhook processing failed" }, 500);
  }
});

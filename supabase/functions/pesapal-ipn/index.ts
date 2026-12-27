
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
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
  let trackingId = "";
  let merchantReference = "";
  let notificationType = "IPNCHANGE";

  try {
    const url = new URL(req.url);

    if (req.method === "GET") {
      trackingId =
        url.searchParams.get("OrderTrackingId") || "";

      merchantReference =
        url.searchParams.get("OrderMerchantReference") || "";

      notificationType =
        url.searchParams.get("OrderNotificationType") || "IPNCHANGE";

    } else if (req.method === "POST") {
      const body = await req.json();

      trackingId = body.OrderTrackingId || "";
      merchantReference =
        body.OrderMerchantReference || "";

      notificationType =
        body.OrderNotificationType || "IPNCHANGE";

    } else {
      return json({ status: 500 }, 405);
    }

    if (!trackingId || !merchantReference) {
      return json({ status: 500 }, 400);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey =
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const baseUrl = Deno.env.get("PESAPAL_BASE_URL")!;

    const admin = createClient(
      supabaseUrl,
      serviceKey
    );

    // Find the original payment.

    const { data: payment, error: lookupError } =
      await admin
        .from("cinema_payments")
        .select("*")
        .eq("order_tracking_id", trackingId)
        .eq("merchant_reference", merchantReference)
        .maybeSingle();

    if (lookupError || !payment) {
      throw new Error("Payment record not found.");
    }

    // Always verify with Pesapal.
    // Never trust the notification by itself.

    const token = await getToken(baseUrl);

    const statusResponse = await fetch(
      `${baseUrl}/api/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(trackingId)}`,
      {
        headers: {
          "Authorization": `Bearer ${token}`,
          "Accept": "application/json"
        }
      }
    );

    const result = await statusResponse.json();

    if (!statusResponse.ok || result.status !== "200") {
      throw new Error("Could not verify payment with Pesapal.");
    }

    // Confirm that the response matches our stored order.

    if (
      result.order_tracking_id !== trackingId ||
      result.merchant_reference !== merchantReference ||
      result.currency !== "UGX" ||
      Number(result.amount) !== Number(payment.amount)
    ) {
      throw new Error("Payment details do not match.");
    }

    if (result.status_code === 1) {

      // Completed payment.

      const { error: updateError } = await admin
        .from("cinema_payments")
        .update({
          status: "completed"
        })
        .eq("id", payment.id);

      if (updateError) throw updateError;

      // The SQL function protects against duplicate activation.

      const { error: activationError } = await admin.rpc(
        "activate_cinema_payment",
        {
          p_tracking_id: trackingId
        }
      );

      if (activationError) {
        console.error(activationError);
        throw new Error("Subscription activation failed.");
      }

    } else if (result.status_code === 2) {

      await admin
        .from("cinema_payments")
        .update({ status: "failed" })
        .eq("id", payment.id);

    } else if (result.status_code === 3) {

      await admin
        .from("cinema_payments")
        .update({ status: "reversed" })
        .eq("id", payment.id);

    }

    return json({
      orderNotificationType: notificationType,
      orderTrackingId: trackingId,
      orderMerchantReference: merchantReference,
      status: 200
    });

  } catch (error) {
    console.error("Pesapal IPN error:", error);

    return json({
      orderNotificationType: notificationType,
      orderTrackingId: trackingId,
      orderMerchantReference: merchantReference,
      status: 500
    }, 500);
  }
});

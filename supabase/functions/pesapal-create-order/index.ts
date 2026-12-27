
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

const plans: Record<string, {
  name: string;
  amount: number;
  duration: number;
}> = {
  two_days: {
    name: "2 Days",
    amount: 1000,
    duration: 2
  },
  three_days: {
    name: "3 Days",
    amount: 1500,
    duration: 3
  },
  one_week: {
    name: "1 Week",
    amount: 3000,
    duration: 7
  }
};

async function getPesapalToken(baseUrl: string) {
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

  return data.token as string;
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
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const consumerKey = Deno.env.get("PESAPAL_CONSUMER_KEY");
    const consumerSecret = Deno.env.get("PESAPAL_CONSUMER_SECRET");
    const ipnId = Deno.env.get("PESAPAL_IPN_ID");
    const baseUrl = Deno.env.get("PESAPAL_BASE_URL");
    const callbackUrl = Deno.env.get("CINEMA_CALLBACK_URL");

    if (
      !consumerKey ||
      !consumerSecret ||
      !ipnId ||
      !baseUrl ||
      !callbackUrl
    ) {
      throw new Error("Pesapal server configuration is incomplete.");
    }

    const authHeader = req.headers.get("Authorization");

    if (!authHeader?.startsWith("Bearer ")) {
      return json({ error: "Please sign in first." }, 401);
    }

    const userClient = createClient(
      supabaseUrl,
      anonKey,
      {
        global: {
          headers: {
            Authorization: authHeader
          }
        }
      }
    );

    const {
      data: { user },
      error: authError
    } = await userClient.auth.getUser();

    if (authError || !user) {
      return json({ error: "Invalid user session." }, 401);
    }

    const { plan_id } = await req.json();

    const plan = plans[plan_id];

    if (!plan) {
      return json({ error: "Invalid subscription package." }, 400);
    }

    const admin = createClient(
      supabaseUrl,
      serviceKey
    );

    const merchantReference =
      `CINEMA-${crypto.randomUUID()}`;

    // Save pending payment before contacting Pesapal.

    const { error: insertError } = await admin
      .from("cinema_payments")
      .insert({
        user_id: user.id,
        merchant_reference: merchantReference,
        plan_id,
        amount: plan.amount,
        duration_days: plan.duration,
        status: "pending"
      });

    if (insertError) {
      console.error(insertError);
      throw new Error("Could not create payment record.");
    }

    const token = await getPesapalToken(baseUrl);

    const fullName = String(
      user.user_metadata?.full_name || "Cinema Customer"
    ).trim().split(/\s+/);

    const firstName = fullName[0] || "Cinema";
    const lastName = fullName.slice(1).join(" ") || "Customer";

    const pesapalResponse = await fetch(
      `${baseUrl}/api/Transactions/SubmitOrderRequest`,
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token}`,
          "Accept": "application/json",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          id: merchantReference,
          currency: "UGX",
          amount: plan.amount,
          description: `WADDI PRO CINEMA - ${plan.name}`,
          callback_url: callbackUrl,
          cancellation_url: callbackUrl,
          notification_id: ipnId,
          billing_address: {
            email_address: user.email,
            country_code: "UG",
            first_name: firstName,
            last_name: lastName
          }
        })
      }
    );

    const order = await pesapalResponse.json();

    if (
      !pesapalResponse.ok ||
      order.status !== "200" ||
      !order.order_tracking_id ||
      !order.redirect_url
    ) {
      await admin
        .from("cinema_payments")
        .update({ status: "failed" })
        .eq("merchant_reference", merchantReference);

      console.error("Pesapal order error:", order);

      throw new Error(
        order.error?.message || "Pesapal could not create the order."
      );
    }

    const { error: updateError } = await admin
      .from("cinema_payments")
      .update({
        order_tracking_id: order.order_tracking_id
      })
      .eq("merchant_reference", merchantReference);

    if (updateError) {
      console.error(updateError);
      throw new Error("Could not save Pesapal transaction reference.");
    }

    return json({
      success: true,
      redirect_url: order.redirect_url,
      order_tracking_id: order.order_tracking_id,
      merchant_reference: merchantReference,
      message: "Pesapal checkout created successfully."
    });

  } catch (error) {
    console.error("Create order error:", error);

    return json({
      error: error instanceof Error
        ? error.message
        : "Payment creation failed."
    }, 400);
  }
});

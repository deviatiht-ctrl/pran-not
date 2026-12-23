import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, handleCors } from '../_shared/cors.ts';

serve(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;

  try {
    const authHeader = req.headers.get('Authorization') || '';
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseAnon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const userClient = createClient(supabaseUrl, supabaseAnon, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userErr } = await userClient.auth.getUser();
    if (userErr || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { plan_id, return_url } = await req.json();
    if (!plan_id) {
      return new Response(JSON.stringify({ error: 'plan_id is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const admin = createClient(supabaseUrl, serviceKey);

    const { data: plan, error: planErr } = await admin
      .from('pran_not_plans')
      .select('*')
      .eq('id', plan_id)
      .eq('is_active', true)
      .single();

    if (planErr || !plan) {
      return new Response(JSON.stringify({ error: 'Plan not found' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: sub } = await admin
      .from('pran_not_subscriptions')
      .select('id')
      .eq('user_id', user.id)
      .maybeSingle();

    const reference = `PN-${plan.id.toUpperCase()}-${Date.now()}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

    const { data: payment, error: payErr } = await admin
      .from('pran_not_payments')
      .insert({
        user_id: user.id,
        subscription_id: sub?.id || null,
        plan_id: plan.id,
        amount_gds: plan.price_gds,
        currency: 'HTG',
        provider: 'plopplop',
        provider_reference: reference,
        status: 'pending',
        metadata: { email: user.email, return_url: return_url || null },
      })
      .select()
      .single();

    if (payErr) throw payErr;

    const clientId = Deno.env.get('PLOPPLOP_CLIENT_ID') || '';
    const privateKey = Deno.env.get('PLOPPLOP_PRIVATE_KEY') || '';
    const apiUrl = Deno.env.get('PLOPPLOP_API_URL') || 'https://paymplopplop.com/api/v1/payments';
    const webhookUrl = `${supabaseUrl}/functions/v1/plopplop-webhook`;

    let checkoutUrl: string | null = null;
    let providerTxId: string | null = null;
    let gatewayWarning: string | null = null;

    if (clientId && privateKey) {
      try {
        const ppRes = await fetch(apiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Client-Id': clientId,
            'X-Private-Key': privateKey,
            'Authorization': `Bearer ${privateKey}`,
          },
          body: JSON.stringify({
            client_id: clientId,
            amount: plan.price_gds,
            currency: 'HTG',
            reference,
            description: `Pran Nòt - ${plan.name_ht} (${plan.price_gds} GDS)`,
            customer_email: user.email,
            callback_url: webhookUrl,
            return_url: return_url || `${req.headers.get('origin') || ''}/pages/plans.html?ref=${reference}`,
            metadata: { user_id: user.id, plan_id: plan.id, payment_id: payment.id },
          }),
        });

        const ppData = await ppRes.json().catch(() => ({}));
        if (ppRes.ok) {
          checkoutUrl = ppData.checkout_url || ppData.payment_url || ppData.url || ppData.data?.checkout_url || null;
          providerTxId = ppData.transaction_id || ppData.id || ppData.data?.id || null;
          if (providerTxId) {
            await admin
              .from('pran_not_payments')
              .update({ provider_tx_id: String(providerTxId), metadata: { ...payment.metadata, gateway_response: ppData } })
              .eq('id', payment.id);
          }
        } else {
          gatewayWarning = ppData.message || ppData.error || `PlopPlop HTTP ${ppRes.status}`;
        }
      } catch (err) {
        gatewayWarning = err instanceof Error ? err.message : 'PlopPlop gateway unreachable';
      }
    } else {
      gatewayWarning = 'PLOPPLOP_CLIENT_ID / PLOPPLOP_PRIVATE_KEY not configured';
    }

    return new Response(
      JSON.stringify({
        payment_id: payment.id,
        reference,
        amount_gds: plan.price_gds,
        checkout_url: checkoutUrl,
        provider_tx_id: providerTxId,
        gateway_warning: gatewayWarning,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Internal error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});

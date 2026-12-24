import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { handleOptions, jsonResponse, errorResponse } from '../_shared/cors.ts';

Deno.serve(async (req) => {
  const opt = handleOptions(req);
  if (opt) return opt;

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const admin = createClient(supabaseUrl, serviceKey);

    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
    if (!token) return errorResponse('unauthorized', 'Missing token', 401);

    const { data: { user }, error: userErr } = await admin.auth.getUser(token);
    if (userErr || !user) {
      return errorResponse('unauthorized', userErr?.message || 'Invalid token', 401);
    }

    const { plan_id, payment_method = 'moncash' } = await req.json();
    if (!plan_id) {
      return errorResponse('bad_request', 'plan_id is required', 400);
    }

    const { data: plan, error: planErr } = await admin
      .from('pran_not_plans')
      .select('*')
      .eq('id', plan_id)
      .eq('is_active', true)
      .single();

    if (planErr || !plan) {
      return errorResponse('not_found', 'Plan not found', 404);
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
        provider: String(payment_method).toLowerCase(),
        provider_reference: reference,
        status: 'pending',
        metadata: { email: user.email, payment_method },
      })
      .select()
      .single();

    if (payErr) throw payErr;

    const clientId = Deno.env.get('PLOPPLOP_CLIENT_ID') || '';
    const apiUrl = 'https://plopplop.solutionip.app/api/paiement-marchand';

    const ppRes = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        refference_id: reference,
        montant: plan.price_gds,
        payment_method: String(payment_method).toLowerCase(),
      }),
    });

    const ppData = await ppRes.json().catch(() => ({}));
    if (!ppRes.ok || !ppData.status) {
      return errorResponse(
        'gateway_error',
        ppData.message || ppData.error || `PlopPlop HTTP ${ppRes.status}`,
        502,
      );
    }

    const checkoutUrl = ppData.url || null;
    const providerTxId = ppData.transaction_id ? String(ppData.transaction_id) : null;

    if (providerTxId) {
      await admin
        .from('pran_not_payments')
        .update({
          provider_tx_id: providerTxId,
          metadata: { ...payment.metadata, gateway_response: ppData },
        })
        .eq('id', payment.id);
    }

    return jsonResponse({
      payment_id: payment.id,
      reference,
      amount_gds: plan.price_gds,
      checkout_url: checkoutUrl,
      provider_tx_id: providerTxId,
    });
  } catch (err) {
    return errorResponse('internal_error', err instanceof Error ? err.message : 'Internal error', 500);
  }
});

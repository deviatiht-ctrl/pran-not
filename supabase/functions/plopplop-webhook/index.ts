import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { handleOptions, jsonResponse, errorResponse } from '../_shared/cors.ts';

Deno.serve(async (req) => {
  const opt = handleOptions(req);
  if (opt) return opt;

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const admin = createClient(supabaseUrl, serviceKey);

    const payload = await req.json();
    const tx = payload.transaction || {};
    const reference = tx.reference_id || payload.refference_id || payload.reference || payload.provider_reference;
    const statusRaw = String(tx.new_status || tx.status || payload.trans_status || payload.status || '').toLowerCase();
    const txId = tx.transaction_id || payload.transaction_id || payload.id || null;

    if (!reference) {
      return new Response(JSON.stringify({ error: 'Missing reference' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: payment, error: payErr } = await admin
      .from('pran_not_payments')
      .select('*, pran_not_plans(duration_days)')
      .eq('provider_reference', reference)
      .single();

    if (payErr || !payment) {
      return new Response(JSON.stringify({ error: 'Payment not found' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const isSuccess = ['ok', 'completed', 'paid', 'success', 'succeeded', 'approved'].includes(statusRaw);
    const isFailed = ['failed', 'cancelled', 'canceled', 'rejected', 'expired'].includes(statusRaw);

    if (isSuccess && payment.status !== 'completed') {
      const now = new Date();
      const days = payment.pran_not_plans?.duration_days || 30;
      const periodEnd = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

      await admin
        .from('pran_not_payments')
        .update({
          status: 'completed',
          provider_tx_id: txId ? String(txId) : payment.provider_tx_id,
          paid_at: now.toISOString(),
          metadata: { ...payment.metadata, webhook_payload: payload },
        })
        .eq('id', payment.id);

      await admin
        .from('pran_not_subscriptions')
        .upsert(
          {
            user_id: payment.user_id,
            plan_id: payment.plan_id,
            status: 'active',
            current_period_start: now.toISOString(),
            current_period_end: periodEnd.toISOString(),
            cancelled_at: null,
          },
          { onConflict: 'user_id' },
        );
    } else if (isFailed && payment.status === 'pending') {
      await admin
        .from('pran_not_payments')
        .update({
          status: 'failed',
          metadata: { ...payment.metadata, webhook_payload: payload },
        })
        .eq('id', payment.id);
    }

    return new Response(JSON.stringify({ ok: true, reference }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Internal error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});

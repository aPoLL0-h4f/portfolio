// Supabase Edge Function: receives SePay incoming bank transfer webhooks
// and unlocks PRO/MAX subscriptions automatically via process_sepay_payment RPC.
//
// Required Edge Function secrets:
//   SEPAY_API_KEY              (matching the API Key configured in SePay Webhook settings)
//   SUPABASE_URL               (auto-injected by Supabase)
//   SUPABASE_SERVICE_ROLE_KEY  (auto-injected by Supabase)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { verifySepayAuth, parseSepayPayload } from './logic.mjs';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return json({ success: false, error: 'method_not_allowed' }, 405);
  }

  const expectedKey = Deno.env.get('SEPAY_API_KEY') ?? '';
  if (!expectedKey) {
    console.error('SEPAY_API_KEY is not configured');
    return json({ success: false, error: 'server_misconfigured' }, 500);
  }

  if (!verifySepayAuth(req.headers.get('Authorization'), expectedKey)) {
    return json({ success: false, error: 'unauthorized' }, 401);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ success: false, error: 'invalid_json' }, 400);
  }

  const parsed = parseSepayPayload(body);
  if (!parsed.ok) {
    // Return 200 for ignored transfers (outgoing or unrelated bank transfers) so SePay stops retrying
    return json({ success: true, ignored: true, reason: parsed.reason }, parsed.ignored ? 200 : 400);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  const { data, error } = await supabase.rpc('process_sepay_payment', {
    p_tx_id: parsed.txId,
    p_order_code: parsed.orderCode,
    p_amount: parsed.amount
  });

  if (error) {
    console.error('process_sepay_payment failed:', error);
    return json({ success: false, error: 'db_error' }, 500);
  }

  return json({ success: true, result: data }, 200);
});

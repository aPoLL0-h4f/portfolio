// Pure SePay webhook parsing & authentication helpers (shared by Deno Edge Function and Node tests).

export const ORDER_CODE_RE = /\b(VNX[A-Z0-9]{6})\b/i;

export function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

// SePay sends `Authorization: Apikey <YOUR_SECRET>` (also accept Bearer for manual curl testing)
export function verifySepayAuth(authHeader, expectedKey) {
  if (!expectedKey || typeof authHeader !== 'string') return false;
  const trimmed = authHeader.trim();
  const match = trimmed.match(/^(?:Apikey|Bearer)\s+(.+)$/i);
  if (!match) return false;
  return timingSafeEqual(match[1].trim(), expectedKey.trim());
}

export function extractOrderCode(content, codeField) {
  for (const candidate of [codeField, content]) {
    if (typeof candidate !== 'string') continue;
    // Match even when VCB concatenates with dots/slashes like "MBVCB.12345.VNX7K3M9.CT"
    const m = candidate.toUpperCase().match(/(?:^|[^A-Z0-9])(VNX[A-Z0-9]{6})(?:$|[^A-Z0-9])/);
    if (m) return m[1];
  }
  return null;
}

export function parseSepayPayload(body) {
  if (!body || typeof body !== 'object') {
    return { ok: false, reason: 'invalid_json' };
  }
  if (body.transferType !== 'in') {
    return { ok: false, ignored: true, reason: 'not_incoming_transfer' };
  }
  const amount = Number(body.transferAmount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, reason: 'invalid_amount' };
  }
  const txId = body.id !== undefined && body.id !== null ? String(body.id).trim() : '';
  if (!txId) {
    return { ok: false, reason: 'missing_tx_id' };
  }
  const orderCode = extractOrderCode(body.content, body.code);
  if (!orderCode) {
    return { ok: false, ignored: true, reason: 'no_order_code' };
  }
  return {
    ok: true,
    txId,
    orderCode,
    amount: Math.floor(amount)
  };
}

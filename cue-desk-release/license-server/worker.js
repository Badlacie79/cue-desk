// Cue Desk Trial & License Server (Cloudflare Worker — free tier)
//
// Endpoints:
//   GET  /health   -> simple health check
//   POST /trial    -> { email, machineId } -> issues a 1-per-machine / 1-per-email signed 7-day trial token
//   POST /activate -> { key, machineId, machineName } -> verifies with Lemon Squeezy and issues permanent token
//
// Required Cloudflare Secrets / Bindings (see SETUP-GUIDE.md):
//   - KV namespace binding: TRIALS_KV
//   - Secret: PRIVATE_KEY_PKCS8_B64 (from `node scripts/generate-keys.mjs`)
//   - Optional var: LEMON_PRODUCT_ID (restricts keys to your Cue Desk product ID on Lemon Squeezy)

const TRIAL_MS = 7 * 24 * 60 * 60 * 1000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}

function b64ToBytes(b64) {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function signToken(payload, privateKeyPkcs8B64) {
  const keyBytes = b64ToBytes(privateKeyPkcs8B64);
  const key = await crypto.subtle.importKey('pkcs8', keyBytes, { name: 'Ed25519' }, false, ['sign']);
  const payloadB64 = bytesToB64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sigBuf = await crypto.subtle.sign('Ed25519', key, new TextEncoder().encode(payloadB64));
  return `${payloadB64}.${bytesToB64Url(new Uint8Array(sigBuf))}`;
}

async function handleTrial(body, env) {
  const email = String(body.email || '').trim().toLowerCase();
  const machineId = String(body.machineId || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ ok: false, error: 'Please enter a valid email address.' }, 400);
  }
  if (!/^[0-9a-f]{32,128}$/.test(machineId)) {
    return json({ ok: false, error: 'Invalid computer ID.' }, 400);
  }

  const machineKey = `trial:machine:${machineId}`;
  const emailKey = `trial:email:${await sha256Hex(email)}`;
  const [existingMachine, existingEmail] = await Promise.all([
    env.TRIALS_KV.get(machineKey, 'json'),
    env.TRIALS_KV.get(emailKey, 'json'),
  ]);

  const now = Date.now();

  // If the same computer + email reinstalls within their original 7-day window, restore their original expiry
  if (existingMachine) {
    if (existingMachine.email === email && existingMachine.expiresAt > now) {
      const token = await signToken(
        { type: 'trial', email, machineId, iat: existingMachine.startedAt, exp: existingMachine.expiresAt },
        env.PRIVATE_KEY_PKCS8_B64
      );
      return json({ ok: true, token, restored: true });
    }
    return json(
      { ok: false, error: 'A 7-day free trial has already been used on this computer. Please enter a license key to unlock.' },
      403
    );
  }

  if (existingEmail) {
    return json(
      { ok: false, error: 'A 7-day free trial has already been used with this email address. Please enter a license key to unlock.' },
      403
    );
  }

  const record = {
    email,
    machineId,
    platform: String(body.platform || ''),
    startedAt: now,
    expiresAt: now + TRIAL_MS,
  };

  await Promise.all([
    env.TRIALS_KV.put(machineKey, JSON.stringify(record)),
    env.TRIALS_KV.put(emailKey, JSON.stringify(record)),
  ]);

  const token = await signToken(
    { type: 'trial', email, machineId, iat: record.startedAt, exp: record.expiresAt },
    env.PRIVATE_KEY_PKCS8_B64
  );
  return json({ ok: true, token });
}

async function handleActivate(body, env) {
  const key = String(body.key || '').trim();
  const machineId = String(body.machineId || '').trim().toLowerCase();
  const machineName = String(body.machineName || 'Cue Desk').slice(0, 80);

  if (!key || key.length < 8) {
    return json({ ok: false, error: 'Please paste a valid license key.' }, 400);
  }
  if (!/^[0-9a-f]{32,128}$/.test(machineId)) {
    return json({ ok: false, error: 'Invalid computer ID.' }, 400);
  }

  const licRecordKey = `lic:${machineId}:${await sha256Hex(key)}`;
  const existing = await env.TRIALS_KV.get(licRecordKey, 'json');

  // If this computer already activated this exact key, re-validate without using another activation slot
  const endpoint = existing?.instanceId
    ? 'https://api.lemonsqueezy.com/v1/licenses/validate'
    : 'https://api.lemonsqueezy.com/v1/licenses/activate';

  const form = new URLSearchParams({ license_key: key });
  if (existing?.instanceId) {
    form.set('instance_id', existing.instanceId);
  } else {
    form.set('instance_name', `${machineName} (${machineId.slice(0, 8)})`);
  }

  const lsRes = await fetch(endpoint, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  const lsData = await lsRes.json().catch(() => ({}));

  const isValid = existing?.instanceId ? Boolean(lsData.valid) : Boolean(lsData.activated);
  if (!lsRes.ok || !isValid) {
    return json({ ok: false, error: lsData.error || 'That license key is not valid or has reached its activation limit.' }, 403);
  }

  if (env.LEMON_PRODUCT_ID && String(lsData.meta?.product_id || '') !== String(env.LEMON_PRODUCT_ID)) {
    return json({ ok: false, error: 'This license key belongs to a different product.' }, 403);
  }

  const email = lsData.meta?.customer_email || existing?.email || '';
  const instanceId = lsData.instance?.id || existing?.instanceId || '';

  await env.TRIALS_KV.put(
    licRecordKey,
    JSON.stringify({ email, machineId, instanceId, activatedAt: existing?.activatedAt || Date.now() })
  );

  const token = await signToken(
    {
      type: 'license',
      machineId,
      email,
      keyHint: key.slice(-4),
      iat: Date.now(),
    },
    env.PRIVATE_KEY_PKCS8_B64
  );

  return json({ ok: true, token });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return json({ ok: true });
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true, service: 'cue-desk-license' });
    }
    if (request.method !== 'POST') {
      return json({ ok: false, error: 'Not found' }, 404);
    }
    if (!env.PRIVATE_KEY_PKCS8_B64 || !env.TRIALS_KV) {
      return json({ ok: false, error: 'Server is missing PRIVATE_KEY_PKCS8_B64 or TRIALS_KV binding.' }, 500);
    }

    let body = {};
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: 'Invalid JSON body.' }, 400);
    }

    if (url.pathname === '/trial') return handleTrial(body, env);
    if (url.pathname === '/activate') return handleActivate(body, env);
    return json({ ok: false, error: 'Not found' }, 404);
  },
};

export { signToken, handleTrial, handleActivate };

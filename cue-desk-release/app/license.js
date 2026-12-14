const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

/**
 * Generates a stable, anonymous SHA-256 machine fingerprint using OS-level UUIDs.
 * No native C++ dependencies are required, so Mac & Windows builds stay simple.
 */
function getRawHardwareId() {
  try {
    if (process.platform === 'darwin') {
      const out = execSync('ioreg -rd1 -c IOPlatformExpertDevice', {
        encoding: 'utf8',
        timeout: 3000,
      });
      const m = out.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/);
      if (m && m[1]) return 'mac:' + m[1].trim();
    } else if (process.platform === 'win32') {
      const out = execSync(
        'reg query "HKLM\\SOFTWARE\\Microsoft\\Cryptography" /v MachineGuid',
        { encoding: 'utf8', timeout: 3000 }
      );
      const m = out.match(/MachineGuid\s+REG_SZ\s+([^\r\n]+)/i);
      if (m && m[1]) return 'win:' + m[1].trim();
    } else {
      for (const p of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
        if (fs.existsSync(p)) {
          const id = fs.readFileSync(p, 'utf8').trim();
          if (id) return 'linux:' + id;
        }
      }
    }
  } catch {
    // Fall through to deterministic fallback below
  }

  const nets = os.networkInterfaces();
  const macs = [];
  for (const list of Object.values(nets)) {
    for (const item of list || []) {
      if (!item.internal && item.mac && item.mac !== '00:00:00:00:00:00') {
        macs.push(item.mac);
      }
    }
  }
  macs.sort();
  return `fallback:${os.hostname()}:${process.platform}:${os.arch()}:${macs[0] || 'nomac'}`;
}

function getMachineId() {
  return crypto
    .createHash('sha256')
    .update('cuedesk-machine-v1:' + getRawHardwareId())
    .digest('hex');
}

function b64urlDecode(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

/**
 * Verifies an Ed25519-signed token formatted as `<base64url(payload)>.<base64url(signature)>`.
 * Returns the parsed payload object if valid and bound to this machine, otherwise null.
 */
function verifyToken(token, expectedMachineId, publicKeyPem) {
  if (!token || typeof token !== 'string' || !publicKeyPem) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  try {
    const publicKey = crypto.createPublicKey(publicKeyPem);
    const sigBuf = b64urlDecode(sigB64);
    const ok = crypto.verify(null, Buffer.from(payloadB64, 'utf8'), publicKey, sigBuf);
    if (!ok) return null;
    const payload = JSON.parse(b64urlDecode(payloadB64).toString('utf8'));
    if (!payload || payload.machineId !== expectedMachineId) return null;
    if (payload.type !== 'trial' && payload.type !== 'license') return null;
    return payload;
  } catch {
    return null;
  }
}

class LicenseManager {
  constructor(userDataDir, config) {
    this.storePath = path.join(userDataDir, 'license.json');
    this.config = config;
    this.machineId = getMachineId();
  }

  isConfigured() {
    return Boolean(
      this.config.LICENSE_SERVER_URL &&
        this.config.LICENSE_SERVER_URL.trim() &&
        this.config.PUBLIC_KEY_PEM &&
        this.config.PUBLIC_KEY_PEM.trim()
    );
  }

  readStore() {
    try {
      return JSON.parse(fs.readFileSync(this.storePath, 'utf8')) || {};
    } catch {
      return {};
    }
  }

  writeStore(data) {
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    fs.writeFileSync(this.storePath, JSON.stringify(data, null, 2), 'utf8');
  }

  getStatus() {
    const base = {
      configured: this.isConfigured(),
      buyUrl: (this.config.BUY_URL || '').trim(),
      trialDays: this.config.TRIAL_DAYS || 7,
      machineIdShort: this.machineId.slice(0, 10),
    };

    if (!this.isConfigured()) {
      return { ...base, state: 'dev' };
    }

    const store = this.readStore();
    const now = Date.now();
    // High-water mark prevents extending a trial by setting the OS clock backwards
    const lastSeenMs = Math.max(now, Number(store.lastSeenMs) || 0);
    if (now > (Number(store.lastSeenMs) || 0)) {
      this.writeStore({ ...store, lastSeenMs: now });
    }

    const payload = verifyToken(store.token, this.machineId, this.config.PUBLIC_KEY_PEM);
    if (!payload) {
      return { ...base, state: 'none' };
    }

    if (payload.type === 'license') {
      return {
        ...base,
        state: 'licensed',
        email: payload.email || '',
        keyHint: payload.keyHint || '',
        issuedAt: payload.iat || null,
      };
    }

    // Trial token
    const exp = Number(payload.exp) || 0;
    const remainingMs = exp - lastSeenMs;
    if (remainingMs > 0) {
      return {
        ...base,
        state: 'trial',
        email: payload.email || '',
        expiresAt: exp,
        daysLeft: Math.max(1, Math.ceil(remainingMs / 86400000)),
        hoursLeft: Math.max(1, Math.ceil(remainingMs / 3600000)),
        clockRollbackDetected: lastSeenMs - now > 60000,
      };
    }

    return {
      ...base,
      state: 'expired',
      email: payload.email || '',
      expiresAt: exp,
    };
  }

  async postToServer(endpoint, body) {
    if (!this.isConfigured()) {
      return { ok: false, error: 'License server is not configured in app/config.js yet.' };
    }
    const url = this.config.LICENSE_SERVER_URL.replace(/\/+$/, '') + endpoint;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || `Server error (HTTP ${res.status}).` };
      }
      const verified = verifyToken(data.token, this.machineId, this.config.PUBLIC_KEY_PEM);
      if (!verified) {
        return { ok: false, error: 'Received an invalid signature from the license server. Check your PUBLIC_KEY_PEM.' };
      }
      const prev = this.readStore();
      this.writeStore({
        token: data.token,
        lastSeenMs: Math.max(Date.now(), Number(prev.lastSeenMs) || 0),
      });
      return { ok: true, status: this.getStatus() };
    } catch (err) {
      return {
        ok: false,
        error: 'Could not reach the license server. Check your internet connection and try again. (' + err.message + ')',
      };
    }
  }

  async startTrial(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      return { ok: false, error: 'Please enter a valid email address.' };
    }
    return this.postToServer('/trial', {
      email: clean,
      machineId: this.machineId,
      platform: process.platform,
    });
  }

  async activateLicense(key) {
    const clean = String(key || '').trim();
    if (!clean) {
      return { ok: false, error: 'Please paste your license key.' };
    }
    return this.postToServer('/activate', {
      key: clean,
      machineId: this.machineId,
      machineName: os.hostname() || 'Cue Desk',
    });
  }
}

module.exports = { LicenseManager, getMachineId, verifyToken };

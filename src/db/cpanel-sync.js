// ============================================================================
// TripMozy cPanel MySQL HTTP Bridge Client (Signed HMAC-SHA256)
// Sends non-blocking event sync payloads to cPanel PHP endpoint when configured.
// ============================================================================

const crypto = require('node:crypto');

class CpanelSyncClient {
  constructor(options = {}) {
    const disabledByEnv =
      !options.url &&
      (String(process.env.DISABLE_REMOTE_SYNC || '').toLowerCase() === 'true' ||
        String(process.env.NODE_ENV || '').toLowerCase() === 'test');

    this.url = disabledByEnv ? '' : String(options.url || process.env.CPANEL_SYNC_URL || '').trim();
    this.secret = disabledByEnv ? '' : String(options.secret || process.env.CPANEL_SYNC_SECRET || '').trim();
    this.fetchImpl = options.fetch || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this.timeoutMs = Number(options.timeoutMs || 3500);
    this._lastSyncAt = null;
    this._lastError = null;
  }

  isConfigured() {
    return Boolean(this.url && this.secret && this.fetchImpl);
  }

  signBody(rawBody, timestampSec) {
    const ts = String(timestampSec || Math.floor(Date.now() / 1000));
    const sig = crypto.createHmac('sha256', this.secret).update(`${ts}.${rawBody}`).digest('hex');
    return { timestamp: ts, signature: sig };
  }

  async sendEvent(eventType, entityId, payload = {}) {
    if (!this.isConfigured()) {
      return { skipped: true, reason: 'cPanel sync not configured' };
    }
    const bodyObj = {
      eventId: crypto.randomUUID(),
      eventType,
      entityId: entityId || null,
      payload,
      sentAt: new Date().toISOString()
    };
    const rawBody = JSON.stringify(bodyObj);
    const { timestamp, signature } = this.signBody(rawBody);

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), this.timeoutMs) : null;

    try {
      const res = await this.fetchImpl(this.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-TripMozy-Timestamp': timestamp,
          'X-TripMozy-Signature': signature
        },
        body: rawBody,
        signal: controller ? controller.signal : undefined
      });
      const text = await res.text();
      let data = null;
      try { data = JSON.parse(text); } catch (_) {}
      if (!res.ok || (data && data.ok === false)) {
        const errMsg = (data && data.error) || `HTTP ${res.status}`;
        this._lastError = errMsg;
        return { ok: false, status: res.status, error: errMsg };
      }
      this._lastSyncAt = new Date().toISOString();
      this._lastError = null;
      return { ok: true, status: res.status, data };
    } catch (err) {
      this._lastError = err.message || 'cPanel sync request failed';
      return { ok: false, error: this._lastError };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  emit(eventType, entityId, payload = {}) {
    if (!this.isConfigured()) return;
    this.sendEvent(eventType, entityId, payload).catch(() => {});
  }

  async checkHealth() {
    if (!this.isConfigured()) {
      return {
        configured: false,
        ok: false,
        url: this.url || null,
        lastSyncAt: this._lastSyncAt,
        lastError: this._lastError
      };
    }
    const res = await this.sendEvent('health_check', 'system', {});
    return {
      configured: true,
      ok: Boolean(res && res.ok),
      url: this.url,
      lastSyncAt: this._lastSyncAt,
      lastError: res && res.ok ? null : (res && res.error) || this._lastError
    };
  }
}

module.exports = { CpanelSyncClient };

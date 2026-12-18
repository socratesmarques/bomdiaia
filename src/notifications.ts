import { logger } from './store.js';

const important = new Set([
  'delivery_uncertain', 'delivery_failed', 'schedule_missed', 'scheduler_failed',
  'wa_blocked', 'wa_logged_out', 'wa_storage_failed', 'delivery_fallback',
  'local_catalog_exhausted', 'backup_failed',
]);

export function failureNotifier(url: string | undefined, token: string | undefined, request = fetch) {
  if (!url) return;
  const target = new URL(url);
  if (target.protocol !== 'https:' || target.username || target.password || target.hash)
    throw new Error('FAILURE_WEBHOOK_URL deve ser HTTPS, sem credenciais ou fragmento.');
  const next = new Map<string, number>();
  return (event: string) => {
    if (!important.has(event) || Date.now() < (next.get(event) ?? 0)) return;
    next.set(event, Date.now() + 15 * 60_000);
    void request(target, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4000),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ service: 'BomDiaIA', event, timestamp: new Date().toISOString() }),
    }).then(async response => {
      await response.body?.cancel();
      if (!response.ok) logger.warn({ event: 'failure_webhook_rejected', status: response.status });
    }).catch(() => logger.warn({ event: 'failure_webhook_unavailable' }));
  };
}

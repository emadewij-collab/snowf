/**
 * SnowF — backend configuration (single source of truth).
 *
 * All frontend requests to the SnowF backend go through this base URL.
 * Do NOT hardcode the Worker origin anywhere else. This URL is only set
 * after the Cloudflare Worker is deployed (see worker/wrangler.toml).
 */
export const API_BASE_URL = 'https://snowf-api.snowf-kamand4.workers.dev';

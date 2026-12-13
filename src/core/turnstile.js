const TURNSTILE_LOAD_TIMEOUT_MS = 12000;
let turnstileLoading = null;
export function loadTurnstileScript() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!turnstileLoading) {
    turnstileLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.onload = () => resolve(window.turnstile);
      s.onerror = () => {
        turnstileLoading = null;
        reject(new Error('turnstile script failed'));
      };
      document.head.appendChild(s);
      // A Cloudflare that never answers must not leave an empty box.
      setTimeout(() => {
        if (window.turnstile) return;
        turnstileLoading = null;
        reject(new Error('turnstile script timed out'));
      }, TURNSTILE_LOAD_TIMEOUT_MS);
    });
  }
  return turnstileLoading;
}

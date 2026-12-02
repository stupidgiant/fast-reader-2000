// Google sign-in for Drive sync (Google Identity Services, token flow).
// The access token lives in memory only; after it expires (about an hour) you tap Sync again.
// No client secret exists in this app — the client ID below is public by design.

export const CLIENT_ID = '999817298791-evk2suvp6tgmcsu98v3l3e5mlpvgjfr9.apps.googleusercontent.com';
const SCOPES = 'openid email https://www.googleapis.com/auth/drive.appdata';
let token = '', expires = 0, client, loading;

export const getToken = () => (Date.now() < expires ? token : '');

function loadGis() {
  if (globalThis.google?.accounts?.oauth2) return Promise.resolve();
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = resolve; s.onerror = () => { loading = null; s.remove(); reject(new Error('Could not reach Google. Are you online?')); };
    document.head.append(s);
  });
  return loading;
}

/** Load Google's script early (when online) so the Sync tap can open the sign-in popup immediately. */
export function prepareAuth() { if (navigator.onLine) loadGis().catch(() => {}); }

/** Must be called from a tap/click (browsers block popups otherwise). Resolves with {token, email}. */
export async function connect({ hint = '' } = {}) {
  if (getToken()) return { token, email: await whoAmI() };
  await loadGis();
  const result = await new Promise((resolve, reject) => {
    client = google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID, scope: SCOPES, hint, include_granted_scopes: false,
      callback: r => (r.error ? reject(new Error(`Google sign-in failed: ${r.error}`)) : resolve(r)),
      error_callback: e => reject(new Error(e?.type === 'popup_closed' ? 'Sign-in window was closed.' : 'Sign-in was blocked or cancelled.')),
    });
    client.requestAccessToken({ prompt: hint ? '' : 'select_account' });
  });
  if (!google.accounts.oauth2.hasGrantedAllScopes(result, 'https://www.googleapis.com/auth/drive.appdata')) throw new Error('Drive access was not allowed, so sync cannot run.');
  token = result.access_token;
  expires = Date.now() + Number(result.expires_in || 3600) * 1000 - 60_000;
  return { token, email: await whoAmI() };
}

async function whoAmI() {
  const res = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error('Could not identify your Google account.');
  return (await res.json()).email;
}

export function disconnect() {
  if (token) try { google.accounts.oauth2.revoke(token, () => {}); } catch { /* offline */ }
  token = ''; expires = 0;
}

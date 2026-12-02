// Minimal Google Drive client for Stillword's hidden app folder (drive.appdata scope).
// Stillword can only see files it created there — never the rest of your Drive.

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

export class DriveError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export function createDrive(getToken, fetchImpl = (...a) => fetch(...a)) {
  async function call(url, options = {}) {
    const token = getToken();
    if (!token) throw new DriveError('Not connected to Google Drive.', 401);
    const res = await fetchImpl(url, { ...options, headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) } });
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json())?.error?.message || ''; } catch { /* not json */ }
      const message = res.status === 401 ? 'Google sign-in expired. Connect again.'
        : res.status === 403 && /quota|storage/i.test(detail) ? 'Your Google storage is full.'
        : `Google Drive error ${res.status}${detail ? `: ${detail}` : ''}`;
      throw new DriveError(message, res.status);
    }
    return res;
  }
  return {
    /** All Stillword files: [{id, name, modifiedTime, size, appProperties}] */
    async list() {
      const files = [];
      let pageToken = '';
      do {
        const q = new URLSearchParams({ spaces: 'appDataFolder', pageSize: '1000', fields: 'nextPageToken,files(id,name,modifiedTime,size,appProperties)' });
        if (pageToken) q.set('pageToken', pageToken);
        const data = await (await call(`${API}/files?${q}`)).json();
        files.push(...(data.files || []));
        pageToken = data.nextPageToken || '';
      } while (pageToken);
      return files;
    },
    async downloadBuffer(id) { return (await call(`${API}/files/${encodeURIComponent(id)}?alt=media`)).arrayBuffer(); },
    async downloadJson(id) { return (await call(`${API}/files/${encodeURIComponent(id)}?alt=media`)).json(); },
    /** Resumable upload: works for big books and survives the 5 MB limit of simple uploads. */
    async create(name, blob, appProperties = {}) {
      const type = blob.type || 'application/octet-stream';
      const start = await call(`${UPLOAD}/files?uploadType=resumable&fields=id,modifiedTime`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(blob.size) },
        body: JSON.stringify({ name, parents: ['appDataFolder'], appProperties }),
      });
      const location = start.headers.get('Location');
      if (!location) throw new DriveError('Google Drive did not accept the upload.', 0);
      return (await call(location, { method: 'PUT', headers: { 'Content-Type': type }, body: blob })).json();
    },
    async update(id, blob) {
      return (await call(`${UPLOAD}/files/${encodeURIComponent(id)}?uploadType=media&fields=id,modifiedTime`, { method: 'PATCH', headers: { 'Content-Type': blob.type || 'application/json' }, body: blob })).json();
    },
  };
}

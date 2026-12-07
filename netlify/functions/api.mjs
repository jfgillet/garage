// Single API function. GitHub repo is the database:
//   data/assets.json  - all records
//   docs/<assetId>/<file> - uploaded documents
// Env vars: GITHUB_TOKEN, GITHUB_REPO (owner/name), GITHUB_BRANCH (default main), APP_PASSWORD

const GH = 'https://api.github.com';
const DATA_PATH = 'data/assets.json';
const MAX_UPLOAD = 4 * 1024 * 1024; // Netlify request body limit is ~6MB after base64

const env = (k, d) => process.env[k] || d;
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function gh(path, init = {}) {
  return fetch(`${GH}/repos/${env('GITHUB_REPO')}/contents/${encodePath(path)}${init.query || ''}`, {
    ...init,
    headers: {
      authorization: `Bearer ${env('GITHUB_TOKEN')}`,
      accept: init.accept || 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'garage-tracker',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
}
const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');
const ref = () => `?ref=${encodeURIComponent(env('GITHUB_BRANCH', 'main'))}`;

async function getFileMeta(path) {
  const r = await gh(path, { query: ref() });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GitHub ${r.status}: ${await r.text()}`);
  return r.json();
}

async function putFile(path, base64, message, sha) {
  const r = await gh(path, {
    method: 'PUT',
    body: JSON.stringify({ message, content: base64, branch: env('GITHUB_BRANCH', 'main'), ...(sha ? { sha } : {}) }),
  });
  if (r.status === 409 || r.status === 422) return { conflict: true, detail: await r.text() };
  if (!r.ok) throw new Error(`GitHub ${r.status}: ${await r.text()}`);
  return r.json();
}

// docs/... or the initial-import folders garage-docs-partN/docs/...
const isDocPath = (p) => /^(garage-docs-part\d+\/)?docs\/[^/]+\/[^/]+$/.test(p) && !p.includes('..');
const safeName = (s) => String(s).replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120);

export default async (req) => {
  const pw = env('APP_PASSWORD');
  if (!pw || req.headers.get('x-app-password') !== pw) return json({ error: 'unauthorized' }, 401);
  if (!env('GITHUB_TOKEN') || !env('GITHUB_REPO')) return json({ error: 'GITHUB_TOKEN / GITHUB_REPO not set' }, 500);

  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/api\/?/, '');

  try {
    // ---- data ----
    if (route === 'data' && req.method === 'GET') {
      // raw accept handles files over 1MB
      const meta = await getFileMeta(DATA_PATH);
      if (!meta) return json({ data: { version: 1, assets: [] }, sha: null });
      const raw = await gh(DATA_PATH, { query: ref(), accept: 'application/vnd.github.raw' });
      return json({ data: JSON.parse(await raw.text()), sha: meta.sha });
    }
    if (route === 'data' && req.method === 'PUT') {
      const { data, sha, message } = await req.json();
      if (!data || !Array.isArray(data.assets)) return json({ error: 'bad payload' }, 400);
      data.updated = new Date().toISOString();
      const content = Buffer.from(JSON.stringify(data, null, 2)).toString('base64');
      const res = await putFile(DATA_PATH, content, message || 'Update data', sha);
      if (res.conflict) return json({ error: 'conflict', message: 'Data changed elsewhere. Reload and try again.' }, 409);
      return json({ sha: res.content.sha, updated: data.updated });
    }

    // ---- documents ----
    if (route === 'docs' && req.method === 'POST') {
      const { assetId, name, contentBase64 } = await req.json();
      if (!assetId || !name || !contentBase64) return json({ error: 'bad payload' }, 400);
      if (contentBase64.length * 0.75 > MAX_UPLOAD) return json({ error: 'File too large (4 MB max)' }, 413);
      const fname = `${new Date().toISOString().slice(0, 10)} ${safeName(name)}`;
      const path = `docs/${safeName(assetId)}/${fname}`;
      const res = await putFile(path, contentBase64, `Add document ${fname}`);
      if (res.conflict) return json({ error: 'A file with that name already exists' }, 409);
      return json({ path, sha: res.content.sha, size: res.content.size });
    }
    if (route === 'docs' && req.method === 'GET') {
      const path = url.searchParams.get('path') || '';
      if (!isDocPath(path)) return json({ error: 'bad path' }, 400);
      const r = await gh(path, { query: ref(), accept: 'application/vnd.github.raw' });
      if (!r.ok) return json({ error: `not found (${r.status})` }, r.status);
      return new Response(r.body, {
        headers: { 'content-type': r.headers.get('content-type') || 'application/octet-stream' },
      });
    }
    if (route === 'docs' && req.method === 'DELETE') {
      const path = url.searchParams.get('path') || '';
      if (!isDocPath(path)) return json({ error: 'bad path' }, 400);
      const meta = await getFileMeta(path);
      if (!meta) return json({ ok: true });
      const r = await gh(path, {
        method: 'DELETE',
        body: JSON.stringify({ message: `Remove document ${path}`, sha: meta.sha, branch: env('GITHUB_BRANCH', 'main') }),
      });
      if (!r.ok) throw new Error(`GitHub ${r.status}: ${await r.text()}`);
      return json({ ok: true });
    }
    return json({ error: 'not found' }, 404);
  } catch (e) {
    return json({ error: e.message }, 502);
  }
};

export const config = { path: '/api/*' };

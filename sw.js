const CACHE_NAME = 'kodeweb-pwa-cache-v5';
const SHARE_CACHE = 'kodeweb-shared-cache';

self.addEventListener('install', (e) => {
    self.skipWaiting();
});

self.addEventListener('activate', (e) => {
    e.waitUntil(
        caches.keys().then((keyList) => {
            return Promise.all(keyList.map((key) => {
                if (key !== CACHE_NAME && key !== SHARE_CACHE) {
                    return caches.delete(key);
                }
            }));
        })
    );
    return self.clients.claim();
});

self.addEventListener('fetch', (e) => {
    const url = new URL(e.request.url);

    // Android "Compartilhar" (manifest share_target): keep what was shared in the browser
    // and open the IDE, which turns it into new tabs. Nothing is written on the server.
    if (e.request.method === 'POST' && url.origin === self.location.origin && url.searchParams.has('share-target')) {
        e.respondWith((async () => {
            try {
                const form = await e.request.formData();
                const cache = await caches.open(SHARE_CACHE);
                const files = form.getAll('shared_file').filter(f => f && typeof f === 'object' && f.size !== undefined);
                let count = 0;
                for (const file of files) {
                    const name = (file.name || ('compartilhado-' + count)).replace(/[\\/]/g, '_');
                    await cache.put(new Request('./__shared/' + count), new Response(file, {
                        headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(name) }
                    }));
                    count++;
                }
                const text = [form.get('title'), form.get('text'), form.get('url')].filter(v => typeof v === 'string' && v.trim() !== '');
                const uniqueText = text.filter((v, i) => text.indexOf(v) === i).join('\n');
                if (uniqueText) {
                    await cache.put(new Request('./__shared/text'), new Response(uniqueText, { headers: { 'Content-Type': 'text/plain;charset=utf-8' } }));
                }
                return Response.redirect(new URL('./?shared=' + count + (uniqueText ? '&shared_text=1' : ''), self.registration.scope).href, 303);
            } catch (err) {
                return Response.redirect(new URL('./?share_error=1', self.registration.scope).href, 303);
            }
        })());
        return;
    }

    if (e.request.method !== 'GET') {
        return;
    }

    // Ignore cross-origin requests (e.g. CDN scripts) to avoid Tracking Prevention storage blocks
    if (url.origin !== self.location.origin) {
        return;
    }

    // Let navigation requests (index.php, login.php, redirects), API calls, and manifest.json go directly to the network
    if (
        e.request.mode === 'navigate' ||
        url.pathname.endsWith('.php') ||
        url.pathname.endsWith('/') ||
        url.pathname.endsWith('manifest.json') ||
        url.pathname.includes('/api/') ||
        url.search.includes('action=')
    ) {
        return;
    }

    e.respondWith(
        fetch(e.request)
            .then((response) => {
                if (response && response.status === 200 && response.type === 'basic' && !response.redirected) {
                    const responseClone = response.clone();
                    caches.open(CACHE_NAME).then((cache) => {
                        cache.put(e.request, responseClone);
                    }).catch(() => {});
                }
                return response;
            })
            .catch(async () => {
                const cached = await caches.match(e.request);
                return cached || Response.error();
            })
    );
});

// HTTP for the providers (docs/adr/0003): HTTPS only, a host allowlist, no
// redirects, a timeout, a size limit, and no URL, header or body in any error
// message. Built on libsoup 3; every call is asynchronous.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {ProviderError} from '../core/errors.js';
import {diag} from './diagnostics.js';

Gio._promisify(Soup.Session.prototype, 'send_async', 'send_finish');
Gio._promisify(Gio.InputStream.prototype, 'read_bytes_async', 'read_bytes_finish');

const MAX_BYTES = 1024 * 1024;
const DEFAULT_USER_AGENT = 'gnome-ai-quota';
// Headers a provider must not set: the client owns them.
const PROTECTED_HEADERS = ['host', 'content-length', 'transfer-encoding', 'connection', 'content-type'];
const decoder = new TextDecoder();

/**
 * @param {object} options
 * @param {string[]} options.allowedHosts - the only hosts this client may call
 * @param {number} [options.timeoutSecs]
 * @param {number} [options.maxBytes] - replies larger than this are refused
 * @param {boolean} [options.allowLoopbackHttp] - for tests: plain http to 127.0.0.1
 */
export function createHttp({allowedHosts, timeoutSecs = 25, maxBytes = MAX_BYTES, allowLoopbackHttp = false}) {
    // No `user_agent` on the session: it would override the one a provider sets for a request.
    const session = new Soup.Session({timeout: timeoutSecs, idle_timeout: timeoutSecs});
    // Requests in flight, so dispose() can cancel them.
    const active = new Set();
    let disposed = false;

    function checkedUri(url) {
        let uri;
        // Only the reason is logged, never the address: it can carry a query or a credential.
        const refuse = (cause, message) => {
            diag.log('http.rejected', {cause});
            return new ProviderError('provider_changed', message);
        };
        try {
            // The callers already escape query values. Keep reserved characters
            // inside filters and pagination tokens encoded on the wire.
            uri = GLib.Uri.parse(url, GLib.UriFlags.ENCODED_QUERY);
        } catch (_error) {
            throw refuse('address', 'the request address is not valid');
        }
        // No credentials in the address: they would be sent to whichever host the allowlist matched.
        if (uri.get_userinfo?.() ?? uri.get_user?.())
            throw refuse('userinfo', 'the request address is not allowed');
        // The default port only: an allowed host on another port is another service.
        const secure = uri.get_scheme() === 'https' && allowedHosts.includes(uri.get_host())
            && (uri.get_port() === -1 || uri.get_port() === 443);
        const loopback = allowLoopbackHttp && uri.get_scheme() === 'http' && uri.get_host() === '127.0.0.1';
        if (!secure && !loopback) {
            const cause = !['https', 'http'].includes(uri.get_scheme()) || uri.get_scheme() === 'http' ? 'scheme'
                : !allowedHosts.includes(uri.get_host()) ? 'host' : 'port';
            throw refuse(cause, 'the request address is not allowed');
        }
        return uri;
    }

    async function readLimited(stream, cancellable, limit) {
        const chunks = [];
        let total = 0;
        for (;;) {
            const bytes = await stream.read_bytes_async(16 * 1024, GLib.PRIORITY_DEFAULT, cancellable);
            if (bytes.get_size() === 0)
                break;
            total += bytes.get_size();
            if (total > limit)
                throw new ProviderError('provider_changed', 'the reply is larger than the limit');
            chunks.push(bytes.toArray());
        }
        const all = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
            all.set(chunk, offset);
            offset += chunk.length;
        }
        return decoder.decode(all);
    }

    return {
        /** Cancel every request in flight and drop the connections. */
        dispose() {
            disposed = true;
            for (const cancellable of active)
                cancellable.cancel();
            session.abort();
        },

        /**
         * @param {string} url
         * @param {{headers?: Object<string, string>, context?: {isCancelled: () => boolean}}} [options]
         *   `context` is the scheduler's: the request is cancelled once it gives up
         * @returns {Promise<{status: number, retryAfter: ?string, json: *}>} `json` is null
         *   when the body is not JSON
         */
        get(url, options = {}) {
            return this.request(url, {...options, method: 'GET'});
        },

        /**
         * @param {string} url
         * @param {object} [options]
         * @param {'GET'|'POST'} [options.method]
         * @param {string} [options.body] - sent as is, with `contentType`
         * @param {string} [options.contentType]
         * @param {number} [options.maxBytes] - a smaller reply limit than the default
         * @param {Object<string, string>} [options.headers]
         * @param {{isCancelled: () => boolean}} [options.context]
         * @returns {Promise<{status: number, retryAfter: ?string, json: *}>}
         */
        async request(url, {method = 'GET', body = null, contentType = 'application/x-www-form-urlencoded',
            headers = {}, context = null, maxBytes: replyLimit = maxBytes, timeoutMs = null} = {}) {
            // The watcher handles requests already in flight; reject stopped work
            // here so its headers and body can never be dispatched in the first place.
            if (disposed || context?.isCancelled())
                throw new ProviderError('network', 'the request was cancelled');
            const uri = checkedUri(url);
            const message = Soup.Message.new_from_uri(method, uri);
            if (body !== null)
                message.set_request_body_from_bytes(contentType, new GLib.Bytes(new TextEncoder().encode(body)));
            message.set_flags(Soup.MessageFlags.NO_REDIRECT);
            const requestHeaders = message.get_request_headers();
            requestHeaders.replace('Accept', 'application/json');
            requestHeaders.replace('User-Agent', DEFAULT_USER_AGENT);
            // replace, not append: a provider may need to set the User-Agent the session already has
            for (const [name, value] of Object.entries(headers)) {
                // Names and values come from code and from the user's local file: never let one
                // carry a line break or replace a header the client manages.
                if (!/^[A-Za-z0-9-]{1,64}$/.test(name) || PROTECTED_HEADERS.includes(name.toLowerCase())
                    || typeof value !== 'string' || /[\r\n\0]/.test(value) || value.length > 4096) {
                    diag.log('http.rejected', {cause: 'header'});
                    throw new ProviderError('provider_changed', 'a request header is not allowed');
                }
                requestHeaders.replace(name, value);
            }

            // The Soup timeouts count idle time only, so a server that drips bytes
            // could hold the request open: one total deadline, and a check on the
            // scheduler's verdict, both cancel it.
            const cancellable = new Gio.Cancellable();
            active.add(cancellable);
            // A source that returned SOURCE_REMOVE is gone: its id is cleared, so the
            // cleanup below never removes it twice (GLib logs a critical for that).
            const started = GLib.get_monotonic_time();
            const elapsedMs = () => Math.max(0, Math.round((GLib.get_monotonic_time() - started) / 1000));
            let timedOut = false;
            const totalMs = Number.isFinite(timeoutMs) ? Math.max(1, Math.min(timeoutSecs * 1000, Math.ceil(timeoutMs))) : timeoutSecs * 1000;
            let deadline = GLib.timeout_add(GLib.PRIORITY_DEFAULT, totalMs, () => {
                deadline = 0;
                timedOut = true;
                cancellable.cancel();
                return GLib.SOURCE_REMOVE;
            });
            let watcher = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
                if (context?.isCancelled())
                    cancellable.cancel();
                if (!cancellable.is_cancelled())
                    return GLib.SOURCE_CONTINUE;
                watcher = 0;
                return GLib.SOURCE_REMOVE;
            });

            let stream;
            let text;
            try {
                stream = await session.send_async(message, GLib.PRIORITY_DEFAULT, cancellable);
                text = await readLimited(stream, cancellable, replyLimit);
            } catch (error) {
                // Only an enum is logged: the message of a transport error can name the host or a URL.
                const cause = error instanceof ProviderError ? 'too_large'
                    : timedOut ? 'timeout' : (context?.isCancelled() || disposed) ? 'cancelled'
                        : error?.matches?.(Gio.TlsError, Gio.TlsError.BAD_CERTIFICATE) ? 'tls' : 'transport';
                diag.log('http.failed', {host: uri.get_host(), method, cause, durationMs: elapsedMs()});
                if (error instanceof ProviderError)
                    throw error;
                // The message of a transport error can name the host; keep it out.
                throw new ProviderError('network', 'cannot reach the server');
            } finally {
                // Cancel first: closing a stream with unread data would otherwise read it.
                cancellable.cancel();
                try {
                    stream?.close(null);
                } catch (_error) {
                    // Already closed or cancelled.
                }
                active.delete(cancellable);
                if (deadline)
                    GLib.source_remove(deadline);
                if (watcher)
                    GLib.source_remove(watcher);
            }

            let json = null;
            try {
                json = JSON.parse(text);
            } catch (_error) {
                // Not JSON: the caller decides from the status.
            }
            if (message.status_code >= 300 && message.status_code < 400)
                diag.log('http.redirect_refused', {host: uri.get_host(), status: message.status_code});
            else
                diag.log('http.completed', {host: uri.get_host(), method, status: message.status_code,
                    durationMs: elapsedMs(), bytes: new TextEncoder().encode(text).length});
            return {
                // status_code, not get_status(): the enum getter throws for codes Soup
                // does not know, such as 429.
                status: message.status_code,
                retryAfter: message.get_response_headers().get_one('Retry-After'),
                json,
            };
        },
    };
}

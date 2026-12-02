# Serve the Skill Manager over an exact owner-only `/api` Fetch route, not a Connection RPC channel

The spec planned one Connection RPC channel (`ctx.connection.rpc.handle`) for the plugin. In DSH 0.2.2-rc.5 no plugin can register one. In `packages/client/connection/src/rpc-host.ts`, the `rpc` getter (line 105) captures `owner = this.ctx`, and `register()` (line 274) runs `owner.effect(() => owner.webServer.register(route))`. Inside a Cordis 4.1 service getter, `this.ctx` resolves services through the Connection plugin's own fiber, which does not inject `webServer`. So the call throws `cannot get property "webServer" without inject`, whatever the caller injects. The channel is never registered, and requests fall through to the SPA fallback (HTTP 405). Upstream fixed this with `owner.get('webServer')` in deepseek-harness#8266, which shipped only after rc.5 (first in `0.2.3-alpha`).

So the Host half registers one exact `POST /api/skill-manager` route through DSH's public `ctx.connection.fetch.register`. The body is a JSON `{ method, payload }` envelope and the response is always `{ ok, value | error }`. A thin layer validates the envelope and payload and dispatches onto the Skill Manager module.

## Considered Options

- **Raise `engines.dsh` to a release with the fix**: rejected. The target is the latest public release (0.2.2-rc.5). The fix exists only in a 0.2.3 prerelease.
- **Call the private `HostConnectionService.register(ourCtx, …)`**: rejected. It is not a public API and can change without notice.
- **`ctx.connection.rpc.intercept('/api', …)`**: rejected. The shared channel accepts one interceptor, and API Gateway already holds it.

## Consequences

- DSH enforces owner-only. The shared `/api` handler answers 403 to every non-owner principal before an exact route runs. The route never sees the Peer, so our tests assert that the route is registered as an exact `/api` route rather than testing a principal check of our own.
- The handler still validates every request (content type, JSON, envelope shape, known method, per-method payload) before dispatching.
- Moving back to an RPC channel once the `engines.dsh` floor includes the fix is a transport-only change: the protocol module and the Skill Manager interface stay the same.

# Architecture

This document covers the design of WeWatch's non-obvious subsystems — auth, TMDB metadata
caching, and the suggestion pipeline — organized by subsystem rather than by the chronology of
the issues that built them. Issue numbers are cited inline as references into history, not as
a reading order. For the historical, pre-implementation design sketch this doc replaces, see
[`docs/archive/mvp-design-notes.md`](archive/mvp-design-notes.md).

Stack: Spring Boot 3.5 / Java 21 backend (`backend/src/main/java/com/wewatch/api`), React +
TypeScript + Vite frontend, PostgreSQL via Flyway migrations, TMDB v3 as the external content
source.

## Auth & Token Exchange

Frontend sends a provider credential (a Google ID token or an email+password pair) to
`POST /api/auth/token`. The backend validates it against the provider and returns a
self-issued WeWatch JWT (HS256, 24-hour expiry — see [Session lifetime & hardening](#session-lifetime--hardening-293)). Every other endpoint only ever sees WeWatch
JWTs — provider-specific logic is isolated to the exchange endpoint, so adding a new provider
means writing one new validator and adding one branch in `AuthController.exchangeToken`; JWT
issuance, validation, and every downstream endpoint are untouched.

- `JwtTokenService` signs and decodes tokens with HMAC-SHA256 using the `JWT_SECRET` env var, which
  it validates at startup — see [Secret validation & issuer pinning](#secret-validation--issuer-pinning-346).
- `GoogleTokenValidator` validates Google ID tokens via `https://oauth2.googleapis.com/tokeninfo`
  and checks the `aud` claim against `GOOGLE_CLIENT_ID` (this is separate from `JWT_SECRET`,
  which validates WeWatch's own tokens).
- `WeWatchJwtAuthenticationConverter` extracts the user id from the `sub` claim and resolves it
  via `UserService.findById` — no find-or-create on every request.
- Email+password: `UserService.registerWithPassword` / `authenticateWithPassword`, BCrypt via a
  `PasswordEncoder` bean. `users.password_hash` is nullable — Google-only users have no password.
- **Allowlist**: the `allowed_emails` table (V8) gates both registration and token exchange.
  `AuthController.requireAllowedEmail` throws a 403 otherwise.

### Session refresh (#207)

Sliding re-issue rather than a separate refresh-token flow. `TokenRefreshFilter` runs after
`BearerTokenAuthenticationFilter` and, when an authenticated request's token is within
`jwt.refresh-window-seconds` (default 43200s / 12h) of expiry, returns a fresh JWT in the
`X-Refreshed-Token` response header. The frontend's `apiFetch` picks it up and dispatches a
`wewatch:token-refreshed` event; `AuthContext` listens for it and also runs an expiry timer that
signs the user out gracefully ("Your session expired") if a token lapses without a refreshed
request happening first. The window is half the token lifetime so requests in the back half slide
the session forward, while a request in the front half leaves the token untouched — this keeps
daily-active users perpetually renewed without minting a token on every response.

### Session lifetime & hardening (#293)

The token lifetime is **24h** (`jwt.expiration-seconds`, default 86400s). It was originally 1h,
which logged users out during the common watch-and-return pattern: sign in → brief burst of
activity → idle through a show → return. That burst happens early in the token's life, so it
never lands in the refresh window and no fresh token is minted; the idle stretch then outlives a
1h token. The lifetime only needs to exceed the longest realistic single idle gap (a movie), so
24h comfortably covers any single sitting, and the sliding refresh above keeps active sessions
alive indefinitely.

**Accepted trade-off:** the JWT is stateless with **no server-side revocation** — a leaked token
is valid until it expires, and the sliding refresh lets an *actively used* stolen token
self-renew. A 24h lifetime is acceptable because WeWatch is a low-sensitivity, **allowlist-gated**
personal app (the `allowed_emails` table gates every sign-in). If WeWatch ever opens to
non-allowlisted users, lifetime is no longer a safe substitute for revocation, and we should first
implement proper hardening: a **short-lived access token** (minutes) plus a **revocable,
server-side refresh token** — which also enables real logout and "sign out all devices". Until
then, keep the lifetime bounded (don't push it to days) and treat `JWT_SECRET` rotation as the
only blunt-instrument way to invalidate all outstanding tokens.

### Auth attempt throttling (#318)

The `/api/auth/**` endpoints are `permitAll`, so password sign-in accepted unlimited attempts.
Registration is allowlist-gated, but an allowlisted user's password could still be brute-forced —
BCrypt slows each guess but nothing capped the stream. This pairs badly with the #293 trade-off:
a guessed credential is a 24h stateless session with no kill switch. Throttling closes that
cheapest attack path without revisiting the token design.

`LoginAttemptService` (in-memory, Caffeine-backed) enforces two independent fixed-window buckets on
failed attempts: **per-email** (`app.auth.throttle.email-max-attempts`, default 5) and **per-IP**
(`app.auth.throttle.ip-max-attempts`, default 20), each over `app.auth.throttle.window-seconds`
(default 900). The IP limit is deliberately higher than the email limit so a shared household IP
among allowlisted users isn't falsely locked out. `AuthController` checks both buckets on every
auth flow (token exchange, registration, Google), records a failure on invalid-credential and
allowlist-rejection paths, and clears the email bucket on a successful sign-in. Over the threshold,
requests get **429** with a `Retry-After` header (via `ApiExceptionHandler`, standard
`ApiErrorResponse` shape). Caffeine's `expireAfterWrite` evicts stale keys and `maximumSize` bounds
memory against distinct-key flooding.

**Single-instance constraint:** the buckets are per-node in-memory state, so a horizontally scaled
deployment would throttle independently per node — move to a shared store (e.g. Redis) before
scaling out.

### Client IP behind the proxy (#336)

The per-IP bucket originally keyed on `getRemoteAddr()`, the peer that opened the socket. But nginx
proxies `/api/` to the backend and the frontend calls relative `/api` paths, so in the deployed
topology that peer is *nginx* for every user: one shared bucket, and 20 bad passwords from anywhere
locked out every sign-in for the rest of the 15-minute window. The per-IP throttle had exactly
inverted its purpose — it was a cheap global-lockout DoS rather than per-attacker isolation. (The
per-email bucket was unaffected, which is why password brute-forcing stayed capped throughout.)

`ClientIpResolver` resolves the real client, and the order of its checks is the security property:

1. **Peer first.** If `getRemoteAddr()` is not a configured trusted proxy, return it and ignore the
   forwarding headers entirely. Skipping this step is worse than the bug: a direct caller could set
   a fresh `X-Forwarded-For` per request and never fill a bucket at all, bypassing the IP throttle
   outright.
2. **Right to left.** From a trusted peer, walk `X-Forwarded-For` backwards, skipping hops that are
   themselves trusted proxies, and take the first untrusted one. Direction is load-bearing: nginx's
   `$proxy_add_x_forwarded_for` *appends* the peer to whatever the client sent, so a client that
   forges the header produces `"1.2.3.4, <real client>"` — everything left of the rightmost
   untrusted entry is attacker-controlled. Reading left-to-right would hand the caller its own
   bucket key back.
3. **Fall back** to `X-Real-IP` (nginx overwrites any client-supplied value with `$remote_addr`),
   then to the peer.

`app.auth.throttle.trusted-proxies` takes a comma-separated list of literal addresses or CIDR
blocks, v4 or v6, matched by prefix bits. It defaults to loopback plus the RFC 1918 ranges — the
same set as Tomcat's `internal-proxies` — which covers the docker-compose bridge network with no
extra configuration. Blank trusts nothing and reverts to peer-only behavior. Bad entries are
discarded rather than fatal, and a header carrying a hostname is rejected before `InetAddress` sees
it, so a hostile header can't trigger a DNS lookup per auth request.

Tomcat's own `RemoteIpValve` (`server.forward-headers-strategy=native`) does the same job, and was
the alternative considered. It was passed over because it rewrites `getRemoteAddr()` at the
container level, where MockMvc never runs it — the three cases that matter (direct caller ignores
the header, trusted proxy honors it, spoofed header from an untrusted peer is discarded) would have
had no test coverage in a suite that starts no container.

**Residual exposure (docker-compose only):** `docker-compose.yml` publishes the backend's `:8080` to
the host, so with the private ranges trusted, something *already inside* the private network could
reach the backend directly and spoof `X-Forwarded-For` to rotate its bucket key. Still true, but
narrow — local-only, and the per-email bucket is untouched either way. The equivalent exposure in
*production* was a separate, much larger hole; see #408 below, which is the reason this residual note
now says "docker-compose only" rather than describing production too.

### Per-IP throttle across Railway's actual topology (#408)

#336 designed `ClientIpResolver` for a self-hosted nginx that appends to `X-Forwarded-For` and sits
directly in front of the backend. Production never matched that shape: `BACKEND_URL` pointed at the
backend's own public `*.up.railway.app` domain, so the real path was `browser → Railway edge → nginx
→ a second Railway edge → backend`, and the backend's peer was that second edge — not in
`trusted-proxies`, so the resolver silently short-circuited on every request and the per-IP bucket
collapsed into one or more shared buckets. 20 failed logins from anyone could lock out sign-in for
everyone. Diagnosed and fixed across four PRs and a live production investigation; #411 (diagnostics),
#412 (nginx fix), #413 (dual-stack bind) merged first, this section covers all four plus the parts
that never became separate PRs.

**Two independent causes, discovered in this order:**

1. **nginx was destroying the correct value, not losing it at the second edge hop.** Live diagnostic
   logging (#411 — flag-gated, `TEMP_CLIENT_IP_DIAGNOSTIC` on both the backend and nginx, `/dev/stdout`
   specifically because Railway only captures container stdout/stderr) showed Railway's edge already
   hands nginx the correct client IP in `X-Real-IP` — confirmed even against a deliberately forged
   `X-Real-IP: 203.0.113.123` sent through the real app domain: nginx's inbound `$http_x_real_ip`
   showed the true caller, not the forgery, proving the edge overwrites client-supplied values rather
   than preserving them. nginx's own `proxy_set_header X-Real-IP $remote_addr;` then destroyed that
   correct value before the request left the container. `X-Forwarded-For` as nginx received it was
   separately useless — a constant, edge-internal hop chain unrelated to either client IP tested.

2. **Trusting any peer range on the public-domain topology was unsafe regardless of (1).** The
   backend's public domain was reachable directly, bypassing nginx entirely. A request straight to it
   — confirmed live — landed on the *same* CGNAT peer range (`100.64.0.0/10`) nginx's own proxied
   traffic produced. Widening `trusted-proxies` to cover that range, without closing the direct path,
   would have made the resolver equally trust a direct caller.

**Fix for (1) — `frontend/nginx.conf.template` (#412), transport only, no new trust activated:**

```nginx
map "${TRUST_EDGE_REAL_IP}:$http_x_real_ip" $client_ip {
    default            $remote_addr;
    "~^1:(?<v>.+)$"    $v;
}
```
`location /api/` sets both `X-Real-IP` and `X-Forwarded-For` to `$client_ip`, overwriting rather than
appending — nginx has already resolved the one correct value, so forwarding the edge's own irrelevant
chain on top of it serves nothing, and a single overwritten value is exactly the shape
`ClientIpResolver`'s existing right-to-left walk already handles.

⚠️ **The map is gated on a deployment-time literal, not on whether `X-Real-IP` is present — this was
caught in review, not designed in from the start.** The first draft forwarded `$http_x_real_ip`
whenever it was present, falling back to `$remote_addr` otherwise. That has a real hole: presence
isn't trustworthiness. In the docker-compose/self-hosted topology nothing sits in front of nginx, so a
direct client can set `X-Real-IP` to anything, and a presence-gated map would forward that forgery as
authoritative — reopening #336's spoofing hole one layer earlier than it used to live. `${TRUST_EDGE_REAL_IP}`
is a literal `envsubst` bakes into the config at container start (`frontend/Dockerfile`'s `envsubst`
list; extending it is why `nginx-serving.test.ts`'s placeholder guard needed updating), never derived
from a request — "1" only on Railway, unset in `docker-compose.yml`. The `:` delimiter is load-bearing:
without it, an unset flag concatenated with a client-forged header starting in "1" (e.g. `172.16.0.5`)
could false-match a naive `^1` prefix check.

⚠️ **`ClientIpResolver.java` needed no change.** Its existing right-to-left walk already does the
right thing once fed a clean single-value header from a trusted peer — no second trust model, no
"leftmost XFF" fallback mode.

**Fix for (2) — private networking, staged so a mistake can't cause an outage:**

`server.address=::` on the prod profile only (#413 — first `server.address` setting in this repo;
this Railway environment resolves the private domain over both IPv4 and IPv6, and Railway's own
guidance is to bind `[::]` for dual-stack compatibility rather than trust the JVM's default wildcard
bind across base images). Deliberately isolated from the `BACKEND_URL` switch itself, deployed and
verified first — bundling both would make a connectivity failure ambiguous (backend not listening
correctly, or something else about Railway's private networking) where isolating it first leaves
exactly one variable to investigate. Then, in order, each confirmed before the next: switch
`BACKEND_URL` to the private domain; confirm nginx→backend connectivity and observe the new peer
address; only then remove the backend's public domain; confirm direct public access is actually gone
(Railway's own "This train has not arrived at the station" 404 is the expected response). Every stage
had a defined rollback (restore the public `BACKEND_URL`, or restore the domain) — none were needed.

⚠️ **Lateral trust within the private network is a separate question from the range's stability, and
both were checked.** Private networking narrows "who can present a trusted peer" from "anyone on the
internet" to "something inside this Railway project/environment" — confirmed only three services run
in this project (`postgres`, `backend`, `frontend`), and postgres isn't an HTTP client capable of
forging auth headers, so the only realistic presenter of a trusted peer is nginx itself.

⚠️ **The observed peer alternates between two protocol families, and only discovering this live
prevented shipping a half-working fix.** Early spaced-out observations all showed one stable IPv4
address (`10.172.23.110` — already covered by the shipped `trusted-proxies` default's `10.0.0.0/8`,
by coincidence rather than design, since that range was written for docker-compose). A 30-attempt
burst test to verify per-IP bucket isolation produced no `429` at all, which looked like a broken
throttle but wasn't — reading the diagnostic logs for that burst showed `peer` alternating between
the IPv4 address and a stable IPv6 ULA address (`fd12:b423:2eec:1:5000:5d:d82c:176e`) with **no ULA
coverage in `trusted-proxies` at all**. Every connection landing on the IPv6 peer fell back to
peer-only mode, so the 30 real failures split across two different bucket keys and neither crossed the
20-attempt threshold alone. This is exactly the "don't lock in from one observation" trap the plan
already warned about, and it would have shipped invisibly — the earlier, smaller-sample tests all
happened to land on IPv4 and looked completely correct.

`APP_AUTH_THROTTLE_TRUSTED_PROXIES` (Railway env var on the **backend** service — this property has
nothing to do with the frontend/nginx service, unlike `TRUST_EDGE_REAL_IP`) now carries the shipped
default plus `fd12:b423:2eec:1::/64`. `/64` rather than the literal observed `/128`: the address
repeated identically across every observation in this session (strong evidence it's fixed, not
ephemeral), but a future redeploy could plausibly shift the specific host address within Railway's
assigned subnet, and `/64` is the standard IPv6 subnet boundary (RFC 4291) rather than invented
headroom. Spring's environment property source **replaces** rather than extends the property value,
so the Railway-side value repeats the five shipped defaults rather than adding just the one new
entry — confirmed via `ClientIpResolver`'s startup log (`ClientIpResolver configured with N
trusted-proxy block(s)`, added specifically so a misconfigured env var fails visibly instead of
silently reverting to peer-only behavior).

⚠️ **A same-session production outage during this rollout was a red herring, not evidence against the
fix — and the actual cause was a separate risk, closed by #415 below.** Setting the `trusted-proxies`
env var triggered a backend restart, after which sign-in hung and eventually 504'd. Removing the env var
and redeploying the backend alone did *not* fix it; redeploying the *frontend* did. That points at
nginx's `proxy_pass ${BACKEND_URL}/api/` — a static string baked in at build time, resolved once when
nginx's worker processes start, not re-resolved per request or on a timer. If Railway's private
networking can route the backend's private domain to a different address after a restart, nginx has no
mechanism to notice until it is itself restarted. This was a real operational risk on this topology —
any future backend-only redeploy could in principle strand nginx pointed at a dead address — deliberately
left orthogonal to #408 rather than folded in here; see "nginx no longer caches a stale backend address
across a restart (#415)" immediately below for the fix.

**End-to-end verification, live production, no mocks:** two genuinely distinct real clients (differing
public IPs, one IPv4 one IPv6) each correctly resolved to their own address; failing one client's IP
past the 20-attempt threshold produced `429`s for that client specifically, for **both** auth
providers (email and Google — `checkIp()` runs before either provider branch, so this had to hold for
both); a second, distinct client signed in successfully the entire time. That is the actual proof this
is fixed, not just plumbed correctly.

Nothing in `backend/src/test` starts a container, and nothing in `frontend/src` starts an nginx
process, so none of this was verifiable from either suite — same standing constraint as #321/#345/#336.
Every claim above was checked by hand against the real, running production system.

### nginx no longer caches a stale backend address across a restart (#415)

The `proxy_pass ${BACKEND_URL}/api/` risk flagged at the end of the #408 section above is what this
closes. `${BACKEND_URL}` is a static string, baked in at build time by `envsubst` and resolved once,
when nginx's worker processes start — never again, not per request, not on a timer. Since #414 pointed
`BACKEND_URL` at the backend's Railway *private* domain rather than its old public one, a Railway
reassignment of that domain's address on a backend-only restart leaves nginx dialing the pre-restart
address until nginx itself is redeployed. Two PRs, mirroring #411→#412's diagnose-then-fix shape.

**Diagnostics first, deliberately pure logging.** The obvious next step — add a second, temporary
location proxying through the proposed variable-based form, and curl both side by side across a real
backend restart — was tried and abandoned. Reproduced with real containers: a resolver-backed variable
`proxy_pass` to a host recovers within one `valid=` window after that host's address changes when it is
the *only* location resolving that hostname, but the same location added **alongside** a static
`proxy_pass` to the same host does not recover even after 10× that window. The two resolution
mechanisms are not expected to interact at all — a static target is resolved once at config-parse time
via `ngx_inet_resolve_host` in the master process, a variable target is resolved per-request by the
per-worker `ngx_resolver_t` the `resolver` directive drives — yet empirically the static form's mere
presence suppresses the dynamic form's periodic re-resolution. Root cause not identified. A live
side-by-side comparison would therefore have confounded this issue's actual fix with that interaction,
understating the fix's real recovery behavior once the static form is gone entirely. The diagnostic step
that shipped instead adds only an `access_log` (format `dns_diagnostic`, `$upstream_addr` /
`$upstream_status` / `$request_time`, `/dev/stdout` because Railway only captures container stdout —
the #411 convention) to the *existing* `/api/` location: zero behavior change, confirms the staleness
claim on a real backend restart, and leaves nothing in place to confound the fix that follows it.

**The fix — resolver plus a variable-based `proxy_pass`, replacing the static line entirely:**

```nginx
resolver ${NGINX_RESOLVERS} valid=10s;
resolver_timeout 5s;

location /api/ {
    set $backend_upstream ${BACKEND_URL};
    proxy_pass $backend_upstream$request_uri;
    ...
}
```

⚠️ **The obvious literal translation of the old line is wrong and breaks every request — confirmed
against real nginx before writing the shipped form.** When `proxy_pass`'s target contains a variable,
nginx does not perform the location-prefix replacement it does for a static target: the URI named in
the directive is sent literally. `proxy_pass $backend_upstream/api/;` — the direct translation of
`proxy_pass ${BACKEND_URL}/api/;` — sends a bare `/api/` for *every* request regardless of what was
actually requested, silently discarding the rest of the path and the entire query string. Because this
location's mapping is the identity (`/api/foo?x=1` → `/api/foo?x=1`), `$backend_upstream$request_uri`
is what reproduces the old behavior exactly, verified byte for byte.

⚠️ **A `resolver` directive is mandatory, and its absence passes `nginx -t`.** With a variable
`proxy_pass` and no `resolver`, config validation succeeds and every request then 502s at runtime with
`no resolver defined to resolve <host>` in the error log — nothing catches this except a targeted test
(`nginx-serving.test.ts`'s `describe('nginx upstream re-resolution (#415)')`).

⚠️ **The resolver address is derived from the container's own `/etc/resolv.conf`, not hardcoded or set
per environment.** `resolver` needs a DNS server able to answer for whatever network the container is
actually on — Railway's private network resolves `*.railway.internal` names, docker-compose's is
Docker's own embedded DNS — and a single hardcoded address could only ever be correct for one of the
two. `frontend/Dockerfile`'s `CMD` reads `/etc/resolv.conf` with the same `awk` one-liner
`nginx:alpine`'s own `/docker-entrypoint.d/15-local-resolvers.envsh` uses (it brackets IPv6
nameservers, which `resolver` requires) and exports the result as `NGINX_RESOLVERS` for `envsubst` to
bake in — that script itself never runs for us, because `docker-entrypoint.sh` only launches
`/docker-entrypoint.d/` when its own `$1` is `nginx`/`nginx-debug`, and this image's `CMD` overrides
`$1` to `/bin/sh`. A `127.0.0.11` fallback (Docker's own embedded-DNS address — inert on Railway, a
no-op under docker-compose) exists only so an empty `resolv.conf` can't produce a bare `resolver ;`, a
config error that would stop the container from starting at all.

⚠️ **`valid=10s` overrides the DNS answer's own TTL, not just documents it.** Docker's embedded resolver
was observed handing back a TTL far longer than useful for noticing a redeploy quickly; the explicit
override bounds re-resolution to a short, known interval instead of inheriting whatever the upstream
answer happens to carry.

**Verified end-to-end with real containers**, not just `nginx -t`: a backend container's address was
changed out from under a running frontend container (same shape as a Railway redeploy reassigning the
private domain) while polling `/api/` — the pre-fix static form hung and then 502'd on every request for
over a minute with no recovery; the shipped fix recovered within one `valid=` window and stayed correct
across 12 nginx worker processes (this repo's actual production worker count on a multi-core host) and
48 seconds of continued polling. Path and query string were confirmed to survive unchanged
(`/api/titles/search?query=matrix&page=2` reaches the backend identically before and after). Security
headers and the #348 forwarded-protocol header were confirmed unaffected. Nothing in `frontend/src`
starts an nginx process, so none of this is exercised by `npm test` — same standing constraint as the
#408 section above; `nginx-serving.test.ts`'s new describe block guards the *shape* of the fix
(variable target, `$request_uri`, the `resolver` directive, its `valid=` bound, the envsubst wiring),
not the live re-resolution behavior itself.

### Secret validation & issuer pinning (#346)

`JwtTokenService`'s constructor rejects a `JWT_SECRET` shorter than 32 bytes (256 bits, the HS256
minimum) with an `IllegalArgumentException`, which Spring surfaces as a failed context refresh — the
app refuses to start rather than booting green and throwing a 500 from `MACSigner` at the first
sign-in, which is what a short secret used to do. The bytes come from an explicit
`StandardCharsets.UTF_8` rather than the platform default. `jwtDecoder()` installs
`JwtValidators.createDefaultWithIssuer("wewatch")`, so the decoder checks `iss` on top of the
default timestamp validators; the issuer is a single `ISSUER` constant shared by the signer and the
validator so the two cannot drift.

⚠️ **The charset pin is only safe because the secret is ASCII.** `openssl rand -hex 32` (what the
README prescribes) emits hex, so UTF-8 and the old platform-default encoding produce identical key
bytes and no live token is invalidated. A secret containing non-ASCII would change key material
under this change and sign every existing session out. Same for the issuer pin: every token the app
has ever issued already carries `iss: wewatch`, so nothing in a user's localStorage is rejected by
it.

⚠️ **A startup assertion is invisible to this test suite.** There is no `@SpringBootTest` in
`backend/src/test` — every controller test is `@WebMvcTest` with `JwtTokenService` mocked, so the
constructor never runs and no test would have caught a regression here. `JwtTokenServiceTest`
constructs the service directly (31 bytes throws, exactly 32 is accepted) for that reason. The
issuer check is likewise covered by hand-signing a token with the *right key* and a foreign `iss` —
without that, the `setJwtValidator` line could be deleted with a green suite.

### Tab-restore resilience (#242)

Mobile browsers freeze or bfcache a backgrounded tab instead of reloading it, so neither the
`AuthProvider` bootstrap effect nor the expiry `setTimeout` fire on restore — the app could
resume showing an expired session as valid. `AuthContext` re-validates on `pageshow` and
`visibilitychange`, running the same graceful sign-out path when the stored token has expired.
A top-level `ErrorBoundary` (wraps `<App>` in `main.tsx`) renders a "Something went wrong /
Reload" fallback instead of unmounting to a blank screen on any rehydration error. Bootstrap
`getCurrentUser` failures only clear the token on a confirmed 401 — a transient network blip on
resume no longer forces a sign-out.

## TMDB Metadata Cache

`tmdb_title_cache`, `tmdb_season_cache`, and `tmdb_episode_cache` (V9–V12) hold title, season,
and episode metadata with a 7-day TTL (`tmdb.cache.ttl-days`), read through `TmdbCacheService`.
Reads are cache-through: stale entries refresh transparently on access. The cache is populated
two ways — asynchronously (`@Async prewarmShow` / `prewarmMovie`) when an entry is added to a
watchlist, and by `TmdbCacheBackfill` at startup for titles added before the cache existed.
Season summaries are upserted by `upsertTvCache` (shared by the season-list fetch, prewarm, and
backfill paths) and served by `getSeasons` with no TMDB call while fresh; season 0 ("Specials")
is filtered on read.

The same detail calls that populate `tmdb_title_cache` also carry credits, keyword names,
collection membership, and watch-provider availability — these ride the existing request via
`append_to_response=credits,watch/providers` rather than costing extra TMDB calls, and a null
block in a refresh response keeps the prior cached value instead of clearing it:

- **Credits** (#269): top 5 cast by billing order + directors, as JSON columns `top_cast` /
  `directors` (`CachedPerson` + a JSON converter, not the CSV pattern used for genre/keyword
  ids, because names carry arbitrary characters).
- **Keywords** (#271): `keyword_ids` (scoring) plus a parallel `keywords` JSON column with
  names (labeling), written together by `cacheKeywords`.
- **Collections** (#272): scalar `collection_id` / `collection_name` columns, movie-only
  (`applyCollection`, called from `upsertMovieCache` — TV has no collections).
- **Watch providers** (#270): `watch_providers`, a JSON region → provider-id list for flatrate
  (subscription) offers only.

### Movie backfill passes are not optional (#323, #391)

Movie rows are never re-fetched, so a new movie-affecting column stays NULL on every existing row
forever unless `TmdbCacheBackfill` gets a dedicated pass for it — the trap is set out in full under
[Stats](#stats-323). There are now two such passes: `findMovieIdsMissingRuntime()` (#323) and
`findMovieIdsMissingWatchProviders()` (#391). Apply the same treatment to any future one.

#391 is worth reading for what it says about *scope* rather than volume: the population it was filed
for was already empty. Every movie cached before #270 also had a null runtime, so #323's pass had
already re-prewarmed it and `applyWatchProviders` filled the providers in on the way through. The
residual hole is narrower — a row written with a **non-null runtime but a null `watch/providers`
block**, invisible to the runtime query. Naturally affected rows in the dev DB: **0**.

That query is self-limiting in a way the runtime one is not: `applyWatchProviders` always writes once
TMDB returns a `results` block, so "streamable nowhere" persists as `{}` and drops out of the set —
only a null block leaves the column untouched. The two passes can double-fetch a movie missing both
columns, accepted deliberately: the row already exists so there is no insert race, and unioning the
ids would collapse two distinct log lines.

### TMDB ids are namespaced by medium (#394)

TMDB's movie and TV id sequences are **independent namespaces**: the same integer names a different
title in each medium (movie 550 Fight Club / TV 550 Till Death Us Do Part; movie 1396 Mirror / TV
1396 Breaking Bad — both confirmed live). Three keys treated a bare id as a medium-agnostic identity,
so whichever medium was written first owned the id for the other:

| key | shipped in | consequence of the collision |
|---|---|---|
| `titles UNIQUE (external_source, external_id)` | V1 | adding TV 550 resolved to the *movie* row — the show was untrackable per-episode |
| `tmdb_title_cache.tmdb_id` PK | V9 | one row per id, whichever prewarm ran last; children could orphan |
| `tmdb_{season,episode}_cache.tmdb_id` FK | V9 / V12 | a movie sharing an id could pick up a show's episodes |

`model/TmdbCacheKey` is the cache identity from here on — `movie:550` / `tv:550`, the prefix being
the lowercased `TitleType`, which keeps the key readable in psql and lets SQL derive it as
`lower(type) || ':' || tmdb_id`. `V26__namespace_tmdb_ids_by_medium.sql` rewrites the three cache
tables onto it and widens `titles`' unique constraint to include `type`;
`TitleService.findOrCreate` now takes a `TitleType` and matches via
`findByExternalSourceAndExternalIdAndType`, which is the write-path half of the fix. Season and
episode caches are TV-only, so they take the `tv:` form unconditionally — which is also why the
native joins onto them read `'tv:' || t.external_id`.

**Namespacing the key is what makes the cache's readers correct by construction.** Before #394 each
reader needed its own medium guard (#381 added one to the genre lookup, #392 extended it to
providers) because a lookup could legitimately return the other medium's row. It now structurally
cannot: a movie asking for `movie:550` does not find the TV row. The guards were removed rather than
weakened, and `TmdbCacheServiceTest`'s case survives as
`cacheIdsByTitleIdIgnoresARowCachedForTheOtherMedium`, proving the *key shape* — its mock answers
`findAllById` regardless of the ids requested, so it stays green only because the code asks for a key
the TV row was never stored under.

⚠️ **`CandidateScorer`'s rng bookkeeping deliberately did NOT move onto `TmdbCacheKey`, and this was
learned the expensive way.** The first pass re-keyed `rankByTasteProfile`'s dedup set and
`jitterByCandidate`'s draw map onto the cache key, on the reasoning that the offline harness's
synthetic catalog has no real cross-medium collisions, so the mapping is a bijection and the change a
no-op. It measurably was not: `./mvnw test -Ptuning` came back with candidate sets reordered and, in
several slots, genuinely different titles — a downstream rng-stream desync rather than a hash-order
artifact. Reverting those two to bare `externalId`, while leaving the `tmdb_title_cache` batch read
keyed on `TmdbCacheKey` and translating back via `TmdbCacheKey.tmdbIdOf(...)` before populating the
boosts map, restored byte-identical output. The root cause was never isolated beyond the standing
rule: **don't touch the shared rng stream's bookkeeping keys without re-diffing the harness** — same
spirit as the #375 stage-order warnings.

⚠️ **V26 resolves its one real conflict class by deleting, not aborting — a deliberate departure from
V25's precedent (#345).** The conflict is a cache row that holds seasons or episodes but is currently
typed `MOVIE`: the pre-#394 oscillation, where `upsertTvCache` and `upsertMovieCache` both loaded by
bare id and `setType()` on the same row, so the last prewarm won. Its children would orphan when the
FK is re-added. V25 aborted on a `users` conflict because each row is a human's data; season and
episode cache rows own nothing — they are derived TMDB data that `TmdbCacheBackfill` rebuilds in
full, and `episode_progress` keys on `(watchlist_entry_id, season_number, episode_number)` with no FK
to the cache, so a user's ticks survive untouched. V26 deletes the orphans with a `RAISE NOTICE`
giving the count and lets the backfill re-prewarm.

Widening `titles`' unique key cannot itself conflict — any pair of rows distinct under
`(external_source, external_id)` stays distinct with `type` appended — so unlike V25 there is no
decision to make on that half.

**Scope was deliberately held at the cache-table boundary the issue named.** The day-seeded `seen`
set (`SuggestionService.loadContext`), `SuggestionDismissalService` and `TitleRatingService` key on
bare TMDB ids too and share the same *theoretical* exposure — a dismissed movie could in principle
suppress an unrelated same-id show. That is a different set of tables, changing it risks exactly the
rng-desync class of bug proven above, and no test fails on it today (zero real collisions in the dev
DB). Left as a follow-up.

Nothing in the suite executes SQL, so V26 was verified by hand against the real dev DB (27/27 rows,
0 mismatches, clean apply, rolled back) and separately by manufacturing a genuine collision — a
cached show's `type` flipped to `MOVIE` with 230 real episode rows attached — inside a transaction:
the migration dropped exactly those 230 rows with the expected `NOTICE`, and the FK re-add still
succeeded. Tuning output byte-identical across all four report files.

## Suggestion Pipeline

`SuggestionService` builds per-watchlist Discover shelves from watchlist content: per-seed
shelves (TMDB recommendations/similar), genre-profile shelves (TMDB discover), and a set of
specialty and exploration shelves. Results are cached per watchlist in an in-process Caffeine
cache (`suggestions.cache.ttl-minutes` / `suggestions.cache.max-size`, defaults 30 min / 1000)
and recomputed asynchronously on entry changes — this is a single-node assumption; horizontal
scaling would need a shared cache store.

### Class layout (#319)

`SuggestionService` owns the cache and the order of the pipeline; each stage lives in a
package-private collaborator alongside it in `com.wewatch.api.service`. The collaborators are
constructed in the `SuggestionService` constructor rather than injected as beans, so the service
stays the single wiring point and its constructor stays the single thing tests and the tuning
harness build.

| Class | Responsibility |
|---|---|
| `SuggestionService` | Caffeine cache, `topPicks` / `recompute` / `evictForUser`, loads the inputs, runs the stages, records impressions |
| `SuggestionContext` | The per-compute bundle every stage reads: entries, cached rows, taste profile, provider context, the dedup set, recency weights, the day-seeded `Random` |
| `TasteProfileBuilder` → `TasteProfile` | Genre affinities, top keywords (`KeywordAffinity`), recurring people (`PersonAffinity`), top genres per medium, dominant medium |
| `ProviderContextResolver` → `ProviderContext` | The member-service union and region (#270), the member-service *intersection* (#322), and the availability badges attached to served titles |
| `CandidateScorer` | Taste-profile ranking: genre score, keyword/person/streamability cache boosts, day-seeded jitter |
| `ShelfFiller` | Ranked candidates → a shelf: cross-shelf dedup, recency demotion (#264), genre diversification (#265) |
| `FranchiseShelfBuilder` | `FRANCHISE` (#272) |
| `BothWatchShelfBuilder` | `BOTH_WATCH` (#322) — mixed TV + movie discover against the members' shared services |
| `SeedShelfBuilder` | `PER_SEED` (#232), `FINISHED_SEED` (#235), and the `MORE_PICKS` catch-all (#266) — one class because they share the leftover pool |
| `GenreShelfBuilder` | `GENRE_PROFILE`, one shelf per medium |
| `HiddenGemsShelfBuilder` | `HIDDEN_GEMS` (#376) — taste-ranked, then gated to an absolute popularity ceiling |
| `ExplorationShelfBuilder` | `NEW_RELEASES`, `TRENDING`, `PERSON`, `KEYWORD` and their daily rotation (#235) |
| `DiscoverPolicy` | The discover page depth, vote floor, and sort orders the genre and exploration builders must agree on |
| `TmdbPaging` | The day-seeded page draw's empty-deep-page fallback to page 1 (#249) |

**Stage order is behavior, not style.** The stages share two pieces of mutable state, and both
make the order they run in load-bearing:

- The **dedup set** (`SuggestionContext.seen`) is seeded with owned and dismissed titles and
  added to by every shelf as it fills, which is what keeps a title to at most one appearance
  across the whole set. Earlier stages therefore get first pick — franchise first (#272),
  both-watch second (#322), exploration last.
- The **day-seeded `Random`** is one shared stream. What each stage draws, and in what order,
  determines what every user sees. Reordering stages, adding a draw, or drawing before an early
  return that used to happen first (an empty person profile, no named keywords) silently changes
  every user's shelves without failing an obvious assertion. The offline tuning harness below is
  the check for this: it renders full shelf sets for the fixture watchlists, so a diff of its
  reports before and after a pipeline change is a byte-level no-behavior-change proof.

### Daily rotation

Shelves rotate daily (#231) but are stable within a day: a `Random` seeded with
`hash(watchlistId, epochDay)` drives every rotation decision, and a `Clock` bean makes the
epoch day injectable in tests. Three things are day-seeded:

- **Seed selection**: eligible seeds (WATCHING/WANT_TO_WATCH entries) partition into rich/thin
  tiers by cached vote count (`RICH_SEED_VOTE_COUNT_GTE = 300`, from `tmdb_title_cache
  .vote_count`; NULL counts as thin), each tier shuffled independently, rich tier drawn first
  (#266). A low-vote or uncached seed can still surface, but only after the well-known ones —
  without tiering, an obscure or low-signal seed had equal odds of hogging a rotation slot.
- **Page depth per feed** (#249): each feed draws one TMDB page from a bounded, feed-specific
  range rather than always page 1, deepening the reachable candidate pool without adding calls.
  Recommendations/similar stay shallow (`MAX_SEED_FETCH_PAGE = 3` — those endpoints genuinely
  run out). Discover-backed shelves (genre-profile, `NEW_RELEASES`) draw pages 1–6
  (`MAX_DISCOVER_FETCH_PAGE`). `TRENDING` stays shallow (1–3, `trending/week` thins fast).
  A deep page that comes back empty falls back to page 1. TMDB call budget per compute stays
  bounded regardless of depth: one page per feed, doubling only on a fallback.

### Taste-profile construction

Every profile-building pass (genre profile, keyword affinities, person profile, and the
discover-filter genre cut) reads the same per-entry inputs and applies two multipliers before
counting:

- **Status/rating weight** (`profileWeight`, #232 + #273): WATCHING/WATCHED count double a
  WANT_TO_WATCH entry for genre profiling — but seed *eligibility* (which entries can anchor a
  "Because you added X" shelf) stays WATCHING/WANT_TO_WATCH only, so a finished title shapes the
  profile without generating its own shelf. A thumbs rating overrides the status weight
  entirely: UP → 4.0 (above WATCHED's 2), DOWN → −2.0. This closes a gap the status-only model
  had — finishing a hated show used to strengthen its genres in the profile just by virtue of
  being WATCHED.
- **Recency decay** (#274): every contribution is scaled by `0.5^(ageDays / half-life)` against
  `updated_at` (falling back to `added_at`), floored so old history never zeroes out fully.
  Defaults: 90-day half-life, 0.2 floor (reached around 209 days), both configurable via
  `SuggestionTuningProperties`. Age is computed in whole days off the injected `Clock`, so
  profiles are stable within a day and the #231 same-day reproducibility guarantee holds.
  Decay applies to rating weights too — a stale dislike stops steering as hard, same as a stale
  like fades. One exemption: the person-affinity recurrence floor (below) stays an undecayed
  plain count, matching its own exemption from rating weighting.

Frequency-counted profiles (keyword affinities, person profile, the discover genre cut) instead
weight each contributing title by `signalWeight` — UP 2.0, DOWN −1.0, unrated 1.0 — and drop
any keyword/genre/person whose weighted frequency nets non-positive, so something carried only
by disliked titles can't make the profile. Two specifics:

- **Keyword affinities** (`buildKeywordAffinities`, #271): top `MAX_KEYWORDS` by frequency,
  ties broken by id for day-to-day stability. Names ride alongside ids in the cache (see TMDB
  cache section above); rows without a cached name can't seed a labeled shelf.
- **Person profile** (`buildPersonProfile`, #269): counts each person across cast + director
  credits, floored at `PERSON_MIN_TITLE_COUNT = 2` — recurrence is the signal (unlike keywords,
  which count once per title), so the floor is a plain appearance count over non-DOWN-rated
  titles, not the weighted score. One loved title still isn't "you keep watching this person";
  ranking within the profile does use the weighted score.

### Scoring & jitter

A candidate's score is genre affinity plus per-signal boosts read from one batch cache lookup
per seed (`cacheSignalBoosts`): `KEYWORD_MATCH_WEIGHT = 2.0` per shared top-5 keyword,
`PERSON_MATCH_WEIGHT = 3.0` per shared top-5 person, `STREAMABLE_BOOST = 2.5` when the
candidate is available on a configured watch provider. Uncached candidates get no boost.

Day-seeded jitter (#248, proportional since #267) then perturbs the stable sort:
`rankByTasteProfile` and the `TRENDING` rerank each add a per-candidate ± offset
(`jitterByCandidate`) before sorting. Two things drove the design:

- TMDB recommendations/similar are stable and the pre-#248 scoring was deterministic, so the
  daily reshuffle only ever rotated exact-score ties — the same top scorers floated to the top
  every day, and once suppressed by the (now-retired) hard-suppression scheme, boomeranged
  straight back the moment they aged out.
- A flat jitter amplitude (the original ±1.0) rivaled the entire signal on sparse profiles (a
  zero-affinity candidate could out-jitter a multi-signal match) while being negligible on rich
  ones, since profile weights are unnormalized sums that grow with watchlist size.

So the amplitude is proportional to the candidate's own base score:
`max(SCORE_JITTER_FLOOR = 0.25, SCORE_JITTER_FRACTION = 0.15 × score)`. This reorders near-peers
at every profile scale while a genuinely dominant score (roughly 2× the runner-up) still wins
every day, and the floor keeps zero/low-score candidates rotating without letting them outrank
a real genre match. `jitterByCandidate` draws exactly one `nextDouble` per distinct candidate
in list order and scales it after the draw, so rng consumption — and same-day reproducibility —
is independent of amplitude.

### Shelf filling & diversification

`fillShelf` is the common point every score-ranked seed feed and every order-only discover feed
flows through, which is why cross-cutting shelf policy lives here rather than in each feed.

- **Genre-cluster diversification** (#265): a same-genre cap (`MAX_PER_GENRE_CLUSTER = 4`)
  applies only to feeds with a real genre mix — per-seed recommendations/similar,
  `FINISHED_SEED`, `TRENDING`. Discover-backed shelves (`GENRE_PROFILE`, `NEW_RELEASES`)
  are exempt: they're already filtered to the user's top genres by construction,
  so the cap used to chop a 20-result page down to ~4 and starve the shelf. The cap keys on a
  candidate's full genre set — it's skipped only when *every* genre the candidate carries is
  already saturated — rather than TMDB's arbitrary first-listed genre, so a candidate bringing
  any fresh genre still gets in.
- **Soft recency penalty** (#264, replacing binary suppression + top-up): applied as a
  positional demotion, a stable re-sort by `index + weight × RECENCY_DEMOTION (16)`, where
  weight comes from `SuggestionImpressionService.recencyWeights` — 1.0 for shown yesterday,
  decaying linearly to 1/window at the suppression window's edge (default 7 days), and absent
  beyond it. Positional (not score) demotion was the deliberate fix for two failure modes of
  the old binary suppression: a shown-yesterday title sinks past a full shelf instead of being
  hard-excluded, so shelves fill toward `MAX_SHELF_SIZE` instead of pinning at whatever was left
  after suppression; and a window-edge title recovers most of its rank (~2 positions) instead of
  snapping back in all at once via the old top-up mechanism (#246), which is deleted along with
  it — every served title is simply re-recorded, safe under a continuous penalty since it just
  starts sinking again. The penalty follows the user, not the watchlist (#247): a shared list
  answers to the union of every member's impressions.
- **Thin-shelf gating + catch-all pooling** (#266): a per-seed or finished-seed shelf stands
  alone only if it clears `SEED_SHELF_MIN_FRESH = 6` fresh (non-penalized) titles after
  `fillShelf`. Below that floor, the shelf releases its dedup claims and pools its full
  candidate list into a single aggregate; all such leftovers across every under-floor shelf are
  merged, deduped, and re-ranked together as one "More picks for you" shelf
  (`rankByTasteProfile` on the combined pool). This replaced 3–5-tile stub shelves from niche
  seeds or repeat-heavy feeds — their best candidates now surface in the aggregate instead of
  rendering a nearly-empty shelf of their own.

### Dismissals and thumbs-down vetoes

"Not interested" (#268, `suggestion_dismissals`, one row per `(user_id, tmdb_id)`) is permanent
and explicit-intent, unlike the impressions table's time-windowed, continuously-recorded
penalty above — it's undoable but doesn't decay. Dismissed ids seed the cross-shelf `seen` dedup
set before any shelf is built, so a dismissal excludes a title from every shelf kind at the one
point they all flow through, and a dismissed title can never re-enter via the thin-shelf
`seen.remove` release (that release only touches ids that actually made it into a shelf).
Dismissals are user-scoped like impressions (union over a shared list's members).

A **thumbs-down** (#273) now seeds `seen` the same way (#322,
`TitleRatingService.downRatedExternalIds`). It previously only steered the taste profile through
a negative `profileWeight`, which meant a title a member had explicitly rejected could still be
suggested back to the list — the gap only stayed invisible because a rated title is usually
already on the watchlist, and therefore already in `seen` as an owned id. The exclusion reaches
titles rated on *any* of the user's lists, since ratings are user-scoped.

Note the deliberate asymmetry with `TitleRatingService.effectiveRatings`, which still **nets** a
shared list's ratings (one member's UP and another's DOWN cancel to unrated). Blending what the
members *like* is a fair way to score candidates; there is no fair way to *show* someone a title
they said no to. So scoring nets, and exclusion vetoes — the same rule dismissals already
followed. Ratings are keyed on the internal `titles.id` while the dedup set works in TMDB
external ids, so `TitleRatingRepository.findDownRatedExternalIds` bridges the two with an
explicit entity join (there is no JPA association between `TitleRating` and `Title`).

### Specialty shelves

**Franchise continuation** (#272, `FRANCHISE`) is structurally different from every other
shelf: `FranchiseShelfBuilder` runs *before* the seed shelves, and not inside the daily-rotated
exploration switch, so it isn't capped by `MAX_EXPLORATION_SHELVES` and isn't gated by
`MIN_SHELF_SIZE` — a single remaining sequel is still the single best suggestion. It gets first
pick of the `seen` dedup set so a sequel can't be crowded out by a generic candidate. Candidates
come only from WATCHED/WATCHING movie entries' cached collections (WANT_TO_WATCH is excluded —
franchise continuation is a completed-interest signal); the day-seeded rng picks one qualifying
collection, and results sort by release date, not taste-profile score. It's exempt from both
score jitter and genre diversification — the franchise itself is the coherence axis — and from
the recency penalty, since a positional demotion could only reorder the shelf (never shrink it)
and mixing in cross-shelf exposure would break the release-order contract; impressions are still
recorded on serve. Unreleased parts are excluded outright (a null release date counts as
unreleased, deliberately the opposite of the episode-progress null-means-aired rule). Owned
parts — including the seed title itself, which TMDB returns as one of the collection's parts —
fall out through the shared `seen` set, so the shelf naturally empties once the franchise is
complete.

**Keyword shelves** (#271, `KEYWORD`) and **person shelves** (#269, `PERSON`) join the
day-rotated exploration slot alongside `TRENDING` and `NEW_RELEASES`, capped at
`MAX_EXPLORATION_SHELVES = 2` per compute (#235) — a kind that can't fill yields its slot to the
next. Both are exempt from genre diversification, matching `FRANCHISE`, since their theme (the
keyword or the person) is the shelf's coherence axis rather than genre mix. `KEYWORD` picks one
named keyword from the profile via the day-seeded rng and discovers a shallow page (1–3) of
either media type (whichever the profile leans toward) — single-keyword catalogs thin fast, so
rotation comes from the keyword draw, not page depth; it's discover-backed and therefore takes
the watch-provider filter below. `PERSON` is movie-only (TMDB's TV discover has no `with_people`
filter), always page 1 since filmographies are shallow, and labels itself "Directed by X" when
the person directs at least as often as they act, "More with X" otherwise.

**The rotating `HIDDEN_GEMS` kind was removed in #375**, taking the rotation from five kinds to
four. It was a genre-filtered `vote_average.desc` discover query on a page drawn from a mid-deep
band [4, 18], handed straight to `filler.fill` with no taste ranking — "obscure" approximated by
page depth, never reading TMDB's `popularity` at all. `ShelfKind.HIDDEN_GEMS` stayed on the enum,
emitted by nothing, until #376 gave the name to a properly scored shelf (below).

⚠️ **The removal is deliberately not byte-identical in the tuning output.**
`Collections.shuffle(order, ctx.rng())` consumes `size - 1` draws, so a four-element shuffle takes
3 where five took 4 — a different daily permutation for every user — and on days `HIDDEN_GEMS` used
to win the 2-of-5 lottery its page draw disappears and a different kind fills the slot. The
invariant that *was* checked: the diff touches exploration shelves and nothing else. Franchise,
both-watch, seed, genre, and the pooled catch-all all build before `explorationShelves.build(ctx)`
in `SuggestionService.compute`, so they take their rng draws first and cannot be perturbed by
anything downstream. Zero non-exploration shelves moved across all three kind-bearing reports.

### Hidden gems (#376)

`HiddenGemsShelfBuilder` gives the `HIDDEN_GEMS` kind back to a real shelf, "Hidden gems for
you": well-rated titles in the members' genres that they are unlikely to have heard of. It is a
dedicated pipeline stage rather than an exploration kind, and three genuine upgrades on what #375
removed — always-on for anyone with a genre profile instead of winning a 2-of-5 daily lottery; an
obscurity test on TMDB's own `popularity` value instead of a discover page-depth proxy; and the
page ranked by `CandidateScorer.rankByTasteProfile`, where the old kind passed raw discover order
to `filler.fill`.

The shape: bail if `profile.dominantGenres()` is empty (before any rng draw), draw one page from
the standard `DiscoverPolicy.MAX_FETCH_PAGE` band, fetch a `vote_average.desc` discover page at
`vote_count.gte=200` with the provider filter when enabled, rank the **full** page, *then* gate to
`popularity != null && popularity < ceiling`, fill without diversification, and return null under
`MIN_SHELF_SIZE`. The old deep [4, 18] page band is gone on purpose: that band *was* the obscurity
filter, and with a real gate it is redundant, so the shallow pages become usable stock again.

**Stage placement** is after `genreShelves`, before `explorationShelves`. Franchise, both-watch,
seed and genre all have a stronger precision claim on the shared `seen` set, so hidden gems sits
behind them; it sits ahead of exploration because it is always-on and taste-scored where the
exploration kinds are a lottery. Recorded here so it isn't re-litigated silently — moving it
changes every user's shelves.

⚠️ **Gate *after* ranking, not before — the obvious order is wrong.**
`CandidateScorer.jitterByCandidate` draws once per distinct candidate, so filtering first would
make the number of rng draws a function of the ceiling *value*: every downstream exploration shelf
would then shift for every user whenever anyone re-tuned the ceiling. That is a class of blast
radius no other tuning knob has — the rest change scores, not draw counts. Ranking the full page
pins the draw count to page size and keeps the ceiling a free knob.
`hiddenGemsCeilingDoesNotChangeRngConsumption` pins it, and fails against the filter-first order.

⚠️ **Null popularity is excluded, not admitted.** Only TMDB-sourced feeds populate the field
(#374); a null means the candidate arrived by a path that cannot answer the question this shelf
asks, and admitting nulls would let the most popular titles through the gap.

⚠️ **The absolute ceiling will drift, and that is the accepted trade.** TMDB `popularity` is
unbounded and inflates over time, so a fixed number ages. It was chosen over a percentile-of-page
gate for interpretability and because it is re-tunable without a code change —
`suggestions.tuning.hidden-gem-popularity-ceiling` is the escape hatch. The shipped 20.0 is
calibrated, not guessed: over 360 titles sampled from live `vote_average.desc` discover pages
(`vote_count.gte=200`, three movie and three TV genres, pages 1/3/6) the median popularity was
16.4, so 20 keeps a little over half the feed and leaves ~11 of 20 candidates per page before
dedup and provider filtering thin it. The distribution is uneven in ways worth knowing before
re-tuning: TV is far more popular than movies on this feed (median 24.5 vs 10.6), and page 1 is
the popular end (median 28.8 vs ~11–14 deeper), so TV page 1 is the tight cell (~4 of 20 pass).

⚠️ **Provider filtering and the gate compound** — both thin the same page, so provider-configured
lists hit the `MIN_SHELF_SIZE` bail more often. In the harness they still fill (7 and 6 titles on
the two provider-configured fixtures). If it ever bails too often the lever is the ceiling, not
dropping the provider filter and not a second page top-up — a top-up costs an extra rng draw and
would move every user's exploration shelves.

⚠️ **`SyntheticCatalog`'s popularity band was rescaled, and the divisor must stay a power of two.**
Until #376 nothing read popularity as an absolute — every feed only *sorted* by it — so the old
uniform 0..500 band was never calibrated against TMDB. Against it the shipped ceiling would reject
~96% of the universe and the shelf would never fill, which would read as a broken stage rather
than an uncalibrated fixture. It is now `rng.nextDouble() * 500 / 16` (0..31.25, median 15.6 vs
16.4 measured live). Dividing by 16 is exact in binary floating point, so every popularity-ordered
feed — trending, `discoverByPerson`, `discoverByKeyword`, and the `popularity.desc` discover that
feeds `GenreShelfBuilder` — sorts bit-identically to before. That matters because genre shelves
build *above* the insertion point: a rescale that perturbed their order would break the
re-baseline invariant for a reason unrelated to the new stage.

⚠️ **The tuning output was deliberately re-baselined, and the checked invariant is the boundary.**
The new stage consumes one page draw ahead of `explorationShelves`, so exploration moves for
everyone. Verified structurally rather than by eyeballing the diff (same method as #375): parse
each report into fixture → shelf → titles and classify every change by whether its kind builds
above or below the insertion point. Result across the six pre-existing fixtures — **0 shelves
above the insertion point moved** (franchise, both-watch, per-seed, finished-seed, more-picks,
genre-profile all byte-identical); every fixture gained a `HIDDEN_GEMS` shelf (3–9 titles); the
rest of the diff is exploration rotation. Repeat that classification, not a `diff -q`, for any
future change to this stage. New fixture `07-hidden-gems.json` covers a sharply concentrated,
provider-blind movie profile so the gate's own fill rate is observable in isolation.

### Watch providers (#270)

Users record their streaming services (`users.watch_region` + `users.watch_provider_ids`, edited
via `PATCH /api/users/{id}`). `ProviderContextResolver` resolves a `ProviderContext` from the
union of configured members' provider ids — but only enables provider-awareness when every
configured member shares one watch region. Conflicting regions disable it for that list. This is
a deliberate simplification, not an oversight: TMDB's discover endpoint takes exactly one
`watch_region`, so there's no way to filter for "available in region A for user 1 and region B
for user 2" in a single discover call, and provider ids themselves aren't comparable across
regions. Discover-backed shelves pass `with_watch_providers` + `watch_region` +
`with_watch_monetization_types=flatrate` and are marked `providerFiltered` in the API response;
recommendations/similar/pooled candidates instead get the flat `STREAMABLE_BOOST` described
above, since those endpoints have no provider filter to push down to TMDB. Served titles carry
`providerIds` badges from the cached region-scoped data; a null badge means the cache hasn't
seen that title/region pair yet, not that it's unavailable — the title detail page fills that
gap with a live call.

### What can we both watch (#322)

The provider context above answers *"can one of us stream this"* — a union. For a shared list
that's the wrong question. `BOTH_WATCH` answers the one a household actually opens WeWatch with:
what's on a service **all** of us have.

`ProviderContextResolver.resolveShared` intersects the members' provider ids into a second
`ProviderContext`, carried alongside the union one on `SuggestionContext`. TMDB's
`with_watch_providers` is an OR over the ids passed, so handing discover the *intersected* set is
exactly "streamable on a service all of you have" — the TMDB client needed no change, only a
different set. `BothWatchShelfBuilder` runs one discover per medium (TV and movie, mixed into a
single shelf — "what do we watch tonight" shouldn't have to pre-commit to a medium), ranks the
merged pool on the existing blended taste profile, and diversifies on fill.

The gate is strict: 2+ members, **every** one of them with a region and providers configured, a
single shared region, and a non-empty intersection. Anything else disables the shelf. The union
can safely ignore an unconfigured member because they add nothing to it; an intersection can't,
or the shelf would be promising a service nobody confirmed. An empty intersection is a real
answer ("nothing you can both stream") and the honest way to deliver it is to show no shelf, not
to quietly widen the filter.

Two consequences worth knowing:

- **Badges are context-dependent.** `attachBadges` takes both contexts and badges `BOTH_WATCH`
  from the intersection while every other shelf badges from the union — otherwise a both-watch
  tile could advertise a service only one member subscribes to, contradicting its own shelf.
- **The stage sits second, after franchise.** A remaining part of a series someone already
  started is still the more precise call, and a collection shelf barely competes for candidates;
  everything generic comes after. The frontend then *displays* it first
  (`SHELF_KIND_ORDER.BOTH_WATCH = -2`) — build order and display order have always been separate.

The builder draws nothing from the day-seeded `Random` when the gate fails, which is what let it
be inserted mid-pipeline without moving anyone's shelves: every tuning fixture that existed
before #322 is single-member, so the harness baseline came back byte-identical. The
`shared-household` fixture covers the qualifying case.

**Known limitation:** correctness rests on TMDB's discover filter, not on our own provider cache
— a candidate with no `tmdb_title_cache` row still belongs on the shelf (TMDB said it's
streamable there) but will render without badges until the cache warms.

### Tuning surface (#288)

The taste-profile weights, signal boosts, jitter shape, recency decay, and positional demotion
constant above are `@ConfigurationProperties("suggestions.tuning")` fields
(`SuggestionTuningProperties`) rather than `private static final` constants, so they can be
overridden per-environment without a code change. Defaults equal the original hardcoded values,
so an unset property changes nothing. Structural knobs — shelf sizes, page-depth bounds, TMDB
call budgets — deliberately stay plain constants: they bound cost and shape, not taste, and
don't belong on the same tuning surface. An offline harness
(`backend/src/test/java/com/wewatch/api/tuning/`, run via `./mvnw test -Ptuning`) replays fixture
watchlists through the real `SuggestionService` against a deterministic synthetic TMDB catalog
(no network) and diffs shelves across parameter sets — for evaluating a tuning change's effect
before shipping it, without touching production data.

## API Documentation (#297)

The REST API is documented via [springdoc-openapi](https://springdoc.org/)
(`springdoc-openapi-starter-webmvc-ui`), generating both Swagger UI and an OpenAPI 3 spec from
annotations on the existing controllers/DTOs (`@Tag`, `@Operation`, `@ApiResponses`, `@Schema`)
rather than a hand-maintained spec file. `OpenApiConfig` registers the API metadata and a
`bearerAuth` `SecurityScheme` (HTTP bearer, JWT format) as a global security requirement, which
is what powers Swagger UI's "Authorize" button against the app's self-issued JWTs; the two public
controllers (`HealthController`, `AuthController`) override it with an empty
`@SecurityRequirements` so Swagger UI reflects that they don't need a token.

When the docs are enabled, `SecurityConfig` permits `/v3/api-docs/**`, `/v3/api-docs.yaml` (a
sibling path the `/**` pattern does not match), `/swagger-ui/**`, and `/swagger-ui.html` alongside
the existing `/api/health` and `/api/auth/**` matchers — otherwise `anyRequest().authenticated()`
would block Swagger UI itself before a caller could authenticate. The docs endpoints are
unauthenticated *when enabled* by necessity: a caller needs the spec before they have a token.
Swagger UI is served directly from the backend, not proxied through the Vite dev server, so no
CORS changes were needed. Its webjar assets are served under `/swagger-ui/**` (via
webjars-locator-lite), so no extra matcher is needed for them.

**Opt-in exposure (#297, hardened by #343):** springdoc is disabled in the base
`application.properties` (`springdoc.api-docs.enabled` / `springdoc.swagger-ui.enabled` = `false`)
and switched on only by the `local` profile; `application-prod.properties` keeps an explicit
`false` pair as the record of the prod decision. #297 originally disabled the docs in the prod
profile only, which failed open — springdoc's own default is *enabled*, so any future profile, or
a deployment that forgot to set a profile at all, would have published the full API surface
(every route, DTO field, and error code) anonymously, and only the one prod file remembered to
say no. The API is allowlist-gated and the docs' only consumer is the first-party frontend
developer, so there is no benefit to offset that exposure.

`SecurityConfig` reads the same `springdoc.api-docs.enabled` key (with a fail-closed `:false`
default) to decide whether the docs matchers are `permitAll` at all — reusing springdoc's own
switch rather than minting an `app.docs.*` one means the security rule cannot drift apart from
whether the docs beans actually register. Gating on `api-docs.enabled` alone is deliberate:
Swagger UI is useless without the spec, so a config that enables the UI but not the spec gets
401s on the UI paths, which is fine. With the matchers gone the paths fall through to
`anyRequest().authenticated()` and answer 401 rather than 404 — prod no longer confirms the paths
are unmapped, and (because springdoc's controllers never load under `@WebMvcTest`) it is also
what makes the gate assertable in the security slice: `OpenApiDisabledByDefaultTest` pins the
no-profile default (the only test in the suite without `@ActiveProfiles`, on purpose — a typo in
the base properties would reopen the docs without failing any other test), `OpenApiProdSecurityTest`
pins the prod profile, and `OpenApiSecurityTest` remains the dev-side expectation. See
[`docs/api.md`](api.md) for how to reach Swagger UI locally.

## Person Endpoint (#304)

`GET /api/people/{personId}` (`PersonController`) returns a person's bio plus their acting
filmography, backed by TMDB's `/3/person/{id}?append_to_response=combined_credits`. As with
`getMovieDetail`, `TmdbClient` returns the raw TMDB record and the controller maps it to a DTO;
the credit selection lives in `PersonCreditsMapper` so its rules are unit-testable on their own.

**Why this uses `combined_credits` while the PERSON suggestion shelf uses
`discover?with_people`.** These look like the same query and are not. `TmdbClient.discoverByPerson`
wraps `/3/discover/movie?with_people=`, and TMDB offers no equivalent for TV — `/3/discover/tv`
has no people filter at all. That's fine for the `PERSON` suggestion shelf (#269), which is
movie-only by design, but reusing it for the person page would silently drop every TV credit,
which is wrong in an app that tracks both. `combined_credits` returns the bio *and* the full
movie+TV filmography in one request. **The asymmetry is deliberate; collapsing the two call sites
into one would quietly break the person page's TV credits.**

**Credit selection.** Acting credits (`cast`) only; crew is out of scope. Entries are dropped when
the media type is neither `movie` nor `tv` (TMDB emits others), when there's no `poster_path`
(nothing to render), when the credit is a talk/news/reality appearance, or when the character
marks it as an appearance-as-yourself. Survivors are sorted by `popularity` descending, deduped by
`(mediaType, id)` — a person can hold two credits on one title via a dual role or a recurring TV
guest arc — and capped at 100.

**No vote-count floor.** A `vote_count >= N` filter reads sensible for movies but silently deletes
real TV credits, whose vote counts run an order of magnitude lower. (Bryan Cranston's filmography
is ~58% TV.) Requiring a poster and dropping self-appearances is what actually removes the junk.

**Removing late-night junk takes two signals, not one.** Filtering on `character` alone does not
work: TMDB leaves the character *blank* on many talk-show credits — "LIVE with Kelly and Mark" and
"The Tonight Show with Jay Leno" both come back with `character: ""` — and they outrank real
credits on popularity, so they land near the top of the page. The reliable signal is the genre
tag, so the mapper drops TMDB's TV genres Talk (10767), News (10763), and Reality (10764). Those
ids exist only in TMDB's TV genre list, so matching them unconditionally cannot drop a movie. The
`character` check still runs alongside it, catching self-appearances embedded in otherwise
scripted titles (`Self`, `Self - Guest`, `Himself`, `Herself`, case-insensitive with suffixes).

Two deliberate non-filters. Blank characters are **kept** — on a movie a blank character usually
means a real film whose cast TMDB hasn't detailed yet. And playing a fictionalized version of
yourself is a real role, which TMDB credits under the person's own name rather than `Self`, so
Keanu Reeves in *Always Be My Maybe* survives. Documentaries (genre 99) are also kept, since
filtering them would drop legitimate documentary work; the cost is that promo series like
"HBO First Look" can still appear, far down the list.

## Returning This Week (#321)

`GET /api/watchlists/{watchlistId}/returning?days=7` (`ReturningEpisodeController` →
`ReturningEpisodeService`) lists the watchlist's TV entries — any status (#416) — whose next
episode airs within the window, soonest first, one row per show. It reads only
`tmdb_episode_cache`, so it adds no TMDB traffic per page load. The frontend renders it as a
"Returning this week" panel on Home, below "Continue watching" (#456).

**Status is deliberately not part of the filter (#416).** The original #321 query scoped to
`WATCHING` only, on the assumption that a returning show sits there between seasons. In practice
a caught-up show gets parked in `WATCHED`, or in `WANT_TO_WATCH` used informally as "waiting on
more" — and for those users the panel never fired for exactly the shows they cared most about.
`findUpcomingByWatchlistId` no longer filters on `we.status` at all.

**Why not reuse `episodeProgress.nextAirDate`.** Every library entry already carries a
`nextAirDate` from `EpisodeProgressSummaryService`, which makes the whole feature look like a
client-side filter over data already in hand. It isn't. That field is the air date of the next
*unwatched* episode — for anyone behind on a returning show it is a date in the **past**, so
filtering on it would hide exactly the shows the feature exists to surface. The query here asks
a different question of the same table: what airs next, regardless of what you have seen. The
two fields look interchangeable and are not; don't collapse them.

**The window lives in Java, not in SQL.** The native query takes explicit `from`/`to` bounds
(`BETWEEN`, inclusive at both ends — an episode airing today and one airing exactly seven days
out both count, and null air dates drop out for free) and returns *every* matching episode; the
service computes the bounds from the injected `Clock` and keeps the first row per entry. The
obvious alternative — a `ROW_NUMBER()` CTE doing the per-show pick in SQL, as
`EpisodeProgressRepository.findNextEpisodeByEntryIds` does — was rejected because **no test in
this project executes SQL**: there is no `@DataJpaTest`, no Testcontainers, no `@SpringBootTest`,
and every repository is mocked. Logic pushed into that CTE would be logic no test could reach,
and the issue's acceptance criteria are specifically about window boundaries. Keeping the bounds
and the pick in Java makes them assertable from `ReturningEpisodeServiceTest` with a fixed
`Clock`. The SQL itself is still only verified by hand against local Postgres — same standard
`findNextEpisodeByEntryIds` is held to. If a DB-integration layer is ever added, this is the
first query that should get one.

`V23` adds `idx_tmdb_episode_cache_air_date`; the table's only prior index was the unique
`(tmdb_id, season_number, episode_number)`, useless for a date-range predicate.

### Nightly episode-cache refresh

`EpisodeCacheRefreshJob` (`@Scheduled`, `app.episode-cache.refresh-cron`, default 03:30 daily)
re-prewarms every TV show on a watchlist, any status (#416) — `TitleRepository.
findWatchlistedTvExternalIds`, renamed from `findWatchingTvExternalIds` when the `WATCHING`
filter was dropped from it in the same change as the returning query itself, so the two stay in
lockstep: widening the query without widening this job would leave `WATCHED`/`WANT_TO_WATCH`
shows queryable but stale, correct only by coincidence of whatever else happened to touch their
cache that day. This is not an optimization — it is what makes the feature *true*. The cache is
otherwise written only when a title is added, at startup backfill, or when someone opens a
season, so a season announced after a show's last prewarm is simply **absent from the cache**,
and "Returning this week" would confidently report nothing for precisely the show that just came
back. The issue's "no extra TMDB traffic" criterion forbids traffic *per page load*, which a
nightly job is not.

Cost is `1 + seasons` TMDB calls per watchlisted show, once a night. Before #416 this was
bounded to "tens of titles" (whoever a household was actively watching); it now tracks the size
of the whole TV library across every status, which is a real cost increase worth watching on a
large library. It reuses `TmdbCacheService.prewarmShow`, which is already `@Async` and already
swallows per-show failures, so one unreachable show doesn't cost the rest of the run.
`@EnableScheduling` had to be added to `WewatchApiApplication` (only `@EnableAsync` was present);
without it `@Scheduled` is silently inert. Set the cron to `-` to disable — worth doing in local
dev, where the job just burns TMDB quota.

Single-instance: every node would run its own refresh. Harmless today (the writes are idempotent
upserts), but it becomes duplicate TMDB traffic under horizontal scaling — move to a leader-elected
or externally-triggered job before adding a second instance.

## Stats (#323)

`GET /api/watchlists/{id}/stats` → `StatsController` → `StatsService`. Counts, watch time and a
genre breakdown for one watchlist.

**Scoped to the watchlist, not the caller.** `watchlist_entries` is keyed on watchlist, and
`episode_progress` has no `user_id` — a progress row belongs to an *entry*, so on a shared list two
members write to the same row. "My stats" is therefore not representable today, and pretending
otherwise (a `/api/stats` union over the caller's watchlists) would have dressed the household's
numbers up as one person's while also double-counting any title sitting on two lists. The page
follows the watchlist switcher instead, like Home and Discover. Per-member attribution needs a
`user_id` on `episode_progress` first.

### The two things the data model didn't have

The issue assumed "runtimes and cached genre metadata are all already stored". Two-thirds true:

- **Movie runtime was not stored anywhere.** `TmdbMovieDetail.runtime` was fetched on every movie
  detail call and discarded — `upsertMovieCache` never persisted it. V24 adds
  `tmdb_title_cache.runtime_minutes`.
- **Genre *names* were not stored.** Titles cache bare TMDB genre ids (`genre_ids`); the names
  existed only transiently on live detail calls, and `TmdbClient` had no genre-list method.

⚠️ **A new column on `tmdb_title_cache` does not fill itself for movies.** TV rows are TTL-refreshed
on read (`getSeasons`/`getSeasonDetail`), so a new TV field backfills for free — which is how
`keywords` and `watch_providers` were introduced. **Movie rows have no such path: nothing ever
re-fetches them.** `TmdbCacheBackfill` only prewarmed titles with *no cache row at all*, so every
already-cached movie would have kept `runtime_minutes = NULL` forever and the headline watch time
would have silently been TV-only. Hence the startup pass over
`TmdbTitleCacheRepository.findMovieIdsMissingRuntime()`, which re-prewarms those rows and is
self-limiting once they're populated. Any future *movie* field on this table needs the same
treatment — don't assume the TTL will save you.

`GenreCatalogService` resolves ids to names: Caffeine, 24h TTL, modelled on `WatchProviderService`
(same shape, same reasoning — a ~40-entry list that changes on the order of years). The movie and TV
catalogs merge into one flat map; their ids overlap only where the names agree (16 Animation, 18
Drama, 35 Comedy), and TV's own ids (10759 "Action & Adventure", 10765 "Sci-Fi & Fantasy") carry
their own names, so callers never need to know a title's medium to label it. A TMDB outage returns
an empty map rather than throwing — the numbers all come from our own tables, so losing the genre
bars must not cost the page its stats. The mapping function returns `null` on failure so Caffeine
records nothing and retries, rather than caching the outage for the whole TTL window.

### What counts

Entry status and episode progress answer different questions, and the split is deliberate:

- **Movies / shows finished** come from entry status (`WATCHED`).
- **Episodes watched** come from `episode_progress`, *regardless of entry status*. Being 40 episodes
  into a show you're still `WATCHING` is 40 episodes watched — and in practice this matters more
  than it sounds: the dev database has a show with 155 watched episodes sitting in `WANT_TO_WATCH`.
- A show flipped straight to `WATCHED` without ticking episodes writes no progress rows, so it
  counts as a show finished and adds no time. That is honest, not a bug: we have nothing to sum.

⚠️ **`findWatchedEpisodeRuntimes` joins the episode cache with a LEFT JOIN on purpose.** An episode
that's been ticked but has no cached row still yields a row, with a null runtime — so it counts
toward "episodes finished" and contributes nothing to the time. An inner join would drop it from
both, under-reporting the number users are proudest of. `itemsMissingRuntime` reports how many such
items there are, which is what makes the watch time legible as a floor rather than a fact.

**Genre breakdown is watch time, and a title counts in every genre it carries.** So the parts sum to
more than `totalMinutes` — it is a shape, not a partition. That is why the response is minutes and
the bars are scaled against the top genre: a percentage-of-total bar would imply a sum-to-100 that
isn't true, and would render >100% widths. The page says so in a footnote rather than hiding it.
Attributing by watch time (rather than by title count) also means an unfinished 60-episode show
shows up for what it is: 40 hours of drama is 40 hours of drama whether or not you finished it.

### Testing

All aggregation lives in `StatsService`, not in SQL — the same call `ReturningEpisodeService` makes,
for the same reason: **no test in this suite executes SQL** (every repository is mocked; there is no
`@DataJpaTest`/Testcontainers anywhere), so a `SUM`/`GROUP BY` in the query would be arithmetic
nothing could check. The two native queries are dumb row fetches, verified by hand against local
Postgres. `TmdbCacheBackfillTest` exists specifically because the runtime backfill is the kind of
thing that can silently do nothing and take every movie's watch time to zero with it.

## PWA Manifest (#324)

WeWatch is installable to the home screen: `frontend/public/manifest.webmanifest`, five PNG icons,
and a handful of `<head>` tags. **Installability only — there is no service worker**, so no offline
support and no cache-invalidation surface. Static files in `public/` need no build, Docker, or Vite
config change: Vite copies `publicDir` into `dist/`, the Dockerfile's `COPY . .` picks it up, and
nginx's `try_files $uri ...` serves real files ahead of the SPA fallback.

### The icons are generated, not drawn

The repo had **no image assets at all** — the only brand mark was `WeWatchLogo.tsx`, a 520×140
inline-SVG wordmark that cannot survive being squeezed into a square tile. So the app icon is a new
mark: a geometric "W" in brand teal `#22B6B0` on the app background `#0f1720`, stroked with round
caps and joins to echo the wordmark's Nunito 800 weight. **It is paths, not `<text>`** — a webfont
would not resolve in a headless renderer, and glyph rendering would drift between machines.

`frontend/public/favicon.svg` is the authoritative vector. `scripts/render-icons.sh` rasterises it
(and the two variants in `scripts/`) through headless Chrome — nothing else on a stock macOS box
rasterises SVG. The PNGs are committed; rerun the script only when a source SVG changes.

Three variants exist because three platforms crop differently: the `any` icons keep the rounded
tile; the `maskable` ones are full-bleed with the mark scaled to 0.78 so it survives Android's
circle/squircle crop (content must sit inside a centred circle of radius 40%); `apple-touch-icon.png`
is square and **opaque**, because iOS ignores manifest icons entirely and paints transparency black.

⚠️ **nginx does not know what a `.webmanifest` is.** Stock `mime.types` (checked on nginx 1.31.2)
has no mapping for the extension, so the manifest was served as `application/octet-stream`. The
exact-match `location = /manifest.webmanifest` in `nginx.conf.template` fixes the type — and, as a
bonus, keeps the manifest out of the SPA fallback. The `types` block is scoped to that location, so
it does not shadow the global type map (a `types` block *replaces* the map in its context — putting
one in `server` would have turned every PNG and JS bundle into octet-stream).

⚠️ **A missing static asset does not 404 — it returns 200 and a page of HTML.** `try_files $uri $uri/
/index.html` means a typo'd icon path is answered with `index.html`, which the browser then tries to
decode as an image. This is not hypothetical: `index.html` linked `/favicon.svg` from the first
commit and **no such file ever existed**; it went unnoticed for months precisely because the failure
is silent. `src/manifest.test.ts` now fails CI if any root-relative `href`/`src` in `index.html`, or
any icon in the manifest, does not exist on disk — and checks each PNG's real dimensions (read from
the IHDR header) against the size the manifest advertises. That file is `exclude`d from
`tsconfig.app.json` and compiled by `tsconfig.node.json` instead: it uses `node:fs`, and letting
`node` types into the app project is what would let app code reach for `process`, which Vite does not
polyfill in the browser.

### Standalone mode

`start_url` is `/`, not `/home`: the index route already redirects, and `/` is the one entry point
that stays correct whether or not the caller is signed in (every route but `/sign-in` is auth-gated,
so a signed-out launch correctly lands on sign-in). `theme_color` and `background_color` are both the
app background `#0f1720` — the app is dark-mode only (no `prefers-color-scheme` anywhere in
`index.css`), so one fixed pair is safe and the status bar reads as seamless. `orientation` is
deliberately unset; forcing portrait would be wrong on a tablet.

⚠️ **`env(safe-area-inset-*)` is currently inert, and that is the intended state.** `index.css`
already pads the mobile header (top) and mobile nav (bottom) for the notch and home indicator — but
those `env()` values resolve to **0** without `viewport-fit=cover` on the viewport meta, which is not
set. Without it, iOS insets the standalone webview itself and paints the strips with `theme_color`,
so nothing is ever obscured and no existing layout can break. If anyone adds `viewport-fit=cover` to
go edge-to-edge, those two paddings switch on and start doing real work — and the *left/right* insets
(landscape) are handled nowhere. That change needs testing on a physical device, not in Chrome's
device toolbar. `apple-mobile-web-app-status-bar-style` is omitted for the same reason:
`black-translucent` pushes content under the status bar and would require exactly that change.

⚠️ **An installed iOS PWA gets its own storage partition.** `localStorage` — where `AuthContext`
seeds the JWT for the #308 cold-load path — does not carry over from Safari, so each member signs in
once more inside the installed app. Expected, not a regression. Everything else about #242
tab-restore and #308 deep-linking is unaffected: same origin, same `BrowserRouter`, no `basename`.

---

## Security Headers (#337)

`frontend/nginx.conf.template` previously sent no security headers at all. The one that earns its
keep here is the **Content-Security-Policy**: the WeWatch JWT lives in `localStorage` and is a 24h
stateless token with no revocation (the accepted trade-off in "Session lifetime & hardening (#293)"),
so an XSS foothold would hand an attacker a day-long session nobody can kill. There is no known XSS
sink today — no `dangerouslySetInnerHTML` anywhere, React escaping throughout — so this is
defense-in-depth for a trade-off already made, not a fix for a live hole.

Alongside it: `X-Content-Type-Options: nosniff`, `frame-ancestors 'none'` (plus `X-Frame-Options:
DENY` for browsers predating it), `Referrer-Policy: strict-origin-when-cross-origin`, and HSTS.

### The CSP is an inventory of what the app actually loads

Every source in the policy is there because something breaks without it. The list is longer than it
looks like it should be, because two of the origins are easy to forget:

| Source | Directive | Why |
|---|---|---|
| `accounts.google.com/gsi/client` | `script-src` | the GIS script tag in `index.html` |
| `accounts.google.com/gsi/` | `frame-src`, `connect-src` | the Google button is an iframe, and it makes its own calls |
| `accounts.google.com/gsi/style` | `style-src` | styles GIS injects into our page |
| `fonts.googleapis.com` | `style-src` | the Nunito stylesheet, linked from `index.html` |
| `fonts.gstatic.com` | `font-src` | the font files that stylesheet then pulls |
| `image.tmdb.org` | `img-src` | every poster, still, cast photo and provider logo — `TmdbClient` hands the frontend absolute URLs |
| `data:` | `img-src` | the inline chevron SVG background in `index.css` |
| `'self'` | `connect-src` | the API: `services/api.ts` uses `const BASE_URL = '/api'`, same origin via the nginx proxy |

Google Fonts is the one most likely to be missed — the issue that filed this work didn't list it, and
omitting it doesn't error loudly, it just silently renders the app in a fallback font.

⚠️ **`style-src` needs `'unsafe-inline'` and cannot be rescued.** CSP governs inline *style
attributes*, and `WeWatchLogo`, `ShowDetailPage` (episode progress bar) and `StatsPage` (genre bars)
set `style={{ width: `${pct}%` }}` — a value computed at render time, so it can be neither hashed nor
nonced (nonces don't apply to attributes at all). The exposure is CSS injection, not script
execution. **`script-src` stays strict** and that is the directive doing the real work: Vite emits an
external module bundle and the built `dist/index.html` contains no inline script, so no
`'unsafe-inline'` or `'unsafe-eval'` is needed there. Keep it that way — a test asserts it.

### The session JWT stays in localStorage (#428)

**Decision (2026-12-22): keep it there, rather than move it to an `httpOnly` cookie.** The strict
`script-src` above is the compensating control, so the two stand or fall together.

What a cookie would buy: script injected into the page could no longer *copy* the token. That is a
real gain, because there is no revocation and a stolen token in active use keeps renewing itself
(#293). What it would not buy: injected script could still act as the user for as long as the page
is open, since the browser attaches the cookie for it.

What a migration would involve:

- CSRF protection. It is disabled in `SecurityConfig`, which is safe only because the browser never
  attaches a Bearer header on its own. `SameSite` would help but should not be the only defense.
- A logout endpoint, since JavaScript cannot delete an `httpOnly` cookie.
- Another way for the client to know it is signed in and when that ends. `AuthContext` reads the
  token synchronously on first render (#308), and re-checks its expiry on tab restore (#242) and on
  a timer.
- Reading the token from the cookie in the resource server and in `TokenRefreshFilter`, and rotating
  it with `Set-Cookie` instead of `X-Refreshed-Token`.
- One forced sign-in for everyone.

For an allowlist-gated, low-sensitivity app with no known XSS sink, that cost outweighs the gain.

⚠️ **The CSP keeps foreign script from running; it does not contain script that does run.**
`connect-src` blocks a `fetch` to another host, but script can still send the token away by navigating
the page to a URL that contains it. Don't loosen `script-src` on the theory that `connect-src` is a
second barrier.

**Revisit this if** sign-up opens beyond the allowlist (#293 already calls for revocable refresh
tokens then), a third-party script other than Google sign-in is added, or the app starts rendering
raw HTML. The `#428` tests in `src/security-headers.test.ts` go red on the last two: they pin
`script-src` and `connect-src` exactly, and scan `frontend/src` for raw-HTML and `eval`-style sinks.
The scan covers our own source only, not dependencies.

### Two traps in the nginx config itself

⚠️ **`add_header` in a `location` block silently drops every header declared in `server`.** nginx
*replaces* the inherited set rather than merging with it, the moment a location adds one of its own.
All five headers therefore live in `server`. `location = /manifest.webmanifest` is safe as written
(a `types` block doesn't reset headers), but adding, say, an `add_header Cache-Control` there would
strip the CSP from the manifest response and nothing would fail visibly. `src/security-headers.test.ts`
fails CI if any location block declares an `add_header`. All headers carry `always` so they also ride
on error responses, not just 2xx/3xx.

⚠️ **HSTS is gated on `X-Forwarded-Proto`, not `$scheme`.** Railway terminates TLS at its edge and
forwards plain HTTP to the container, so `$scheme` is *always* `http` here and would never fire. An
http-context `map` sets `$hsts_header` only when the edge reports the browser hop was HTTPS; nginx
omits an `add_header` whose value is empty, so a local `docker compose` run on `http://localhost:3000`
sends no HSTS at all. This survives `envsubst` only because the Dockerfile passes an explicit variable
list (`envsubst '$BACKEND_URL'`) — dropping that list would blank `$hsts_header` and
`$http_x_forwarded_proto` and emit an empty header. The coupling is invisible from the template, so
it is commented in both files.

The `/api/` location adds `proxy_hide_header` for `X-Content-Type-Options` and `X-Frame-Options`:
Spring Security sends both by default (verified against the running backend — 401s carry them), and
`add_header` appends rather than replaces, so without this every API response would ship each header
twice. `proxy_hide_header` does *not* reset `add_header` inheritance — only a nested `add_header` does.

### Testing

`src/security-headers.test.ts` is the second file-on-disk test after `manifest.test.ts` (#324), and
registered the same way — `exclude`d from `tsconfig.app.json`, compiled by `tsconfig.node.json`,
because it reads `node:fs`. It exists because **a blocked resource fails only in the built container**:
`npm run dev` serves no CSP at all, so a new third-party `<script>` or `<link>` in `index.html` would
sail through CI and every local run, then break in production. The test cross-checks `index.html`'s
external origins against the policy, and pins the directives an XSS foothold would need
(`default-src`/`frame-ancestors`/`object-src`/`base-uri`, and no `'unsafe-*'` in `script-src`).

The template itself is never executed by any test, so the policy was verified against the real
container: headers present on `/`, on an SPA-fallback route, on `/manifest.webmanifest` and on a
missing asset; HSTS absent over plain http and present with `X-Forwarded-Proto: https`; exactly one
copy of each header on a proxied `/api/` response. Then headless Chrome against the running container
with the real client id — the sign-in page (GIS script, its button iframe, Google Fonts) produced zero
CSP violations, and a probe page on the same origin confirmed the remaining directives: a TMDB poster
loads, a `/api` fetch reaches the backend, and an inline `style` width applies.

## Trailer Links (#340)

`GET /api/titles/detail` carries a nullable `trailerUrl` — a ready-to-open
`https://www.youtube.com/watch?v=<key>` — and both detail pages (`TitleDetailPage`, and
`ShowDetailPage` for a library TV entry, which already calls the same endpoint) render a
"▶ Watch trailer" link when it is non-null. Like `posterUrl`, the backend hands over a finished URL
and the frontend stays dumb.

**The data is free.** `videos` joins `credits` (#269) and `watch/providers` (#270) on the existing
`append_to_response` of `getMovieDetail` / `getTvDetail` — same request, bigger payload. No
`tmdb_title_cache` column, no migration, no backfill: title detail is served live from `TmdbClient`,
so none of the #323 movie-rows-never-refresh problem applies.

**Link out, don't embed.** An inline `youtube-nocookie.com` iframe would need a `frame-src` carve-out
in the #337 CSP and would pull YouTube's player JS and tracking into every detail view. A plain
`youtube.com/watch` link needs **no CSP change at all** — the policy sets no `navigate-to`, so
top-level link navigation is ungoverned — and on mobile it hands off to the YouTube app, which is
what the PWA (#324, no service worker, no in-app player) wants anyway. Do not add `frame-src` or an
`i.ytimg.com` `img-src` entry unless someone actually builds an embed or a thumbnail.

**Trailer buttons on `TitleCard` tiles are out of scope** for the same reason: a tile has no live
detail call behind it, so the video key would have to be cached, which reintroduces the #323 trap.

⚠️ **The pick lives in `TrailerPicker`, not in a private `TitleController` helper.** It is the only
real logic in the feature, and a private controller method is reachable only through
`@WebMvcTest`/`MockMvc` — a clumsy way to assert a dozen selection cases. Same reasoning as the #321
"keep the date window in Java so a test can see it" note. `TrailerPickerTest` covers the ranking, the
site and type filters, the tiebreak, and every null shape.

⚠️ **"Most recent" alone picks the wrong video.** TMDB returns a large mixed bag — 29 videos on The
Matrix at time of writing — and the *newest* entries are Featurettes and Behind-the-Scenes clips
(the 2026 ones postdate every trailer by years). So the type filter is what does the work: only
`Trailer` and `Teaser` on `site == "YouTube"` survive, ranked official-trailer > trailer >
official-teaser > teaser, and only then does the most recent `published_at` break the tie. Dropping
the type filter and taking the newest video would have linked The Matrix to a featurette.

`published_at` is compared as a raw ISO-8601 string — lexicographic order on that format *is*
chronological, and an undated video sorts below a dated one, which is the behavior we want anyway.

**Verified end-to-end against live TMDB and a running backend** (the pick logic is the part mocks
cannot validate): The Matrix resolves to its official 25th-anniversary trailer, Game of Thrones to
its show trailer, and a title whose `videos.results` is empty (TMDB 55555) returns `trailerUrl: null`
so no link renders.

## Authorization before lookup in addMember (#344)

`WatchlistController.addMember` resolved the target email *before* any authorization ran, and the
lookup's failure mode was observable: an unregistered address threw `NoSuchElementException` → 404
(echoing the address back), a registered one fell through to `addMember`'s `requireOwner` → 403, or
to 409 if already a member. Status alone told an unauthorized caller whether an address was
registered. The fix hoists `watchlistService.requireOwner(watchlistId, caller.getId())` above the
`findByEmail`, and `UserService.findByEmail` no longer reflects the probed address
("No user is registered with that email").

**The check is deliberately duplicated.** `WatchlistService.addMember` still calls `requireOwner`
itself. The controller's call is the ordering fix; the service's is the invariant, and it must stay
so that any future caller is safe by construction. The cost is one extra membership read on a rare,
non-hot path.

⚠️ **The fix could not live in `WatchlistService`.** The natural shape — `addMemberByEmail(watchlistId,
email, caller)` — is impossible: `UserService` already injects `WatchlistService` (it provisions the
personal watchlist on user creation), so the reverse dependency is a cycle. The controller is the only
seam where both services are in scope, which is *why* the ordering was expressible as a bug in the
first place.

⚠️ **This narrows the oracle; it does not close it.** Every user owns an auto-provisioned PERSONAL
watchlist, and `addMember` has no watchlist-type guard (the only `WatchlistType.PERSONAL` check in the
backend is on `delete`). So an authenticated attacker can still enumerate by probing against a
watchlist they legitimately own — they now merely have to use their own list instead of anyone's. What
actually bounds the exposure is that sign-in is **allowlist-gated** (#318), so the enumerable
population is a small, already-known set of addresses; the per-IP/per-email throttle raises the cost of
sweeping it. Closing the oracle properly means making the response indistinguishable for registered and
unregistered targets — i.e. invitation semantics, where adding an unknown address succeeds and sends an
invite rather than 404ing. That is a feature, not a bug fix, and is not in #344. **If WeWatch ever drops
the allowlist, build that before opening sign-up.**

`WatchlistControllerTest` covers the AC path (non-owner + unregistered email → 403, not 404) and
asserts `findByEmail` is never reached; the old ordering fails both new assertions, which is the point
of them.

## Canonical email casing (#345)

Email is the identity key at every boundary — registration, sign-in, provider linking, the allowlist,
watchlist member-add — and each layer used to compare it differently. The allowlist read was
`existsByEmailIgnoreCase`, but `UserRepository.findByEmail` was exact-match and `uq_users_email` (V1)
was a case-sensitive `UNIQUE`. So `Foo@x.com` and `foo@x.com` could become two accounts for one human:
the duplicate check missed the variant and the constraint happily accepted it. Which account a Google
sign-in linked to then depended on the exact casing Google returned.

The fix is one canonical form — trimmed, `toLowerCase(Locale.ROOT)` — in `security/EmailNormalizer`,
applied on write and matched case-insensitively on read, with the database as the backstop.

**Two layers, on purpose.** `UserService` normalizes every write (`create`, `update`,
`registerWithPassword`, `findOrCreateByProviderIdentity`) and reads via `findByEmailIgnoreCase`; V25
replaces the case-sensitive constraint with `UNIQUE (lower(email))`. The index is what makes the bug
*impossible* rather than merely unlikely — a case-variant insert that bypasses the service now fails
loudly with a constraint violation instead of silently minting a second account. Reads stay
`IgnoreCase` rather than "exact match on an already-normalized string" so a row that escaped
normalization (the `allowed_emails` rows are inserted by hand via psql, so hand-edited `users` rows
are plausible too) still resolves; Postgres serves it from the same functional index, so it is not a
scan.

⚠️ **`Locale.ROOT` is load-bearing.** Under a Turkish default locale `"I".toLowerCase()` is the
dotless `ı`, which would key an ASCII address to a non-ASCII string — a JVM-locale-dependent identity.
`EmailNormalizerTest` sets the default locale to `tr` to pin it; nothing else in the suite would catch
its removal.

⚠️ **`provider_id` is a second copy of the address.** `registerWithPassword` stores the email in
`provider_id` as well (password users key on `("email", <address>)`). Normalizing only the `email`
column would strand `findByProviderAndProviderId` against it, so both the write path and V25's
backfill canonicalize it.

⚠️ **The migration refuses to merge; the allowlist dedupe is safe.** Two `users` rows differing only
by case are two humans' watchlists, ratings and episode progress — V25 raises with the colliding
addresses and lets Flyway abort, so a person decides. `allowed_emails` gets the opposite treatment
(`DELETE ... WHERE a.id > b.id`): an allowlist row owns no data, so dropping the later duplicate is
lossless. Its `UNIQUE` was case-sensitive too, so two rows for one human could coexist there as well.

⚠️ **The sign-in credential is the one email entry point with no bean validation.** It arrives as a
JSON *string* inside `TokenRequest.credential` and is parsed by hand, so unlike `RegisterRequest` /
`AddMemberRequest` it never passes `@Email` — which means it is the only path that can carry
surrounding whitespace. The allowlist gate runs first and `existsByEmailIgnoreCase` folds case but not
whitespace, so an untrimmed address was answered **403 "not allowed"** — rejected by its own allowlist
row. Hence `parseEmailCredential` canonicalizes at the edge and `requireAllowedEmail` normalizes before
the lookup, so the throttle bucket, the allowlist gate and the user lookup all key off one string.
Found by driving the real flow, not by the unit tests.

**Entity annotations were removed, not updated.** JPA cannot express a functional index, so a
case-sensitive `unique = true` / `@UniqueConstraint` on `User.email` would describe a constraint the
schema no longer has (they were inert anyway — `ddl-auto=none`, Flyway owns the schema). `UserTest`
now pins that they stay *off*, and `UserEmailUniquenessTest` reads the shipped V25 file off the
classpath and asserts its shape — the same trick `ClientIpResolverTest` uses on the shipped
`trusted-proxies` default. Without it V25 could be deleted with a green build: **no test in
`backend/src/test` executes SQL** (no `@DataJpaTest`, no Testcontainers), so the migration itself is
verified by hand against local Postgres.

**Deploy order does not matter.** Reads are case-insensitive, so the new code tolerates
pre-migration mixed-case rows; the migration is a no-op on already-canonical ones. And nothing on the
authenticated request path looks a user up by email — `JwtTokenService` puts the user id in the
subject and `email` is an informational claim — so normalizing storage cannot invalidate live tokens.

**Relationship to #342.** This makes the `findOrCreateByProviderIdentity` link-by-email fallback
*casing-stable*; it does not decide whether that fallback should link at all. It slightly widens the
fallback's reach (it now matches case variants), which is the intent here and exactly why the
pre-hijack fix (#342) should land on top of it.

## Account linking & email immutability (#342)

Two unverified-ownership behaviors composed into a pre-hijack: `PATCH /api/users/{id}` let a user
change their email to any *allowlisted* address with no proof of ownership, and
`findOrCreateByProviderIdentity` fell back to `findByEmailIgnoreCase` on a first Google sign-in and
adopted whatever account it found — overwriting `provider`/`provider_id` while leaving the existing
`password_hash` in place. Claim a household member's address before they sign up, wait for them to
sign in with Google, and you are both on one account: they use it, and you still hold its password.

**The claim vector that mattered was not the one in the title.** `POST /api/auth/register` is
unauthenticated and gated *only* by the allowlist, so anyone who knows an allowlisted address can
already claim it by registering a password account for it — no `PATCH` required. Removing the email
change therefore does not close the pre-hijack; **the guard at the link sink is the whole fix.** Both
shipped, for different reasons.

### The link fallback now refuses accounts that hold credentials

`UserService.findOrCreateByProviderIdentity` throws `AccountLinkConflictException` (→ **409**, next to
`DuplicateEmailException` in `ApiExceptionHandler`) when the email-matched row has a `passwordHash` or
*any* `providerId`. That leaves exactly one adoptable case: a row with **no password hash and no
provider identity** — one nobody can sign into today, so linking it grants no one access they did not
already have. (`userService.create()` has no callers in `src/main`; in practice this is V1-era/seeded
rows, and keeping the branch is what stops the change from stranding them.)

Already-linked accounts never reach the fallback — they hit on `(provider, provider_id)`. The only
behavior that changes is a *first* Google sign-in against an account that already has a password: it
now 409s, telling the user to sign in with the password they already have, instead of silently
merging two identities.

⚠️ **Clearing `password_hash` on link — the other option the issue floated — is not safe.** It locks
the squatter out of the password but hands the victim an account the squatter *seeded*: `addMember`
has no `PERSONAL` type guard (see "Authorization before lookup in addMember (#344)"), so the squatter
can already be a member of that account's watchlist and keeps read/write access after the link. Refuse
the link; do not try to launder the account.

⚠️ **The conflict must not feed the auth throttle.** `AuthController.exchangeToken` records an IP
failure for `InvalidCredentialException | RegistrationNotAllowedException` — `AccountLinkConflictException`
is deliberately **not** in that `catch`. It is a legitimate user hitting a wall, not a credential
guess; counting it would let a confused household member lock their own IP out of sign-in via the
#318/#336 buckets. `repeatedLinkConflictsDoNotThrottleTheClient` pins this (the slice sets
`ip-max-attempts=4`, so a counted failure would turn the 5th attempt into a 429).

This adds no enumeration oracle: reaching the branch at all requires a Google-verified credential for
the address (`GoogleTokenValidator` checks `email_verified`), so the caller already owns it.

### Email is now immutable identity

`UserUpdateRequest` has no `email` field, `UserService.update` takes `(id, displayName)`, and
`UserController` lost the allowlist check and its `AllowedEmailRepository` dependency. The frontend
never sent `email` — `updateStreamingSettings` is the endpoint's only caller — so no UI changed.
A body still carrying `"email"` is *ignored*, not rejected (unknown properties are not fatal), which
fails closed; `updateUserIgnoresEmailInBody` pins that there is no path from the request to an email
write. Changing an address is now an admin/DB operation.

Bonus: this retires the #345 trap where `provider_id` — a second copy of the address for password
users — went stale after an email change. The two copies can no longer diverge.

⚠️ **The enumeration/squatting exposure is narrowed, not closed, and the bound is the allowlist.**
Anyone allowlisted can still register a password account for another allowlisted address they don't
own; they simply can no longer *inherit that person's Google identity* when the rightful owner shows
up — the owner gets a 409 and the squatter gets nothing. Closing it properly means invitation
semantics (unknown address → invite, not an account), the same conclusion #344 reached. **If WeWatch
ever drops the allowlist, build that before opening sign-up.**

### Testing

The two rejection cases in `UserServiceTest` fail against the pre-fix code (verified by deleting the
guard and re-running), so they are real regression guards rather than restatements. `AuthControllerTest`
covers the 409 through the full MockMvc stack and the no-throttle rule. `SignInPage.test.tsx` (the
page's first test) stubs the GIS global, captures the callback the page registers, and asserts the 409
renders the password-instead message — the Google callback used to bare-catch every failure into
"Sign-in failed. Please try again.", which would have left a user with a working password no way to
learn that it was the way in.

The Google link path **cannot be exercised by curl**: `GoogleTokenValidator` verifies the credential's
signature against Google's JWKS, so a forged one 401s long before the service runs. It is covered by
tests; email immutability was additionally verified by hand against the running app and local Postgres
(register a password account, `PATCH` its email to another allowlisted address → 200, address
unchanged in `users`, `display_name` still updatable, password sign-in still works).

## Serving layer — compression & caching (#347)

`frontend/nginx.conf.template` had no `gzip` and no `Cache-Control`. The `nginx:alpine` base image
ships `#gzip on;` *commented out* in its stock `nginx.conf` (verified on 1.31.2), so every cold load
pulled the whole bundle uncompressed; and the content-hashed `/assets/*` files — immutable by
construction — got only heuristic freshness plus a conditional revalidation on every visit. Both are
fixed in the config alone; no application code changed.

Measured against the built container: the JS bundle goes **316,678 → 94,998 bytes** over the wire
(3.3×), CSS 35.6 kB → 7.1 kB.

### The #337 trap is what dictates the design

The obvious `location /assets/ { add_header Cache-Control ...; }` is exactly the mistake the
[Security Headers](#security-headers-337) section warns about: nginx **replaces** the inherited
`add_header` set the moment a location declares one, so it would strip the CSP from every file the
app actually runs on. `expires` avoids that (it sets `Cache-Control` without `add_header`) but cannot
emit `immutable`.

So the value is computed by a **`map $uri $cache_control`** — the same idiom `$hsts_header` already
uses — and added **once, in `server`**, next to the other five headers. No location declares an
`add_header`, so `security-headers.test.ts`'s inheritance guard keeps passing unchanged.

| `$uri` | policy | why |
|---|---|---|
| `~^/api/` | `""` | nginx omits an `add_header` whose value is empty. Spring Security already sends `no-cache, no-store, max-age=0, must-revalidate`; anything we add either duplicates the header or *weakens* it to something a browser may write to disk. |
| `~^/assets/` | `public, max-age=31536000, immutable` | Vite content-hashes the filename, so the URL changes whenever the bytes do. `immutable` is the part that stops a reload revalidating them anyway. |
| default | `no-cache` | `index.html` names the hashed bundles, so it is the one file a deploy must invalidate. `no-cache` still *caches* — it revalidates before use — rather than pinning a stale document for a heuristic freshness window. |

⚠️ **The `Cache-Control` `add_header` deliberately omits `always`,** unlike the five security headers.
Without it `add_header` applies to 2xx/3xx only — which is exactly the set that should carry a cache
policy. A long-lived policy on an *error* response is how a bad deploy pins a 404 in someone's browser
for a year. The security headers want the opposite (they must ride on errors too), which is why the
two differ one line apart.

⚠️ **`gzip_proxied any` is load-bearing, not boilerplate.** The default (`off`) skips compression for
any request carrying a `Via` header — i.e. potentially everything arriving through Railway's edge. Left
at the default, this change would compress perfectly under local `docker compose` and *nothing* in
production.

⚠️ **`gzip_types` lists both JavaScript media types.** 1.31.2's `mime.types` maps `.js` to
`application/javascript`, but nginx has moved on this before; naming only the current one means a
future base-image bump silently stops compressing the largest file we serve, with nothing going red.
`text/html` is deliberately *absent*: it is compressed implicitly whenever `gzip` is on and is the one
type `gzip_types` cannot control. `application/manifest+json` has to be named because it is not in
nginx's `mime.types` at all — the #324 manifest location declares it by hand, and a test now couples
the two lists so a future custom type can't ship uncompressed.

### `/assets/` gets its own location, to keep it out of the SPA fallback

```nginx
location /assets/ { try_files $uri =404; }
```

A missing `/assets/*.js` used to answer **200 + `index.html`** (the #324 trap — the SPA fallback
swallows it and the browser parses a page of HTML as JavaScript). That was merely confusing before;
with a year-long `immutable` policy on the prefix it would be *cached*. The `=404` makes a bad deploy
fail loudly, and — per the `always` decision above — an error carries no cache policy at all, so
nothing about it persists.

Unversioned static files (`favicon.svg`, the PWA icons, `manifest.webmanifest`) fall to the `no-cache`
default and so revalidate. That is a deliberate trade: a handful of ~150-byte 304s per cold load, in
exchange for a changed icon or manifest propagating immediately. It is not worth a hashing scheme.

### Testing

`src/nginx-serving.test.ts` is the third file-on-disk test after `manifest.test.ts` (#324) and
`security-headers.test.ts` (#337), registered the same way (`exclude`d from `tsconfig.app.json`,
compiled by `tsconfig.node.json`, because it reads `node:fs`). It exists for the same reason they do:
**none of this is observable under `npm run dev`**, which serves the app from Vite with no nginx in the
loop — the config can only break in the built container, i.e. in production. It pins the gzip type
list, `gzip_proxied`, each branch of the cache map, the absence of `always` on `Cache-Control`, and the
`=404`. All 9 fail against the pre-#347 config.

The template is still never *executed* by any test, so the behavior was verified against the built
container: gzip fires on JS/CSS/SVG/manifest (and not on PNG); `/assets/*` carries
`public, max-age=31536000, immutable` **and** all five #337 headers; `/` and an SPA deep link carry
`no-cache`; a missing asset is a 404 with **no** `Cache-Control` but with the security headers intact;
the manifest keeps `application/manifest+json` *and* its CSP; HSTS still fires only with
`X-Forwarded-Proto: https`; and a proxied `/api/health` against the real backend carries exactly one
`Cache-Control` — Spring's own, `no-store` intact — with no duplicated `X-Frame-Options` or
`X-Content-Type-Options`.

`gzip_static` is compiled into the base image (`--with-http_gzip_static_module`), so precompressing the
bundle at build time is available as a follow-up: it would trade a little image-build time for a better
ratio (zopfli/`gzip -9`) and zero per-request CPU. Not done here — on-the-fly at `gzip_comp_level 5` is
already the bulk of the win.

## Forwarded protocol (#348)

Railway terminates TLS at its edge and forwards plain HTTP into the container, so **`$scheme` inside
nginx is `http` for every request that will ever reach it** — it describes the edge-to-container hop,
never the browser's. #337 already knew this (HSTS keys off `X-Forwarded-Proto`, not `$scheme`), but the
`/api/` proxy did not: it sent `proxy_set_header X-Forwarded-Proto $scheme`, overwriting the edge's real
value and telling the backend that every request in production arrived over plain HTTP. One header, two
readings, disagreeing about the same request.

Nothing consumes it server-side today — `server.forward-headers-strategy` is unset, so Spring ignores
`X-Forwarded-*` entirely, and the #336 throttle reads `X-Forwarded-For` — which is the only reason this
was latent rather than a live bug. The first feature to generate an absolute URL, set a `Secure` cookie,
or issue a proto-aware redirect would have inherited the lie.

### One map, two consumers

```nginx
map $http_x_forwarded_proto $forwarded_proto {
    "~^(?<edge_proto>https?)\b"  $edge_proto;
    default                      $scheme;
}
map $forwarded_proto $hsts_header { ... }   # was keyed on the raw header
```

The `/api/` proxy and the HSTS header now both read `$forwarded_proto`, so they cannot drift apart again.
Rewiring HSTS onto it is a fix in its own right: the old exact-match `https` key misses a *chained* value
(`https, http`) and would silently stop sending HSTS in production.

⚠️ **The regex is deliberate; the canonical pass-through idiom is wrong here.** The usual
`default $http_x_forwarded_proto; "" $scheme;` forwards whatever the caller sent, verbatim — and the
entire motivation for this change is that something downstream will eventually *build a URL* out of this
value. Only `http` or `https` can leave this map; anything else falls back to the protocol actually spoken
to the container. Case-sensitive on purpose: `~*` would capture `HTTPS` verbatim and then miss the
exact-match `https` key in `$hsts_header` below it.

⚠️ **Leftmost wins here; rightmost wins in `ClientIpResolver` (#336).** For a chained
`X-Forwarded-Proto: https, http` the **first** entry is the original client hop. For `X-Forwarded-For` the
**last** entry is the one a trusted proxy wrote, which is why that walk goes right to left. The two
conventions genuinely differ — the asymmetry looks like a bug and isn't.

⚠️ **`server.forward-headers-strategy` stays off.** Forwarding the correct value and *honoring* it are
separate decisions; only the first is in scope. Enabling it activates Tomcat's `RemoteIpValve`, which
rewrites `getRemoteAddr()` at the container level — the input to `ClientIpResolver`, which rejected that
valve precisely because no test in this suite starts a container to catch the interaction. Whoever first
needs the value on the backend should make that call with the throttle in front of them.

### Testing

`nginx-serving.test.ts` gains five assertions: the forwarded value, the `$scheme` fallback (the local
`docker compose` path — it publishes `3000:80` straight at nginx, so there is no edge header at all), that
the map can emit only `http`/`https`, that HSTS shares the source variable, and that the Dockerfile's
`envsubst` is given an explicit variable list. Four fail against the pre-#348 config.

That last one is new coverage rather than a regression guard: the template's top comment has always warned
that `$hsts_header`, `$forwarded_proto` and `$http_x_forwarded_proto` survive image build only because the
Dockerfile passes `envsubst '$BACKEND_URL'` — a bare `envsubst` blanks **every** `$`-token in the file, and
the config nginx runs would quietly be a different file from the one in this repo. Nothing pinned it.

The proxied value is a *request* header, so unlike #337/#347 it cannot be seen with `curl -I` against the
container. Verified by pointing `BACKEND_URL` at an echo server that prints the headers it receives:
`https` in → `https` forwarded (the bug: was `http`), `http` → `http`, **no header → `http`** (compose),
`https, http` → `https`, and `gopher://evil` → `http`, not the junk. HSTS still fires for an `https` edge
hop and still stays silent locally.

## Browse Discover by genre (#384)

Discover could answer two questions: "does TMDB have *this title*?" (search) and "what should we
watch?" (shelves). It could not answer "show me sci-fi we'd like" — a category request, which is the
one question a recommender is best placed to answer, since the taste profile that powers the shelves
answers it directly. `GET /api/suggestions/browse?watchlistId=&type=&genres=&page=` →
`GenreBrowseService` is that answer. Fourth and last phase of the genre epic (#385), after #381
(plumbing), #382 (the Library filter and the shared `GenreFilter`) and #383 (the dice).

Selecting genres is what puts Discover into a medium-scoped mode. **With nothing selected nothing
changes**: the text search is still the all-medium multi search, and an empty box still renders the
shelves.

| query | genres | renders | medium |
|---|---|---|---|
| — | — | suggestion shelves | all |
| "matrix" | — | multi-search results | all |
| — | Romance + Comedy | taste-ranked browse feed | picker |
| "matrix" | Sci-Fi | search results, filtered client-side | picker |

(The medium came from a pair of standalone Movies/TV pills as shipped; #398 folded that switch into
the Genres picker itself — see below.)

### It is not a pipeline stage, and that is the whole design

The suggestion stages share one dedup set and one day-seeded `Random`, so stage order is behavior:
adding a draw or reordering silently moves every user's shelves. Browse therefore follows the
`RecommendationService` / `TonightService` pattern — a standalone `@Service` that calls
`SuggestionService.loadContext` (widened from `private` to package-private) to build its **own**
`SuggestionContext` per request. Each call mints a fresh rng, so browse draws from its own stream and
`./mvnw test -Ptuning` came back byte-identical across all four output files.

`loadContext` is exactly the right seam because it already assembles everything browse wants: the
taste profile, the provider union, and a `seen` set seeded with owned titles, dismissals (#268) and
thumbs-downs (#322). Nothing new had to be loaded, and no exclusion rule got a second
implementation to drift from the first.

Three deliberate departures from how shelves are built:

- **Badges, no provider filter.** Two AND-ed genres already narrow hard; stacking
  `with_watch_providers` on top is how browse ends up empty and reads as broken. The ranking still
  *boosts* streamable titles through `CandidateScorer`'s cache signals — a boost is not a filter.
  Verified live: for `28,878,12` the feed returns 20 titles of which exactly 1 (Superman, `[9, 1899]`)
  is on the member's services. Provider-filtering would have returned that one title.
- **No `ShelfFiller`.** It applies the impression recency penalty, genre diversification and
  shelf-size floors, and it mutates the shared `seen` set. That is all shelf shaping. A browse grid is
  a paged answer to a question the user just asked, and yesterday's impressions have no claim on it.
- **Ranking is within a page.** TMDB paginates by popularity, so page 2 holds less popular titles
  than page 1 however they score. "Load more" appends a second ranked page; the alternative is
  fetching all six pages up front to rank globally.

### `TmdbClient.discover` gained an overload, not a parameter

`with_genres` reads `|` as any-of and `,` as all-of. Shelves want OR ("any of your top genres");
browse wants AND ("a romantic comedy"). The logic moved into an 11-arg overload taking the join
separator and the existing 10-arg signature delegates with `"|"` — the same compile-compat trick
#374 used for `TitleSearchResponse`'s constructors, so all 29 existing call sites were untouched.

⚠️ **The pipeline must stay on the delegating signature.** `HarnessTmdbClient` (the offline tuning
harness) overrides *that* one; a shelf builder re-pointed at the overload would slip past the harness
and issue real HTTP calls during `./mvnw test -Ptuning`. The harness now overrides the overload to
throw `UnsupportedOperationException`, so that mistake fails loudly instead of quietly going to the
network.

⚠️ **The AND join reaches TMDB percent-encoded.** Spring's URI builder escapes the comma to `%2C`
(a test asserting a raw `,` fails), and the codebase had only ever sent `|` — so there was no
precedent for what actually goes over the wire. Both forms were checked against the live API before
the test was written: `with_genres=10749%2C35` returns 1,926 movies whose entire first page carries
both genres, where `10749|35` returns 10,072 of which one does. `TmdbClientTest` asserts the wire
form, not the argument.

### No cross-medium canonical genre list, deliberately

TMDB splits three concepts by medium — Action + Adventure vs Action & Adventure, Science Fiction +
Fantasy vs Sci-Fi & Fantasy, War vs War & Politics — and TV's catalog has no Romance, Horror or
Thriller at all. A canonical cross-medium list would need an OR nested inside the AND (`(878|14),35`),
whose precedence TMDB does not document, and would make "Action & Adventure" silently mean *or* on
the movie side. Scoping the browse to one medium avoids all of it: the picker shows one medium's real
catalog at a time and AND works as documented.

The consequence is that toggling the medium can empty a real selection. The frontend says so —
"Those genres aren't in TMDB's TV catalog…" with a one-click Clear — rather than falling back to the
shelves as though nothing had been asked. Note the *API* is permissive here: TMDB accepts a
movie-only genre id on a TV discover call and returns results, so medium scoping is a UI decision,
not a validation rule (`type=TV&genres=10749` returns TV rows, verified live).

### Frontend

`DiscoverPage` gains the `GenreFilter` from #382 (now beside the search box, #463). As #384 shipped, the
medium was a second pair of Movies/TV pills sitting beside it, reusing `.library-tab`; **#398 folded
that switch into the picker** — see "The medium moved into the picker" below. State lives in the URL
(`?q=`, `?genres=`, `?medium=`) so back-navigation and refresh restore it (#241). Three traps:

⚠️ **`setQuery` had the #382 bug.** It called `setSearchParams(q ? { q } : {})`, which replaces the
*whole* query string — invisible while `?q=` was the only param, and fatal once `?genres=` and
`?medium=` exist: every keystroke dropped the selection. Both writers now go through
`updateSearchParams`, which rebuilds from the current params.

⚠️ **A vanished genre is handled by intersection, not by pruning the URL** — #382's reasoning
exactly. A prune effect would need gating on "the catalog has loaded" or a cold deep link is wiped
before the fetch lands, and it would add a `set-state-in-effect` warning. Intersecting also means
Movies → TV → Movies gives the movie genres back.

⚠️ **The browse effect depends on the selection as a *string*.** `activeGenreIds` is a fresh array
every render, so an effect depending on it re-fires forever; `genresParam` (the joined ids) is
parsed back inside the effect. The mode also waits on `catalogSettled` — without it a deep-linked
`?genres=` flashes shelves for one round trip and fetches a shelf compute it will throw away, which
also records impressions that would sink those titles tomorrow (#264).

Apply writes `?medium=` alongside `?genres=`, so a shared browse URL always carries the medium it was
built for and cannot be re-derived out from under the recipient.

### Testing

`GenreBrowseServiceTest` (14) covers the AND join, the exclusions, badges-without-filtering, ranking
by taste profile, the cache key (including that the same ids in a different order are one entry), the
depth cap, the empty-genre rejection, and that `topPicks` is never called. `SuggestionControllerTest`
+8 and `TmdbClientTest` +2. **Proven guards**: flipping the join to `|` fails
`browseJoinsGenresWithAndAndServesTheRankedPage` and nothing else.

Frontend `DiscoverPage.test.tsx` +12. **Three proven guards**, each failing exactly one test when
reverted: restoring the whole-query-string `setSearchParams` (the typing test), letting the
suggestions effect run in browse mode (the "never fetches both" test), and removing the cross-medium
notice (its own test). ⚠️ The #305 reconcile test pins the *property*, not the `browseSeeded` flag —
the seed rides the same `Promise.all` as the titles, so tiles structurally cannot paint first and the
test still passes with the gate deleted (verified). Same shape as #363; don't read it as covering the
gate.

Verified live against local Postgres and the real TMDB key (`?watchlistId=2`, 15 owned titles):
20/20 results carry both requested genres; `popularity` stays out of the JSON (#374's `@JsonIgnore`
holds on the new endpoint); four genre pairs whose TMDB page 1 offers an owned title (Top Gun, Top
Gun: Maverick, The Punisher: One Last Kill, Scream 7) return it in **none** of them; pages 1 and 2
have zero overlap; `page=6` → 200, `page=7` → 400, `page=0` → 400; non-member → 403, no token → 401.
The dev DB has no dismissals or thumbs-down ratings, so only the *owned* third of `seen` was
exercised live — the other two come from `loadContext`, shared with the shelves and covered by unit
tests.

### The medium moved into the picker (#398)

The two standalone Movies/TV pills are gone. `GenreFilter` gained an optional medium mode
(`medium?: TitleType`, `mediumOptions?: Record<TitleType, Genre[]>`, `onApply` widened to
`(ids, medium?)`), so the trigger itself now states the whole scope — `Genres` / `Movies • Comedy` /
`TV • 3 Genres` — instead of the scope being split across two controls a user had to read together.
Frontend-only: no backend change, no new request shape, and no tuning run applies.

Both optional props are what keep `LibraryPage`, which has no medium concept, literally untouched —
its ten #382 tests pass unchanged, which the issue required. Three traps:

⚠️ **Outside medium mode the medium argument must be omitted entirely, never passed as `undefined`.**
`onApply([...draft], showMediums ? draftMedium : undefined)` looks equivalent to the old one-arg call
and is not: Vitest treats a call with an explicit `undefined` second argument as a different call
than a true one-arg call, and it broke exactly one `LibraryPage`-shaped assertion the moment it was
introduced. The commit branches (`if (showMediums) onApply(x, y); else onApply(x)`) for that reason.

⚠️ **The medium switch is under the same deferred-commit rule as a checkbox, for a sharper reason
than #382's.** With a selection already applied, committing on the toggle click would re-fire
`browseByGenre` on every click. Only Apply and Clear call `onApply`. **Proven guard**: making
`handleSelectMedium` commit immediately fails exactly the two deferred-commit tests — one in
`GenreFilter.test.tsx`, one in `DiscoverPage.test.tsx` — and nothing else.

⚠️ **Switching medium keeps the genres present in both catalogs and reports what it dropped.** The
notice is transient and answers "where did Horror go?" at the moment it happens, which is the same
question #384's cross-medium empty state answers on a deep link — the two are complementary, not
duplicates. An abandoned switch is discarded on reopen, exactly like an abandoned tick.

Verified live against the real dev DB, TMDB API and a hand-signed HS256 JWT — panel, medium switch,
drop notice, Apply → `browseByGenre` → real TMDB comedy movies, and a genre + text search scoping to
Movies. Checked in headless Chrome at 1280×1024 and a true 430×900; jsdom has no layout, so no
Vitest test sees the panel geometry (#366/#368/#382 convention).

## Native dialogs (#453)

List management, its delete confirmation and Roll the dice all use `components/Dialog.tsx`, a
`<dialog>` opened with `showModal()`. The browser then moves focus in, keeps Tab off the page
behind, handles Escape and returns focus on close. Render the component to open it, unmount it to
close it.

- **The `<dialog>` is the full-screen backdrop, not the visible box.** The panel inside keeps its
  own classes, so the dice picker's sizing (#368) and the `key` on its roll button (#370) are
  unaffected, and a tap outside is simply a click on the `<dialog>` itself.
- **The opening button must call `e.currentTarget.focus()`.** Safari doesn't focus a button when it
  is clicked, so without this there is nothing for focus to return to.
- **`close` is ignored while the dialog is open.** StrictMode closes and reopens it on mount, and
  that `close` event arrives after the reopen. React also passes a nested dialog's `close` to the
  outer one, so without the check, dismissing the delete confirmation would close both.
- **It closes before it is removed.** Removing an open `<dialog>` doesn't restore focus.

jsdom 29 has no `showModal()` or `close()`; `src/test/dialog.ts` fills in the parts the tests need.
It can't show whether Tab stays inside, so check that in a real browser.

## Undo for destructive actions (#448)

Removing a title from Library and "Mark all unwatched" can be undone for 6 seconds. Both are held
back in the browser: the page hides the affected data at once, and the request goes out only when
the undo window closes. There is no restore endpoint, because neither action can be rebuilt after
the fact. Deleting an entry cascades to its `episode_progress` rows (V6), and a bulk unwatch clears
every `watched_at`, the latest of which decides the season the show page opens on.

- **The loaded data is never edited while Undo shows.** Library keeps a set of removed ids and the
  show page keeps a `clearedSeason`, both applied on top of the saved state. Undo and a failed
  request only lift that, so there is nothing to reconstruct.
- **Leaving finishes the action.** `useUndoableAction` sends it on unmount, `pagehide` and
  `visibilitychange` → hidden (the last event iOS reliably fires before closing an app), as well as
  when a second action starts. A failure after leaving has no page to report to; the title is simply
  still in Library.
- **The two requests use `keepalive`, and later reads wait for them** (`heldWriteFetch` in
  `services/api.ts`). Without the wait, going straight from a show to Library would race the write
  and show the old progress. The wait is capped at 5 seconds.
- **A refreshed token is ignored once its session has ended.** Signing out also sends a held
  action, and its response could otherwise store a new token and sign the user back in. The check
  uses an in-memory counter in `services/auth.ts`, never the stored token: tabs share storage, so
  comparing against it would make one tab's refresh stop another tab from refreshing.
- **Ticking an episode flushes a held clear first.** The toggle endpoint flips whatever is saved, so
  a tick that arrived before the clear would unwatch the episode.

Discover's "Not interested" shares only the `UndoSnackbar` component. It still saves at once,
because its undo is a real endpoint (#268).

## Saving streaming choices (#465)

Profile has no Save button. `hooks/useAutosave.ts` sends the country and services 800 ms after the
last change, and at once on unmount, `pagehide` or when the app is hidden. "Saving…", "Saved" and a
failure with "Try again" show in `UndoSnackbar`, so they stay in view wherever the page is scrolled.
Sign out sits in the Account section above, and in the desktop sidebar.

- **Saves go one at a time.** `updateStreamingSettings` queues each behind the last, in module scope
  because the client is replaced when the token rotates. An older save can't land on a newer one, and
  reads wait for the queue as they do for held writes (#448).
- **Changing country waits for its services.** Shared services stay selected, the message names the
  ones removed, and Undo restores the old country and services. If the list fails or is empty, the
  old country stays: treating empty as "offers nothing" would remove every service.
- **Only services the country offers are saved.** Others have no button, so nobody could see them.

⚠️ **Load the settings once.** The effect depends on `api`, which a token refresh replaces. Loading
again would overwrite choices that aren't saved yet.

⚠️ **Any other change must withdraw the country Undo**, or it would discard that change too.

Known gaps: a save that fails after leaving Profile is not reported, and closing the app while one
save is running and another is queued can lose the second.

## Up next (#455)

Home's "Continue watching" and the top of the show page show the next episode with "Mark watched".
`hooks/useUpNext.ts` finds and marks it, `components/UpNext.tsx` shows it, and the backend is
unchanged. "Next" is the server's answer, `episodeProgress` on the entry: the episode after the
furthest one watched. A show that isn't started has no `episodeProgress`, so its first episode is
looked up from its seasons.

Marking saves at once, unlike the held actions above, because only the server knows what follows.
The page then reads the entry again (`GET /entries/{id}`). Undo has no dates to lose, since the
episode was unwatched before. Traps:

⚠️ **Mark with the bulk PUT, undo with the PATCH toggle.** A repeated toggle would unmark the
episode. A bulk PUT with `watched: false` ignores its episode numbers and clears the whole season.

⚠️ **Don't use the bulk PUT's response.** The update query bypasses the rows already loaded in that
transaction, so they can come back with their old values. Read the progress again.

⚠️ **The PUT skips unaired episodes without an error** (#239). If the same episode is still next
afterwards, it wasn't marked, and the page says so.

⚠️ **The button stays off for 600ms after the episode changes**, or the second half of a double tap
would mark the following episode.

⚠️ **On the show page, anything that changes the list must call `flush()` first**, which withdraws
the Undo. Undo is a toggle, so after a manual untick it would mark the episode again. The list and
the button also lock each other while saving.

## Offering to move a finished show to Watched (#459)

When the last unwatched episode of an ended or cancelled show is marked, on the show page or Home,
the snackbar offers to move the show to Watched. Nothing changes unless that is accepted, and the
offer goes away after 10 seconds. It is `finished` in `hooks/useUpNext.ts`, checked each time an
entry is read again after its episodes changed, so opening a finished show offers nothing. Traps:

⚠️ **"Series complete" doesn't mean finished.** The next episode is the one after the furthest
watched, so ticking only the finale leaves none. `isFinished` (`utils/upNext.ts`) also compares the
watched count with the seasons' total.

⚠️ **Call `dismissFinished()` before anything new that unwatches episodes or changes the status.** It
also stops a check already under way from bringing the offer back.

⚠️ **Accepting calls `flush()`**, which withdraws the episode's Undo. Otherwise Undo could leave a
Watched show with its finale unwatched.

⚠️ **On Home, accepting can bring another show into "Continue watching"**, and its "Up next" must be
loaded then, since only the first four are loaded with the page.

## Episodes first on the show page (#457)

`ShowDetailPage` puts the season and its episodes right after the header, then the overview, cast and
"Where to watch". Genres and the trailer sit in the Overview tab, through `OverviewCastPanel`'s
`details`. A show in Want to Watch with nothing watched has its details first instead, since the
viewer may still be deciding. That order is chosen once, when the entry loads (`detailsFirst`), so
the page doesn't rearrange itself while in use. Shows on no list open `TitleDetailPage`, which has no
episode list.

Each episode row is one `<button role="checkbox">`, and `.episode-checkbox` inside it only shows the
state. Seasons of more than 8 episodes show 6 around the next one, with "Show all"
(`utils/episodeWindow.ts`). Traps:

⚠️ **Work out the first visible episode only when the season loads.** If it followed each tick, the
rows would move under the user's finger. The list may only grow at the end.

⚠️ **While saving, a row is `aria-disabled`, not `disabled`**, or it loses keyboard focus. Its click
handler must therefore check for saving itself, since the toggle would undo a double tap.

⚠️ **Keep status and rating out of `entry`.** The season and episode effects depend on it, so writing
to it reloads the list and resets the season, right below the control that was tapped.

⚠️ **"Show all" scrolls by as much as the visible rows moved**, since earlier episodes appear above
them. jsdom can't show this, so check it in a real browser.

## Marking everything up to an episode (#458)

"⋯" beside an episode opens `components/MarkUpToDialog.tsx`, which says how many episodes will be
marked: every aired, unwatched one up to there, across seasons (`utils/markUpTo.ts`). The page only
holds the open season's episodes, so the dialog loads the earlier seasons to count them. "⋯" shows
only where something earlier is unwatched, since otherwise ticking the episode does the same.

`PUT /entries/{id}/episodes` takes the episodes grouped by season and changes exactly those in one
transaction, so a failure can't leave some seasons marked. It returns only the episodes it changed,
and Undo sends those back with `watched: false`. It saves at once, unlike "Mark all unwatched"
(#448): already watched episodes aren't touched, so no dates are lost. Traps:

⚠️ **Undo from the response, never from the list that was sent.** On a shared list someone else may
have marked some of them meanwhile, and Undo must leave those alone.

⚠️ **Episodes marked together share one `watched_at`**, so `findLastWatchedByEntryIds` returns all of
them. `EpisodeProgressSummaryService` takes the furthest; otherwise the show page could reopen on an
earlier season.

⚠️ **The list, "Up next" and this lock each other while saving** (`isSavingElsewhere`). A new control
that changes episodes must join in.

⚠️ **`.episode-list` needs `min-width: 0`.** `.page` is a grid, so without it a long episode title
widens the list and pushes "⋯" off a phone screen. jsdom can't show this.

## Home and "Pick for tonight" (#456)

Home leads with "Continue watching", then a "Pick for tonight" button, one row of counts linking to
the Library tabs, "Returning this week" and "Recently added". `components/TonightDialog.tsx` is
separate from Library's `RollTheDiceModal`: it draws shows from Watching (Want to Watch only when
asked) and movies from both, and a poster opens its title instead of selecting it. The choosing
rules are in `utils/tonight.ts`.

The dialog calls `GET /tonight` without `maxMinutes`, which returns every unfinished title, and
applies the time limit itself. It asks on every open, so an episode just marked on Home isn't
suggested again. Traps:

⚠️ **`/tonight` can return an episode that hasn't aired.** Check `nextAirDate`. An episode without a
date counts as not aired.

⚠️ **Without `maxMinutes`, `runtimeMinutes` can be null.** With it, titles without a known runtime are
left out, which the dice relies on, so keep the two calls apart (`TonightCandidate`, `TonightPick`).

⚠️ **A show is missing from the answer when it is caught up, but also when its episodes were never
cached**, so neither can be suggested.

⚠️ **The picked poster's height depends on the dialog's other rows** (`.tonight-pick`). Adding a row
can push the title and "Open" out of view on a short phone, which only a real browser shows.

## The order of "Continue watching" (#492)

Home shows four titles from Watching: first those with something to watch now, then shows that are
caught up or whose next episode hasn't aired or has no date. Each group is sorted by last activity,
as in Library's "Recently updated" (#461). Movies and unstarted shows count as something to watch;
an unstarted show has no `episodeProgress`, so its first air date isn't known here. The rules are in
`utils/continueWatching.ts`.

⚠️ **Rows must not move while Home is open.** The order comes from the entries as they were loaded, so
don't write new progress into them. Whether an episode has aired is judged at the time they were
loaded (`loadedAt`), or a row could jump at midnight, possibly without its "Up next".

Known gap: a sign-in token refresh replaces `api`, so Home loads again and takes the new order. If
marking an episode triggers the refresh, its row can move right after the tap.

## Compact Library header (#460)

On a phone the header is three rows, so it ends about 297px down at 390px wide, and cards start about 369px down, below the sort menu (#461): the list name
with a manage icon, the status tabs, then search and Genres. The list name is both the page heading
and the list switcher (`WatchlistDropdown`), and is cut off with "…" rather than wrapping.

- **The switcher isn't hidden while lists refresh**, or it would disappear briefly after a list is
  created or renamed.
- **The tabs scroll sideways below 1024px and wrap above it**, where a mouse can't easily scroll a
  row with no scrollbar. This is the Library-only `.library-status-tabs`; other pages share
  `.library-tabs`.
- **The selected tab is centered by setting the row's own `scrollLeft`**, since `scrollIntoView`
  could move the page too.

⚠️ **A scrolling row clips the tabs' 44px tap areas (#452).** Its vertical padding makes room for
them, and a matching negative margin gives the space back.

jsdom has no layout, so check the card position, tabs and tap areas in a real browser.

## Desktop layout (#464)

Desktop starts at 1024px, where the sidebar appears. Tablets and sideways phones keep the phone
layout, since a 300px-tall poster would fill a sideways phone's screen.

- **The top bar is hidden**, because the sidebar has the logo, Sign out and navigation.
- **Page headers have one column.** Only Stats fills a second one, through `.stats-hero`.
- **Movie and show posters are 200px wide** (`.title-detail-poster`), sharp on 2x screens because
  they are requested at 500px. Person photos share `.show-detail-poster` but stay at 80px: they are
  requested at 185px and would be blurry.
- **Running text stops at 65ch**: overviews, biographies and page intros.
- **On the show page, "Up next" sits beside the poster**, so episodes start on the first screen
  (#457). The header becomes a grid and `.show-detail-hero` turns into `display: contents`. A show
  with no poster keeps the phone arrangement.

`desktop-layout.test.ts` checks the rules at a given width through `cssAt(width)`, since jsdom has no
viewport to resize. It has no layout either, so check sizes and overlaps in a real browser.

## Sorting the Library (#461)

A Sort menu above the cards offers Recently added, Recently updated, A–Z and Shortest. The browser
sorts, since Library already loads the whole list (`utils/librarySort.ts`). The choice is `?sort=`,
next to `status` and `genres`; an unknown value means the default.

- **Recently added is the default**, because it was the order before the menu existed and titles
  don't move around as you watch. It is left out of the URL.
- **Recently updated counts watched episodes.** Watching one doesn't change an entry's `updatedAt`,
  so the later of that and `episodeProgress.lastWatchedAt` is used. Home's "Continue watching" shares
  this (#492).
- **Shortest uses the entry's `runtimeMinutes`**: a movie's length, or a show's next episode (the
  first, if unstarted). `/tonight` wasn't reused because it leaves out Watched titles. Unknown
  runtimes come last, and so do caught-up shows, which have no next episode.
- **Only shows with nothing watched cost an extra query** (`nextRuntimes`); the rest comes from
  reads the entry list already made.
- **The back button restores the whole view.** `entryLink` takes Library's query string, so a new
  Library parameter survives opening a title without further work.

⚠️ **Compare the times as dates, not text.** The API leaves out zero fractions of a second, and
"00Z" sorts after "00.5Z".

## Discover header and card actions (#463)

On a phone, search and Genres share a row, and each title card names its actions in words: "Add"
on every card, plus "Not interested" on Discover's suggestions.

- **"Not interested" has no border**, so "Add" reads as the main action. An icon was rejected: none
  is widely understood for this, and red already means that adding failed.
- **It shows only while the title isn't on the list.** After that, the status takes its space.
- **Search isn't focused on touch devices** (`pointer: coarse`), where focus can open the keyboard
  over the suggestions, as on sign-in (#430).
- **A long genre label is cut off with "…"** before the search box gets too narrow for its prompt.

⚠️ **"Add" and "Not interested" fit a 160px card with about 4px to spare.** Longer wording or wider
padding wraps the row and makes the card taller.

⚠️ **Keep `min-width: 0` on `.discover-search-row`**, or a long genre label pushes the Genres button
off the screen.

jsdom has no layout, so check both in a real browser.

## Confirming where a title was added (#462)

Adding from a title card shows "Added Dune to My List · Want to Watch" with a Change button for 6
seconds, on Discover, person pages and "More Like This". `useTitleCardActions` returns it as `added`
and `statusDialog`; each page renders them with `UndoSnackbar` and `StatusDialog`.

- **The title is named** because two quick adds would otherwise show identical text, which a screen
  reader may not announce again.
- **Change opens a dialog, not the card's own picker**, since the card may have been scrolled away or
  filtered out. The message stays while it is open, so closing it returns focus to Change.
- **The status is read from the card's state**, so the message follows a change, a failed change or a
  removal without extra work.
- **The title tapped last keeps the message**, even if an earlier add finishes after it.
- **It has its own slot in `UndoSnackbar`**, because the show page uses `offer` for #459.

⚠️ **It must not outlive its list or page.** On another list, Change would send the wrong entry id, so
it is hidden there. `TitleDetailPage` calls `dismissAdded()` when its title changes, since that page
keeps its own status, which Change wouldn't update.

## Card statuses belong to one list (#473)

`useTitleCardActions` keeps card statuses and entry ids per list. Its setters and handlers belong to the
list selected when they were created, so an add, a revert or an entries request that finishes after a
switch updates its own list, never the one on screen. Within one list, pages still merge entries in, which
protects an add in progress (#305).

⚠️ **Hold cards back until the selected list's entries have loaded**, not just the first list's. A list not
loaded yet has no statuses, so its cards would offer "Add" for titles already on it, which the backend
rejects as duplicates. Compare the list on screen with the selected one while rendering (`lookupPending`,
`seededFor`, Discover's `shownListId`): clearing in an effect alone shows a false "Add" for one frame.

⚠️ **State a page keeps outside the hook needs its own check** when a request finishes: `TitleDetailPage`
for its own status (`shownKeyRef`), and Discover for "Load more" (`browseRunRef`).

## Title cards open from links (#451)

Every title on Discover, Library, Home, person pages and "More Like This" opens from a `<Link>` on
its name. `utils/titleLinks.ts` builds the address and navigation state: `titleLink` for a search or
suggestion title, `entryLink` for a watchlist entry. Only the dice modal navigates from code.

The link is stretched over its card by `.title-link::after`, so a tap on the poster still opens the
title while no control sits inside another. Three traps:

⚠️ **A new control on a card must be raised above the link**, with a position and a `z-index`, or taps
on it open the title. Raise the whole row, as `.title-action-row` does, so a near miss does nothing.

⚠️ **Never position `.title-name`**, or the link shrinks to the text. The card is the positioned parent.

⚠️ **The link covers what is under it, so tooltips there never show.** The full role on a filmography
tile (#401) is therefore the link's own `title`.

jsdom has no layout, so it can't show any of this; check with `elementFromPoint` in a real browser.

## Color tokens (#467)

Every color in `index.css` comes from a token in the `:root` block at the top, and each has one job:

| Token | Used for |
|---|---|
| `--accent` | Primary actions, links, selection, progress and focus. The logo's teal |
| `--success` | Success, "Added", thumbs up, "On your services", and the Watching status |
| `--warning` | The Want to Watch status and the count on Home |
| `--danger` | Errors, destructive actions and thumbs down |
| `--text-*`, `--surface-*`, `--border-*` | Everything neutral |

`-soft` is a tinted fill and `-medium` the stronger one, for hover and the current page. Labels that
can't be pressed, such as section labels and "Movie", are grey so the accent keeps its meaning.

The four solid primary buttons share one rule. A new one joins that selector list and sets only its
size. Secondary actions, including "Add" and "Mark watched", are outlined with a tint.

`color-tokens.test.ts` fails on a raw color, an unused token, or a rule for a class the app doesn't
use. It also checks that text meets 4.5:1, but only on the surfaces listed in its `PAIRS`, so add a
new combination there. The only raw color left is the season menu's arrow, an image in a
`data:` URL that can't read tokens. The logos keep their brand colors in their components.

One `:focus-visible` rule gives every control the accent ring. Fields turn it off and color their border.

⚠️ **jsdom doesn't resolve `var()`.** Tests must load the stylesheet through `src/test/stylesheet.ts`,
which fills the tokens in; otherwise `getComputedStyle` returns no usable color.

⚠️ **Text on `--accent` must be dark** (`--text-on-accent`). White reaches only 2.4:1.

⚠️ **On a dialog, use `-soft` behind colored text, not `-medium`**, where teal and red drop below 4.5:1.
The same goes for grey text on `--surface-track`.

## Loading placeholders (#468)

While Home, Library, Discover, details and person pages load, they show grey shapes laid out like the
content (`components/Placeholders.tsx`). The shapes reuse the content's own classes (`title-card`,
`title-row`, `episode-row`), so they are its size at every width; `.placeholder-*` only draws them.
They are `aria-hidden`, and pulse only when reduced motion isn't set.

- **`LoadingStatus` tells screen readers instead**, once per page. It is added empty and filled a
  moment later, because a live region that arrives with its text is often skipped.
- **Changing season shows as many rows as that season will** (`shownAtFirst`), so the page keeps its
  height. The old episodes aren't left in place, where they could be ticked for the wrong season.
- **Library shows another list's cards only once they load**, never the previous list's under the new
  name. Reloading the same list keeps its cards.
- **A changed search keeps the old results** until the new ones arrive.

⚠️ **Keep `loading` true from the first request to the last.** A gap announces loading again, and can
flash "No season data available". `ShowDetailPage` therefore compares what the episodes were loaded
for (`episodesFor`) with what is selected, instead of setting a flag in an effect.

⚠️ **Keep the keys on the show page's status and header.** They make the loading and loaded pages share
those elements; otherwise "← Library" is replaced as the show loads and loses its focus or a tap.

⚠️ **A change to a card, row or header needs the same change in its placeholder.** The number of titles
and wrapped names can't be known, so some movement remains. jsdom has no layout, so compare positions
before and after loading in a real browser.

## Text contrast, tap areas and field labels (#452)

Text and placeholders meet 4.5:1 against their background. The secondary grey is `--text-muted`; the
darker `--icon-muted` is for icons only. `text-colors.test.ts` enforces both.

Everyday controls keep their visible size but take taps over at least 44×44px, through one shared
`::after` rule at the end of `index.css`. To cover a new control, add it to that rule and to
`tap-targets.test.ts`. Four traps:

⚠️ **Leave room between neighbors.** If two areas overlap, the later control takes the other's taps.
That is why the thumbs, card action rows and status options are spaced wider than they look to need.

⚠️ **A control pinned with `position: absolute` must stay out of the `position: relative` list**, or
it drops out of its corner.

⚠️ **A clipping parent cuts the tap area off**, as a card or a scrolling row does, so leave room
inside it.

⚠️ **Dim text by color, not `opacity`**, which lowers contrast too. Disabled controls are exempt.

Every field has a visible label or an `aria-label`; a placeholder alone doesn't count. The sign-in
form uses visible labels and still renders only when asked for (#430).

jsdom has no layout, so check sizes and overlaps with `elementFromPoint` in a real browser.

## Page titles and headings (#454)

Every page calls `usePageTitle(name)`, which sets the tab title to "Name · WeWatch", and has exactly
one `h1`. Panels, Discover shelves and dialog titles are `h2`. Until a details page knows its name, or
if loading fails, both read "Title details", "Show details" or "Person details". A page with no
visible heading, such as Home or a loading screen, has a `.visually-hidden` one.

⚠️ **A new page must call `usePageTitle`.** Nothing resets the title on leaving, so it would keep the
previous page's.

⚠️ **Never add `.hero-copy h2` back to `index.css`.** The Manage list dialog opens inside that header,
and the rule would enlarge its title.

`pageStructure.test.tsx` checks titles and heading order on every route; add new pages to it.

## Google first on the sign-in page (#466)

The order is Google, an "or" divider, email, then "Create one", in both sign-in and register modes.
When Google is unavailable (#427) the divider goes and the message takes the button's place.

Google draws its button after the page appears, so `.sign-in-google` keeps the page still in two ways:

- **`min-height: 40px`** holds the height of Google's `large` button. Change them together.
- **`min-width: 0` and `minmax(0, 1fr)`** stop the 240px button from widening the card on phones
  narrower than about 354px, which re-wraps the text. It overflows into the card's padding instead.

⚠️ **Keep the `buttonRef` element mounted when Google is unavailable**, or a script that loads late has
nowhere to draw the button.

If Google fails, the page shifts slightly as the divider goes. jsdom has no layout, so compare
positions before and after the script loads in a real browser, including at 320px.

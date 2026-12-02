import z from "@deepseek-ai/schemastery";
import { join } from "node:path";
import { resolveDshHome } from "@deepseek-ai/dsh-home-paths";
// src/protocol.ts
/**
* Wire contract shared by the Host and the browser halves. Browser-safe: it
* holds only constants and types, so the client bundle can inline it.
*
* Transport (ADR-0002): one exact owner-only POST route on DSH's shared `/api`
* channel. The request body is a {@link RpcRequest} envelope and the response
* body is always a {@link RpcResult}.
*/
/** Absolute path of the plugin's route, below DSH's shared `/api` channel. */
const ROUTE_PATH = "/api/skill-manager";
/**
* Whether a `content-type` header names JSON.
* @param header - raw header value, or null when absent.
* @returns true for `application/json`, ignoring parameters and case.
*/
function isJsonMediaType(header) {
	return header?.split(";", 1)[0]?.trim().toLowerCase() === "application/json";
}
// src/skill-id.ts
/**
* Skill ID rules shared by the Host and the browser halves (browser-safe).
*
* A Skill ID is `<source>/<slug>`. Only GitHub-backed Sources (`owner/repo`)
* are Installable: skills.sh serves no download or skill page for others
* (ADR-0001).
*/
/** The skills.sh site that page links point at. Links never use the mirror. */
const SKILLS_SH_SITE = "https://skills.sh";
/** GitHub user or organisation name. */
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
/** GitHub repository name. */
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
/** skills.sh slug. */
const SLUG = /^[A-Za-z0-9._-]{1,200}$/;
const isDotSegment = (segment) => segment === "." || segment === "..";
/**
* Whether a Source is a GitHub `owner/repo`.
* @param source - Source as reported by skills.sh.
* @returns true for an Installable Source.
*/
function isInstallableSource(source) {
	const parts = source.split("/");
	if (parts.length !== 2) return false;
	const [owner = "", repo = ""] = parts;
	return OWNER.test(owner) && REPO.test(repo) && !isDotSegment(repo);
}
/**
* Whether a Skill ID is an Installable `owner/repo/slug`, safe to put in a skills.sh URL path.
* @param id - untrusted Skill ID.
* @returns true when the ID is GitHub-backed and every segment is a plain name.
*/
function isInstallableSkillId(id) {
	const index = id.lastIndexOf("/");
	if (index < 0) return false;
	const slug = id.slice(index + 1);
	return isInstallableSource(id.slice(0, index)) && SLUG.test(slug) && !isDotSegment(slug);
}
/**
* Build a skill's skills.sh page URL from its Skill ID (never from the display name).
* @param id - Skill ID.
* @returns the page URL, with each segment percent-encoded.
*/
function skillPageUrl(id) {
	return `${SKILLS_SH_SITE}/${id.split("/").map(encodeURIComponent).join("/")}`;
}
// src/skills-sh/client.ts
/**
* The one network client every skills.sh call goes through (ADR-0001).
*
* - Each attempt has a timeout.
* - Network errors, timeouts, 5xx and 429 are retried with exponential
*   backoff (with jitter); a 429's `Retry-After` replaces the backoff.
* - Retries alternate between `skills.sh` and `www.skills.sh`, or go only to
*   the user's mirror when one is configured.
* - Every failure surfaces as a {@link SkillsShError} with a small typed kind.
*   A caller abort is rethrown as is and never retried.
*/
/**
* The official skills.sh hosts, in the order they are tried. `www` comes first
* because skill pages on the bare host redirect there.
*/
const OFFICIAL_BASE_URLS = ["https://www.skills.sh", "https://skills.sh"];
/** Redirect hops followed within the allowed hosts before giving up. */
const MAX_REDIRECTS = 4;
/** A skills.sh call that failed after all retries. */
var SkillsShError = class extends Error {
	kind;
	retryAfterMs;
	name = "SkillsShError";
	constructor(kind, message, retryAfterMs) {
		super(message);
		this.kind = kind;
		this.retryAfterMs = retryAfterMs;
	}
};
/**
* Validate and normalize a mirror base URL.
* @param raw - the configured value.
* @returns the base URL without a trailing slash, or undefined when blank.
*/
function normalizeMirrorUrl(raw) {
	const trimmed = raw?.trim() ?? "";
	if (trimmed === "") return void 0;
	let url;
	try {
		url = new URL(trimmed);
	} catch {
		throw new Error(`skills.sh mirror URL is not a valid URL: ${JSON.stringify(trimmed)}`);
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("skills.sh mirror URL must use http or https");
	if (url.username !== "" || url.password !== "" || /[?#]/.test(trimmed)) throw new Error("skills.sh mirror URL must not carry credentials, a query or a fragment");
	return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}
function defaultSleep(ms, signal) {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(signal.reason);
			return;
		}
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal?.reason);
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}
/**
* Parse a `Retry-After` header.
* @returns the wait in milliseconds, or undefined when absent or unreadable.
*/
function parseRetryAfter(header, now) {
	if (header === null || header.trim() === "") return void 0;
	const value = header.trim();
	if (/^\d+$/.test(value)) return Number(value) * 1e3;
	const date = Date.parse(value);
	return Number.isNaN(date) ? void 0 : Math.max(0, date - now);
}
/**
* Read a body as UTF-8 text, stopping at a byte limit.
* @returns the text, or undefined when the body is larger than the limit (the stream is cancelled).
*/
async function readBounded(response, limit) {
	if (response.body === null) return "";
	const declared = Number(response.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > limit) {
		await response.body.cancel().catch(() => {});
		return;
	}
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let size = 0;
	let text = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return text + decoder.decode();
		size += value.byteLength;
		if (size > limit) {
			await reader.cancel().catch(() => {});
			return;
		}
		text += decoder.decode(value, { stream: true });
	}
}
/**
* Create the client.
* @param options - transport, mirror and retry tuning.
* @returns the client.
*/
function createSkillsShClient(options = {}) {
	const send = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
	const mirror = normalizeMirrorUrl(options.mirrorUrl);
	const bases = mirror === void 0 ? OFFICIAL_BASE_URLS : [mirror];
	const timeoutMs = options.timeoutMs ?? 1e4;
	const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
	const baseDelayMs = options.baseDelayMs ?? 300;
	const maxDelayMs = options.maxDelayMs ?? 5e3;
	const maxRetryAfterMs = options.maxRetryAfterMs ?? 3e4;
	const sleep = options.sleep ?? defaultSleep;
	const random = options.random ?? Math.random;
	const now = options.now ?? Date.now;
	const maxBodyBytes = options.maxBodyBytes ?? 2097152;
	const allowedOrigins = new Set(bases.map((base) => new URL(base).origin));
	/**
	* Fetch, following redirects only within the allowed hosts (skills.sh pages
	* redirect to www.skills.sh).
	* @returns the final response, or undefined when a redirect leaves the allowed hosts or loops.
	*/
	async function follow(url, signal) {
		let current = url;
		for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
			const response = await send(current, {
				method: "GET",
				signal,
				redirect: "manual"
			});
			const location = response.headers.get("location");
			if (response.status < 300 || response.status >= 400 || location === null) return response;
			await response.body?.cancel().catch(() => {});
			const next = new URL(location, current);
			if (!allowedOrigins.has(next.origin)) return void 0;
			current = next.href;
		}
	}
	async function attempt(url, signal) {
		const timeout = new AbortController();
		const timer = setTimeout(() => timeout.abort(/* @__PURE__ */ new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
		const combined = signal === void 0 ? timeout.signal : AbortSignal.any([signal, timeout.signal]);
		try {
			const response = await follow(url, combined);
			if (response === void 0) return {
				ok: false,
				retry: false,
				error: new SkillsShError("bad-response", "skills.sh redirected outside skills.sh")
			};
			const { status } = response;
			if (status >= 200 && status < 300) {
				const body = await readBounded(response, maxBodyBytes);
				if (body === void 0) return {
					ok: false,
					retry: false,
					error: new SkillsShError("bad-response", `skills.sh answered with more than ${maxBodyBytes} bytes`)
				};
				return {
					ok: true,
					body,
					contentType: response.headers.get("content-type")
				};
			}
			await response.body?.cancel().catch(() => {});
			if (status === 429) {
				const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"), now());
				return {
					ok: false,
					retry: true,
					error: new SkillsShError("rate-limited", "skills.sh is rate-limiting requests", retryAfterMs),
					...retryAfterMs === void 0 ? {} : { retryAfterMs }
				};
			}
			if (status === 404) return {
				ok: false,
				retry: false,
				error: new SkillsShError("not-found", "skills.sh has no such resource")
			};
			if (status >= 500) {
				const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"), now());
				return {
					ok: false,
					retry: true,
					error: new SkillsShError("network", `skills.sh answered HTTP ${status}`, retryAfterMs),
					...retryAfterMs === void 0 ? {} : { retryAfterMs }
				};
			}
			return {
				ok: false,
				retry: false,
				error: new SkillsShError("bad-response", `skills.sh answered HTTP ${status}`)
			};
		} catch (error) {
			if (signal?.aborted) throw signal.reason;
			return {
				ok: false,
				retry: true,
				error: new SkillsShError("network", `could not reach skills.sh: ${error instanceof Error ? error.message : String(error)}`)
			};
		} finally {
			clearTimeout(timer);
		}
	}
	async function get(path, signal) {
		if (!path.startsWith("/") || path.startsWith("//")) throw new Error(`skills.sh path must be absolute: ${JSON.stringify(path)}`);
		let last;
		for (let index = 0; index < maxAttempts; index++) {
			if (index > 0 && last !== void 0) {
				const backoff = Math.min(maxDelayMs, baseDelayMs * 2 ** (index - 1) * (.5 + random()));
				await sleep(last.retryAfterMs ?? Math.round(backoff), signal);
			}
			const result = await attempt(`${bases[index % bases.length]}${path}`, signal);
			if (result.ok) return result;
			last = result.error;
			if (!result.retry) throw result.error;
			if (result.retryAfterMs !== void 0 && result.retryAfterMs > maxRetryAfterMs) throw result.error;
		}
		throw last ?? new SkillsShError("network", "skills.sh request failed");
	}
	return {
		async getHtml(path, signal) {
			const { body, contentType } = await get(path, signal);
			const media = contentType?.split(";", 1)[0]?.trim().toLowerCase();
			if (media !== void 0 && media !== "" && media !== "text/html") throw new SkillsShError("bad-response", `skills.sh answered a page request with ${media}`);
			return body;
		},
		async getJson(path, signal) {
			const { body } = await get(path, signal);
			try {
				return JSON.parse(body);
			} catch {
				throw new SkillsShError("bad-response", "skills.sh answered with something that is not JSON");
			}
		}
	};
}
// src/route.ts
const noPayload = (payload) => payload === void 0 || payload === null ? {
	ok: true,
	value: void 0
} : {
	ok: false,
	message: "this method takes no payload"
};
/** Read one string field of an object payload. */
function stringField(payload, field) {
	if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return {
		ok: false,
		message: `payload must be an object with a string ${field}`
	};
	const value = payload[field];
	return typeof value === "string" ? {
		ok: true,
		value
	} : {
		ok: false,
		message: `${field} must be a string`
	};
}
function parseSearch(payload) {
	const query = stringField(payload, "query");
	if (!query.ok) return query;
	const { length } = query.value.trim();
	return length >= 2 && length <= 200 ? {
		ok: true,
		value: { query: query.value }
	} : {
		ok: false,
		message: `query must be 2 to 200 characters`
	};
}
function parseDescribe(payload) {
	const id = stringField(payload, "id");
	if (!id.ok) return id;
	return isInstallableSkillId(id.value) ? {
		ok: true,
		value: { id: id.value }
	} : {
		ok: false,
		message: "id must be an installable owner/repo/slug Skill ID"
	};
}
const METHODS = {
	info: {
		parse: noPayload,
		run: (manager) => manager.info()
	},
	search: {
		parse: parseSearch,
		run: (manager, { query }, signal) => manager.search(query, signal)
	},
	describe: {
		parse: parseDescribe,
		run: (manager, { id }, signal) => manager.describe(id, signal)
	}
};
function isMethod(name) {
	return Object.hasOwn(METHODS, name);
}
function reply(status, result) {
	return Response.json(result, { status });
}
function failure(status, code, message) {
	return reply(status, {
		ok: false,
		error: {
			code,
			message
		}
	});
}
async function handle(manager, request) {
	if (!isJsonMediaType(request.headers.get("content-type"))) return failure(415, "skill-manager/bad-request", "content type must be application/json");
	let body;
	try {
		body = await request.json();
	} catch {
		return failure(400, "skill-manager/bad-request", "body is not JSON");
	}
	if (typeof body !== "object" || body === null || Array.isArray(body)) return failure(400, "skill-manager/bad-request", "body must be an object { method, payload }");
	const { method, payload } = body;
	if (typeof method !== "string") return failure(400, "skill-manager/bad-request", "method must be a string");
	if (!isMethod(method)) return failure(400, "skill-manager/unknown-method", `unknown method ${JSON.stringify(method)}`);
	const entry = METHODS[method];
	const parsed = entry.parse(payload);
	if (!parsed.ok) return failure(400, "skill-manager/bad-request", `invalid payload for ${method}: ${parsed.message}`);
	try {
		return reply(200, {
			ok: true,
			value: await entry.run(manager, parsed.value, request.signal)
		});
	} catch (error) {
		if (request.signal.aborted) return failure(499, "skill-manager/cancelled", "request cancelled by the page");
		if (error instanceof SkillsShError) return failure(502, `skills-sh/${error.kind}`, error.message);
		return failure(500, "skill-manager/internal", error instanceof Error ? error.message : String(error));
	}
}
/**
* Build the route for one Skill Manager.
* @param manager - the Skill Manager every method dispatches to.
* @returns the exact owner-only route definition.
*/
function createSkillManagerRoute(manager) {
	return {
		path: ROUTE_PATH,
		methods: ["POST"],
		requestBody: "buffered",
		fetch: (request) => handle(manager, request)
	};
}
/**
* Register the route with DSH's exact Fetch-route registry (`ctx.connection.fetch`).
* @param registry - the Host connection's Fetch registry.
* @param manager - the Skill Manager every method dispatches to.
* @returns the disposer removing the route.
*/
function registerSkillManagerRoute(registry, manager) {
	return registry.register(createSkillManagerRoute(manager));
}
const isObject = (value) => typeof value === "object" && value !== null;
const isCount = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
function toResult(raw) {
	if (!isObject(raw)) return void 0;
	const { id, source, skillId, name, installs } = raw;
	if (typeof id !== "string" || typeof source !== "string" || typeof skillId !== "string") return void 0;
	if (source === "" || skillId === "" || skillId.includes("/") || id !== `${source}/${skillId}`) return void 0;
	if (!id.isWellFormed()) return void 0;
	return {
		id,
		source,
		slug: skillId,
		name: typeof name === "string" && name.trim() !== "" ? name : skillId,
		installs: isCount(installs) ? installs : 0,
		installable: isInstallableSource(source) && isInstallableSkillId(id),
		pageUrl: skillPageUrl(id)
	};
}
/**
* Search skills.sh by keyword.
* @param client - the network client.
* @param query - keyword; trimmed, at least {@link MIN_QUERY_LENGTH} characters.
* @param signal - aborts the request.
* @returns up to {@link SEARCH_LIMIT} results, in skills.sh's order.
*/
async function searchSkills(client, query, signal) {
	const keyword = query.trim();
	if (keyword.length < 2 || keyword.length > 200) throw new RangeError(`search keyword must be at least 2 and at most 200 characters`);
	const params = new URLSearchParams({
		q: keyword,
		limit: String(100)
	});
	const body = await client.getJson(`/api/search?${params}`, signal);
	if (!isObject(body) || !Array.isArray(body.skills)) throw new SkillsShError("bad-response", "skills.sh search answered without a skills list");
	const results = [];
	const seen = /* @__PURE__ */ new Set();
	for (const raw of body.skills) {
		if (results.length >= 100) break;
		const result = toResult(raw);
		if (result === void 0 || seen.has(result.id)) continue;
		seen.add(result.id);
		results.push(result);
	}
	if (results.length === 0 && body.skills.length > 0) throw new SkillsShError("bad-response", "skills.sh search answered with no readable results");
	return {
		query: keyword,
		results
	};
}
/** Every `<script type="application/ld+json">` body in a page. */
function* jsonLdBlocks(html) {
	for (const match of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) try {
		yield JSON.parse(match[1] ?? "");
	} catch {}
}
function findApplication(html) {
	for (const block of jsonLdBlocks(html)) {
		const candidates = Array.isArray(block) ? block : isObject(block) && Array.isArray(block["@graph"]) ? block["@graph"] : [block];
		for (const candidate of candidates) if (isObject(candidate) && candidate["@type"] === "SoftwareApplication") return candidate;
	}
}
/**
* Read a skill's description, install count and publisher from its skills.sh page.
* @param client - the network client.
* @param id - an Installable Skill ID; others have no page and are refused without a request.
* @param signal - aborts the request.
* @returns the details; fields the page lacks are null.
*/
async function describeSkill(client, id, signal) {
	if (!isInstallableSkillId(id)) throw new RangeError(`skill ${JSON.stringify(id)} is not installable via skills.sh, so it has no page to describe`);
	const app = findApplication(await client.getHtml(`/${id}`, signal));
	const description = app?.description;
	const publisher = isObject(app?.publisher) ? app.publisher.name : void 0;
	const counter = app?.interactionStatistic;
	const installs = (Array.isArray(counter) ? counter : [counter]).map((entry) => isObject(entry) ? entry.userInteractionCount : void 0).find(isCount);
	return {
		id,
		description: typeof description === "string" && description.trim() !== "" ? description.trim() : null,
		installs: installs ?? null,
		publisher: typeof publisher === "string" && publisher !== "" ? publisher : null
	};
}
// src/skill-manager.ts
/**
* The Skill Manager module: owns the DSH skill directory and talks to
* skills.sh. Later tickets grow this interface (install, list, update,
* uninstall); the Host route
* stays a thin dispatch onto it (ADR-0002).
*/
/**
* Resolve the DSH skill directory: `resolveDshHome()` plus `/skills`, which
* DSH's default skill provider configuration scans. Per-profile
* `skill-filesystem.dshHome` overrides are not followed (ADR-0003).
* @param env - environment to read `DSH_HOME` from.
* @returns `$DSH_HOME/skills`, or `~/.dsh/skills` when `DSH_HOME` is unset or blank.
*/
function resolveSkillDir(env = process.env) {
	return join(resolveDshHome(void 0, env), "skills");
}
/** Host-side Skill Manager. */
var SkillManager = class {
	#skillDir;
	#skillsSh;
	constructor(options) {
		this.#skillDir = options.skillDir;
		this.#skillsSh = options.skillsSh ?? createSkillsShClient();
	}
	/** @returns facts the Settings page shows about this manager. */
	info() {
		return { skillDir: this.#skillDir };
	}
	/**
	* Search skills.sh by keyword.
	* @param query - keyword of at least 2 characters (after trimming).
	* @param signal - aborts the request.
	* @returns up to 100 results.
	* @throws {SkillsShError} with a typed kind when skills.sh fails.
	*/
	search(query, signal) {
		return searchSkills(this.#skillsSh, query, signal);
	}
	/**
	* Read a skill's description and install count from its skills.sh page.
	* @param id - an Installable Skill ID.
	* @param signal - aborts the request.
	* @throws {SkillsShError} with a typed kind when skills.sh fails.
	*/
	describe(id, signal) {
		return describeSkill(this.#skillsSh, id, signal);
	}
};
// src/index.ts
/** Cordis plugin name. */
const name = "dsh-skill-manager";
const Config = z.object({ mirrorUrl: z.string().role("link").default("").description("Optional skills.sh mirror or proxy base URL (http or https). Leave blank to use skills.sh and www.skills.sh.") });
/**
* Build the Skill Manager for a config.
* @param config - validated plugin options.
* @param env - environment to resolve `DSH_HOME` from.
* @returns the manager over the DSH skill directory.
* @throws when the mirror URL is unusable.
*/
function createSkillManager(config, env = process.env) {
	const skillsSh = createSkillsShClient({ mirrorUrl: config.mirrorUrl });
	return new SkillManager({
		skillDir: resolveSkillDir(env),
		skillsSh
	});
}
/**
* Register the route whenever Connection is available, so the plugin also
* loads harmlessly in profiles without the WebUI.
* @param ctx - Host plugin context.
* @param config - plugin options.
*/
function apply(ctx, config) {
	const manager = createSkillManager(config);
	ctx.inject(["connection"], (scope) => {
		scope.effect(() => registerSkillManagerRoute(scope.connection.fetch, manager), "skill-manager: /api route");
	});
}
export { Config, ROUTE_PATH, SkillManager, SkillsShError, apply, createSkillManager, createSkillManagerRoute, name, registerSkillManagerRoute, resolveSkillDir };

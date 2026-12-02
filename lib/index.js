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
// src/route.ts
const noPayload = (payload) => payload === void 0 || payload === null ? {
	ok: true,
	value: void 0
} : {
	ok: false,
	message: "this method takes no payload"
};
const METHODS = { info: {
	parse: noPayload,
	run: (manager) => manager.info()
} };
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
			value: await entry.run(manager, parsed.value)
		});
	} catch (error) {
		if (request.signal.aborted) throw error;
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
/**
* @param loader - the Host Loader, or undefined when none is running.
* @returns the configured `dshHome` (undefined when unset) of every mounted,
*   enabled provider that scans the default user roots.
*/
function skillFilesystemHomes(loader) {
	if (loader === void 0) return [];
	const homes = [];
	for (const entry of loader.entries()) {
		if (entry.options.name !== "@deepseek-ai/dsh-skill-filesystem" || entry.disabled || entry.fiber === void 0) continue;
		const config = entry.fiber.effectiveConfig ?? {};
		if (config.includeDefaultRoots === false) continue;
		homes.push(typeof config.dshHome === "string" ? config.dshHome : void 0);
	}
	return homes;
}
// src/skill-manager.ts
/**
* The Skill Manager module: owns the DSH skill directory. Later tickets grow
* this interface (search, install, list, update, uninstall); the Host route
* stays a thin dispatch onto it (ADR-0002).
*/
/**
* Resolve the DSH skill directory the way DSH 0.2.2-rc.5's skill-filesystem
* providers do: each scans `resolveDshHome(config.dshHome) + /skills`.
* @param configuredHomes - the `dshHome` config of every active provider that scans the user roots (`undefined` when unset).
* @param env - environment to read `DSH_HOME` from.
* @returns the single directory every provider scans, or `unsupported` when they disagree.
*/
function resolveSkillDir(configuredHomes, env = process.env) {
	const homes = configuredHomes.length === 0 ? [void 0] : configuredHomes;
	const skillDirs = [...new Set(homes.map((home) => join(resolveDshHome(home, env), "skills")))].sort();
	const [only] = skillDirs;
	if (skillDirs.length === 1 && only !== void 0) return {
		status: "ok",
		skillDir: only
	};
	return {
		status: "unsupported",
		reason: "conflicting-dsh-homes",
		skillDirs
	};
}
/** Host-side Skill Manager. */
var SkillManager = class {
	#skillDir;
	constructor(options) {
		this.#skillDir = options.skillDir;
	}
	/** @returns facts the Settings page shows about this manager. */
	info() {
		return this.#skillDir();
	}
};
// src/index.ts
/** Cordis plugin name. */
const name = "dsh-skill-manager";
/**
* Register the route whenever Connection is available, so the plugin also
* loads harmlessly in profiles without the WebUI.
* @param ctx - Host plugin context.
*/
function apply(ctx) {
	const manager = new SkillManager({ skillDir: () => resolveSkillDir(skillFilesystemHomes(ctx.get("loader"))) });
	ctx.inject(["connection"], (scope) => {
		scope.effect(() => registerSkillManagerRoute(scope.connection.fetch, manager), "skill-manager: /api route");
	});
}
export { ROUTE_PATH, SkillManager, apply, createSkillManagerRoute, name, registerSkillManagerRoute, resolveSkillDir };

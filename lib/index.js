import { join } from "node:path";
import { resolveDshHome } from "@deepseek-ai/dsh-home-paths";
// src/protocol.ts
/**
* Wire contract shared by the Host and the browser halves. Browser-safe: it
* holds only constants and types, so the client bundle can inline it.
*/
/** Connection RPC channel owned by this plugin (one channel for the whole plugin). */
const RPC_CHANNEL = "/skill-manager";
// src/rpc.ts
const METHODS = { info: (manager) => manager.info() };
function failure(code, message) {
	return {
		ok: false,
		error: {
			code,
			message,
			details: {}
		}
	};
}
function isMethod(endpoint) {
	return Object.hasOwn(METHODS, endpoint);
}
/**
* Build the handler registered on the plugin's RPC channel.
* @param manager - the Skill Manager every method dispatches to.
* @returns a handler that rejects non-owner peers before dispatching.
*/
function createRpcHandler(manager) {
	return async (endpoint, payload, signal, peer) => {
		if (peer.principal.kind !== "owner") return failure("skill-manager/forbidden", "Skill Manager requests require owner access.");
		if (!isMethod(endpoint)) return failure("skill-manager/unknown-method", `Unknown Skill Manager method ${JSON.stringify(endpoint)}.`);
		try {
			signal.throwIfAborted();
			return {
				ok: true,
				value: await METHODS[endpoint](manager, payload, signal)
			};
		} catch (error) {
			if (signal.aborted) throw error;
			return failure("skill-manager/internal", error instanceof Error ? error.message : String(error));
		}
	};
}
// src/skill-manager.ts
/**
* The Skill Manager module: owns the DSH skill directory. Later tickets grow
* this interface (search, install, list, update, uninstall); the RPC handler
* stays a thin dispatch onto it.
*/
/**
* Resolve the DSH skill directory the same way DSH resolves its user skill root.
* @param env - environment to read `DSH_HOME` from.
* @returns `$DSH_HOME/skills`, or `~/.dsh/skills` when `DSH_HOME` is unset or blank.
*/
function resolveSkillDir(env = process.env) {
	return join(resolveDshHome(void 0, env), "skills");
}
/** Host-side Skill Manager. */
var SkillManager = class {
	#skillDir;
	constructor(options) {
		this.#skillDir = options.skillDir;
	}
	/** @returns facts the Settings page shows about this manager. */
	info() {
		return { skillDir: this.#skillDir };
	}
};
// src/index.ts
/** Cordis plugin name. */
const name = "dsh-skill-manager";
/**
* Register the RPC channel whenever Connection and the Web server are both
* available, so the plugin also loads harmlessly in profiles without the WebUI.
* @param ctx - Host plugin context.
*/
function apply(ctx) {
	const manager = new SkillManager({ skillDir: resolveSkillDir() });
	ctx.inject(["connection", "webServer"], (scope) => {
		scope.connection.rpc.handle(RPC_CHANNEL, createRpcHandler(manager));
	});
}
export { RPC_CHANNEL, SkillManager, apply, createRpcHandler, name, resolveSkillDir };

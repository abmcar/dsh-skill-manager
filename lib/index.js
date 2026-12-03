import z from "@deepseek-ai/schemastery";
import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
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
const isObject$1 = (value) => typeof value === "object" && value !== null;
/**
* What the user confirmed may be overwritten. Without it the Host never
* replaces an existing folder; it answers with a {@link InstallConfirmation}.
* - `reinstall`: the folder holds the same Managed skill.
* - `conflict`: the folder holds an unmanaged skill, or a Managed skill with another Skill ID.
*/
const OVERWRITE_INTENTS = ["reinstall", "conflict"];
const isText = (value) => typeof value === "string" && value !== "";
/** Whether a value is a plain JSON object (not null, not an array). */
const isRecord = (value) => isObject$1(value) && !Array.isArray(value);
/**
* Whether a value has the shape of a {@link ManagedSkill}.
* @param value - an untrusted Manifest entry or result value.
*/
function isManagedSkill(value) {
	if (!isRecord(value)) return false;
	const { id, source, folder, snapshotHash, localHash, files, installedAt, updatedAt } = value;
	return isText(id) && isText(source) && isText(folder) && isText(snapshotHash) && isText(localHash) && isRecord(files) && Object.values(files).every(isText) && isText(installedAt) && isText(updatedAt);
}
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
* Split an Installable Skill ID into its Source and slug.
* @param id - untrusted Skill ID.
* @returns the parts, or undefined when the ID is not Installable.
*/
function parseSkillId(id) {
	if (!isInstallableSkillId(id)) return void 0;
	const index = id.lastIndexOf("/");
	return {
		source: id.slice(0, index),
		slug: id.slice(index + 1)
	};
}
/**
* Build a skill's skills.sh page URL from its Skill ID (never from the display name).
* @param id - Skill ID.
* @returns the page URL, with each segment percent-encoded.
*/
function skillPageUrl(id) {
	return `${SKILLS_SH_SITE}/${id.split("/").map(encodeURIComponent).join("/")}`;
}
// src/manifest.ts
/**
* The Manifest: the plugin's record of every Managed skill, kept as one
* dotfile in the DSH skill directory (DSH's skill discovery only loads
* folders with a SKILL.md and `*.md` files, so it ignores it). Writes are
* atomic: a temp file in the same directory, then a rename over the old one.
*/
/** File name of the Manifest inside the DSH skill directory. */
const MANIFEST_FILE = ".skill-manager.json";
/** Manifest file format version. */
const VERSION = 1;
/** The Manifest could not be read; the plugin refuses to guess and overwrite it. */
var ManifestError = class extends Error {
	name = "ManifestError";
};
/**
* Read the Manifest.
* @param skillDir - the DSH skill directory.
* @returns the Manifest; an empty one when the file does not exist yet.
* @throws {ManifestError} when the file is unreadable or malformed.
*/
async function readManifest(skillDir) {
	let text;
	try {
		text = await readFile(join(skillDir, MANIFEST_FILE), "utf8");
	} catch (error) {
		if (error.code === "ENOENT") return {
			version: VERSION,
			skills: []
		};
		throw new ManifestError(`cannot read the Skill Manager manifest: ${error.message}`);
	}
	let body;
	try {
		body = JSON.parse(text);
	} catch {
		throw new ManifestError(`the Skill Manager manifest ${MANIFEST_FILE} is not valid JSON; fix or remove it`);
	}
	if (!isRecord(body) || body.version !== VERSION || !Array.isArray(body.skills) || !body.skills.every(isManagedSkill)) throw new ManifestError(`the Skill Manager manifest ${MANIFEST_FILE} has an unknown format; fix or remove it`);
	return {
		version: VERSION,
		skills: body.skills
	};
}
/**
* Replace the Manifest atomically. A symlink at the Manifest path is replaced, never written through.
* @param skillDir - the DSH skill directory.
* @param skills - every Managed skill.
*/
async function writeManifest(skillDir, skills) {
	const manifest = {
		version: VERSION,
		skills: [...skills].sort((a, b) => a.id.localeCompare(b.id))
	};
	const temp = join(skillDir, `${MANIFEST_FILE}.${randomBytes(6).toString("hex")}.tmp`);
	try {
		await writeFile(temp, `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx" });
		await rename(temp, join(skillDir, MANIFEST_FILE));
	} catch (error) {
		await rm(temp, { force: true });
		throw error;
	}
}
// src/snapshot.ts
/**
* Snapshots: validating what the skills.sh download API returns, and writing
* it safely to disk.
*
* Every file path is checked before anything is written. Absolute paths,
* drive letters, backslashes, empty, `.` and `..` segments, NUL bytes,
* duplicates (also by case, for case-insensitive disks) and file/folder
* clashes are rejected. Files are written only into a fresh staging folder,
* never through an existing symlink, and each written file's real path is
* checked to stay inside that folder.
*/
/** Most files one Snapshot may hold. */
const MAX_FILES = 1e3;
/** Deepest folder nesting inside a skill. */
const MAX_DEPTH = 16;
/** Longest relative path. */
const MAX_PATH_LENGTH = 1024;
/** Longest Snapshot hash accepted. */
const MAX_HASH_LENGTH = 256;
/** A Snapshot that cannot be installed safely. Nothing has been written when it is thrown. */
var InvalidSnapshotError = class extends Error {
	name = "InvalidSnapshotError";
};
/**
* Check one Snapshot file path.
* @param path - untrusted path from skills.sh.
* @returns a reason when the path is unsafe, otherwise undefined.
*/
function unsafePathReason(path) {
	if (path === "") return "is empty";
	if (path.length > MAX_PATH_LENGTH) return "is too long";
	if (path.includes("\0")) return "contains a NUL byte";
	if (path.includes("\\")) return "contains a backslash";
	if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) return "is absolute";
	if (path.includes(":")) return "contains a colon";
	const segments = path.split("/");
	if (segments.length > MAX_DEPTH) return "is nested too deep";
	if (segments.includes("..")) return "has a .. segment";
	if (segments.some((segment) => segment === "" || segment === ".")) return "has an empty or . segment";
}
/**
* Validate a download API response body.
* @param body - parsed JSON from `/api/download/<id>`.
* @returns the Snapshot.
* @throws {InvalidSnapshotError} when the body is malformed or any path is unsafe.
*/
function parseSnapshot(body) {
	if (!isRecord(body) || !Array.isArray(body.files)) throw new InvalidSnapshotError("skills.sh sent a download without a file list");
	const { hash } = body;
	if (typeof hash !== "string" || hash === "" || hash.length > MAX_HASH_LENGTH) throw new InvalidSnapshotError("skills.sh sent a download without a Snapshot hash");
	if (body.files.length === 0) throw new InvalidSnapshotError("skills.sh sent a download with no files");
	if (body.files.length > MAX_FILES) throw new InvalidSnapshotError(`skills.sh sent more than ${MAX_FILES} files`);
	const files = [];
	const seen = /* @__PURE__ */ new Set();
	for (const raw of body.files) {
		if (!isRecord(raw) || typeof raw.path !== "string" || typeof raw.contents !== "string") throw new InvalidSnapshotError("skills.sh sent a file entry without a path and text contents");
		const reason = unsafePathReason(raw.path);
		if (reason !== void 0) throw new InvalidSnapshotError(`refused unsafe file path ${JSON.stringify(raw.path)}: it ${reason}`);
		const key = raw.path.toLowerCase();
		if (seen.has(key)) throw new InvalidSnapshotError(`skills.sh sent ${JSON.stringify(raw.path)} twice`);
		seen.add(key);
		files.push({
			path: raw.path,
			contents: raw.contents
		});
	}
	for (const { path } of files) {
		const segments = path.toLowerCase().split("/");
		for (let depth = 1; depth < segments.length; depth++) if (seen.has(segments.slice(0, depth).join("/"))) throw new InvalidSnapshotError(`skills.sh sent ${JSON.stringify(path)} below a file of the same name`);
	}
	const skillMd = files.find((file) => file.path === "SKILL.md");
	if (skillMd === void 0) throw new InvalidSnapshotError("the Snapshot has no SKILL.md at its root");
	const reason = unloadableReason(skillMd.contents);
	if (reason !== void 0) throw new InvalidSnapshotError(`DSH could not load this skill: its SKILL.md ${reason}`);
	return {
		files,
		hash
	};
}
/** DSH's skill name rule (rc5 `@deepseek-ai/dsh-skill`). */
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/**
* Check the SKILL.md front matter DSH needs to load a skill: a `---` block with a
* kebab-case `name` and a `description`. A light line-based check (no YAML
* parser), so a skill that would replace a working one is at least loadable.
* @param text - SKILL.md contents.
* @returns a reason when DSH would skip the file, otherwise undefined.
*/
function unloadableReason(text) {
	const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
	if (lines[0]?.trim() !== "---") return "has no front matter";
	const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
	if (end < 0) return "has no closing front matter line";
	const block = lines.slice(1, end);
	const field = (key) => {
		return block.find((entry) => entry.startsWith(`${key}:`))?.slice(key.length + 1).trim();
	};
	const name = field("name")?.replace(/^(['"])(.*)\1$/, "$2");
	if (name === void 0 || name === "") return "has no name";
	if (!SKILL_NAME.test(name)) return `has an invalid name ${JSON.stringify(name)}`;
	const description = field("description");
	if (description === void 0 || description === "" || description === "\"\"" || description === "''") return "has no description";
}
/** Whether `child` is `parent` itself or lies inside it. */
function isInside(parent, child) {
	const path = relative(parent, child);
	return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !path.startsWith(sep);
}
/**
* Write a Snapshot into a folder that must not exist yet.
* @param target - folder to create; its parent must exist.
* @param snapshot - a validated Snapshot.
* @throws when a file cannot be written, or a path resolves outside `target`.
*/
async function writeSnapshot(target, snapshot) {
	await mkdir(target);
	const base = await realpath(target);
	for (const file of snapshot.files) {
		const path = join(base, ...file.path.split("/"));
		await mkdir(dirname(path), { recursive: true });
		if (!isInside(base, await realpath(dirname(path)))) throw new InvalidSnapshotError(`refused file path ${JSON.stringify(file.path)}: it resolves outside the skill folder`);
		await writeFile(path, file.contents, { flag: "wx" });
	}
}
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
/**
* Hash every regular file under a skill folder. Symlinks are not followed.
* @param folder - the skill folder.
* @returns the Local content hash and per-file hashes.
* @throws {InvalidSnapshotError} when the folder holds a symlink or another non-regular entry.
*/
async function hashSkillFolder(folder) {
	const files = /* @__PURE__ */ new Map();
	async function walk(dir, prefix) {
		for (const entry of await readdir(dir, { withFileTypes: true })) {
			const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
			const full = join(dir, entry.name);
			if (entry.isDirectory()) await walk(full, path);
			else if (entry.isFile()) files.set(path, sha256(await readFile(full)));
			else throw new InvalidSnapshotError(`${path} is not a regular file`);
		}
	}
	if (!(await lstat(folder)).isDirectory()) throw new InvalidSnapshotError(`${folder} is not a folder`);
	await walk(folder, "");
	const sorted = [...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
	const listing = sorted.map(([path, digest]) => `${digest}  ${path}\n`).join("");
	return {
		localHash: sha256(listing),
		files: Object.fromEntries(sorted)
	};
}
// src/skills-sh/client.ts
/**
* The one network client every skills.sh call goes through (ADR-0001).
*
* - Each attempt has a timeout.
* - Network errors, timeouts, 5xx and 429 are retried with exponential
*   backoff (with jitter); a 429's `Retry-After` replaces the backoff.
* - A 429 starts a cooldown shared by every call through the client: none
*   reaches skills.sh before it ends, and a call that would have to wait
*   longer than the `Retry-After` cap fails at once as rate-limited.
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
	if (/^\d+$/.test(value)) {
		const ms = Number(value) * 1e3;
		return Number.isSafeInteger(ms) ? ms : void 0;
	}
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
	/** Until when skills.sh asked every call to wait (after a 429), shared by all calls. */
	let cooldownUntil = 0;
	/**
	* Fetch, following redirects only within the allowed hosts (skills.sh pages
	* redirect to www.skills.sh).
	* @returns the final response; undefined when a redirect leaves the allowed hosts or loops;
	*   'cooling' when another call's rate limit started before a redirect hop could be sent.
	*/
	async function follow(url, signal) {
		let current = url;
		for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
			if (hop > 0 && cooldownUntil > now()) return "cooling";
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
			if (response === "cooling") {
				const retryAfterMs = Math.max(0, cooldownUntil - now());
				return {
					ok: false,
					retry: true,
					error: new SkillsShError("rate-limited", "skills.sh is rate-limiting requests", retryAfterMs),
					retryAfterMs
				};
			}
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
			if (status === 429) {
				const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"), now());
				cooldownUntil = Math.max(cooldownUntil, now() + (retryAfterMs ?? baseDelayMs));
				await response.body?.cancel().catch(() => {});
				return {
					ok: false,
					retry: true,
					error: new SkillsShError("rate-limited", "skills.sh is rate-limiting requests", retryAfterMs),
					...retryAfterMs === void 0 ? {} : { retryAfterMs }
				};
			}
			await response.body?.cancel().catch(() => {});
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
			let delay = 0;
			if (index > 0 && last !== void 0) delay = last.retryAfterMs ?? Math.round(Math.min(maxDelayMs, baseDelayMs * 2 ** (index - 1) * (.5 + random())));
			for (;;) {
				const target = cooldownUntil;
				const cooling = target - now();
				if (cooling > maxRetryAfterMs) throw new SkillsShError("rate-limited", "skills.sh asked to wait before more requests", cooling);
				const wait = Math.max(delay, cooling);
				delay = 0;
				if (wait <= 0) break;
				await sleep(wait, signal);
				if (cooldownUntil <= target) break;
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
/** Whether a page asks search engines not to index it. */
function isNoindex(html) {
	for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
		const attribute = (name) => new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1];
		if (attribute("name")?.toLowerCase() === "robots" && /\bnoindex\b/i.test(attribute("content") ?? "")) return true;
	}
	return false;
}
/**
* Whether a page is skills.sh's HTTP 200 placeholder for a skill it does not know: a noindex
* page whose heading block is a "404" line followed by "<slug> isn’t available in this
* repository". Any one sign alone (a noindex interstitial, a stray 404) is not enough.
*/
const isMissingSkillPlaceholder = (html) => isNoindex(html) && /<p\b[^>]*>\s*404\s*<\/p>\s*<h1\b[^>]*>[^<]*(?:<!--[^>]*-->)?\s*isn(?:’|'|&#x27;|&#39;)t available in this repository/.test(html);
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
* @throws {SkillsShError} `not-found` when skills.sh has no such skill, even behind its HTTP 200 placeholder.
*/
async function describeSkill(client, id, signal) {
	if (!isInstallableSkillId(id)) throw new RangeError(`skill ${JSON.stringify(id)} is not installable via skills.sh, so it has no page to describe`);
	const html = await client.getHtml(`/${id}`, signal);
	const app = findApplication(html);
	if (app === void 0 && isMissingSkillPlaceholder(html)) throw new SkillsShError("not-found", "skills.sh has no page for this skill");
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
// src/update-scheduler.ts
/**
* Silent background update checks on the Host: one about 10 s after the
* plugin starts, then every 6 h, plus a refresh when the Settings page opens
* and the last check is older than 1 h. Checks never overlap: a request while
* one runs joins it. Failures are swallowed (the next tick retries); results
* live in the Skill Manager, so nothing here ever reaches the user directly.
*/
/** Delay before the first check after start. */
const STARTUP_DELAY_MS = 1e4;
/** Interval between scheduled checks. */
const CHECK_INTERVAL_MS = 216e5;
/** The real clock. */
const SYSTEM_CLOCK = {
	now: () => Date.now(),
	setTimeout: (run, ms) => {
		const handle = setTimeout(run, ms);
		handle.unref?.();
		return handle;
	},
	clearTimeout: (handle) => clearTimeout(handle)
};
/** Runs update checks on a schedule. */
var UpdateScheduler = class {
	#check;
	#clock;
	#timer;
	#running;
	#lastCheckedAt = null;
	/**
	* @param check - one full update check; may reject.
	* @param clock - timers and time.
	* @param lastChecked - when the last check by anyone completed (ms since epoch), when the
	*   caller also runs checks outside this scheduler; defaults to this scheduler's own record.
	*/
	constructor(check, clock = SYSTEM_CLOCK, lastChecked) {
		this.#check = check;
		this.#clock = clock;
		this.#lastChecked = lastChecked;
	}
	#lastChecked;
	/** Time of the last successful check, or null before the first. */
	get lastCheckedAt() {
		return this.#lastChecked?.() ?? this.#lastCheckedAt;
	}
	/** Whether a check is running now. */
	get checking() {
		return this.#running !== void 0;
	}
	/** Schedule the startup check and the interval after it. */
	start() {
		this.stop();
		this.#schedule(STARTUP_DELAY_MS);
	}
	/** Cancel every pending timer. A running check finishes on its own. */
	stop() {
		if (this.#timer !== void 0) this.#clock.clearTimeout(this.#timer);
		this.#timer = void 0;
	}
	#schedule(ms) {
		this.#timer = this.#clock.setTimeout(() => {
			this.#timer = void 0;
			this.checkNow();
			this.#schedule(CHECK_INTERVAL_MS);
		}, ms);
	}
	/**
	* Run a check now, or join the one already running.
	* @returns settles when that check ends; never rejects.
	*/
	checkNow() {
		this.#running ??= (async () => {
			try {
				await this.#check();
				this.#lastCheckedAt = this.#clock.now();
			} catch {} finally {
				this.#running = void 0;
			}
		})();
		return this.#running;
	}
	/**
	* Check if the last successful check is older than {@link STALE_AFTER_MS} (or there was none).
	* @returns settles when any check this started (or joined) ends.
	*/
	refreshIfStale() {
		if (this.#running !== void 0) return this.#running;
		const last = this.lastCheckedAt;
		if (last !== null && this.#clock.now() - last < 36e5) return Promise.resolve();
		return this.checkNow();
	}
};
// src/skill-manager.ts
/** Prefix of the plugin's staging folders inside the DSH skill directory. */
const STAGING_PREFIX = ".skill-manager-tmp-";
/** A Skill Manager refusal with a code the page renders. */
var SkillManagerError = class extends Error {
	code;
	name = "SkillManagerError";
	constructor(code, message) {
		super(message);
		this.code = code;
	}
};
/** Stat a path without following a symlink at it; undefined when nothing is there. */
async function lstatOrUndefined(path) {
	try {
		return await lstat(path);
	} catch (error) {
		if (error.code === "ENOENT") return void 0;
		throw error;
	}
}
const sameFolder = (a, b) => a.toLowerCase() === b.toLowerCase();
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
	#now;
	#mirrorError;
	/** Last update check per Skill ID: the Snapshot hash skills.sh served, or null for Source gone. */
	#remote = /* @__PURE__ */ new Map();
	#scheduler;
	#checking;
	#lastCheckedAt = null;
	/** Orders Snapshot observations: a reply only counts if no later-started request has already reported. */
	#tickets = 0;
	/** Record what a Snapshot request started with `ticket` saw, unless a newer request already did. */
	#observe(id, ticket, latestHash, checkedAt) {
		const current = this.#remote.get(id);
		if (current === void 0 || current.ticket < ticket) this.#remote.set(id, {
			latestHash,
			checkedAt,
			ticket
		});
	}
	/** Serializes every operation that writes, so two never interleave. */
	#queue = Promise.resolve();
	constructor(options) {
		this.#skillDir = options.skillDir;
		this.#skillsSh = options.skillsSh ?? createSkillsShClient();
		this.#now = options.now ?? (() => /* @__PURE__ */ new Date());
		this.#mirrorError = options.mirrorError;
		this.#scheduler = new UpdateScheduler(() => this.#checkRemote(), options.clock, () => {
			const last = this.#lastCheckedAt;
			return last === null ? null : Date.parse(last);
		});
	}
	#exclusive(task) {
		const run = this.#queue.then(task, task);
		this.#queue = run.catch(() => {});
		return run;
	}
	/** @returns facts the Settings page shows about this manager. */
	info() {
		return this.#mirrorError === void 0 ? { skillDir: this.#skillDir } : {
			skillDir: this.#skillDir,
			mirrorError: this.#mirrorError
		};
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
	/**
	* The folder a Manifest entry may touch. The Manifest is a file on disk and
	* may have been edited by hand, so its folder must be exactly the Skill ID's
	* slug: a plain, non-dot name directly inside the DSH skill directory.
	* @returns the absolute folder path, or undefined when the entry is unsafe.
	*/
	#folderOf(skill) {
		const slug = parseSkillId(skill.id)?.slug;
		if (slug === void 0 || skill.folder !== slug || slug.startsWith(".")) return void 0;
		return join(this.#skillDir, slug);
	}
	/** Compare a Managed skill's folder with its Local content hash. */
	async #localState(skill) {
		const folder = this.#folderOf(skill);
		if (folder === void 0) return "missing";
		const stat = await lstatOrUndefined(folder);
		if (stat === void 0) return "missing";
		if (!stat.isDirectory()) return "modified";
		try {
			return (await hashSkillFolder(folder)).localHash === skill.localHash ? "unchanged" : "modified";
		} catch (error) {
			if (error instanceof InvalidSnapshotError) return "modified";
			return "unreadable";
		}
	}
	/**
	* List every Managed skill with its local state. Unmanaged folders are never read.
	* @throws {ManifestError} when the Manifest cannot be read.
	*/
	async list() {
		const { skills } = await readManifest(this.#skillDir);
		const sorted = [...skills].sort((a, b) => a.id.localeCompare(b.id));
		return { skills: await Promise.all(sorted.map(async (skill) => ({
			skill,
			local: await this.#localState(skill),
			remote: this.#remoteOf(skill)
		}))) };
	}
	/**
	* Uninstall a Managed skill: remove its folder and its Manifest entry.
	*
	* Without `confirmed`, or with local edits (or an unreadable folder) not
	* acknowledged by `discardEdits`, nothing is touched and a confirmation naming
	* the local state is returned. A skill that is missing locally loses only its
	* record; `recordOnly` asks for exactly that and never deletes a folder that
	* has come back. The folder is first
	* moved into a staging folder, so it disappears at once; if the Manifest then
	* cannot be written, it is moved back.
	* @param request - the Skill ID and what the user confirmed.
	* @throws {SkillManagerError} `not-managed` for an unknown Skill ID, `unsafe-folder` for a tampered entry.
	* @throws {ManifestError} when the Manifest cannot be read.
	*/
	uninstall(request) {
		return this.#exclusive(() => this.#uninstall(request));
	}
	async #uninstall({ id, confirmed, discardEdits, recordOnly }) {
		const skillDir = this.#skillDir;
		const { skills } = await readManifest(skillDir);
		const skill = skills.find((entry) => entry.id === id);
		if (skill === void 0) throw new SkillManagerError("not-managed", `${id} is not a Managed skill`);
		const folder = this.#folderOf(skill);
		const remaining = skills.filter((entry) => entry !== skill);
		if (folder === void 0) {
			if (recordOnly !== true) throw new SkillManagerError("unsafe-folder", `the Manifest entry for ${id} names the folder ${JSON.stringify(skill.folder)}, which Skill Manager will not touch`);
			if (confirmed !== true) return {
				status: "confirm",
				local: "missing"
			};
			await writeManifest(skillDir, remaining);
			return { status: "uninstalled" };
		}
		const local = await this.#localState(skill);
		if (local === "missing") {
			if (confirmed !== true) return {
				status: "confirm",
				local
			};
			await writeManifest(skillDir, remaining);
			return { status: "uninstalled" };
		}
		if (recordOnly === true) return {
			status: "confirm",
			local
		};
		if (confirmed !== true || local !== "unchanged" && discardEdits !== true) return {
			status: "confirm",
			local
		};
		await this.#refuseSharedFolder(skill, skills, folder);
		const staging = await mkdtemp(join(skillDir, STAGING_PREFIX));
		const removed = join(staging, "removed");
		let keepStaging = false;
		const restore = async () => {
			try {
				await rename(removed, folder);
			} catch {
				keepStaging = true;
				throw new SkillManagerError("rollback-failed", `uninstall failed and the folder could not be put back; it is kept at ${removed}`);
			}
		};
		try {
			await rename(folder, removed);
			if (discardEdits !== true && !await folderMatches(removed, skill.localHash)) {
				await restore();
				return {
					status: "confirm",
					local: "modified"
				};
			}
			try {
				await writeManifest(skillDir, remaining);
			} catch (error) {
				await restore();
				throw error;
			}
			return { status: "uninstalled" };
		} finally {
			if (!keepStaging) await rm(staging, {
				recursive: true,
				force: true
			}).catch(() => {});
		}
	}
	/** Refuse to delete a folder that another Manifest entry also resolves to (a case alias on a case-insensitive disk). */
	async #refuseSharedFolder(skill, skills, folder) {
		const stat = await lstatOrUndefined(folder);
		if (stat === void 0) return;
		for (const other of skills) {
			if (other === skill || !sameFolder(other.folder, skill.folder)) continue;
			const otherStat = await lstatOrUndefined(join(this.#skillDir, other.folder));
			if (otherStat !== void 0 && otherStat.ino === stat.ino && otherStat.dev === stat.dev) throw new SkillManagerError("unsafe-folder", `the folder ${JSON.stringify(skill.folder)} also belongs to ${other.id}; uninstall refused`);
		}
	}
	/** @returns every Managed skill in the Manifest. */
	async managed() {
		return { skills: (await readManifest(this.#skillDir)).skills };
	}
	/**
	* Install a skill from its skills.sh Snapshot into `<skillDir>/<slug>`.
	*
	* An existing folder is replaced only with the matching overwrite intent:
	* `reinstall` for the same Managed skill, `conflict` (naming the Managed
	* owner the user saw, if any) for anything else. Without it, nothing is
	* downloaded and a confirmation is returned. The Snapshot is written to a
	* staging folder inside the DSH skill directory, validated and hashed; the
	* folder and Manifest are then checked again, and only then is the Snapshot
	* renamed into place. Any failure before that leaves the directory and the
	* Manifest as they were. Only that final check and swap holds the write
	* lock, so a slow download never holds up other writes.
	* @param request - an Installable Skill ID and what the user confirmed.
	* @param signal - aborts the download; ignored once files are being swapped in.
	* @throws {SkillsShError} when the download fails (`not-found` means Source gone).
	* @throws {InvalidSnapshotError} when the Snapshot is malformed or has an unsafe path.
	* @throws {SkillManagerError} for a reserved folder name, or a rollback that could not restore the old folder.
	* @throws {ManifestError} when the Manifest cannot be read.
	*/
	install(request, signal) {
		return this.#install(request, signal);
	}
	/**
	* Download and validate a Snapshot. A not-found answer marks the skill Source gone.
	* @throws {SkillsShError} or {InvalidSnapshotError}.
	*/
	async #download(id, signal) {
		const ticket = ++this.#tickets;
		try {
			return {
				snapshot: parseSnapshot(await this.#skillsSh.getJson(`/api/download/${id}`, signal)),
				ticket
			};
		} catch (error) {
			if (error instanceof SkillsShError && error.kind === "not-found") this.#observe(id, ticket, null, this.#now().toISOString());
			throw error;
		}
	}
	/** What a skill's last update check says, derived against its current record. */
	#remoteOf(skill) {
		const check = this.#remote.get(skill.id);
		if (check === void 0) return null;
		return {
			state: check.latestHash === null ? "source-gone" : check.latestHash === skill.snapshotHash ? "up-to-date" : "update-available",
			checkedAt: check.checkedAt
		};
	}
	/**
	* Check every Managed skill for an update: download its current Snapshot and
	* compare the Snapshot hash. Not found marks it Source gone. Any other failure
	* is reported per skill and leaves its last known state unchanged. Nothing on
	* disk changes. Results stay in memory and are served by {@link list}.
	* A check already running (from the page or the schedule) is joined.
	* @returns the check time, the per-skill failures and the refreshed list.
	*/
	async checkUpdates() {
		const { checkedAt, failed } = await this.#checkRemote();
		return {
			checkedAt,
			failed,
			skills: (await this.list()).skills
		};
	}
	/** The remote half of a check, shared by the page and the schedule: one at a time, later callers join. */
	#checkRemote() {
		this.#checking ??= this.#runCheck().finally(() => {
			this.#checking = void 0;
		});
		return this.#checking;
	}
	async #runCheck() {
		const { skills } = await readManifest(this.#skillDir);
		const checkedAt = this.#now().toISOString();
		const failed = [];
		let attempted = 0;
		let answered = 0;
		for (const skill of skills) {
			if (!isInstallableSkillId(skill.id)) {
				failed.push({
					id: skill.id,
					code: "skill-manager/bad-request",
					message: "not an Installable Skill ID"
				});
				continue;
			}
			attempted++;
			try {
				const { snapshot, ticket } = await this.#download(skill.id, void 0);
				this.#observe(skill.id, ticket, snapshot.hash, checkedAt);
				answered++;
			} catch (error) {
				if (error instanceof SkillsShError && error.kind === "not-found") answered++;
				else failed.push({
					id: skill.id,
					...describeFailure(error)
				});
			}
		}
		if (attempted === 0 || answered > 0) this.#lastCheckedAt = checkedAt;
		return {
			checkedAt,
			failed
		};
	}
	/**
	* Cheap facts for the nav badge and the tab: no folder is hashed, nothing is downloaded.
	* @param refresh - the Settings page opened: start a background check if the last one is
	*   older than an hour (or there was none). The answer does not wait for it.
	*/
	async summary(refresh = false) {
		if (refresh) this.#scheduler.refreshIfStale();
		const checking = this.#checking !== void 0;
		const { skills } = await readManifest(this.#skillDir);
		return {
			updates: skills.filter((skill) => this.#remoteOf(skill)?.state === "update-available").length,
			lastCheckedAt: this.#lastCheckedAt,
			checking: checking || this.#checking !== void 0
		};
	}
	/**
	* Start the silent background checks (about 10 s after start, then every 6 h).
	* @returns stops them.
	*/
	startBackgroundChecks() {
		this.#scheduler.start();
		return () => {
			this.#scheduler.stop();
		};
	}
	/**
	* Update all: without `confirmed`, list every skill with an update available
	* (with its local state, so the one confirmation can flag local edits).
	* With `confirmed`, update the listed `ids` one by one, each atomically,
	* continuing past failures; a skill edited since the confirmation, and not in
	* `discardEdits`, is skipped and reported as needing its own confirmation.
	* @param request - what the user confirmed.
	* @returns the confirmation list, or a per-skill summary.
	*/
	async updateAll(request) {
		if (request.confirmed !== true) {
			const { skills } = await this.list();
			return {
				status: "confirm",
				skills: skills.filter((entry) => entry.remote?.state === "update-available").map((entry) => ({
					id: entry.skill.id,
					local: entry.local
				}))
			};
		}
		const results = [];
		for (const id of request.ids ?? []) try {
			const result = await this.update({
				id,
				confirmed: true,
				...request.discardEdits?.includes(id) === true ? { discardEdits: true } : {}
			});
			results.push(result.status === "updated" ? {
				id,
				outcome: "updated"
			} : {
				id,
				outcome: "confirm",
				local: result.local
			});
		} catch (error) {
			results.push({
				id,
				outcome: "failed",
				...describeFailure(error)
			});
		}
		return {
			status: "done",
			results
		};
	}
	/**
	* Update one Managed skill to its current Snapshot, replacing the folder atomically.
	*
	* Without `confirmed`, or with local edits (or an unreadable folder) not
	* acknowledged by `discardEdits`, nothing changes and a confirmation naming
	* the local state is returned. Any failure leaves the previous folder and
	* Manifest entry as they were.
	* @param request - the Skill ID and what the user confirmed.
	* @param signal - aborts the download.
	* @throws {SkillsShError} (`not-found` also marks the skill Source gone), {InvalidSnapshotError},
	*   {SkillManagerError} (`not-managed`, `unsafe-folder`, `rollback-failed`), {ManifestError}.
	*/
	update(request, signal) {
		return this.#update(request, signal);
	}
	async #update({ id, confirmed, discardEdits }, signal) {
		const { skills } = await readManifest(this.#skillDir);
		const skill = skills.find((entry) => entry.id === id);
		if (skill === void 0) throw new SkillManagerError("not-managed", `${id} is not a Managed skill`);
		if (this.#folderOf(skill) === void 0) throw new SkillManagerError("unsafe-folder", `the Manifest entry for ${id} names the folder ${JSON.stringify(skill.folder)}, which Skill Manager will not touch`);
		const local = await this.#localState(skill);
		if (confirmed !== true || (local === "modified" || local === "unreadable") && discardEdits !== true) return {
			status: "confirm",
			local
		};
		const expected = discardEdits === true ? void 0 : skill.localHash;
		await this.#refuseSharedFolder(skill, skills, join(this.#skillDir, skill.folder));
		const result = await this.#install({
			id,
			overwrite: "reinstall"
		}, signal, expected, async ({ skills: now }) => {
			const current = now.find((entry) => entry.id === id);
			if (current === void 0) throw new SkillManagerError("not-managed", `${id} is not a Managed skill`);
			await this.#refuseSharedFolder(current, now, join(this.#skillDir, current.folder));
		});
		if (result === "edited") return {
			status: "confirm",
			local: "modified"
		};
		if (result.status === "confirm") throw new SkillManagerError("unsafe-folder", `the folder ${JSON.stringify(skill.folder)} no longer belongs to ${id}`);
		return {
			status: "updated",
			skill: result.skill
		};
	}
	/** Read who owns the target folder now, and whether it exists. */
	async #inspect(folder) {
		const { skills } = await readManifest(this.#skillDir);
		const stat = await lstatOrUndefined(join(this.#skillDir, folder));
		let owner = skills.find((skill) => skill.folder === folder);
		if (owner === void 0) for (const skill of skills) {
			if (!sameFolder(skill.folder, folder)) continue;
			const other = await lstatOrUndefined(join(this.#skillDir, skill.folder));
			if (stat === void 0 ? other === void 0 : other !== void 0 && other.ino === stat.ino && other.dev === stat.dev) {
				owner = skill;
				break;
			}
		}
		return {
			skills,
			owner,
			occupied: stat !== void 0
		};
	}
	/**
	* @param expectLocalHash - for an update: the folder being replaced must still hold exactly
	*   these files (checked on the copy moved aside), or nothing changes and `'edited'` is returned.
	* @param beforeCommit - extra checks run under the write lock on the current state, before the swap; may throw.
	*/
	async #install(request, signal, expectLocalHash, beforeCommit) {
		const { id } = request;
		const parts = parseSkillId(id);
		if (parts === void 0) throw new RangeError(`skill ${JSON.stringify(id)} is not installable via skills.sh`);
		const { source, slug: folder } = parts;
		if (folder.startsWith(".")) throw new SkillManagerError("reserved-folder", `the folder name ${JSON.stringify(folder)} is reserved in the DSH skill directory`);
		const skillDir = this.#skillDir;
		const target = join(skillDir, folder);
		const before = confirmationFor(request, folder, await this.#inspect(folder));
		if (before !== void 0) return before;
		const { snapshot, ticket } = await this.#download(id, signal);
		await mkdir(skillDir, { recursive: true });
		const staging = await mkdtemp(join(skillDir, STAGING_PREFIX));
		let keepStaging = false;
		try {
			const payload = join(staging, "skill");
			await writeSnapshot(payload, snapshot);
			const hashes = await hashSkillFolder(payload);
			signal?.throwIfAborted();
			return await this.#exclusive(async () => {
				signal?.throwIfAborted();
				const state = await this.#inspect(folder);
				await beforeCommit?.(state);
				const after = confirmationFor(request, folder, state);
				if (after !== void 0) return after;
				const time = this.#now().toISOString();
				const previous = state.skills.find((skill) => skill.id === id);
				const record = {
					id,
					source,
					folder,
					snapshotHash: snapshot.hash,
					localHash: hashes.localHash,
					files: hashes.files,
					installedAt: previous?.installedAt ?? time,
					updatedAt: time
				};
				if (state.occupied && expectLocalHash !== void 0 && !await folderMatches(target, expectLocalHash)) return "edited";
				const backup = join(staging, "previous");
				if (state.occupied) await rename(target, backup);
				try {
					await rename(payload, target);
					try {
						await writeManifest(skillDir, [...state.skills.filter((skill) => skill.id !== id && skill !== state.owner), record]);
					} catch (error) {
						await rename(target, payload);
						throw error;
					}
				} catch (error) {
					if (state.occupied) try {
						await rename(backup, target);
					} catch {
						keepStaging = true;
						throw new SkillManagerError("rollback-failed", `install failed and the previous folder could not be put back; it is kept at ${backup}`);
					}
					throw error;
				}
				this.#observe(id, ticket, snapshot.hash, time);
				return {
					status: "installed",
					skill: record
				};
			});
		} finally {
			if (!keepStaging) await rm(staging, {
				recursive: true,
				force: true
			}).catch(() => {});
		}
	}
};
/** Whether a folder still holds exactly the files of a Local content hash. */
async function folderMatches(folder, localHash) {
	try {
		return (await hashSkillFolder(folder)).localHash === localHash;
	} catch {
		return false;
	}
}
/** A failed check's code and message, as the route would report it. */
function describeFailure(error) {
	const message = error instanceof Error ? error.message : String(error);
	if (error instanceof SkillsShError) return {
		code: `skills-sh/${error.kind}`,
		message
	};
	if (error instanceof InvalidSnapshotError) return {
		code: "skill-manager/invalid-snapshot",
		message
	};
	return {
		code: "skill-manager/internal",
		message
	};
}
/**
* Decide whether an install may proceed.
* @returns the confirmation to ask for, or undefined when the request's intent covers the current state.
*/
function confirmationFor(request, folder, { owner, occupied }) {
	if (owner !== void 0 && owner.id !== request.id) return request.overwrite === "conflict" && request.owner === owner.id ? void 0 : {
		status: "confirm",
		reason: "conflict",
		folder,
		owner: {
			kind: "managed",
			id: owner.id
		}
	};
	if (!occupied) return void 0;
	if (owner === void 0) return request.overwrite === "conflict" && request.owner === void 0 ? void 0 : {
		status: "confirm",
		reason: "conflict",
		folder,
		owner: { kind: "unmanaged" }
	};
	return request.overwrite === "reinstall" ? void 0 : {
		status: "confirm",
		reason: "reinstall",
		folder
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
function parseSkillIdPayload(payload) {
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
const isOverwriteIntent = (value) => OVERWRITE_INTENTS.includes(value);
function parseInstall(payload) {
	const id = parseSkillIdPayload(payload);
	if (!id.ok) return id;
	const { overwrite, owner } = payload;
	if (owner !== void 0 && owner !== null && (typeof owner !== "string" || overwrite !== "conflict")) return {
		ok: false,
		message: "owner must be a Skill ID, and only with the conflict intent"
	};
	if (overwrite === void 0 || overwrite === null) return id;
	if (!isOverwriteIntent(overwrite)) return {
		ok: false,
		message: `overwrite must be one of ${OVERWRITE_INTENTS.join(", ")}`
	};
	return {
		ok: true,
		value: typeof owner === "string" ? {
			id: id.value.id,
			overwrite,
			owner
		} : {
			id: id.value.id,
			overwrite
		}
	};
}
/** Longest Skill ID accepted for Remove record, which also matches hand-edited records. */
const MAX_RECORD_ID_LENGTH = 512;
function parseUninstall(payload) {
	const { recordOnly: asked } = typeof payload === "object" && payload !== null ? payload : {};
	const id = asked === true ? stringField(payload, "id") : parseSkillIdPayload(payload);
	if (!id.ok) return id;
	const skillId = typeof id.value === "string" ? id.value : id.value.id;
	if (skillId === "" || skillId.length > MAX_RECORD_ID_LENGTH) return {
		ok: false,
		message: "id must be a Skill ID"
	};
	const { confirmed, discardEdits, recordOnly } = payload;
	const flag = (value) => value === void 0 || typeof value === "boolean";
	if (!flag(confirmed) || !flag(discardEdits) || !flag(recordOnly)) return {
		ok: false,
		message: "confirmed, discardEdits and recordOnly must be booleans"
	};
	return {
		ok: true,
		value: {
			id: skillId,
			...confirmed === void 0 ? {} : { confirmed },
			...discardEdits === void 0 ? {} : { discardEdits },
			...recordOnly === void 0 ? {} : { recordOnly }
		}
	};
}
function parseUpdate(payload) {
	const parsed = parseUninstall(payload);
	if (!parsed.ok) return parsed;
	if (parsed.value.recordOnly !== void 0) return {
		ok: false,
		message: "recordOnly is not an update option"
	};
	return parsed;
}
/** Largest Update all batch; far above any real skill directory, and never below what `updateAll` offers. */
const MAX_BATCH = 1e5;
function parseUpdateAll(payload) {
	if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return {
		ok: false,
		message: "payload must be an object"
	};
	const { confirmed, ids, discardEdits } = payload;
	if (confirmed !== void 0 && typeof confirmed !== "boolean") return {
		ok: false,
		message: "confirmed must be a boolean"
	};
	const idList = (value) => value === void 0 || Array.isArray(value) && value.length <= MAX_BATCH && value.every((id) => typeof id === "string" && isInstallableSkillId(id));
	if (!idList(ids) || !idList(discardEdits)) return {
		ok: false,
		message: "ids and discardEdits must be lists of installable Skill IDs"
	};
	return {
		ok: true,
		value: {
			...confirmed === void 0 ? {} : { confirmed },
			...ids === void 0 ? {} : { ids },
			...discardEdits === void 0 ? {} : { discardEdits }
		}
	};
}
function parseSummary(payload) {
	if (payload === void 0 || payload === null) return {
		ok: true,
		value: void 0
	};
	if (typeof payload !== "object" || Array.isArray(payload)) return {
		ok: false,
		message: "payload must be an object"
	};
	const { refresh } = payload;
	if (refresh !== void 0 && typeof refresh !== "boolean") return {
		ok: false,
		message: "refresh must be a boolean"
	};
	return {
		ok: true,
		value: refresh === void 0 ? {} : { refresh }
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
		parse: parseSkillIdPayload,
		run: (manager, { id }, signal) => manager.describe(id, signal)
	},
	install: {
		parse: parseInstall,
		run: (manager, request, signal) => manager.install(request, signal)
	},
	managed: {
		parse: noPayload,
		run: (manager) => manager.managed()
	},
	list: {
		parse: noPayload,
		run: (manager) => manager.list()
	},
	uninstall: {
		parse: parseUninstall,
		run: (manager, request) => manager.uninstall(request)
	},
	checkUpdates: {
		parse: noPayload,
		run: (manager) => manager.checkUpdates()
	},
	update: {
		parse: parseUpdate,
		run: (manager, request, signal) => manager.update(request, signal)
	},
	updateAll: {
		parse: parseUpdateAll,
		run: (manager, request) => manager.updateAll(request)
	},
	summary: {
		parse: parseSummary,
		run: (manager, request) => manager.summary(request?.refresh === true)
	}
};
/** HTTP status for each Skill Manager refusal. */
const SKILL_MANAGER_ERROR_STATUS = {
	"reserved-folder": 409,
	"rollback-failed": 500,
	"not-managed": 404,
	"unsafe-folder": 409
};
function isMethod(name) {
	return Object.hasOwn(METHODS, name);
}
function reply(status, result) {
	return Response.json(result, { status });
}
function failure(status, code, message, retryAfterMs) {
	return reply(status, {
		ok: false,
		error: {
			code,
			message,
			...retryAfterMs === void 0 ? {} : { retryAfterMs }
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
		if (error instanceof SkillsShError) return failure(502, `skills-sh/${error.kind}`, error.message, error.retryAfterMs);
		if (error instanceof InvalidSnapshotError) return failure(502, "skill-manager/invalid-snapshot", error.message);
		if (error instanceof SkillManagerError) return failure(SKILL_MANAGER_ERROR_STATUS[error.code], `skill-manager/${error.code}`, error.message);
		if (error instanceof ManifestError) return failure(500, "skill-manager/manifest", error.message);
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
// src/index.ts
/** Cordis plugin name. */
const name = "dsh-skill-manager";
const Config = z.object({ mirrorUrl: z.string().role("link").default("").description("Optional skills.sh mirror or proxy base URL (http or https). Leave blank to use skills.sh and www.skills.sh.") });
/**
* Build the Skill Manager for a config.
* @param config - validated plugin options.
* @param env - environment to resolve `DSH_HOME` from.
* An unusable mirror URL never stops the plugin from loading: the official
* hosts are used instead, and the Settings page shows why.
* @returns the manager over the DSH skill directory.
*/
function createSkillManager(config, env = process.env) {
	const skillDir = resolveSkillDir(env);
	try {
		return new SkillManager({
			skillDir,
			skillsSh: createSkillsShClient({ mirrorUrl: config.mirrorUrl })
		});
	} catch (error) {
		const mirrorError = error instanceof Error ? error.message : String(error);
		return new SkillManager({
			skillDir,
			skillsSh: createSkillsShClient(),
			mirrorError
		});
	}
}
/**
* Register the route whenever Connection is available, so the plugin also
* loads harmlessly in profiles without the WebUI.
* @param ctx - Host plugin context.
* @param config - plugin options.
*/
function apply(ctx, config) {
	const manager = createSkillManager(config);
	ctx.effect(() => manager.startBackgroundChecks(), "skill-manager: background update checks");
	ctx.inject(["connection"], (scope) => {
		scope.effect(() => registerSkillManagerRoute(scope.connection.fetch, manager), "skill-manager: /api route");
	});
}
export { Config, ROUTE_PATH, SkillManager, SkillsShError, apply, createSkillManager, createSkillManagerRoute, name, registerSkillManagerRoute, resolveSkillDir };

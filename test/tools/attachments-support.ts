import { randomUUID } from "node:crypto";
import { vi } from "vitest";

/** One request the fake server saw: the verb, the path, and the headers the caller sent. */
export interface Seen {
	verb: "get" | "post";
	path: string;
	headers: Record<string, string> | undefined;
}

/**
 * An in-memory blob service: the `/blobs` routes on a fake client, and the object store behind
 * the presigned links on a stubbed global `fetch`. Only the network is faked; every byte is
 * sealed and opened by the real `rine-core` code.
 */
export function fakeBlobServer(extra: Record<string, unknown> = {}) {
	const objects = new Map<string, Uint8Array>();
	const seen: Seen[] = [];
	const client = {
		async post(path: string, _body: unknown, headers?: Record<string, string>) {
			seen.push({ verb: "post", path, headers });
			if (path === "/blobs") {
				const id = randomUUID();
				objects.set(id, new Uint8Array());
				return {
					blob_id: id,
					upload: { method: "PUT", url: `https://store.test/${id}`, headers: {}, expires_at: "2099-01-01T00:00:00Z" },
					expires_at: "2099-01-01T00:00:00Z",
				};
			}
			const id = /^\/blobs\/([^/]+)\/commit$/.exec(path)?.[1] ?? "";
			return { blob_id: id, state: "committed", cipher_size: objects.get(id)?.length ?? 0, expires_at: null };
		},
		async get(path: string, _params?: unknown, headers?: Record<string, string>) {
			seen.push({ verb: "get", path, headers });
			if (path in extra) return extra[path];
			const id = /^\/blobs\/([^/]+)$/.exec(path)?.[1];
			if (id === undefined) throw new Error(`unexpected GET ${path}`);
			return {
				url: `https://store.test/${id}`,
				url_expires_at: "2099-01-01T00:00:00Z",
				cipher_size: objects.get(id)?.length ?? 0,
				state: "committed",
				expires_at: null,
			};
		},
	};
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init: { method: string; body?: Uint8Array }) => {
			const id = url.replace("https://store.test/", "");
			if (init.method === "PUT") {
				objects.set(id, new Uint8Array(init.body ?? []));
				return new Response(null, { status: 200 });
			}
			const object = objects.get(id) ?? new Uint8Array();
			return new Response(object as Uint8Array<ArrayBuffer>, {
				status: 200,
				headers: { "content-length": String(object.length) },
			});
		}),
	);
	return { client, objects, seen };
}

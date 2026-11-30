// The static server a browser test loads its pages from: a root directory over plain http on the
// loopback address, each file as it is on disk; under /deps/ the installed packages an import map
// names; the shell page for any extensionless path, an app's deep links; and a handler offered
// every request first, for a consumer's own routes.
// See docs/internals.md
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, dirname, extname, join, normalize, resolve } from "node:path";
const contentTypes = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
};
function installedDir(name, from) {
    for (let dir = resolve(from);; dir = dirname(dir)) {
        const candidate = join(dir, "node_modules", name);
        if (existsSync(candidate))
            return candidate;
        if (dirname(dir) === dir)
            throw new Error(`deps: ${name} is installed in no node_modules; a named package brings its own dependencies, its pnpm store siblings, so name only the package`);
    }
}
function storeSiblings(name, dir) {
    let modules = realpathSync(dir);
    for (let depth = name.split("/").length; depth > 0; depth--)
        modules = dirname(modules);
    if (basename(modules) !== "node_modules" || basename(dirname(dirname(modules))) !== ".pnpm") {
        return [];
    }
    const found = [];
    for (const entry of readdirSync(modules)) {
        if (entry.startsWith("."))
            continue;
        if (!entry.startsWith("@"))
            found.push([entry, join(modules, entry)]);
        else {
            for (const scoped of readdirSync(join(modules, entry))) {
                found.push([`${entry}/${scoped}`, join(modules, entry, scoped)]);
            }
        }
    }
    return found.filter(([, path]) => statSync(path, { throwIfNoEntry: false })?.isDirectory());
}
function packages(names, root) {
    const named = names.map((name) => [name, installedDir(name, root)]);
    const found = new Map(named);
    for (const [name, dir] of named) {
        for (const [sibling, path] of storeSiblings(name, dir)) {
            if (!found.has(sibling))
                found.set(sibling, path);
        }
    }
    return found;
}
/**
 * Serves the options' root on a free loopback port, resolving to its origin and a stop(); rejects
 * naming a dep it finds in no node_modules.
 */
export async function serve({ root, deps = [], shell, handler }) {
    const served = packages(deps, root);
    const requestedFile = (encodedPathname) => {
        let path;
        try {
            path = normalize(decodeURIComponent(encodedPathname));
        }
        catch {
            return undefined;
        }
        if (shell !== undefined && extname(path) === "")
            return join(root, normalize(shell));
        if (!path.startsWith("/deps/"))
            return join(root, path);
        const segments = path.slice("/deps/".length).split("/");
        const length = segments[0].startsWith("@") ? 2 : 1;
        const dir = served.get(segments.slice(0, length).join("/"));
        return dir && join(dir, ...segments.slice(length));
    };
    const respond = async (request, response) => {
        if (handler && (await handler(request, response)) === true)
            return;
        const path = requestedFile(request.url.split(/[?#]/)[0]);
        const type = path && contentTypes[extname(path)];
        const body = type && (await readFile(path).catch(() => undefined));
        if (!body) {
            response.writeHead(404).end();
            return;
        }
        response.writeHead(200, { "content-type": type, "cache-control": "no-store" }).end(body);
    };
    const server = createServer((request, response) => {
        respond(request, response).catch(() => response.destroy());
    });
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => resolve(undefined));
    });
    const { port } = server.address();
    return {
        origin: `http://127.0.0.1:${port}`,
        stop: () => new Promise((resolve, reject) => {
            server.close((error) => (error ? reject(error) : resolve()));
            server.closeAllConnections();
        }),
    };
}

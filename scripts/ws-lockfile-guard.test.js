// Fails if any lockfile resolves `ws` to a version affected by CVE-2026-140009
// (memory exhaustion; fixed in 8.23.0, 7.5.14, 6.2.7 and 5.2.8).
const { describe, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const FIXED = { 5: [5, 2, 8], 6: [6, 2, 7], 7: [7, 5, 14], 8: [8, 23, 0] };
const LOCKFILES = ["package-lock.json", "server/package-lock.json", "client/package-lock.json"];

function isPatched(version) {
    const parts = version.split(/[.-]/).slice(0, 3).map(Number);
    const fixed = FIXED[parts[0]];
    if (!fixed) return parts[0] > 8;
    for (let i = 0; i < 3; i++) {
        if (parts[i] !== fixed[i]) return parts[i] > fixed[i];
    }
    return true;
}

function wsEntries(lock) {
    const entries = [];
    for (const [key, pkg] of Object.entries(lock.packages || {})) {
        if (key === "node_modules/ws" || key.endsWith("/node_modules/ws")) entries.push([key, pkg.version]);
    }
    (function walk(deps, prefix) {
        for (const [name, dep] of Object.entries(deps || {})) {
            if (name === "ws") entries.push([`${prefix}ws (lockfile v1)`, dep.version]);
            walk(dep.dependencies, `${prefix}${name} > `);
        }
    })(lock.dependencies, "");
    return entries;
}

test("version check matches the advisory ranges", () => {
    for (const v of ["5.2.2", "6.2.1", "7.4.3", "7.4.4", "8.22.2"]) assert.strictEqual(isPatched(v), false, v);
    for (const v of ["5.2.8", "6.2.7", "7.5.14", "8.23.0", "8.23.1"]) assert.strictEqual(isPatched(v), true, v);
});

describe("lockfiles have no ws version affected by CVE-2026-140009", () => {
    for (const file of LOCKFILES) {
        test(file, () => {
            const lock = JSON.parse(fs.readFileSync(path.join(__dirname, "..", file), "utf8"));
            const vulnerable = wsEntries(lock).filter(([, version]) => !isPatched(version));
            assert.deepStrictEqual(vulnerable, []);
        });
    }
});

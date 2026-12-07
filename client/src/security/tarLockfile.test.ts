import fs from 'fs';
import path from 'path';

// CVE-2026-140238: node-tar path traversal, fixed in tar 8.0.0.
const MIN_TAR_MAJOR = 8;

interface LockEntry {
    version?: string;
}

const lockfile: { packages: Record<string, LockEntry> } = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../../package-lock.json'), 'utf8'),
);

describe('package-lock.json tar resolution', () => {
    it('resolves every tar install to a version patched for CVE-2026-140238', () => {
        // Arrange
        const tarEntries = Object.entries(lockfile.packages).filter(
            ([location]) => location === 'node_modules/tar' || location.endsWith('/node_modules/tar'),
        );

        // Act
        const vulnerable = tarEntries.filter(
            ([, entry]) => Number((entry.version || '0').split('.')[0]) < MIN_TAR_MAJOR,
        );

        // Assert
        expect(tarEntries.length).toBeGreaterThan(0);
        expect(vulnerable).toEqual([]);
    });
});

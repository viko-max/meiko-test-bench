/**
 * Shared temporary-directory helper (review C4 / issue #7). Replaces the
 * per-file `mkdtempSync(resolve(".work", …))` pattern that leaked one
 * directory per test run into the repository's `.work/` folder.
 *
 * `tmp()` creates a unique directory under the OS temp dir and registers it
 * for removal:
 * - a directory created while a test is running is removed right after that
 *   test (file-level `afterEach`);
 * - a directory created at module scope or inside `beforeAll` survives until
 *   the whole file has finished and is removed by the file-level `afterAll`;
 * - removal never fails a test: on Windows a directory can still be held open
 *   by another handle (EBUSY/EPERM), so removal is retried briefly and, if it
 *   still fails, the directory is left in place with a warning naming it.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach } from "vitest";

/** EBUSY/EPERM retries: total wait is RETRY_ATTEMPTS × RETRY_DELAY_MS ≈ 0.25 s. */
const RETRY_DELAY_MS = 50;
const RETRY_ATTEMPTS = 5;

interface TrackedDir {
  dir: string;
}

const tracked: TrackedDir[] = [];
/** Index of the first directory created by the currently running test; set by beforeEach, read by afterEach. */
let testStart = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((wake) => setTimeout(wake, ms));
}

/** Removes one directory, retrying briefly while Windows still holds it open. Returns false when it had to be left behind. */
async function removeDir(dir: string): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return true;
    } catch (error) {
      if (attempt === RETRY_ATTEMPTS) {
        console.warn(
          `[tests/helpers/tmp] could not remove temporary directory after ${RETRY_ATTEMPTS + 1} attempts; leaving it in place: ${dir} (${String(error)})`,
        );
        return false;
      }
      await sleep(RETRY_DELAY_MS);
    }
  }
}

// These hooks register when the importing test file is collected, so they
// apply file-wide: beforeEach runs before each test and records the boundary;
// afterEach sweeps only what that test created; afterAll sweeps the rest.
beforeEach(() => {
  testStart = tracked.length;
});

afterEach(async () => {
  for (let i = tracked.length - 1; i >= testStart; i--) {
    const entry = tracked[i]!;
    if (await removeDir(entry.dir)) tracked.splice(i, 1);
  }
});

afterAll(async () => {
  for (let i = tracked.length - 1; i >= 0; i--) {
    const entry = tracked[i]!;
    if (await removeDir(entry.dir)) tracked.splice(i, 1);
  }
});

/**
 * Creates a unique temporary directory and arranges for its removal.
 * Pass `base` only when the test genuinely needs the directory inside the
 * repository (e.g. path-boundary tests); leave a comment at the call site
 * explaining why.
 */
export function tmp(prefix = "meiko-test-", base = tmpdir()): string {
  const dir = mkdtempSync(join(base, prefix));
  tracked.push({ dir });
  return dir;
}

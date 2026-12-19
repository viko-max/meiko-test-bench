type ExecutionLockModule = typeof import("../../src/runner/execution-lock.js");

const target = process.argv.includes("--built")
  ? "../../dist/runner/execution-lock.js"
  : "../../src/runner/execution-lock.js";
const { acquireExecutionLease } = (await import(target)) as ExecutionLockModule;

try {
  const lease = await acquireExecutionLease();
  process.send?.({ status: "acquired", pid: process.pid, port: lease.port });
  process.once("message", async () => {
    await lease.release();
    process.disconnect();
  });
} catch (error) {
  process.send?.({ status: "refused", message: (error as Error).message });
  process.disconnect();
  process.exitCode = 2;
}

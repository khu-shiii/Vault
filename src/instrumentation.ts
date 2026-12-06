export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startRefreshTokenCleanupSchedule } = await import("./lib/auth/cleanup");
    startRefreshTokenCleanupSchedule();
  }
}

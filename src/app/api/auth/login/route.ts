import { ApiError, clientIp, handle, ok, readJson } from "@/lib/api";
import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/auth/password";
import { setAuthCookies, startSession } from "@/lib/auth/session";
import { isIpAllowed } from "@/lib/ip-allowlist";
import { checkLoginLockout, clearLoginFailures, rateLimit, recordLoginFailure } from "@/lib/rate-limit";

export const POST = handle(async (req) => {
  const ip = clientIp(req);
  await rateLimit(`login:ip:${ip}`, Number(process.env.LOGIN_IP_RATE_LIMIT) || 20, 60_000);

  const body = await readJson(req);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) throw new ApiError(400, "BAD_REQUEST", "Email and password are required");

  await rateLimit(`login:${ip}:${email}`, 10, 60_000);
  await checkLoginLockout(email);

  const user = await db.user.findUnique({
    where: { email },
    include: { organization: { select: { ipAllowlist: true } } },
  });
  const valid = await verifyPassword(user?.passwordHash ?? null, password);
  if (!user || !valid) {
    await recordLoginFailure(email);
    throw new ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password");
  }
  if (user.disabledAt) throw new ApiError(403, "ACCOUNT_DISABLED", "This account has been disabled");
  if (!isIpAllowed(ip, user.organization.ipAllowlist)) {
    throw new ApiError(403, "IP_NOT_ALLOWED", "Access denied from this IP address");
  }

  await clearLoginFailures(email);
  const { access, refresh } = await startSession(user);
  const res = ok({ user: { id: user.id, email: user.email, role: user.role, organizationId: user.organizationId } });
  setAuthCookies(res, access, refresh);
  return res;
});

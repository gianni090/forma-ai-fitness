import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

const port = 3101;
const secret = randomUUID();
const users = new Map();
const confirmCodes = new Map();
const unavailable = new Set();

function response(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function session(user) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = encode({ alg: "HS256", typ: "JWT" }) + "." + encode({
    sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600,
    aud: "authenticated", role: "authenticated", email: user.email,
  });
  const signature = createHmac("sha256", secret).update(unsigned).digest("base64url");
  return { access_token: unsigned + "." + signature, refresh_token: randomUUID(), expires_in: 3600, token_type: "bearer", user };
}

function authenticatedUser(req) {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  const [header, payload, signature] = token?.split(".") ?? [];
  if (!header || !payload || !signature) return;
  const expected = createHmac("sha256", secret).update(header + "." + payload).digest();
  const provided = Buffer.from(signature, "base64url");
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) return;
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
  if (claims.exp > Date.now() / 1000) return users.get(claims.email);
}

createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1:" + port);
  const path = url.pathname;
  try {
    if (path === "/health") return response(res, 200, { ok: true });
    if (path === "/fixture/confirm-code") {
      const email = url.searchParams.get("email");
      return response(res, 200, { code: confirmCodes.get(email) });
    }
    if (path === "/auth/v1/user") {
      const account = authenticatedUser(req);
      return account ? response(res, 200, account.user) : response(res, 401, { message: "Invalid token", code: "bad_jwt" });
    }
    if (path === "/auth/v1/logout" || path === "/auth/v1/recover") return response(res, 200, {});

    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};

    if (path === "/auth/v1/signup") {
      const user = { id: randomUUID(), email: body.email, aud: "authenticated", role: "authenticated", user_metadata: body.data, created_at: new Date().toISOString() };
      users.set(body.email, { user, password: body.password });
      confirmCodes.set(body.email, randomUUID());
      return response(res, 200, { user });
    }
    if (path === "/auth/v1/token") {
      if (url.searchParams.get("grant_type") === "pkce") {
        const match = [...confirmCodes].find(([, code]) => code === body.auth_code);
        if (!match || !body.code_verifier) return response(res, 400, { message: "Invalid confirmation" });
        confirmCodes.delete(match[0]);
        const { user } = users.get(match[0]);
        user.email_confirmed_at = new Date().toISOString();
        return response(res, 200, session(user));
      }
      const account = users.get(body.email);
      if (account?.password === body.password && account.user.email_confirmed_at) return response(res, 200, session(account.user));
      return response(res, 400, { message: "Invalid credentials", code: "invalid_credentials" });
    }
    if (path === "/api/chat") {
      const input = JSON.parse(body.messages.find(item => item.role === "user").content).questionnaire;
      if (input.limitations === "Тест отказа модели" && !unavailable.has(input.ageYears)) {
        unavailable.add(input.ageYears);
        return response(res, 503, { error: "Test model temporarily unavailable" });
      }
      const program = {
        title: "Персональная программа " + input.ageYears,
        summary: "Тестовая программа по сохранённой анкете.",
        safetyNote: "Подбирайте нагрузку с учётом ограничений.",
        days: Array.from({ length: input.daysPerWeek }, (_, index) => ({
          day: index + 1, title: "Силовая тренировка " + (index + 1), focus: "Всё тело",
          exercises: [{ name: "Приседания", muscleGroup: "Ноги", equipment: "Без оборудования", sets: 2, reps: "8", restSeconds: 60, metric: "reps", notes: "Плавное движение." }],
        })),
      };
      return response(res, 200, { message: { content: JSON.stringify(program) } });
    }
    response(res, 404, { message: "Unexpected fixture route" });
  } catch {
    response(res, 500, { message: "Invalid fixture request" });
  }
}).listen(port, "127.0.0.1");

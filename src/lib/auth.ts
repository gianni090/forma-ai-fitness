import { prisma, retryConnectionRead } from "./prisma";
import { ApiError } from "./errors";
import { createClient } from "./supabase/server";

async function getOrCreateUser(authId: string, name: string) {
  const where = { authId };
  const existing = await retryConnectionRead(() => prisma.user.findUnique({ where }));
  if (existing) return existing;

  // Keep the conflict update nonempty so Prisma can use a PostgreSQL upsert.
  return prisma.user.upsert({ where, update: { authId }, create: { authId, name } });
}

export async function requireIdentity() {
  if (process.env.AUTH_DEMO_MODE === "true" && process.env.NODE_ENV !== "production") {
    return { id: "demo-user", name: "Демо-пользователь" };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    throw new ApiError(401, "Войдите в аккаунт, чтобы продолжить.", "unauthorized");
  }

  const authUser = data.user;
  const name = typeof authUser.user_metadata.name === "string"
    ? authUser.user_metadata.name.slice(0, 60)
    : "Спортсмен";
  return { id: authUser.id, name };
}

export async function requireUser() {
  const identity = await requireIdentity();
  return getOrCreateUser(identity.id, identity.name);
}

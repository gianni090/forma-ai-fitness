import { prisma } from "./prisma";
import { ApiError } from "./errors";
import { cookies } from "next/headers";
import { createClient, demoEnabled, demoSignoutCookie } from "./supabase/server";
export async function requireUser() {
  if (demoEnabled()) {
    if (process.env.NODE_ENV !== "test" && (await cookies()).has(demoSignoutCookie))
      throw new ApiError(401, "Войдите в аккаунт или откройте деморежим.", "demo_signed_out");
    return prisma.user.upsert({ where: { authId: "demo-user" }, update: {}, create: { authId: "demo-user", name: "Демо-пользователь" } });
  }
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new ApiError(401, "Войдите в аккаунт, чтобы продолжить.", "unauthorized");
  const authUser = data.user;
  const profileName = authUser.user_metadata.name ?? authUser.user_metadata.full_name;
  const name = typeof profileName === "string" && profileName.trim() ? profileName.trim().slice(0, 60) : "Спортсмен";
  return prisma.user.upsert({ where: { authId: authUser.id }, update: {}, create: { authId: authUser.id, name } });
}

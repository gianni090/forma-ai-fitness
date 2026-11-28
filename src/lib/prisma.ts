import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function createPrismaClient() {
  const connectionString = process.env.DATABASE_URL;
  const params = connectionString ? new URL(connectionString).searchParams : undefined;
  const max = Number(params?.get("connection_limit") ?? "3");
  const adapter = new PrismaPg(
    { connectionString, max, connectionTimeoutMillis: 10_000 },
    { schema: params?.get("schema") ?? undefined },
  );

  return new PrismaClient({ adapter });
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

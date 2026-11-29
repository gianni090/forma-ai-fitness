import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function createPrismaClient() {
  const connectionString = process.env.DATABASE_URL;
  const params = connectionString ? new URL(connectionString).searchParams : undefined;
  const max = Number(params?.get("connection_limit") ?? "3");
  const adapter = new PrismaPg(
    { connectionString, max, connectionTimeoutMillis: 10_000, query_timeout: 10_000 },
    { schema: params?.get("schema") ?? undefined },
  );

  return new PrismaClient({ adapter });
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

export async function retryConnectionRead<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    const prismaError = error instanceof Prisma.PrismaClientKnownRequestError ? error : undefined;
    const prismaCode = prismaError?.code;
    const meta = prismaCode === "P2010" ? prismaError?.meta : undefined;
    const driver = meta?.driverAdapterError as { cause?: { kind?: string } } | undefined;
    const connectionKind = driver?.cause?.kind;
    const connectionMessage = error instanceof Error && [
      "timeout exceeded when trying to connect",
      "Connection terminated due to connection timeout",
      "Connection terminated unexpectedly",
      "Query read timeout",
    ].includes(error.message);
    if (prismaCode !== "P1017" && prismaCode !== "P1008" &&
        connectionKind !== "ConnectionClosed" && connectionKind !== "SocketTimeout" && !connectionMessage) throw error;
    return read();
  }
}

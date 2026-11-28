import type { Prisma } from "@prisma/client";
import type { GeneratedProgram } from "./ai";

export async function persistProgram(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  userId: string,
  program: GeneratedProgram,
  source: string,
) {
  const [created] = await db.$queryRaw<Array<{ id: string }>>`
    SELECT program_id AS id FROM public.forma_save_program(${userId}, ${JSON.stringify(program)}::jsonb, ${source})
  `;
  return created;
}

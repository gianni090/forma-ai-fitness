import type { Prisma } from "@prisma/client";
import type { GeneratedProgram } from "./ai";
import type { Program, Workout } from "./types";

export type SavedProgramRow = { id: string; createdAt: string; workouts: Workout[] };

export function savedProgramDto(created: SavedProgramRow, program: GeneratedProgram): Program {
  return {
    ...created,
    createdAt: new Date(created.createdAt).toISOString(),
    name: program.title,
    archivedAt: null,
    data: program,
  };
}

export async function persistProgram(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  userId: string,
  program: GeneratedProgram,
  source: string,
): Promise<Program> {
  const [created] = await db.$queryRaw<SavedProgramRow[]>`
    SELECT id, (created_at AT TIME ZONE 'UTC')::text AS "createdAt", workouts
    FROM public.forma_save_program_details(${userId}, ${JSON.stringify(program)}::jsonb, ${source})
  `;
  return savedProgramDto(created, program);
}

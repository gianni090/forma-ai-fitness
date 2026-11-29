import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { ApiError } from "./errors";
import { sessionDto } from "./workouts";

type Session = Parameters<typeof sessionDto>[0];
type SessionExercise = Session["exercises"][number];
type SessionSet = SessionExercise["sets"][number];
type Feedback = Session["feedback"][number];

export type StoredSession = Pick<Session, "id" | "userId" | "planWorkoutId" | "title" | "planWorkout"> & {
  startedAt: string;
  finishedAt: string | null;
  cancelledAt: string | null;
  exercises: Array<Omit<SessionExercise, "sets"> & {
    sets: Array<Omit<SessionSet, "completedAt" | "weight"> & { completedAt: string; weight: string }>;
  }>;
  feedback: Array<Omit<Feedback, "createdAt"> & { createdAt: string }>;
};

// Both callers use s for a workout session already scoped to the current user.
export const sessionJson = Prisma.sql`
to_jsonb(s) || jsonb_build_object(
  'startedAt', s."startedAt" AT TIME ZONE 'UTC',
  'finishedAt', s."finishedAt" AT TIME ZONE 'UTC',
  'cancelledAt', s."cancelledAt" AT TIME ZONE 'UTC',
  'planWorkout', (SELECT jsonb_build_object('title', w."title") FROM "PlanWorkout" AS w
          WHERE w."id" = s."planWorkoutId"),
  'exercises', COALESCE((
    SELECT jsonb_agg(to_jsonb(se) || jsonb_build_object(
      'exercise', to_jsonb(e),
      'sets', COALESCE((
        SELECT jsonb_agg(to_jsonb(l) || jsonb_build_object(
          'completedAt', l."completedAt" AT TIME ZONE 'UTC', 'weight', l."weight"::text
        ) ORDER BY l."completedAt")
        FROM "SetLog" AS l WHERE l."sessionExerciseId" = se."id"
      ), '[]'::jsonb)
    ) ORDER BY se."order")
    FROM "SessionExercise" AS se JOIN "Exercise" AS e ON e."id" = se."exerciseId"
    WHERE se."sessionId" = s."id"
  ), '[]'::jsonb),
  'feedback', COALESCE((
    SELECT jsonb_build_array(to_jsonb(f) || jsonb_build_object('createdAt', f."createdAt" AT TIME ZONE 'UTC'))
    FROM "Feedback" AS f WHERE f."sessionId" = s."id" LIMIT 1
  ), '[]'::jsonb)
)
`;

export function storedSessionDto(session: StoredSession) {
  return sessionDto({
    ...session,
    startedAt: new Date(session.startedAt),
    finishedAt: session.finishedAt ? new Date(session.finishedAt) : null,
    cancelledAt: session.cancelledAt ? new Date(session.cancelledAt) : null,
    exercises: session.exercises.map(({ sets, ...exercise }) => ({
      ...exercise,
      sets: sets.map(set => ({ ...set, completedAt: new Date(set.completedAt), weight: new Prisma.Decimal(set.weight) })),
    })),
    feedback: session.feedback.map(entry => ({ ...entry, createdAt: new Date(entry.createdAt) })),
  });
}

export async function readSessionHistory(authId: string, cursor: string | null) {
  const boundary = cursor ? Prisma.sql`AND (s."startedAt", s.id) < (SELECT "startedAt", id FROM anchor)` : Prisma.empty;
  const query = () => prisma.$queryRaw<Array<{ valid: boolean; sessions: StoredSession[] }>>`
    WITH owner AS (
      SELECT id FROM "User" WHERE "authId" = ${authId}
    ), anchor AS (
      SELECT "startedAt", id FROM "WorkoutSession" WHERE "userId" = (SELECT id FROM owner) AND id = ${cursor}
    ), page AS (
      SELECT s.* FROM "WorkoutSession" AS s
      WHERE s."userId" = (SELECT id FROM owner) ${boundary}
      ORDER BY s."startedAt" DESC, s.id DESC LIMIT 31
    )
    SELECT ${!cursor} OR EXISTS (SELECT 1 FROM anchor) AS valid,
           COALESCE(jsonb_agg(${sessionJson} ORDER BY s."startedAt" DESC, s.id DESC), '[]'::jsonb) AS sessions
    FROM page AS s
  `;
  const [page] = await retryClosedRead(query);
  if (!page.valid) throw new ApiError(400, "Некорректная страница истории.");
  return {
    sessions: page.sessions.slice(0, 30).map(storedSessionDto),
    nextCursor: page.sessions.length > 30 ? page.sessions[29].id : null,
  };
}

export async function retryClosedRead<T>(read: () => Promise<T>): Promise<T> {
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
    ].includes(error.message);
    if (prismaCode !== "P1017" && prismaCode !== "P1008" &&
        connectionKind !== "ConnectionClosed" && connectionKind !== "SocketTimeout" && !connectionMessage) throw error;
    return read();
  }
}

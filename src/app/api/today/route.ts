import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { workoutInclude, plannedWorkout } from "@/lib/workouts";
import { json, errorResponse } from "@/lib/errors";
import { currentWeekday } from "@/lib/fitness-profile";
export async function GET() {
  try {
    const user = await requireUser();
    if (!user.activeProgramId) return json({ workout: null });
    const workout = await prisma.planWorkout.findFirst({
      where: {
        programId: user.activeProgramId, program: { userId: user.id, archivedAt: null },
        OR: [{ weekday: currentWeekday(new Date(), user.timezone) }, { weekday: null }],
      },
      include: workoutInclude, orderBy: { dayOfWeek: "asc" },
    });
    return json({ workout: workout ? plannedWorkout(user, workout) : null });
  }
  catch (error) { return errorResponse(error); }
}


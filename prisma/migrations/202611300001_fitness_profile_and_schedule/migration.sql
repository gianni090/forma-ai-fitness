ALTER TABLE "User" ADD COLUMN "fitnessProfile" JSONB;

ALTER TABLE "PlanWorkout"
  ADD COLUMN "weekday" INTEGER CHECK ("weekday" BETWEEN 1 AND 7),
  ADD COLUMN "durationMinutes" INTEGER CHECK ("durationMinutes" BETWEEN 15 AND 180);

import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { readBody, assertSameOrigin, json, errorResponse, ApiError } from "@/lib/errors";

const schema = z.object({ action: z.enum(["activate", "archive", "restore", "rename"]), name: z.string().trim().min(2).max(80).optional() });

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const { id } = await context.params;
    const parsed = schema.safeParse(await readBody(request));
    if (!parsed.success) throw new ApiError(400, "Проверьте действие и название.");
    const { action, name } = parsed.data;
    if (action === "rename" && !name) throw new ApiError(400, "Введите название.");

    const [result] = await prisma.$queryRaw<Array<{
      decision: "ok" | "missing" | "archived"; name: string; archivedAt: string | null; activeProgramId: string | null;
    }>>`
      SELECT decision, name, archived_at AS "archivedAt", active_program_id AS "activeProgramId"
      FROM public.forma_change_program(${user.id}, ${id}, ${action}, ${name ?? null})
    `;
    if (result.decision === "missing") throw new ApiError(404, "Программа не найдена.");
    if (result.decision === "archived") throw new ApiError(400, "Сначала восстановите программу из архива.");
    return json({
      ok: true,
      program: { id, name: result.name, archivedAt: result.archivedAt ? new Date(result.archivedAt).toISOString() : null },
      activeProgramId: result.activeProgramId,
    });
  } catch (error) {
    return errorResponse(error, "PATCH /api/programs/[id]");
  }
}

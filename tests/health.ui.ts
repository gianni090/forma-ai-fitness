import { test, expect } from "@playwright/test";

test("chat sends with consent and refreshes the weekly plan", async ({ page }) => {
  const info = { consent: false, note: "", restricted: false, configured: true };
  const turns: { id: string; text: string; source: string; reply: string; failed: boolean }[] = [];
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/health-chat") {
      if (route.request().method() === "POST") {
        const { id, text, consent } = route.request().postDataJSON();
        expect(consent).toBe(true);
        Object.assign(info, { consent: true, restricted: true, note: "Пауза до уточнения допуска." });
        turns.push({ id, text, source: "chat", reply: "Уточните допуск у врача.", failed: false });
      }
      return route.fulfill({ json: { ...info, turns } });
    }
    if (path === "/api/sessions") return route.fulfill({ json: { sessions: [], nextCursor: null } });
    return route.fulfill({ json: {
      health: info, user: { name: "Тест", timezone: "UTC", weeklyGoal: 1, activeProgramId: "plan" },
      programs: [{ id: "plan", name: "Неделя", workouts: [
        { id: "w", weekday: 1, day: 1, title: "Пауза по здоровью", exercises: [], warmup: [] },
        { id: "w2", weekday: 3, day: 2, title: "Верх тела", exercises: [{ name: "Жим от груди в тренажёре" }],
          warmup: [{ title: "Подготовка к первому движению", minutes: 3, instructions: "Настройте тренажёр." }] },
      ] }],
      stats: { total: 0, weekCount: 0, monthCount: 0, weekVolume: 0, days: [] },
    } });
  });
  await page.goto("/#health");
  await page.getByLabel("Сообщение", { exact: true }).fill("Недавно был перелом");
  await expect(page.getByRole("button", { name: "Отправить", exact: true })).toBeDisabled();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Отправить", exact: true }).click();
  await expect(page.getByRole("log")).toContainText("Уточните допуск у врача.");
  await page.getByRole("link", { name: "Обзор" }).click();
  await expect(page.getByText("Пауза до уточнения допуска.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Начать тренировку · Понедельник" })).toBeDisabled();
  const warmup = page.getByText("Разминка", { exact: true });
  await expect(warmup).toHaveCount(1);
  await warmup.click();
  await expect(page.getByText("Настройте тренажёр.")).toBeVisible();
});

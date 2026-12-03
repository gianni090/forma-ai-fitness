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
  await page.getByRole("link", { name: "Главная" }).click();
  await expect(page.getByText("Пауза до уточнения допуска.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Начать тренировку · Понедельник" })).toBeDisabled();
  const warmup = page.getByText("Разминка", { exact: true });
  await expect(warmup).toHaveCount(1);
  await warmup.click();
  await expect(page.getByText("Настройте тренажёр.")).toBeVisible();
});

test("the profile saves and removes specific exercise exclusions", async ({ page }) => {
  const movement = "Приседания со штангой на спине";
  const submissions: string[][] = [];
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/profile") {
      submissions.push(route.request().postDataJSON().fitnessProfile.excludedExercises);
      return route.fulfill({ json: { ok: true } });
    }
    if (path === "/api/sessions") return route.fulfill({ json: { sessions: [], nextCursor: null } });
    return route.fulfill({ json: {
      user: { name: "Тест профиля", timezone: "Europe/Moscow", weeklyGoal: 3, activeProgramId: null },
      programs: [], stats: { total: 0, weekCount: 0, monthCount: 0, weekVolume: 0, days: [] },
    } });
  });
  await page.goto("/#profile");
  await page.getByLabel("Исключить упражнение").selectOption(movement);
  const remove = page.getByRole("button", { name: `Снять запрет: ${movement}` });
  await expect(remove).toBeVisible();
  await page.getByRole("button", { name: "Сохранить профиль", exact: true }).click();
  await expect.poll(() => submissions).toEqual([[movement]]);
  await expect(page.getByText("Профиль сохранён.", { exact: true })).toBeVisible();
  await remove.click();
  await page.getByRole("button", { name: "Сохранить профиль", exact: true }).click();
  await expect.poll(() => submissions).toEqual([[movement], []]);
});

test("the health intake submits an individual aerobic approval", async ({ page }) => {
  let approved: unknown;
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/profile") {
      approved = route.request().postDataJSON().fitnessProfile.healthIntake;
      return route.fulfill({ json: { ok: true } });
    }
    if (path === "/api/sessions") return route.fulfill({ json: { sessions: [], nextCursor: null } });
    return route.fulfill({ json: {
      user: { name: "Тест анкеты", timezone: "Europe/Moscow", weeklyGoal: 3, activeProgramId: null },
      programs: [], stats: { total: 0, weekCount: 0, monthCount: 0, weekVolume: 0, days: [] },
    } });
  });
  await page.goto("/#profile");
  await page.getByText("Анкета здоровья", { exact: true }).click();
  await page.getByLabel("Сердце, сосуды или давление", { exact: true }).check();
  await page.getByLabel("Диагнозы, подтверждённые врачом").fill("Гипертония");
  await page.getByLabel("Рекомендации врача").selectOption("restricted");
  await page.getByLabel("Внести разрешённую аэробную нагрузку").check();
  await page.getByLabel("Разрешённое движение").selectOption("Кардио на горизонтальном велотренажёре");
  await page.getByLabel("Предел времени за занятие, мин").fill("12");
  await page.getByLabel("Разрешённая интенсивность").selectOption("light");
  await page.getByLabel("Предел пульса из назначения, уд/мин").fill("105");
  await page.getByRole("group", { name: "Дни, разрешённые врачом" }).getByLabel("Пн").check();
  await page.getByRole("button", { name: "Сохранить профиль", exact: true }).click();
  await expect.poll(() => approved).toMatchObject({ diagnoses: "Гипертония", contexts: ["cardiac"], aerobic: { minutes: 12, weekdays: [1], pulseCap: 105 } });
});

test("a direct chat command updates Friday in the weekly calendar", async ({ page }) => {
  const info = { consent: false, note: "", restricted: false, configured: false };
  const turns: { id: string; text: string; source: string; reply: string; failed: boolean }[] = [];
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/health-chat") {
      if (route.request().method() === "POST") {
        const { id, text, consent } = route.request().postDataJSON();
        expect(consent).toBe(false);
        turns.push({ id, text, source: "chat", reply: "Расписание сохранено. Пятница: пресс и кор.", failed: false });
      }
      return route.fulfill({ json: { ...info, turns } });
    }
    if (path === "/api/sessions") return route.fulfill({ json: { sessions: [], nextCursor: null } });
    return route.fulfill({ json: {
      health: info, user: { name: "Тест", timezone: "UTC", weeklyGoal: 2, activeProgramId: "plan" },
      programs: [{ id: "plan", name: "Неделя", workouts: [
        { id: "w", weekday: 1, day: 1, title: "Грудь", exercises: [{ name: "Жим гантелей лёжа" }], warmup: [] },
        ...(turns.length ? [{ id: "fri", weekday: 5, day: 2, title: "Пресс и кор", exercises: Array(6).fill({ name: "Пресс" }), warmup: [] }] : []),
      ] }],
      stats: { total: 0, weekCount: 0, monthCount: 0, weekVolume: 0, days: [] },
    } });
  });
  await page.goto("/#health");
  await page.getByLabel("Сообщение", { exact: true }).fill("Добавь на пятницу 6 упражнений на пресс");
  await page.getByRole("button", { name: "Отправить", exact: true }).click();
  await page.getByRole("link", { name: "Открыть расписание", exact: true }).click();
  const friday = page.getByRole("listitem").filter({ hasText: "Пятница" });
  await expect(friday).toContainText("Пресс и кор");
  await expect(friday).toContainText("6 упр.");
});

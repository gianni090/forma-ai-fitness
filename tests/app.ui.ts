import { test, expect } from "@playwright/test";
test("all program days and the timed workout journal work on desktop and mobile", async ({ page }, info) => {
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  const exercises = [
    { id: "squat", name: "Приседания", muscleGroup: "Ноги", equipment: "Без оборудования", sets: 2, reps: "8–12", restSeconds: 60, metric: "reps", notes: "Комфортная амплитуда" },
    { id: "plank", name: "Планка", muscleGroup: "Кор", equipment: "Без оборудования", sets: 2, reps: "30", restSeconds: 60, metric: "seconds", notes: "Дышите свободно" },
    { id: "bench", name: "Жим штанги лёжа", muscleGroup: "Грудь", equipment: "Штанга", sets: 3, reps: "8–12", restSeconds: 120, metric: "reps", notes: "" },
  ];
  const workouts = Array.from({ length: 7 }, (_, i) => ({ id: `day-${i + 1}`, day: i + 1, title: `Тренировка ${i + 1}`, focus: "Всё тело", exercises }));
  const data = { user: { name: "Тестовый пользователь", weeklyGoal: 3, timezone: "Europe/Moscow", activeProgramId: "p1" }, programs: [{ id: "p1", name: "Тестовая программа", archivedAt: null, createdAt: new Date().toISOString(), workouts }], active: null as Record<string, unknown> | null, aiConfigured: true, demo: false, stats: { total: 0, weekCount: 0, monthCount: 0, weekVolume: 0, days: Array.from({ length: 7 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, "0")}`, count: 0, volume: 0 })) } };
  let session: Record<string, unknown> | null = null;
  let sets: Array<Record<string, unknown>> = [];
  await page.route("**/api/**", async route => {
    const req = route.request(); const path = new URL(req.url()).pathname;
    const body = req.method() === "GET" ? {} : req.postDataJSON();
    if (path === "/api/me") return route.fulfill({ json: {
      ...data,
      stats: { ...data.stats, muscleSets: [{ group: "Спина", count: 8 }] },
      weightReferences: { "Штанга:жим штанги лежа": { reps: 8, weight: 40 } },
    } });
    if (path === "/api/sessions" && req.method() === "GET") return route.fulfill({ json: { sessions: session ? [session] : [], nextCursor: null } });
    if (path === "/api/sessions" && req.method() === "POST") {
      const workout = workouts.find(item => item.id === body.planId)!;
      session = { id: "session-1", title: workout.title, planId: workout.id, startedAt: new Date().toISOString(), exercises, sets, feedback: null }; data.active = session;
      return route.fulfill({ json: { session } });
    }
    if (path.endsWith("/sets")) {
      expect(body.reps).toBe(0); expect(body.durationSeconds).toBe(45); expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/);
      sets = [...sets, { id: "set-1", name: "Планка", completedAt: new Date().toISOString(), ...body }];
      session!.sets = sets; return route.fulfill({ json: { session } });
    }
    if (path.endsWith("/finish")) { session!.finishedAt = new Date().toISOString(); data.active = null; data.stats.total = 1; data.stats.weekCount = 1; data.stats.monthCount = 1; return route.fulfill({ json: { session } }); }
    if (path === "/api/feedback") { expect(body.sessionId).toBe("session-1"); session!.feedback = body; return route.fulfill({ json: { feedback: body } }); }
    return route.fulfill({ status: 404, json: { error: "Unexpected test route " + path } });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Добрый день/ })).toBeVisible();
  await page.emulateMedia({ colorScheme: "light" });
  const theme = page.getByRole("button", { name: "Тёмная тема", exact: true });
  await theme.click();
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await page.reload();
  await expect(theme).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: info.outputPath("dark-theme.png"), fullPage: false });
  await theme.click();
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
  const muscleStats = page.getByRole("list", { name: "Подходы с понедельника" }).getByRole("listitem");
  await expect(muscleStats).toHaveCount(7);
  await expect(muscleStats.filter({ hasText: "Спина" })).toHaveText("Спина8");
  await page.screenshot({ path: info.outputPath("overview.png"), fullPage: true });
  await page.getByRole("link", { name: "Мои планы", exact: true }).click();
  await expect(page.getByText("ДЕНЬ 7", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const day = page.locator("details").filter({ hasText: "ДЕНЬ 7" });
  await day.locator(":scope > summary").click();
  await expect(day.getByText("Ориентир веса · 40 кг")).toBeVisible();
  await day.getByRole("button", { name: "Техника: Приседания" }).click();
  const guide = page.getByRole("dialog", { name: "Приседания" });
  await expect(guide).toBeVisible();
  await expect(guide.getByText(/Поставьте стопы устойчиво/)).toBeVisible();
  expect((await page.request.get("/exercise-icons.webp")).ok()).toBe(true);
  await page.screenshot({ path: info.outputPath("exercise-technique.png"), fullPage: false });
  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();
  await day.getByRole("button", { name: "Начать тренировку →" }).click();
  await expect(page.getByRole("heading", { name: "Записать подход" })).toBeVisible();
  await expect(page.getByText("Лёгкая резинка", { exact: true })).toBeVisible();
  await expect(page.getByText("Валик", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Техника: Планка" }).click();
  await expect(page.getByRole("dialog", { name: "Планка" })).toBeVisible();
  await page.getByRole("button", { name: "Закрыть технику" }).click();
  await page.getByRole("button", { name: /^Планка/ }).click();
  await page.getByLabel("Длительность, секунды").fill("45");
  await page.getByRole("button", { name: "+ Записать выполненный подход", exact: true }).click();
  await expect(page.getByText("45 сек", { exact: true })).toBeVisible();
  await expect(page.getByRole("timer")).toContainText("Отдых между подходами");
  await page.screenshot({ path: info.outputPath("active-workout.png"), fullPage: true });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Записать подход" })).toBeVisible();
  await expect(page.getByRole("timer")).toBeVisible();
  await page.getByRole("button", { name: "Завершить тренировку", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Ваш журнал" })).toBeVisible();
  await page.getByLabel("Комментарий", { exact: true }).fill("Хорошая тренировка");
  await page.getByRole("button", { name: "Сохранить оценку", exact: true }).click();
  await expect(page.getByText("Оценка сохранена и будет учтена при генерации программы.", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Упражнения", exact: true }).click();
  await page.getByRole("searchbox").fill("румынская тяга");
  await page.getByRole("button", { name: "Техника: Румынская тяга со штангой" }).click();
  await expect(page.getByRole("dialog", { name: "Румынская тяга со штангой" }).getByText(/Отводите таз назад/)).toBeVisible();
  expect((await page.request.get("/exercises-legs.webp")).ok()).toBe(true);
  expect((await page.request.get("/forma-mark.png")).ok()).toBe(true);
  await page.getByRole("button", { name: "Закрыть технику" }).click();
  await page.getByRole("searchbox").fill("");
  await page.getByRole("button", { name: "Кардио", exact: true }).click();
  await page.getByRole("button", { name: "Техника: Кардио на эллипсе" }).click();
  await expect(page.getByRole("dialog", { name: "Кардио на эллипсе" })).toBeVisible();
  expect((await page.request.get("/exercises-cardio.webp")).ok()).toBe(true);
  await page.getByRole("button", { name: "Закрыть технику" }).click();
  await page.getByRole("button", { name: "Разминка", exact: true }).click();
  await page.getByLabel("Вид разминки").selectOption("Валик");
  await expect(page.getByRole("button", { name: /^Техника: / })).toHaveCount(7);
  await page.getByRole("button", { name: "Техника: Прокатка широчайших валиком" }).click();
  await expect(page.getByRole("dialog", { name: "Прокатка широчайших валиком" })).toBeVisible();
  expect((await page.request.get("/exercises-mobility.webp")).ok()).toBe(true);
  expect(errors).toEqual([]);
});
test("signed-out users see login and can request password recovery", async ({ page }) => {
  await page.route("**/api/me", route => route.fulfill({ status: 401, json: { error: "Войдите", code: "unauthorized" } }));
  await page.route("**/api/auth", route => { expect(route.request().postDataJSON().mode).toBe("forgot"); return route.fulfill({ json: { message: "Если аккаунт существует, на почту отправлена ссылка восстановления." } }); });
  await page.goto("/?authError=1");
  await expect(page.getByText("Ссылка входа устарела или недействительна. Войдите в аккаунт или запросите новую ссылку восстановления.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Войти", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Забыли пароль?", exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill("test@example.com");
  await page.getByRole("button", { name: "Отправить ссылку", exact: true }).click();
  await expect(page.getByText("Если аккаунт существует, на почту отправлена ссылка восстановления.", { exact: true })).toBeVisible();
});

test("profile logout and the Google entry point use the account screen", async ({ page }) => {
  let signedIn = true;
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth") {
      const { mode } = route.request().postDataJSON();
      if (mode === "signout") { signedIn = false; return route.fulfill({ json: { ok: true } }); }
      expect(mode).toBe("google");
      return route.fulfill({ json: { url: "/google-login-test" } });
    }
    if (path === "/api/sessions") return route.fulfill({ json: { sessions: [], nextCursor: null } });
    if (!signedIn) return route.fulfill({ status: 401, json: { error: "Войдите", code: "unauthorized" } });
    return route.fulfill({ json: {
      user: { name: "Тест входа", timezone: "Europe/Moscow", weeklyGoal: 3, activeProgramId: null },
      programs: [], stats: { total: 0, weekCount: 0, monthCount: 0, weekVolume: 0, days: [] },
    } });
  });
  await page.route("**/google-login-test", route => route.fulfill({ body: "Google OAuth test redirect" }));
  await page.goto("/#profile");
  await expect(page.getByRole("link", { name: "Главная", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "AI-тренер" })).toHaveCount(0);
  await page.getByRole("button", { name: "Выйти из аккаунта", exact: true }).click();
  await expect(page.getByRole("button", { name: "Создать аккаунт", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Войти через Google", exact: true }).click();
  await expect(page).toHaveURL(/google-login-test/);
});

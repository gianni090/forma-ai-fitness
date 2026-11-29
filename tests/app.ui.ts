import { test, expect } from "@playwright/test";
test("all program days and the timed workout journal work on desktop and mobile", async ({ page }, info) => {
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  const exercises = [{ id: "squat", name: "Приседания", muscleGroup: "Ноги", equipment: "Без оборудования", sets: 2, reps: "8–12", restSeconds: 60, metric: "reps", notes: "Комфортная амплитуда" }, { id: "plank", name: "Планка", muscleGroup: "Кор", equipment: "Без оборудования", sets: 2, reps: "30", restSeconds: 60, metric: "seconds", notes: "Дышите свободно" }];
  const workouts = Array.from({ length: 7 }, (_, i) => ({ id: `day-${i + 1}`, day: i + 1, title: `Тренировка ${i + 1}`, focus: "Всё тело", exercises }));
  const data = { user: { name: "Тестовый пользователь", weeklyGoal: 3, timezone: "Europe/Moscow", activeProgramId: "p1", onboardingRequired: false, questionnaire: null }, programs: [{ id: "p1", name: "Тестовая программа", archivedAt: null, createdAt: new Date().toISOString(), workouts }], active: null as Record<string, unknown> | null, aiConfigured: true, demo: false, stats: { total: 0, weekCount: 0, monthCount: 0, weekVolume: 0, days: Array.from({ length: 7 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, "0")}`, count: 0, volume: 0 })) } };
  let session: Record<string, unknown> | null = null;
  let workoutReads = 0;
  let historyReads = 0;
  let sets: Array<Record<string, unknown>> = [];
  await page.route("**/api/**", async route => {
    const req = route.request(); const path = new URL(req.url()).pathname;
    const body = req.method() === "GET" ? {} : req.postDataJSON();
    if (path === "/api/me") return route.fulfill({ json: {
      ...data,
      programs: data.programs.map(program => ({
        ...program,
        workouts: program.workouts.map(workout => ({ ...workout, exerciseCount: workout.exercises.length, exercises: [] })),
      })),
    } });
    if (path === "/api/workouts/day-7") {
      workoutReads++;
      return route.fulfill({ json: { workout: workouts[6] } });
    }
    if (path === "/api/sessions" && req.method() === "GET") {
      if (++historyReads === 1) return route.fulfill({ status: 503, json: { error: "Unavailable" } });
      return route.fulfill({ json: { sessions: session ? [session] : [], nextCursor: null } });
    }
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
  await page.screenshot({ path: info.outputPath("overview.png"), fullPage: true });
  expect(historyReads).toBe(0);
  await page.getByRole("link", { name: "История", exact: true }).click();
  await expect(page.getByText("Не удалось загрузить историю тренировок.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Обзор", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Попробовать снова" }).click();
  await expect(page.getByText("Тренировок пока нет.", { exact: false })).toBeVisible();
  await page.getByRole("link", { name: "Мои планы", exact: true }).click();
  await page.getByRole("link", { name: "История", exact: true }).click();
  await expect(page.getByText("Тренировок пока нет.", { exact: false })).toBeVisible();
  expect(historyReads).toBe(2);
  await page.getByRole("link", { name: "Мои планы", exact: true }).click();
  await expect(page.getByText("ДЕНЬ 7", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const day = page.locator("details").filter({ hasText: "ДЕНЬ 7" });
  expect(workoutReads).toBe(0);
  await day.locator("summary").click();
  await expect(day.getByText("Приседания", { exact: true })).toBeVisible();
  expect(workoutReads).toBe(1);
  await day.getByRole("button", { name: "Начать тренировку →" }).click();
  await expect(page.getByRole("heading", { name: "Записать подход" })).toBeVisible();
  await page.getByRole("button", { name: /Планка/ }).click();
  await page.getByLabel("Длительность, секунды").fill("45");
  await page.getByRole("button", { name: "+ Записать выполненный подход", exact: true }).click();
  await expect(page.getByText("45 сек", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Записать подход" })).toBeVisible();
  await page.getByRole("button", { name: "Завершить тренировку", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Ваш журнал" })).toBeVisible();
  await page.getByLabel("Комментарий", { exact: true }).fill("Хорошая тренировка");
  await page.getByRole("button", { name: "Сохранить оценку", exact: true }).click();
  await expect(page.getByText("Оценка сохранена и будет учтена при генерации программы.", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
test("signed-out users see login and can request password recovery", async ({ page }) => {
  await page.route("**/api/me?view=summary", route => route.fulfill({ status: 401, json: { error: "Войдите", code: "unauthorized" } }));
  await page.route("**/api/auth", route => { expect(route.request().postDataJSON().mode).toBe("forgot"); return route.fulfill({ json: { message: "Если аккаунт существует, на почту отправлена ссылка восстановления." } }); });
  await page.goto("/?authError=1");
  await expect(page.getByText("Ссылка входа устарела или недействительна. Войдите в аккаунт или запросите новую ссылку восстановления.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Войти", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Забыли пароль?", exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill("test@example.com");
  await page.getByRole("button", { name: "Отправить ссылку", exact: true }).click();
  await expect(page.getByText("Если аккаунт существует, на почту отправлена ссылка восстановления.", { exact: true })).toBeVisible();
});

test("registration opens the questionnaire at first login and answers can be edited after reload", async ({ page }) => {
  let signedIn = false;
  let questionnaire: Record<string, unknown> | null = null;
  await page.route("**/api/auth", route => {
    const { mode } = route.request().postDataJSON();
    if (mode === "signup") return route.fulfill({ json: { ok: false, message: "Проверьте почту и подтвердите регистрацию." } });
    expect(mode).toBe("signin");
    signedIn = true;
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/me?view=summary", route => {
    if (!signedIn) return route.fulfill({ status: 401, json: { error: "Войдите", code: "unauthorized" } });
    return route.fulfill({ json: {
      user: { name: "Спортсмен", weeklyGoal: 3, timezone: "Europe/Moscow", activeProgramId: null, onboardingRequired: questionnaire === null, questionnaire },
      programs: [], active: null, aiConfigured: true, demo: false,
      stats: { total: 0, weekCount: 0, monthCount: 0, weekVolume: 0, days: [] },
    } });
  });
  await page.route("**/api/profile/questionnaire", route => {
    expect(route.request().method()).toBe("PUT");
    questionnaire = route.request().postDataJSON();
    return route.fulfill({ json: { questionnaire } });
  });
  await page.goto("/#ai");
  await expect(page.getByRole("heading", { name: "Создайте аккаунт" })).toBeVisible();
  await page.getByLabel("Имя", { exact: true }).fill("Спортсмен");
  await page.getByLabel("Email", { exact: true }).fill("test@example.com");
  await page.getByLabel("Пароль", { exact: true }).fill("local-test-password");
  await page.getByRole("button", { name: "Зарегистрироваться", exact: true }).click();
  await expect(page.getByText("Проверьте почту и подтвердите регистрацию.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Анкета тренировок" })).toHaveCount(0);
  await page.getByRole("button", { name: "Уже есть аккаунт", exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill("test@example.com");
  await page.getByLabel("Пароль", { exact: true }).fill("local-test-password");
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Анкета тренировок" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toHaveCount(0);
  await page.getByLabel("Возраст").fill("25");
  await page.getByRole("combobox", { name: "Текущая физическая активность", exact: true }).selectOption("low");
  await page.getByRole("combobox", { name: "Цель", exact: true }).selectOption("health");
  await page.getByRole("combobox", { name: "Опыт тренировок", exact: true }).selectOption("beginner");
  await page.getByLabel("Тренировок в неделю").fill("2");
  await page.getByLabel("Минут на тренировку").fill("30");
  await page.getByRole("button", { name: "Без оборудования", exact: true }).click();
  await page.getByRole("combobox", { name: "Есть ли ограничения для тренировок?", exact: true }).selectOption("specified");
  await page.getByLabel("Какие движения или нагрузки исключить?").fill("Без прыжков");
  await page.getByRole("button", { name: "Сохранить анкету" }).click();
  await expect(page.getByRole("heading", { name: "Персональная программа" })).toBeVisible();
  expect(questionnaire).toMatchObject({ ageYears: 25, activity: "low", limitations: "Без прыжков" });

  await page.reload();
  await page.getByRole("link", { name: "Профиль", exact: true }).click();
  await page.getByRole("button", { name: "Изменить анкету тренировок" }).click();
  await expect(page.getByLabel("Возраст")).toHaveValue("25");
  await expect(page.getByLabel("Какие движения или нагрузки исключить?")).toHaveValue("Без прыжков");
  await page.getByRole("combobox", { name: "Есть ли ограничения для тренировок?", exact: true }).selectOption("none");
  await page.getByRole("button", { name: "Сохранить анкету" }).click();
  await expect(page.getByRole("heading", { name: "Персональная программа" })).toBeVisible();
  expect(questionnaire).toMatchObject({ limitationStatus: "none", limitations: "" });
});

test("a saved starter program appears immediately with its workouts", async ({ page }) => {
  let dashboardReads = 0;
  await page.route("**/api/me?view=summary", route => {
    if (++dashboardReads > 1) return route.fulfill({ status: 503, json: { error: "Dashboard temporarily unavailable" } });
    return route.fulfill({ json: {
      user: { name: "Спортсмен", weeklyGoal: 3, timezone: "Europe/Moscow", activeProgramId: null, onboardingRequired: false, questionnaire: null },
      programs: [], active: null, aiConfigured: false, demo: false,
      stats: { total: 0, weekCount: 0, monthCount: 0, weekVolume: 0, days: [] },
    } });
  });
  const title = "Мой тестовый план";
  await page.route("**/api/programs", route => {
    expect(route.request().postDataJSON()).toEqual({ name: title });
    return route.fulfill({ status: 201, json: {
      programId: "saved-plan",
      savedProgram: { id: "saved-plan", name: title, archivedAt: null, createdAt: new Date().toISOString(),
        workouts: [{ id: "saved-workout", day: 1, title: "Всё тело", focus: "Подготовка", exercises: [] }] },
    } });
  });
  await page.goto("/#plans");
  await page.getByLabel("Название стартового плана").fill(title);
  await page.getByRole("button", { name: "Создать шаблон" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.getByText("АКТИВНАЯ ПРОГРАММА")).toBeVisible();
  await expect(page.getByText("Всё тело")).toBeVisible();
  expect(dashboardReads).toBe(1);
});

test("a stalled dashboard shows a retry button and can recover without a reload", async ({ page }) => {
  await page.addInitScript(() => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = ms => timeout(ms === 22_000 ? 300 : ms);
  });
  let attempts = 0;
  await page.route("**/api/me?view=summary", async route => {
    if (++attempts === 1) {
      // Leave the first response pending until after the browser deadline.
      await new Promise(resolve => setTimeout(resolve, 650));
      await route.abort().catch(() => {});
      return;
    }
    await route.fulfill({ json: {
      user: { name: "Спортсмен", weeklyGoal: 3, timezone: "Europe/Moscow", activeProgramId: null, onboardingRequired: false, questionnaire: null },
      programs: [], active: null, aiConfigured: false, demo: false,
      stats: { total: 0, weekCount: 0, monthCount: 0, weekVolume: 0, days: [] },
    } });
  });

  await page.goto("/");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Сервер долго не отвечает. Попробуйте снова.");
  await page.getByRole("button", { name: "Попробовать снова" }).click();
  await expect(page.getByRole("heading", { name: "Добрый день, Спортсмен" })).toBeVisible();
  expect(attempts).toBe(2);
});

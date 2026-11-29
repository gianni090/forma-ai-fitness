import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const services = "http://127.0.0.1:3101";
const password = "local-test-password";
const starter = "Моя тестовая программа";

async function signUp(page: Page, email: string, name: string) {
  await expect(page.getByRole("heading", { name: "Создайте аккаунт" })).toBeVisible();
  await page.getByLabel("Имя", { exact: true }).fill(name);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Зарегистрироваться", exact: true }).click();
  await expect(page.getByText("Проверьте почту и подтвердите регистрацию.")).toBeVisible();
  const response = await page.request.get(services + "/fixture/confirm-code", { params: { email } });
  const { code } = await response.json();
  expect(code).toBeTruthy();
  await page.goto("/auth/callback?code=" + encodeURIComponent(code));
  await expect(page.getByRole("heading", { name: "Анкета тренировок" })).toBeVisible();
}

async function fillQuestionnaire(page: Page, age: string, limitation: string) {
  await page.getByLabel("Возраст").fill(age);
  await page.getByRole("combobox", { name: "Текущая физическая активность" }).selectOption("occasional");
  await page.getByRole("combobox", { name: "Цель", exact: true }).selectOption("health");
  await page.getByRole("combobox", { name: "Опыт тренировок" }).selectOption("beginner");
  await page.getByLabel("Тренировок в неделю").fill("2");
  await page.getByLabel("Минут на тренировку").fill("30");
  await page.getByRole("button", { name: "Без оборудования", exact: true }).click();
  await page.getByRole("combobox", { name: "Есть ли ограничения для тренировок?" }).selectOption("specified");
  await page.getByLabel("Какие движения или нагрузки исключить?").fill(limitation);
  await page.getByRole("button", { name: "Сохранить анкету" }).click();
}

test("registration, saved plans, archive, workouts and AI are connected to the real app database", async ({ page, browser }, testInfo) => {
  const email = randomUUID() + "@example.com";
  const age = testInfo.project.name === "desktop" ? "25" : "26";
  const aiTitle = "Персональная программа " + age;
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const link = (name: string) => page.getByRole("link", { name, exact: true });
  const button = (name: string) => page.getByRole("button", { name, exact: true });

  await page.goto("/");
  await signUp(page, email, "Кирилл");
  await fillQuestionnaire(page, age, "Тест отказа модели");
  await expect(page.getByRole("heading", { name: "Добрый день, Кирилл" })).toBeVisible();

  await link("Мои планы").click();
  await page.getByLabel("Название стартового плана").fill(starter);
  await button("Создать шаблон").click();
  const card = page.locator("section").filter({ has: page.getByRole("heading", { name: starter, exact: true }) }).last();
  await expect(card.getByRole("heading", { name: starter })).toBeVisible();

  await card.getByRole("button", { name: "В архив", exact: true }).click();
  await expect(page.getByRole("heading", { name: starter })).toHaveCount(0);
  await button("Архив").click();
  await expect(page.getByRole("heading", { name: starter })).toBeVisible();
  await page.reload();
  await button("Архив").click();
  await expect(page.getByRole("heading", { name: starter })).toBeVisible();
  await button("Восстановить").click();
  await expect(page.getByRole("heading", { name: starter })).toHaveCount(0);
  await button("Активные планы").click();
  await card.getByRole("button", { name: "Выбрать активной" }).click();
  await expect(card.getByText("АКТИВНАЯ ПРОГРАММА")).toBeVisible();

  await card.locator("summary").filter({ hasText: "ДЕНЬ 1" }).click();
  await expect(card.getByText("Приседания с собственным весом")).toBeVisible();
  await card.getByRole("button", { name: "Изменить упражнения" }).click();
  await page.getByLabel("Название", { exact: true }).first().fill("Тренировка для проверки");
  await button("Сохранить изменения").click();
  await expect(card.getByText("Тренировка для проверки")).toBeVisible();
  await card.locator("summary").filter({ hasText: "ДЕНЬ 1" }).click();
  await card.getByRole("button", { name: "Начать тренировку →" }).click();

  await page.getByLabel("Повторы", { exact: true }).fill("8");
  await button("+ Записать выполненный подход").click();
  await expect(page.getByText("8 повт. × 0 кг")).toBeVisible();
  await button("Изменить").click();
  await page.getByLabel("Повторы", { exact: true }).fill("10");
  await button("Сохранить исправление").click();
  await expect(page.getByText("10 повт. × 0 кг")).toBeVisible();
  await button("Убрать").click();
  await expect(page.getByText("10 повт. × 0 кг")).toHaveCount(0);
  await page.getByLabel("Повторы", { exact: true }).fill("9");
  await button("+ Записать выполненный подход").click();
  await expect(page.getByText("9 повт. × 0 кг")).toBeVisible();
  await button("Завершить тренировку").click();
  await expect(page.getByRole("heading", { name: "Ваш журнал" })).toBeVisible();
  await page.getByLabel("Комментарий").fill("Умеренная нагрузка");
  await button("Сохранить оценку").click();
  await expect(page.getByText("Оценка сохранена", { exact: false })).toBeVisible();
  await page.reload();
  await page.locator("summary").filter({ hasText: "Тренировка для проверки" }).click();
  await expect(page.getByText("Приседания с собственным весом: 9 × 0 кг")).toBeVisible();
  await expect(page.getByText("Умеренная нагрузка", { exact: false })).toBeVisible();

  await link("AI-тренер").click();
  await button("Создать и сохранить программу →").click();
  await expect(page.getByText("AI временно недоступен. Повторите позже.")).toBeVisible();
  await button("Создать и сохранить программу →").click();
  await expect(page.getByRole("heading", { name: aiTitle })).toBeVisible();
  await expect(page).toHaveURL(/#plans$/);
  await page.reload();
  await expect(page.getByRole("heading", { name: aiTitle })).toBeVisible();
  await expect(page.getByText("Силовая тренировка 2", { exact: true })).toBeVisible();

  await link("Профиль").click();
  await button("Выйти из аккаунта").click();
  await expect(page.getByRole("heading", { name: "Создайте аккаунт" })).toBeVisible();
  await button("Уже есть аккаунт").click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  await button("Войти").click();
  await expect(link("Мои планы")).toBeVisible();
  await link("Мои планы").click();
  await expect(page.getByRole("heading", { name: aiTitle })).toBeVisible();
  expect(errors).toEqual([]);

  const newContext = await browser.newContext();
  try {
    const visitor = await newContext.newPage();
    await visitor.goto("http://127.0.0.1:3100/#plans");
    await expect(visitor.getByRole("heading", { name: "Создайте аккаунт" })).toBeVisible();
    await expect(visitor.getByRole("heading", { name: aiTitle })).toHaveCount(0);
    await signUp(visitor, randomUUID() + "@example.com", "Новый пользователь");
    await fillQuestionnaire(visitor, "30", "Без прыжков");
    await visitor.getByRole("link", { name: "Мои планы", exact: true }).click();
    await expect(visitor.getByText("Программ пока нет.", { exact: false })).toBeVisible();
    await expect(visitor.getByRole("heading", { name: aiTitle })).toHaveCount(0);
  } finally {
    await newContext.close();
  }
});

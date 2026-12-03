import { z } from "zod";
import { muscleGroups } from "./muscle-groups";

const aliases = [/понедельник|(?<!\p{L})пн(?!\p{L})/giu, /вторник|(?<!\p{L})вт(?!\p{L})/giu, /сред[ауые]|(?<!\p{L})ср(?!\p{L})/giu, /четверг|(?<!\p{L})чт(?!\p{L})/giu, /пятниц[ауые]|(?<!\p{L})пт(?!\p{L})/giu, /суббот[ауые]|(?<!\p{L})сб(?!\p{L})/giu, /воскресень[ея]|(?<!\p{L})вс(?!\p{L})/giu];
const groupAliases = [/ног[аиу]|бедр|ягодиц/iu, /грудь|грудн/iu, /бицепс/iu, /трицепс/iu, /пресс|(?<!\p{L})кор(?!\p{L})/iu, /спин/iu, /плеч|дельт/iu];
const editVerb = /^(?:пожалуйста[, ]+|можешь\s+|можно\s+|хочу,? чтобы ты\s+)*(добав\p{L}*|перенес\p{L}*|перенёс\p{L}*|замен\p{L}*|измени\p{L}*|убер\p{L}*|удал\p{L}*|постав\p{L}*)\s/iu;
export function scheduleIntent(text: string) {
  const command = editVerb.exec(text);
  if (!command) return;
  const days = aliases.flatMap((pattern, index) => [...text.matchAll(pattern)].map(match => ({ day: index + 1, index: match.index })))
    .sort((a, b) => a.index - b.index).map(match => match.day);
  const result = command[1].toLowerCase();
  const operation = /^перен/.test(result) ? "move" : /^(?:добав|постав)/.test(result) ? "add" : "update";
  return { operation, days: [...new Set(days)] };
}
export const scheduleEditSchema = z.object({
  operation: z.enum(["none", "add", "update", "move"]),
  day: z.number().int().min(0).max(7),
  toDay: z.number().int().min(0).max(7),
  names: z.array(z.string().max(100)).max(12), removeNames: z.array(z.string().max(100)).max(12),
});
export type ScheduleEdit = z.infer<typeof scheduleEditSchema>;
export function explicitScheduleEdit(text: string, intent: NonNullable<ReturnType<typeof scheduleIntent>>) {
  const empty = { names: [], removeNames: [], toDay: 0 };
  if (intent.operation === "move" && intent.days.length === 2)
    return { ...empty, operation: "move" as const, day: intent.days[0], toDay: intent.days[1] };
  if (intent.operation !== "add" || intent.days.length !== 1) return;
  const group = muscleGroups[groupAliases.findIndex(pattern => pattern.test(text))];
  if (!group || !/упражнен|трениров|заняти/iu.test(text)) return;
  const count = Number(/(\d{1,2})\s+упражнен/iu.exec(text)?.[1] ?? 4);
  return { ...empty, operation: "add" as const, day: intent.days[0], group, count };
}
export function localScheduleEdit(text: string) {
  const intent = scheduleIntent(text);
  if (!intent || reportsHealthChange(text)) return;
  return explicitScheduleEdit(text, intent);
}
export function reportsHealthChange(text: string) {
  return /болит|болят|боль|травм|перелом|давит в груди|не могу дышать|операци|температур|врач|давлени|сердц/iu.test(text);
}
export function mentionsMovement(text: string, name: string) {
  const normalized = (value: string) => value.toLocaleLowerCase("ru").replaceAll("ё", "е");
  return normalized(text).includes(normalized(name))
    || /[ая]$/u.test(name) && new RegExp(`(?:^|[^\\p{L}])${normalized(name).slice(0, -1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[уюыи](?!\\p{L})`, "u").test(normalized(text));
}
export function schedulePreferences(text: string) {
  const minutes = /(?:до|не более|максимум)\s+(\d{1,3})\s*мин/iu.exec(text)?.[1];
  const maxMinutes = minutes ? Number(minutes) : /(?:не более|до|максимум)\s+часа?|\b60\s*мин/iu.test(text) ? 60 : undefined;
  return { maxMinutes, skipCardio: /без кардио|не надо кардио|кардио не (?:добав|нуж)/iu.test(text), bodyWeight: /собственн\p{L}*\s+вес|без оборудован/iu.test(text) };
}

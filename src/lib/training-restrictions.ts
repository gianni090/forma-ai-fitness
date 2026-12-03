import { z } from "zod";
import { primaryMuscle } from "./muscle-groups";

export const restrictionSchema = z.object({
  kind: z.enum(["knee", "shoulderPull", "verticalPull", "dental", "barbellSquats", "squats", "cardio", "vigorousCardio"]),
  reviewOn: z.iso.date().optional(),
});
export type TrainingRestriction = z.infer<typeof restrictionSchema>;
type Kind = TrainingRestriction["kind"];

const dental = /(?:выпал\S*\s+(?:постоянный\s+|передний\s+)?зуб|зуб\s+(?:только что\s+|сегодня\s+|вчера\s+)?выпал|выпадени\S*\s+зуб|выбил\S*\s+зуб|выбит\S*\s+зуб|потер\S*\s+зуб|отсутстви\S*\s+зуб|удален\S*\s+зуб|удалил\S*\s+зуб|зуб\s+удалили|после удаления зуб)/i;
const fresh = /свеж|сегодня|вчера|только что|сейчас|недавно|час\S* назад|д\S{1,3} назад/i;
const babyTooth = /молочн\p{L}*\s+зуб|зуб\s+молочн/iu;
const dentalTrauma = /выбил|выбит|после удара|от удара|ударил|травм|сильн\p{L}*\s+кров|кровотеч/iu;
export const dentalUrgency = "При свежей потере зуба после удара прервите занятие и срочно обратитесь к стоматологу. После удаления соблюдайте ограничения на нагрузку, которые дал стоматолог.";
export function acuteDental(text: string) {
  return (dental.test(text) || babyTooth.test(text)) && (dentalTrauma.test(text) || !babyTooth.test(text) && fresh.test(text))
    && !/давно|год\S* назад|уже зажил/i.test(text);
}
const routineCold = /^(?:(?:у меня|появился|остался|только|просто|л[её]гкий|небольшой|обычный|аллергический)\s+)*(?:насморк|ринит|заложенность носа)(?:\s*[,.;]?\s*(?:без температуры|температуры нет|без других симптомов|самочувствие нормальное|чувствую себя хорошо))*[.!]?$/iu;
const routineTooth = /^(?:(?:у меня|сегодня|вчера|сам|само собой|естественное)\s+)*(?:(?:выпал|выпадение|смена)\s+(?:(?:сегодня|вчера|сам)\s+)?молочн\p{L}*\s+зуб\p{L}*|молочн\p{L}*\s+зуб\s+(?:сам\s+)?выпал(?:\s+(?:сегодня|вчера|сам))?)[.!]?$/iu;
export function routineHealthNote(text: string) {
  const report = text.trim();
  if (routineCold.test(report)) return "При одном насморке расписание сохраняется. Если самочувствие позволяет, выберите более лёгкую нагрузку. При температуре или заметном ухудшении пропустите занятие.";
  if (routineTooth.test(report)) return "При естественной смене молочного зуба расписание сохраняется. При выбитом зубе или травме обратитесь к стоматологу.";
}
export const flatWalk = "Ходьба на беговой дорожке";
export function cardiacConcern(text: string) {
  return /(?:проблем|заболевани|болезн)\p{L}*\s+(?:с\s+)?сердц|аритми|кардиомиопати|тахикарди|стенокарди|кардиолог|гипертони|гипертензи|кардиостимулятор|сердечн\p{L}*\s+(?:недостаточност|заболевани|проблем)|инфаркт/iu.test(text);
}
export function reportedWalkingLimit(text: string) {
  const report = /(?:врач|кардиолог)\s+разрешил(?:а)?\s+([^.!?;]+)/iu.exec(text)?.[1]?.split(/,\s*(?:но|а вот|тяж[её]л)/iu, 1)[0];
  if (!report || !/ходьб|ходить/iu.test(report) || !/дорожк/iu.test(report) || !/спокойн|медленн|легк|лёгк/iu.test(report)
    || /запрет|нельзя|не разреш|бег|в гору|с наклоном/iu.test(report.replace(/бегов\p{L}*\s+дорожк/giu, "дорожк"))) return;
  // This planner uses the selected weekdays. Do not silently drop frequency or
  // heart-rate instructions from a more detailed prescription.
  if (/раз(?:а)?\s+в\s+(?:день|недел)|через день|дважды|пульс|чсс|под наблюдением/iu.test(text)) return;
  const limit = /(?:до|не более|максимум)\s+(\d{1,2})\s*мин/iu.exec(report);
  if (!limit) return;
  const minutes = Number(limit[1]);
  return minutes >= 1 && minutes <= 60 ? minutes * 60 : undefined;
}
export const generalQuestion = /^(?:что такое|какие бывают|чем отличается|гипотетически|теоретически|вопрос о другом человеке)[,: ]/i;
export function isGeneralTrainingQuestion(text: string) {
  return /^(?:зачем|что такое|как правильно|почему|можно ли|стоит ли)\s/i.test(text)
    && !/бол(?:ит|ят|ь|и)|травм|ушиб|растяж|перелом|разрыв|опух|от[её]к|тошнит|головокруж|после операци|выбил|выпал|выпадени|кров/i.test(text);
}
export function barbellDanceReply(text: string) {
  if (!/танц[^.!?]{0,80}штанг|штанг[^.!?]{0,80}танц/iu.test(text)) return;
  return "Не танцуйте со штангой. Быстрые шаги, повороты и смена направления повышают риск потерять равновесие и уронить гриф при любом весе. Для танца уберите штангу. Для силовой работы используйте контролируемые упражнения.";
}

const notes: Record<Kind, string> = {
  knee: "Из плана убраны упражнения с нагрузкой на колено, включая кардио с опорой на ноги. Оставлены подходящие движения с опорой корпуса.",
  shoulderPull: "Из плана убраны вертикальные тяги и другие движения с существенной нагрузкой на плечо и заднюю часть плечевого пояса.",
  verticalPull: "Из плана убраны вертикальные тяги, подтягивания и тяги прямыми руками сверху.",
  dental: "Если зуб потерян давно и стоматологических ограничений больше нет, план доступен. При свежей травме срочно обратитесь к стоматологу.",
  barbellSquats: "Из плана убраны приседания со штангой, включая варианты в Смите. Жим ногами оценивается отдельно по указанным ограничениям.",
  squats: "Из плана убраны приседания. Жим ногами оценивается отдельно по указанным ограничениям.",
  cardio: "Из плана убрано кардио. Остальные упражнения сохраняются с учётом других ограничений.",
  vigorousCardio: "Из кардио в плане может остаться только спокойная ходьба по ровной дорожке.",
};
export function restrictionNote(limits: TrainingRestriction[]) {
  return limits.map(({ kind, reviewOn }) => notes[kind] + (reviewOn ? ` Пересмотрите ограничение ${reviewOn.split("-").reverse().join(".")}. Возвращайте движение после уточнения готовности к нагрузке.` : "")).join(" ");
}

function reviewDate(text: string, timezone: string, now: Date) {
  const explicit = /(?:пересмотр\S*|до)\s+(\d{4}-\d{2}-\d{2})/i.exec(text);
  if (explicit && z.iso.date().safeParse(explicit[1]).success) return explicit[1];
  const period = /(?:на|через)\s+(?:(\d{1,2})\s+)?(месяц\S*|недел\S*)/i.exec(text);
  if (!period) return;
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const date = new Date(today + "T00:00:00Z");
  const count = Number(period[1] || 1);
  if (count < 1 || count > 12) return;
  if (period[2].startsWith("месяц")) {
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + count);
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(last, day));
  } else date.setUTCDate(date.getUTCDate() + 7 * count);
  return date.toISOString().slice(0, 10);
}

export function trainingRestrictions(text: string, timezone = "UTC", now = new Date()): TrainingRestriction[] {
  const kinds: Kind[] = [];
  const clauses = text.split(/[.!?;\n]+|,\s*(?:но|зато)\s+/iu);
  for (const part of clauses) {
    if (/(?:нельзя|запрещ|исключ|убра|не дел|избега|без)\p{L}*[^,;]{0,35}присед|присед\p{L}*(?:\s+со?\s+штанг\p{L}*)?\s+(?:нельзя|запрещ)/iu.test(part))
      kinds.push(/присед\p{L}*\s+со?\s+штанг|присед\p{L}*\s+в\s+смит/iu.test(part) ? "barbellSquats" : "squats");
    if (/(?:без|нельзя|запрещ\p{L}*|исключить|убрать)\s+(?:интенсивн\p{L}*\s+)?кардио|кардио\s+(?:запрещено|нельзя)/iu.test(part))
      kinds.push(/интенсивн\p{L}*\s+кардио/iu.test(part) ? "vigorousCardio" : "cardio");
  }
  if ((/колен|надколенн/i.test(text) && /ушиб|растяж|болит|болят|бол[ьи]|травм|щади/i.test(text))
    || /(?:исключить|убрать)\s+(?:упражнения\s+на\s+)?ноги|без нагрузки на ноги|не нагружать колено/i.test(text)) kinds.push("knee");
  if (/больш\S*\s+кругл\S*\s+мышц/i.test(text) && /растяж|потян|болит|бол[ьи]|травм/i.test(text)) kinds.push("shoulderPull");
  else if (/вертикальн\S*\s+тяг|подтягиван/i.test(text) && /исключ|не дел|убер|нельзя|без вертикальн/i.test(text)) kinds.push("verticalPull");
  if (dental.test(text)) kinds.push("dental");
  const reviewOn = reviewDate(text, timezone, now);
  return [...new Set(kinds)].map(kind => ({ kind, ...(reviewOn && kind !== "dental" && { reviewOn }) }));
}

const kneeSupported = /^(жим от груди в тренажере|сведение рук в тренажере|жим гантелей сидя|жим над головой в тренажере|обратные разведения в тренажере|сгибание рук на скамье скотта|концентрированное сгибание с гантелью|сгибание рук с гантелями на наклонной скамье|тяга гантелей с опорой грудью|тяга т-грифа с опорой грудью|вертикальная тяга верхнего блока|вертикальная тяга нейтральным хватом|скручивания лежа)$/;
const shoulderIsolated = /^(жим ногами в платформе|жим платформы одной ногой|разгибание ног в тренажере|сгибание ног в тренажере|сгибание ног сидя|разведение бедер в тренажере|сведение бедер в тренажере|подъем на носки сидя|ходьба на беговой дорожке|разминочная ходьба на дорожке)$/;
export function permitsTrainingRestriction(limit: TrainingRestriction, exercise: { name: string; muscleGroup: string }): boolean {
  const name = exercise.name.toLocaleLowerCase("ru").replaceAll("ё", "е");
  switch (limit.kind) {
    case "knee": return primaryMuscle(exercise.muscleGroup) !== "Ноги" && kneeSupported.test(name);
    case "shoulderPull": return shoulderIsolated.test(name);
    case "verticalPull": return !/вертикальн.*тяг|тяг.*верхн.*блок|подтяг|пуловер|тяг.*прямыми руками/.test(name);
    case "dental": return true;
    case "barbellSquats": return !/присед.*(?:штанг|смит)|(?:штанг|смит).*присед/i.test(name);
    case "squats": return !/присед|выпады с присед/i.test(name);
    case "cardio": return exercise.muscleGroup !== "Кардио" && !/бег|ходьб|велотренаж|эллипс|скакал|гребн/i.test(name);
    case "vigorousCardio": return exercise.name === flatWalk || permitsTrainingRestriction({ kind: "cardio" }, exercise);
  }
}

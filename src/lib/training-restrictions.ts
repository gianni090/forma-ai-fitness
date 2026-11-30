import { z } from "zod";
import { primaryMuscle } from "./muscle-groups";

export const restrictionSchema = z.object({
  kind: z.enum(["knee", "shoulderPull", "verticalPull", "dental"]),
  reviewOn: z.iso.date().optional(),
});
export type TrainingRestriction = z.infer<typeof restrictionSchema>;
type Kind = TrainingRestriction["kind"];

const dental = /(?:выпал\S*\s+(?:постоянный\s+|передний\s+)?зуб|зуб\s+(?:только что\s+|сегодня\s+|вчера\s+)?выпал|выпадени\S*\s+зуб|выбил\S*\s+зуб|выбит\S*\s+зуб|потер\S*\s+зуб|отсутстви\S*\s+зуб|удален\S*\s+зуб|удалил\S*\s+зуб|зуб\s+удалили|после удаления зуб)/i;
const fresh = /свеж|сегодня|вчера|только что|сейчас|недавно|час\S* назад|д\S{1,3} назад/i;
export const dentalUrgency = "При свежей потере зуба после удара прервите занятие и срочно обратитесь к стоматологу. После удаления соблюдайте ограничения на нагрузку, которые дал стоматолог.";
export function acuteDental(text: string) {
  return dental.test(text) && (/выби|удар|кров|кровотеч/i.test(text) || fresh.test(text)) && !/давно|год\S* назад|уже зажил/i.test(text);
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
  if ((/колен|надколенн/i.test(text) && /ушиб|растяж|болит|болят|бол[ьи]|травм|щади/i.test(text))
    || /(?:исключить|убрать)\s+(?:упражнения\s+на\s+)?ноги|без нагрузки на ноги|не нагружать колено/i.test(text)) kinds.push("knee");
  if (/больш\S*\s+кругл\S*\s+мышц/i.test(text) && /растяж|потян|болит|бол[ьи]|травм/i.test(text)) kinds.push("shoulderPull");
  else if (/вертикальн\S*\s+тяг|подтягиван/i.test(text) && /исключ|не дел|убер|нельзя|без вертикальн/i.test(text)) kinds.push("verticalPull");
  if (dental.test(text)) kinds.push("dental");
  const reviewOn = reviewDate(text, timezone, now);
  return kinds.map(kind => ({ kind, ...(reviewOn && kind !== "dental" && { reviewOn }) }));
}

const kneeSupported = /^(жим от груди в тренажере|сведение рук в тренажере|жим гантелей сидя|жим над головой в тренажере|обратные разведения в тренажере|сгибание рук на скамье скотта|концентрированное сгибание с гантелью|сгибание рук с гантелями на наклонной скамье|тяга гантелей с опорой грудью|тяга т-грифа с опорой грудью|вертикальная тяга верхнего блока|вертикальная тяга нейтральным хватом|скручивания лежа)$/;
const shoulderIsolated = /^(жим ногами в платформе|жим платформы одной ногой|разгибание ног в тренажере|сгибание ног в тренажере|сгибание ног сидя|разведение бедер в тренажере|сведение бедер в тренажере|подъем на носки сидя|ходьба на беговой дорожке|разминочная ходьба на дорожке)$/;
export function permitsTrainingRestriction(limit: TrainingRestriction, exercise: { name: string; muscleGroup: string }) {
  const name = exercise.name.toLocaleLowerCase("ru").replaceAll("ё", "е");
  switch (limit.kind) {
    case "knee": return primaryMuscle(exercise.muscleGroup) !== "Ноги" && kneeSupported.test(name);
    case "shoulderPull": return shoulderIsolated.test(name);
    case "verticalPull": return !/вертикальн.*тяг|тяг.*верхн.*блок|подтяг|пуловер|тяг.*прямыми руками/.test(name);
    case "dental": return true;
  }
}

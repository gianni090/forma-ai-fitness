import { muscleGroups, type MuscleGroup } from "@/lib/muscle-groups";
import styles from "@/app/page.module.css";

export function MuscleStats({ sets }: { sets?: { group: MuscleGroup; count: number }[] }) {
  const rows = muscleGroups.map(group => ({ group, count: sets?.find(row => row.group === group)?.count ?? 0 }));
  const max = Math.max(1, ...rows.map(row => row.count));
  return <section className={styles.panel}>
    <div className={styles.panelHeader}><div><h2>Подходы по группам мышц</h2><p>Записанные подходы с понедельника, включая текущую тренировку.</p></div></div>
    <ul className={styles.muscleChart} aria-label="Подходы с понедельника">{rows.map(row => <li key={row.group}>
      <span>{row.group}</span><strong>{row.count}</strong>
      <span aria-hidden="true"><i style={{ width: `${row.count / max * 100}%` }} /></span>
    </li>)}</ul>
  </section>;
}

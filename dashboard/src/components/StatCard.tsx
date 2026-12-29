import { Icon } from "./Icon";

export function StatCard({ title, value = "—", icon, svg, foot = "" }: { title: string; value?: string; icon?: string; svg?: string; foot?: string }) {
  return (
    <div className="stat-card">
      <div className="stat-top"><span>{title}</span><span className="stat-icon">{svg ? <Icon name={svg} size={16} /> : (icon ?? "•")}</span></div>
      <div className="stat-value">{value}</div>
      <div className="stat-foot">{foot}</div>
    </div>
  );
}

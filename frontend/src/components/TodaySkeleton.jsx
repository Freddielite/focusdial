import Skeleton from "./Skeleton.jsx";

// Mirrors TodayView's shape (greeting, the day dial, Next up, a few task
// rows) so the real content doesn't push things around once it arrives.
export default function TodaySkeleton() {
  return (
    <div className="fd-skeleton-today">
      <Skeleton height={56} width="70%" radius={14} />
      <Skeleton height={470} radius={30} />
      <Skeleton height={170} radius={28} />
      <Skeleton height={20} width="40%" radius={6} />
      <Skeleton height={52} radius={12} />
      <Skeleton height={52} radius={12} />
    </div>
  );
}

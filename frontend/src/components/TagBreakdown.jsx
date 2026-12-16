import { formatDuration } from "../format.js";

export default function TagBreakdown({ byTag, mostSustainedTag }) {
  const maxSeconds = Math.max(...byTag.map((t) => t.seconds), 1);

  return (
    <section className="fd-card fd-tag-panel">
      <div className="fd-card__head">
        <h2 className="fd-section-title">
          <em>By</em> tag
        </h2>
        <span className="fd-card__aside">all time</span>
      </div>
      {byTag.length === 0 && <div className="fd-empty">No sessions logged yet.</div>}
      <div className="fd-tag-list">
        {byTag.map((t) => (
          <div key={t.tagId || "untagged"} className="fd-tag-row">
            <div className="fd-tag-row__head">
              <span className="fd-tag-row__name">{t.name}</span>
              <span className="fd-tag-row__total">{formatDuration(t.seconds)}</span>
            </div>
            <div className="fd-tag-row__bar-track">
              <div
                className="fd-tag-row__bar"
                style={{ width: `${(t.seconds / maxSeconds) * 100}%`, background: t.color }}
              />
            </div>
          </div>
        ))}
      </div>
      {mostSustainedTag && (
        <p className="fd-card__caption">
          Your longest sessions are on <strong>{mostSustainedTag.name}</strong> ({formatDuration(mostSustainedTag.avgSeconds)}{" "}
          on average), that&rsquo;s where you go deepest.
        </p>
      )}
    </section>
  );
}

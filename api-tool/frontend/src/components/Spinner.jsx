export default function Spinner({ block = false, label }) {
  const el = (
    <span className="spinner-wrap">
      <span className="spinner" aria-hidden="true" />
      {label && <span>{label}</span>}
    </span>
  );
  return block ? <div className="spinner-block">{el}</div> : el;
}

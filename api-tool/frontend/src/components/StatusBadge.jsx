const VARIANTS = {
  active: { label: 'Đang hoạt động', cls: 'badge-success' },
  locked: { label: 'Đã khóa', cls: 'badge-danger' },
  inactive: { label: 'Ngừng hoạt động', cls: 'badge-muted' },
};

export default function StatusBadge({ status, label }) {
  const v = VARIANTS[status] || { label: label || status, cls: 'badge-muted' };
  return <span className={`badge ${v.cls}`}>{label || v.label}</span>;
}

export function HttpStatusBadge({ status }) {
  let cls = 'badge-muted';
  if (status >= 200 && status < 300) cls = 'badge-success';
  else if (status >= 300 && status < 400) cls = 'badge-info';
  else if (status >= 400 && status < 500) cls = 'badge-warning';
  else if (status >= 500) cls = 'badge-danger';
  return <span className={`badge badge-lg ${cls}`}>{status}</span>;
}

const LABELS = {
  connected: 'VPN: Đã kết nối',
  disconnected: 'VPN: Chưa kết nối',
  unknown: 'VPN: Không xác định',
};

export default function VpnIndicator({ status, checking, onRefresh }) {
  const s = status?.status || 'unknown';
  return (
    <div className={`vpn-indicator vpn-${s}`} title={status?.message || ''}>
      <span className="vpn-dot" />
      <span>{checking && !status ? 'Đang kiểm tra VPN...' : LABELS[s]}</span>
      <button type="button" className="icon-btn" onClick={onRefresh} disabled={checking} title="Kiểm tra lại VPN">
        {checking ? '…' : '↻'}
      </button>
    </div>
  );
}

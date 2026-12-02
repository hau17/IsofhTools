import { Link } from 'react-router-dom';

export default function NotFoundPage() {
  return (
    <div className="page page-narrow">
      <div className="card empty-state">
        <h2>Không tìm thấy trang</h2>
        <p className="muted">Đường dẫn không tồn tại.</p>
        <Link to="/" className="btn btn-primary">
          Về trang chủ
        </Link>
      </div>
    </div>
  );
}

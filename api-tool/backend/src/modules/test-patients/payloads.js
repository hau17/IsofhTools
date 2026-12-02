/**
 * Request body của từng bước, giữ nguyên cấu trúc và tên trường như Postman Collection
 * ("tao nguoi benh ngoai tru"). Chỉ thay các giá trị ID nghiệp vụ bằng cấu hình của site
 * và dữ liệu sinh ngẫu nhiên của người bệnh.
 */

/** "lay so kiosk" — POST /api/his/v1/nb-lay-so-tiep-don */
export function buildKioskBody(p, cfg) {
  return {
    isAddressSelected: false,
    tenNb: p.tenNb,
    ngaySinh: p.ngaySinhKiosk,
    gioiTinh: p.gioiTinh,
    uuTien: p.uuTien,
    taiKham: false,
    ngheNghiepId: cfg.kiosk.ngheNghiepId,
    khuVucId: cfg.kiosk.khuVucId,
    doiTuong: cfg.kiosk.doiTuong,
    loaiGiayTo: cfg.kiosk.loaiGiayTo,
  };
}

function receptionCommon(p, cfg) {
  const c = cfg.common;
  return {
    tenNb: p.tenNb,
    maDinhDanh: null,
    tenNbGoc: null,
    gioiTinh: p.gioiTinh,
    ngaySinh: p.ngaySinhTiepDon,
    soDienThoai: '',
    quocTichId: c.quocTichId,
    nbQuanNhan: {},
    nbDiaChi: {
      quocGiaId: c.quocGiaId,
      tinhThanhPhoId: c.tinhThanhPhoId,
      maTinhThanhPho: c.maTinhThanhPho,
      quanHuyenId: null,
      xaPhuongId: c.xaPhuongId,
      diaChi: c.diaChi,
      noiSinh: '',
      noiDkKhaiSinh: '',
    },
    nbGiayToTuyThan: { loaiGiayTo: 1 },
    nbNguoiBaoLanh: {},
  };
}

function receptionTail(p, cfg) {
  return {
    nhomMau: null,
    nganHangId: null,
    soTaiKhoan: null,
    tenTaiKhoan: null,
    sdtTaiKhoan: null,
    maNbCu: null,
    noiLamViec: null,
    noiSinh: null,
    maDvQhNs: null,
    hienTrangCongDan: 1,
    capBaoMat: null,
    uuTien: false,
    danTocId: cfg.common.danTocId,
    nbMienGiam: {},
  };
}

function receptionEnd(p, cfg) {
  return {
    chiNamSinh: false,
    ngheNghiepId: cfg.common.ngheNghiepId,
    tuoi: p.tuoi,
    thangTuoi: null,
    capCuu: false,
    dangKyKham: false,
    dsPhanLoaiNbId: null,
    nhanVienKinhDoanhId: null,
    congTyBaoHiemId: null,
    bangLaiXeId: null,
    phanLoaiDoiTuong: 10,
    boQuaChuaThanhToan: true,
    boQuaHetHanTheBhyt: false,
  };
}

/** "tiep don moi BHYT" — POST /api/his/v1/nb-dot-dieu-tri */
export function buildReceptionBhytBody(p, cfg, cardDates) {
  const khoaId = cfg.common.khoaId;
  return {
    ...receptionCommon(p, cfg),
    doiTuong: 2,
    loaiDoiTuongId: 2,
    nbTheBaoHiem: {
      maThe: p.maBh,
      mucHuong: cfg.bhyt.mucHuong,
      khongApTran: false,
      khongGioiHanMucThanhToan: false,
      dangGiuThe: true,
      boQuaTheLoi: true,
      tuNgay: cardDates.tuNgay,
      tuNgayApDung: cardDates.tuNgayApDung,
      denNgay: cardDates.denNgay,
      denNgayApDung: cardDates.denNgayApDung,
      noiDangKyId: cfg.bhyt.noiDangKyId,
      ignoreCheckNoiGioiThieu: false,
      khuVuc: null,
      noiGioiThieuId: cfg.bhyt.noiGioiThieuId,
      boQuaTiepDonTrongNgay: false,
    },
    nbTongKetRaVien: { lyDoDenKham: '' },
    nbNguonNb: { nguonNbId: '' },
    quayTiepDonId: cfg.bhyt.quayTiepDonId,
    khoaId,
    phanLoaiUuTienId: null,
    doiTuongKcb: null,
    xacNhanDongHoSoNgoaiTru: false,
    nbTiemChung: null,
    nbChiSoSong: { chiDinhTuLoaiDichVu: 200, chiDinhTuDichVuId: null, khoaChiDinhId: khoaId },
    maDoiTuongKcbId: null,
    ...receptionTail(p, cfg),
    soBaoHiemXaHoi: p.maBh,
    ...receptionEnd(p, cfg),
  };
}

/** "tiep don moi DV" — POST /api/his/v1/nb-dot-dieu-tri */
export function buildReceptionDvBody(p, cfg) {
  const khoaId = cfg.common.khoaId;
  return {
    ...receptionCommon(p, cfg),
    doiTuong: 1,
    loaiDoiTuongId: 1,
    nbTheBaoHiem: { khuVuc: null, noiGioiThieuId: null, boQuaTiepDonTrongNgay: false },
    nbNguonNb: { nguonNbId: '' },
    quayTiepDonId: cfg.dv.quayTiepDonId,
    khoaId,
    phanLoaiUuTienId: null,
    doiTuongKcb: null,
    xacNhanDongHoSoNgoaiTru: false,
    tiemChung: false,
    nbTiemChung: null,
    nbChiSoSong: { chiDinhTuLoaiDichVu: 200, chiDinhTuDichVuId: null, khoaChiDinhId: khoaId },
    maDoiTuongKcbId: cfg.dv.maDoiTuongKcbId,
    ...receptionTail(p, cfg),
    ...receptionEnd(p, cfg),
  };
}

/** "chi dinh dich vu" — POST /api/his/v1/nb-dv-kham (body là mảng) */
export function buildOrderBody(nbDotDieuTriId, cfg, thoiGianThucHien) {
  return [
    {
      nbDotDieuTriId: String(nbDotDieuTriId),
      nbDvKyThuat: { phongThucHienId: cfg.order.phongThucHienId, khongThucHien: false, lyDoKhongThucHien: null, lyDoChiDinhId: null },
      nbDichVu: {
        dichVuId: cfg.order.dichVuId,
        soLuong: 1,
        chiDinhTuDichVuId: String(nbDotDieuTriId),
        chiDinhTuLoaiDichVu: 200,
        loaiDichVu: 10,
        khoaChiDinhId: cfg.common.khoaId,
        loaiHinhThanhToanId: cfg.order.loaiHinhThanhToanId,
        ghiChu: null,
        nguonKhacId: null,
        thoiGianThucHien,
        bacSiChiDinhId: cfg.order.bacSiChiDinhId,
      },
      benhPhamId: null,
      phongLayMauId: null,
    },
  ];
}

/** "thu tam ung" — POST /api/his/v1/nb-tam-ung */
export function buildDepositBody(nbDotDieuTriId, cfg, tongTien) {
  return {
    tongTien,
    phuongThucTtId: cfg.deposit.phuongThucTtId,
    lyDoTamUngId: cfg.deposit.lyDoTamUngId,
    nbDotDieuTriId,
    nhaTamUngId: cfg.deposit.nhaTamUngId,
    quayId: cfg.deposit.quayId,
    caLamViecId: cfg.deposit.caLamViecId,
    nganHangId: null,
    thanhToanId: null,
    nguonTamUng: 0,
  };
}

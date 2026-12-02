/**
 * Danh sách module chức năng hiển thị trên trang chủ và thanh điều hướng.
 * Thêm module mới: khai báo ở đây + thêm route trong App.jsx.
 */
export const MODULES = [
  {
    key: 'get-api',
    path: '/get-api',
    title: 'Đọc dữ liệu',
    description: 'Đọc file báo cáo (.gz) hoặc dữ liệu API JSON theo Site; cây JSON và tra cứu đường dẫn key cho mẫu báo cáo.',
    icon: 'GET',
    adminOnly: false,
  },
  {
    key: 'test-patients',
    path: '/test-patients',
    title: 'Tạo người bệnh test',
    description: 'Tự động tạo NB, tiếp đón, chỉ định khám và thu tạm ứng trên site DEV/TEST/UAT được cấp quyền.',
    icon: 'NB',
    adminOnly: false,
  },
];

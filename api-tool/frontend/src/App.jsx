import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import RequireAdmin from './components/RequireAdmin.jsx';
import Spinner from './components/Spinner.jsx';
import MainLayout from './layouts/MainLayout.jsx';
import HomePage from './pages/Home/HomePage.jsx';
import LoginPage from './pages/Login/LoginPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';

const GetApiPage = lazy(() => import('./pages/GetApi/GetApiPage.jsx'));
const AdminLayout = lazy(() => import('./pages/Admin/AdminLayout.jsx'));
const SitesPage = lazy(() => import('./pages/Admin/Sites/SitesPage.jsx'));
const AdminsPage = lazy(() => import('./pages/Admin/Admins/AdminsPage.jsx'));
const TestPatientsPage = lazy(() => import('./pages/TestPatients/TestPatientsPage.jsx'));
const TestPatientSettingsPage = lazy(() => import('./pages/Admin/Settings/TestPatientSettingsPage.jsx'));

export default function App() {
  return (
    <Suspense fallback={<Spinner block />}>
      <Routes>
        <Route element={<MainLayout />}>
          <Route index element={<HomePage />} />
          <Route path="get-api" element={<GetApiPage />} />
          <Route path="test-patients" element={<TestPatientsPage />} />
          <Route path="login" element={<LoginPage />} />
          <Route
            path="admin"
            element={
              <RequireAdmin>
                <AdminLayout />
              </RequireAdmin>
            }
          >
            <Route index element={<Navigate to="sites" replace />} />
            <Route path="sites" element={<SitesPage />} />
            <Route path="accounts" element={<AdminsPage />} />
            <Route path="test-patient-settings" element={<TestPatientSettingsPage />} />
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

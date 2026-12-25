/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { AppProvider } from './context/AppContext';
import { ErrorBoundary } from './components/shared/ErrorBoundary';
import { AppLayout } from './components/layout/AppLayout';
import { RequireAdmin, RequireAuth } from './components/auth/RouteGuards';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { SignupPage } from './pages/SignupPage';
import { NewTicketPage } from './pages/NewTicketPage';
import { MyTicketsPage } from './pages/MyTicketsPage';
import { CustomerTicketDetailPage } from './pages/CustomerTicketDetailPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AdminOverviewPage } from './pages/AdminOverviewPage';
import { AdminTicketDetailPage } from './pages/AdminTicketDetailPage';
import { NotFoundPage } from './pages/NotFoundPage';

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppProvider>
          <BrowserRouter>
            <AppLayout>
              <Routes>
                <Route path="/" element={<HomePage />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/signup" element={<SignupPage />} />

                <Route
                  path="/tickets/new"
                  element={
                    <RequireAuth>
                      <NewTicketPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/my-tickets"
                  element={
                    <RequireAuth>
                      <MyTicketsPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/tickets/:id"
                  element={
                    <RequireAuth>
                      <CustomerTicketDetailPage />
                    </RequireAuth>
                  }
                />

                <Route
                  path="/admin"
                  element={
                    <RequireAdmin>
                      <AdminDashboardPage />
                    </RequireAdmin>
                  }
                />
                <Route
                  path="/admin/overview"
                  element={
                    <RequireAdmin>
                      <AdminOverviewPage />
                    </RequireAdmin>
                  }
                />
                <Route
                  path="/admin/tickets/:id"
                  element={
                    <RequireAdmin>
                      <AdminTicketDetailPage />
                    </RequireAdmin>
                  }
                />

                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </AppLayout>
          </BrowserRouter>
        </AppProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}

import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router';
import { Layout } from './components/Layout.jsx';
import { Loading } from './components/ui.jsx';
import { HomePage } from './pages/HomePage.jsx';
import { UniversityPage } from './pages/UniversityPage.jsx';
import { DocumentPage } from './pages/DocumentPage.jsx';
import { EditPage, NewDocumentPage } from './pages/EditorPages.jsx';
import { HistoryPage, RevisionPage } from './pages/HistoryPages.jsx';
import { SearchPage } from './pages/SearchPage.jsx';
import { LoginPage, SignupPage } from './pages/AuthPages.jsx';
import { AccountPage, VerifyPage } from './pages/AccountPages.jsx';
import { SetupPage } from './pages/SetupPage.jsx';

const admin = () => import('./pages/admin/AdminPages.jsx');
const staticPages = () => import('./pages/static/StaticPages.jsx');
const lazyNamed = (loader, name) => lazy(() => loader().then((module) => ({ default: module[name] })));

const AdminHome = lazyNamed(admin, 'AdminHome');
const AdminVerifications = lazyNamed(admin, 'AdminVerifications');
const AdminVerificationDetail = lazyNamed(admin, 'AdminVerificationDetail');
const AdminReviews = lazyNamed(admin, 'AdminReviews');
const AdminReviewDetail = lazyNamed(admin, 'AdminReviewDetail');
const AdminEvidenceDeletions = lazyNamed(admin, 'AdminEvidenceDeletions');
const AdminSettingsPage = lazyNamed(admin, 'AdminSettingsPage');
const TermsPage = lazyNamed(staticPages, 'TermsPage');
const PrivacyPage = lazyNamed(staticPages, 'PrivacyPage');
const PolicyPage = lazyNamed(staticPages, 'PolicyPage');
const MarkdownHelpPage = lazyNamed(staticPages, 'MarkdownHelpPage');
const LicensesPage = lazyNamed(staticPages, 'LicensesPage');
const NotFoundPage = lazyNamed(staticPages, 'NotFoundPage');

export function App() {
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<HomePage />} />
          <Route path="search" element={<SearchPage />} />
          <Route path="login" element={<LoginPage />} />
          <Route path="signup" element={<SignupPage />} />
          <Route path="account" element={<AccountPage />} />
          <Route path="account/verify" element={<VerifyPage />} />
          <Route path="u/:univ" element={<UniversityPage />} />
          <Route path="u/:univ/new" element={<NewDocumentPage />} />
          <Route path="u/:univ/w/:title" element={<DocumentPage />} />
          <Route path="u/:univ/w/:title/edit" element={<EditPage />} />
          <Route path="u/:univ/w/:title/history" element={<HistoryPage />} />
          <Route path="u/:univ/w/:title/r/:revisionId" element={<RevisionPage />} />
          <Route path="admin" element={<AdminHome />} />
          <Route path="admin/verifications" element={<AdminVerifications />} />
          <Route path="admin/verifications/:id" element={<AdminVerificationDetail />} />
          <Route path="admin/reviews" element={<AdminReviews />} />
          <Route path="admin/reviews/:id" element={<AdminReviewDetail />} />
          <Route path="admin/evidence" element={<AdminEvidenceDeletions />} />
          <Route path="admin/settings" element={<AdminSettingsPage />} />
          <Route path="setup" element={<SetupPage />} />
          <Route path="terms" element={<TermsPage />} />
          <Route path="privacy" element={<PrivacyPage />} />
          <Route path="policy" element={<PolicyPage />} />
          <Route path="help/markdown" element={<MarkdownHelpPage />} />
          <Route path="licenses" element={<LicensesPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppProvider } from './i18n';
import { Layout } from './components/Layout';
import { PwaPrompt } from './components/PwaPrompt';
import { LibraryPage } from './pages/LibraryPage';
import { DiscoverPage } from './pages/DiscoverPage';
import { StatsPage } from './pages/StatsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SubjectDetailPage } from './pages/SubjectDetailPage';
import { CharacterDetailPage } from './pages/CharacterDetailPage';
import { PersonDetailPage } from './pages/PersonDetailPage';

export default function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <Layout>
          <Routes>
            <Route path="/" element={<LibraryPage />} />
            <Route path="/discover" element={<DiscoverPage />} />
            <Route path="/stats" element={<StatsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/subject/:bangumiId" element={<SubjectDetailPage />} />
            <Route path="/item/:localId" element={<SubjectDetailPage />} />
            <Route path="/character/:characterId" element={<CharacterDetailPage />} />
            <Route path="/person/:personId" element={<PersonDetailPage />} />
          </Routes>
        </Layout>
        <PwaPrompt />
      </BrowserRouter>
    </AppProvider>
  );
}

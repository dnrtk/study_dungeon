import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { get, type Me } from './api';
import { UpdateNotice } from './components/UpdateNotice';
import { ToastProvider } from './components/Toast';
import { KidShell } from './kid/KidShell';
import { KidLogin } from './kid/Login';
import { KidHome } from './kid/Home';
import { Quest } from './kid/Quest';
import { Cards } from './kid/Cards';
import { Monsters } from './kid/Monsters';
import { Shop } from './kid/Shop';
import { Dungeon } from './kid/Dungeon';
import { ParentLogin, ParentShell, Setup } from './parent/ParentShell';
import { ChildDashboard, ParentHome } from './parent/Dashboard';
import { MemoryMap, SkillDetail } from './parent/Memory';
import { ChildSettingsPage, ChildrenPage, GlobalSettingsPage, ScopePage, TestsPage } from './parent/Config';
import { ThemePage } from './parent/Theme';
import { MusicReportPage } from './parent/MusicReport';
import { ItemsPage, PacksPage } from './parent/Content';
import { LabPage } from './parent/Lab';
import { About } from './About';
import './styles.css';
import './battle.css';

const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

function Root() {
  const me = useQuery({ queryKey: ['me'], queryFn: () => get<Me>('/me') });
  if (!me.data) return <div className="kd-loading">{me.error ? 'サーバーに つながりません' : 'よみこみちゅう…'}</div>;
  if (me.data.setupRequired) return <Navigate to="/setup" replace />;
  if (me.data.child) return <Navigate to="/kid" replace />;
  return <Navigate to="/login" replace />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <BrowserRouter>
          <UpdateNotice />
          <Routes>
            <Route path="/" element={<Root />} />
            <Route path="/setup" element={<Setup />} />
            <Route path="/login" element={<KidLogin />} />
            <Route path="/about" element={<About />} />
            <Route path="/kid" element={<KidShell />}>
              <Route index element={<KidHome />} />
              <Route path="quest" element={<Quest />} />
              <Route path="cards" element={<Cards />} />
              <Route path="monsters" element={<Monsters />} />
              <Route path="shop" element={<Shop />} />
              <Route path="dungeon" element={<Dungeon />} />
            </Route>
            <Route path="/parent/login" element={<ParentLogin />} />
            <Route path="/parent" element={<ParentShell />}>
              <Route index element={<ParentHome />} />
              <Route path="c/:id" element={<ChildDashboard />} />
              <Route path="c/:id/map" element={<MemoryMap />} />
              <Route path="c/:id/skill/:skillId" element={<SkillDetail />} />
              <Route path="c/:id/settings" element={<ChildSettingsPage />} />
              <Route path="c/:id/theme" element={<ThemePage />} />
              <Route path="c/:id/music" element={<MusicReportPage />} />
              <Route path="c/:id/scope" element={<ScopePage />} />
              <Route path="c/:id/tests" element={<TestsPage />} />
              <Route path="children" element={<ChildrenPage />} />
              <Route path="items" element={<ItemsPage />} />
              <Route path="packs" element={<PacksPage />} />
              <Route path="lab" element={<LabPage />} />
              <Route path="settings" element={<GlobalSettingsPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);

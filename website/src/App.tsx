import { BrowserRouter, Route, Routes } from 'react-router'
import { AnimateUIProvider } from '@animate-ui/react/provider'
import { ReducedMotionConfig } from '@animate-ui/react/utils/motion'
import { SiteLayout } from './components/layout/SiteLayout'
import { HomePage } from './pages/HomePage'
import { WorkbenchPage } from './pages/WorkbenchPage'
import { BenchmarksPage } from './pages/BenchmarksPage'
import { ArchitecturePage } from './pages/ArchitecturePage'
import { CliPage } from './pages/CliPage'
import { DocsPage } from './pages/DocsPage'
import { DownloadPage } from './pages/DownloadPage'
import { NotFoundPage } from './pages/NotFoundPage'

export default function App() {
  return (
    <AnimateUIProvider tempo={1}>
      <ReducedMotionConfig>
        <BrowserRouter basename={import.meta.env.BASE_URL}>
          <SiteLayout>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/workbench" element={<WorkbenchPage />} />
              <Route path="/benchmarks" element={<BenchmarksPage />} />
              <Route path="/architecture" element={<ArchitecturePage />} />
              <Route path="/cli" element={<CliPage />} />
              <Route path="/download" element={<DownloadPage />} />
              <Route path="/docs" element={<DocsPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </SiteLayout>
        </BrowserRouter>
      </ReducedMotionConfig>
    </AnimateUIProvider>
  )
}

import React from 'react';
import { createBrowserRouter, Navigate, useRouteError, useSearchParams } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { ProtectedRoute } from '../components/common/ProtectedRoute';
import { LandingPage } from '../features/landing/LandingPage';
import { LoginPage } from '../features/auth/LoginPage';
import { OverviewPage } from '../features/overview/OverviewPage';
import { TransactionDiscoveryPage } from '../features/transaction-discovery/TransactionDiscoveryPage';
import { AssessmentResultsPage } from '../features/assessment-results/AssessmentResultsPage';
import { AssessmentHistoryPage } from '../features/assessment-history/AssessmentHistoryPage';
import { SystemConfigurationPage } from '../features/system-configuration/SystemConfigurationPage';
import { CataloguePage } from '../features/catalogue/CataloguePage';

/**
 * Retries transient dynamic import failures (e.g. slow/flaky chunk downloads on CF)
 * before letting React Router render the error boundary.
 */
function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  retries = 3,
  baseDelayMs = 400
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await factory();
      } catch (err) {
        lastError = err;
        if (attempt < retries) {
          await new Promise((resolve) => setTimeout(resolve, baseDelayMs * (attempt + 1)));
        }
      }
    }
    throw lastError;
  });
}

const isChunkLoadError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error || '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk/i.test(
    message
  );
};

const RouteErrorFallback: React.FC = () => {
  const error = useRouteError();
  const chunkError = isChunkLoadError(error);
  const details = error instanceof Error ? error.message : 'An unexpected error occurred.';

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '360px',
        padding: '32px',
        textAlign: 'center',
        gap: '12px'
      }}
    >
      <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 600, color: '#0F172A' }}>
        {chunkError ? 'Could not load this view' : 'Unexpected Application Error'}
      </h2>
      <p style={{ margin: 0, maxWidth: '520px', fontSize: '14px', color: '#475569' }}>
        {chunkError
          ? 'The application module timed out while downloading. Please retry loading the page.'
          : details}
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        style={{
          marginTop: '8px',
          padding: '8px 18px',
          borderRadius: '6px',
          border: 'none',
          backgroundColor: '#0070F2',
          color: '#FFFFFF',
          fontSize: '14px',
          fontWeight: 500,
          cursor: 'pointer'
        }}
      >
        Reload Page
      </button>
    </div>
  );
};

// Top-level Suspense Fallback for standalone routes (Landing, Login)
const TopLevelSuspenseFallback: React.FC = () => (
  <div className="fiori-app-loader">
    <div className="fiori-app-loader-inner">
      <div className="fiori-app-loader-spinner" />
      <span className="fiori-app-loader-text">Loading Fiorify...</span>
    </div>
  </div>
);

const withTopLevelSuspense = (Component: React.ComponentType) => (
  <React.Suspense fallback={<TopLevelSuspenseFallback />}>
    <Component />
  </React.Suspense>
);

// Core entry & primary workspace pages are eagerly bundled above so login and refresh render immediately without chunk stalls.
const McpManagementPage = lazyWithRetry(() => import('../features/mcp/McpManagementPage').then(m => ({ default: m.McpManagementPage })));

// Preserved Secondary Features (Code-split via dynamic import with retry)
const SystemDetailPage = lazyWithRetry(() => import('../features/systems/SystemDetailPage').then(m => ({ default: m.SystemDetailPage })));
const AssessmentWorkspacePage = lazyWithRetry(() => import('../features/assessments/AssessmentWorkspacePage').then(m => ({ default: m.AssessmentWorkspacePage })));
const AppDetailPage = lazyWithRetry(() => import('../features/catalogue/AppDetailPage').then(m => ({ default: m.AppDetailPage })));
const GenerationStudioPage = lazyWithRetry(() => import('../features/generation/GenerationStudioPage').then(m => ({ default: m.GenerationStudioPage })));
const GeneratedArtifactsPage = lazyWithRetry(() => import('../features/generation/GeneratedArtifactsPage').then(m => ({ default: m.GeneratedArtifactsPage })));
const SettingsPage = lazyWithRetry(() => import('../features/settings/SettingsPage').then(m => ({ default: m.SettingsPage })));
const NotFoundPage = lazyWithRetry(() => import('../features/notfound/NotFoundPage').then(m => ({ default: m.NotFoundPage })));

/**
 * Contextual Redirect for Legacy Routes
 */
interface ContextualRedirectProps {
  targetTab: string;
}

const ContextualAssessmentRedirect: React.FC<ContextualRedirectProps> = ({
  targetTab
}) => {
  const [searchParams] = useSearchParams();
  const idFromQuery = searchParams.get('assessmentId') || searchParams.get('id');

  if (!idFromQuery) {
    return <Navigate to="/assessment-history" replace />;
  }

  return <Navigate to={`/assessment-results/${idFromQuery}?tab=${targetTab}`} replace />;
};

export const router = createBrowserRouter([
  // Public Landing Page
  {
    path: '/',
    element: withTopLevelSuspense(LandingPage),
    errorElement: <RouteErrorFallback />
  },
  {
    path: '/landing',
    element: withTopLevelSuspense(LandingPage),
    errorElement: <RouteErrorFallback />
  },
  // Public Split Login Page
  {
    path: '/login',
    element: withTopLevelSuspense(LoginPage),
    errorElement: <RouteErrorFallback />
  },
  // Enterprise Application Shell (Guarded by ProtectedRoute - AUTH-005, IDP-010)
  {
    element: (
      <ProtectedRoute>
        <AppShell />
      </ProtectedRoute>
    ),
    errorElement: <RouteErrorFallback />,
    children: [
      // 1. Overview Dashboard (Sprint 2 Centerpiece / Work Page)
      {
        path: '/overview',
        element: <OverviewPage />
      },
      // 2. Transaction Discovery (Sprint 1 Core & Transaction Checker integration)
      {
        path: '/transaction-discovery',
        element: <TransactionDiscoveryPage />
      },
      // Backward compatibility for transaction-checker route
      {
        path: '/transaction-checker',
        element: <TransactionDiscoveryPage />
      },
      // 3. Assessment Results
      {
        path: '/assessment-results',
        element: <AssessmentResultsPage />
      },
      {
        path: '/assessment-results/:id',
        element: <AssessmentResultsPage />
      },
      // 4. Assessment History
      {
        path: '/assessment-history',
        element: <AssessmentHistoryPage />
      },
      // 5. System & Configuration
      {
        path: '/system-configuration',
        element: <SystemConfigurationPage />
      },
      // SAP Fiori MCP Management
      {
        path: '/system-configuration/mcp',
        element: <McpManagementPage />
      },
      {
        path: '/mcp',
        element: <McpManagementPage />
      },
      // Redirects for legacy routes
      {
        path: '/dashboard',
        element: <Navigate to="/transaction-discovery" replace />
      },
      {
        path: 'systems',
        element: <Navigate to="/system-configuration" replace />
      },
      {
        path: 'systems/:id',
        element: <SystemDetailPage />
      },
      {
        path: 'explorer',
        element: <Navigate to="/transaction-discovery" replace />
      },
      {
        path: 'explorer/:tcode',
        element: <Navigate to="/transaction-discovery" replace />
      },
      {
        path: 'jobs',
        element: <Navigate to="/assessment-history" replace />
      },
      {
        path: 'jobs/:id',
        element: <Navigate to="/assessment-history" replace />
      },
      {
        path: 'assessments',
        element: <Navigate to="/assessment-history" replace />
      },
      {
        path: 'assessments/new',
        element: <Navigate to="/transaction-discovery" replace />
      },
      {
        path: 'assessments/:id',
        element: <AssessmentWorkspacePage />
      },
      {
        path: 'catalogue',
        element: <CataloguePage />
      },
      {
        path: 'catalogue/:id',
        element: <AppDetailPage />
      },
      {
        path: 'requirements',
        element: <ContextualAssessmentRedirect targetTab="business_context_requirements" />
      },
      {
        path: 'fit-gap',
        element: <ContextualAssessmentRedirect targetTab="fit_gap" />
      },
      {
        path: 'recommendations',
        element: <ContextualAssessmentRedirect targetTab="recommendation" />
      },
      {
        path: 'generation-studio',
        element: <GenerationStudioPage />
      },
      {
        path: 'generation',
        element: <Navigate to="/generation-studio" replace />
      },
      {
        path: 'generation/artifacts',
        element: <GeneratedArtifactsPage />
      },
      {
        path: 'validation',
        element: <Navigate to="/generation-studio?view=preview-validation" replace />
      },
      {
        path: 'approvals',
        element: <Navigate to="/assessment-history?status=PENDING_REVIEW" replace />
      },
      {
        path: 'audit',
        element: <Navigate to="/assessment-history" replace />
      },
      {
        path: 'settings',
        element: <SettingsPage />
      },
      {
        path: '*',
        element: <NotFoundPage />
      }
    ]
  }
]);

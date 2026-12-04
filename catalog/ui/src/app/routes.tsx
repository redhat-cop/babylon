import React, { Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import type { IAppRoute } from './types';
import AppLayout from './AppLayout/AppLayout';
import { ErrorBoundary } from 'react-error-boundary';
import LoadingSection from './components/LoadingSection';

const Dashboard = React.lazy(() => import('@app/Dashboard'));
const CatalogRedirections = React.lazy(() => import('@app/Catalog/CatalogRedirections'));
const CatalogItemForm = React.lazy(() => import('@app/Catalog/CatalogItemForm'));
const Services = React.lazy(() => import('@app/Services/Services'));
const OrdersRedirect = React.lazy(async () => ({
  default: function OrdersRedirect() {
    return <Navigate to="/services" replace />;
  },
}));
const OrderDetail = React.lazy(() => import('@app/CatalogItemOrders/OrderDetail'));
const OrderPlacing = React.lazy(() => import('@app/CatalogItemOrders/OrderPlacing'));
const ManagerApprovals = React.lazy(() => import('@app/CatalogItemOrders/ApprovalsPage'));
const AdminApprovals = React.lazy(() => import('@app/CatalogItemOrders/AdminApprovals'));
const ResourceClaims = React.lazy(() => import('@app/Admin/ResourceClaims'));
const WorkshopsList = React.lazy(() => import('@app/Admin/Workshops'));
const SelfPacedLabsList = React.lazy(() => import('@app/Admin/SelfPacedLabs'));
const MultiWorkshopsList = React.lazy(() => import('@app/Admin/MultiWorkshops'));
const MultiWorkshopList = React.lazy(() => import('@app/MultiWorkshops/MultiWorkshopList'));

const MultiWorkshopCreate = React.lazy(() => import('@app/MultiWorkshops/MultiWorkshopCreate'));
const MultiWorkshopDetail = React.lazy(() => import('@app/MultiWorkshops/MultiWorkshopDetail'));
const MultiWorkshopLanding = React.lazy(() => import('@app/MultiWorkshops/MultiWorkshopLanding'));
const WorkshopsItem = React.lazy(() => import('@app/Workshops/WorkshopsItem'));
const SelfPacedLabItem = React.lazy(() => import('@app/SelfPacedLabs/SelfPacedLabItem'));
const Workshop = React.lazy(() => import('@app/Workshop/Workshop'));
const SelfPacedLab = React.lazy(() => import('@app/SelfPacedLab/SelfPacedLab'));
const SupportPage = React.lazy(() => import('@app/Support/SupportPage'));
const NotFound = React.lazy(() => import('@app/NotFound/NotFound'));
const IncidentsPage = React.lazy(() => import('@app/Admin/IncidentsPage'));
const RatingsPage = React.lazy(() => import('@app/Admin/RatingsPage'));
const AnarchyActionInstance = React.lazy(() => import('@app/Admin/AnarchyActionInstance'));
const AnarchyActions = React.lazy(() => import('@app/Admin/AnarchyActions'));
const AnarchyGovernorInstance = React.lazy(() => import('@app/Admin/AnarchyGovernorInstance'));
const AnarchyGovernors = React.lazy(() => import('@app/Admin/AnarchyGovernors'));
const AnarchyRunInstance = React.lazy(() => import('@app/Admin/AnarchyRunInstance'));
const AnarchyRuns = React.lazy(() => import('@app/Admin/AnarchyRuns'));
const AnarchySubjectInstance = React.lazy(() => import('@app/Admin/AnarchySubjectInstance'));
const AnarchySubjects = React.lazy(() => import('@app/Admin/AnarchySubjects'));
const ResourceHandles = React.lazy(() => import('@app/Admin/ResourceHandles'));
const ResourceHandleInstance = React.lazy(() => import('@app/Admin/ResourceHandleInstance'));
const ResourcePools = React.lazy(() => import('@app/Admin/ResourcePools'));
const ResourcePoolInstance = React.lazy(() => import('@app/Admin/ResourcePoolInstance'));
const ResourceProviders = React.lazy(() => import('@app/Admin/ResourceProviders'));
const ResourceProviderInstance = React.lazy(() => import('@app/Admin/ResourceProviderInstance'));
const CatalogItemAdmin = React.lazy(() => import('@app/Admin/CatalogItemAdmin'));
const SystemStatus = React.lazy(() => import('@app/Admin/SystemStatus'));
const TenantClusterPools = React.lazy(() => import('@app/Admin/TenantClusterPools'));
const TenantClusterPoolInstance = React.lazy(() => import('@app/Admin/TenantClusterPoolInstance'));
const Ops = React.lazy(() => import('@app/Admin/Ops'));
const Activity = React.lazy(() => import('@app/Activity'));
const WhiteGloveList = React.lazy(() => import('@app/WhiteGlove/WhiteGloveList'));
const WhiteGloveCreate = React.lazy(() => import('@app/WhiteGlove/WhiteGloveCreate'));
const WhiteGloveDetail = React.lazy(() => import('@app/WhiteGlove/WhiteGloveDetail'));
const WhiteGloveAdminList = React.lazy(() => import('@app/Admin/WhiteGloveAdminList'));
const WhatsNew = React.lazy(() => import('@app/WhatsNew/WhatsNew'));

const appRoutes: IAppRoute[] = [
  {
    component: Dashboard,
    path: '/',
    title: 'Babylon | Dashboard',
  },
  {
    component: CatalogItemForm,
    path: '/catalog/:namespace/order/:name',
    title: 'Babylon | Catalog',
  },
  {
    component: CatalogRedirections,
    path: '/catalog/favorites/:namespace',
    title: 'Babylon | Favorites',
  },
  {
    component: CatalogRedirections,
    path: '/catalog/favorites',
    title: 'Babylon | Favorites',
  },
  {
    component: CatalogRedirections,
    path: '/catalog/:namespace',
    title: 'Babylon | Catalog',
  },
  {
    component: CatalogRedirections,
    path: '/catalog',
    title: 'Babylon | Catalog',
  },
  {
    component: Services,
    path: '/services/:namespace/:name/:tab',
    title: 'Babylon | My Services',
  },
  {
    component: Services,
    path: '/services/:namespace/:name',
    title: 'Babylon | My Services',
  },
  {
    component: Services,
    path: '/services/:namespace',
    title: 'Babylon | My Services',
  },
  {
    component: Services,
    path: '/services',
    title: 'Babylon | My Services',
  },
  // Catalog item orders (GPTEINFRA-18190).
  {
    component: OrderPlacing,
    path: '/orders/:namespace/:name/placing',
    title: 'Babylon | Placing order',
  },
  {
    component: OrderDetail,
    path: '/orders/:namespace/:name',
    title: 'Babylon | Order',
  },
  // Orders in progress are listed with the services on My Services.
  {
    component: OrdersRedirect,
    path: '/orders',
    title: 'Babylon | My Services',
  },
  {
    component: ManagerApprovals,
    path: '/approvals/:orderUid',
    title: 'Babylon | Approval request',
  },
  {
    component: ManagerApprovals,
    path: '/approvals',
    title: 'Babylon | Approvals',
  },
  {
    component: AdminApprovals,
    path: '/admin/approvals/:orderUid',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: AdminApprovals,
    path: '/admin/approvals',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: Activity,
    path: '/activity',
    title: 'Babylon | My Activity',
  },
  {
    component: WhiteGloveCreate,
    path: '/white-glove/create',
    title: 'Babylon | New White Glove Request',
  },
  {
    component: WhiteGloveDetail,
    path: '/white-glove/:namespace/:name',
    title: 'Babylon | White Glove Request',
  },
  {
    component: WhiteGloveList,
    path: '/white-glove',
    title: 'Babylon | White Glove Requests',
  },
  {
    component: MultiWorkshopCreate,
    path: '/multi-workshop/create',
    title: 'Babylon | Create Multi Asset Workshop',
  },
  {
    component: MultiWorkshopDetail,
    path: '/multi-workshop/:namespace/:name',
    title: 'Babylon | Multi Asset Workshop Details',
  },
  {
    component: MultiWorkshopList,
    path: '/multi-workshop/:namespace',
    title: 'Babylon | Multi Asset Workshop',
  },
  {
    component: MultiWorkshopList,
    path: '/multi-workshop',
    title: 'Babylon | Multi Asset Workshop',
  },
  {
    component: WorkshopsItem,
    path: '/workshops/:namespace/:name/:tab',
    title: 'Babylon | Workshops',
  },
  {
    component: WorkshopsItem,
    path: '/workshops/:namespace/:name',
    title: 'Babylon | Workshops',
  },
  {
    component: SelfPacedLabItem,
    path: '/selfpacedlabs/:namespace/:name/:tab',
    title: 'Babylon | Self-Paced Labs',
  },
  {
    component: SelfPacedLabItem,
    path: '/selfpacedlabs/:namespace/:name',
    title: 'Babylon | Self-Paced Labs',
  },
  {
    component: ResourceClaims,
    path: '/admin/resourceclaims/:namespace',
    title: 'Babylon | ResourceClaims',
  },
  {
    component: ResourceClaims,
    path: '/admin/resourceclaims',
    title: 'Babylon | ResourceClaims',
  },
  {
    component: WorkshopsList,
    path: '/admin/workshops/:namespace',
    title: 'Babylon | Workshops',
  },
  {
    component: WorkshopsList,
    path: '/admin/workshops',
    title: 'Babylon | Workshops',
  },

  {
    component: SelfPacedLabsList,
    path: '/admin/selfpacedlabs/:namespace',
    title: 'Babylon | Self-Paced Labs',
    accessControl: 'admin',
  },
  {
    component: SelfPacedLabsList,
    path: '/admin/selfpacedlabs',
    title: 'Babylon | Self-Paced Labs',
    accessControl: 'admin',
  },
  {
    component: MultiWorkshopsList,
    path: '/admin/multiworkshops/:namespace',
    title: 'Babylon | Multi Asset Workshop',
    accessControl: 'admin',
  },
  {
    component: MultiWorkshopsList,
    path: '/admin/multiworkshops',
    title: 'Babylon | Multi Asset Workshop',
    accessControl: 'admin',
  },
  {
    component: Ops,
    path: '/admin/ops/:namespace',
    title: 'Babylon | Workshop Control',
    accessControl: 'admin',
  },
  {
    component: WhiteGloveDetail,
    path: '/admin/white-glove-requests/:namespace/:name',
    title: 'Babylon | White Glove Request',
    accessControl: 'admin',
  },
  {
    component: WhiteGloveAdminList,
    path: '/admin/white-glove-requests',
    title: 'Babylon | White Glove Requests',
    accessControl: 'admin',
  },
  {
    component: Ops,
    path: '/admin/ops',
    title: 'Babylon | Workshop Control',
    accessControl: 'admin',
  },
  {
    component: SystemStatus,
    path: '/admin/system-status',
    title: 'Babylon | System Status',
    accessControl: 'admin',
  },

  {
    component: AnarchyActionInstance,
    path: '/admin/anarchyactions/:namespace/:name/:tab',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: AnarchyActionInstance,
    path: '/admin/anarchyactions/:namespace/:name',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: AnarchyActions,
    path: '/admin/anarchyactions/:namespace',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: AnarchyActions,
    path: '/admin/anarchyactions',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: AnarchyGovernorInstance,
    path: '/admin/anarchygovernors/:namespace/:name/:tab',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: AnarchyGovernorInstance,
    path: '/admin/anarchygovernors/:namespace/:name',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: AnarchyGovernors,
    path: '/admin/anarchygovernors/:namespace',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: AnarchyGovernors,
    path: '/admin/anarchygovernors',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: AnarchyRunInstance,
    path: '/admin/anarchyruns/:namespace/:name/:tab',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: AnarchyRunInstance,
    path: '/admin/anarchyruns/:namespace/:name',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: AnarchyRuns,
    path: '/admin/anarchyruns/:namespace',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: AnarchyRuns,
    path: '/admin/anarchyruns',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: AnarchySubjectInstance,
    path: '/admin/anarchysubjects/:namespace/:name/:tab',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: AnarchySubjectInstance,
    path: '/admin/anarchysubjects/:namespace/:name',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: AnarchySubjects,
    path: '/admin/anarchysubjects/:namespace',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: AnarchySubjects,
    path: '/admin/anarchysubjects',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: ResourceHandleInstance,
    path: '/admin/resourcehandles/:name/:tab',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: ResourceHandleInstance,
    path: '/admin/resourcehandles/:name',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: ResourceHandles,
    path: '/admin/resourcehandles',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: ResourcePoolInstance,
    path: '/admin/resourcepools/:name/:tab',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: ResourcePoolInstance,
    path: '/admin/resourcepools/:name',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: ResourcePools,
    path: '/admin/resourcepools',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: ResourceProviderInstance,
    path: '/admin/resourceproviders/:name/:tab',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: ResourceProviderInstance,
    path: '/admin/resourceproviders/:name',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: ResourceProviders,
    path: '/admin/resourceproviders',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: TenantClusterPoolInstance,
    path: '/admin/tenantclusterpools/:namespace/:name/:tab',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: TenantClusterPoolInstance,
    path: '/admin/tenantclusterpools/:namespace/:name',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: TenantClusterPools,
    path: '/admin/tenantclusterpools',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: CatalogItemAdmin,
    path: '/admin/catalogitems/:namespace/:name',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: IncidentsPage,
    path: '/admin/incidents',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: RatingsPage,
    path: '/admin/ratings',
    title: 'Babylon | Admin',
    accessControl: 'admin',
  },
  {
    component: WhatsNew,
    path: '/whats-new',
    title: "Babylon | What's New",
  },
  {
    component: WhatsNew,
    path: '/whats-new/:pageId',
    title: "Babylon | What's New",
  },
];
const publicRoutes: IAppRoute[] = [
  {
    component: Workshop,
    path: '/workshop/:workshopId',
    title: 'Workshop | Babylon',
  },
  {
    component: SelfPacedLab,
    path: '/selfpacedlab/:selfPacedLabId',
    title: 'Self-Paced Lab | Babylon',
  },
  {
    component: MultiWorkshopLanding,
    path: '/event/:multiWorkshopId',
    title: 'Babylon | Multi-Workshop',
  },
  {
    component: SupportPage,
    path: '/support',
    title: 'Solution Support: Service Level | Babylon',
  },
];

const _Routes: React.FC = () => {
  return (
    <Routes>
      {publicRoutes.map(({ path, component: Component, title }: IAppRoute) => (
        <Route
          path={path}
          element={
            <Suspense key={path} fallback={<LoadingSection />}>
              <ErrorBoundary
                FallbackComponent={NotFound}
                onError={(err) => window['newrelic'] && window['newrelic'].noticeError(err)}
              >
                <Component title={title} />
              </ErrorBoundary>
            </Suspense>
          }
          key={`public-routes-${path}`}
        />
      ))}
      {appRoutes.map(({ path, component: Component, title, accessControl }: IAppRoute) => (
        <Route
          path={path}
          key={`app-routes-${path}`}
          element={
            <AppLayout title={title} accessControl={accessControl}>
              {/* key per route: a fresh Suspense boundary shows its fallback even inside the
                  router's startTransition, instead of holding the previous page until data loads */}
              <Suspense key={path} fallback={<LoadingSection />}>
                <ErrorBoundary
                  FallbackComponent={NotFound}
                  onError={(err) => window['newrelic'] && window['newrelic'].noticeError(err)}
                >
                  <Component />
                </ErrorBoundary>
              </Suspense>
            </AppLayout>
          }
        />
      ))}
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
};

export default _Routes;

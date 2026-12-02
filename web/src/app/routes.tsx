import { lazy } from 'react'
import { Navigate, type RouteObject } from 'react-router'
import { Allow, PublicOnly, RequireManageArea, RequireRole, RequireSalesArea } from './guards'
import { PortalLayout } from './layouts/PortalLayout'
import { PublicLayout } from './layouts/PublicLayout'
import { RootLayout } from './layouts/RootLayout'
import { NotFoundPage } from './pages/NotFoundPage'
import { RouteErrorPage } from './pages/RouteErrorPage'

/**
 * Every screen in the app, in one place.
 *
 * Real pages are loaded with `lazy(() => import(...))`, so each screen's code
 * downloads only when someone opens it.
 */

// Public
const LandingPage = lazy(() => import('@/features/landing/LandingPage'))
const OwnerLoginPage = lazy(() => import('@/features/auth/OwnerLoginPage'))
const StaffLoginPage = lazy(() => import('@/features/auth/StaffLoginPage'))
const RegisterPage = lazy(() => import('@/features/auth/RegisterPage'))
const ForgotPasswordPage = lazy(() => import('@/features/auth/ForgotPasswordPage'))
const ResetPasswordPage = lazy(() => import('@/features/auth/ResetPasswordPage'))
const PrivacyPage = lazy(() => import('@/features/legal/PrivacyPage'))
const SupportPage = lazy(() => import('@/features/legal/SupportPage'))
const SuspendedPage = lazy(() => import('@/features/auth/SuspendedPage'))

// Selling (staff and owners)
const NewOrderPage = lazy(() => import('@/features/orders/NewOrderPage'))
const OrderSuccessPage = lazy(() => import('@/features/orders/OrderSuccessPage'))
const OfflineSalePage = lazy(() => import('@/features/offline/OfflineSalePage'))
const MyOrdersPage = lazy(() => import('@/features/orders/MyOrdersPage'))
const OrderDetailPage = lazy(() => import('@/features/orders/OrderDetailPage'))
const StaffItemsPage = lazy(() => import('@/features/items/StaffItemsPage'))
const ProfilePage = lazy(() => import('@/features/profile/ProfilePage'))

// Owner
const OwnerHomePage = lazy(() => import('@/features/business/OwnerHomePage'))
const OwnerOrdersPage = lazy(() => import('@/features/orders/OwnerOrdersPage'))
const OwnerItemsPage = lazy(() => import('@/features/items/OwnerItemsPage'))
const ItemFormPage = lazy(() => import('@/features/items/ItemFormPage'))
const ItemDetailPage = lazy(() => import('@/features/items/ItemDetailPage'))
const CategoriesPage = lazy(() => import('@/features/items/CategoriesPage'))
const RestockPage = lazy(() => import('@/features/stock/RestockPage'))
const AdjustStockPage = lazy(() => import('@/features/stock/AdjustStockPage'))
const LedgerPage = lazy(() => import('@/features/stock/LedgerPage'))
const TransfersPage = lazy(() => import('@/features/transfers/TransfersPage'))
const NewTransferPage = lazy(() => import('@/features/transfers/NewTransferPage'))
const TransferDetailPage = lazy(() => import('@/features/transfers/TransferDetailPage'))
const StaffListPage = lazy(() => import('@/features/staff/StaffListPage'))
const StaffDetailPage = lazy(() => import('@/features/staff/StaffDetailPage'))
const CreateStaffPage = lazy(() => import('@/features/staff/CreateStaffPage'))
const BusinessSettingsPage = lazy(() => import('@/features/settings/BusinessSettingsPage'))
const MorePage = lazy(() => import('@/features/settings/MorePage'))
const BranchesPage = lazy(() => import('@/features/branches/BranchesPage'))
const BranchFormPage = lazy(() => import('@/features/branches/BranchFormPage'))
const BranchDetailPage = lazy(() => import('@/features/branches/BranchDetailPage'))
const HelpPage = lazy(() => import('@/features/settings/HelpPage'))
const ReportsPage = lazy(() => import('@/features/reports/ReportsPage'))
const SuppliesPage = lazy(() => import('@/features/supplies/SuppliesPage'))
const SupplyFormPage = lazy(() => import('@/features/supplies/SupplyFormPage'))
const SupplyDetailPage = lazy(() => import('@/features/supplies/SupplyDetailPage'))

// Super-admin. Only downloaded after the guard has let the super-admin in.
const AdminBusinessesPage = lazy(() => import('@/features/admin/AdminBusinessesPage'))
const AdminBusinessDetailPage = lazy(() => import('@/features/admin/AdminBusinessDetailPage'))
const AdminCodesPage = lazy(() => import('@/features/admin/AdminCodesPage'))
const GenerateCodePage = lazy(() => import('@/features/admin/GenerateCodePage'))

// The design gallery is for development only. This import is removed from production builds.
const devRoutes: RouteObject[] = import.meta.env.DEV
  ? [
      {
        path: 'dev/gallery',
        Component: lazy(() => import('@/features/dev/GalleryPage')),
      },
    ]
  : []

export const routes: RouteObject[] = [
  {
    element: <RootLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      // Public screens. Signed-in people are redirected to their own home.
      {
        element: <PublicOnly />,
        children: [
          // The website's front page: full width, with its own header and footer.
          { index: true, Component: LandingPage },
          {
            element: <PublicLayout />,
            children: [
              { path: 'login/owner', Component: OwnerLoginPage },
              { path: 'login/staff', Component: StaffLoginPage },
              { path: 'register', Component: RegisterPage },
              { path: 'forgot-password', Component: ForgotPasswordPage },
            ],
          },
        ],
      },
      // Reading pages anyone can open, signed in or not.
      { path: 'privacy', Component: PrivacyPage },
      { path: 'support', Component: SupportPage },
      {
        element: <PublicLayout />,
        children: [
          // An owner's one-time reset link signs them in, so this is not "visitors only".
          { path: 'reset-password', Component: ResetPasswordPage },
          { path: 'suspended', element: <SuspendedPage fallbackReason="suspended" /> },
          { path: 'access-ended', element: <SuspendedPage fallbackReason="access_ended" /> },
          ...devRoutes,
        ],
      },

      // Staff portal: sales staff take orders.
      {
        path: 'staff',
        element: <RequireSalesArea />,
        children: [
          {
            element: <PortalLayout portal="staff" />,
            children: [
              { index: true, element: <Navigate to="new-order" replace /> },
              { path: 'new-order', Component: NewOrderPage },
              { path: 'orders', Component: MyOrdersPage },
              { path: 'orders/:orderId', Component: OrderDetailPage },
              { path: 'orders/:orderId/done', Component: OrderSuccessPage },
              { path: 'orders/offline/:clientOrderId', Component: OfflineSalePage },
              { path: 'items', Component: StaffItemsPage },
              { path: 'profile', Component: ProfilePage },
            ],
          },
        ],
      },

      // Owner portal: full control of one business. Managers, inventory staff and
      // viewers use it too, each screen only as their role allows.
      {
        path: 'owner',
        element: <RequireManageArea />,
        children: [
          {
            element: <PortalLayout portal="owner" />,
            children: [
              { index: true, element: <Navigate to="dashboard" replace /> },
              {
                path: 'dashboard',
                element: (
                  <Allow action="view_sales">
                    <OwnerHomePage />
                  </Allow>
                ),
              },
              {
                path: 'new-order',
                element: (
                  <Allow action="sell">
                    <NewOrderPage />
                  </Allow>
                ),
              },
              {
                path: 'orders',
                element: (
                  <Allow action="view_sales">
                    <OwnerOrdersPage />
                  </Allow>
                ),
              },
              {
                path: 'orders/:orderId',
                element: (
                  <Allow action="view_sales">
                    <OrderDetailPage />
                  </Allow>
                ),
              },
              {
                path: 'orders/:orderId/done',
                element: (
                  <Allow action="sell">
                    <OrderSuccessPage />
                  </Allow>
                ),
              },
              {
                path: 'orders/offline/:clientOrderId',
                element: (
                  <Allow action="sell">
                    <OfflineSalePage />
                  </Allow>
                ),
              },
              {
                path: 'items',
                element: (
                  <Allow action="work">
                    <OwnerItemsPage />
                  </Allow>
                ),
              },
              {
                path: 'items/new',
                element: (
                  <Allow action="owner">
                    <ItemFormPage />
                  </Allow>
                ),
              },
              {
                path: 'items/categories',
                element: (
                  <Allow action="owner">
                    <CategoriesPage />
                  </Allow>
                ),
              },
              {
                path: 'items/:itemId',
                element: (
                  <Allow action="work">
                    <ItemDetailPage />
                  </Allow>
                ),
              },
              {
                path: 'items/:itemId/edit',
                element: (
                  <Allow action="owner">
                    <ItemFormPage />
                  </Allow>
                ),
              },
              {
                path: 'items/:itemId/adjust',
                element: (
                  <Allow action="stock">
                    <AdjustStockPage />
                  </Allow>
                ),
              },
              {
                path: 'supplies',
                element: (
                  <Allow action="work">
                    <SuppliesPage />
                  </Allow>
                ),
              },
              {
                path: 'supplies/new',
                element: (
                  <Allow action="owner">
                    <SupplyFormPage />
                  </Allow>
                ),
              },
              {
                path: 'supplies/:supplyId',
                element: (
                  <Allow action="work">
                    <SupplyDetailPage />
                  </Allow>
                ),
              },
              {
                path: 'supplies/:supplyId/edit',
                element: (
                  <Allow action="owner">
                    <SupplyFormPage />
                  </Allow>
                ),
              },
              {
                path: 'supplies/:supplyId/adjust',
                element: (
                  <Allow action="stock">
                    <AdjustStockPage />
                  </Allow>
                ),
              },
              {
                path: 'restock',
                element: (
                  <Allow action="stock">
                    <RestockPage />
                  </Allow>
                ),
              },
              {
                path: 'ledger',
                element: (
                  <Allow action="view_stock">
                    <LedgerPage />
                  </Allow>
                ),
              },
              {
                path: 'transfers',
                element: (
                  <Allow action="view_stock">
                    <TransfersPage />
                  </Allow>
                ),
              },
              {
                path: 'transfers/new',
                element: (
                  <Allow action="stock">
                    <NewTransferPage />
                  </Allow>
                ),
              },
              {
                path: 'transfers/:transferId',
                element: (
                  <Allow action="view_stock">
                    <TransferDetailPage />
                  </Allow>
                ),
              },
              {
                path: 'staff',
                element: (
                  <Allow action="manage_staff">
                    <StaffListPage />
                  </Allow>
                ),
              },
              {
                path: 'staff/new',
                element: (
                  <Allow action="owner">
                    <CreateStaffPage />
                  </Allow>
                ),
              },
              {
                path: 'staff/:staffId',
                element: (
                  <Allow action="manage_staff">
                    <StaffDetailPage />
                  </Allow>
                ),
              },
              {
                path: 'settings',
                element: (
                  <Allow action="owner">
                    <BusinessSettingsPage />
                  </Allow>
                ),
              },
              {
                path: 'branches',
                element: (
                  <Allow action="owner">
                    <BranchesPage />
                  </Allow>
                ),
              },
              {
                path: 'branches/new',
                element: (
                  <Allow action="owner">
                    <BranchFormPage />
                  </Allow>
                ),
              },
              {
                path: 'branches/:branchId',
                element: (
                  <Allow action="owner">
                    <BranchDetailPage />
                  </Allow>
                ),
              },
              {
                path: 'branches/:branchId/edit',
                element: (
                  <Allow action="owner">
                    <BranchFormPage />
                  </Allow>
                ),
              },
              {
                path: 'reports',
                element: (
                  <Allow action="view_sales">
                    <ReportsPage />
                  </Allow>
                ),
              },
              {
                path: 'more',
                element: (
                  <Allow action="work">
                    <MorePage />
                  </Allow>
                ),
              },
              {
                path: 'help',
                element: (
                  <Allow action="work">
                    <HelpPage />
                  </Allow>
                ),
              },
              {
                path: 'profile',
                element: (
                  <Allow action="work">
                    <ProfilePage />
                  </Allow>
                ),
              },
            ],
          },
        ],
      },

      // Super-admin area: hidden. Everyone else gets the normal "page not found".
      {
        path: 'admin',
        element: <RequireRole allow={['super_admin']} hidden />,
        children: [
          {
            element: <PortalLayout portal="admin" />,
            children: [
              { index: true, element: <Navigate to="businesses" replace /> },
              { path: 'businesses', Component: AdminBusinessesPage },
              { path: 'businesses/:businessId', Component: AdminBusinessDetailPage },
              { path: 'codes', Component: AdminCodesPage },
              { path: 'codes/new', Component: GenerateCodePage },
            ],
          },
        ],
      },

      { path: '*', element: <NotFoundPage /> },
    ],
  },
]

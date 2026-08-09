const routeDefinitions = [
  { id: "desktopStatus", method: "GET", path: "/app-status" },
  { id: "desktopAdminPage", method: "GET", path: "/admin" },
  { id: "desktopAdminApps", method: "GET", path: "/admin/api/apps" },
  { id: "desktopAdminState", method: "GET", path: "/admin/api/state" },
  { id: "desktopUpdateApp", method: "POST", path: "/admin/api/app" },
  { id: "desktopUpdateDevice", method: "POST", path: "/admin/api/device" },
  { id: "desktopUpdatePassword", method: "POST", path: "/admin/api/password" },
  { id: "desktopUpdateDevicePassword", method: "POST", path: "/admin/api/device/password" },
  { id: "desktopDeleteApp", method: "POST", path: "/admin/api/app/delete" },
  { id: "accountingLicenseCheck", method: "POST", path: "/api/license/check" },
  { id: "health", method: "GET", path: "/api/health" },
  { id: "register", method: "POST", path: "/api/auth/register" },
  { id: "login", method: "POST", path: "/api/auth/login" },
  { id: "logout", method: "POST", path: "/api/auth/logout" },
  { id: "operationsDashboard", method: "GET", path: "/api/operations/dashboard" },
  { id: "endOfDaySnapshotsList", method: "GET", path: "/api/operations/end-of-day-snapshots" },
  { id: "endOfDaySnapshotCreate", method: "POST", path: "/api/operations/end-of-day-snapshots" },
  { id: "operationsOrdersList", method: "GET", paths: ["/api/operations/orders", "/api/orders"] },
  { id: "operationsAnalytics", method: "GET", path: "/api/operations/analytics" },
  { id: "operationsReferenceData", method: "GET", path: "/api/operations/reference-data" },
  { id: "operationsSummary", method: "GET", path: "/api/operations/summary" },
  { id: "timeStandardsList", method: "GET", path: "/api/operations/time-standards" },
  { id: "timeStandardsUpdate", method: "PUT", path: "/api/operations/time-standards" },
  { id: "areaClustersList", method: "GET", path: "/api/operations/area-clusters" },
  { id: "areaClustersUpdate", method: "PUT", path: "/api/operations/area-clusters" },
  { id: "assignmentSettingsGet", method: "GET", path: "/api/operations/assignment-settings" },
  { id: "assignmentSettingsUpdate", method: "PUT", path: "/api/operations/assignment-settings" },
  { id: "ordersImport", method: "POST", path: "/api/operations/orders/import" },
  { id: "ordersReplaceDate", method: "POST", path: "/api/operations/orders/replace-date" },
  { id: "ordersAutoAssign", method: "POST", path: "/api/operations/orders/auto-assign" },
  { id: "vpsOrdersAutoAssign", method: "POST", path: "/api/internal/operations/orders/auto-assign" },
  { id: "ordersRematchExcelCodes", method: "POST", path: "/api/operations/orders/rematch-excel-codes" },
  { id: "ordersAssignmentReview", method: "GET", path: "/api/operations/orders/assignment-review" },
  { id: "ordersAutoUnassign", method: "POST", path: "/api/operations/orders/auto-unassign" },
  { id: "operationsAnnouncementCreate", method: "POST", path: "/api/operations/announcements" },
  { id: "customerServiceCustomerFile", method: "GET", path: "/api/customer-service/customer-file" },
  { id: "customerServiceComplaintsList", method: "GET", path: "/api/customer-service/complaints" },
  { id: "customerServiceComplaintCreate", method: "POST", path: "/api/customer-service/complaints" },
  { id: "whatsappWebhookVerify", method: "GET", path: "/api/whatsapp/webhook" },
  { id: "whatsappWebhookReceive", method: "POST", path: "/api/whatsapp/webhook" },
  { id: "whatsappStatus", method: "GET", path: "/api/whatsapp/status" },
  { id: "whatsappSendByReference", method: "POST", path: "/api/operations/whatsapp/send" },
  { id: "technicianRuntime", method: "GET", path: "/api/technician/runtime" },
  { id: "kumeeltechAppStatus", method: "GET", path: "/api/kumeeltech/app-status" },
  { id: "technicianSyncProcess", method: "POST", path: "/api/technician/sync/process" },
  { id: "technicianOrders", method: "GET", path: "/api/technician/orders" },
  { id: "technicianZamilWorkOrderSearch", method: "GET", path: "/api/technician/work-orders/search" },
  { id: "technicianZamilWorkOrderGet", method: "GET", pattern: /^\/api\/technician\/work-orders\/([^/]+)$/ },
  { id: "technicianZamilInstalled", method: "POST", pattern: /^\/api\/technician\/work-orders\/([^/]+)\/installed$/ },
  { id: "technicianZamilVerifyOtp", method: "POST", pattern: /^\/api\/technician\/work-orders\/([^/]+)\/verify-installation-otp$/ },
  { id: "technicianInstallationPhotosUpload", method: "POST", pattern: /^\/api\/technician\/work-orders\/([^/]+)\/installation-photos$/ },
  { id: "orderMessagesGet", method: "GET", pattern: /^\/api\/operations\/orders\/([^/]+)\/messages$/ },
  { id: "orderMessagesSend", method: "POST", pattern: /^\/api\/operations\/orders\/([^/]+)\/messages$/ },
  { id: "orderWhatsAppChatGet", method: "GET", pattern: /^\/api\/operations\/orders\/([^/]+)\/whatsapp-chat$/ },
  { id: "orderWhatsAppChatSend", method: "POST", pattern: /^\/api\/operations\/orders\/([^/]+)\/whatsapp-chat$/ },
  { id: "importJobCreate", method: "POST", path: "/api/operations/orders/import-jobs" },
  { id: "importJobProcess", method: "POST", pattern: /^\/api\/operations\/orders\/import-jobs\/([^/]+)\/process$/ },
  { id: "importJobGet", method: "GET", pattern: /^\/api\/operations\/orders\/import-jobs\/([^/]+)$/ },
  { id: "operationsOrderGet", method: "GET", pattern: /^\/api\/operations\/orders\/([^/]+)$/ },
  { id: "excelPreviewUpload", method: "POST", paths: ["/api/operations/excel-import/preview-upload", "/api/operations/excel-import/upload"] },
  { id: "operationsOrderCreate", method: "POST", path: "/api/operations/orders" },
  { id: "technicianCreate", method: "POST", path: "/api/operations/technicians" },
  { id: "technicianUpdate", method: "PUT", pattern: /^\/api\/operations\/technicians\/([^/]+)$/ },
  { id: "technicianDelete", method: "DELETE", pattern: /^\/api\/operations\/technicians\/([^/]+)$/ },
  { id: "technicianOrders", method: "GET", path: "/api/operations/technician/orders" },
  { id: "notificationsList", method: "GET", path: "/api/notifications" },
  { id: "fcmTokenRegister", method: "POST", path: "/api/notifications/fcm-token" },
  { id: "notificationsConfig", method: "GET", path: "/api/notifications/config" },
  { id: "notificationsReadAll", method: "PUT", path: "/api/notifications/read-all" },
  { id: "notificationRead", method: "PUT", pattern: /^\/api\/notifications\/([^/]+)\/read$/ },
  { id: "orderStatusUpdate", method: "PUT", pattern: /^\/api\/operations\/orders\/([^/]+)\/status$/ },
  { id: "ordersStatusBatchUpdate", method: "POST", path: "/api/operations/orders/status-updates" },
  { id: "ordersSyncFromAndroid", method: "POST", path: "/api/operations/orders/sync-from-android" },
  { id: "providerSyncOrders", method: "POST", path: "/api/provider-sync/orders" },
  { id: "orderCloseRequest", method: "POST", pattern: /^\/api\/operations\/orders\/([^/]+)\/close-request$/ },
  { id: "orderCloseOtp", method: "POST", pattern: /^\/api\/operations\/orders\/([^/]+)\/close-otp$/ },
  { id: "orderCloseApprove", method: "POST", pattern: /^\/api\/operations\/orders\/([^/]+)\/close-approve$/ },
  { id: "orderCancel", method: "POST", pattern: /^\/api\/operations\/orders\/([^/]+)\/cancel$/ },
  { id: "technicianAvailabilityUpdate", method: "PUT", pattern: /^\/api\/operations\/technicians\/([^/]+)\/status$/ },
  { id: "orderExtrasUpdate", method: "PUT", pattern: /^\/api\/operations\/orders\/([^/]+)\/extras$/ },
  { id: "orderPhotoUpload", method: "POST", pattern: /^\/api\/operations\/orders\/([^/]+)\/photos$/ },
  { id: "orderPhotoView", method: "GET", pattern: /^\/api\/operations\/order-photos\/([^/]+)\/view$/ },
  { id: "pushNotification", method: "POST", path: "/api/notifications/push" },
  { id: "pushSubscribe", method: "POST", path: "/api/notifications/subscribe" },
  { id: "orderUpdate", method: "PUT", pattern: /^\/api\/operations\/orders\/([^/]+)$/ },
  { id: "compactOrderPatch", method: "PATCH", pattern: /^\/api\/orders\/([^/]+)$/ },
  { id: "productsList", method: "GET", path: "/api/products" },
  { id: "footerSettings", method: "GET", path: "/api/footer" },
  { id: "homeSettings", method: "GET", path: "/api/home-settings" },
  { id: "productCreate", method: "POST", path: "/api/products" },
  { id: "productGet", method: "GET", pattern: /^\/api\/products\/([^/]+)$/ },
  { id: "productUpdate", method: "PUT", pattern: /^\/api\/products\/([^/]+)$/ },
  { id: "productDelete", method: "DELETE", pattern: /^\/api\/products\/([^/]+)$/ },
  { id: "adminProductsList", method: "GET", path: "/api/admin/products" },
  { id: "adminFooterGet", method: "GET", path: "/api/admin/footer" },
  { id: "adminFooterUpdate", method: "PUT", path: "/api/admin/footer" },
  { id: "adminHomeGet", method: "GET", path: "/api/admin/home-settings" },
  { id: "adminHomeUpdate", method: "PUT", path: "/api/admin/home-settings" },
  { id: "adminUsersList", method: "GET", path: "/api/admin/users" },
  { id: "adminUserCreate", method: "POST", path: "/api/admin/users" },
  { id: "adminUserUpdate", method: "PUT", pattern: /^\/api\/admin\/users\/([^/]+)$/ },
  { id: "adminAuditSummary", method: "GET", path: "/api/admin/audit-summary" },
  { id: "adminAuditLogs", method: "GET", path: "/api/admin/audit-logs" },
  { id: "adminMonitoringSummary", method: "GET", path: "/api/admin/monitoring/summary" },
  { id: "adminKumeeltechAppControlGet", method: "GET", path: "/api/admin/kumeeltech/app-control" },
  { id: "adminKumeeltechAppControlUpdate", method: "PUT", path: "/api/admin/kumeeltech/app-control" },
  { id: "adminKumeeltechDevicesList", method: "GET", path: "/api/admin/kumeeltech/devices" },
  { id: "adminKumeeltechDeviceUpdate", method: "PUT", pattern: /^\/api\/admin\/kumeeltech\/devices\/([^/]+)$/ },
  { id: "adminOrderSourcesGet", method: "GET", path: "/api/admin/order-sources" },
  { id: "adminOrderSourceDiagnostics", method: "GET", pattern: /^\/api\/admin\/order-sources\/([^/]+)\/diagnostics$/ },
  { id: "adminOrderSourceUpdate", method: "PUT", pattern: /^\/api\/admin\/order-sources\/([^/]+)$/ },
  { id: "adminOrderSourceSync", method: "POST", pattern: /^\/api\/admin\/order-sources\/([^/]+)\/sync$/ },
  { id: "adminOrderSourceQueueProcess", method: "POST", pattern: /^\/api\/admin\/order-sources\/([^/]+)\/queue\/process$/ },
  { id: "bookingCreate", method: "POST", path: "/api/bookings" },
  { id: "userOrdersList", method: "GET", path: "/api/bookings" },
  { id: "userOrderGet", method: "GET", pattern: /^\/api\/(?:bookings|orders)\/([^/]+)$/ },
  { id: "bookingCancel", method: "PUT", pattern: /^\/api\/bookings\/([^/]+)\/cancel$/ },
  { id: "cartCheckout", method: "POST", path: "/api/cart/checkout" },
  { id: "adminBookingsList", method: "GET", path: "/api/admin/bookings" },
  { id: "adminBookingUpdate", method: "PUT", pattern: /^\/api\/admin\/bookings\/([^/]+)$/ },
];

export function matchRoute(path, method) {
  const normalizedMethod = String(method || "").toUpperCase();

  for (const route of routeDefinitions) {
    if (route.method !== normalizedMethod) {
      continue;
    }

    if (route.path && route.path === path) {
      return { id: route.id, params: {} };
    }

    if (route.paths && route.paths.includes(path)) {
      return { id: route.id, params: {} };
    }

    if (route.pattern) {
      const match = path.match(route.pattern);
      if (match) {
        return { id: route.id, params: { id: match[1] } };
      }
    }
  }

  return { id: "notFound", params: {} };
}

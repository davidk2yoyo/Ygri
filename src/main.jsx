// src/main.jsx
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import ProtectedRoute from "./ProtectedRoute";
import InspectorProtectedRoute from "./InspectorProtectedRoute";
import Layout from "./Layout";
import InspectorLayout from "./InspectorLayout";
import LoginPage from "./pages/LoginPage";
import InspectorLoginPage from "./pages/InspectorLoginPage";
import DashboardPage from "./pages/DashboardPage";
import MapPage from "./pages/MapPage";
import ProjectsPage from "./pages/ProjectsPage";
import ClientsPage from "./pages/ClientsPage";
import FilesPage from "./pages/FilesPage";
import InvoicesPage from "./pages/InvoicesPage";
import SuppliersPage from "./pages/SuppliersPage";
import SettingsPage from "./pages/SettingsPage";
import TasksPage from "./pages/TasksPage";
import EmailThreadsPage from "./pages/EmailThreadsPage";
import ItemsPage from "./pages/ItemsPage";
import PublicQuotationPage from "./pages/PublicQuotationPage";
import AnnexEditorPage from "./pages/AnnexEditorPage";
import AnnexPublicPage from "./pages/AnnexPublicPage";
import PackingListEditorPage from "./pages/PackingListEditorPage";
import PurchaseOrdersPage from "./pages/PurchaseOrdersPage";
import ClientOrdersPage from "./pages/ClientOrdersPage";
import ClientDocumentsPage from "./pages/ClientDocumentsPage";
import WarrantiesPage from "./pages/WarrantiesPage";
import CustomerAttentionPage from "./pages/CustomerAttentionPage";
import SubirPedidoPage from "./portal/sections/SubirPedidoPage";
import PedidoDetailPage from "./portal/sections/PedidoDetailPage";
import PurchaseOrderNewPage from "./pages/PurchaseOrderNewPage";
import PurchaseOrderDetailPage from "./pages/PurchaseOrderDetailPage";
import InspectionReportsPage from "./pages/InspectionReportsPage";
import InspectionReportEditorPage from "./pages/InspectionReportEditorPage";
import InspectionReportPublicPage from "./pages/InspectionReportPublicPage";
import CalendarPage from "./pages/CalendarPage";
import ShipmentsPage from "./pages/ShipmentsPage";
import AiManagementPage from "./pages/AiManagementPage";
import CopilotPage from "./pages/CopilotPage";
import { ClientPortalProvider } from "./portal/ClientPortalContext";
import ClientProtectedRoute from "./portal/ClientProtectedRoute";
import ClientLoginPage from "./portal/ClientLoginPage";
import ClientLayout from "./portal/ClientLayout";
import PortalDashboardPage from "./portal/sections/DashboardPage";
import MisOrdenesPage from "./portal/sections/MisOrdenesPage";
import GarantiasPage from "./portal/sections/GarantiasPage";
import ConsultasPage from "./portal/sections/ConsultasPage";
import ProveedoresPage from "./portal/sections/ProveedoresPage";
import MisEnviosPage from "./portal/sections/MisEnviosPage";
import AsistenteImportacionPage from "./portal/sections/AsistenteImportacionPage";
import ConsultarCotizacionesPage from "./portal/sections/ConsultarCotizacionesPage";
import DocumentosPage from "./portal/sections/DocumentosPage";
import MisReportesPage from "./portal/sections/MisReportesPage";
import "./index.css";
import "./lib/versionGuard";
import "./i18n";

ReactDOM.createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <ClientPortalProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/inspector/login" element={<InspectorLoginPage />} />
        <Route path="/q/:quoteNumber" element={<PublicQuotationPage />} />
        <Route path="/a/:annexNumber" element={<AnnexPublicPage />} />
        <Route path="/r/:reportNumber" element={<InspectionReportPublicPage />} />
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }>
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/map" element={<MapPage />} />
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/clients" element={<ClientsPage />} />
          <Route path="/files" element={<FilesPage />} />
          <Route path="/invoices" element={<InvoicesPage />} />
          <Route path="/suppliers" element={<SuppliersPage />} />
          <Route path="/tasks" element={<TasksPage />} />
          <Route path="/emails" element={<EmailThreadsPage />} />
          <Route path="/items" element={<ItemsPage />} />
          <Route path="/reports" element={<InspectionReportsPage />} />
          <Route path="/shipments" element={<ShipmentsPage />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/ai-management" element={<AiManagementPage />} />
          <Route path="/copilot" element={<CopilotPage />} />
          <Route path="/quotations/:quotationId/annex" element={<AnnexEditorPage />} />
          <Route path="/quotations/:quotationId/packing-list" element={<PackingListEditorPage />} />
          <Route path="/client-orders" element={<ClientOrdersPage />} />
          <Route path="/client-documents" element={<ClientDocumentsPage />} />
          <Route path="/warranties" element={<WarrantiesPage />} />
          <Route path="/attention" element={<CustomerAttentionPage />} />
          <Route path="/purchase-orders" element={<PurchaseOrdersPage />} />
          <Route path="/purchase-orders/new" element={<PurchaseOrderNewPage />} />
          <Route path="/purchase-orders/:id" element={<PurchaseOrderDetailPage />} />
        </Route>
        <Route path="/reports/:reportId/edit" element={
          <ProtectedRoute>
            <InspectionReportEditorPage />
          </ProtectedRoute>
        } />

        {/* ── Inspector Portal ── */}
        <Route path="/inspector" element={
          <InspectorProtectedRoute>
            <InspectorLayout>
              <InspectionReportsPage editPath="/inspector/reports" />
            </InspectorLayout>
          </InspectorProtectedRoute>
        } />
        <Route path="/inspector/reports/:reportId/edit" element={
          <InspectorProtectedRoute>
            <InspectorLayout>
              <InspectionReportEditorPage hidePortada={true} />
            </InspectorLayout>
          </InspectorProtectedRoute>
        } />

        {/* ── Client Portal ── */}
        <Route path="/clientes/login" element={<ClientLoginPage />} />
        <Route path="/clientes" element={
          <ClientProtectedRoute>
            <ClientLayout />
          </ClientProtectedRoute>
        }>
          <Route index element={<PortalDashboardPage />} />
<Route path="envios"    element={<MisEnviosPage />} />
          <Route path="ordenes"   element={<MisOrdenesPage />} />
          <Route path="pedidos" element={<SubirPedidoPage />} />
          <Route path="pedidos/:id" element={<PedidoDetailPage />} />
          <Route path="documentos" element={<DocumentosPage />} />
          <Route path="reportes"  element={<MisReportesPage />} />
          <Route path="garantias" element={<GarantiasPage />} />
          <Route path="consultas" element={<ConsultasPage />} />
          <Route path="proveedores" element={<ProveedoresPage />} />
          <Route path="asistente" element={<AsistenteImportacionPage />} />
          <Route path="cotizaciones-ia" element={<ConsultarCotizacionesPage />} />
        </Route>
      </Routes>
    </ClientPortalProvider>
  </BrowserRouter>
);

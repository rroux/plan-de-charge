import { Navigate, Route, Routes } from "react-router-dom";
import { StoreProvider } from "./store";
import Layout from "./components/Layout";
import Cockpit from "./pages/Cockpit";
import PlanPage from "./pages/Plan";
import Capacite from "./pages/Capacite";
import Referentiels from "./pages/Referentiels";
import { ModelEditor } from "./pages/Modeles";

export default function App() {
  return (
    <StoreProvider>
      <Layout>
        <Routes>
          <Route path="/" element={<Navigate to="/cockpit" replace />} />
          <Route path="/cockpit" element={<Cockpit />} />
          <Route path="/plan" element={<PlanPage />} />
          <Route path="/capacite" element={<Capacite />} />
          <Route path="/referentiels" element={<Navigate to="/referentiels/sources" replace />} />
          <Route path="/referentiels/modeles/:id" element={<ModelEditor />} />
          <Route path="/referentiels/:tab" element={<Referentiels />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Layout>
    </StoreProvider>
  );
}

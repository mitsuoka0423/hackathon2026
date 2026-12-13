import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { ClientForm } from "./ClientForm.tsx";
import "./summit.css";
import "./extra.css";

const clientToken = /^\/c\/([^/]+)\/?$/.exec(location.pathname)?.[1];

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<ErrorBoundary>{clientToken ? <ClientForm token={clientToken} /> : <App />}</ErrorBoundary>
	</StrictMode>,
);

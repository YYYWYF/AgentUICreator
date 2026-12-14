import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./host.css";

const root = document.getElementById("root");
if (!root) throw new Error("AGENT_UI_ROOT_MISSING");
createRoot(root).render(<StrictMode><App /></StrictMode>);

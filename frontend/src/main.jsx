import {
  StrictMode
} from "react";

import {
  createRoot
} from "react-dom/client";

import "./index.css";
import "./ui.css";

import App from "./App";
import { applyStoredTheme } from "./services/useTheme";

applyStoredTheme();


createRoot(
  document.getElementById(
    "root"
  )
).render(

  <StrictMode>
    <App />
  </StrictMode>

);
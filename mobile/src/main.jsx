// The bridge first: src/settings/cloud.js and src/auth/AuthContext.jsx look for
// window.fiksaSettings / window.fiksaAuth the moment they are evaluated.
import "./bridge";
import "../../src/ui/theme.css";
import "./mobile.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { AuthProvider } from "../../src/auth/AuthContext";
import App from "./App";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </React.StrictMode>,
);

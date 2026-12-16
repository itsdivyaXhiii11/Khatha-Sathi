import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
// Self-hosted signboard type (offline-safe), same faces as the app.
import "@fontsource/baloo-2/600.css";
import "@fontsource/baloo-2/700.css";
import "@fontsource/baloo-2/800.css";
import "@fontsource/baloo-tamma-2/600.css";
import "@fontsource/baloo-tamma-2/700.css";
import "@fontsource/baloo-tamma-2/800.css";
import "@fontsource/mukta/400.css";
import "@fontsource/mukta/600.css";
import "@fontsource/mukta/700.css";
import "@fontsource/noto-sans-kannada/400.css";
import "@fontsource/noto-sans-kannada/600.css";
import "@fontsource/noto-sans-kannada/700.css";
import Landing from "./Landing.jsx";
import Setup from "./Setup.jsx";
import "./landing.css";

// The supplied Chotu front-end: landing page at the root, shop Setup flow at
// #/setup (same-page hash routing, exactly like the original /setup route).
function Root() {
  const [route, setRoute] = useState(() => (window.location.hash.startsWith("#/setup") ? "setup" : "landing"));
  useEffect(() => {
    const onHash = () => {
      setRoute(window.location.hash.startsWith("#/setup") ? "setup" : "landing");
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return route === "setup" ? <Setup /> : <Landing />;
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
);

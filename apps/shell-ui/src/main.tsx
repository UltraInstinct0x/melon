import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { createHost } from "./host.js";
import "./tokens.css";
import "./styles.css";
import "./chrome.css";
import "./floating.css";

createRoot(document.getElementById("root")!).render(<App host={createHost()} />);

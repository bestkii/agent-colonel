import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { LocalApiProvider, StaticJsonProvider } from "./providers/snapshot.js";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Dashboard root is missing.");
const local = document.querySelector('meta[name="colonel-mode"]')?.getAttribute("content") === "local";
createRoot(root).render(<App provider={local ? new LocalApiProvider() : new StaticJsonProvider()} />);

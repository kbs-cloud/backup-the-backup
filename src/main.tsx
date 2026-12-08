import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { JobEditorWindow } from "./JobEditorWindow";

const params = new URLSearchParams(window.location.search);
const isJobEditor =
  (window as unknown as { __IS_JOB_EDITOR__?: boolean }).__IS_JOB_EDITOR__ === true ||
  params.get("window") === "job-editor";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isJobEditor ? <JobEditorWindow /> : <App />}
  </React.StrictMode>,
);

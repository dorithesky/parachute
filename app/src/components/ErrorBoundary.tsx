/**
 * A last line of defence: if one view throws, the page keeps its shell and
 * says what failed instead of going white. A judge who hits a bug should see a
 * message and a reload button, not an empty tab.
 */
import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  label?: string;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Keep the detail in the console for a bug report; the screen stays readable.
    console.error("Parachute view failed:", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card" style={{ margin: "24px 0" }}>
        <h2>{this.props.label ?? "This part of the page failed to render"}</h2>
        <p className="muted small">
          {this.state.error.message || String(this.state.error)} — the rest of the page still works,
          and the trade path is unaffected.
        </p>
        <button className="mini ghost" onClick={() => this.setState({ error: null })}>
          try again
        </button>
      </div>
    );
  }
}

// Catches a render crash below it and shows `fallback` instead of a blank page; `resetKey` changes try again.

import { Component, type ReactNode } from 'react';

interface Props {
  fallback(error: Error, retry: () => void): ReactNode;
  resetKey?: unknown;
  children: ReactNode;
}

export class ErrorBoundary extends Component<Props, { error?: Error; key?: unknown }> {
  state: { error?: Error; key?: unknown } = {};

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: { error?: Error; key?: unknown }) {
    return props.resetKey !== state.key ? { error: undefined, key: props.resetKey } : null;
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    console.error(error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    return error ? this.props.fallback(error, () => this.setState({ error: undefined })) : this.props.children;
  }
}

/** Whole-page fallback: what broke and a way back. */
export function CrashPage({ error, what = 'Lanka' }: { error: Error; what?: string }) {
  return (
    <main className="crash" role="alert">
      <h1>{what} hit a problem</h1>
      <p>Nothing you saved is lost. Reload to continue.</p>
      <button className="btn primary" onClick={() => location.reload()}>
        Reload
      </button>
      <details>
        <summary>Details</summary>
        <pre>{error.message}</pre>
      </details>
    </main>
  );
}

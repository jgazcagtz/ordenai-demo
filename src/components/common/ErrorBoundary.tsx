import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, Home, RefreshCw } from 'lucide-react';
import { captureClientException } from '../../services/observability';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error?: Error;
}

class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
    void captureClientException(error, {
      componentStack: errorInfo.componentStack || '',
      route: window.location.pathname,
    });

    const msg = error?.message || '';
    if (
      msg.includes("Failed to execute 'removeChild'") ||
      msg.includes("Failed to execute 'insertBefore'") ||
      msg.includes('The node to be removed is not a child') ||
      msg.includes('The node before which the new node is to be inserted is not a child')
    ) {
      queueMicrotask(() => this.setState({ hasError: false, error: undefined }));
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: undefined });
    window.location.reload();
  };

  private handleGoHome = () => {
    this.setState({ hasError: false, error: undefined });
    window.location.href = '/';
  };

  public render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div className="min-h-screen flex items-center justify-center p-4" style={{ backgroundColor: 'var(--bg-primary)' }}>
          <div className="rounded-3xl p-8 max-w-md w-full shadow-2xl text-center" style={{ backgroundColor: 'var(--card-bg)', border: '1px solid var(--border-color)' }}>
            <div className="w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-6" style={{ backgroundColor: 'var(--error-light)' }}>
              <AlertTriangle className="w-8 h-8" style={{ color: 'var(--error-color)' }} />
            </div>
            <h2 className="text-2xl font-bold mb-2" style={{ color: 'var(--text-primary)' }}>Something went wrong</h2>
            <p className="mb-6" style={{ color: 'var(--text-secondary)' }}>
              An unexpected error occurred. Please try again or go home.
            </p>
            <div className="rounded-xl p-4 mb-6 text-left overflow-hidden" style={{ backgroundColor: 'var(--bg-secondary)' }}>
              <p className="text-sm font-mono truncate" style={{ color: 'var(--text-muted)' }}>
                {this.state.error?.message || 'Unknown error'}
              </p>
            </div>
            <div className="flex gap-3">
              <button
                onClick={this.handleReset}
                className="flex-1 px-4 py-3 rounded-xl font-medium transition-colors flex items-center justify-center gap-2"
                style={{ backgroundColor: 'var(--bg-tertiary)', color: 'var(--text-primary)' }}
              >
                <RefreshCw className="w-4 h-4" />
                Try again
              </button>
              <button
                onClick={this.handleGoHome}
                className="flex-1 px-4 py-3 rounded-xl font-medium transition-colors flex items-center justify-center gap-2"
                style={{ backgroundImage: 'var(--accent-gradient)', color: 'white' }}
              >
                <Home className="w-4 h-4" />
                Go Home
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;

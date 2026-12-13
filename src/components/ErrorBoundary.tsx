import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || 'Unexpected application error' };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Application ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      let friendly = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message);
        if (parsed?.error) {
          friendly = `${parsed.operationType?.toUpperCase() ?? 'DB'} error on ${parsed.path ?? 'resource'}: ${parsed.error}`;
        }
      } catch {
        // Plain text message
      }

      return (
        <div className="w-full h-full bg-[#0B0D11] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#131720] border border-white/10 rounded-xl p-6 space-y-4 shadow-2xl">
            <h1 className="font-display text-xl font-bold text-white">
              Session Recovery Required
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed break-words">{friendly}</p>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-xs font-semibold uppercase tracking-wide bg-[#E10600] hover:bg-[#c50500] text-white rounded-md transition-colors cursor-pointer"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

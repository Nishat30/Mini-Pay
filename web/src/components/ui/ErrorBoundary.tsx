import React from 'react';
import { AlertCircle, RotateCcw } from 'lucide-react';
import { Button } from './Button';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(err: Error): State {
    return { hasError: true, message: err.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#090d16] p-6">
          <div className="max-w-md w-full rounded-lg border border-rose-500/30 bg-[#0f1623] p-6 text-center">
            <AlertCircle className="h-8 w-8 text-rose-400 mx-auto mb-3" />
            <h2 className="text-base font-semibold text-slate-100">Unexpected UI Error</h2>
            <p className="mt-1.5 text-xs text-slate-400 font-mono break-all">{this.state.message}</p>
            <Button
              className="mt-4"
              size="sm"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reload Console
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}


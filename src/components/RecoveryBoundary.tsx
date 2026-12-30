import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { reloadPage } from '../recovery';
import { RecoveryScreen } from './RecoveryScreen';

interface Props {
  children: ReactNode;
}

interface State {
  failed: boolean;
}

/**
 * Shows the recovery screen if the app crashes while it loads or renders,
 * for example when a file such as the 3D view cannot load after an update.
 */
export class RecoveryBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Keep the details in the browser console. The screen stays simple for users.
    console.error('VEX Lab could not load:', error, info.componentStack);
  }

  render() {
    if (this.state.failed) return <RecoveryScreen onReload={() => reloadPage()} />;
    return this.props.children;
  }
}

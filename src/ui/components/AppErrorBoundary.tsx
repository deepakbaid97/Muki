import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

interface Props {
  readonly children: React.ReactNode;
}

interface State {
  readonly hasError: boolean;
  readonly errorMessage: string;
}

/**
 * Root React ErrorBoundary so unexpected render crashes show a calm recovery
 * screen instead of abruptly closing the app on Android/iOS.
 */
export class AppErrorBoundary extends React.Component<Props, State> {
  state: State = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: unknown): State {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : 'Unexpected display error.',
    };
  }

  override componentDidCatch(_error: unknown): void {
    // Kept strictly local; zero remote crash telemetry is ever sent.
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  override render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <View style={styles.root}>
        <View style={styles.card}>
          <Text style={styles.eyebrow}>MUKI · LOCAL VAULT SAFE</Text>
          <Text style={styles.title}>Something went wrong</Text>
          <Text style={styles.body}>
            Your notes and recordings remain safely stored on this device. Tap below to reload the
            screen.
          </Text>
          {Boolean(this.state.errorMessage) && (
            <Text numberOfLines={3} style={styles.detail}>
              {this.state.errorMessage}
            </Text>
          )}
          <Pressable
            accessibilityRole="button"
            onPress={this.handleReset}
            style={styles.button}
          >
            <Text style={styles.buttonText}>Reload Muki</Text>
          </Pressable>
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#FCF9F0',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#ECE8E1',
    padding: 24,
    gap: 12,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: '#A0471D',
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    color: '#191816',
  },
  body: {
    fontSize: 14,
    lineHeight: 21,
    color: '#5D6E74',
  },
  detail: {
    fontSize: 12,
    lineHeight: 17,
    color: '#736E66',
    backgroundColor: '#F7F5F0',
    padding: 10,
    borderRadius: 10,
  },
  button: {
    marginTop: 6,
    alignSelf: 'flex-start',
    backgroundColor: '#234C5A',
    paddingVertical: 11,
    paddingHorizontal: 20,
    borderRadius: 999,
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
});
